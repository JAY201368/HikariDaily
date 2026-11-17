import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import {
    generationFixture,
    syntheticModel,
    wireFor,
} from '../fixtures/journal-generation/synthetic';
import { createJournalGenerator } from '../../src/server/journal/generation/graph';
import { prepareJournalModels } from '../../src/server/journal/generation/service';
import { journalComputationInputs } from '../../src/server/journal/generation/persistence';
import {
    assessPublishedContent,
    migrateReferences,
    photographyJudgments,
    projectModelsAt,
    projectionEvent,
} from '../../src/server/journal/reader/applicability';
import { compileAnalysisQuantities } from '../../src/server/journal/generation/quantity-protocol';
import { summarizeModels } from '../../src/server/journal/generation/evidence';
import { fuseJournalAnalysis } from '../../src/domain/photography/fusion';
import { validateAIAnalysis } from '../../src/server/journal/generation/validation';
const knowledge = { retrieve: async () => [], assert: async () => {} };
async function original() {
    const input = generationFixture();
    const model = syntheticModel();
    const result = await createJournalGenerator({
        model: model.model,
        knowledge,
        checkConfig: async () => {},
        clock: () => Date.parse(input.now),
    })(input);
    if (result.status !== 'generated') throw Error(result.reason);
    return {
        input,
        ...result.candidate,
        inputs: journalComputationInputs(input, result.candidate.analysis.knowledge),
    };
}
describe('published journal semantic applicability', () => {
    it('migrates original sN aliases by unique semantic source/support rather than current ordinal', async () => {
        const o = await original();
        const input = structuredClone(o.input);
        // Add an unrelated field before the existing summary ordering and rename
        // all raw series. Original alias ordinals no longer identify the same data.
        for (const s of input.evidence.series) s.id = `new:${s.id}`;
        const extra = structuredClone(input.evidence.series[0]);
        extra.id = 'unrelated';
        extra.sourceId = 'aaa-new-source';
        extra.field = 'temperature';
        extra.unit = '°C';
        extra.rawUnit = '°C';
        input.evidence.series.push(extra);
        input.evidence.actualCoverage = input.evidence.series.map((s) => ({
            evidenceId: s.id,
            ranges: [input.evidence.requestedRange],
        }));
        const models = prepareJournalModels(input);
        const migrated = migrateReferences(o.analysis, models);
        expect(migrated.migrations.length).toBeGreaterThan(0);
        expect(migrated.migrations.some((m) => m.original !== m.current)).toBe(true);
        expect(
            migrated.migrations.every((m) => m.currentSupport.every((id) => id.startsWith('new:'))),
        ).toBe(true);
        expect(validateAIAnalysis(migrated.ai!, models, [], migrated.supportIndex)).toEqual([]);
    });
    it('reuses changed unasserted weather but rejects a stale numeric claim even with identical photography judgments', async () => {
        const o = await original();
        delete o.analysis.ai!.quantityProtocol;
        const opportunity = o.analysis.ai!.opportunities[0];
        opportunity.reason = '风速恰好2米每秒，先整理主体轮廓，再移动机位拉开前后层次。';
        expect(
            validateAIAnalysis(o.analysis.ai!, o.analysis.models, [], o.analysis.supportIndex),
        ).toEqual([]);
        const input = structuredClone(o.input);
        for (const s of input.evidence.series.filter((s) => s.field === 'windSpeed'))
            for (const sample of s.samples) sample.value = 2.1;
        const models = prepareJournalModels(input);
        const inputs = journalComputationInputs(input, []);
        expect(photographyJudgments(models)).toEqual(photographyJudgments(o.analysis.models));
        const result = assessPublishedContent(o, models, inputs, []);
        expect(result.applicable).toBe(false);
        expect(result.reasons).toContain('analysis-unsupported-number');
        expect(result.body.mode).toBe('foundation');
    });
    it('rejects ambiguous support and preserves audit inputs', async () => {
        const o = await original();
        const input = structuredClone(o.input);
        const duplicate = structuredClone(input.evidence.series[0]);
        duplicate.id = 'duplicate';
        input.evidence.series.push(duplicate);
        const before = structuredClone(o.analysis);
        expect(() => migrateReferences(o.analysis, prepareJournalModels(input))).toThrow(
            /reference/,
        );
        expect(o.analysis).toEqual(before);
    });
    async function typedOriginal(mode: 'exact' | 'lt') {
        const o = await original();
        const models = o.analysis.models;
        const wire = wireFor(o.analysis.ai!);
        const opportunity = wire.opportunities[0];
        const window = models.photography.windows.find((w) => w.opportunityId === opportunity.id)!;
        const wind = models.evidence.series.find((series) => series.field === 'windSpeed')!;
        const alias = Object.entries(o.analysis.supportIndex).find(
            ([, ids]) => ids.length === 1 && ids[0] === wind.id,
        )![0];
        const index = Math.floor(
            (Date.parse(window.range.start) - Date.parse(models.evidence.requestedRange.start)) /
                3600000,
        );
        opportunity.factIds.push(`weather:${wind.id}`);
        opportunity.reason = [
            {
                quantities: [
                    {
                        ref: { kind: 'weather', id: alias, path: [index, 'value'] },
                        display: {
                            unit: 'm/s',
                            precision: 1,
                            mode,
                            threshold: mode === 'lt' ? 3 : null,
                        },
                    },
                ],
                explanation: '将远景轮廓与前景枝线错开，保留主体层次。',
            },
        ];
        const ai = compileAnalysisQuantities(wire, models, o.analysis.supportIndex);
        expect(validateAIAnalysis(ai, models, [], o.analysis.supportIndex)).toEqual([]);
        const fusion = fuseJournalAnalysis(
            models.photography,
            models.sunset,
            ai,
            o.analysis.fusion.parameters,
        );
        return { ...o, analysis: { ...o.analysis, ai, fusion }, body: { ...o.body, fusion } };
    }
    it('preserves an original typed bound, support snapshot and reason when changed weather still supports the claim', async () => {
        const o = await typedOriginal('lt');
        const input = structuredClone(o.input);
        for (const row of input.evidence.series.filter((series) => series.field === 'windSpeed'))
            for (const sample of row.samples) sample.value = 2.1;
        const models = prepareJournalModels(input);
        expect(photographyJudgments(models)).toEqual(photographyJudgments(o.analysis.models));
        const result = assessPublishedContent(o, models, journalComputationInputs(input, []), []);
        expect(result.applicable).toBe(true);
        expect(result.ai?.opportunities[0].reason).toBe(o.analysis.ai.opportunities[0].reason);
        expect(
            result.ai?.quantityProtocol?.reasons[0].blocks[0].quantities[0].originalSupport,
        ).toEqual(
            o.analysis.ai.quantityProtocol!.reasons[0].blocks[0].quantities[0].originalSupport,
        );
        expect(result.ai?.opportunities[0].reason).toContain('不足3');
    });
    it('rejects an expired typed exact assertion without rendering a changed number into the original AI reason', async () => {
        const o = await typedOriginal('exact');
        const reason = o.analysis.ai.opportunities[0].reason;
        const input = structuredClone(o.input);
        for (const row of input.evidence.series.filter((series) => series.field === 'windSpeed'))
            for (const sample of row.samples) sample.value = 2.1;
        const result = assessPublishedContent(
            o,
            prepareJournalModels(input),
            journalComputationInputs(input, []),
            [],
        );
        expect(result.applicable).toBe(false);
        expect(result.reasons).toContain('quantity-assertion-expired');
        expect(result.body.mode).toBe('foundation');
        expect(o.analysis.ai.opportunities[0].reason).toBe(reason);
        expect(reason).not.toContain('2.1');
    });
    it('keeps a supported typed remaining-time bound across a window transition and rejects it when the bound expires', async () => {
        const o = await original();
        const window = o.analysis.models.photography.windows.find(
            (w) => Date.parse(w.range.end) - Date.parse(w.range.start) > 15 * 60000,
        )!;
        const before = new Date(Date.parse(window.range.start) - 60000).toISOString();
        const models = projectModelsAt(o.analysis.models, before, o.inputs);
        const wire = wireFor(o.analysis.ai!);
        const tradeoff = wire.tradeoffs.find((t) => t.windowId === window.id)!;
        tradeoff.reason = [{
            quantities: [{
                ref: { kind: 'window', id: window.id, path: ['remainingDuration'] },
                display: { unit: 'min', precision: 0, mode: 'gte', threshold: 5 },
            }],
            explanation: '将远景轮廓与前景枝线错开，保留主体层次。',
        }];
        const ai = compileAnalysisQuantities(wire, models, o.analysis.supportIndex);
        const originalView = { ...o, analysis: { ...o.analysis, models, ai } };
        const active = projectModelsAt(models, new Date(Date.parse(window.range.start) + 60000).toISOString(), o.inputs);
        expect(projectionEvent(active)).not.toBe(projectionEvent(models));
        const valid = assessPublishedContent(originalView, active, o.inputs, []);
        expect(valid.reasons).toEqual([]);
        expect(valid.applicable).toBe(true);
        expect(valid.ai?.tradeoffs.find((t) => t.windowId === window.id)?.reason).toBe(
            ai.tradeoffs.find((t) => t.windowId === window.id)!.reason,
        );
        tradeoff.reason[0].explanation = '现在将远景轮廓与前景枝线错开，保留主体层次。';
        const temporalAi = compileAnalysisQuantities(wire, models, o.analysis.supportIndex);
        const temporalView = { ...originalView, analysis: { ...originalView.analysis, ai: temporalAi } };
        expect(assessPublishedContent(temporalView, active, o.inputs, []).reasons).toContain(
            'temporal-copy-expired',
        );
        const ending = projectModelsAt(models, new Date(Date.parse(window.range.end) - 4 * 60000).toISOString(), o.inputs);
        const expired = assessPublishedContent(originalView, ending, o.inputs, []);
        expect(expired.applicable).toBe(false);
        expect(expired.reasons).toContain('quantity-assertion-expired');
    });
    it('migrates typed current references uniquely while retaining authored references, original support and rendered text', async () => {
        const o = await typedOriginal('lt');
        const originalQuantity = o.analysis.ai.quantityProtocol!.reasons[0].blocks[0].quantities[0];
        const input = structuredClone(o.input);
        for (const series of input.evidence.series) series.id = `new:${series.id}`;
        const extra = structuredClone(input.evidence.series[0]);
        extra.id = 'unrelated';
        extra.sourceId = 'aaa-new-source';
        extra.field = 'temperature';
        extra.unit = '°C';
        extra.rawUnit = '°C';
        input.evidence.series.push(extra);
        input.evidence.actualCoverage = input.evidence.series.map((series) => ({
            evidenceId: series.id,
            ranges: [input.evidence.requestedRange],
        }));
        const models = prepareJournalModels(input);
        const migrated = migrateReferences(o.analysis, models);
        expect(validateAIAnalysis(migrated.ai!, models, [], migrated.supportIndex)).toEqual([]);
        const quantity = migrated.ai!.quantityProtocol!.reasons[0].blocks[0].quantities[0];
        expect(quantity.ref.id).not.toBe(originalQuantity.ref.id);
        expect(quantity.originalRef).toEqual(originalQuantity.originalRef);
        expect(quantity.originalSupport).toEqual(originalQuantity.originalSupport);
        expect(quantity.originalText).toBe(originalQuantity.originalText);
        expect(migrated.ai!.opportunities[0].reason).toBe(o.analysis.ai.opportunities[0].reason);
        const duplicate = structuredClone(
            input.evidence.series.find((series) => series.field === 'windSpeed')!,
        );
        duplicate.id = 'duplicate-wind';
        input.evidence.series.push(duplicate);
        expect(() => migrateReferences(o.analysis, prepareJournalModels(input))).toThrow(
            /reference/,
        );
    });
});
