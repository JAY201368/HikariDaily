/** Save an authorized completed public probe and its immutable audit, without
 * another model call or publication. Explicit expected version protects prior
 * work; a historical failed probe may use its own earlier check hour. */
import { readFile, writeFile } from 'node:fs/promises';
import { createGenerationStore, prepareJournalCheck, saveJournalGenerationResult } from '../../../src/server/journal/generation/store';
import { digest } from '../../../src/server/journal/store';
import { allCopies, renderJournalCopy } from '../../../src/content/journal';
import type { JournalGenerationResult } from '../../../src/server/journal/generation/contracts';
import { generationVersions } from '../../../src/server/journal/generation/service';
const directory = process.env.HIKARI_JOURNAL_EVIDENCE_DIR ?? '/tmp/hikari-t08-live';
const options = Object.fromEntries(process.argv.slice(2).map(argument => {
    const separator = argument.indexOf('=');
    if (separator < 0) throw new Error('Use explicit --name=value probe options');
    return [argument.slice(0, separator), argument.slice(separator + 1)];
}));
const file = options['--result'] ?? 'result.json';
if (!/^[\w-]+\.json$/.test(file)) throw new Error('A local probe result filename is required');
const expectedVersion = Number(options['--expected-version'] ?? 0);
const checkHour = options['--check-hour'] === undefined ? null : Number(options['--check-hour']);
if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || checkHour !== null && (!Number.isInteger(checkHour) || checkHour < 0 || checkHour > 23))
    throw new Error('Invalid probe version or hour');
const result: JournalGenerationResult = JSON.parse(await readFile(`${directory}/${file}`, 'utf8'));
const analysis = result.status === 'generated' ? result.candidate.analysis : result.analysis;
// Failure results do not carry candidate versions. Their reviewed probe config
// version must be explicit rather than inferred from the current database.
const failedConfigVersion = Number(options['--config-version']);
if (result.status === 'foundation' && (!Number.isSafeInteger(failedConfigVersion) || failedConfigVersion < 1))
    throw new Error('A reviewed config version is required for a failed probe');
const versions = result.status === 'generated' ? result.candidate.versions : generationVersions(analysis.models, failedConfigVersion, analysis.knowledge, analysis.fusion.parameters);
const models = analysis.models;
const input = {
    evidence: models.evidence, solar: models.solar, now: models.photography.assessedAt, pointId: models.sunset.input.pointId, configVersion: versions.siteConfig, requestId: `t08-save-${Date.now()}`
};
const store = createGenerationStore({
    now: () => new Date()
});
const key = {
    placeId: models.evidence.target.locationId, localDate: models.evidence.target.localDate
};
const before = await store.read(key);
if (before.status !== 'available')
    throw new Error('Journal storage is required');
if (before.edition || before.generation.version !== expectedVersion)
    throw new Error('Existing target must be reviewed before this isolated probe is saved');
const prepared = await prepareJournalCheck(input);
if (digest(prepared.generation) !== digest(versions))
    throw new Error('Generation versions changed');
await store.visit(models.evidence.target);
const check = checkHour === null ? await store.enqueueCurrentCheck(key.placeId) : await store.enqueueCheck(key, checkHour);
const lease = await store.claim({
    kind: 'check', leaseMs: 60000
});
if (!lease || lease.jobId !== check.jobId)
    throw new Error('Unexpected check lease');
const saved = await store.completeCheck(lease, prepared);
const generation = await store.claim({
    kind: 'generate', leaseMs: 60000
});
if (!generation || generation.jobId !== saved.generationJobId)
    throw new Error('Unexpected generation lease');
await store.transition(generation, 'generating');
const ready = await saveJournalGenerationResult(store, generation, result);
const metadata = (await store.pool().query('SELECT digest FROM journal_generation_analysis WHERE job_id=$1 AND fence=$2', [generation.jobId, generation.fence])).rows[0];
const audit = await store.getGenerationAnalysis(metadata.digest);
if (result.status === 'foundation') await store.failAttempt(generation, {code: 'validation-failed'});
const job = await store.inspectJob(generation.jobId);
const evidence = await store.getEvidence(saved.evidenceId);
const body = result.status === 'generated' ? result.candidate.body : result.body;
const reading = allCopies(body).map(copy => `## ${copy.id}\n\n短段：\n${renderJournalCopy(body, copy, 'short')}\n\n全文：\n${renderJournalCopy(body, copy, 'full')}\n`).join('\n');
await writeFile(`${directory}/${file.replace('.json', '-persisted-reading.md')}`, reading);
const report = {
    status: job?.status, resultStatus: result.status, jobId: generation.jobId, fence: generation.fence, evidenceId: saved.evidenceId, candidateDigest: ready.candidate?.digest ?? null, auditDigest: metadata.digest, auditCandidateDigest: audit?.candidateDigest,
    sourceIdentityMatches: evidence?.weather.id === audit?.analysis.evidenceIdentity.weatherId,
    photographyInputMatches: evidence?.analysis.models.photography.inputHash === audit?.analysis.evidenceIdentity.photographyInputHash,
    sunsetInputMatches: evidence?.analysis.models.sunset.input.hash === audit?.analysis.evidenceIdentity.sunsetInputHash,
    modelBytes: Buffer.byteLength(JSON.stringify(evidence?.analysis.models)), auditBytes: Buffer.byteLength(JSON.stringify(audit?.analysis)), published: false, runCount: analysis.runs.length, checks: analysis.checks
};
await writeFile(`${directory}/${file.replace('.json', '-persistence.json')}`, JSON.stringify(report));
console.log(JSON.stringify(report));
process.exit(0);
