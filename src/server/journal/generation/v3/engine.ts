/**
 * 文件作用：编排 V3 导演定稿、分单元写作、主编润色和版面组装，按检查点续跑并记录预算与诊断。
 *
 * 模块调用关系：
 * - 上游调用方：generation/store 经 v3/index 运行租约内的生成。
 * - 下游依赖：journal/model 调用站点模型，checkpoint 定义续跑接口，director、truth-packet、prompts、chief-editor 与 validate 执行各编辑步骤，generation/model-json 校验原始 JSON。
 */
import { observeModelStep } from '../../../operations/telemetry';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { FusionParameters } from '../../../../domain/photography/fusion';
import { callSiteModel, SiteModelError, type SiteModelExecution, type SiteModelRequest } from '../../model';
import type { SiteHttpStageParams } from '../../model/profile-settings';
import { digest, JournalStoreError } from '../../store/contracts';
import type { DiagnosticEvent } from '../../store/diagnostics';
import type { KnowledgeSelection, ModelArtifact } from '../contracts';
import { readUniqueModelJson } from '../model-json';
import { applyChiefResponse, chiefPrompt, ChiefEditorWireSchema, ChiefResponseError } from './chief-editor';
import type { V3Checkpoint, V3CheckpointStore, V3Identity, V3Unit, V3Usage } from './checkpoint';
import { DirectorDecisionWireSchema, genres, JOURNAL_V3_LIMITS as limits, JOURNAL_V3_PROTOCOL,
    JournalEditorialSchema, type EditorialPlanV3, type Genre, type JournalEditorial, type StablePrefixV3, type UnitDraft, type UnitId } from './contracts';
import { compileDirectorDecision, directorPrompt } from './director';
import { authorPrompt, responseSchema, unitSchema } from './prompts';
import { buildTruthPacket, type TruthPacket } from './truth-packet';
import { validateUnitHard } from './validate';

export type JournalV3Stage = 'director' | 'authoring' | 'chief-editor' | 'assembly';
type CallDiagnostic = Omit<Extract<DiagnosticEvent, {step: 'v3-call-failed'}>, 'step' | 'retrying'> & {attemptWillRetry: boolean};
export type JournalV3Options = {
    identity: V3Identity; models: ModelArtifact; storedEvidenceId?: string; knowledge: readonly KnowledgeSelection[]; fusionParameters?: FusionParameters;
    store: V3CheckpointStore; model: {provider: 'codex-subscription'} | {provider: 'openai-compatible'; maxInFlightPerRun?: number; stageParams?: SiteHttpStageParams; escalationModel?: string | null};
    onlyGenres?: readonly Genre[]; base?: {plan: EditorialPlanV3; editorial: JournalEditorial};
    callModel?: typeof callSiteModel; verifyAuthority?: (signal: AbortSignal) => Promise<void>; authorizeDispatch?: SiteModelRequest['authorize'];
    claimStartedAt?: number; proposedRunId?: string; signal?: AbortSignal; now?: () => number;
    onStage?: (stage: JournalV3Stage) => void;
    onCallDiagnostic?: (event: CallDiagnostic) => Promise<void> | void;
};
export type JournalV3Result = {editorial: JournalEditorial; plan: EditorialPlanV3; runId: string; usage: V3Usage; technicalRetriesUsed: number; deadlineAt: string};
type Task = {purpose: CallDiagnostic['purpose']; stage: keyof SiteHttpStageParams; prompt: StablePrefixV3; schema: Record<string, unknown>;
    keys: string[]; repair?: boolean; warm?: () => void; start?: () => void};
class Exhausted extends Error {}
function settle(usage: V3Usage, execution?: SiteModelExecution) {
    const receipt = execution?.receipt;
    if (!receipt || !execution) return;
    if (receipt.dispatchState === 'not-dispatched') { usage.calls--; usage.unknownUsageCalls--; return; }
    for (const field of ['inputTokens','cachedInputTokens','outputTokens'] as const) {
        const tokens = execution.usage[field];
        if (tokens !== null) usage[field] = (usage[field] ?? 0) + tokens;
    }
    usage.providerMs += receipt.providerDurationMs ?? 0;
    if (receipt.dispatchState === 'dispatched' && receipt.usageState === 'reported' &&
        [execution.usage.inputTokens, execution.usage.cachedInputTokens, execution.usage.outputTokens].every(n => n !== null)) usage.unknownUsageCalls--;
}

function interruptible<T>(action: Promise<T>, signal: AbortSignal) {
    signal.throwIfAborted();
    return new Promise<T>((resolve, reject) => {
        const abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, {once: true});
        action.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    });
}

class Edition {
    constructor(readonly options: JournalV3Options, readonly run: V3Checkpoint, readonly packet: TruthPacket,
        readonly signal: AbortSignal, readonly now: () => number) {}
    async change<T>(operation: (snapshot: V3Checkpoint) => T) {
        this.signal.throwIfAborted();
        if (this.now() >= Date.parse(this.run.deadlineAt)) throw Error('JOURNAL_V3_DEADLINE');
        return interruptible(this.options.store.change(this.run.runId, snapshot => {
            this.signal.throwIfAborted();
            return operation(snapshot);
        }), this.signal);
    }
    async verify() {
        this.signal.throwIfAborted();
        if (this.options.verifyAuthority) await interruptible(this.options.verifyAuthority(this.signal), this.signal);
        this.signal.throwIfAborted();
    }
    async reportFault(task: Task, fault: SiteModelError | ChiefResponseError, execution: SiteModelExecution | undefined, attemptWillRetry: boolean) {
        const state = execution?.receipt?.dispatchState;
        const stages = {analysis: 'director', editorial: 'authoring', review: 'chief-editor'} as const;
        try {
            await this.options.onCallDiagnostic?.({stage: stages[task.stage], purpose: task.purpose, code: fault.code,
                dispatchState: state === 'dispatched' || state === 'not-dispatched' ? state : 'unknown',
                retryClass: fault instanceof SiteModelError ? fault.retryClass : null, attemptWillRetry,
                durationMs: execution?.durationMs ?? null});
        } catch { /* Attempt diagnostics are best effort and never authorize another call. */ }
    }
    async call(task: Task) {
        const {options, signal} = this;
        const http = options.model.provider === 'openai-compatible' ? options.model : undefined;
        for (;;) {
            await this.verify();
            const delay = await this.change(({progress, items}) => {
                if (progress.status !== 'running') throw Error('JOURNAL_V3_RUN_CLOSED');
                const remaining = progress.retryNotBeforeAt ? Date.parse(progress.retryNotBeforeAt) - this.now() : 0;
                if (remaining > 0) return remaining;
                if (task.purpose === 'v3-chief-editor' && task.repair) {
                    const chief = items['chief-editor'];
                    if (chief?.key !== 'chief-editor' || chief.state !== 'CORRECTION' || chief.repairReserved)
                        throw new Exhausted('JOURNAL_V3_CHIEF_ENVELOPE');
                    // A takeover cannot silently repeat a repair whose dispatch is uncertain.
                    chief.repairReserved = true;
                }
                progress.usage.calls++;
                progress.usage.unknownUsageCalls++;
                return 0;
            });
            if (delay) {
                let timer: ReturnType<typeof setTimeout> | undefined;
                try { await interruptible(new Promise<void>(resolve => { timer = setTimeout(resolve, delay); }), signal); }
                finally { clearTimeout(timer); }
                continue;
            }
            const request: SiteModelRequest = {
                configVersion: options.identity.configVersion, generationRunId: this.run.runId, requestId: randomUUID(),
                purpose: task.purpose, promptVersion: JOURNAL_V3_PROTOCOL, prompt: task.prompt, responseSchema: task.schema,
                operation: task.repair ? 'repair' : 'generation', allowedWriteKeys: task.keys, signal,
                deadline: Date.parse(this.run.deadlineAt), authorize: options.authorizeDispatch,
                ...(http ? {stream: true, ...http.stageParams?.[task.stage],
                    ...(task.warm && {onHttpStreamProgress: phase => { if (phase === 'response-start') task.warm!(); }})} : {}),
            };
            let output: string | undefined;
            let execution: SiteModelExecution | undefined;
            let fault: SiteModelError | undefined;
            try {
                task.start?.();
                const result = await interruptible((options.callModel ?? callSiteModel)(request), signal);
                execution = result;
                output = result.payload;
            } catch (error) {
                if (!(error instanceof SiteModelError)) throw error;
                fault = error;
                execution = error.execution;
            } finally {
                observeModelStep(options.identity.placeId, options.identity.jobId, task.purpose,
                    output !== undefined, execution?.durationMs ?? null);
            }
            let retry = false;
            try {
                await this.verify();
                retry = await this.change(({progress, items}) => {
                    settle(progress.usage, execution);
                    if (fault?.retryClass !== 'transport' || progress.technicalRetriesUsed >= limits.technicalRetries) return false;
                    const backoff = [10_000, 30_000, 60_000][progress.technicalRetriesUsed++];
                    const chief = items['chief-editor'];
                    if (task.purpose === 'v3-chief-editor' && task.repair && chief?.key === 'chief-editor')
                        delete chief.repairReserved;
                    const retryAt = Date.parse(execution?.receipt?.retryAfterAt ?? '') || 0;
                    progress.retryNotBeforeAt = new Date(Math.max(Date.parse(progress.retryNotBeforeAt ?? '') || 0, this.now() + backoff, retryAt)).toISOString();
                    return true;
                });
            } catch (error) {
                // Retired attempts can still record the provider's cancellation in their audit.
                if (fault?.code === 'SITE_MODEL_CANCELLED' && error instanceof JournalStoreError && error.code === 'LEASE_LOST') throw fault;
                throw error;
            } finally {
                if (fault) await this.reportFault(task, fault, execution, retry);
            }
            if (retry) continue;
            if (fault?.retryClass === 'transport') throw new Exhausted('JOURNAL_V3_TECHNICAL_RETRIES_EXHAUSTED', {cause: fault});
            if (fault && fault.retryClass !== 'format') throw fault;
            let raw: unknown = null;
            if (output) {
                try { raw = readUniqueModelJson(output); } catch { /* The stage handles an invalid response. */ }
            }
            return {raw, execution};
        }
    }
}

async function direct(edition: Edition, scopeDigest: string) {
    const {options, packet} = edition;
    const binding = {configVersion: options.identity.configVersion, evidenceId: options.identity.evidenceId, knowledgeDigest: options.identity.knowledgeDigest};
    const compile = (raw: unknown) => compileDirectorDecision(raw, packet, options.models, binding, options.fusionParameters);
    for (;;) {
        const row = await edition.change(s => {
            const r = s.items.director ??= {key: 'director', attempts: 0, issues: [], plan: null, scopeDigest};
            if (r.key !== 'director' || r.scopeDigest !== scopeDigest) throw Error('JOURNAL_V3_FROZEN_SCOPE');
            return r;
        });
        const frozen = row.plan ?? options.base?.plan;
        if (frozen) {
            const result = compile(frozen.decision);
            const legacy = frozen.briefVersion === undefined;
            const verified = frozen.briefVersion === result.plan.briefVersion ? result.plan : compileDirectorDecision(frozen.decision,
                legacy ? buildTruthPacket(options.models, options.knowledge, true) : packet,
                options.models, {...binding, briefVersion: frozen.briefVersion}, options.fusionParameters, legacy).plan;
            if (digest(verified) !== digest(frozen)) throw Error('JOURNAL_V3_FROZEN_PLAN_CHANGED');
            if (!row.plan || frozen.briefVersion !== result.plan.briefVersion) await edition.change(s => { s.items.director = {...row, plan: result.plan}; });
            return result;
        }
        if (row.attempts > limits.directorRepairs) throw new Exhausted('JOURNAL_V3_DIRECTOR_EXHAUSTED');
        const {raw} = await edition.call({stage: 'analysis', purpose: 'v3-director', keys: ['director'], prompt: directorPrompt(packet, row.issues),
            repair: row.attempts > 0, schema: responseSchema(DirectorDecisionWireSchema)});
        let result: ReturnType<typeof compile>;
        try { result = compile(raw); }
        catch (error) {
            const issues = error instanceof z.ZodError ? error.issues.slice(0, 8).map(i => `${i.path.join('.')}: ${i.code}`)
                : [error instanceof Error ? error.message : 'DIRECTOR_FORMAT'];
            await edition.change(s => { s.items.director = {...row, attempts: row.attempts + 1, issues}; });
            continue;
        }
        await edition.change(s => { s.items.director = {...row, attempts: row.attempts + 1, issues: [], plan: result.plan}; });
        return result;
    }
}
function keyFor(id: UnitId): V3Unit['key'] { return id === 'front-page' ? 'unit:front-page' : `unit:${id.slice(8) as Genre}`; }
function unitRow(s: V3Checkpoint, id: UnitId): V3Unit {
    const key = keyFor(id);
    const item = s.items[key];
    if (item && 'draft' in item) return item;
    return {key, state: 'PENDING', issues: [], draft: null, attempts: 0, revision: null};
}

async function writeUnit(edition: Edition, prefix: StablePrefixV3, id: UnitId, warmup?: {start: () => void; warm: () => void}) {
    for (;;) {
        const row = await edition.change(s => unitRow(s, id));
        const polish = row.state === 'CORRECTION';
        if (!polish && row.state !== 'PENDING') return;
        const keys = edition.packet.unitKeys[id];
        let next: V3Unit;
        let terminalFault: Exhausted | undefined;
        try {
            const {raw} = await edition.call({purpose: polish ? 'v3-polish-repair' : 'v3-author', keys: [id], stage: 'editorial',
                prompt: authorPrompt(prefix, id, keys, row.issues, row.revision), schema: unitSchema(id),
                repair: row.attempts > 0 || polish, ...warmup});
            const parsed = validateUnitHard(id, raw, keys);
            const attempts = polish ? row.attempts : row.attempts + 1;
            next = parsed.ok ? {...row, attempts, state: polish ? 'VERIFIED' : 'DRAFT', draft: parsed.draft, issues: [], revision: null}
                : {...row, attempts, state: polish || attempts > limits.unitRepairs ? 'FAILED' : 'PENDING', draft: null, revision: null, issues: parsed.issues};
        } catch (error) {
            if (!(error instanceof Exhausted)) throw error;
            if (id === 'front-page' || edition.options.onlyGenres?.length === 1) terminalFault = error;
            next = {...row, state: 'FAILED', draft: null, revision: null, issues: [error.message]};
        }
        await edition.change(s => { s.items[row.key] = next; });
        if (terminalFault) throw terminalFault;
    }
}

async function writeUnits(edition: Edition, prefix: StablePrefixV3, units: UnitId[]) {
    const model = edition.options.model;
    const limit = model.provider === 'codex-subscription' ? 1 : model.maxInFlightPerRun ?? 4;
    if (!Number.isInteger(limit) || limit < 1 || limit > 8) throw Error('JOURNAL_V3_CONCURRENCY');
    const queue = [...units];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let release!: () => void;
    const ready = new Promise<void>(resolve => { release = resolve; });
    const warmup = {warm: release, start: () => { timer ??= setTimeout(release, limits.warmupMs); }};
    async function worker(first = false) {
        if (!first && units[0] === 'front-page') await ready;
        for (;;) {
            const unit = queue.shift();
            if (!unit) return;
            try { await writeUnit(edition, prefix, unit, unit === 'front-page' ? warmup : undefined); }
            finally { if (unit === 'front-page') release(); }
        }
    }
    try { await Promise.all(Array.from({length: Math.min(limit, units.length)}, (_, i) => worker(i === 0))); }
    finally { clearTimeout(timer); release(); }
}

async function polish(edition: Edition, prefix: StablePrefixV3, units: UnitId[]) {
    const snapshot = await edition.change(s => s);
    const previous = snapshot.items['chief-editor'];
    if (previous?.key === 'chief-editor' && previous.state === 'VERIFIED') return;
    if (previous?.key === 'chief-editor' && previous.state === 'FAILED') throw new Exhausted('JOURNAL_V3_CHIEF_INVALID');
    const drafts: Partial<Record<UnitId, UnitDraft>> = {};
    for (const id of units) {
        const {state, draft} = unitRow(snapshot, id);
        if (state === 'DRAFT' && draft) drafts[id] = draft;
    }
    if (!edition.options.base && !drafts['front-page']) throw new Exhausted('JOURNAL_V3_HEADLINE_EXHAUSTED');
    if (Object.keys(drafts).length === 0) return;
    let envelopeIssues = previous?.key === 'chief-editor' ? previous.envelopeIssues : undefined;
    for (let attempt = previous ? 1 : 0; ; attempt++) {
        const task: Task = {purpose: 'v3-chief-editor', stage: 'review', keys: Object.keys(drafts), repair: attempt > 0,
            prompt: chiefPrompt(prefix, drafts, edition.options.base?.editorial, envelopeIssues), schema: responseSchema(ChiefEditorWireSchema)};
        const {raw, execution} = await edition.call(task);
        let outcomes: ReturnType<typeof applyChiefResponse>;
        try { outcomes = applyChiefResponse(raw, drafts, edition.packet.unitKeys); }
        catch (error) {
            if (!(error instanceof ChiefResponseError)) throw error;
            const retry = error.code === 'JOURNAL_V3_CHIEF_ENVELOPE' && attempt < limits.polishRepairs;
            await edition.reportFault(task, error, execution, retry);
            if (!retry) throw new Exhausted(error.code);
            envelopeIssues = error.issues;
            await edition.change(s => { s.items['chief-editor'] = {key: 'chief-editor', state: 'CORRECTION', envelopeIssues: error.issues}; });
            continue;
        }
        await edition.change(s => {
            for (const [id, outcome] of outcomes) {
                const row = unitRow(s,id);
                s.items[row.key] = {...row, ...outcome};
            }
            s.items['chief-editor'] = {key: 'chief-editor', state: 'VERIFIED'};
        });
        return;
    }
}
function assemble(edition: Edition, s: V3Checkpoint, units: UnitId[]) {
    const base = edition.options.base?.editorial;
    const chapters = base ? {...base.chapters} : {landscape: null, portrait: null, street: null};
    let frontPage = base?.frontPage;
    for (const unit of units) {
        const {state, draft} = unitRow(s,unit);
        if (state !== 'VERIFIED' || !draft) continue;
        const keys = [...new Set(draft.knowledgeKeys.map(alias => edition.packet.sources.find(k => k.alias === alias)!.key))];
        if ('headline' in draft && unit === 'front-page') frontPage = {...draft, knowledgeKeys: keys};
        else if ('sections' in draft && unit !== 'front-page') chapters[unit.slice(8) as Genre] = {...draft, knowledgeKeys: keys};
    }
    if (!frontPage) throw new Exhausted('JOURNAL_V3_HEADLINE_EXHAUSTED');
    if (edition.options.onlyGenres && !edition.options.onlyGenres.some(g => chapters[g])) throw new Exhausted('JOURNAL_V3_REPRINT_EXHAUSTED');
    return JournalEditorialSchema.parse({frontPage, chapters, pendingGenres: genres.filter(g => !chapters[g])});
}

export async function runJournalV3(options: JournalV3Options): Promise<JournalV3Result> {
    const now = options.now ?? Date.now;
    const {identity, onlyGenres, base} = options;
    if (identity.protocolVersion !== JOURNAL_V3_PROTOCOL || identity.knowledgeDigest !== digest(options.knowledge) ||
        identity.placeId !== options.models.evidence.target.locationId || identity.localDate !== options.models.evidence.target.localDate || identity.evidenceId !== (options.storedEvidenceId ?? options.models.evidence.id))
        throw Error('JOURNAL_V3_INPUT_IDENTITY');
    if (!!onlyGenres !== !!base || onlyGenres && (!onlyGenres.length || new Set(onlyGenres).size !== onlyGenres.length ||
        !onlyGenres.every(g => base!.editorial.pendingGenres.includes(g)))) throw Error('JOURNAL_V3_REPRINT_SCOPE');
    if (base) JournalEditorialSchema.parse(base.editorial);
    const packet = buildTruthPacket(options.models, options.knowledge);
    options.signal?.throwIfAborted();
    const run = await options.store.open(identity, options.proposedRunId ?? randomUUID(), new Date((options.claimStartedAt ?? now()) + limits.deadlineMs).toISOString());
    if (run.progress.status === 'failed') throw new Exhausted('JOURNAL_V3_RUN_FAILED');
    const controller = new AbortController();
    const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
    const timer = setTimeout(() => controller.abort(Error('JOURNAL_V3_DEADLINE')), Math.max(0, Date.parse(run.deadlineAt) - now()));
    const edition = new Edition(options,run,packet,signal,now);
    const units: UnitId[] = onlyGenres ? onlyGenres.map(g => `chapter:${g}` as const) : ['front-page', ...genres.map(g => `chapter:${g}` as const)];
    try {
        await edition.verify();
        const {plan,prefix} = await direct(edition,digest({base: base ? {plan: base.plan, editorial: base.editorial} : null, units}));
        options.onStage?.('director');
        await writeUnits(edition,prefix,units);
        options.onStage?.('authoring');
        await polish(edition,prefix,units);
        options.onStage?.('chief-editor');
        for (const unit of units) {
            if (await edition.change(s => unitRow(s,unit).state === 'CORRECTION')) await writeUnit(edition,prefix,unit);
        }
        await edition.verify();
        const result = await edition.change(s => {
            const editorial = assemble(edition,s,units);
            s.progress.status = 'assembled';
            return {runId: run.runId, deadlineAt: run.deadlineAt, editorial, plan, usage: s.progress.usage, technicalRetriesUsed: s.progress.technicalRetriesUsed};
        });
        options.onStage?.('assembly');
        return result;
    } catch (error) {
        if (error instanceof Exhausted || (error instanceof Error && error.message === 'JOURNAL_V3_DEADLINE'))
            await options.store.close(run.runId, 'failed').catch(() => {});
        throw error;
    } finally { clearTimeout(timer); controller.abort(); }
}
