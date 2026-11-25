import { beforeAll, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { editorialReply, fixtureEdition, generationFixture, outputFor, syntheticModel } from '../fixtures/journal-generation/synthetic';
import { projectBrief } from '../../src/server/journal/generation/v2/brief';
import { prepareJournalModels } from '../../src/server/journal/generation/service';
import type { CompactAIAnalysisWire } from '../../src/server/journal/generation/v2/contracts';
import { journalComputationInputs } from '../../src/server/journal/generation/persistence';
import { assessPublishedContent, projectModelsAt, projectionEvent, verifyPublishedOriginal } from '../../src/server/journal/reader/applicability';
import corpus from '../../src/content/knowledge/original-fieldcraft.v1.json';
import { knowledgeImportSchema } from '../../src/domain/workspace/knowledge';
import { generationAudit, LEGACY_JOURNAL_PROMPT_VERSION, LEGACY_V25_JOURNAL_PROMPT_VERSION, type KnowledgeSelection } from '../../src/server/journal/generation/contracts';
import { rangeText } from '../../src/content/journal';
import { digest } from '../../src/server/journal/store/contracts';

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

    it('gives identical results with verified originals and rechecks each live authority', () => {
        const verified = verifyPublishedOriginal(original);
        if ('invalidReasons' in verified) throw new Error(verified.invalidReasons.join(', '));
        expect(verified.originalIssues).toEqual([]);
        const current = original.analysis.models;
        const changedModels = structuredClone(current);
        changedModels.photography.eligibility[0].qualification = 'blocked';
        const {source, chunks} = knowledgeImportSchema.parse(corpus);
        const changedKnowledge: KnowledgeSelection[] = [{
            key: 'changed', genre: 'landscape', opportunityIds: [], windowIds: [],
            entry: {...chunks[0], source},
        }];
        const scenarios = [
            {models: current, inputs, knowledge: [], reasons: []},
            {models: projectModelsAt(current, preferred.window.range.end, inputs), inputs, knowledge: [], reasons: []},
            {models: current, inputs: {...inputs, promptVersion: 'superseded'}, knowledge: [], reasons: ['computation-authority-changed']},
            {models: current, inputs: {...inputs, siteConfigVersion: 2}, knowledge: [], reasons: ['computation-authority-changed']},
            {models: current, inputs, knowledge: changedKnowledge, reasons: ['computation-authority-changed']},
            {models: changedModels, inputs, knowledge: [], reasons: ['photography-judgment-changed']},
        ];
        for (const scenario of scenarios) {
            const {models, inputs, knowledge, reasons} = scenario;
            const uncached = assessPublishedContent(original, models, inputs, knowledge);
            expect(uncached).toMatchObject({applicable: !reasons.length, reasons});
            expect(JSON.stringify(assessPublishedContent(original, models, inputs, knowledge, verified)))
                .toBe(JSON.stringify(uncached));
        }
    });

    it('rejects tampered prose and review proofs', () => {
        const tampered = structuredClone(original);
        tampered.body.headline.short = '<b>unsafe headline</b>';
        tampered.analysis.v2Audit.reviews.overview.rounds = [];
        const result = assessPublishedContent(tampered, original.analysis.models, inputs);
        expect(result.reasons)
            .toEqual(expect.arrayContaining(['unsafe-text', 'section-review-proof:headline']));
        const verified = verifyPublishedOriginal(original);
        const tamperedVerification = verifyPublishedOriginal(tampered);
        if ('invalidReasons' in verified || 'invalidReasons' in tamperedVerification) throw new Error('Expected a parsed V2 original');
        expect(assessPublishedContent(tampered, original.analysis.models, inputs, [], verified)).toEqual(result);
        expect(assessPublishedContent(tampered, original.analysis.models, inputs, [], tamperedVerification)).toEqual(result);
    });

    it.each([LEGACY_JOURNAL_PROMPT_VERSION, LEGACY_V25_JOURNAL_PROMPT_VERSION])('reads %s with its audited two-repair manual fallback', async promptVersion => {
        const legacyModel = syntheticModel(request => {
            if (!request.allowedWriteKeys.some(key => key === 'portrait:timing')) return;
            const draft = editorialReply(request);
            draft['portrait:timing'].short = '';
            return draft;
        });
        const legacy = {...await fixtureEdition(input, legacyModel.model), inputs: {...inputs, promptVersion}};
        legacy.analysis.promptVersion = promptVersion;
        const portrait = legacy.body.genres.find(g => g.genre === 'portrait')!;
        const fallback = portrait.manual.timing;
        const main = legacy.body.timeline.windows.find(w => w.genre === 'portrait' && w.selection === 'main');
        const title = portrait.goals.flatMap(g => g.opportunities).find(o => o.id === main?.opportunityId)?.title;
        const originalCopy = main ? `${rangeText(main.remainingRange!)}拍${title}。` : '人像当前没有符合资格的主推时段。';
        if (promptVersion === LEGACY_JOURNAL_PROMPT_VERSION) {
            expect(fallback.full).not.toBe(`${originalCopy} ${originalCopy}`);
            fallback.short = originalCopy;
            fallback.full = `${originalCopy} ${originalCopy}`;
        }
        const audit = legacy.analysis.v2Audit.sections[fallback.id];
        expect(audit).toMatchObject({state: 'FALLBACK_READY', repairCount: 3});
        audit.repairCount = 2;
        audit.contentDigest = digest({short: fallback.short, full: fallback.full, knowledgeKeys: []});
        expect(generationAudit(legacy.analysis).promptVersion).toBe(promptVersion);

        const verified = verifyPublishedOriginal(legacy);
        expect(verified).toMatchObject({originalIssues: []});
        const read = assessPublishedContent(legacy, legacy.analysis.models, inputs);
        expect(read).toMatchObject({applicable: true, reasons: []});
        expect(read.body.genres.find(g => g.genre === 'portrait')!.manual.timing).toEqual(fallback);

        fallback.full = '更改旧版回退段会导致审计失败。';
        expect(assessPublishedContent(legacy, legacy.analysis.models, inputs).reasons).toContain('section-fallback:portrait:timing');
    });

    it('falls back for an obsolete edition without mutating the saved copy', () => {
        const legacy = structuredClone(original);
        delete (legacy.analysis as Partial<typeof legacy.analysis>).v2Audit;
        const before = structuredClone(legacy);
        expect(assessPublishedContent(legacy, original.analysis.models, inputs))
            .toMatchObject({applicable: false, reasons: ['missing-published-analysis'], body: {mode: 'foundation'}});
        expect(legacy).toEqual(before);
        expect(verifyPublishedOriginal(legacy)).toEqual({invalidReasons: ['missing-published-analysis']});
    });
});
