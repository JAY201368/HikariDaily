import { beforeAll, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { fixtureEdition, generationFixture, outputFor, syntheticModel } from '../fixtures/journal-generation/synthetic';
import { projectBrief } from '../../src/server/journal/generation/v2/brief';
import { prepareJournalModels } from '../../src/server/journal/generation/service';
import type { CompactAIAnalysisWire } from '../../src/server/journal/generation/v2/contracts';
import { journalComputationInputs } from '../../src/server/journal/generation/persistence';
import { assessPublishedContent, projectModelsAt, projectionEvent } from '../../src/server/journal/reader/applicability';

const input = generationFixture('v2-applicability');
const inputs = journalComputationInputs(input, []);
let original: Awaited<ReturnType<typeof fixtureEdition>> & {inputs: typeof inputs};

const models = prepareJournalModels(input);
const preferred = projectBrief(models, []).bindings.candidates.find(({window}) => window.status === 'future')!;
const reviewedReason = '沿着明暗交界摆放主体，留出背景层次。';
beforeAll(async () => {
    const model = syntheticModel(request => {
        if (request.purpose !== 'v2-analysis') return;
        const analysis = outputFor(request) as CompactAIAnalysisWire;
        analysis.preferredWindowIds = [preferred.key];
        analysis.windowNotes = [{windowId: preferred.key, reason: reviewedReason}];
        return analysis;
    });
    original = {...await fixtureEdition(input, model.model), inputs};
});

describe('V2 edition applicability', () => {
    it('reprojects structured evidence while retaining each reviewed copy verbatim', () => {
        const models = structuredClone(original.analysis.models);
        models.evidence.series.find(row => row.field === 'windSpeed')!.samples[0].value = 2.1;
        const current = journalComputationInputs({...input, evidence: models.evidence}, []);
        const result = assessPublishedContent(original, models, current);
        expect(result).toMatchObject({applicable: true, reasons: [], body: {mode: 'ai', headline: original.body.headline}});
        expect(result.body.facts).not.toEqual(original.body.facts);
    });

    it('projects a changed window status and preserves the reviewed text', () => {
        const models = original.analysis.models;
        const { window } = preferred;
        expect(original.analysis.ai!.fusion.windowDecisions).toContainEqual({
            windowId: window.id, preferred: true, reason: reviewedReason,
        });
        const later = projectModelsAt(models, window.range.end, inputs);
        expect(projectionEvent(later)).not.toBe(projectionEvent(models));
        const result = assessPublishedContent(original, later, inputs);
        expect(result).toMatchObject({applicable: true, reasons: [], body: {mode: 'ai', headline: original.body.headline}});
        expect(result.body.timeline.recordWindowIds).toContain(window.id);
        expect(result.body.timeline.mainWindowIds).not.toContain(window.id);
        expect(result.ai?.fusion.windowDecisions).toContainEqual({
            windowId: window.id, preferred: false, reason: reviewedReason,
        });
        expect(result.ai?.windows.find(row => row.windowId === window.id)?.reason).toBe(reviewedReason);
    });

    it('rejects new blocked risk and changed computation authority', () => {
        const models = structuredClone(original.analysis.models);
        models.photography.eligibility[0].qualification = 'blocked';
        expect(assessPublishedContent(original, models, {...inputs, siteConfigVersion: 2}).reasons)
            .toEqual(expect.arrayContaining(['computation-authority-changed', 'photography-judgment-changed']));
    });

    it('rejects tampered prose and review proofs', () => {
        const tampered = structuredClone(original);
        tampered.body.headline.short = '<b>unsafe headline</b>';
        tampered.analysis.v2Audit.reviews.overview.rounds = [];
        expect(assessPublishedContent(tampered, original.analysis.models, inputs).reasons)
            .toEqual(expect.arrayContaining(['unsafe-text', 'section-review-proof:headline']));
    });

    it('falls back for an obsolete edition without mutating the saved copy', () => {
        const legacy = structuredClone(original);
        delete (legacy.analysis as Partial<typeof legacy.analysis>).v2Audit;
        const before = structuredClone(legacy);
        expect(assessPublishedContent(legacy, original.analysis.models, inputs))
            .toMatchObject({applicable: false, reasons: ['missing-published-analysis'], body: {mode: 'foundation'}});
        expect(legacy).toEqual(before);
    });
});
