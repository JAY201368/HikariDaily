import { beforeAll, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { gzipSync } from 'node:zlib';
import { AIAnalysisSchema, generationAudit, type ModelArtifact } from '../../src/server/journal/generation/contracts';
import { createLegacyQuantityManifest, revalidateLegacyQuantityAnalysis } from '../../src/server/journal/generation/legacy-quantity-revalidation';
import { quantityDigest } from '../../src/server/journal/generation/quantity-protocol';
import { prepareJournalModels } from '../../src/server/journal/generation/service';
import { summarizeModels, analysisModelProjection } from '../../src/server/journal/generation/evidence';
import { factsFor } from '../../src/content/journal';
import { parseQuantityText } from '../../src/server/journal/generation/quantities';
import { fuseJournalAnalysis } from '../../src/domain/photography/fusion';
import { generationFixture, outputFor } from '../fixtures/journal-generation/synthetic';
let models: ModelArtifact;
beforeAll(() => {
    models = prepareJournalModels(generationFixture('legacy-quantity-fixture'));
    models.sunset.overall.level = 3;
    models.sunset.overall.activeMinutes = 80;
    models.sunset.overall.colouredAreaMinutes = 69.88326076821345;
});

function artifact(sunsetReason = '整体模型等级为3，着色条件面积时间约70分钟。') {
    const analysis = AIAnalysisSchema.parse(outputFor({
        purpose: 'journal-analysis',
        input: {
            opportunities: models.photography.opportunities,
            windows: models.photography.windows
        }
    } as Parameters<typeof outputFor>[0]));
    analysis.sunset.reason = sunsetReason;
    analysis.opportunities[0].reason = '能见度约25公里，错开前景枝线与主体轮廓。';
    const summary = summarizeModels(models), { opportunities: _opportunities, windows: _windows, ...photography } = summary.input.photography;
    const audit = generationAudit({
        schemaVersion: 'journal-analysis-v1',
        models,
        ai: null,
        fusion: fuseJournalAnalysis(models.photography, models.sunset, null),
        knowledge: [],
        supportIndex: summary.supportIndex,
        attempts: [],
        outputs: [
            {
                purpose: 'journal-analysis',
                output: analysis,
                digest: quantityDigest(analysis)
            }
        ],
        promptVersion: 'journal-prompts-v4',
        prompts: [
            {
                purpose: 'journal-analysis',
                input: JSON.parse(JSON.stringify({
                    summary: {
                        ...summary.input,
                        photography
                    },
                    ...analysisModelProjection(models, summary.supportIndex),
                    factIds: factsFor(models).map(f => f.id)
                })),
                instructions: 'Explicit synthetic frozen-v4 regression.',
                serializedBytes: 0
            }
        ],
        calls: 1,
        runs: [],
        trace: [],
        checks: {
            version: 'journal-validator-v6',
            passed: true,
            issues: []
        },
        analysisChecks: {
            version: 'journal-validator-v6',
            passed: false,
            issues: ['analysis-unsupported-number']
        }
    }, null, 'invalid-analysis');
    const bytes = gzipSync(JSON.stringify({
        outcome: {
            status: 'failed',
            code: 'invalid-analysis',
            audit
        },
        captured: [
            { result: { output: analysis } }
        ]
    }));
    return {
        bytes,
        analysis
    };
}

function corrected() {
    const { bytes, analysis } = artifact(), claims = parseQuantityText(analysis.sunset.reason).claims;
    const manifest = createLegacyQuantityManifest(bytes, 0, models, [
        {
            scope: 'sunset.reason',
            index: claims[0].index,
            rule: 'overall-model-level'
        },
        {
            scope: 'sunset.reason',
            index: claims[1].index,
            rule: 'area-time-unit'
        },
    ]);
    return {
        bytes,
        analysis,
        manifest
    };
}
describe('frozen legacy quantities preserve evidence and numeric claims', () => {
    it('retains the original analysis and checks all spans with zero new calls', () => {
        const { bytes, analysis, manifest } = corrected();
        const result = revalidateLegacyQuantityAnalysis(bytes, models, manifest);
        expect(result.passed).toBe(true);
        expect(result.providerCalls).toBe(0);
        expect(result.analysis).toEqual(analysis);
        expect(result.originalIssues).toContain('analysis-unsupported-number');
        expect(result.checked.find(r => r.scope === 'sunset.reason')!.resolvedClaims.map(c => [c.field, c.value, c.unit])).toEqual([['overallLevel', 3, 'level'], ['colouredAreaTime', 70, 'sky-fraction*min']]);
        expect(manifest.reasons).toHaveLength(analysis.opportunities.length + analysis.tradeoffs.length + 1);
    });
    it('continues rejecting area-time values asserted as actual active duration', () => {
        const { bytes } = artifact('约70分钟满足着色条件，整理主体轮廓与背景层次。');
        const manifest = createLegacyQuantityManifest(bytes, 0, models);
        expect(revalidateLegacyQuantityAnalysis(bytes, models, manifest).issues).toContain('analysis-unsupported-number:sunset.reason');
        const number = manifest.reasons.find(r => r.scope === 'sunset.reason')!.numbers[0];
        number.rule = 'area-time-unit';
        expect(() => revalidateLegacyQuantityAnalysis(bytes, models, manifest)).toThrow('LEGACY_QUANTITY_AREA_TIME_SPAN');
    });
    it.each(['value', 'span', 'coverage', 'reason', 'input', 'artifact', 'model', 'opportunity-level', 'window-range', 'window-remaining'])('rejects tampered %s', kind => {
        const { bytes, manifest } = corrected();
        const entry = manifest.reasons.find(r => r.scope === 'sunset.reason')!;
        if (kind === 'value')
            entry.numbers[0].claims[0].value = 5;
        if (kind === 'span')
            entry.numbers[0].start++;
        if (kind === 'coverage')
            entry.numbers.pop();
        if (kind === 'reason')
            entry.reasonDigest = '0'.repeat(64);
        if (kind === 'input')
            manifest.inputDigest = '0'.repeat(64);
        if (kind === 'artifact')
            manifest.artifactSha256 = '0'.repeat(64);
        const current = structuredClone(models);
        if (kind === 'model')
            current.sunset.overall.colouredAreaMinutes = 80;
        if (kind === 'opportunity-level')
            current.photography.opportunities[0].level = current.photography.opportunities[0].level === 3 ? 4 : 3;
        if (kind === 'window-range')
            current.photography.windows[0].range.end = new Date(Date.parse(current.photography.windows[0].range.end) + 60000).toISOString();
        if (kind === 'window-remaining')
            current.photography.windows[0].remainingRange = {
                start: current.photography.windows[0].range.start,
                end: current.photography.windows[0].range.end
            };
        expect(() => revalidateLegacyQuantityAnalysis(bytes, current, manifest)).toThrow(/LEGACY_QUANTITY_/);
    });
    it('records non-quantity singular wording and rejects uncovered numerals', () => {
        const prose = artifact('预先确定单一姿态与背景，保留主体轮廓。');
        const manifest = createLegacyQuantityManifest(prose.bytes, 0, models);
        const result = revalidateLegacyQuantityAnalysis(prose.bytes, models, manifest);
        expect(result.issues).toEqual([]);
        expect(manifest.reasons.find(reason => reason.scope === 'sunset.reason')!.otherNumerals).toEqual([
            {
                start: 5,
                end: 6,
                text: '一',
                classification: 'unit-or-photography-prose'
            },
        ]);
        const unknown = artifact('拍摄等待半天，整理主体轮廓与背景层次。');
        const unknownManifest = createLegacyQuantityManifest(unknown.bytes, 0, models);
        expect(revalidateLegacyQuantityAnalysis(unknown.bytes, models, unknownManifest).issues).toContain('analysis-unbound-number:sunset.reason');
    });
    it('requires every requested correction to identify an actual original quantity', () => {
        const { bytes } = artifact();
        expect(() => createLegacyQuantityManifest(bytes, 0, models, [
            {
                scope: 'sunset.reason',
                index: 999,
                rule: 'overall-model-level'
            }
        ])).toThrow('LEGACY_QUANTITY_UNUSED_CORRECTION');
    });
});
