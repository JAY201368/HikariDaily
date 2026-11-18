/** Read-only replay of the first-issue incident. Output contains digests,
 * controlled locations and received usage. Original artifacts stay in PostgreSQL. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import { allCopies, sectionPlan } from '../../../src/content/journal';
import { finalizeReaderSections } from '../../../src/content/journal/editorial';
import { decodePromptAliases } from '../../../src/server/journal/generation/aliases';
import {
    AIAnalysisSchema, AIAnalysisWireSchema, EditorialSchema, JournalGenerationAuditSchema,
    JOURNAL_VALIDATOR_VERSION, type JournalGenerationAudit, type ModelArtifact,
} from '../../../src/server/journal/generation/contracts';
import { compileAnalysisQuantities } from '../../../src/server/journal/generation/quantity-protocol';
import { diagnoseJournalIssues } from '../../../src/server/journal/generation/service';
import { checkJournal, validateAIAnalysis, validateEditorial } from '../../../src/server/journal/generation/validation';
import { readEvidence } from '../../../src/server/journal/store/artifacts';
import { candidateDigest, digest, generationAnalysisDigest } from '../../../src/server/journal/store/contracts';
import { createGenerationStore } from '../../../src/server/journal/generation/store';

const incidentFences = [6, 7, 18, 22, 31, 32, 38, 41, 43, 47, 48, 49, 52, 53, 54, 55, 62, 64, 66, 67, 68];
const reasonCodes = [
    'quantity-path', 'quantity-display-precision', 'analysis-knowledge-scope', 'analysis-fact-scope',
    'quantity-range', 'defensive-disclaimer', 'free-physical-claim',
] as const;
const sha = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const wireSha = (value: unknown) => sha(JSON.stringify(value));
const historicalDirectory = resolve(process.argv[2] ?? '/tmp/hikari-t08-live');
const historicalFiles = await Promise.all([1, 2, 3].map(async call => {
    const path = resolve(historicalDirectory, `response-t08-live-1794858655196:${call}.json`);
    try {
        const source = await readFile(path);
        const payload = JSON.parse(source.toString('utf8'));
        return { path, sha256: sha(source), wireDigest: wireSha(payload.output), payload };
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        return null;
    }
}));

function replayOutputs(audit: JournalGenerationAudit, models: ModelArtifact) {
    let ai: ReturnType<typeof AIAnalysisSchema.parse> | null = null;
    return audit.outputs.map((output, index) => {
        if (!output.output) return { index, purpose: output.purpose, originalWireDigest: output.digest, status: 'output-unavailable' as const, issues: [] };
        const analysis = output.purpose === 'journal-analysis';
        const usesQuantityWire = audit.promptVersion === 'journal-prompts-v6';
        const schema = analysis ? usesQuantityWire ? AIAnalysisWireSchema : AIAnalysisSchema : EditorialSchema;
        // JSONB stores the original data with canonical key order. Parse the
        // wire through its own schema before comparing its original digest.
        const historical = audit.promptVersion === 'journal-prompts-v1' ? historicalFiles[index] : null;
        if (historical) {
            assert.equal(historical.payload.promptVersion, audit.promptVersion);
            assert.equal(historical.payload.purpose, output.purpose);
            assert.equal(historical.wireDigest, output.digest, 'ORIGINAL_V2_WIRE_DIGEST_MISMATCH');
        }
        const originalWire = historical?.payload.output ?? output.wire;
        const parsedWire = originalWire == null ? null : schema.parse(originalWire);
        const wireDigestVerified = parsedWire == null ? null : wireSha(parsedWire) === output.digest;
        if (parsedWire != null) assert(wireDigestVerified, 'ORIGINAL_WIRE_DIGEST_MISMATCH');
        const decoded = parsedWire == null ? output.output : decodePromptAliases(parsedWire, audit.supportIndex);
        assert.equal(digest(decoded), digest(output.output), 'ORIGINAL_ALIAS_MAPPING_MISMATCH');
        if (output.decodedDigest != null) assert.equal(wireSha(decoded), output.decodedDigest, 'ORIGINAL_DECODED_DIGEST_MISMATCH');
        const validation = (input: string[]) => diagnoseJournalIssues(input, models, audit.knowledge, audit.supportIndex);
        let issues: string[], quantityPath: string[] | null = null;
        let quantityRequest: ReturnType<typeof AIAnalysisWireSchema.parse>['sunset']['reason'][number]['quantities'][number] | undefined;
        if (analysis) {
            try {
                ai = usesQuantityWire
                    ? compileAnalysisQuantities(AIAnalysisWireSchema.parse(decoded), models, audit.supportIndex)
                    : AIAnalysisSchema.parse(decoded);
                if (output.rendered) assert.equal(digest(ai), digest(output.rendered), 'ORIGINAL_RENDERED_ANALYSIS_MISMATCH');
                if (output.renderedDigest != null) assert.equal(wireSha(ai), output.renderedDigest, 'ORIGINAL_RENDERED_DIGEST_MISMATCH');
                issues = validateAIAnalysis(ai, models, audit.knowledge, audit.supportIndex);
            } catch (error) {
                if (!(error instanceof Error) || !error.message.startsWith('quantity-')) throw error;
                issues = [error.message];
                const location = /^(?:quantity-path|quantity-display-precision|quantity-range):(.+)\/reason\[(\d+)\]\/quantities\[(\d+)\]$/u.exec(error.message);
                if (location) {
                    const wire = AIAnalysisWireSchema.parse(decoded);
                    const [scope, reason, quantity] = location.slice(1);
                    const blocks = scope === 'sunset' ? wire.sunset.reason
                        : wire.opportunities.find(item => item.id === scope)?.reason
                        ?? wire.tradeoffs.find(item => item.windowId === scope)?.reason;
                    quantityRequest = blocks?.[Number(reason)]?.quantities[Number(quantity)];
                    if (quantityRequest && 'path' in quantityRequest.ref) quantityPath = [...quantityRequest.ref.path].map(String);
                }
            }
        } else {
            const plan = sectionPlan(models);
            const sections = EditorialSchema.parse(decoded).sections.map(section => ({
                ...section, factIds: plan.find(part => part.id === section.id)?.factIds ?? [],
            }));
            issues = validateEditorial({ sections: finalizeReaderSections(sections).sections }, models, audit.knowledge);
        }
        return {
            index, purpose: output.purpose, originalWireDigest: output.digest, wireDigestVerified,
            originalDecodedDigest: output.decodedDigest ?? null, decodedContentDigest: digest(decoded),
            wireFile: historical ? { path: historical.path, sha256: historical.sha256, requestId: historical.payload.requestId } : null,
            status: 'replayed' as const, issues: validation(issues), quantityPath, quantityRequest: quantityRequest ?? null,
        };
    });
}

const connectionString = process.env.HIKARI_DATABASE_URL;
if (!connectionString) throw new Error('HIKARI_DATABASE_URL_REQUIRED');
const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
const store = createGenerationStore({ pool, now: () => new Date() });
const client = await pool.connect();
try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const rows = (await client.query(`
        SELECT j.id AS job_id, j.place_id, j.local_date::text AS local_date, j.target_identity,
               j.generation_version::text, j.evidence_id, j.versions, a.attempt, a.retry_cycle, a.fence::text, a.outcome,
               a.failure AS attempt_failure, a.started_at, a.finished_at, j.status, g.digest AS audit_digest,
               g.payload AS audit, c.digest AS candidate_digest, c.payload AS candidate, c.validation,
               c.validation_version, c.content_generated_at,
               (SELECT COUNT(*)::int FROM journal_editions e WHERE e.job_id=j.id) AS edition_count
        FROM journal_attempts a JOIN journal_jobs j ON j.id=a.job_id
        LEFT JOIN journal_generation_analysis g ON g.job_id=a.job_id AND g.fence=a.fence
        LEFT JOIN journal_candidates c ON c.job_id=a.job_id AND c.fence=a.fence
        WHERE j.kind='generate' AND a.fence=ANY($1::bigint[]) ORDER BY a.fence`, [incidentFences])).rows;
    assert.deepEqual(rows.map(row => Number(row.fence)), incidentFences, 'INCIDENT_ATTEMPT_MISSING');
    async function replayCase(row: typeof rows[number]) {
        const audit = JournalGenerationAuditSchema.parse(row.audit);
        const fence = Number(row.fence);
        assert.equal(generationAnalysisDigest(row.job_id, fence, row.evidence_id, row.audit), row.audit_digest, 'AUDIT_DIGEST_MISMATCH');
        assert.equal(digest(audit), digest(row.audit), 'AUDIT_SCHEMA_CHANGED_STORED_DATA');
        const stored = await readEvidence(client, row.evidence_id, store.options);
        assert(stored, 'INCIDENT_EVIDENCE_MISSING');
        const models = stored.analysis.models;
        assert.deepEqual(audit.evidenceIdentity, {
            weatherId: stored.weather.id, photographyInputHash: models.photography.inputHash, sunsetInputHash: models.sunset.input.hash,
        });
        const replay = replayOutputs(audit, models);
        const analysisChecks = audit.analysisChecks?.issues ?? [];
        const recordedIssues = diagnoseJournalIssues([
            ...analysisChecks, ...audit.checks.issues,
            ...audit.prompts.flatMap(prompt => prompt.correctionIssues ?? []),
        ], models, audit.knowledge, audit.supportIndex);
        let candidate = null;
        if (row.candidate) {
            assert.equal(candidateDigest(row.candidate, row.content_generated_at.toISOString(), row.audit_digest), row.candidate_digest);
            const body = store.options.bodySchema.parse(row.candidate.body);
            assert(allCopies(body).length > 0);
            candidate = {
                digest: row.candidate_digest, validation: row.validation, validator: row.validation_version,
                contentGeneratedAt: row.content_generated_at, bodyDigest: digest(row.candidate.body),
                storedAiDigest: digest(audit.ai), storedFusionDigest: digest(audit.fusion),
                currentChecks: diagnoseJournalIssues(
                    checkJournal(body, models, audit.fusion, audit.ai, audit.knowledge).issues,
                    models, audit.knowledge, audit.supportIndex,
                ),
            };
        }
        return {
            jobId: row.job_id, placeId: row.place_id, localDate: row.local_date, targetIdentity: row.target_identity,
            targetVersion: Number(row.generation_version), evidenceId: row.evidence_id, targetVersions: row.versions,
            attempt: row.attempt, fence, retryCycle: row.retry_cycle, attemptOutcome: row.outcome,
            attemptFailure: row.attempt_failure, startedAt: row.started_at, finishedAt: row.finished_at,
            historicalJobStatus: row.status, editions: row.edition_count, auditDigest: row.audit_digest,
            originalPrompt: audit.promptVersion, originalValidator: audit.checks.version, failure: audit.failure,
            historicalBranchDetails: null, supportAliasDigest: digest(audit.supportIndex),
            supportAliasCount: Object.keys(audit.supportIndex).length, candidate, recordedIssues, replay,
            calls: audit.attempts.map((call, index) => ({
                purpose: call.purpose, durationMs: call.durationMs, outcome: call.outcome, code: call.code,
                inputBytes: audit.prompts[index]?.serializedBytes ?? null, deadline: null,
                usage: call.execution?.usage ?? null,
                model: call.execution?.requested.model ?? null, effort: call.execution?.requested.effort ?? null,
            })),
        };
    }
    const cases: Awaited<ReturnType<typeof replayCase>>[] = [];
    for (const row of rows) cases.push(await replayCase(row));
    const coverage = Object.fromEntries(reasonCodes.map(reason => [
        reason, cases.filter(entry => entry.originalValidator === JOURNAL_VALIDATOR_VERSION).flatMap(entry => entry.replay.flatMap(output => output.issues.some(issue => issue.code === reason)
            ? [{fence: entry.fence, output: output.index}] : [])),
    ]));
    for (const reason of reasonCodes) assert(coverage[reason].length, `ORIGINAL_REASON_UNREPRODUCED:${reason}`);
    assert.deepEqual(cases.find(entry => entry.fence === 53)!.replay[1].quantityPath, ['peak', 'azimuthRange']);
    assert.deepEqual(cases.find(entry => entry.fence === 54)!.calls.map(call => call.durationMs), [523535, 531018]);
    assert.deepEqual(cases.filter(entry => entry.failure === 'cancelled').map(entry => entry.fence), [32, 41, 43, 49, 62, 68]);
    for (const fence of [48, 52]) assert.deepEqual(cases.find(entry => entry.fence === fence)!.calls.map(call => [call.durationMs, call.usage]), [[600025, null]]);
    assert.deepEqual(cases.filter(entry => entry.candidate).map(entry => [
        entry.fence, entry.candidate?.validator, entry.candidate?.validation, entry.attemptOutcome, entry.editions,
    ]), [[6, 'journal-validator-v2', 'passed', 'superseded', 0], [7, 'journal-validator-v2', 'passed', 'lease_expired', 0]]);
    console.log(JSON.stringify({
        schemaVersion: 'journal-first-issue-replay-v1', asOf: new Date().toISOString(),
        replayValidator: JOURNAL_VALIDATOR_VERSION, providerCalls: 0, coverage, cases,
    }, null, 2));
} finally {
    await client.query('ROLLBACK');
    client.release();
    await pool.end();
}
