import { beforeAll, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { fixtureEdition, generationFixture } from '../fixtures/journal-generation/synthetic';
import { journalComputationInputs } from '../../src/server/journal/generation/persistence';
import { assessPublishedContent, projectModelsAt, projectionEvent } from '../../src/server/journal/reader/applicability';

const input = generationFixture('v2-applicability');
const inputs = journalComputationInputs(input, []);
let original: Awaited<ReturnType<typeof fixtureEdition>> & {inputs: typeof inputs};

beforeAll(async () => { original = {...await fixtureEdition(input), inputs}; });

describe('V2 edition applicability', () => {
    it('reprojects structured evidence while retaining each reviewed copy verbatim', () => {
        const models = structuredClone(original.analysis.models);
        models.evidence.series.find(row => row.field === 'windSpeed')!.samples[0].value = 2.1;
        const current = journalComputationInputs({...input, evidence: models.evidence}, []);
        const result = assessPublishedContent(original, models, current);
        expect(result).toMatchObject({applicable: true, reasons: [], body: {mode: 'ai', headline: original.body.headline}});
        expect(result.body.facts).not.toEqual(original.body.facts);
    });

    it('invalidates a changed window status independently of the text', () => {
        const models = original.analysis.models;
        const window = models.photography.windows.find(w => w.status === 'ongoing' || w.status === 'future')!;
        const later = projectModelsAt(models, window.range.end, inputs);
        expect(projectionEvent(later)).not.toBe(projectionEvent(models));
        const result = assessPublishedContent(original, later, inputs);
        expect(result).toMatchObject({applicable: false, body: {mode: 'foundation'}});
        expect(result.reasons).toContain('time-projection-changed');
    });

    it('rejects new blocked risk and changed computation authority', () => {
        const models = structuredClone(original.analysis.models);
        models.photography.windows[0].qualification = 'blocked';
        expect(assessPublishedContent(original, models, {...inputs, siteConfigVersion: 2}).reasons)
            .toEqual(expect.arrayContaining(['computation-authority-changed', 'time-projection-changed']));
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
