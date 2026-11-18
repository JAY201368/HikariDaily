import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { checkSavedJournalCandidate, createGenerationStore } from '../src/server/journal/generation/store';
import { diagnoseJournalIssues } from '../src/server/journal/generation/service';
import { shanghaiDay } from '../src/server/journal/store/contracts';
import { computationInputs } from '../src/server/journal/store/runtime';

const manifestPath = process.argv[2];
if (!manifestPath || !process.env.HIKARI_DATABASE_URL)
    throw Error('Pass the frozen T10A manifest and a database URL.');
const manifestBytes = await readFile(manifestPath);
const manifest = JSON.parse(manifestBytes.toString('utf8')) as {
    cases: { jobId: string; fence: number; auditDigest: string; candidate: { digest: string } | null }[];
};
const pool = new Pool({
    connectionString: process.env.HIKARI_DATABASE_URL, max: 1,
    options: '-c default_transaction_read_only=on',
});
const now = new Date();
const store = createGenerationStore({pool,now:() => now});
try {
    if ((await pool.query('SHOW transaction_read_only')).rows[0].transaction_read_only !== 'on')
        throw Error('A read-only PostgreSQL connection is required.');
    const originals = manifest.cases.filter(entry => entry.candidate && [6,7].includes(entry.fence));
    if (originals.length !== 2) throw Error('Expected the two frozen candidates.');
    const candidates = [];
    const localDate = shanghaiDay(now);
    const config = (await pool.query("SELECT version,enabled FROM site_inference_configs WHERE id='site'")).rows[0];
    for (const original of originals) {
        const read = await store.candidateSource(original.jobId,original.fence);
        if (!('candidate' in read))
            throw Error(`Cannot rebuild fence ${original.fence} source: ${read.reason}`);
        const candidate = read.candidate;
        const {source,day} = candidate;
        if (source.analysisDigest !== original.auditDigest || source.candidateDigest !== original.candidate?.digest)
            throw Error(`Frozen source differs at fence ${source.fence}`);
        const stored = await store.getEvidence(source.evidenceId);
        if (!stored) throw Error(`Missing immutable evidence for fence ${source.fence}`);
        const strict = checkSavedJournalCandidate(candidate,stored);
        const diagnostic = (issues: string[]) =>
            diagnoseJournalIssues(issues,strict.analysis.models,strict.analysis.knowledge,strict.analysis.supportIndex);
        const sourceInputs = await computationInputs(store,source.evidenceId);
        const sourceDay = await store.read(day);
        const currentDay = await store.read({...day,localDate});
        if (sourceDay.status !== 'available' || currentDay.status !== 'available') throw Error('Day state unavailable');
        const completed = sourceDay.latest ? await store.getCompletedCheck(day,sourceDay.latest.checkSequence) : null;
        const latestInputs = completed ? await computationInputs(store,completed.evidenceId) : null;
        const editions = Number((await pool.query('SELECT count(*) FROM journal_editions WHERE job_id=$1',[source.jobId])).rows[0].count);
        const reasons = [];
        if (day.localDate !== localDate) reasons.push('date-retired');
        if (candidate.jobStatus === 'superseded') reasons.push('source-target-superseded');
        if (candidate.jobStatus === 'failed') reasons.push('source-job-failed');
        if (candidate.targetIdentity !== sourceDay.generation.identity) reasons.push('source-target-no-longer-current');
        if (!config.enabled || config.version !== candidate.payload.versions.siteConfig) reasons.push('site-config-version-changed');
        if (!strict.authored || !strict.sourceMatches || strict.issues.length) reasons.push('current-strict-validation-failed');
        if (!sourceInputs || !latestInputs) reasons.push('verified-computation-inputs-missing');
        candidates.push({
            source,day,editions,sourceJobStatus:candidate.jobStatus,sourceAttemptOutcome:candidate.attemptOutcome,
            validation:{validator:strict.validator,authored:strict.authored,sourceEvidenceMatches:strict.sourceMatches,
                bodyIssues:diagnostic(strict.bodyIssues),analysisIssues:diagnostic(strict.analysisIssues)},
            applicability:{eligible:false,reasons,sourceComputationInputs:!!sourceInputs,
                sourceLatestCheckComputationInputs:!!latestInputs,
                sourceLatestCheck:completed && {sequence:completed.checkSequence,evidenceId:completed.evidenceId,weatherCheckedAt:completed.weatherCheckedAt},
                currentLocalDate:localDate,currentLatestCheck:currentDay.latest && {
                    sequence:currentDay.latest.checkSequence,evidenceId:currentDay.latest.evidenceId,weatherCheckedAt:currentDay.latest.weatherCheckedAt,
                },sourceConfigVersion:candidate.payload.versions.siteConfig,currentConfigVersion:config.version},
        });
    }
    process.stdout.write(JSON.stringify({
        schemaVersion:'journal-recovery-legacy-probe-v1',readOnly:true,providerCalls:0,asOf:now.toISOString(),
        originalManifestSha256:createHash('sha256').update(manifestBytes).digest('hex'),candidates,
    },null,2) + '\n');
} finally {
    await pool.end();
}
