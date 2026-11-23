import { SITE_MODEL_BUDGET } from '../../model/profile-settings';
import type { PlanningConfig } from './manifest';

export type CallKind = 'analysis' | 'editorial' | 'analysis-repair' | 'editorial-repair' | 'review' | 'review-followup';
export type CallEnvelope = {
    id: string; kind: CallKind; promptBytes: number; httpBodyBytes: number | null; outputBytes: number; outputWireContentBytes?: number;
};
type Capacity = {
    maxContextTokens: number; maxOutputTokens: number;
    maxHttpBodyBytes: number | null; responseOverheadBytes: number;
    /** Conservative tokenizer envelopes for this provider and mode. Inputs
     * account for API message instructions and any schema the provider injects. */
    inputTokensPerByte: number; outputTokensPerByte: number; fixedInputTokens: number;
    verifiedParallelism: number;
};
export type DurationSample = {
    kind: CallKind; maxPromptBytes: number; maxOutputBytes: number; providerMs: number;
    sampleCount: number; timedOut: boolean; source: string;
};
export type ConfigurationEvidence = {
    identity: Pick<PlanningConfig, 'version' | 'profileId' | 'profileRevision' | 'provider' | 'model'> & {effortOrMode: string};
    basis: 'isolated-measurement' | 'controlled-clock';
    capacity: Capacity; durations: readonly DurationSample[];
    lockWaitMs: number; source: string;
};
const int = (value: number) => Number.isSafeInteger(value) && value >= 0;
export function configurationIdentity(config: PlanningConfig): ConfigurationEvidence['identity'] {
    return {version: config.version, profileId: config.profileId, profileRevision: config.profileRevision,
        provider: config.provider, model: config.model, effortOrMode: config.provider === 'codex-subscription' ? config.effort : config.outputMode};
}
function authorizedEvidence(config: PlanningConfig, evidence: ConfigurationEvidence | null) {
    if (!evidence || Object.entries(configurationIdentity(config)).some(([key, value]) =>
        evidence.identity[key as keyof typeof evidence.identity] !== value)) return null;
    const {capacity, lockWaitMs, source} = evidence;
    if (!source || !int(lockWaitMs) || [capacity.maxContextTokens, capacity.maxOutputTokens, capacity.verifiedParallelism].some(n => !int(n) || !n)
        || !int(capacity.fixedInputTokens) || !int(capacity.responseOverheadBytes)
        || ![capacity.inputTokensPerByte, capacity.outputTokensPerByte].every(value => Number.isFinite(value) && value > 0)
        || capacity.maxHttpBodyBytes !== null && (!int(capacity.maxHttpBodyBytes) || !capacity.maxHttpBodyBytes))
        throw new Error('invalid-model-planning-evidence');
    return evidence;
}

export type CapacityResult =
    | {state: 'fits'; inputTokens: number; outputTokens: number; contextTokens: number; wireOutputBytes: number}
    | {state: 'measurement-required'; reason: string}
    | {state: 'infeasible'; reason: string; actual: number; limit: number};
export function checkCallCapacity(call: CallEnvelope, config: PlanningConfig, evidence: ConfigurationEvidence | null): CapacityResult {
    if (![call.promptBytes, call.outputBytes, call.httpBodyBytes ?? 0, call.outputWireContentBytes ?? 0].every(int)) throw new Error('invalid-call-envelope');
    if ((config.provider === 'openai-compatible') !== (call.httpBodyBytes !== null)) throw new Error('invalid-call-transport-envelope');
    if (call.promptBytes > SITE_MODEL_BUDGET.inputBytes) return {state: 'infeasible', reason: 'prompt-bytes', actual: call.promptBytes, limit: SITE_MODEL_BUDGET.inputBytes};
    if (call.outputBytes > SITE_MODEL_BUDGET.outputBytes) return {state: 'infeasible', reason: 'output-bytes', actual: call.outputBytes, limit: SITE_MODEL_BUDGET.outputBytes};
    const measured = authorizedEvidence(config, evidence);
    if (!measured) return {state: 'measurement-required', reason: 'provider-capacity'};
    const {capacity} = measured;
    const inputTokens = Math.ceil((call.httpBodyBytes ?? call.promptBytes) * capacity.inputTokensPerByte) + capacity.fixedInputTokens;
    const outputTokens = Math.ceil(call.outputBytes * capacity.outputTokensPerByte);
    const contextTokens = inputTokens + outputTokens;
    const wireOutputBytes = call.httpBodyBytes === null ? call.outputBytes : (call.outputWireContentBytes ?? call.outputBytes * 2) + capacity.responseOverheadBytes;
    const limits = [
        ['wire-output-bytes', wireOutputBytes, SITE_MODEL_BUDGET.outputBytes],
        ['http-body-bytes', call.httpBodyBytes ?? 0, capacity.maxHttpBodyBytes ?? Number.POSITIVE_INFINITY],
        ['output-tokens', outputTokens, capacity.maxOutputTokens],
        ['context-tokens', contextTokens, capacity.maxContextTokens],
    ] as const;
    for (const [reason, actual, limit] of limits)
        if (actual > limit) return {state: 'infeasible', reason, actual, limit};
    return {state: 'fits', inputTokens, outputTokens, contextTokens, wireOutputBytes};
}

export const RUN_REVIEW_LIMIT = 2;
export const RUN_TECHNICAL_LIMIT = 2;
export const MIN_INITIAL_EDITORIAL_MS = 270_000;
export type DispatchOperation = {
    operationId: string;
    kind: 'initial' | 'repair' | 'review';
    blockKeys: readonly string[];
};
export type DispatchBudget = ReturnType<typeof createDispatchBudget>;
export function createDispatchBudget(requiredBlockKeys: readonly string[], initial: readonly DispatchOperation[] = [],
    repairs: readonly DispatchOperation[] = [], reviews: readonly DispatchOperation[] = [], technical: readonly string[] = [],
    options: {priorDispatches?: number} = {}) {
    const required = new Set(requiredBlockKeys);
    const seenInitial = new Set<string>(), seenRepair = new Set<string>();
    const operations = [...initial, ...repairs, ...reviews];
    const allIds = new Set(operations.map(op => op.operationId));
    if (allIds.size !== operations.length || required.size !== requiredBlockKeys.length || !required.size ||
        reviews.length > RUN_REVIEW_LIMIT || technical.length > RUN_TECHNICAL_LIMIT ||
        technical.some(id => !allIds.has(id))) throw new Error('invalid-dispatch-budget');
    const record = (operation: DispatchOperation, expected: DispatchOperation['kind'], used: Set<string>) => {
        const keys = operation.blockKeys;
        if (!operation.operationId || operation.kind !== expected || !keys.length || new Set(keys).size !== keys.length ||
            keys.some(key => !required.has(key) || used.has(key) || expected === 'repair' && !seenInitial.has(key)))
            throw new Error('invalid-block-allowance');
        keys.forEach(key => used.add(key));
    };
    initial.forEach(operation => record(operation, 'initial', seenInitial));
    repairs.forEach(operation => record(operation, 'repair', seenRepair));
    if (reviews.some(operation => !operation.operationId || operation.kind !== 'review' || operation.blockKeys.length)) throw new Error('invalid-review-allowance');
    const B = initial.length, N = required.size, R = RUN_REVIEW_LIMIT, T = RUN_TECHNICAL_LIMIT;
    const dispatches = operations.length + technical.length;
    if (options.priorDispatches !== undefined && options.priorDispatches !== dispatches) throw new Error('invalid-dispatch-tally');
    return {B, N, R, T, dispatches, maxForCountedInitial: B + N + R + T,
        initialBlocksRemaining: N - seenInitial.size, repairBlocksRemaining: N - seenRepair.size,
        reviewRemaining: R - reviews.length, technicalRemaining: T - technical.length};
}

type Work = {
    analysis: readonly CallEnvelope[]; editorial: readonly CallEnvelope[];
    analysisRepairs?: readonly CallEnvelope[]; editorialRepairs?: readonly CallEnvelope[];
    /** Keep the two review windows separate; any review-driven repair occurs between them. */
    reviews: readonly [CallEnvelope, CallEnvelope] | readonly [CallEnvelope] | readonly [];
    reviewRepairs?: readonly CallEnvelope[];
    representativeRepair?: CallEnvelope;
};
export type TimelineInput = {
    config: PlanningConfig; evidence: ConfigurationEvidence | null;
    claimedAtMs: number; nowMs: number; deadlineMs: number;
    work: Work; phase: 'before-editorial' | 'analysis-revision' | 'editorial' | 'review' | 'closing';
    planningStage: 'initial' | 'remaining';
    waitMs?: number; preparationMs: number; fusionMs: number; compilationMs: number; finalizationMs: number; commitMs: number;
    scheduling?: 'waves';
    /** Preserve a failed or recovery call's original deadlines at the caller. */
    unavailableSlots?: number;
};

export function estimateEditionTimeline(input: TimelineInput) {
    const {config, work, phase, deadlineMs, nowMs, claimedAtMs} = input;
    const {preparationMs, fusionMs, compilationMs, finalizationMs, commitMs, waitMs = 0, unavailableSlots = 0} = input;
    if (![preparationMs, fusionMs, compilationMs, finalizationMs, commitMs, waitMs, unavailableSlots].every(int) ||
        ![claimedAtMs, nowMs, deadlineMs].every(Number.isSafeInteger) || nowMs < claimedAtMs || deadlineMs !== claimedAtMs + 1800_000)
        throw new Error('invalid-run-deadline');
    const remainingMs = Math.max(0, deadlineMs - nowMs);
    if (nowMs >= deadlineMs) return {state: 'expired' as const, remainingMs, reason: 'deadline'};
    if (new Set(work.reviews.map(call => call.kind)).size !== work.reviews.length ||
        work.reviews.some(call => call.kind !== 'review' && call.kind !== 'review-followup') ||
        work.reviews.length === 2 && work.reviews[0].kind !== 'review') throw new Error('review-timeline-order');
    if (input.planningStage === 'initial' && (phase !== 'before-editorial' || work.reviews.length !== RUN_REVIEW_LIMIT ||
        !work.representativeRepair && !work.analysisRepairs?.length && !work.editorialRepairs?.length && !work.reviewRepairs?.length))
        throw new Error('initial-reserve-coverage');
    const evidence = authorizedEvidence(config, input.evidence);
    if (!evidence) return {state: 'measurement-required' as const, remainingMs, reason: 'configuration-evidence'};
    const slots = Math.min(config.provider === 'codex-subscription' ? 1 : config.maxInFlightPerRun, evidence.capacity.verifiedParallelism) - unavailableSlots;
    const operations = [
        ...work.analysis, ...(work.analysisRepairs ?? []), ...work.editorial, ...(work.editorialRepairs ?? []),
        ...work.reviews, ...(work.reviewRepairs ?? []), ...(work.representativeRepair ? [work.representativeRepair] : []),
    ];
    if (new Set(operations.map(call => call.id)).size !== operations.length) throw new Error('duplicate-timeline-operation');
    if (operations.length && slots < 1) return {state: 'infeasible' as const, remainingMs, reason: 'model-slots'};
    if (work.analysis.some(call => call.kind !== 'analysis') || work.editorial.some(call => call.kind !== 'editorial') ||
        work.analysisRepairs?.some(call => call.kind !== 'analysis-repair') || work.editorialRepairs?.some(call => call.kind !== 'editorial-repair') ||
        work.reviewRepairs?.some(call => call.kind !== 'editorial-repair') ||
        work.representativeRepair && !['analysis-repair', 'editorial-repair'].includes(work.representativeRepair.kind)) throw new Error('timeline-phase');
    const measured: {call: CallEnvelope; sample: DurationSample; capacity: Extract<CapacityResult, {state: 'fits'}>; ms: number}[] = [];
    for (const call of operations) {
        const capacity = checkCallCapacity(call, config, evidence);
        if (capacity.state !== 'fits') return {...capacity, remainingMs, callId: call.id};
        const observations = evidence.durations.filter(sample => sample.kind === call.kind && call.promptBytes <= sample.maxPromptBytes &&
            call.outputBytes <= sample.maxOutputBytes && int(sample.providerMs) && int(sample.sampleCount) && sample.sampleCount > 0 && sample.source);
        if (observations.length === 0) return {state: 'measurement-required' as const, reason: 'call-timing', callId: call.id, remainingMs};
        const sample = observations.reduce((worse, value) => worse.providerMs >= value.providerMs ? worse : value);
        const ms = sample.providerMs + evidence.lockWaitMs;
        if (ms >= config.timeoutMs) return {state: 'infeasible' as const, reason: 'call-timeout', callId: call.id, ms, limit: config.timeoutMs, remainingMs};
        if (sample.timedOut) return {state: 'measurement-required' as const, reason: 'censored-call-timing', callId: call.id, lowerBoundMs: ms, remainingMs};
        measured.push({call, sample, capacity, ms});
    }
    const msByCall = new Map(measured.map(observation => [observation.call.id, observation.ms]));
    const timeFor = (calls: readonly CallEnvelope[] = []) => {
        if (!calls.length) return 0;
        const longestFirst = calls.map(call => msByCall.get(call.id)!).sort((a, b) => b - a);
        if (input.scheduling === 'waves') return longestFirst.reduce((sum, ms, index) => sum + (index % slots === 0 ? ms : 0), 0);
        const lanes = Array.from({length: slots}, () => 0);
        // Schedule larger measured calls first; return a reproducible bound for
        // those lanes. The coordinator can use this order at each barrier.
        for (const ms of longestFirst) {
            const next = lanes.indexOf(Math.min(...lanes));
            lanes[next] += ms;
        }
        return Math.max(...lanes);
    };
    const phases = {
        preparation: preparationMs, waiting: waitMs, analysis: timeFor(work.analysis), analysisRepair: timeFor(work.analysisRepairs),
        fusion: fusionMs, editorial: Math.max(timeFor(work.editorial), phase === 'before-editorial' ? MIN_INITIAL_EDITORIAL_MS : 0),
        editorialRepair: timeFor(work.editorialRepairs),
        review: timeFor(work.reviews.filter(call => call.kind === 'review')),
        reviewRepair: timeFor(work.reviewRepairs),
        reviewFollowup: timeFor(work.reviews.filter(call => call.kind === 'review-followup')),
        repairReserve: work.representativeRepair ? timeFor([work.representativeRepair]) : 0,
        compilation: compilationMs, finalization: finalizationMs, commit: commitMs,
    };
    const estimatedMs = Object.values(phases).reduce((sum, ms) => sum + ms, 0);
    return {state: estimatedMs <= remainingMs ? 'feasible' as const : 'infeasible' as const,
        reason: estimatedMs <= remainingMs ? 'fits-deadline' : 'edition-deadline',
        remainingMs, estimatedMs, slackMs: remainingMs - estimatedMs, phases, slots, perCall: measured, evidenceSource: evidence.source};
}
