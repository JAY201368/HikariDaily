/** Explicit frozen calibration inputs only. No labels, network, database, or
 * research artifact writes. Each report is created exclusively in T08A cache. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { homedir } from 'node:os';
import { resolve, dirname, relative } from 'node:path';
import ts from 'typescript';
import { z } from 'zod';
import { calculateSolarEvents } from '../../../src/domain/solar';
import { analyzeEvidencePhotography } from '../../../src/domain/photography/evidence-analysis';
import { AIAnalysisSchema, AIAnalysisWireSchema, JournalGenerationAuditSchema, ModelArtifactSchema, JOURNAL_PROMPT_VERSION, JOURNAL_VALIDATOR_VERSION, JOURNAL_GENERATION_BUDGET } from '../../../src/server/journal/generation/contracts';
import { validateAIAnalysis } from '../../../src/server/journal/generation/validation';
import { createLegacyQuantityManifest, revalidateLegacyQuantityAnalysis, type LegacyQuantityCorrection } from '../../../src/server/journal/generation/legacy-quantity-revalidation';
import { decodePromptAliases } from '../../../src/server/journal/generation/aliases';
import { summarizeModels } from '../../../src/server/journal/generation/evidence';
import { QUANTITY_INPUT_CONTRACT } from '../../../src/server/journal/generation/quantity-protocol';
import { ANALYSIS_INSTRUCTIONS } from '../../../src/content/journal/prompts';
import { createJournalGenerator } from '../../../src/server/journal/generation/graph';
import { syntheticModel, outputFor, wireFor } from './synthetic';
import { allCopies, renderJournalCopy } from '../../../src/content/journal';
import correctionFile from './legacy-v4-corrections.json';
const cases = [['OLUOL-2022-04-02', 'ai'], ['OLDLR-2022-04-02', 'ai'], ['OLUOL-2022-04-02', 'ai-v3'], ['OLUOL-2022-04-02', 'ai-v4'], ['OLDLR-2022-04-02', 'ai-v5'], ['OLUOL-2022-05-02', 'ai-v6-recovery']];
const caseId = process.argv[2] ?? 'OLUOL-2022-05-02', series = process.argv[3] ?? 'ai-v6-recovery';
assert(cases.some(([id, run]) => id === caseId && run === series), 'EXPLICIT_FROZEN_CALIBRATION_ONLY');
const cache = resolve(homedir(), 'Library/Caches/HikariDaily/interpretation-evaluation');
const directory = process.env.HIKARI_QUANTITY_REPLAY_DIR ?? resolve(cache, 'T08A/journal-validator-v7');
const outputPath = resolve(directory, `${caseId}-${series}-quantity-replay.json`);
assert(!existsSync(outputPath), 'REPORT_ALREADY_EXISTS');
const tracked = new Map<string, string>();
const sha = (v: Uint8Array | string) => createHash('sha256').update(v).digest('hex');
const digest = (v: unknown) => sha(JSON.stringify(v));
const frozen = (path: string) => {
    const bytes = readFileSync(path);
    tracked.set(path, sha(bytes));
    return bytes;
};
// Freeze the local static import closure before loading the original assets or
// executing models. A concurrent edit invalidates this report at the end.
const sourceSha256: Record<string, string> = {};

function trackSource(file: string) {
    const key = relative(process.cwd(), file);
    if (Object.hasOwn(sourceSha256, key))
        return;
    const bytes = readFileSync(file);
    sourceSha256[key] = sha(bytes);
    if (file.endsWith('.json'))
        return;
    for (const imported of ts.preProcessFile(bytes.toString(), true, true).importedFiles) {
        if (!imported.fileName.startsWith('.'))
            continue;
        const base = resolve(dirname(file), imported.fileName).replace(/\.js$/u, '');
        const target = [base, base + '.ts', base + '.tsx', base + '/index.ts', base + '/index.tsx'].find(path => existsSync(path) && statSync(path).isFile());
        assert(target, 'LOCAL_SOURCE_UNRESOLVED:' + imported.fileName + ' in ' + file);
        trackSource(target);
    }
}
trackSource(resolve('tests/fixtures/journal-generation/quantity-protocol-replay.ts'));
for (const file of ['package.json', 'pnpm-lock.yaml'])
    sourceSha256[file] = sha(readFileSync(file));
const root = resolve('research/interpretation');
const manifest = JSON.parse(frozen(resolve(root, 'evaluation', series, caseId + '.json')).toString());
assert.equal(manifest.split, 'calibration');
const artifact = frozen(resolve(cache, manifest.asset.cachePath));
assert.equal(sha(artifact), manifest.asset.sha256);
const record = JSON.parse(gunzipSync(artifact).toString()), audit = JournalGenerationAuditSchema.parse(record.outcome.audit);
assert.equal(digest(audit), digest(record.outcome.audit), 'HISTORICAL_AUDIT_PARSE_CHANGED');
const weatherManifest = JSON.parse(frozen(resolve(root, 'exports-spatial', caseId + '.json')).toString());
const weatherBytes = frozen(resolve(cache, weatherManifest.asset.cachePath));
assert.equal(sha(weatherBytes), weatherManifest.asset.sha256);
const evidence = JSON.parse(gunzipSync(weatherBytes).toString()), solar = calculateSolarEvents(evidence.target.localDate, evidence.target);
const sunset = JSON.parse(gunzipSync(frozen(resolve(cache, 'T09/normal', caseId + '.json.gz'))).toString());
const models = ModelArtifactSchema.parse({
    schemaVersion: 'journal-model-artifact-v1',
    evidence,
    solar,
    photography: analyzeEvidencePhotography({
        evidence,
        solar,
        now: evidence.requestedRange.start,
        pointId: 'observer'
    }),
    sunset
});
assert.deepEqual(audit.evidenceIdentity, {
    weatherId: evidence.id,
    photographyInputHash: models.photography.inputHash,
    sunsetInputHash: sunset.input.hash
});
const priorPath = resolve(cache, 'T08A/journal-validator-v6-20261117-r3', `${caseId}-${series}-spatial-replay.json`);
const prior = existsSync(priorPath) ? JSON.parse(frozen(priorPath).toString()) : null;
const outputs = audit.outputs.map((output, index) => {
    assert.equal(output.purpose, 'journal-analysis');
    const raw = record.captured[index].result.output;
    assert.equal(digest(raw), output.digest);
    const analysis = AIAnalysisSchema.parse(decodePromptAliases(raw, audit.supportIndex));
    assert.deepEqual(analysis, output.output);
    let issues: string[], bindings = null, revalidation = null;
    if (audit.promptVersion === 'journal-prompts-v4') {
        const correction = series === 'ai-v6-recovery' ? correctionFile.responses.find(r => r.index === index) : undefined;
        if (correction) {
            assert.equal(correctionFile.artifactSha256, sha(artifact));
            assert.equal(correction.wireDigest, output.digest);
        }
        bindings = createLegacyQuantityManifest(artifact, index, models, (correction?.corrections ?? []) as LegacyQuantityCorrection[]);
        revalidation = revalidateLegacyQuantityAnalysis(artifact, models, bindings);
        issues = revalidation.issues;
        assert.deepEqual(revalidation.analysis, analysis);
    }
    else
        issues = validateAIAnalysis(analysis, models, audit.knowledge, audit.supportIndex);
    if (prior)
        assert.deepEqual(issues, prior.outputs[index].newIssues, 'PREVIOUS_RESPONSE_RESULT_CHANGED');
    if (series === 'ai-v6-recovery')
        assert.deepEqual(issues, [], 'FROZEN_SUPPORTED_RESPONSE_REJECTED');
    if (series === 'ai-v5') {
        assert(issues.length > 0);
        if (index === 0) {
            assert.equal(models.sunset.overall.activeMinutes, 80);
            assert(analysis.sunset.reason.includes('70'));
            assert(issues.includes('analysis-unsupported-number:sunset.reason'));
        }
        else
            assert(issues.includes('analysis-fact-scope') && issues.includes('tradeoff-fact-reference'));
    }
    return {
        index,
        wireDigest: output.digest,
        decodedDigest: digest(analysis),
        issues,
        bindings,
        revalidation
    };
});
const upgradedEnvelopes = audit.prompts.map(prompt => Buffer.byteLength(JSON.stringify({
    purpose: prompt.purpose,
    promptVersion: JOURNAL_PROMPT_VERSION,
    instructions: ANALYSIS_INSTRUCTIONS,
    input: {
        ...(prompt.input as object),
        quantityProtocol: QUANTITY_INPUT_CONTRACT
    },
    outputSchema: z.toJSONSchema(AIAnalysisWireSchema)
})));
assert(upgradedEnvelopes.every(bytes => bytes <= JOURNAL_GENERATION_BUDGET.inputBytes));
let normalMock: unknown = null;
if (series === 'ai-v6-recovery') {
    let firstId = '', badFact = '', corrected = false;
    const mock = syntheticModel((request, count) => {
        if (request.purpose !== 'journal-analysis')
            return outputFor(request);
        const wire = wireFor(AIAnalysisSchema.parse(outputFor(request)));
        const input = request.input as {
            opportunities: {
                id: string;
                windowIds: string[];
            }[];
            windows: {
                id: string;
                opportunityId: string;
                range: {
                    start: string;
                    end: string;
                };
            }[];
            summary: {
                photography: {
                    components: [
                        {
                            start: string;
                            end: string;
                        },
                        ...unknown[]
                    ][];
                };
            };
            correction: {
                code: string;
                location: string[];
                resolved: boolean;
            }[];
        };
        // The actual supplied first component is preserved, including its solar
        // altitude and the same-source direct fraction. Both are typed references.
        const componentRange = input.summary.photography.components[0][0];
        const target = input.windows.find(w => Date.parse(w.range.start) < Date.parse(componentRange.end) && Date.parse(w.range.end) > Date.parse(componentRange.start))!;
        assert(target, 'FIRST_COMPONENT_WINDOW_REQUIRED');
        const proposal = wire.opportunities.find(o => o.id === target.opportunityId)!;
        proposal.factIds.push('light:0');
        proposal.reason = [
            {
                explanation: '沿主体轮廓调整站位，分离前景亮边与远景线条。',
                quantities: [
                    {
                        ref: {
                            kind: 'component',
                            id: 'light:0',
                            path: ['solarAltitude']
                        },
                        display: {
                            unit: 'deg',
                            precision: 0,
                            mode: 'approximate',
                            threshold: null
                        }
                    },
                    {
                        ref: {
                            kind: 'component',
                            id: 'light:0',
                            path: ['directFraction']
                        },
                        display: {
                            unit: '%',
                            precision: 0,
                            mode: 'approximate',
                            threshold: null
                        }
                    },
                ]
            }
        ];
        if (count === 1) {
            firstId = proposal.id;
            badFact = input.opportunities.find(o => o.id !== firstId)!.windowIds[0];
            proposal.factIds.push(badFact);
        }
        else {
            assert.equal(count, 2);
            assert(input.correction.some(i => i.code === 'analysis-fact-scope' && sameLocation(i.location, [firstId, badFact]) && i.resolved));
            assert(!JSON.stringify(input.correction).includes('fnv64'));
            corrected = true;
        }
        return wire;
    });
    const result = await createJournalGenerator({
        model: mock.model,
        checkConfig: async () => { },
        knowledge: {
            retrieve: async () => [],
            assert: async () => { }
        }
    })({
        evidence,
        solar,
        now: evidence.requestedRange.start,
        pointId: 'observer',
        configVersion: 1,
        requestId: 'typed-full-spatial-mock',
        sunsetParameters: models.sunset.parameters
    });
    assert.equal(result.status, 'generated', result.status === 'foundation' ? JSON.stringify({
        reason: result.reason,
        checks: result.analysis.analysisChecks
    }) : '');
    assert(corrected);
    if (result.status === 'generated') {
        const { candidate } = result;
        assert.equal(candidate.analysis.calls, 3);
        assert.deepEqual(candidate.analysis.analysisChecks?.issues, []);
        assert(candidate.analysis.prompts.every(p => p.serializedBytes <= JOURNAL_GENERATION_BUDGET.inputBytes));
        const text = allCopies(candidate.body).map(copy => renderJournalCopy(candidate.body, copy, 'full')).join('\n');
        assert(text.includes('太阳高度约7°') && text.includes('水平直射占直散射合量约80%'));
        assert.equal(candidate.analysis.models.evidence.series.length, 12540);
        assert.equal(candidate.analysis.models.evidence.samplingPlan.points.length, 209);
        normalMock = {
            calls: candidate.analysis.calls,
            corrected,
            inputBytes: candidate.analysis.prompts.map(p => p.serializedBytes),
            wireDigests: candidate.analysis.outputs.map(o => o.digest),
            decodedDigests: candidate.analysis.outputs.map(o => o.decodedDigest),
            renderedDigests: candidate.analysis.outputs.map(o => o.renderedDigest ?? null),
            fullTextDigest: digest(text),
            completeQuantityText: true,
            checks: candidate.checks,
            analysisChecks: candidate.analysis.analysisChecks
        };
    }
}

function sameLocation(a: string[], b: string[]) { return JSON.stringify(a) === JSON.stringify(b); }
for (const [path, digest] of tracked)
    assert.equal(sha(readFileSync(path)), digest, 'ORIGINAL_CHANGED:' + path);
for (const [path, digest] of Object.entries(sourceSha256))
    assert.equal(sha(readFileSync(path)), digest, 'SOURCE_CHANGED_DURING_REPLAY:' + path);
const report = {
    version: 't08a-quantity-protocol-replay-v1',
    caseId,
    series,
    providerCalls: 0,
    independentLabelsRead: false,
    original: {
        artifactSha256: sha(artifact),
        status: record.outcome.status,
        failure: record.outcome.code,
        calls: audit.calls,
        runs: audit.runs,
        promptVersion: audit.promptVersion,
        analysisChecks: audit.analysisChecks
    },
    validatorVersion: JOURNAL_VALIDATOR_VERSION,
    newPromptVersion: JOURNAL_PROMPT_VERSION,
    outputs,
    selectedResponseIndex: outputs.find(o => o.issues.length === 0)?.index ?? null,
    upgradedEnvelopes,
    normalMock,
    sourceSha256,
    sourceUnchangedDuringReplay: true,
    environment: {
        node: process.version,
        platform: process.platform,
        arch: process.arch
    },
    originalFiles: Object.fromEntries(tracked)
};
mkdirSync(directory, { recursive: true });
writeFileSync(outputPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({
    outputPath,
    providerCalls: 0,
    selectedResponseIndex: report.selectedResponseIndex,
    issues: outputs.map(o => o.issues),
    upgradedEnvelopes,
    normalMock
}));
