import { beforeAll, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { fixtureEdition, generationFixture } from '../fixtures/journal-generation/synthetic';
import { prepareJournalModels } from '../../src/server/journal/generation/service';
import { journalComputationInputs } from '../../src/server/journal/generation/persistence';
import { assessPublishedContent, projectModelsAt, projectionEvent, verifyPublishedOriginal } from '../../src/server/journal/reader/applicability';
import corpus from '../../src/content/knowledge/original-fieldcraft.v1.json';
import { knowledgeImportSchema } from '../../src/domain/workspace/knowledge';
import { type KnowledgeSelection } from '../../src/server/journal/generation/contracts';

const input = generationFixture('v2-applicability');
const inputs = journalComputationInputs(input, []);
let original: Awaited<ReturnType<typeof fixtureEdition>> & {inputs: typeof inputs};

const models = prepareJournalModels(input);
const preferred = {window: models.photography.windows.find(w => w.status === 'future')!};
beforeAll(async () => { original = {...await fixtureEdition(input), inputs}; });

describe('V3 edition applicability', () => {
    it('projects an ended window while keeping the complete reviewed edition', () => {
        const later = projectModelsAt(models, preferred.window.range.end, inputs);
        expect(projectionEvent(later)).not.toBe(projectionEvent(models));
        const result = assessPublishedContent(original, later, inputs);
        expect(result).toMatchObject({applicable:true, body:{editorial:original.body.editorial}});
        expect(result.body.timeline.recordWindowIds).toContain(preferred.window.id);
        expect(result.body.timeline.mainWindowIds).not.toContain(preferred.window.id);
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

    it('rejects tampered prose and falls back when a persisted edition uses the old schema', () => {
        const tampered = structuredClone(original);
        tampered.body.editorial.frontPage.headline = '<b>unsafe headline</b>';
        expect(assessPublishedContent(tampered,models,inputs).reasons).toContain('section-draft');
        const legacy = {...original, body:{...original.body, schemaVersion:'journal-content-v1'}};
        expect(assessPublishedContent(legacy as unknown as typeof original,models,inputs))
            .toMatchObject({applicable:false,reasons:['legacy-content-schema'],body:{mode:'data-only',editorial:null}});
    });
});
