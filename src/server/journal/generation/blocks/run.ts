import 'server-only';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { PublicKnowledgeAuthority } from '../../../workspace/knowledge/retrieval';
import { DEFAULT_FUSION_PARAMETERS, FusionParametersSchema, type FusionParameters } from '../../../../domain/photography/fusion';
import { digest } from '../../store/contracts';
import { KnowledgeSnapshotSchema, ModelArtifactSchema, type KnowledgeSelection, type KnowledgeSnapshot, type ModelArtifact } from '../contracts';
import { assertSafeExternal, readPreparedKnowledge } from '../knowledge';
import { projectJournalModels } from '../service';
import { assembleAnalysis, assembleJournal, type AssembledEdition, type AttributedBlockIssue } from './assembly';
import { createDispatchBudget, RUN_TECHNICAL_LIMIT, type CallEnvelope, type DispatchOperation } from './budget';
import { createBlockCatalogs } from './catalog';
import { acceptedBlockSummary, compileBatchDraft, compileBlock, matchesAcceptedContext, validateBlock, type AcceptedBlock, type BlockReceipt, type CompilerInputs } from './compiler';
import { batchModelRequest, createGroupContexts, makeBatchEnvelope, type AcceptedBlockSummary, type BatchEnvelope, type RepairContext } from './context';
import { createAnalysisFactSheet, createEditorialPlan, type EditorialPlan } from './editorial-plan';
import { createBlockManifest, type BlockKey, type BlockManifest, type BlockStage, type PlanningConfig, type RunIdentity } from './manifest';
import { authorizeDeterministicReopen, authorizeReviewReopen, createJournalReview, journalReviewModelRequest,
    matchesJournalReviewProof, parseJournalReview, type JournalReviewRequest, type ReviewPrevious } from './review';
import { checkActualReview, reviewReasonGrants, reviewSectionGrants, type ReviewProof } from './review-contract';
import { realBlockExecutionClock, safeParseIssue, settleBlockCall, type BlockCall, type BlockCallExecutor, type BlockExecutionClock } from './run-execution';
import { bindRunMeasurements, createRunPlanning, operationOrder, packRepairs, planRunWork, previewFusion, RunPlanUnavailable, stageKeys,
    type BlockRunMeasurements, type PackedRunBatch } from './run-planning';
import { BLOCK_RUN_VERSION, type BlockRunProgress, type DispatchOutcome, type RunProgressEvent } from './run-progress';

export type BlockRunInput = {
    run: RunIdentity;
    configuration: PlanningConfig;
    models: ModelArtifact;
    knowledge: KnowledgeSelection[];
    knowledgeSnapshot: KnowledgeSnapshot;
    fusionParameters?: FusionParameters;
    measurements: BlockRunMeasurements;
};

export type BlockRunDependencies = {
    progress: BlockRunProgress;
    execute: BlockCallExecutor;
    knowledge: Pick<PublicKnowledgeAuthority, 'read'>;
    /** Verify run ownership, target and current active config outside the
     * provider transaction. The real executor also authorizes inside it. */
    checkAuthority: (phase: 'prepare' | 'dispatch' | 'receive' | 'finalize', manifest: BlockManifest) => Promise<void>;
    clock?: BlockExecutionClock;
    signal?: AbortSignal;
    retryJitterMs?: () => number;
};

export type BlockRunCandidate = {
    version: typeof BLOCK_RUN_VERSION;
    manifestDigest: string;
    edition: AssembledEdition;
    proof: ReviewProof;
    projection: ReturnType<typeof projectJournalModels>;
    generatedAt: string;
};
type Result = {
    manifest: BlockManifest;
    budget: ReturnType<typeof createDispatchBudget>;
    reservations: ReturnType<typeof createDispatchBudget>;
    dispatches: {physical: number; firstDraft: number; repairs: number; reviews: number; technical: number};
    elapsedMs: number;
    commitReserveMs: number;
} & ({status: 'generated'; candidate: BlockRunCandidate; draft: null}
    | {status: 'failed'; code: string; candidate: null; draft: AssembledEdition | null});

type PendingRepair = {repair: RepairContext; partition: string};
type BatchTask = {kind: 'batch'; batch: PackedRunBatch};
type ReviewTask = {kind: 'review'; review: JournalReviewRequest};
type Operation = {operation: DispatchOperation; size: CallEnvelope; technicalAttempt: number} & (BatchTask | ReviewTask);
type Retry = {operation: Operation; untilMs: number; dispatchId: string};
type Read = {manifest: BlockManifest; contexts: BatchEnvelope['contexts']; accepted: Record<string, AcceptedBlock>};
const technicalBackoffMs = [60_000, 300_000] as const;
const batchCode = (code: string | null) => code?.toLowerCase().replaceAll('_', '-') ?? 'unusable-response';

function compactTimeline(timeline: ReturnType<typeof planRunWork>['chosen']['timeline']) {
    if ('perCall' in timeline && timeline.perCall) {
        const {perCall, ...rest} = timeline;
        return {...rest, perCall: perCall.map(({call, sample, capacity, ms}) => ({call, source: sample.source, capacity, ms}))};
    }
    return timeline;
}

export async function runJournalBlocks(input: BlockRunInput, dependencies: BlockRunDependencies): Promise<Result> {
    const clock = dependencies.clock ?? realBlockExecutionClock();
    const {progress, execute, checkAuthority} = dependencies;
    const signal = dependencies.signal ?? new AbortController().signal;
    const models = ModelArtifactSchema.parse(input.models);
    const knowledge = structuredClone(input.knowledge);
    const snapshot = KnowledgeSnapshotSchema.parse(input.knowledgeSnapshot);
    const fusionParameters = FusionParametersSchema.parse(input.fusionParameters ?? DEFAULT_FUSION_PARAMETERS);
    const manifest = createBlockManifest(models, input.run, input.configuration, snapshot);
    const measurements = bindRunMeasurements(input.measurements, manifest);
    const {generationRunId: runId, claimedAtMs} = manifest.run;
    const {deadlineMs, configuration: config} = manifest;
    const facts = createAnalysisFactSheet(manifest, models);
    const commitReserveMs = measurements.local.commitMs;
    await progress.start({version: BLOCK_RUN_VERSION, manifest, facts, fusionParameters, commitReserveMs,
        measurementBasis: measurements.mode === 'calibration' ? 'calibration' : measurements.evidence.basis,
        measurementDigest: digest(measurements)});
    const append = (event: RunProgressEvent, client?: PoolClient) => progress.append(runId, event, client);
    const stop = (code: string, detail: unknown = null): never => { throw new RunPlanUnavailable(code, detail); };
    const now = clock.now;
    function guard(deadline = deadlineMs) {
        if (signal.aborted) stop('cancelled');
        if (now() >= deadline) stop('deadline-exceeded');
    }
    async function authority(phase: Parameters<typeof checkAuthority>[0]) {
        guard();
        try {
            await checkAuthority(phase, structuredClone(manifest));
            await readPreparedKnowledge(models, {knowledge, knowledgeSnapshot: snapshot}, dependencies.knowledge, undefined, true);
        } catch (error) {
            if (signal.aborted) stop('cancelled');
            if (typeof error === 'object' && error && 'code' in error) {
                if (error.code === 'KNOWLEDGE_CHANGED') stop('knowledge-changed');
                if (error.code === 'SITE_CONFIG_CHANGED') stop('configuration-changed');
                if (error.code === 'LEASE_LOST') stop('lease-lost');
            }
            stop('run-authority-unavailable');
        }
        guard();
    }
    const accepted: Record<string, AcceptedBlock> = Object.create(null);
    const pending = new Map<BlockKey, PendingRepair>();
    const operations = {initial: [] as DispatchOperation[], repair: [] as DispatchOperation[], review: [] as DispatchOperation[]};
    const technical: string[] = [];
    const dispatchedOperations = new Set<string>();
    const dispatchedReplays: string[] = [];
    const spent = (key: BlockKey, type: 'initial' | 'repair') => operations[type].some(operation => operation.blockKeys.includes(key));
    const required = manifest.blocks.map(block => block.blockKey);
    const reservations = () => createDispatchBudget(required, operations.initial, operations.repair, operations.review, technical);
    const dispatched = (kind: DispatchOperation['kind']) => operations[kind].filter(operation => dispatchedOperations.has(operation.operationId));
    const budget = () => createDispatchBudget(required, dispatched('initial'), dispatched('repair'), dispatched('review'), dispatchedReplays);
    const observations = [...measurements.evidence.durations];
    let observedLockMs = measurements.evidence.lockWaitMs;
    const evidence = () => ({...measurements.evidence, durations: observations, lockWaitMs: observedLockMs});
    let draft: AssembledEdition | null = null;
    let compiler: CompilerInputs;
    let editorialPlan: EditorialPlan | undefined;
    let planner: ReturnType<typeof createRunPlanning>;
    let firstPlanning = true;
    let previous: ReviewPrevious | undefined;
    const summaries = () => Object.fromEntries(Object.values(accepted).map(block => [block.blockKey, acceptedBlockSummary(block)]));
    const groups = (keys: BlockKey[], planningOnly = false, repairs?: Record<string, RepairContext>,
        acceptedSummaries: Record<string, AcceptedBlockSummary> = summaries()) => createGroupContexts(
        manifest, compiler.catalogs, facts, keys, {accepted: planningOnly ? undefined : acceptedSummaries,
            plan: editorialPlan ?? (planningOnly ? planner.preview : undefined), planningOnly, repairs});
    let preRepairSummaries: Record<string, AcceptedBlockSummary> | undefined;
    const currentReviews = () => previous ? [planner.reviewBounds[1]] as const : planner.reviewBounds;

    function observe(outcome: DispatchOutcome, size: CallEnvelope) {
        const receipt = outcome.execution?.receipt;
        if (!receipt) return;
        observedLockMs = Math.max(observedLockMs, receipt.lockWaitMs ?? 0);
        if (receipt.providerDurationMs === null || outcome.code === 'SITE_MODEL_RATE_LIMITED') return;
        observations.push({kind: size.kind, maxPromptBytes: size.promptBytes, maxOutputBytes: size.outputBytes,
            providerMs: receipt.providerDurationMs, sampleCount: 1, timedOut: outcome.code === 'SITE_MODEL_TIMEOUT',
            source: outcome.dispatchId});
    }

    function newOperation(task: BatchTask | ReviewTask, size: CallEnvelope): Operation {
        const blockKeys = task.kind === 'batch' ? task.batch.keys : [];
        const kind = task.kind === 'review' ? 'review' : task.batch.envelope.operation === 'repair' ? 'repair' : 'initial';
        if (kind === 'review' && !reservations().reviewRemaining || kind !== 'review' &&
            blockKeys.some(key => spent(key, kind) || kind === 'repair' && !spent(key, 'initial')))
            stop('dispatch-budget-exhausted', {kind, blockKeys});
        const operation: DispatchOperation = {operationId: randomUUID(), kind, blockKeys};
        operations[kind].push(operation);
        reservations();
        return {...task, size, operation, technicalAttempt: 0};
    }

    function retry(task: Operation, outcome: DispatchOutcome): Retry {
        const slot = technical.length;
        if (slot >= RUN_TECHNICAL_LIMIT) stop('technical-budget-exhausted', {code: outcome.code, dispatchId: outcome.dispatchId});
        const jitter = dependencies.retryJitterMs?.() ?? Math.floor(Math.random() * 5_001);
        if (!Number.isSafeInteger(jitter) || jitter < 0 || jitter > 5_000) stop('invalid-retry-jitter');
        technical.push(task.operation.operationId);
        reservations();
        return {operation: {...task, technicalAttempt: task.technicalAttempt + 1}, dispatchId: outcome.dispatchId,
            untilMs: Math.max(now() + technicalBackoffMs[slot], outcome.retryAfterMs ?? 0) + jitter};
    }

    function contextFor(batch: PackedRunBatch) {
        const repairs = batch.envelope.operation === 'repair'
            ? Object.fromEntries(batch.envelope.contexts.map(context => [context.block.blockKey, context.repair!])) : undefined;
        const selected = groups(batch.keys, false, repairs);
        const envelope = makeBatchEnvelope(selected, batch.keys);
        if (envelope.contextDigest !== batch.envelope.contextDigest ||
            digest(envelope.message) !== digest(batch.envelope.message)) stop('batch-reconstruction-invariant');
        return {groups: selected, contextDigest: envelope.contextDigest};
    }

    async function invoke(task: Operation, latestFinishMs: number, estimate: {ms: number; sample: {providerMs: number}}) {
        await authority('dispatch');
        const preparedAtMs = now();
        const callDeadline = Math.min(preparedAtMs + config.timeoutMs, latestFinishMs, deadlineMs - commitReserveMs);
        guard(callDeadline);
        if (callDeadline - preparedAtMs < estimate.ms) stop('dispatch-time-shortfall', {callDeadline, estimatedMs: estimate.ms});
        const dispatchId = randomUUID();
        const request = task.kind === 'batch'
            ? batchModelRequest(task.batch.envelope, {requestId: dispatchId, generationRunId: runId, configVersion: config.version, deadline: callDeadline})
            : {...journalReviewModelRequest(task.review), requestId: dispatchId, deadline: callDeadline};
        const context = task.kind === 'batch' ? contextFor(task.batch) : {review: task.review};
        const dispatch = {dispatchId, operation: task.operation, technicalAttempt: task.technicalAttempt,
            preparedAtMs, deadlineMs: callDeadline, size: task.size,
            estimate: {callMs: estimate.ms, providerMs: estimate.sample.providerMs},
            requestDigest: digest({context, allowedWriteKeys: request.allowedWriteKeys, dispatchId, deadline: callDeadline}),
            planDigest: editorialPlan?.planDigest ?? null, context};
        await append({type: 'prepared', dispatch});
        let authorizedAtMs: number | null = null;
        let authorizationError: unknown;
        const call: BlockCall = {request: {...request, signal}, dispatch, async authorize(client) {
            try {
                guard(callDeadline);
                if (authorizedAtMs !== null) stop('duplicate-dispatch-authorization');
                if (callDeadline - now() < estimate.sample.providerMs)
                    stop('dispatch-time-shortfall', {callDeadline, estimatedProviderMs: estimate.sample.providerMs});
                authorizedAtMs = now();
                await append({type: 'authorized', dispatchId, atMs: authorizedAtMs}, client);
                guard(callDeadline);
            } catch (error) {
                authorizationError = error;
                throw error;
            }
        }};
        const result = await execute(call);
        const settled = settleBlockCall(result, call, authorizedAtMs, now());
        // A late or cancelled reply keeps usage and its original fingerprint.
        // Recovery must never see it as a replayable block or review result.
        const outcome: DispatchOutcome = signal.aborted ? {...settled, status: 'terminal', code: 'SITE_MODEL_CANCELLED', payload: null}
            : settled.settledAtMs >= callDeadline ? {...settled, status: 'transient', code: 'SITE_MODEL_TIMEOUT', payload: null} : settled;
        const liveReceipt = outcome.execution?.receipt;
        if (liveReceipt && (liveReceipt.profileId !== config.profileId || liveReceipt.profileRevision !== config.profileRevision ||
            liveReceipt.outputMode !== (config.provider === 'openai-compatible' ? config.outputMode : null) ||
            outcome.execution?.requested.provider !== config.provider)) stop('provider-profile-changed');
        await append({type: 'settled', outcome});
        if (outcome.dispatchState !== 'not-dispatched') {
            const id = task.operation.operationId;
            if (dispatchedOperations.has(id)) dispatchedReplays.push(id);
            dispatchedOperations.add(id);
        } else if (outcome.status === 'content-failure') stop('unissued-content-response', {dispatchId});
        observe(outcome, task.size);
        if (authorizationError) throw authorizationError;
        if (now() >= deadlineMs - commitReserveMs) stop('deadline-exceeded', {dispatchId});
        return {task, outcome, payload: result.status === 'response' && outcome.status === 'response' ? result.payload : null};
    }

    async function writeCompiled(task: Operation & BatchTask, outcome: DispatchOutcome, payload: string | null) {
        const startedAtMs = now();
        const {envelope} = task.batch;
        const failedEnvelope = payload === null;
        const rawDigest = outcome.original?.sha256 ?? digest({dispatchId: outcome.dispatchId});
        const problem = {code: batchCode(outcome.code), fieldPath: []};
        const compiled = failedEnvelope ? {rawDigest, envelopeIssues: [problem],
            receipts: envelope.slots.map(({grant}): BlockReceipt => ({blockKey: grant.blockKey, wireKey: grant.wireKey,
                state: 'parse-failed', issues: [problem], repair: {original: null, parentDigest: rawDigest, issues: [problem]}}))}
            : compileBatchDraft(payload, envelope, {...compiler, plan: editorialPlan});
        const receipts = {...compiled, envelopeIssues: compiled.envelopeIssues.map(safeParseIssue), receipts: compiled.receipts.map(block => {
            if (block.state !== 'parse-failed') return block;
            const issues = block.issues.map(safeParseIssue);
            return {...block, issues, repair: {...block.repair, issues}};
        })};
        const atMs = now();
        await append({type: 'compiled', dispatchId: outcome.dispatchId, atMs, durationMs: atMs - startedAtMs,
            rawDigest: receipts.rawDigest, envelopeIssues: receipts.envelopeIssues, blocks: receipts.receipts});
        const unresolved = receipts.receipts.filter(block => block.state !== 'accepted');
        const split = unresolved.length > 1 && unresolved.every(block => block.state === 'parse-failed') &&
            receipts.envelopeIssues.some(issue => ['invalid-json', 'json-depth', 'json-envelope-object', 'response-byte-limit',
                'site-model-invalid-json', 'site-model-output-truncated', 'site-model-output-limit'].includes(issue.code));
        const half = Math.ceil(unresolved.length / 2);
        let exhausted = false;
        for (const block of receipts.receipts) {
            const key = block.blockKey;
            if (block.state === 'accepted') {
                accepted[key] = block.accepted;
                pending.delete(key);
            } else if (task.operation.kind === 'repair') {
                exhausted = true;
            } else {
                const partition = split ? `${outcome.dispatchId}:${Math.floor(unresolved.indexOf(block) / half)}` : '';
                const evidenceScope = block.issues.every(issue =>
                    issue.code === 'analysis-evidence-scope' && issue.fieldPath[0] === 'evidenceIds');
                const issue = evidenceScope ? {code: 'analysis-evidence-scope', fieldPath: ['evidenceIds']} : block.issues[0];
                const commonCause = split ? outcome.dispatchId : block.state !== 'parse-failed'
                    ? digest({dispatchId: outcome.dispatchId, issue}) : undefined;
                pending.set(key, {partition, repair: {...block.repair, ...(commonCause ? {commonCause} : {})}});
            }
        }
        if (exhausted) stop('block-repair-exhausted', unresolved.map(block => ({key: block.blockKey, issues: block.issues})));
    }

    function read(keys: BlockKey[]): Read {
        const contexts = groups(keys).flatMap(group => group.blocks);
        return {manifest, contexts, accepted};
    }

    async function reopen(issues: AttributedBlockIssue[], edition?: AssembledEdition, review?: ReviewPrevious['result']) {
        const byKey = new Map<BlockKey, AttributedBlockIssue[]>();
        for (const issue of issues) byKey.set(issue.blockKey, [...byKey.get(issue.blockKey) ?? [], issue]);
        const authorizations = [...byKey].map(([key, list]) => {
            const block = accepted[key];
            if (!block || spent(key, 'repair')) return stop('block-repair-exhausted', {blockKey: key, issues: list});
            const grant = edition && review?.status === 'issues'
                ? authorizeReviewReopen(edition, review, block, review.issues.filter(issue => issue.attributed.blockKey === key).map(issue => issue.issueDigest))
                : authorizeDeterministicReopen(block, list, accepted);
            return grant ?? stop('stale-repair-authorization', {blockKey: key});
        });
        for (const grant of authorizations) {
            const issue = issues.find(issue => issue.blockKey === grant.blockKey)!;
            const shared = issue.relatedKeys.length ? {code: issue.code, related: issue.relatedRevisionDigests, authority: issue.authorityRefs} : null;
            const repair = shared ? {...grant.repair, commonCause: digest(shared)} : grant.repair;
            await append({type: 'reopen', atMs: now(), blockKey: grant.blockKey, expectedRevisionDigest: grant.expectedRevisionDigest, repair});
            delete accepted[grant.blockKey];
            pending.set(grant.blockKey, {partition: '', repair});
        }
    }

    function repairPartitions(stage: BlockStage, prior?: Record<string, AcceptedBlockSummary>) {
        const partitions = new Map<string, Record<string, RepairContext>>();
        const stageSet = new Set(stageKeys(manifest, stage));
        for (const [key, {partition, repair}] of pending) {
            if (!stageSet.has(key)) continue;
            const current = partitions.get(partition) ?? {};
            current[key] = repair;
            partitions.set(partition, current);
        }
        return [...partitions.values()].map(repairs => groups(Object.keys(repairs) as BlockKey[], false, repairs, prior));
    }

    async function planWork(stage: BlockStage | 'review' | 'closing', fixed: CallEnvelope[], retries: Retry[],
        reviewing?: readonly [CallEnvelope, CallEnvelope] | readonly [CallEnvelope] | readonly []) {
        const beforeEditorial = stage === 'analysis';
        const unseen = (kind: BlockStage) => stageKeys(manifest, kind).filter(key => !spent(key, 'initial'));
        const repairs = stage === 'analysis' || stage === 'editorial' ? packRepairs(planner, repairPartitions(stage), evidence()) : [];
        const downstream = beforeEditorial && preRepairSummaries ?
            packRepairs(planner, repairPartitions('editorial', preRepairSummaries), evidence()).map(batch => batch.size) : [];
        const planned = planRunWork(planner, now(), evidence(), {
            analysis: beforeEditorial ? groups(unseen('analysis')) : [],
            editorial: beforeEditorial ? groups(unseen('editorial'), true) : stage === 'editorial' ? groups(unseen('editorial')) : [],
            repairs,
            reviews: reviewing ?? currentReviews(), fixed: [...fixed, ...downstream],
            initial: firstPlanning, phase: beforeEditorial ? (previous ? 'analysis-revision' : 'before-editorial') : stage === 'editorial' ? 'editorial' : stage,
            keepRepairReserve: stage !== 'closing' && !previous && pending.size === 0 &&
                !fixed.some(call => call.kind.endsWith('-repair')), waitMs: Math.max(0, ...retries.map(retry => retry.untilMs - now())),
        });
        firstPlanning = false;
        const {chosen, related, compact} = planned;
        await append({type: 'planned', atMs: now(), decision: {stage, chosen: chosen.analysis.policy,
            timeline: compactTimeline(chosen.timeline), related: compactTimeline(related.timeline),
            compact: compact ? compactTimeline(compact.timeline) : null,
            analysis: chosen.analysis.metrics, editorial: chosen.editorial.metrics,
            batches: [...chosen.analysis.batches, ...chosen.editorial.batches].map(batch => ({keys: batch.keys, groups: batch.groupIds, size: batch.size})),
            splits: [...chosen.analysis.splitReasons, ...chosen.editorial.splitReasons]}});
        const timeline = chosen.timeline;
        if (timeline.state !== 'feasible') return stop(timeline.reason, compactTimeline(timeline));
        if (timeline.estimatedMs > deadlineMs - now())
            return stop('edition-deadline', {estimatedMs: timeline.estimatedMs, remainingMs: deadlineMs - now()});
        return {timeline, batches: stage === 'analysis' ? chosen.analysis.batches : chosen.editorial.batches, repairs};
    }

    async function waitFor(retries: Retry[]) {
        const untilMs = Math.max(...retries.map(retry => retry.untilMs));
        if (untilMs <= now()) return;
        await append({type: 'waiting', atMs: now(), untilMs, dispatchIds: retries.map(retry => retry.dispatchId)});
        try { await clock.wait(untilMs - now(), signal); }
        catch { guard(); stop('retry-wait-failed'); }
        guard();
    }

    async function stage(stage: BlockStage) {
        const retries: Retry[] = [];
        while (stageKeys(manifest, stage).some(key => !accepted[key])) {
            const {batches, repairs, timeline} = await planWork(stage, retries.map(row => row.operation.size), retries);
            // These calls share the active provider capacity. Pending backoff
            // keeps a new batch from bypassing Retry-After in that domain.
            if (retries.some(row => row.untilMs > now())) {
                await waitFor(retries);
                continue;
            }
            const queue = operationOrder([
                ...retries.map(row => ({retry: row, size: row.operation.size})),
                ...[...repairs, ...batches].map(batch => ({batch, size: batch.size})),
            ], timeline.perCall).slice(0, timeline.slots);
            if (!queue.length) stop('missing-block-work');
            const estimates = queue.map(row => timeline.perCall.find(call => call.call.id === row.size.id)!);
            const waveMs = Math.max(...estimates.map(row => row.ms));
            const end = deadlineMs - (timeline.estimatedMs - waveMs);
            const selected = queue.map(row => {
                if ('retry' in row) {
                    retries.splice(retries.indexOf(row.retry), 1);
                    return row.retry.operation;
                }
                const operation = newOperation({kind: 'batch', batch: row.batch}, row.size);
                for (const key of row.batch.keys) pending.delete(key);
                return operation;
            });
            const results = await Promise.allSettled(selected.map((task, index) => invoke(task, end, estimates[index])));
            await authority('receive');
            const failures: unknown[] = [];
            for (const result of results) {
                if (result.status === 'rejected') {
                    failures.push(result.reason);
                    continue;
                }
                const {task, outcome, payload} = result.value;
                try {
                    if (task.kind !== 'batch') throw new Error('batch-task-invariant');
                    if (outcome.status === 'transient') retries.push(retry(task, outcome));
                    else if (outcome.status === 'terminal') stop(batchCode(outcome.code), {dispatchId: outcome.dispatchId});
                    else await writeCompiled(task, outcome, payload);
                } catch (error) {
                    failures.push(error);
                }
            }
            if (failures.length) throw failures[0];
        }
    }

    async function review(edition: AssembledEdition) {
        const request = createJournalReview(edition, manifest, editorialPlan!, randomUUID(), previous);
        const planned = planner.reviewBounds[request.input.round - 1];
        const coverage = {sections: Object.keys(reviewSectionGrants(manifest)), reasons: Object.keys(reviewReasonGrants(manifest))};
        const measured = checkActualReview(request.input, coverage, config, evidence(), planned);
        await append({type: 'planned', atMs: now(), decision: {actualReview: measured, ...coverage}});
        if (measured.capacity.state !== 'fits') return stop(measured.capacity.reason, measured);
        const reviewing = request.input.round === 1 ? [measured.call, planner.reviewBounds[1]] as const : [measured.call] as const;
        let operation: Operation | undefined;
        let retries: Retry[] = [];
        while (true) {
            const {timeline} = await planWork('review', [], retries, reviewing);
            if (retries.some(row => row.untilMs > now())) {
                await waitFor(retries);
                continue;
            }
            operation ??= newOperation({kind: 'review', review: request}, measured.call);
            const estimate = timeline.perCall.find(row => row.call.id === measured.call.id)!;
            const {outcome, payload} = await invoke(operation, deadlineMs - (timeline.estimatedMs - estimate.ms), estimate);
            await authority('receive');
            if (outcome.status === 'terminal') return stop(batchCode(outcome.code), {dispatchId: outcome.dispatchId});
            if (outcome.status === 'transient') {
                const next = retry(operation, outcome);
                retries = [next];
                operation = next.operation;
                continue;
            }
            const result = payload === null ? {status: 'invalid' as const, code: batchCode(outcome.code)} : parseJournalReview(request, payload);
            await append({type: 'reviewed', dispatchId: outcome.dispatchId, atMs: now(), result});
            return {request, result};
        }
    }

    function stats() {
        const actual = budget();
        const dispatches = {physical: actual.dispatches, firstDraft: actual.B, repairs: dispatched('repair').length,
            reviews: dispatched('review').length, technical: dispatchedReplays.length};
        return {manifest, budget: actual, reservations: reservations(), dispatches, elapsedMs: now() - claimedAtMs, commitReserveMs};
    }

    try {
        await authority('prepare');
        try { assertSafeExternal(models, knowledge.map(item => item.entry)); }
        catch { stop('external-injection'); }
        compiler = {models, knowledge, catalogs: createBlockCatalogs(manifest, models, knowledge)};
        const preview = createEditorialPlan(manifest, models, facts, previewFusion(compiler, fusionParameters));
        planner = createRunPlanning(manifest, measurements, compiler, facts, preview, fusionParameters);
        async function analysisStage() {
            while (true) {
                await stage('analysis');
                const merged = assembleAnalysis(read(stageKeys(manifest, 'analysis')), compiler, fusionParameters, knowledge);
                if (merged.ok) return merged;
                if (merged.programIssues.length) return stop('analysis-assembly-failed', merged);
                await reopen(merged.issues);
            }
        }
        async function refreshAnalysis() {
            const merged = await analysisStage();
            await append({type: 'analysis-assembled', atMs: now(), analysisDigest: digest(merged.analysis), fusionDigest: digest(merged.fusion)});
            editorialPlan = createEditorialPlan(manifest, models, facts, merged.fusion);
            await append({type: 'editorial-plan', atMs: now(), plan: editorialPlan});
            return merged;
        }
        async function refreshEditorial() {
            const contexts = groups(stageKeys(manifest, 'editorial')).flatMap(group => group.blocks);
            const changed: AttributedBlockIssue[] = [];
            for (const context of contexts) {
                const key = context.block.blockKey;
                const block = accepted[key];
                if (!block || matchesAcceptedContext(block, context)) continue;
                const inputs = {...compiler, plan: editorialPlan};
                const compiled = compileBlock(context, inputs, block.original);
                const validated = compiled.compiled && validateBlock(compiled.compiled, context, inputs);
                if (validated?.accepted?.fragmentDigest === block.fragmentDigest) {
                    // Reuse text and its exact bound fact/claim segments. A
                    // short alias can resolve differently after a new selection.
                    await append({type: 'rebound', atMs: now(), expectedRevisionDigest: block.revisionDigest, accepted: validated.accepted});
                    accepted[key] = validated.accepted;
                    continue;
                }
                const rebound = validated && validated.accepted;
                const aliasChanges = block.kind === 'section' && rebound && rebound.kind === 'section' ?
                    (['short', 'full'] as const).flatMap(field => block.sectionSources![field].flatMap((prior, index) => {
                        const next = rebound.sectionSources![field][index];
                        return digest(prior) === digest(next) ? [] : [{
                            code: 'dependency-claim-changed', fieldPath: [field, index, 'claim'],
                            received: {prior, current: next}, legalChoices: Object.keys(context.claimKeys),
                            detail: '依据已变动。按本栏当前的主张及时间选择别名。',
                        }];
                    })) : [];
                const issues = compiled.issues ?? (validated ? validated.issues : undefined) ?? aliasChanges;
                if (!issues.length) return stop('editorial-rebind-invariant', {blockKey: key});
                changed.push(...issues.map(issue => ({...issue, blockKey: key, relatedKeys: [], authorityRefs: [],
                    parentRevisionDigest: block.revisionDigest, relatedRevisionDigests: {}})));
            }
            if (changed.length) await reopen(changed);
        }
        let {analysis, fusion} = await refreshAnalysis();
        while (true) {
            await stage('editorial');
            const merged = assembleJournal(read(manifest.blocks.map(block => block.blockKey)), {...compiler, plan: editorialPlan!},
                analysis, fusion, snapshot.coverage, knowledge);
            if (!merged.ok) {
                if (merged.programIssues.length) return stop('edition-assembly-failed', merged);
                await reopen(merged.issues);
                continue;
            }
            draft = merged.edition;
            await append({type: 'assembled', atMs: now(), closure: draft.closure});
            const report = await review(draft);
            previous = report;
            if (report.result.status === 'passed') {
                const {proof} = report.result;
                if (!matchesJournalReviewProof(draft, proof)) return stop('review-proof-mismatch');
                await planWork('closing', [], [], []);
                await authority('finalize');
                const projection = projectJournalModels(models, fusion);
                guard(deadlineMs - commitReserveMs);
                await append({type: 'completed', atMs: now(), proof, budget: budget(), reservations: reservations()});
                guard(deadlineMs - commitReserveMs);
                return {...stats(), status: 'generated', draft: null,
                    candidate: {version: BLOCK_RUN_VERSION, manifestDigest: manifest.manifestDigest, edition: draft,
                        proof, projection, generatedAt: new Date(now()).toISOString()}};
            }
            if (!reservations().reviewRemaining) return stop('review-budget-exhausted', {status: report.result.status});
            if (report.result.status === 'issues') {
                const issues = report.result.issues.map(issue => issue.attributed);
                const analyses = new Set(stageKeys(manifest, 'analysis'));
                const needsAnalysis = issues.some(issue => analyses.has(issue.blockKey));
                if (needsAnalysis) preRepairSummaries = summaries();
                await reopen(issues, draft, report.result);
                if (needsAnalysis) {
                    ({analysis, fusion} = await refreshAnalysis());
                    preRepairSummaries = undefined;
                    await refreshEditorial();
                }
            }
        }
    } catch (error) {
        const failure = error instanceof RunPlanUnavailable ? error
            : new RunPlanUnavailable(signal.aborted ? 'cancelled' : 'block-engine-invariant',
                error instanceof Error && /^[a-z][a-z0-9-]{1,70}$/u.test(error.message) ? error.message : null);
        await append({type: 'failed', atMs: now(), code: failure.code, detail: failure.detail, budget: budget(), reservations: reservations()});
        return {...stats(), status: 'failed', code: failure.code, candidate: null, draft};
    }
}
