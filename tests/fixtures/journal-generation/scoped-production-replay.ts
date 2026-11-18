/** Reuse frozen production evidence and knowledge in the normal graph with a
 * deterministic model substitute. The primary connection is read-only. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { z } from 'zod';
import { allCopies, renderJournalCopy } from '../../../src/content/journal';
import { AIAnalysisSchema, AIAnalysisWireSchema, JournalGenerationAuditSchema, JOURNAL_GENERATION_BUDGET } from '../../../src/server/journal/generation/contracts';
import { decodePromptAliases } from '../../../src/server/journal/generation/aliases';
import { createJournalGenerationGraph } from '../../../src/server/journal/generation/graph';
import { compileAnalysisQuantities, quantityDigest } from '../../../src/server/journal/generation/quantity-protocol';
import { type ArtifactObject, decodeArtifact } from '../../../src/server/journal/store/artifacts';
import { WeatherEvidenceSchema } from '../../../src/domain/schemas/evidence';
import { weatherEvidenceId } from '../../../src/server/cache/evidence-key';
import { digest, generationAnalysisDigest } from '../../../src/server/journal/store/contracts';
import { ComputationInputsSchema } from '../../../src/server/journal/store/reuse';
import { outputFor, wireFor, syntheticModel } from './synthetic';

const historical = resolve(homedir(), 'Library/Caches/HikariDaily/first-issue/20261118T180911Z-T10A/manifest.json');
const original = readFileSync(historical), sha = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
assert.equal(sha(original), '398002222fe9abd25de5b0150ae6197ff32bcf1f389b1fb04ea9a4c58e595599');
const baseline = JSON.parse(original.toString('utf8'));
const connectionString = process.env.HIKARI_DATABASE_URL;
assert(connectionString, 'HIKARI_DATABASE_URL_REQUIRED');
const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
const client = await pool.connect();
try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const fence = Number(process.argv[2]), started = performance.now();
    assert([53, 54, 66].includes(fence));
    {
        const saved = baseline.cases.find((item: {fence: number}) => item.fence === fence);
        const row = (await client.query(`
            SELECT a.job_id, a.fence::int, g.evidence_id, g.digest, g.payload, e.computation_inputs, e.computation_identity,
                   e.weather_object_digest, e.weather, e.projection->>'asOf' AS assessed_at
            FROM journal_attempts a
            JOIN journal_generation_analysis g ON a.job_id=g.job_id AND a.fence=g.fence
            JOIN journal_evidence e ON e.id=g.evidence_id
            WHERE a.job_id=$1 AND a.fence=$2
        `, [saved.jobId, fence])).rows[0];
        assert(row);
        assert.equal(row.digest, saved.auditDigest);
        assert.equal(row.evidence_id, saved.evidenceId);
        assert.equal(generationAnalysisDigest(row.job_id, fence, row.evidence_id, row.payload), row.digest);
        const audit = JournalGenerationAuditSchema.parse(row.payload), inputs = ComputationInputsSchema.parse(row.computation_inputs);
        assert.equal(digest(audit), digest(row.payload));
        assert.equal(digest(inputs), row.computation_identity);
        const weatherObject = row.weather_object_digest && (await client.query<ArtifactObject>(
            'SELECT * FROM journal_artifact_objects WHERE digest=$1', [row.weather_object_digest],
        )).rows[0];
        const evidence = WeatherEvidenceSchema.parse(weatherObject ? await decodeArtifact(weatherObject, 'weather') : row.weather);
        assert.equal(evidence.id, audit.evidenceIdentity.weatherId);
        assert.equal(weatherEvidenceId(evidence), inputs.weatherContentIdentity);
        const phases: Record<string, number> = {};
        function phase(name: string, details: Record<string, unknown> = {}) {
            phases[name] = Math.round(performance.now() - started);
            console.error(JSON.stringify({fence, phase: name, elapsedMs: phases[name], ...details}));
        }
        phase('frozen-input-verified');
        const archivedModelInput = audit.prompts[0].input as {
            summary: {
                physical: {peak: {azimuthRange: [number, number]} | null};
                photography: {components: [{start: string; end: string}, ...unknown[]][]};
                comparisons: unknown[][];
                weather: {fetchedAt: string[]; pointId: string | null; sampleFormat: string}[];
            };
        };
        const expected = fence === 53 ? [['peak', 'azimuthRange', 0], ['peak', 'azimuthRange', 1]] : [];
        const mock = syntheticModel((request, call) => {
            if (request.purpose !== 'journal-analysis') return outputFor(request);
            const wire = wireFor(AIAnalysisSchema.parse(outputFor(request)));
            if (fence === 53) {
                assert(archivedModelInput.summary.physical.peak);
                wire.sunset.reason[0].quantities = expected.map(path => ({
                    ref: {kind: 'sunset', id: 'sunset', path},
                    display: {unit: 'deg', mode: 'exact', precision: 0, threshold: null},
                }));
            }
            if (fence === 54) {
                const originalRef = saved.replay[1].quantityRequest.ref;
                const range = archivedModelInput.summary.photography.components[Number(originalRef.id.split(':')[1])][0];
                const input = request.input as {windows: {range: typeof range; opportunityId: string}[]};
                const selected = input.windows.find(window => Date.parse(window.range.start) < Date.parse(range.end)
                    && Date.parse(window.range.end) > Date.parse(range.start));
                assert(selected, 'ORIGINAL_COMPONENT_SCOPE_MISSING');
                const proposal = wire.opportunities.find(item => item.id === selected.opportunityId)!;
                proposal.factIds.push(originalRef.id);
                proposal.reason[0].quantities = [{
                    ref: originalRef,
                    display: {unit: 'deg', mode: call === 1 ? 'exact' : 'approximate', precision: 1, threshold: null},
                }];
            }
            if (fence === 66 && call === 1) wire.opportunities[0].factIds.push(wire.opportunities[1].id);
            return wire;
        });
        let knowledgeChecks = 0;
        const knowledge = {
            retrieve: async (context: {genre: string}) => audit.knowledge.filter(item => item.genre === context.genre).map(item => item.entry),
            assert: async () => { phase(`knowledge-check-${++knowledgeChecks}`); },
        };
        const graph = createJournalGenerationGraph({model: mock.model, checkConfig: async () => {}, knowledge});
        const stream = await graph.stream({input: {
            configVersion: inputs.siteConfigVersion, evidence, solar: inputs.solar, now: row.assessed_at,
            pointId: inputs.observerPointId, photographyParameters: inputs.parameters.photography,
            sunsetParameters: inputs.parameters.sunset, fusionParameters: inputs.parameters.fusion, requestId: `t08b-replay-${fence}`,
            recordDiagnostic: async event => {
                if (event.step === 'call-prepared')
                    phase(event.phase, {bytes: event.inputBytes});
            },
        }}, {streamMode: 'updates'});
        let result: Awaited<ReturnType<typeof graph.invoke>>['execution']['result'];
        for await (const update of stream) {
            for (const [node, value] of Object.entries(update)) {
                phase(node);
                if (node === 'encapsulate_candidate') result = value.execution.result;
            }
        }
        assert(result);
        const analysis = result.status === 'generated' ? result.candidate.analysis : result.analysis;
        const promptBreakdown = analysis.prompts.map(prompt => {
            const input = prompt.input as Record<string, unknown>;
            return Object.fromEntries(Object.entries(input).map(([key, value]) => [key, Buffer.byteLength(JSON.stringify(value))]));
        });
        assert.equal(result.status, 'generated', JSON.stringify({fence, failure: 'reason' in result ? result.reason : null,
            bytes: analysis.prompts.map(prompt => prompt.serializedBytes), issues: analysis.analysisChecks, promptBreakdown}));
        assert.equal(digest(analysis.models.evidence), digest(evidence));
        assert.equal(analysis.models.photography.inputHash, audit.evidenceIdentity.photographyInputHash);
        assert.equal(analysis.models.sunset.input.hash, audit.evidenceIdentity.sunsetInputHash);
        const models = analysis.models;
        const oldIssues = audit.outputs.map((output, index) => {
            const wire = AIAnalysisWireSchema.parse(output.wire);
            assert.equal(quantityDigest(wire), saved.replay[index].originalWireDigest);
            assert.equal(quantityDigest(wire), output.digest);
            const decoded = AIAnalysisWireSchema.parse(decodePromptAliases(wire, audit.supportIndex));
            assert.equal(quantityDigest(decoded), output.decodedDigest);
            assert.equal(digest(decoded), digest(output.output));
            try {
                const restored = compileAnalysisQuantities(decoded, models, audit.supportIndex);
                assert.equal(quantityDigest(restored), output.renderedDigest);
                return null;
            } catch (error) {
                if (!(error instanceof Error) || !error.message.startsWith('quantity-')) throw error;
                return error.message;
            }
        });
        if (fence === 53) assert(oldIssues[1]?.startsWith('quantity-path:'));
        if (fence === 54) assert(oldIssues[1]?.startsWith('quantity-display-precision:'));
        assert.equal(digest(analysis.knowledge), digest(audit.knowledge));
        assert.equal(analysis.models.evidence.samplingPlan.points.length, 61);
        assert.deepEqual(Object.entries(analysis.supportIndex).filter(([id]) => /^s\d+$/u.test(id)).flatMap(([, ids]) => ids).sort(),
            evidence.series.map(row => row.id).sort());
        const dispatched = (analysis.prompts[0].input as {summary: {
            timeIndex: [string, unknown][]; comparisons: unknown[][]; observerPointId: string; fetchTimeIndex: string[];
            weather: {fetchedAtIndices: number[]; scope: 'observer' | 'spatial'}[];
        }}).summary;
        const recoveredComparisons = dispatched.comparisons.map(([id, support, field, point, timeIndex, ...rest]) =>
            [id, support, field, point, ...dispatched.timeIndex[Number(timeIndex)], ...rest]);
        assert.deepEqual(recoveredComparisons, archivedModelInput.summary.comparisons);
        assert.equal(recoveredComparisons.length, evidence.comparisons.length);
        assert.deepEqual(dispatched.weather.map(({fetchedAtIndices, ...rest}) => ({
            ...rest, fetchedAt: fetchedAtIndices.map(index => dispatched.fetchTimeIndex[index]),
            pointId: rest.scope === 'observer' ? dispatched.observerPointId : null,
            sampleFormat: rest.scope === 'observer' ? 'local-values' : 'spatial',
        })), archivedModelInput.summary.weather);
        for (const [index, request] of mock.calls.entries()) {
            const bytes = Buffer.byteLength(JSON.stringify({
                purpose: request.purpose, promptVersion: request.promptVersion, instructions: request.instructions,
                input: request.input, outputSchema: z.toJSONSchema(request.outputSchema),
            }));
            assert.equal(bytes, analysis.prompts[index].serializedBytes);
            assert(bytes <= JOURNAL_GENERATION_BUDGET.inputBytes);
        }
        const selected = analysis.ai!.quantityProtocol!.reasons.flatMap(binding => binding.blocks.flatMap(block => block.quantities));
        if (fence === 53) {
            assert.deepEqual(selected.map(quantity => quantity.ref.path), expected);
            assert.deepEqual(selected.map(quantity => quantity.assertion.value), archivedModelInput.summary.physical.peak!.azimuthRange);
        }
        if (fence === 54) {
            assert.equal(analysis.prompts[1].correctionIssues?.[0].split(':')[0], 'quantity-display-precision');
            assert.equal(selected[0].assertion.approximate, true);
            assert.equal(selected[0].assertion.digits, 1);
        }
        const source = allCopies(result.candidate.body).map(copy => renderJournalCopy(result.candidate.body, copy, 'full')).join('\n');
        assert(selected.every(quantity => source.includes(quantity.originalText)));
        const report = {
            fence, originalAuditDigest: saved.auditDigest, originalWireDigests: saved.replay.map((entry: {originalWireDigest: string}) => entry.originalWireDigest),
            originalEnvelopeBytes: audit.prompts.map(prompt => prompt.serializedBytes), originalQuantityIssues: oldIssues, productionEvidenceId: row.evidence_id,
            computationIdentity: row.computation_identity, weatherObjectDigest: row.weather_object_digest, ...audit.evidenceIdentity,
            exactWeatherDigest: digest(models.evidence), knowledgeDigest: digest(audit.knowledge), points: models.evidence.samplingPlan.points.length,
            series: models.evidence.series.length, physicalFrames: models.sunset.sequence.length,
            comparisons: {count: recoveredComparisons.length, nativeRanges: evidence.comparisons.filter(row => row.validRange !== null).length,
                restoredDigest: digest(recoveredComparisons)},
            inputBytes: analysis.prompts.map(prompt => prompt.serializedBytes), promptBreakdown,
            wireDigests: analysis.outputs.map(output => output.digest), correctionIssues: analysis.prompts[1]?.correctionIssues ?? [],
            proofs: selected.map(quantity => ({
                ref: quantity.ref, assertion: quantity.assertion, supportDigest: quantity.originalSupportDigest,
                originalValue: quantity.originalSupport.value, ranges: quantity.originalSupport.ranges, text: quantity.originalText,
            })),
        };
        assert.equal(sha(readFileSync(historical)), sha(original));
        console.log(JSON.stringify({version: 't08b-production-scoped-replay-v1', providerCalls: 0, node: process.version, platform: process.platform,
            originalManifestDigest: sha(original), elapsedMs: Math.round(performance.now() - started), maxRssKiB: process.resourceUsage().maxRSS, phases, ...report}, null, 2));
    }
} finally {
    await client.query('ROLLBACK');
    client.release();
    await pool.end();
}
