import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { FusionParameters } from '../../../../domain/photography/fusion';
import { callSiteModel, SiteModelError, type SiteModelExecution, type SiteModelRequest } from '../../model';
import type { SiteHttpStageParams } from '../../model/profile-settings';
import { digest } from '../../store/contracts';
import type { JournalContent, KnowledgeSelection, ModelArtifact } from '../contracts';
import { buildStablePrefix, compileCompactAnalysis, digestStablePrefix } from './analysis';
import { buildAnalysisPrompt, projectBrief } from './brief';
import type {
    JournalCheckpointStore, JournalV2Checkpoint, JournalV2CheckpointIssue, JournalV2CheckpointMutation, JournalV2FrozenAnalysis, JournalV2Item,
    JournalV2ItemCheckpoint, JournalV2RunIdentity, JournalV2RunProgress, RationaleCheckpoint,
} from './checkpoint-port';
import {
    JOURNAL_V2_LIMITS, JOURNAL_V2_PROTOCOL, REVIEW_FINDING_LIMIT, type AuthoredRationale, type CompactBrief, type EditorialGroupPlan, type EditorialSectionPlan,
    type JournalV2ReviewProgress, type JournalV2Usage, type RationalePayload, type ReviewDiagnostic, type ReviewFormatCause, type StablePrefix,
} from './contracts';
import { buildV2Foundation, fallbackDraft } from './fallback';
import { CROSS_GROUP, isManualSection, planEditorialGroups, planReviewUnits, type EditorialUnit } from './groups';
import {
    analysisCorrectionPrompt, analysisResponseSchema, buildEditorialPrompt, buildRationaleRepairPrompt, buildReviewPrompt,
    editorialResponseSchema, PROMPT_VERSION, rationaleResponseSchema, REVIEW_PROMPT_VERSION, reviewResponseSchema,
} from './prompts';
import { fallbackRationale, rationaleCheckpoint, rationaleVersion, validRationaleText } from './rationales';
import {
    fieldForSection, hasReviewProof, readReviewResponse, reviewRationales, sameRevision, sectionRevision,
    type ReviewField, type Revision,
} from './review';
import {
    assembleJournalV2, checkpointIssue, decodeModelJson, JournalV2EngineError, readModelObject, sectionKey, validateSectionHard,
} from './validate';

export { JournalV2EngineError } from './validate';

export type JournalV2ModelProfile =
    | {provider: 'codex-subscription'}
    | {provider: 'openai-compatible'; maxInFlightPerRun?: number; stageParams?: SiteHttpStageParams; escalationModel?: string | null};

export type JournalV2Stage = 'preparation' | 'analysis' | 'editorial' | 'review' | 'assembly';
export type JournalV2StageEvent = {stage: JournalV2Stage; state: 'started' | 'completed' | 'failed'};

export type JournalV2Options = {
    identity: JournalV2RunIdentity;
    models: ModelArtifact;
    /** Production binds the full immutable stored artifact. Standalone runs bind raw weather. */
    storedEvidenceId?: string;
    knowledge: readonly KnowledgeSelection[];
    knowledgeCoverage?: JournalContent['knowledgeCoverage'];
    fusionParameters?: FusionParameters;
    store: JournalCheckpointStore;
    model: JournalV2ModelProfile;
    claimStartedAt?: number;
    proposedRunId?: string;
    signal?: AbortSignal;
    verifyAuthority?: (signal: AbortSignal) => Promise<void>;
    authorizeDispatch?: SiteModelRequest['authorize'];
    callModel?: typeof callSiteModel;
    /** Trusted local observer. A completed stage has committed all its checkpoint writes. */
    onStage?: (event: JournalV2StageEvent) => void;
    now?: () => number;
};

type Item<T extends JournalV2Item['kind']> = Extract<JournalV2ItemCheckpoint, {kind: T}>;
type ReviewPayload = NonNullable<JournalV2ReviewProgress['pending']>;
type Stage = 'analysis' | 'editorial' | 'review';
type OverviewWarmup = {start: () => void; release: () => void};
type CallSpec = {
    stage: Stage; purpose: string; prompt: StablePrefix; schema: Record<string, unknown>; escalate?: boolean; warmup?: OverviewWarmup;
} & ({operation: 'generation' | 'repair'; keys: readonly string[]} | {operation: 'review'});
type CallOutput = {payload: string | null; lastModel: string | null; lastUsage: JournalV2Item['lastUsage']; formatCode?: string};
type AttemptOutcome = {output: CallOutput} | {retryAt: number};

const RETRY_BACKOFF_MS = [10_000, 30_000, 60_000];
const OVERVIEW_WARMUP_MS = 3000;
const REPAIR_RESERVED = 'REPAIR_RESERVED';
const ADDRESSED_FINDING = 'ADDRESSED_FINDING';
const FIRST_REPAIR_BATCH_LIMIT = 3;
const EMPTY_ITEM = {revision: 0, repairCount: 0, contentDigest: null, payload: null, lastModel: null, lastUsage: null, issues: []};
const EMPTY_REVIEW: JournalV2ReviewProgress = {roundsUsed: 0, rounds: [], pending: null};

function reviewIssue(code: string, round: number, attempt: 1 | 2, detail: Omit<ReviewDiagnostic, 'round' | 'attempt'>): JournalV2CheckpointIssue {
    const {index, field} = detail;
    return {
        code, finding: null, reviewDiagnostic: {round, attempt, ...detail},
        fieldPath: index === undefined ? [] : ['findings', index, ...(field ? [field] : [])],
    };
}

function item<T extends JournalV2Item['kind']>(snapshot: JournalV2Checkpoint, key: string, kind: T): Item<T> | undefined {
    const row = snapshot.items.find(entry => entry.itemKey === key);
    return row?.kind === kind ? row as Item<T> : undefined;
}
function update(next: JournalV2Item, previous?: JournalV2ItemCheckpoint) {
    // Checkpoint values own CAS metadata, which must not enter persisted item payloads.
    const value: JournalV2Item & {version?: number} = {...next};
    delete value.version;
    return {expectedVersion: previous?.version ?? null, next: value};
}
function runUpdate(snapshot: JournalV2Checkpoint, next: Partial<JournalV2RunProgress>) {
    return {expectedVersion: snapshot.run.version, next: {...snapshot.run.progress, ...next}};
}
function receiptUsage(execution: SiteModelExecution | undefined): CallOutput['lastUsage'] {
    if (!execution?.receipt || execution.receipt.dispatchState === 'not-dispatched') return null;
    const {inputTokens, cachedInputTokens, outputTokens} = execution.usage;
    return {inputTokens, cachedInputTokens, outputTokens, providerMs: execution.receipt.providerDurationMs ?? 0};
}
function settleUsage(usage: JournalV2Usage, execution: SiteModelExecution | undefined): JournalV2Usage {
    const measurement = receiptUsage(execution);
    if (execution?.receipt?.dispatchState === 'not-dispatched')
        return {...usage, calls: usage.calls - 1, unknownUsageCalls: usage.unknownUsageCalls - 1};
    if (!measurement) return usage;
    const sum = (a: number | null, b: number | null) => b === null ? a : (a ?? 0) + b;
    const fullyReported = execution?.receipt?.dispatchState === 'dispatched' && execution.receipt.usageState === 'reported' &&
        measurement.inputTokens !== null && measurement.cachedInputTokens !== null && measurement.outputTokens !== null;
    return {
        calls: usage.calls, unknownUsageCalls: usage.unknownUsageCalls - Number(fullyReported),
        inputTokens: sum(usage.inputTokens, measurement.inputTokens), cachedInputTokens: sum(usage.cachedInputTokens, measurement.cachedInputTokens),
        outputTokens: sum(usage.outputTokens, measurement.outputTokens), providerMs: usage.providerMs + measurement.providerMs,
    };
}

class Execution {
    readonly now: () => number;
    readonly signal: AbortSignal;
    runId = '';
    private readonly controller = new AbortController();
    private readonly model: JournalV2ModelProfile;
    private readonly baseConcurrency: number;
    private concurrency: number;
    private inFlight = 0;
    private cooldownUntil = 0;
    private readonly waiters = new Set<() => void>();
    private deadline = Infinity;
    private timer?: ReturnType<typeof setTimeout>;
    private writes = Promise.resolve();

    constructor(private readonly options: JournalV2Options) {
        this.now = options.now ?? (() => Date.now());
        this.signal = this.controller.signal;
        this.model = structuredClone(options.model);
        this.baseConcurrency = this.model.provider === 'codex-subscription' ? 1 : this.model.maxInFlightPerRun ?? 4;
        if (!Number.isInteger(this.baseConcurrency) || this.baseConcurrency < 1 || this.baseConcurrency > 8)
            throw new JournalV2EngineError('JOURNAL_V2_MODEL_CONCURRENCY');
        this.concurrency = this.baseConcurrency;
        options.signal?.addEventListener('abort', this.cancel, {once: true});
        if (options.signal?.aborted) this.cancel();
    }

    setDeadline(deadline: number) {
        if (!Number.isFinite(deadline)) throw new JournalV2EngineError('JOURNAL_V2_DEADLINE');
        this.deadline = deadline;
        clearTimeout(this.timer);
        this.check();
        this.timer = setTimeout(() => this.controller.abort(new JournalV2EngineError('JOURNAL_V2_DEADLINE')), Math.max(1, deadline - this.now()));
    }

    resetConcurrency() {
        if (this.now() >= this.cooldownUntil) this.concurrency = this.baseConcurrency;
    }

    restoreCooldown(at: string | null) {
        if (at === null) return;
        this.cooldownUntil = Date.parse(at);
        if (!Number.isFinite(this.cooldownUntil)) throw new JournalV2EngineError('JOURNAL_V2_RETRY_COOLDOWN');
        if (this.cooldownUntil > this.now()) this.reduceConcurrency();
    }

    private reduceConcurrency() {
        this.concurrency = Math.max(1, Math.floor(this.concurrency / 2));
    }

    close() {
        clearTimeout(this.timer);
        this.options.signal?.removeEventListener('abort', this.cancel);
        this.cancel();
    }

    private cancel = () => this.controller.abort(new JournalV2EngineError('JOURNAL_V2_CANCELLED'));

    private check() {
        if (this.now() >= this.deadline) this.controller.abort(new JournalV2EngineError('JOURNAL_V2_DEADLINE'));
        this.signal.throwIfAborted();
    }

    async through<T>(action: () => Promise<T>): Promise<T> {
        this.check();
        let abort!: () => void;
        const interrupted = new Promise<never>((_resolve, reject) => {
            abort = () => reject(this.signal.reason);
            this.signal.addEventListener('abort', abort, {once: true});
        });
        try {
            const result = await Promise.race([interrupted, action()]);
            this.check();
            return result;
        } finally {
            this.signal.removeEventListener('abort', abort);
        }
    }

    async verifyAuthority() {
        await this.through(async () => this.options.verifyAuthority?.(this.signal));
    }

    async stage<T>(stage: JournalV2Stage, work: () => Promise<T>) {
        this.options.onStage?.({stage, state: 'started'});
        let result: T;
        try {
            result = await work();
        } catch (error) {
            this.options.onStage?.({stage, state: 'failed'});
            throw error;
        }
        this.options.onStage?.({stage, state: 'completed'});
        return result;
    }

    async warmOverview(
        writeOverview: (warmup?: OverviewWarmup) => Promise<void>, writeRemaining: () => Promise<void>,
    ) {
        if (this.model.provider !== 'openai-compatible' || this.baseConcurrency === 1) {
            await Promise.all([writeOverview(), writeRemaining()]);
            return;
        }
        let timer: ReturnType<typeof setTimeout> | undefined;
        let opened = false;
        let unblock!: () => void;
        const ready = new Promise<void>(resolve => { unblock = resolve; });
        const release = () => { opened = true; clearTimeout(timer); unblock(); };
        const start = () => {
            if (!opened && timer === undefined) timer = setTimeout(release, OVERVIEW_WARMUP_MS);
        };
        const overview = writeOverview({start, release});
        try {
            await this.through(() => Promise.race([overview, ready]));
            release();
            await Promise.all([overview, writeRemaining()]);
        } finally {
            release();
        }
    }

    async read(): Promise<JournalV2Checkpoint> {
        const snapshot = await this.through(() => this.options.store.load(this.runId));
        if (!snapshot) throw new JournalV2EngineError('JOURNAL_V2_CHECKPOINT_LOST');
        return snapshot;
    }

    mutate(build: (snapshot: JournalV2Checkpoint) => JournalV2CheckpointMutation | undefined) {
        const write = this.writes.then(async () => {
            for (;;) {
                const current = await this.read();
                if (!['running', 'assembled'].includes(current.run.progress.status))
                    throw new JournalV2EngineError('JOURNAL_V2_RUN_CLOSED');
                const mutation = build(current);
                if (!mutation) return;
                const result = await this.through(() => this.options.store.compareAndSwap(this.runId, mutation));
                if (result !== 'conflict') return;
            }
        });
        this.writes = write.catch(() => {});
        return write;
    }

    private async wait(ms: number) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            await this.through(() => new Promise<void>(resolve => { timer = setTimeout(resolve, Math.max(0, ms)); }));
        } finally {
            clearTimeout(timer);
        }
    }

    private async acquire() {
        for (;;) {
            this.check();
            if (this.now() < this.cooldownUntil) {
                await this.wait(this.cooldownUntil - this.now());
                continue;
            }
            if (this.inFlight < this.concurrency) {
                this.inFlight++;
                return;
            }
            let ready!: () => void;
            try {
                await this.through(() => new Promise<void>(resolve => { ready = resolve; this.waiters.add(ready); }));
            } finally {
                this.waiters.delete(ready);
            }
        }
    }

    private release() {
        this.inFlight--;
        for (const ready of this.waiters) ready();
    }

    private async attempt(spec: CallSpec, reacquireAfterCooldown: () => Promise<void>): Promise<AttemptOutcome> {
        const http = this.model.provider === 'openai-compatible' ? this.model : undefined;
        const request: SiteModelRequest = {
            configVersion: this.options.identity.configVersion, generationRunId: this.runId, requestId: randomUUID(),
            purpose: spec.purpose, promptVersion: spec.operation === 'review' ? REVIEW_PROMPT_VERSION : PROMPT_VERSION,
            prompt: spec.prompt, responseSchema: spec.schema,
            deadline: this.deadline, signal: this.signal, authorize: this.options.authorizeDispatch,
            ...(spec.operation === 'review' ? {operation: 'review', allowedWriteKeys: []} : {operation: spec.operation, allowedWriteKeys: spec.keys}),
            ...(http ? {stream: true, ...http.stageParams?.[spec.stage],
                ...(spec.escalate && http.escalationModel ? {modelOverride: http.escalationModel} : {}),
                ...(spec.warmup && {onHttpStreamProgress: phase =>
                    phase === 'dispatched' ? spec.warmup!.start() : spec.warmup!.release()}),
            } : {}),
        };
        // Reserve the attempt as unknown before entering the transport. A process that
        // dies with an uncertain receipt leaves truthful counts on the original run.
        await this.verifyAuthority();
        await this.mutate(snapshot => {
            if (snapshot.run.progress.status !== 'running') throw new JournalV2EngineError('JOURNAL_V2_RUN_CLOSED');
            const {usage} = snapshot.run.progress;
            return {run: runUpdate(snapshot, {usage: {...usage, calls: usage.calls + 1, unknownUsageCalls: usage.unknownUsageCalls + 1}})};
        });
        await reacquireAfterCooldown();
        const model = this.options.callModel ?? callSiteModel;
        let result: Awaited<ReturnType<typeof callSiteModel>> | undefined;
        let fault: SiteModelError | undefined;
        try {
            result = await this.through(() => {
                // Bound the wait even when an injected gateway does not report dispatch.
                spec.warmup?.start();
                return model(request);
            });
        } catch (error) {
            if (!(error instanceof SiteModelError) ||
                ['SITE_CONFIG_CHANGED', 'SITE_CONFIG_CONFLICT', 'SITE_MODEL_CANCELLED'].includes(error.code)) throw error;
            fault = error;
        }
        const rateLimited = fault?.code === 'SITE_MODEL_RATE_LIMITED';
        const failedAt = this.now();
        const retryAfter = Date.parse(fault?.execution?.receipt?.retryAfterAt ?? '') || 0;
        if (rateLimited) this.reduceConcurrency();
        if (rateLimited || retryAfter > failedAt)
            this.cooldownUntil = Math.max(this.cooldownUntil, rateLimited ? failedAt + RETRY_BACKOFF_MS[0] : 0, retryAfter);

        await this.verifyAuthority();
        const execution = result ?? fault?.execution;
        let retryAt: number | undefined;
        let exhausted = false;
        await this.mutate(snapshot => {
            const progress = snapshot.run.progress;
            const changes: Partial<JournalV2RunProgress> = {usage: settleUsage(progress.usage, execution)};
            if (fault?.retryClass === 'transport') {
                const used = progress.technicalRetriesUsed;
                exhausted = used === JOURNAL_V2_LIMITS.technicalRetries;
                if (exhausted) changes.status = 'failed';
                else {
                    retryAt = Math.max(failedAt + RETRY_BACKOFF_MS[used], retryAfter);
                    changes.technicalRetriesUsed = used + 1;
                    if (rateLimited) this.cooldownUntil = Math.max(this.cooldownUntil, retryAt);
                }
                if (this.cooldownUntil > failedAt)
                    changes.retryNotBeforeAt = new Date(this.cooldownUntil).toISOString();
            }
            return {run: runUpdate(snapshot, changes)};
        });
        if (exhausted) throw new JournalV2EngineError('JOURNAL_V2_TECHNICAL_RETRIES_EXHAUSTED', [], {cause: fault});
        if (retryAt !== undefined) return {retryAt};
        if (fault && fault.retryClass !== 'format') throw fault;
        return {output: {
            payload: result?.payload ?? null, formatCode: fault?.code,
            lastModel: execution?.observed.model ?? execution?.requested.model ?? null, lastUsage: receiptUsage(execution),
        }};
    }

    async call(spec: CallSpec): Promise<CallOutput> {
        for (;;) {
            await this.acquire();
            let holdsSlot = true;
            let attempt: AttemptOutcome;
            try {
                attempt = await this.attempt(spec, async () => {
                    if (this.now() >= this.cooldownUntil) return;
                    this.release();
                    holdsSlot = false;
                    await this.acquire();
                    holdsSlot = true;
                });
            } finally {
                if (holdsSlot) this.release();
            }
            if ('output' in attempt) return attempt.output;
            await this.wait(attempt.retryAt - this.now());
        }
    }
}

const analysisBusinessCodes = new Set([
    'JOURNAL_V2_GOAL_COVERAGE', 'JOURNAL_V2_WINDOW_SCOPE', 'JOURNAL_V2_DUPLICATE_PREFERRED_WINDOW',
    'JOURNAL_V2_DUPLICATE_WINDOW_NOTE', 'JOURNAL_V2_UNKNOWN_SUNSET', 'JOURNAL_V2_GOAL_KNOWLEDGE_SCOPE',
    'JOURNAL_V2_SUNSET_KNOWLEDGE_SCOPE', 'JOURNAL_V2_DUPLICATE_KNOWLEDGE_KEY', 'JOURNAL_V2_UNSAFE_ANALYSIS_TEXT',
]);
const analysisShapeCodes: Readonly<Record<string, string>> = {
    too_big: 'ANALYSIS_TOO_LONG',
    too_small: 'ANALYSIS_TOO_SHORT',
    unrecognized_keys: 'ANALYSIS_UNAUTHORIZED_FIELD',
    invalid_type: 'ANALYSIS_INVALID_TYPE',
};

function analysisErrorIssues(error: unknown): JournalV2CheckpointIssue[] {
    if (error instanceof z.ZodError) {
        const issues = new Map<string, JournalV2CheckpointIssue>();
        for (const issue of error.issues) {
            // These schemas use fixed property names and array indices. Unknown keys
            // and invalid values may appear in Zod metadata, which stays out of checkpoints.
            const fieldPath = issue.path.map(part => typeof part === 'number' ? part : String(part));
            const code = analysisShapeCodes[issue.code] ?? 'ANALYSIS_SHAPE';
            issues.set(JSON.stringify([code, fieldPath]), checkpointIssue(code, fieldPath));
            if (issues.size === 8) break;
        }
        if (issues.size) return [...issues.values()];
    }
    return [checkpointIssue(error instanceof Error && analysisBusinessCodes.has(error.message) ? error.message : 'ANALYSIS_SHAPE')];
}

async function freezeAnalysis(execution: Execution, options: JournalV2Options, brief: CompactBrief): Promise<JournalV2FrozenAnalysis> {
    const prompt = buildAnalysisPrompt(brief);
    for (;;) {
        const snapshot = await execution.read();
        if (snapshot.run.progress.frozenAnalysis) return snapshot.run.progress.frozenAnalysis;
        const current = item(snapshot, 'analysis', 'analysis');
        if (current?.state === 'FAILED') throw new JournalV2EngineError('JOURNAL_V2_ANALYSIS_EXHAUSTED');
        const correction = current?.state === 'REPAIR_PENDING';
        let repairCount = current?.repairCount ?? 0;
        if (correction && !isRepairReserved(current)) {
            repairCount++;
            await execution.mutate(checkpoint => {
                const previous = item(checkpoint, 'analysis', 'analysis')!;
                return {items: [update({...previous, repairCount, issues: [...previous.issues, checkpointIssue(REPAIR_RESERVED)]}, previous)]};
            });
        }
        const out = await execution.call({
            stage: 'analysis', purpose: 'v2-analysis', operation: correction ? 'repair' : 'generation', keys: ['analysis'],
            prompt: analysisCorrectionPrompt(prompt, current?.issues.filter(issue => issue.code !== REPAIR_RESERVED) ?? [], repairCount),
            schema: analysisResponseSchema,
        });

        let compiled: JournalV2FrozenAnalysis | null = null;
        let analysisIssues = [checkpointIssue(out.formatCode ?? 'ANALYSIS_SHAPE')];
        if (out.payload !== null) {
            try {
                const {analysis, editorialPlan, briefDigest, stablePrefixDigest} = compileCompactAnalysis(
                    decodeModelJson(out.payload).value, brief, options.models, options.knowledge, options.fusionParameters,
                );
                compiled = {analysis, editorialPlan, briefDigest, stablePrefixDigest};
            } catch (error) {
                analysisIssues = analysisErrorIssues(error);
            }
        }
        const exhausted = compiled === null && repairCount === JOURNAL_V2_LIMITS.contentRepairs;
        const analysis = compiled;
        await execution.mutate(checkpoint => {
            const previous = item(checkpoint, 'analysis', 'analysis');
            return {
                run: analysis ? runUpdate(checkpoint, {frozenAnalysis: analysis}) : exhausted ? runUpdate(checkpoint, {status: 'failed'}) : undefined,
                items: [update({
                    ...EMPTY_ITEM, kind: 'analysis', itemKey: 'analysis', groupId: null, repairCount,
                    revision: analysis ? 1 : 0, contentDigest: analysis ? digest(analysis.analysis) : null,
                    lastModel: out.lastModel, lastUsage: out.lastUsage, issues: analysis ? [] : analysisIssues,
                    state: analysis ? 'ACCEPTED' : exhausted ? 'FAILED' : 'REPAIR_PENDING',
                }, previous)],
            };
        });
        if (analysis) return analysis;
        if (exhausted) throw new JournalV2EngineError('JOURNAL_V2_ANALYSIS_EXHAUSTED');
    }
}

function isRepairReserved(row: JournalV2Item) {
    return row.issues.some(issue => issue.code === REPAIR_RESERVED);
}

function activeIssues(issues: readonly JournalV2CheckpointIssue[]) {
    return issues.filter(({code}) => code !== REPAIR_RESERVED && code !== ADDRESSED_FINDING);
}

function uniqueFindings<T extends {finding: NonNullable<JournalV2CheckpointIssue['finding']>}>(entries: T[]) {
    return [...new Map(entries.map(entry => [digest(entry.finding), entry])).values()].slice(0, REVIEW_FINDING_LIMIT);
}

function addressedIssues(issues: readonly JournalV2CheckpointIssue[]) {
    return uniqueFindings(activeIssues(issues).flatMap(({finding, fieldPath}) =>
        finding ? [{code: ADDRESSED_FINDING, fieldPath, finding}] : []));
}

const reviewKey = (id: EditorialUnit['id']) => `review:${id}` as const;

class EditorialRun {
    private readonly groups;
    private readonly units;
    private readonly bySection;
    private readonly foundation: JournalContent;

    constructor(
        private readonly execution: Execution, private readonly options: JournalV2Options,
        private readonly frozen: JournalV2FrozenAnalysis, private readonly prefix: StablePrefix,
    ) {
        this.groups = planEditorialGroups(frozen.editorialPlan);
        this.units = planReviewUnits(frozen.editorialPlan, this.groups);
        this.bySection = new Map(this.groups.flatMap(group => group.sections.map(section => [section.id, {group, section}] as const)));
        this.foundation = buildV2Foundation(options.models, frozen.analysis, options.knowledge,
            options.knowledgeCoverage ?? (options.knowledge.length ? 'available' : 'empty'));
    }

    private get plan() { return this.frozen.editorialPlan; }

    private mainlineContext(snapshot: JournalV2Checkpoint, excluded: ReadonlySet<string> = new Set()) {
        return this.plan.sections.flatMap(section => {
            if (!section.crossGroup || excluded.has(section.id)) return [];
            const row = item(snapshot, sectionKey(section.id), 'section');
            return row?.payload ? [{id: section.id, short: row.payload.short}] : [];
        });
    }

    async run() {
        let snapshot = await this.execution.read();
        if (snapshot.run.progress.status === 'running') {
            await this.closeFailedReview(snapshot);
            await this.execution.stage('editorial', async () => {
                this.execution.resetConcurrency();
                const pending = this.groups.flatMap(group => {
                    const sections = group.sections.filter(section => !item(snapshot, sectionKey(section.id), 'section'));
                    return sections.length ? [{group, sections}] : [];
                });
                const [first, ...others] = pending;
                if (first?.group.id === 'overview' && others.length) {
                    await this.execution.warmOverview(
                        warmup => this.writeSections(first.group, first.sections, undefined, warmup),
                        async () => { await Promise.all(others.map(({group, sections}) => this.writeSections(group, sections))); },
                    );
                } else await Promise.all(pending.map(({group, sections}) => this.writeSections(group, sections)));
            });
            snapshot = await this.execution.stage('review', async () => {
                for (;;) {
                    const current = await this.execution.read();
                    if (await this.completePendingReviews(current)) continue;
                    if (await this.repairOrResolve(current)) continue;
                    if (!await this.reserveReviews(current)) return current;
                }
            });
        }
        return this.execution.stage('assembly', async () => {
            const result = assembleJournalV2(snapshot, this.options.models, this.options.knowledge, this.foundation);
            await this.execution.verifyAuthority();
            await this.execution.mutate(checkpoint => checkpoint.run.progress.status === 'running'
                ? {run: runUpdate(checkpoint, {status: 'assembled'})} : undefined);
            return result;
        });
    }

    private async writeSections(
        group: EditorialGroupPlan, sections: readonly EditorialSectionPlan[],
        correction?: {rows: readonly Item<'section'>[]; clarifiedAngle?: string}, warmup?: OverviewWarmup,
    ) {
        const repairCount = correction?.rows[0].repairCount ?? 0;
        const repairRows = new Map(correction?.rows.map(row => [row.itemKey, row]));
        const out = await this.execution.call({
            stage: 'editorial', purpose: correction ? 'v2-section-repair' : `v2-edit:${group.id}`,
            operation: correction ? 'repair' : 'generation', keys: sections.map(section => section.id),
            prompt: buildEditorialPrompt(this.prefix, this.plan, sections, correction && {
                count: repairCount, clarifiedAngle: correction.clarifiedAngle,
                entries: sections.map(({id}) => {
                    const row = repairRows.get(sectionKey(id))!;
                    return {sectionId: id, draft: row.payload, issues: activeIssues(row.issues)};
                }),
            }),
            schema: editorialResponseSchema(sections), escalate: repairCount >= 2, warmup,
        });
        let output: ReturnType<typeof readModelObject> = null;
        if (out.payload !== null) {
            try { output = readModelObject(out.payload); } catch { /* A malformed response leaves each required key missing. */ }
        }
        const inspected = sections.map(section => {
            if (!output || !Object.hasOwn(output.values, section.id))
                return {section, draft: null, issues: [checkpointIssue(out.formatCode ?? 'MISSING_SECTION')]};
            if (output.duplicates.has(section.id)) return {section, draft: null, issues: [checkpointIssue('DUPLICATE_SECTION_KEY')]};
            const checked = validateSectionHard(output.values[section.id], section, this.plan);
            const repairRow = repairRows.get(sectionKey(section.id));
            if (checked.draft && repairRow && activeIssues(repairRow.issues).some(issue => issue.finding) &&
                digest(checked.draft) === repairRow.contentDigest)
                return {section, draft: null, issues: [checkpointIssue('REPAIR_UNCHANGED')]};
            return {section, ...checked};
        });
        await this.execution.mutate(snapshot => ({items: inspected.flatMap(({section, draft, issues}) => {
            const itemKey = sectionKey(section.id);
            const previous = item(snapshot, itemKey, 'section');
            const repairRow = repairRows.get(itemKey);
            if (previous?.version !== repairRow?.version) return [];
            const previousIssues = activeIssues(repairRow?.issues ?? []);
            return [update({
                ...EMPTY_ITEM, kind: 'section', itemKey, groupId: group.id, repairCount,
                revision: (previous?.revision ?? 0) + Number(draft !== null),
                payload: draft ?? previous?.payload ?? null, contentDigest: draft ? digest(draft) : previous?.contentDigest ?? null,
                lastModel: out.lastModel, lastUsage: out.lastUsage,
                // A failed attempt retains the previous draft, so its review findings still apply.
                issues: draft ? addressedIssues(previousIssues) : [...previousIssues.filter(issue => issue.finding), ...issues],
                state: draft ? 'ACCEPTED' : 'REPAIR_PENDING',
            }, previous)];
        })}));
    }

    private async repairOrResolve(snapshot: JournalV2Checkpoint) {
        const sections = snapshot.items.filter((row): row is Item<'section'> => row.kind === 'section' && row.state === 'REPAIR_PENDING');
        const rationales = this.plan.authoredRationales.flatMap(entry => {
            const row = rationaleCheckpoint(snapshot.items, entry.id);
            return row?.state === 'REPAIR_PENDING' ? [{entry, row}] : [];
        });
        if (!sections.length && !rationales.length) return false;
        const spent = (row: JournalV2Item) => row.repairCount === JOURNAL_V2_LIMITS.contentRepairs && !isRepairReserved(row);
        const exhausted = sections.filter(spent);
        if (exhausted.length) {
            await this.resolveExhausted(snapshot, exhausted);
            return true;
        }
        const exhaustedRationales = rationales.filter(({row}) => spent(row));
        if (exhaustedRationales.length) {
            await this.resolveRationales(exhaustedRationales);
            return true;
        }

        const angle = rationaleCheckpoint(snapshot.items, 'analysis:edition-angle');
        const clarifiedAngle = angle && angle.revision > 0 ? angle.payload?.text : undefined;
        this.execution.resetConcurrency();
        const reservedSections = await Promise.all(sections.map(row => this.reserveRepair(row)));
        const firstRepairs = new Map(reservedSections.filter(row => row.repairCount === 1).map(row => [row.itemKey, row]));
        const sectionTasks = reservedSections.filter(row => row.repairCount >= 2).map(row => {
            const {group, section} = this.bySection.get(row.itemKey.slice('section:'.length))!;
            return this.writeSections(group, [section], {rows: [row], clarifiedAngle});
        });
        for (const group of this.groups) {
            const targets = group.sections.filter(section => firstRepairs.has(sectionKey(section.id)));
            for (let start = 0; start < targets.length; start += FIRST_REPAIR_BATCH_LIMIT) {
                const chunk = targets.slice(start, start + FIRST_REPAIR_BATCH_LIMIT);
                const rows = chunk.map(section => firstRepairs.get(sectionKey(section.id))!);
                sectionTasks.push(this.writeSections(group, chunk, {rows, clarifiedAngle}));
            }
        }
        await Promise.all([...sectionTasks, ...rationales.map(async ({entry, row}) =>
            this.repairRationale(entry, await this.reserveRepair(row), snapshot))]);
        return true;
    }

    private async reserveRepair<T extends Item<'section'> | RationaleCheckpoint>(row: T): Promise<T> {
        if (isRepairReserved(row)) return row;
        await this.execution.mutate(current => {
            const previous = current.items.find(item => item.itemKey === row.itemKey);
            if (!previous || previous.version !== row.version)
                throw new JournalV2EngineError('JOURNAL_V2_STALE_REPAIR_SUBJECT', [row.itemKey]);
            return {items: [update({
                ...row, repairCount: row.repairCount + 1, issues: [...row.issues, checkpointIssue(REPAIR_RESERVED)],
            }, previous)]};
        });
        return {...row, version: row.version + 1, repairCount: row.repairCount + 1};
    }

    private async repairRationale(entry: AuthoredRationale, row: RationaleCheckpoint, snapshot: JournalV2Checkpoint) {
        const issues = activeIssues(row.issues);
        const out = await this.execution.call({
            stage: 'analysis', purpose: 'v2-rationale-repair', operation: 'repair', keys: [entry.id],
            prompt: buildRationaleRepairPrompt(this.prefix, entry, row.payload.text, row.repairCount, issues,
                entry.kind === 'edition-angle' ? this.mainlineContext(snapshot) : []),
            schema: rationaleResponseSchema(entry), escalate: row.repairCount >= 2,
        });
        let payload: RationalePayload | null = null;
        let code = out.formatCode ?? 'RATIONALE_SHAPE';
        if (out.payload !== null) {
            try {
                const output = readModelObject(out.payload);
                if (output && Object.keys(output.values).length === 1 && !output.duplicates.has(entry.id)) {
                    const value = output.values[entry.id];
                    if (!validRationaleText(entry.id, value)) code = 'RATIONALE_TEXT';
                    else if (value.trim() === row.payload.text.trim()) code = 'REPAIR_UNCHANGED';
                    else payload = {text: value};
                }
            } catch { /* Unusable JSON consumes this content attempt. */ }
        }
        await this.execution.mutate(current => {
            const previous = rationaleCheckpoint(current.items, entry.id);
            if (!previous || previous.version !== row.version)
                throw new JournalV2EngineError('JOURNAL_V2_STALE_REPAIR_SUBJECT', [entry.id]);
            return {items: [update({
                ...previous, state: payload ? 'ACCEPTED' : 'REPAIR_PENDING', payload: payload ?? row.payload,
                revision: row.revision + Number(payload !== null), contentDigest: payload ? digest(payload) : row.contentDigest,
                issues: payload ? addressedIssues(issues) : [...issues.filter(issue => issue.finding), checkpointIssue(code)],
                lastModel: out.lastModel, lastUsage: out.lastUsage,
            }, previous)]};
        });
    }

    private async resolveRationales(exhausted: {entry: AuthoredRationale; row: RationaleCheckpoint}[]) {
        const angle = exhausted.find(({entry}) => entry.kind === 'edition-angle');
        const code = angle ? 'JOURNAL_V2_ANALYSIS_REVIEW_BLOCKED' : null;
        const targets = angle ? [angle] : exhausted;
        const writes = targets.map(({entry, row}) => {
            if (code) return update({...row, state: 'FAILED', issues: [...row.issues, checkpointIssue(code)]}, row);
            const payload = fallbackRationale(this.options.models, this.plan, entry);
            return update({
                ...row, state: 'FALLBACK_READY', revision: row.revision + 1, contentDigest: digest(payload), payload,
                issues: [...row.issues, checkpointIssue('DETERMINISTIC_RATIONALE_FALLBACK')],
            }, row);
        });
        await this.execution.mutate(current => {
            const stale = targets.find(({entry, row}) => rationaleCheckpoint(current.items, entry.id)?.version !== row.version);
            if (stale) throw new JournalV2EngineError('JOURNAL_V2_STALE_REPAIR_SUBJECT', [stale.entry.id]);
            return {items: writes, run: code ? runUpdate(current, {status: 'failed'}) : undefined};
        });
        if (code && angle) throw new JournalV2EngineError(code, [angle.entry.id]);
    }

    private async resolveExhausted(snapshot: JournalV2Checkpoint, exhausted: Item<'section'>[]) {
        const sections = exhausted.map(row => this.bySection.get(row.itemKey.slice('section:'.length))!.section);
        const core = sections.filter(section => !section.fallbackAllowed || !isManualSection(section.id));
        const count = snapshot.run.progress.fallbackSectionIds.length + exhausted.length;
        const code = core.length ? 'JOURNAL_V2_CORE_SECTION_EXHAUSTED' :
            count > JOURNAL_V2_LIMITS.fallbackSections ? 'JOURNAL_V2_FALLBACK_LIMIT' : null;
        const changes = exhausted.map((row, index) => {
            if (code) return update({...row, state: 'FAILED', issues: [...row.issues, checkpointIssue(code)]}, row);
            const payload = fallbackDraft(this.foundation, sections[index], this.plan);
            return update({
                ...row, state: 'FALLBACK_READY', revision: row.revision + 1, contentDigest: digest(payload), payload,
                issues: [...row.issues, checkpointIssue('TEMPLATE_FALLBACK')],
            }, row);
        });
        await this.execution.mutate(current => ({
            run: runUpdate(current, code ? {status: 'failed'} : {
                fallbackSectionIds: [...current.run.progress.fallbackSectionIds, ...sections.map(section => section.id)],
            }),
            items: changes,
        }));
        if (code) throw new JournalV2EngineError(code, (core.length ? core : sections).map(section => section.id));
    }

    private async reserveReviews(snapshot: JournalV2Checkpoint) {
        const reserveUnit = (unit: EditorialUnit) => {
            const previous = item(snapshot, reviewKey(unit.id), 'review');
            const progress = previous?.payload ?? EMPTY_REVIEW;
            const drafts = unit.sections.flatMap(section => {
                const row = item(snapshot, sectionKey(section.id), 'section');
                return row?.state === 'ACCEPTED' ? [sectionRevision(section.id, row)] : [];
            });
            const rationales = reviewRationales(this.plan, unit, snapshot.items)
                .filter(({state}) => state === 'ACCEPTED').map(({subject}) => subject);
            const subjects = [...drafts, ...rationales].filter(subject => !hasReviewProof(progress, subject));
            if (progress.roundsUsed && !subjects.length) return [];
            if (progress.roundsUsed === JOURNAL_V2_LIMITS.reviewRounds)
                throw new JournalV2EngineError('JOURNAL_V2_REVIEW_ROUND_LIMIT', subjects.map(subject => subject.sectionId));
            const round = progress.roundsUsed + 1;
            const priorFindings = round > 1 ? uniqueFindings(subjects.flatMap(({sectionId}) => {
                const targetKey = sectionId.startsWith('analysis:') ? sectionId : sectionKey(sectionId);
                const target = snapshot.items.find(row => row.itemKey === targetKey);
                return (target?.issues ?? []).flatMap(({code, finding}) =>
                    code === ADDRESSED_FINDING && finding ? [{finding}] : []);
            })).map(({finding}) => finding) : [];
            const payload = subjects.length
                ? {...progress, roundsUsed: round, pending: {round, subjects, ...(priorFindings.length ? {priorFindings} : {})}}
                : progress;
            return [update({
                ...EMPTY_ITEM, ...previous, kind: 'review', itemKey: reviewKey(unit.id), groupId: unit.id === CROSS_GROUP ? null : unit.id,
                state: subjects.length ? 'PENDING' : 'ACCEPTED', payload,
            }, previous)];
        };
        const topicalChanges = this.units.filter(unit => unit.id !== CROSS_GROUP).flatMap(reserveUnit);
        const changes = topicalChanges.length ? topicalChanges : this.units.filter(unit => unit.id === CROSS_GROUP).flatMap(reserveUnit);
        if (!changes.length) return false;
        await this.execution.mutate(() => ({items: changes}));
        return true;
    }

    private async completePendingReviews(snapshot: JournalV2Checkpoint) {
        const active = this.units.flatMap(unit => {
            const row = item(snapshot, reviewKey(unit.id), 'review');
            return row?.payload.pending ? [{unit, row, pending: row.payload.pending}] : [];
        });
        if (!active.length) return false;
        this.execution.resetConcurrency();
        // Resolve dispatched first responses before a format correction wave. Each unit commits its own result.
        const initial = active.filter(({pending}) => !pending.formatCorrection);
        const settled = await Promise.allSettled((initial.length ? initial : active)
            .map(({unit, row, pending}) => this.review(unit, row, pending, snapshot)));
        await this.closeFailedReview(await this.execution.read());
        const failure = settled.find(result => result.status === 'rejected');
        if (failure) throw failure.reason;
        return true;
    }

    private async closeFailedReview(snapshot: JournalV2Checkpoint) {
        const failed = snapshot.items.some(row => row.kind === 'review' && row.state === 'FAILED');
        if (!failed) return;
        if (snapshot.run.progress.status === 'running')
            await this.execution.mutate(current => ({run: runUpdate(current, {status: 'failed'})}));
        throw new JournalV2EngineError('JOURNAL_V2_REVIEW_RESPONSE');
    }

    private async recordReviewFormatFailure(
        row: Item<'review'>, pending: ReviewPayload, cause: ReviewFormatCause,
        issues: JournalV2CheckpointIssue[], out: CallOutput,
    ) {
        await this.execution.mutate(current => {
            const reviewing = item(current, row.itemKey, 'review');
            if (reviewing?.version !== row.version)
                throw new JournalV2EngineError('JOURNAL_V2_STALE_REVIEW_SUBJECT', [row.itemKey]);
            const terminal = pending.formatCorrection !== undefined;
            const progress = reviewing.payload;
            return {items: [update({
                ...reviewing, state: terminal ? 'FAILED' : 'PENDING', lastModel: out.lastModel, lastUsage: out.lastUsage,
                issues: [...reviewing.issues, ...issues],
                payload: terminal ? {
                    ...progress, pending: null, rounds: [...progress.rounds, {
                        round: pending.round, covered: pending.subjects.map(subject => ({...subject, passed: false})),
                    }],
                } : {...progress, pending: {...pending, formatCorrection: cause}},
            }, reviewing)]};
        });
    }

    private async review(unit: EditorialUnit, row: Item<'review'>, pending: ReviewPayload, snapshot: JournalV2Checkpoint) {
        const {round, subjects} = pending;
        const subjectIds = new Set(subjects.map(subject => subject.sectionId));
        const fields = new Map<string, ReviewField>();
        const passages = unit.sections.flatMap(section => {
            if (!subjectIds.has(section.id)) return [];
            const current = item(snapshot, sectionKey(section.id), 'section');
            const subject = subjects.find(candidate => candidate.sectionId === section.id)!;
            if (!current?.payload || !sameRevision(subject, sectionRevision(section.id, current)) || digest(current.payload) !== subject.contentDigest)
                throw new JournalV2EngineError('JOURNAL_V2_STALE_REVIEW_SUBJECT', [section.id]);
            const field = fieldForSection(unit);
            fields.set(section.id, field);
            return [{id: section.id, duty: section.duty, short: current.payload.short,
                ...(field === 'both' ? {full: current.payload.full} : {})}];
        });
        const rationales = reviewRationales(this.plan, unit, snapshot.items).filter(({entry}) => subjectIds.has(entry.id));
        for (const {entry} of rationales) fields.set(entry.id, 'full');
        if (fields.size !== subjects.length || rationales.some(({subject}) => !subjects.some(assigned => sameRevision(assigned, subject))))
            throw new JournalV2EngineError('JOURNAL_V2_STALE_REVIEW_SUBJECT');

        const angleClarified = rationales.some(({entry, subject}) => entry.kind === 'edition-angle' && subject.revision > 0);
        const context = angleClarified || unit.id === CROSS_GROUP && round > 1 ? this.mainlineContext(snapshot, subjectIds) : [];
        const correction = pending.formatCorrection && {
            cause: pending.formatCorrection, fields,
            diagnostics: row.issues.flatMap(({reviewDiagnostic}) =>
                reviewDiagnostic?.round === round && reviewDiagnostic.attempt === 1 ? [reviewDiagnostic] : []),
        };
        const out = await this.execution.call({
            stage: 'review', purpose: `v2-review:${unit.id}`, operation: 'review',
            prompt: buildReviewPrompt(this.prefix, unit.id, round, passages,
                rationales.map(({entry, payload}) => ({...entry, text: payload.text})), context, correction, pending.priorFindings),
            schema: reviewResponseSchema(fields),
        });
        const parsed = readReviewResponse(out.payload, fields, out.formatCode);
        const attempt = correction ? 2 : 1;
        const reviewIssues = [
            ...parsed.ignored.map(detail => reviewIssue('IGNORED_REVIEW_FINDING', round, attempt, detail)),
            ...parsed.truncated.map(detail => reviewIssue('TRUNCATED_REVIEW_FINDING', round, attempt, detail)),
        ];
        if (parsed.failure) {
            reviewIssues.push(reviewIssue('REVIEW_FORMAT_FAILURE', round, attempt, parsed.failure));
            await this.recordReviewFormatFailure(row, pending, parsed.failure.cause, reviewIssues, out);
            return;
        }
        const findings = parsed.valid;
        const issuesFor = (id: string): JournalV2CheckpointIssue[] => findings.filter(finding => finding.sectionId === id).map(finding => ({
            code: finding.category, fieldPath: [finding.field], finding,
        }));
        await this.execution.mutate(current => {
            const reviewing = item(current, row.itemKey, 'review');
            if (reviewing?.version !== row.version)
                throw new JournalV2EngineError('JOURNAL_V2_STALE_REVIEW_SUBJECT', [unit.id]);
            const clearAddressed = (target: JournalV2ItemCheckpoint, subject: Revision) => {
                if (!target.issues.some(issue => issue.code === ADDRESSED_FINDING)) return [];
                const outstanding = this.units.some(other => {
                    if (other.id === unit.id) return false;
                    const assigned = target.kind === 'section' ? other.sections.some(section => section.id === subject.sectionId) :
                        reviewRationales(this.plan, other, current.items).some(entry => sameRevision(entry.subject, subject));
                    const progress = item(current, reviewKey(other.id), 'review')?.payload ?? EMPTY_REVIEW;
                    return assigned && !hasReviewProof(progress, subject);
                });
                return outstanding ? [] : [update({...target, issues: activeIssues(target.issues)}, target)];
            };
            const changes = unit.sections.flatMap(section => {
                const subject = subjects.find(subject => subject.sectionId === section.id);
                if (!subject) return [];
                const target = item(current, sectionKey(section.id), 'section');
                if (!target || !sameRevision(subject, sectionRevision(section.id, target)))
                    throw new JournalV2EngineError('JOURNAL_V2_STALE_REVIEW_SUBJECT', [section.id]);
                const issues = issuesFor(section.id);
                return issues.length ? [update({...target, state: 'REPAIR_PENDING', issues: [...activeIssues(target.issues), ...issues]}, target)] :
                    clearAddressed(target, subject);
            });
            for (const {entry, subject} of rationales) {
                const previous = rationaleCheckpoint(current.items, entry.id);
                const version = rationaleVersion(entry, previous);
                if (!sameRevision(subject, version.subject))
                    throw new JournalV2EngineError('JOURNAL_V2_STALE_REVIEW_SUBJECT', [entry.id]);
                const issues = issuesFor(entry.id);
                if (!issues.length) {
                    if (previous) changes.push(...clearAddressed(previous, subject));
                    continue;
                }
                const combined = new Map([...activeIssues(previous?.issues ?? []), ...issues].map(issue => [digest(issue), issue]));
                changes.push(update({
                    ...EMPTY_ITEM, ...previous, kind: 'analysis', itemKey: entry.id, groupId: null,
                    state: 'REPAIR_PENDING', revision: subject.revision, payload: version.payload,
                    contentDigest: subject.contentDigest, issues: [...combined.values()],
                }, previous));
            }
            changes.push(update({
                ...reviewing, state: 'ACCEPTED', lastModel: out.lastModel, lastUsage: out.lastUsage,
                issues: [...reviewing.issues, ...reviewIssues],
                payload: {
                    roundsUsed: round, pending: null,
                    rounds: [...reviewing.payload.rounds, {round, covered: subjects.map(subject => ({
                        ...subject, passed: !findings.some(finding => finding.sectionId === subject.sectionId),
                    }))}],
                },
            }, reviewing));
            return {items: changes};
        });
    }
}

export async function runJournalV2(options: JournalV2Options) {
    if (options.identity.protocolVersion !== JOURNAL_V2_PROTOCOL ||
        options.identity.evidenceId !== (options.storedEvidenceId ?? options.models.evidence.id) ||
        options.identity.localDate !== options.models.evidence.target.localDate)
        throw new JournalV2EngineError('JOURNAL_V2_IDENTITY');
    const execution = new Execution(options);
    try {
        const {brief} = await execution.stage('preparation', async () => {
            const proposedDeadline = (options.claimStartedAt ?? execution.now()) + JOURNAL_V2_LIMITS.durationMs;
            execution.setDeadline(proposedDeadline);
            await execution.verifyAuthority();
            const checkpoint = await execution.through(() => options.store.open({
                identity: options.identity, proposedRunId: options.proposedRunId ?? randomUUID(), deadlineAt: new Date(proposedDeadline).toISOString(),
            }));
            if (digest(checkpoint.run.identity) !== digest(options.identity)) throw new JournalV2EngineError('JOURNAL_V2_IDENTITY');
            execution.runId = checkpoint.run.runId;
            execution.setDeadline(Date.parse(checkpoint.run.deadlineAt));
            execution.restoreCooldown(checkpoint.run.progress.retryNotBeforeAt);
            if (!['running', 'assembled'].includes(checkpoint.run.progress.status)) throw new JournalV2EngineError('JOURNAL_V2_RUN_CLOSED');
            return projectBrief(options.models, options.knowledge);
        });
        const frozen = await execution.stage('analysis', () => freezeAnalysis(execution, options, brief));
        const prefix = buildStablePrefix(brief, frozen.editorialPlan);
        if (frozen.briefDigest !== digest(brief) || frozen.stablePrefixDigest !== digestStablePrefix(prefix))
            throw new JournalV2EngineError('JOURNAL_V2_FROZEN_INPUT_CHANGED');
        const result = await new EditorialRun(execution, options, frozen, prefix).run();
        return {...result, editorialPlan: frozen.editorialPlan};
    } finally {
        execution.close();
    }
}
