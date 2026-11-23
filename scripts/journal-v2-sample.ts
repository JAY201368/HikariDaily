import { randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { realpath, stat, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { allCopies, renderJournalCopy, sectionPlan } from '../src/content/journal';
import fieldcraft from '../src/content/knowledge/original-fieldcraft.v1.json';
import { knowledgeReferences, publicKnowledge, readPreparedKnowledge } from '../src/server/journal/generation/knowledge';
import { projectBrief } from '../src/server/journal/generation/v2/brief';
import type { JournalV2RunIdentity } from '../src/server/journal/generation/v2/checkpoint-port';
import { JOURNAL_V2_LIMITS, JOURNAL_V2_PROTOCOL } from '../src/server/journal/generation/v2/contracts';
import { JournalV2EngineError, runJournalV2, type JournalV2StageEvent } from '../src/server/journal/generation/v2/engine';
import { GENERATION_LEASE_MS } from '../src/server/journal/generation/store';
import { MAX_ATTEMPTS } from '../src/server/journal/jobs/policy';
import { callSiteModel, SiteModelError, type SiteModelExecution, type SiteModelRequest } from '../src/server/journal/model';
import { assertSiteConfigVersion, decryptSiteCredential, loadSiteConfig } from '../src/server/journal/model/config';
import { digest, fail, JournalStoreError, type GenerationVersions } from '../src/server/journal/store/contracts';
import { createPgJournalCheckpointStore } from '../src/server/journal/store/v2-checkpoints';
import { closeDatabase, getPool, query, transaction } from '../src/server/workspace/db';
import { WorkspaceError } from '../src/server/workspace/errors';
import { assertKnowledgeActive, importKnowledge } from '../src/server/workspace/knowledge';
import { frozenCapture, frozenKnowledge, samples } from '../tests/fixtures/journal-generation/blocks/samples';

const CASE_IDS = ['ordinary', 'multi-window', 'missing'] as const;
const databaseName = /^[a-z][a-z0-9_]{0,57}_test$/u;
const repository = fileURLToPath(new URL('..', import.meta.url));
const operatorInput = z.strictObject({
    database: z.string().regex(databaseName),
    case: z.enum(CASE_IDS),
    runId: z.uuid(),
    configVersion: z.number().int().positive(),
    provider: z.enum(['openai-compatible', 'codex-subscription']),
    maxProviderCalls: z.number().int().min(1).max(99),
});

class SampleError extends Error {}
const sampleError = (code: string): never => { throw new SampleError(code); };

export async function prepareFrozenSample(caseId: (typeof CASE_IDS)[number]) {
    const sample = samples.cases.find(candidate => candidate.id === caseId)!;
    const models = frozenCapture(sample.id);
    const prepared = await frozenKnowledge(models);
    if (models.evidence.id !== sample.weatherId || Date.parse(models.photography.assessedAt) !== Date.parse(sample.assessedAt) ||
        models.evidence.target.localDate !== sample.targetDate || prepared.knowledgeSnapshot.selectionDigest !== sample.knowledgeSelectionDigest ||
        sectionPlan(models).length !== sample.editorialBlocks)
        sampleError('SAMPLE_FROZEN_INPUT_MISMATCH');
    const {rows: [source]} = await query('SELECT id FROM knowledge_sources WHERE id=$1', [fieldcraft.source.id]);
    if (!source) {
        try { await importKnowledge(fieldcraft); }
        catch (error) {
            if (!(error instanceof WorkspaceError && error.code === 'KNOWLEDGE_VERSION_CONFLICT')) throw error;
        }
    }
    // Resolve the manifest's exact selections through the real, locally authoritative public corpus.
    await readPreparedKnowledge(models, prepared, publicKnowledge.authority, undefined, true);
    return {sample, models, ...prepared};
}

type FrozenSample = Awaited<ReturnType<typeof prepareFrozenSample>>;
type Claim = {identity: JournalV2RunIdentity; fence: number; token: string; claimedAt: number; originalClaimedAt: number};

export async function claimFrozenSample(
    prepared: FrozenSample, runId: string, configVersion: number, invocation: string,
    {leaseMs = GENERATION_LEASE_MS, signal}: {leaseMs?: number; signal?: AbortSignal} = {},
): Promise<Claim> {
    const {models, knowledge, knowledgeSnapshot} = prepared;
    const {locationId: placeId, localDate} = models.evidence.target;
    const evidenceId = models.evidence.id, knowledgeDigest = knowledgeSnapshot.selectionDigest;
    const versions: GenerationVersions = {
        evidence: models.evidence.schemaVersion,
        models: {photography: models.photography.modelVersion, sunset: models.sunset.modelVersion},
        parameters: samples.contracts.modelVersions,
        fusion: JOURNAL_V2_PROTOCOL, knowledge: knowledgeSnapshot.policyVersion,
        prompt: JOURNAL_V2_PROTOCOL, siteConfig: configVersion, knowledgeReferences: knowledgeReferences(knowledge),
    };
    const target = digest({runId, invocation, placeId, localDate, evidenceId, versions, knowledgeDigest});
    async function claimOnce() {
        return transaction(async client => {
            await assertSiteConfigVersion(client, configVersion);
            await client.query('INSERT INTO journal_places (id, target, pinned) VALUES ($1,$2,true) ON CONFLICT DO NOTHING', [placeId, models.evidence.target]);
            await client.query('INSERT INTO journal_days (place_id, local_date) VALUES ($1,$2) ON CONFLICT DO NOTHING', [placeId, localDate]);
            const {rows: [day]} = await client.query<{generation_version: string; desired_identity: string | null}>(`
                SELECT generation_version,desired_identity FROM journal_days WHERE place_id=$1 AND local_date=$2 FOR UPDATE`, [placeId, localDate]);
            const {rows: [previous]} = await client.query<{
                id: string; target_identity: string; fence: string; attempt: number; status: string; active: boolean;
            }>(`SELECT id,target_identity,fence,attempt,status,COALESCE(lease_expires_at>clock_timestamp(),false) AS active
                FROM journal_jobs WHERE place_id=$1 AND local_date=$2 AND generation_version=$3 FOR UPDATE`, [placeId, localDate, day.generation_version]);
            const existing = previous?.id === runId ? previous : null;
            if (!existing && (await client.query('SELECT 1 FROM journal_jobs WHERE id=$1', [runId])).rowCount ||
                existing && (existing.target_identity !== target || day.desired_identity !== target))
                return sampleError('SAMPLE_RESUME_INPUT_MISMATCH');
            if (previous?.active) {
                if (existing) return null; // A live claim cannot be replaced. A dead worker stops renewing it.
                return sampleError('SAMPLE_DAY_BUSY');
            }
            if (existing && (existing.attempt >= MAX_ATTEMPTS || existing.status !== 'generating'))
                return sampleError('SAMPLE_JOB_CLOSED');

            const generationVersion = Number(day.generation_version) + Number(!existing);
            const claimedAt = Date.now(), now = new Date(claimedAt), expires = new Date(claimedAt + leaseMs);
            const token = randomUUID();
            if (!existing) {
                await client.query(`INSERT INTO journal_evidence
                    (id,place_id,local_date,source_identity,weather,analysis,projection,captured_at)
                    VALUES ($1,$2,$3,'frozen-t05',$4,$5,'{}',$6) ON CONFLICT (id) DO NOTHING`,
                [evidenceId, placeId, localDate, models.evidence, models, models.photography.assessedAt]);
                await client.query(`INSERT INTO journal_jobs (id,place_id,local_date,kind,dedupe_key,target_identity,
                    generation_version,evidence_id,versions,available_at,created_at,updated_at)
                    VALUES ($1,$2,$3,'generate','t05:' || $1::uuid::text,$4,$5,$6,$7,$8,$8,$8)`,
                [runId, placeId, localDate, target, generationVersion, evidenceId, versions, now]);
                await client.query(`UPDATE journal_days SET generation_version=$3,desired_identity=$4,generation_evidence_id=$5
                    WHERE place_id=$1 AND local_date=$2`, [placeId, localDate, generationVersion, target, evidenceId]);
            } else {
                await client.query(`UPDATE journal_attempts SET finished_at=$3,outcome='lease_expired'
                    WHERE job_id=$1 AND fence=$2 AND outcome IS NULL`, [runId, existing.fence, now]);
            }
            const {rows: [job]} = await client.query<{fence: string; attempt: number}>(`UPDATE journal_jobs
                SET lease_token=$2,lease_expires_at=$3,updated_at=$4,fence=nextval('journal_fence_seq'),attempt=attempt+1,status='generating'
                WHERE id=$1 RETURNING fence,attempt`, [runId, token, expires, now]);
            await client.query(`INSERT INTO journal_attempts (job_id,fence,attempt,started_at,retry_cycle)
                VALUES ($1,$2,$3,$4,0)`, [runId, job.fence, job.attempt, now]);
            const {rows: [first]} = await client.query<{started_at: Date}>('SELECT started_at FROM journal_attempts WHERE job_id=$1 AND attempt=1', [runId]);
            return {identity: {jobId: runId, placeId, localDate, generationVersion, evidenceId, configVersion, knowledgeDigest,
                protocolVersion: JOURNAL_V2_PROTOCOL}, fence: Number(job.fence), token, claimedAt, originalClaimedAt: first.started_at.getTime()};
        });
    }
    for (;;) {
        signal?.throwIfAborted();
        const claim = await claimOnce();
        if (claim) return claim;
        // Recheck often enough to allow quick interruption recovery without holding a connection.
        await sleep(Math.min(1000, leaseMs / 4), undefined, {signal});
    }
}

export async function withSampleLease<T>(
    claim: Claim, work: (signal: AbortSignal) => Promise<T>, leaseMs = GENERATION_LEASE_MS, signal?: AbortSignal,
): Promise<T> {
    const lease = new AbortController();
    let heartbeat: Promise<void> | undefined;
    const timer = setInterval(() => {
        if (lease.signal.aborted || heartbeat) return;
        heartbeat = (async () => {
            const renewed = await query(`UPDATE journal_jobs SET lease_expires_at=clock_timestamp()+$4*interval '1 millisecond'
                WHERE id=$1 AND fence=$2 AND lease_token=$3 AND status='generating' AND lease_expires_at>clock_timestamp()`,
            [claim.identity.jobId, claim.fence, claim.token, leaseMs]);
            if (!renewed.rowCount) fail('LEASE_LOST');
        })().catch(error => lease.abort(error)).finally(() => { heartbeat = undefined; });
    }, leaseMs / 4);
    try { return await work(signal ? AbortSignal.any([signal, lease.signal]) : lease.signal); }
    finally {
        clearInterval(timer);
        await heartbeat;
        // Graceful exit permits an immediate repeat, preserving the original deadline.
        await query(`UPDATE journal_jobs SET lease_expires_at=clock_timestamp()
            WHERE id=$1 AND fence=$2 AND lease_token=$3 AND status='generating'`, [claim.identity.jobId, claim.fence, claim.token]);
    }
}

export function bindSampleCheckpoint(prepared: FrozenSample, {identity, token, fence}: Claim) {
    const references = knowledgeReferences(prepared.knowledge);
    async function assertLeaseAndAuthority(client: PoolClient) {
        // Use real lease time and the frozen place/date independently. The sampler never publishes.
        await assertSiteConfigVersion(client, identity.configVersion);
        const {rowCount} = await client.query(`SELECT 1 FROM journal_days d
            JOIN journal_jobs j ON (j.place_id,j.local_date)=(d.place_id,d.local_date)
            JOIN journal_places p ON p.id=d.place_id
            WHERE j.id=$1 AND j.lease_token=$2 AND j.fence=$3 AND j.lease_expires_at>clock_timestamp()
              AND j.status='generating' AND j.kind='generate' AND d.place_id=$4 AND d.local_date=$5
              AND d.generation_version=$6 AND d.generation_evidence_id=$7 AND d.desired_identity=j.target_identity
              AND j.versions->>'siteConfig'=$8::text AND p.pinned
            FOR SHARE OF d,j,p`, [identity.jobId, token, fence, identity.placeId, identity.localDate, identity.generationVersion,
            identity.evidenceId, identity.configVersion]);
        if (!rowCount) fail('LEASE_LOST');
        await assertKnowledgeActive(client, references);
    }
    return {
        store: createPgJournalCheckpointStore({pool: getPool(), identity, assertLeaseAndAuthority}),
        authorizeDispatch: assertLeaseAndAuthority,
        verifyAuthority: async (signal: AbortSignal) => {
            signal.throwIfAborted();
            await transaction(assertLeaseAndAuthority);
        },
    };
}

function safeCode(error: unknown) {
    if (error instanceof SiteModelError || error instanceof JournalV2EngineError || error instanceof JournalStoreError) return error.code;
    if (error instanceof WorkspaceError && error.code === 'KNOWLEDGE_CHANGED') return error.code;
    if (error instanceof Error && error.name === 'AbortError') return 'SAMPLE_CANCELLED';
    if (error instanceof SampleError || error instanceof Error && ['JOURNAL_V2_DEADLINE', 'KNOWLEDGE_CHANGED'].includes(error.message))
        return error.message;
    return 'SAMPLE_FAILED';
}

function privateFile(path: string, flags: number, limit: number) {
    const fd = openSync(path, flags | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
    const info = fstatSync(fd);
    if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0 || info.nlink !== 1 || info.size > limit) {
        closeSync(fd);
        return sampleError('SAMPLE_PRIVATE_FILE_REQUIRED');
    }
    return fd;
}

async function privateDirectory(path: string) {
    const directory = await realpath(path), info = await stat(directory);
    const location = relative(repository, directory);
    if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0 ||
        !(location.startsWith('../') || location === '..' || location.startsWith('temp/')))
        return sampleError('SAMPLE_PRIVATE_DIRECTORY_REQUIRED');
    return directory;
}

async function connectIsolatedDatabase(database: string) {
    let url: URL;
    try { url = new URL(process.env.HIKARI_V2_SAMPLE_DATABASE_URL ?? ''); } catch { return sampleError('SAMPLE_DATABASE_REQUIRED'); }
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !['127.0.0.1', '[::1]'].includes(url.hostname) ||
        !url.port || url.port === '5432' || url.pathname !== `/${database}` || url.search || url.hash)
        return sampleError('SAMPLE_DATABASE_NOT_ISOLATED');
    process.env.HIKARI_DATABASE_URL = url.href;
    const {rows: [actual]} = await query<{database: string; schema: string}>('SELECT current_database() AS database,current_schema() AS schema');
    if (actual.database !== database || actual.schema !== 'public') return sampleError('SAMPLE_DATABASE_MISMATCH');
    const {rows: [guard]} = await query<{ready: boolean}>(`
        SELECT EXISTS (SELECT 1 FROM workspace_migrations WHERE version='029_journal_v2_checkpoints.sql')
            AND NOT EXISTS (SELECT 1 FROM accounts) AND NOT EXISTS (SELECT 1 FROM journal_editions)
            AND NOT EXISTS (SELECT 1 FROM journal_jobs WHERE dedupe_key NOT LIKE 't05:%') AS ready`);
    if (!guard.ready) return sampleError('SAMPLE_DATABASE_NOT_DISPOSABLE');
}

type CallStart = {
    type: 'call'; requestId: string; purpose: string; operation: SiteModelRequest['operation']; sectionIds: readonly string[];
    stream: boolean; escalation: boolean; at: number;
};
type CallEnd = {type: 'receipt'; requestId: string; code: string | null; execution: SiteModelExecution | null; at: number};
type StreamProgress = {type: 'stream-progress'; requestId: string;
    phase: Parameters<NonNullable<SiteModelRequest['onHttpStreamProgress']>>[0]; at: number};
type RecordLine = CallStart | CallEnd | StreamProgress | {type: 'authorized'; requestId: string} |
    ({type: 'stage'; fence: number; at: number} & JournalV2StageEvent);

function reportedExecution(execution: SiteModelExecution | undefined): SiteModelExecution | null {
    if (!execution) return null;
    const {configVersion, requestId, purpose, promptVersion, requested, observed, runtimeVersion,
        usage, durationMs, finishedAt, isolation, receipt} = execution;
    return {configVersion, requestId, purpose, promptVersion, requested, observed, runtimeVersion,
        usage, durationMs, finishedAt, isolation, receipt};
}

function summarize(records: RecordLine[]) {
    const outcomes = new Map(records.flatMap(record => record.type === 'receipt' ? [[record.requestId, record] as const] : []));
    const authorized = new Set(records.flatMap(record => record.type === 'authorized' ? [record.requestId] : []));
    const calls = records.flatMap(record => {
        if (record.type !== 'call') return [];
        const result = outcomes.get(record.requestId), execution = result?.execution;
        const wasAuthorized = authorized.has(record.requestId);
        const dispatch = execution?.receipt?.dispatchState ?? (wasAuthorized ? 'possibly-dispatched' : 'not-dispatched');
        return [{...record, authorized: wasAuthorized, dispatch, code: result?.code ?? null,
            observedResult: result !== undefined, callWallMs: result ? result.at - record.at : null, execution: execution ?? null}];
    });
    const provider = calls.filter(call => call.dispatch !== 'not-dispatched');
    const usage = provider.map(call => call.execution?.usage);
    const amount = (values: (number | null | undefined)[]) => {
        const measured = values.filter((value): value is number => value != null);
        return {known: measured.length ? measured.reduce((a, b) => a + b, 0) : null, unknownCalls: values.length - measured.length};
    };
    const cachePairs = usage.flatMap(value =>
        value && value.inputTokens !== null && value.cachedInputTokens !== null && value.cachedInputTokens <= value.inputTokens
            ? [[value.inputTokens, value.cachedInputTokens] as const] : []);
    const cacheDenominator = amount(cachePairs.map(pair => pair[0])).known;
    const cacheNumerator = amount(cachePairs.map(pair => pair[1])).known;
    const stageStarts = new Map<string, number>();
    const stages = records.flatMap(record => {
        if (record.type !== 'stage') return [];
        const key = `${record.fence}:${record.stage}`;
        if (record.state === 'started') { stageStarts.set(key, record.at); return []; }
        const startedAt = stageStarts.get(key);
        stageStarts.delete(key);
        return [{fence: record.fence, stage: record.stage, outcome: record.state, wallMs: startedAt === undefined ? null : record.at - startedAt}];
    });
    for (const key of stageStarts.keys()) {
        const [fence, stage] = key.split(':');
        stages.push({fence: Number(fence), stage: stage as JournalV2StageEvent['stage'], outcome: 'failed', wallMs: null});
    }
    const streamProgress = records.filter(record => record.type === 'stream-progress');
    return {phases: stages, calls, streamProgress, metrics: {
        authorizedCalls: authorized.size, dispatchedCalls: provider.filter(call => call.dispatch === 'dispatched').length,
        possiblyDispatchedCalls: provider.filter(call => call.dispatch === 'possibly-dispatched').length,
        modelTimeouts: calls.filter(call => call.code === 'SITE_MODEL_TIMEOUT').length,
        escalationCalls: provider.filter(call => call.escalation).length,
        providerMs: amount(provider.map(call => call.execution?.receipt?.providerDurationMs)),
        dispatchWaitMs: amount(provider.map(call => call.execution?.receipt?.dispatchWaitMs)),
        lockWaitMs: amount(provider.map(call => call.execution?.receipt?.lockWaitMs)),
        inputTokens: amount(usage.map(value => value?.inputTokens)), outputTokens: amount(usage.map(value => value?.outputTokens)),
        totalTokens: amount(usage.map(value => value?.totalTokens)), cachedInputTokens: amount(usage.map(value => value?.cachedInputTokens)),
        cache: {cachedInputTokens: cacheNumerator, inputTokensWithCacheReport: cacheDenominator, callsWithCacheReport: cachePairs.length,
            callsWithoutCacheReport: provider.length - cachePairs.length, rate: cacheDenominator ? cacheNumerator! / cacheDenominator : null},
        stage02MultiWindow: {totalTokens: 1_156_042, cacheRate: 0.008, completed: false},
    }};
}

async function runActual(input: string, outputDir: string, simulateCrash: boolean) {
    const invocationStartedAt = Date.now();
    const specFd = privateFile(input, constants.O_RDONLY, 16 * 1024);
    let spec: z.output<typeof operatorInput>;
    try { spec = operatorInput.parse(JSON.parse(readFileSync(specFd, 'utf8'))); }
    finally { closeSync(specFd); }
    const directory = await privateDirectory(outputDir);
    await connectIsolatedDatabase(spec.database);
    const controller = new AbortController(), cancel = () => controller.abort(new SampleError('SAMPLE_CANCELLED'));
    process.once('SIGINT', cancel);
    process.once('SIGTERM', cancel);
    try {
        const config = await loadSiteConfig(spec.configVersion);
        if (config.provider !== spec.provider) return sampleError('SAMPLE_PROVIDER_MISMATCH');
        if (config.provider === 'openai-compatible') {
            try { decryptSiteCredential(config); }
            catch { return sampleError('SAMPLE_CREDENTIAL_UNAVAILABLE'); }
        }
        const prepared = await prepareFrozenSample(spec.case);
        const claim = await claimFrozenSample(prepared, spec.runId, spec.configVersion, digest({...spec, directory}), {signal: controller.signal});
        await withSampleLease(claim, async signal => {
            const log = privateFile(join(directory, `${spec.runId}.jsonl`), constants.O_CREAT | constants.O_RDWR | constants.O_APPEND, 4 * 1024 * 1024);
            try {
                const records = readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as RecordLine);
                const bound = bindSampleCheckpoint(prepared, claim);
                const prior = await bound.store.load(spec.runId);
                if (!records.length && prior?.run.progress.usage.calls) return sampleError('SAMPLE_METERING_LOST');
                const crashThisClaim = simulateCrash && !records.some(entry =>
                    entry.type === 'stage' && entry.stage === 'editorial' && entry.state === 'completed');
                let permitted = Math.max(records.filter(record => record.type === 'authorized').length, prior?.run.progress.usage.calls ?? 0);
                const record = (entry: RecordLine) => {
                    writeFileSync(log, JSON.stringify(entry) + '\n');
                    records.push(entry);
                    if (entry.type === 'authorized') fsyncSync(log);
                };
                const pending = new Set<Promise<unknown>>();
                async function measured(request: SiteModelRequest) {
                    record({type: 'call', requestId: request.requestId, purpose: request.purpose, operation: request.operation,
                        sectionIds: request.allowedWriteKeys, stream: request.stream === true, escalation: request.modelOverride !== undefined, at: Date.now()});
                    try {
                        const onProgress = request.onHttpStreamProgress;
                        const result = await callSiteModel({...request, ...(onProgress && {onHttpStreamProgress: phase => {
                            onProgress(phase);
                            record({type: 'stream-progress', requestId: request.requestId, phase, at: Date.now()});
                        }}), authorize: async client => {
                            await request.authorize?.(client);
                            if (permitted >= spec.maxProviderCalls) throw new SiteModelError('SITE_MODEL_BUDGET_EXCEEDED');
                            record({type: 'authorized', requestId: request.requestId});
                            permitted++;
                        }});
                        record({type: 'receipt', requestId: request.requestId, code: null, execution: reportedExecution(result), at: Date.now()});
                        return result;
                    } catch (error) {
                        record({type: 'receipt', requestId: request.requestId, code: safeCode(error),
                            execution: reportedExecution(error instanceof SiteModelError ? error.execution : undefined), at: Date.now()});
                        throw error;
                    }
                }
                let outcome: Awaited<ReturnType<typeof runJournalV2>> | null = null;
                let code: string | null = null;
                try {
                    outcome = await runJournalV2({
                        ...bound, identity: claim.identity, proposedRunId: spec.runId, claimStartedAt: claim.originalClaimedAt,
                        models: prepared.models, knowledge: prepared.knowledge, knowledgeCoverage: prepared.coverage,
                        model: config.provider === 'openai-compatible' ? {
                            provider: config.provider, stageParams: config.stageParams, escalationModel: config.escalationModel,
                            maxInFlightPerRun: config.maxInFlightPerRun,
                        } : {provider: config.provider}, signal,
                        callModel: request => {
                            const attempt = measured(request).finally(() => pending.delete(attempt));
                            pending.add(attempt);
                            return attempt;
                        },
                        onStage: event => {
                            record({type: 'stage', fence: claim.fence, at: Date.now(), ...event});
                            if (crashThisClaim && event.stage === 'editorial' && event.state === 'completed') {
                                fsyncSync(log);
                                process.kill(process.pid, 'SIGKILL');
                            }
                        },
                    });
                } catch (error) { code = safeCode(error); }
                const runFinishedAt = Date.now();
                await Promise.allSettled(pending);
                const checkpoint = await bound.store.load(spec.runId);
                const sections = outcome ? allCopies(outcome.body).map(copy => ({
                    ...copy, renderedShort: renderJournalCopy(outcome.body, copy, 'short'), renderedFull: renderJournalCopy(outcome.body, copy, 'full'),
                })) : [];
                const {calls, phases, streamProgress, metrics} = summarize(records);
                const basename = `${spec.runId}-fence-${claim.fence}`;
                const file = `${basename}.json`, readableFile = outcome ? `${basename}.md` : null;
                const summary = {runId: spec.runId, case: spec.case, status: outcome ? 'assembled' : 'failed', code,
                    deadlineAt: checkpoint?.run.deadlineAt ?? new Date(claim.originalClaimedAt + JOURNAL_V2_LIMITS.durationMs).toISOString(),
                    elapsedMs: runFinishedAt - claim.originalClaimedAt, thisClaimMs: runFinishedAt - claim.claimedAt,
                    invocationWallMs: runFinishedAt - invocationStartedAt, sectionCount: sections.length, file, readableFile, metrics};
                if (readableFile) {
                    const copy = sections.map(section => `## ${section.id}\n\n### 短文\n\n${section.renderedShort}\n\n### 全文\n\n${section.renderedFull}\n`).join('\n');
                    await writeFile(join(directory, readableFile), `# ${prepared.sample.targetDate} 逐光日刊\n\n${copy}`, {flag: 'wx', mode: 0o600});
                }
                await writeFile(join(directory, file), JSON.stringify({
                    summary, phases, calls, streamProgress, frozen: prepared.sample,
                    knowledgeSelectionDigest: prepared.knowledgeSnapshot.selectionDigest,
                    profile: {provider: config.provider, version: config.version, revision: config.profileRevision, timeoutMs: config.timeoutMs,
                        maxInFlightPerRun: config.maxInFlightPerRun, outputMode: config.provider === 'openai-compatible' ? config.outputMode : null},
                    brief: projectBrief(prepared.models, prepared.knowledge).brief,
                    assessment: outcome ? {sources: outcome.body.sources, risks: outcome.body.risks, unknowns: outcome.body.unknowns} : null,
                    checkpoint: checkpoint ? {
                        status: checkpoint.run.progress.status, usage: checkpoint.run.progress.usage,
                        technicalRetriesUsed: checkpoint.run.progress.technicalRetriesUsed,
                        fallbackSectionIds: checkpoint.run.progress.fallbackSectionIds,
                        reviews: checkpoint.items.flatMap(item => item.kind === 'review' ? [{
                            unit: item.itemKey.slice('review:'.length),
                            state: item.state,
                            roundsUsed: item.payload.roundsUsed,
                            rounds: item.payload.rounds,
                            pending: item.payload.pending,
                            diagnostics: item.issues.map(({code, fieldPath, reviewDiagnostic}) => ({code, fieldPath, reviewDiagnostic})),
                        }] : []),
                        sections: checkpoint.items.flatMap(item => item.kind === 'section' ? [{id: item.itemKey.slice('section:'.length),
                            state: item.state, revision: item.revision, repairCount: item.repairCount, lastModel: item.lastModel,
                            issues: item.issues.map(issue => issue.code)}] : []),
                    } : null,
                    audit: outcome?.audit ?? null, candidate: outcome?.body ?? null, analysis: outcome?.analysis ?? null, sections,
                }, null, 2) + '\n', {flag: 'wx', mode: 0o600});
                console.info(JSON.stringify(summary));
                if (!outcome) process.exitCode = 1;
            } finally { closeSync(log); }
        }, GENERATION_LEASE_MS, controller.signal);
    } finally {
        process.removeListener('SIGINT', cancel);
        process.removeListener('SIGTERM', cancel);
    }
}

async function main() {
    try {
        const [mode, input, directory, crashFlag, crashStage, ...rest] = process.argv.slice(2);
        const crash = crashFlag === '--simulate-crash-after-stage' && crashStage === 'editorial';
        if (mode !== '--authorized-isolated-provider-run' || !input || !directory || crashFlag !== undefined && !crash || rest.length)
            return sampleError('SAMPLE_AUTHORIZATION_REQUIRED');
        await runActual(input, directory, crash);
    } catch (error) {
        console.error(JSON.stringify({code: safeCode(error)}));
        process.exitCode = 1;
    } finally { await closeDatabase(); }
}

// The contract fixture imports only the claim/checkpoint adapter and uses a local protocol substitute.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
