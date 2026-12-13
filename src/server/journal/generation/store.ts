/**
 * 文件作用：组装日刊专用存储，准备小时检查并在租约内运行 V3 生成，校验后保存候选和审核信息。
 *
 * 模块调用关系：
 * - 上游调用方：简报、访问与 tick 处理器、日刊调度器，以及 worker 状态和恢复探查脚本。
 * - 下游依赖：journal/store 提供存储，model/config 与 model/index 提供模型配置和调用，v3 与 store/v3-checkpoints 执行可续跑生成，validation 校验候选。
 */
import 'server-only';
import { ArchivalJournalContentSchema } from './archival';
import type { Pool, PoolClient } from 'pg';
import { createJournalStore, type Lease, type SavedCandidateSource, digest, JournalStoreError } from '../store';
import { ArchivalJournalGenerationAuditSchema, JOURNAL_PROMPT_VERSION, JOURNAL_VALIDATOR_VERSION, JournalContentSchema, JournalAnalysisSchema, JournalProjectionSchema, JournalGenerationAuditSchema, generationAudit, type JournalContent, type JournalGenerationAudit, type JournalGenerationResult } from './contracts';
import { generationVersions, JournalGenerationError, projectJournalModels, type GenerationDependencies, type JournalGenerationInput } from './service';
import { checkJournal } from './validation';
import { journalAnalysisStorageCodec, journalComputationInputs, restoreJournalAnalysis } from './persistence';
import { loadSiteConfig } from '../model/config';
import { createJournalKnowledge, canReuseKnowledge, readPreparedKnowledge, selectKnowledge, assertSafeExternal, knowledgeReferences, type PreparedKnowledge } from './knowledge';
import { diagnosticCode, type DiagnosticEvent } from '../store/diagnostics';
import { MAX_ATTEMPTS } from '../jobs/policy';
import { computationInputs } from '../store/runtime';
import { prepareDataOnlyCheck } from '../runtime/preparation';
import { createPgJournalV3CheckpointStore, readV3Accounting } from '../store/v3-checkpoints';
import { createDataOnlyContent } from '../../../content/journal';
import { JOURNAL_V3_PROTOCOL, runJournalV3, type JournalV3Options, type V3Identity } from './v3';
import { readPublishedOriginal } from './persistence';
import { callSiteModel, SiteModelError } from '../model';

export function createGenerationStore(options: {pool?: Pool | null; cacheEntries?: number; now: () => Date}) {
    return createJournalStore({
        ...options, bodySchema: JournalContentSchema, archivalBodySchema: ArchivalJournalContentSchema, analysisSchema: JournalAnalysisSchema, projectionSchema: JournalProjectionSchema,
        generationAnalysisSchema: JournalGenerationAuditSchema, archivalGenerationAnalysisSchema: ArchivalJournalGenerationAuditSchema,
        analysisStorageCodec: journalAnalysisStorageCodec,
        candidateRecoveryValidator: JOURNAL_VALIDATOR_VERSION,
        pendingReprints: body => body.editorial?.pendingGenres ?? [],
    });
}
export type GenerationStore = ReturnType<typeof createGenerationStore>;

export function checkSavedJournalCandidate(
    candidate: SavedCandidateSource<JournalContent, JournalGenerationAudit>,
    stored: NonNullable<Awaited<ReturnType<GenerationStore['getEvidence']>>>,
) {
    const audit = JournalGenerationAuditSchema.safeParse(candidate.analysis);
    const body = candidate.payload.body;
    const models = stored.analysis.models;
    const analysis = audit.success ? restoreJournalAnalysis(audit.data, models) : stored.analysis;
    const sourceMatches = audit.success && stored.evidenceId === candidate.source.evidenceId &&
        audit.data.storedEvidenceId === stored.evidenceId &&
        audit.data.evidenceIdentity.weatherId === models.evidence.id &&
        audit.data.evidenceIdentity.photographyInputHash === models.photography.inputHash &&
        audit.data.evidenceIdentity.sunsetInputHash === models.sunset.input.hash &&
        digest(stored.weather) === digest(models.evidence) &&
        digest(analysis.knowledgeSnapshot ?? null) === digest(stored.analysis.knowledgeSnapshot ?? null) &&
        digest(analysis.knowledge) === digest(stored.analysis.knowledge) &&
        digest(knowledgeReferences(analysis.knowledge)) === digest(candidate.payload.versions.knowledgeReferences);
    const plan = analysis.v3Audit?.plan;
    const planBound = plan?.configVersion === candidate.payload.versions.siteConfig && plan.evidenceId === stored.evidenceId &&
        plan.knowledgeDigest === digest(stored.analysis.knowledge);
    const authored = planBound && audit.success && body.mode === 'ai' && analysis.v3Audit?.plan.protocol === JOURNAL_V3_PROTOCOL && audit.data.failure === null &&
        audit.data.checks.passed && !audit.data.recovery && !audit.data.handoff &&
        audit.data.calls === analysis.v3Audit.usage.calls &&
        candidate.payload.versions.prompt === JOURNAL_PROMPT_VERSION && audit.data.promptVersion === JOURNAL_PROMPT_VERSION &&
        digest(candidate.payload.runs) === digest(audit.data.runs);
    const checks = checkJournal(body, models, analysis.fusion, analysis.knowledge, analysis.v3Audit);
    return {analysis, sourceMatches, authored, issues: checks.issues, validator: checks.version};
}

/** Persist a validated V3 candidate under its original lease. Publication and
 * the head change still happen together after latest-target review. */
export async function saveJournalGenerationResult(store: GenerationStore, lease: Lease, result: JournalGenerationResult) {
    const {analysis, body, versions, generatedAt, runs, checks} = result.candidate;
    const models = analysis.models;
    if (lease.kind !== 'generate' || !lease.evidenceId || lease.placeId !== models.evidence.target.locationId ||
        lease.localDate !== models.evidence.target.localDate || analysis.promptVersion !== JOURNAL_PROMPT_VERSION || digest(versions) !== digest(lease.versions))
        throw new JournalStoreError('TARGET_CHANGED');
    const stored = await store.getEvidence(lease.evidenceId);
    if (!stored || digest(stored.analysis.models) !== digest(models) ||
        digest(stored.analysis.knowledge) !== digest(analysis.knowledge) ||
        digest(stored.analysis.knowledgeSnapshot ?? null) !== digest(analysis.knowledgeSnapshot ?? null))
        throw new JournalStoreError('TARGET_CHANGED');
    const checked = checkJournal(body, models, analysis.fusion, analysis.knowledge, analysis.v3Audit);
    const plan = analysis.v3Audit?.plan;
    if (!plan || plan.evidenceId !== lease.evidenceId || plan.knowledgeDigest !== digest(stored.analysis.knowledge) ||
        plan.configVersion !== lease.versions!.siteConfig) throw new JournalStoreError('TARGET_CHANGED');
    if (body.mode !== 'ai' || !checked.passed || !checks.passed)
        throw new JournalStoreError('INVALID_PUBLIC_PAYLOAD');
    const saved = await store.saveCandidate(lease, body, {generatedAt, runs}, generationAudit(analysis, lease.evidenceId));
    await store.transition(lease, 'validating');
    await store.validateCandidate(lease, {passed: true, version: checked.version});
    return {result, candidate: {lease, digest: saved.digest}};
}

export const GENERATION_LEASE_MS = 60_000;
export const GENERATION_HEARTBEAT_MS = 15_000;
export function maintainGenerationLease(store: GenerationStore, lease: Lease, dependencies: GenerationDependencies, signal?: AbortSignal) {
    const controller = new AbortController(), abort = () => controller.abort();
    signal?.addEventListener('abort', abort, {once: true});
    if (signal?.aborted) abort();
    let error: unknown = null, refreshing = Promise.resolve(), busy = false;
    const timer = setInterval(() => {
        if (controller.signal.aborted || busy) return;
        busy = true;
        refreshing = (async () => {
            try {
                // The heartbeat transaction also checks active date, config and knowledge.
                await store.heartbeat(lease, GENERATION_LEASE_MS);
                await dependencies.checkConfig?.(lease.versions!.siteConfig);
                await dependencies.knowledge?.authority.assert(lease.versions!.knowledgeReferences);
            } catch (cause) {
                error = cause;
                abort();
            } finally {
                busy = false;
            }
        })();
    }, GENERATION_HEARTBEAT_MS);
    return {
        signal: controller.signal,
        get error() { return error; },
        async drained() { await refreshing; },
        async stop() {
            clearInterval(timer);
            signal?.removeEventListener('abort', abort);
            await refreshing;
        },
    };
}

async function activeModelProfile(version: number): Promise<JournalV3Options['model']> {
    const config = await loadSiteConfig(version);
    if (config.provider === 'codex-subscription') return {provider: config.provider};
    const {provider, maxInFlightPerRun, stageParams, escalationModel} = config;
    return {provider, maxInFlightPerRun, stageParams, escalationModel};
}

type LeasedExecutionDependencies = GenerationDependencies & {
    onError?: (error: unknown, lease: Lease) => void;
    leaseWatch?: ReturnType<typeof maintainGenerationLease>;
    claimStartedAt?: number;
};
export async function executeLeasedJournalGeneration(
    store: GenerationStore, active: Lease, input: JournalGenerationInput, dependencies: LeasedExecutionDependencies = {},
) {
    const clock = dependencies.clock ?? Date.now;
    const claimStartedAt = dependencies.claimStartedAt ?? clock();
    if (active.kind !== 'generate' || active.versions?.siteConfig !== input.configVersion ||
        active.versions.prompt !== JOURNAL_PROMPT_VERSION || active.attempt > MAX_ATTEMPTS ||
        !active.evidenceId || !active.generationVersion)
        throw new JournalStoreError('TARGET_CHANGED');
    const target = await store.getEvidence(active.evidenceId);
    if (!target) throw new JournalStoreError('TARGET_CHANGED');
    const inputs = await computationInputs(store, target.evidenceId);
    const {models, knowledge: selected} = target.analysis;
    if (digest(input.evidence) !== digest(target.weather) ||
        active.placeId !== models.evidence.target.locationId || active.localDate !== models.evidence.target.localDate ||
        digest(generationVersions(models, input.configVersion, selected, input.fusionParameters)) !== digest(active.versions) ||
        inputs && digest(journalComputationInputs(input, selected, inputs.goals)) !== digest(inputs))
        throw new JournalStoreError('TARGET_CHANGED');

    // The engine binds its run to the frozen artifact as well as the weather ID.
    // Different artifacts under the same generation version cannot share a checkpoint.
    const identity: V3Identity = {
        jobId: active.jobId, placeId: active.placeId, localDate: active.localDate, generationVersion: active.generationVersion,
        evidenceId: active.evidenceId, configVersion: input.configVersion, knowledgeDigest: digest(selected), protocolVersion: JOURNAL_V3_PROTOCOL,
    };
    const watch = dependencies.leaseWatch ?? maintainGenerationLease(store, active, dependencies, input.signal);
    const assertRunning = () => {
        if (watch.error) throw watch.error;
        if (watch.signal.aborted) throw Object.assign(new Error('ABORTED'), {code: 'ABORTED'});
    };
    const authorize = async (client: PoolClient) => {
        assertRunning();
        await store.assertGenerationDispatch(client, active);
        await input.authorize?.(client);
        assertRunning();
    };
    const checkpoint = createPgJournalV3CheckpointStore({pool: store.pool(), identity, assertLeaseAndAuthority: authorize, now: clock});
    const proposedRunId = crypto.randomUUID();
    let runId = proposedRunId;
    try {
        await store.transition(active, 'generating');
        await store.transaction(authorize);
        assertSafeExternal(models, selected.map(entry => entry.entry));
        const model = dependencies.modelProfile ?? await (dependencies.resolveModelProfile ?? activeModelProfile)(input.configVersion);
        const seed = await store.reprintEdition(active);
        const original = seed && await readPublishedOriginal(store, seed.edition);
        const genre = original?.body.editorial?.pendingGenres.find(g => g === seed?.genre);
        if (seed && (!genre || !original?.analysis.v3Audit || !original.body.editorial?.pendingGenres.length ||
            original.analysis.v3Audit.plan.evidenceId !== active.evidenceId ||
            !checkJournal(original.body, models, original.analysis.fusion, selected, original.analysis.v3Audit).passed)) throw new JournalStoreError('TARGET_CHANGED');
        const result = await runJournalV3({
            ...(genre && original?.analysis.v3Audit && original.body.editorial && {
                onlyGenres: [genre],
                base: {plan: original.analysis.v3Audit.plan, editorial: original.body.editorial},
            }),
            identity, models, knowledge: selected, fusionParameters: input.fusionParameters, store: {
                ...checkpoint,
                async open(...args) {
                    const current = await checkpoint.open(...args);
                    runId = current.runId;
                    return current;
                },
            },
            storedEvidenceId: target.evidenceId,
            model, callModel: dependencies.callModel ?? callSiteModel, claimStartedAt, proposedRunId,
            now: clock, signal: watch.signal, authorizeDispatch: authorize,
            onCallDiagnostic: ({attemptWillRetry, ...event}) => store.recordDiagnostic(active,
                {step: 'v3-call-failed', ...event, retrying: attemptWillRetry}),
            verifyAuthority: async () => {
                await store.transaction(authorize);
                await dependencies.checkConfig?.(input.configVersion);
                await dependencies.knowledge?.authority.assert(active.versions!.knowledgeReferences);
            },
        });
        await watch.drained();
        assertRunning();
        const deadlineMs = Date.parse(result.deadlineAt);
        if (!Number.isFinite(deadlineMs) || clock() >= deadlineMs) {
            await checkpoint.close(runId, 'failed').catch(() => {});
            throw Error('JOURNAL_V3_DEADLINE');
        }
        const {plan, editorial, deadlineAt, technicalRetriesUsed, usage} = result;
        const fusion = plan.fusion;
        const body: JournalContent = {...createDataOnlyContent(models, fusion, selected, target.analysis.knowledgeSnapshot?.coverage ?? 'empty'), mode: 'ai', editorial};
        const v3Audit = {plan, deadlineAt, technicalRetriesUsed, usage, runId, editorialDigest: digest(editorial)};
        const checks = checkJournal(body, models, fusion, selected, v3Audit);
        const analysis = JournalAnalysisSchema.parse({...target.analysis, fusion, v3Audit, checks, calls: usage.calls,
            trace: ['v3-assembled'], promptVersion: JOURNAL_PROMPT_VERSION});
        return await saveJournalGenerationResult(store, active, {
            status: 'generated',
            candidate: {body, analysis, versions: active.versions, projection: projectJournalModels(models, fusion),
                checks, runs: analysis.runs, generatedAt: store.instant().toISOString()},
        });
    } catch (cause) {
        await watch.drained();
        const error = watch.error ?? cause;
        const code = diagnosticCode(error);
        const causeCode = error instanceof Error && error.cause instanceof SiteModelError ? diagnosticCode(error.cause) : null;
        const report: DiagnosticEvent = {step: 'generation-failed', reason: code, ...(causeCode && {causeCode})};
        await store.recordDiagnostic(active, report).catch(auditError => dependencies.onError?.(auditError, active));
        try {
            const interruptedRun = await readV3Accounting(store.pool(), identity, runId);
            const audit = generationAudit({
                ...target.analysis, promptVersion: JOURNAL_PROMPT_VERSION,
                calls: interruptedRun?.usage.calls ?? 0,
                trace: ['v3-generation-failed'], checks: {version: JOURNAL_VALIDATOR_VERSION, passed: false, issues: []},
                ...(interruptedRun && {interruptedRun}),
            }, active.evidenceId, causeCode ?? code);
            try {
                await store.saveGenerationAnalysis(active, audit);
            } catch (saveError) {
                if (!['SITE_CONFIG_CHANGED', 'KNOWLEDGE_CHANGED', 'TARGET_CHANGED', 'LEASE_LOST'].includes(diagnosticCode(saveError)))
                    throw saveError;
                await store.saveRetiredGenerationAnalysis(active, audit);
            }
        } catch (auditError) {
            dependencies.onError?.(auditError, active);
        }
        throw error;
    } finally {
        if (!dependencies.leaseWatch) await watch.stop();
    }
}

/** Prepare immutable evidence and authoritative public knowledge for the hourly check. */
export async function prepareJournalCheck(input: JournalGenerationInput, dependencies: GenerationDependencies = {}, previous?: PreparedKnowledge) {
    const prepared = prepareDataOnlyCheck(input);
    const {models, fusion} = prepared.analysis;
    const gateway = dependencies.knowledge ?? createJournalKnowledge();
    input.signal?.throwIfAborted();
    await dependencies.checkConfig?.(input.configVersion);
    assertSafeExternal(models, []);
    let selection: PreparedKnowledge;
    if (previous && await canReuseKnowledge(models, gateway, previous)) {
        const knowledge = await readPreparedKnowledge(models, previous, gateway.authority, undefined, true);
        selection = {knowledge, knowledgeSnapshot: previous.knowledgeSnapshot};
    } else {
        const result = await selectKnowledge(models, gateway, input.signal);
        if (result.coverage === 'unavailable')
            throw new JournalGenerationError(result.reason === 'external-instruction' ? 'external-injection' : 'knowledge-unavailable', result);
        selection = {knowledge: result.knowledge, knowledgeSnapshot: result.knowledgeSnapshot};
    }
    await gateway.authority.assert(knowledgeReferences(selection.knowledge));
    input.signal?.throwIfAborted();
    return {
        ...prepared, analysis: JournalAnalysisSchema.parse({...prepared.analysis, ...selection}),
        generation: generationVersions(models, input.configVersion, selection.knowledge, fusion.parameters),
    };
}
export type LeasedGenerationResult = Awaited<ReturnType<typeof executeLeasedJournalGeneration>>;
