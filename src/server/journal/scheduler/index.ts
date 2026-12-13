/**
 * 文件作用：编排日刊后台调度循环，执行证据检查、分析复用、排队、生成与发布，并处理恢复和重试。
 *
 * 模块调用关系：
 * - 上游调用方：scripts/journal-worker.ts 创建调度器。
 * - 下游依赖：source-loader/place-evidence 加载天气，journal/places 管理地点，runtime/preparation 计算纯数据版，generation/store 执行生成，reader/applicability 和 generation/persistence 检查复用，queue 管理执行顺序。
 */
import 'server-only';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { seriesExpired } from '../../../domain/normalization/evidence';
import { calculateSolarEvents } from '../../../domain/solar';
import { fuseJournalAnalysis } from '../../../domain/photography/fusion';
import { loadPlaceWeatherEvidence } from '../../source-loader/place-evidence';
import {
    editionSlotFromInstant,
    JOURNAL_WEATHER_MAX_AGE_MS,
    PRE_MORNING_CHECK_HOUR,
    scheduledEditionSlot,
    slotStartMs,
} from '../../../shared/journal-schedule';
import { weatherEvidenceId } from '../../cache/evidence-key';
import {
    createGenerationStore,
    checkSavedJournalCandidate,
    executeLeasedJournalGeneration,
    GENERATION_LEASE_MS,
    maintainGenerationLease,
    prepareJournalCheck,
    type GenerationStore,
} from '../generation/store';
import {
    diagnoseJournalIssues,
    generationVersions,
    projectJournalModels,
    type GenerationDependencies,
    type JournalGenerationInput,
} from '../generation/service';
import {
    type GenerationFailure,
    type JournalAnalysis,
    type JournalContent,
} from '../generation/contracts';
import { journalComputationInputs, readPublishedOriginal } from '../generation/persistence';

import { canReuseKnowledge, createJournalKnowledge, readPreparedKnowledge } from '../generation/knowledge';
import {
    digest,
    JournalStoreError,
    shanghaiDay,
    type DayKey,
    type Failure,
    type Lease,
    type CandidateRecovery,
    type CandidateHandoff,
    type RetainGeneration,
} from '../store/contracts';
import {
    computationInputs,
    expireInactiveJobs,
    requestRefresh,
    assertCurrentTarget,
} from '../store/runtime';
import {
    diagnosticCode, JournalTargetChangedError, type DiagnosticEvent, type RecoveryRejection, type TargetDimension,
} from '../store/diagnostics';
import { SiteModelError } from '../model/errors';
import { MAX_ATTEMPTS } from '../jobs/policy';
import type { ComputationInputs } from '../store/reuse';
import { createJournalReader, targetSnapshot } from '../reader';
import { assessPublishedContent, projectModelsAt, projectionEvent } from '../reader/applicability';
import { prepareDataOnlyCheck } from '../runtime/preparation';
import { requestUnavailableWeatherRecovery, unavailableWeatherRecovery } from '../runtime/weather-recovery';
import { synchronizePinnedPlaces } from '../places';
import { isWeatherOnlyPlace, publicDemoEnabled } from '../../public-demo';
import {
    assertActivePublication,
    nextQueuedPlace,
    recordAttempt,
    recordPublication,
    withGenerationSlot,
} from './queue';
const dayKey = ({ placeId, localDate }: DayKey): DayKey => ({ placeId, localDate });
const attemptFailures: Partial<Record<GenerationFailure, Failure['code']>> = {
    'knowledge-unavailable': 'upstream-unavailable',
    'external-injection': 'validation-failed',
    ABORTED: 'cancelled',
    SITE_MODEL_CANCELLED: 'cancelled',
    SITE_MODEL_RATE_LIMITED: 'rate-limited',
    SITE_MODEL_TIMEOUT: 'timeout',
    JOURNAL_V3_DEADLINE: 'timeout',
    JOURNAL_V3_REPRINT_EXHAUSTED: 'validation-failed',
    JOURNAL_V3_HEADLINE_EXHAUSTED: 'validation-failed',
    TARGET_CHANGED: 'validation-failed',
    INVALID_PUBLIC_PAYLOAD: 'validation-failed',
};
const terminalGenerationFailures: ReadonlySet<string> = new Set([
    'JOURNAL_V3_DEADLINE', 'JOURNAL_V3_RUN_CLOSED', 'JOURNAL_V3_RUN_FAILED', 'JOURNAL_V3_HEADLINE_EXHAUSTED',
    'JOURNAL_V3_TECHNICAL_RETRIES_EXHAUSTED', 'JOURNAL_V3_DIRECTOR_EXHAUSTED', 'JOURNAL_V3_REPRINT_EXHAUSTED',
    'JOURNAL_V3_CHIEF_INVALID', 'JOURNAL_V3_CHIEF_ENVELOPE', 'JOURNAL_V3_CHIEF_WRITE_SCOPE', 'JOURNAL_V3_FROZEN_PLAN_CHANGED',
]);
export type SchedulerDependencies = GenerationDependencies & {
    parameters?: Pick<
        JournalGenerationInput,
        'photographyParameters' | 'sunsetParameters' | 'fusionParameters'
    >;
    store?: GenerationStore;
    load?: typeof loadPlaceWeatherEvidence;
    now?: () => Date;
    /** Trusted test/operator injection, never HTTP input. */
    onError?: (error: unknown, lease?: Lease) => void;
    prepare?: typeof prepareJournalCheck;
    execute?: typeof executeLeasedJournalGeneration;
    synchronizePins?: boolean;
    paceWeatherChecks?: boolean;
    visitedSince?: Date;
    pinSynchronizer?: typeof synchronizePinnedPlaces;
};
export function createJournalScheduler(dependencies: SchedulerDependencies = {}) {
    const store =
        dependencies.store ??
        // The small demo host also runs Next and PostgreSQL. Keep the active
        // and previous evidence for the serial worker, not all past editions.
        createGenerationStore({ now: dependencies.now ?? (() => new Date()), cacheEntries: publicDemoEnabled() ? 2 : undefined });
    const knowledge = dependencies.knowledge ?? createJournalKnowledge(() => store.pool(), work => store.transaction(work));
    const load = dependencies.load ?? loadPlaceWeatherEvidence;
    const prepare = dependencies.prepare ?? prepareJournalCheck;
    const execute = dependencies.execute ?? executeLeasedJournalGeneration;
    const deadlineNow = () => dependencies.clock?.() ?? Date.now();
    const isDeadlineExpired = (deadlineAt: string, atMs = deadlineNow()) => {
        const ms = Date.parse(deadlineAt);
        return !Number.isFinite(ms) || atMs >= ms;
    };
    const reader = createJournalReader(store, { knowledgeAuthority: knowledge.authority, parameters: dependencies.parameters });
    let pinsSynchronized = false;
    const controllers = new Map<string, {controller:AbortController;lease:Lease}>();
    const config = async () => {
        const row = (
            await store
                .pool()
                .query("SELECT version,enabled FROM site_inference_configs WHERE id='site'")
        ).rows[0];
        return { version: Math.max(1, Number(row?.version ?? 1)), enabled: !!row?.enabled };
    };
    async function tick() {
        if (!pinsSynchronized && dependencies.synchronizePins !== false) {
            try {
                await (dependencies.pinSynchronizer ?? synchronizePinnedPlaces)(store);
                pinsSynchronized = true;
            } catch (error) {
                dependencies.onError?.(error);
            }
        }
        await expireInactiveJobs(store);
        const active = await store.listActivePlaces(dependencies.visitedSince);
        const activeIds = new Set(active.map(place => place.placeId));
        const today = shanghaiDay(store.instant());
        for (const {controller,lease} of controllers.values())
            if (lease.localDate !== today || !activeIds.has(lease.placeId)) controller.abort();
        const checks = [];
        for (const place of active) checks.push(await store.enqueueScheduledCheck(place.placeId));
        return {
            activePlaces: active.length,
            checksCreated: checks.filter((c) => c.created).length,
        };
    }
    async function inputFor(
        evidence: JournalGenerationInput['evidence'],
        pointId = 'observer',
    ): Promise<JournalGenerationInput> {
        return {
            ...dependencies.parameters,
            evidence,
            solar: calculateSolarEvents(evidence.target.localDate, evidence.target),
            now: store.instant().toISOString(),
            pointId,
            configVersion: (await config()).version,
            requestId: randomUUID(),
        };
    }
    async function checkOne(signal?: AbortSignal) {
        const lease = await store.claim({
            kind: 'check',
            leaseMs: 60000,
            currentActiveOnly: true,
            visitedSince: dependencies.visitedSince,
            paceWeatherChecks: dependencies.paceWeatherChecks,
        });
        if (!lease) return false;
        const controller = new AbortController();
        const abort = () => controller.abort();
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) abort();
        let heartbeatError: unknown = null;
        let heartbeat = Promise.resolve();
        const timer = setInterval(() => {
            heartbeat = heartbeat.then(async () => {
                try {
                    await store.heartbeat(lease, 60000);
                } catch (error) {
                    heartbeatError = error;
                    controller.abort();
                }
            });
        }, 15000);
        try {
            const place = (
                await store
                    .pool()
                    .query(`SELECT p.target,c.check_hour,c.check_revision,c.sequence FROM journal_places p
                        JOIN journal_checks c ON c.place_id=p.id
                        JOIN journal_jobs j ON j.check_id=c.id
                        WHERE p.id=$1 AND j.id=$2`, [lease.placeId, lease.jobId])
            ).rows[0];
            const location = { ...place.target, localDate: lease.localDate };
            const from = Date.parse(`${lease.localDate}T00:00:00+08:00`);
            const loaded = await load({
                location,
                range: {
                    start: new Date(from).toISOString(),
                    end: new Date(from + 86400000).toISOString(),
                },
                signal: controller.signal,
                deadline: Date.now() + 180000,
            });
            const prior = await store.read(dayKey(lease));
            if (prior.status !== 'available') throw new JournalStoreError('STORAGE_UNAVAILABLE');
            const latest = prior.latest ? await store.getEvidence(prior.latest.evidenceId) : null;
            const oldInputs = prior.latest
                ? await computationInputs(store, prior.latest.evidenceId)
                : null;
            const input = await inputFor(
                loaded.evidence,
                latest?.analysis.models.sunset.input.pointId ?? 'observer',
            );
            input.signal = controller.signal;
            const { enabled } = await config();
            const slot = scheduledEditionSlot(input.now);
            const recoverIfUnavailable = async ({evidenceId}: {evidenceId: string}) => {
                if (place.check_revision !== 0) return;
                const now = store.instant().getTime();
                const recovery = unavailableWeatherRecovery(loaded.evidence, input.pointId ?? 'observer', now, loaded.validation);
                if (recovery.recoverable) await requestUnavailableWeatherRecovery(store, dayKey(lease),
                    {evidenceId, checkSequence: Number(place.sequence)}, now, recovery.retryAfterMs);
            };
            if (!enabled || isWeatherOnlyPlace(lease.placeId) || slot === null || place.check_hour === PRE_MORNING_CHECK_HOUR) {
                const completed = await store.completeCheck(lease, {...prepareDataOnlyCheck(input), verification: loaded.validation});
                await recoverIfUnavailable(completed);
                if (!enabled) controllers.get(lease.placeId)?.controller.abort();
                return true;
            }
            const priorEditionSlot = prior.edition ? editionSlotFromInstant(prior.edition.payload.body.asOf) : null;
            const priorTarget = prior.generation.evidenceId
                ? await store.getEvidence(prior.generation.evidenceId)
                : null;
            const priorGenerationSlot = priorTarget
                ? editionSlotFromInstant(priorTarget.analysis.models.photography.assessedAt)
                : null;
            const sameSlot = (!prior.edition || priorEditionSlot === slot) &&
                (!prior.generation.evidenceId || priorGenerationSlot === slot);
            let reusable: {
                projection: typeof latest extends null
                    ? never
                    : NonNullable<typeof latest>['projection'];
                inputs: NonNullable<typeof oldInputs>;
            } | null = null;
            if (
                sameSlot &&
                latest &&
                oldInputs &&
                scheduledEditionSlot(latest.analysis.models.photography.assessedAt) === slot &&
                weatherEvidenceId(latest.weather) === weatherEvidenceId(loaded.evidence)
            ) {
                const projected = projectModelsAt(
                    { ...latest.analysis.models, evidence: loaded.evidence },
                    input.now,
                    oldInputs,
                );
                const inputs = journalComputationInputs(input, latest.analysis.knowledge);
                if (digest(inputs) === digest(oldInputs) && await canReuseKnowledge(projected, knowledge, latest.analysis))
                    reusable = {
                        projection: projectJournalModels(
                            projected,
                            fuseJournalAnalysis(
                                projected.photography,
                                projected.sunset,
                                null,
                                inputs.parameters.fusion,
                            ),
                        ),
                        inputs,
                    };
            }
            let retained: RetainGeneration | undefined;
            if (
                reusable &&
                prior.generation.identity &&
                prior.generation.evidenceId &&
                prior.generation.versions
            ) {
                const targetInputs = await computationInputs(store, prior.generation.evidenceId);
                if (targetInputs && digest(targetInputs) === digest(reusable.inputs)) {
                    retained = {
                        generationVersion: prior.generation.version,
                        targetIdentity: prior.generation.identity,
                        evidenceId: prior.generation.evidenceId,
                        versions: prior.generation.versions,
                    };
                }
            }
            if (reusable && latest && prior.latest) {
                const completed = await store.completeReusedCheck(lease, {
                    expectedLatest: {
                        evidenceId: prior.latest.evidenceId,
                        checkSequence: prior.latest.checkSequence,
                    },
                    evidenceId: prior.latest.evidenceId,
                    weather: loaded.evidence,
                    projection: reusable.projection,
                    computationInputs: reusable.inputs,
                    verification: loaded.validation,
                    ...(retained ? { retainGeneration: retained } : {}),
                });
                await recoverIfUnavailable(completed);
            } else {
                const checked = await prepare(input, { ...dependencies, knowledge }, latest?.analysis);
                const inputs = journalComputationInputs(input, checked.analysis.knowledge);
                let applicable = false;
                if (prior.edition && priorEditionSlot === slot) {
                    const original = await readPublishedOriginal(store,prior.edition);
                    if (original)
                        applicable = assessPublishedContent(
                            original,
                            checked.analysis.models,
                            inputs,
                            checked.analysis.knowledge,
                        ).applicable;
                }
                const completed = await store.completeCheck(lease, {
                    ...checked,
                    generation: applicable ? null : checked.generation,
                    reuseContext: { computationInputs: inputs, verification: loaded.validation },
                    ...(!applicable && sameSlot ? {retainInFlight:true} : {}),
                });
                await recoverIfUnavailable(completed);
                const running = controllers.get(lease.placeId);
                // The store distinguishes ordinary updates from revoked work authority.
                if (running)
                    await store.heartbeat(running.lease,GENERATION_LEASE_MS).catch(() => running.controller.abort());
            }
            await heartbeat;
            if (heartbeatError) throw heartbeatError;
            // Only a later edition boundary can restart an exhausted cycle.
            if (retained) {
                const row = (
                    await store
                        .pool()
                        .query(
                            "SELECT id,updated_at,failure FROM journal_jobs WHERE place_id=$1 AND local_date=$2 AND generation_version=$3 AND kind='generate' AND status='failed'",
                            [lease.placeId, lease.localDate, retained.generationVersion],
                        )
                ).rows[0];
                const blocked = (
                    await store
                        .pool()
                        .query(
                            'SELECT blocked_config_version FROM journal_runtime_queue WHERE place_id=$1',
                            [lease.placeId],
                        )
                ).rows[0]?.blocked_config_version;
                const boundaryStart = slotStartMs(store.instant());
                if (
                    row &&
                    new Date(row.updated_at).getTime() < boundaryStart &&
                    blocked !== input.configVersion
                ) {
                    const current = await store.read(dayKey(lease));
                    if (current.status === 'available' && current.latest)
                        await requestRefresh(
                            store,
                            dayKey(lease),
                            targetSnapshot(current)!,
                            retained.targetIdentity,
                            digest({ failure: row.id, checkSequence: current.latest.checkSequence }),
                            'time',
                        );
                }
            }
            const view = await reader.read(dayKey(lease));
            const after = await store.read(dayKey(lease));
            if (
                after.status === 'available' &&
                after.latest &&
                !after.generation.identity &&
                !view.edition &&
                !view.refreshEventId &&
                !view.weatherRefresh
            ) {
                // First issue after recovery or a check with no retained target.
                const evidence = await store.getEvidence(after.latest.evidenceId);
                const inputs = await computationInputs(store, after.latest.evidenceId);
                if (evidence && inputs)
                    await store.requireGeneration(dayKey(lease), {
                        evidenceId: after.latest.evidenceId,
                        versions: generationVersions(evidence.analysis.models, inputs.siteConfigVersion, evidence.analysis.knowledge, inputs.parameters.fusion),
                    });
            }
            return true;
        } catch (error) {
            dependencies.onError?.(error, lease);
            await fail(lease, error).catch(() => {});
            return true;
        } finally {
            clearInterval(timer);
            await heartbeat;
            signal?.removeEventListener('abort', abort);
        }
    }
    async function refreshBeforeClaim(placeId: string, signal?: AbortSignal) {
        const now = store.instant();
        if (scheduledEditionSlot(now) === null) return;
        const key = { placeId, localDate: shanghaiDay(now) };
        const state = await store.read(key);
        if (state.status !== 'available' || !state.latest) return;
        let expected = targetSnapshot(state)!;
        const request = (
            await store
                .pool()
                .query(
                    `SELECT * FROM journal_refresh_requests WHERE place_id=$1 AND local_date=$2 AND consumed_at IS NULL AND latest_evidence_id=$3 AND check_sequence=$4 AND generation_version=$5 AND generation_identity IS NOT DISTINCT FROM $6 ORDER BY requested_at LIMIT 1`,
                    [
                        placeId,
                        key.localDate,
                        expected.evidenceId,
                        expected.checkSequence,
                        expected.generationVersion,
                        expected.identity,
                    ],
                )
        ).rows[0];
        if (!request) return;
        const completed = await store.getCompletedCheck(key, expected.checkSequence);
        if (!completed || Date.parse(completed.weatherCheckedAt) < slotStartMs(now)) return;
        const old = await store.getEvidence(expected.generationEvidenceId ?? expected.evidenceId);
        if (!old) return;
        const input = await inputFor(completed.weather, old.analysis.models.sunset.input.pointId);
        input.signal = signal;
        // Re-evaluate NOW, after fair queue wait and before acquiring a model lease.
        const checked = await prepare(input, { ...dependencies, knowledge }, old.analysis);
        const inputs = journalComputationInputs(input, checked.analysis.knowledge);
        let eventId = request.event_id;
        if (request.reason === 'time') {
            const previous = await computationInputs(store, old.evidenceId);
            if (previous && digest(previous) !== digest(inputs)) {
                eventId = await requestRefresh(store, key, expected, request.original_identity, request.event_key, 'authority');
                expected = {...expected, identity: null, generationEvidenceId: null};
            }
        }
        await store.refreshTimeTarget(key, {
            eventId,
            expected,
            weather: checked.weather,
            analysis: checked.analysis,
            projection: checked.projection,
            versions: checked.generation,
            computationInputs: inputs,
        });
    }
    async function generateOne(signal?: AbortSignal) {
        if (scheduledEditionSlot(store.instant()) === null) return { acquired: false } as const;
        return withGenerationSlot(store, async (slotSignal) => {
            const placeId = await nextQueuedPlace(store, dependencies.visitedSince);
            if (!placeId) return false;
            try {
                await refreshBeforeClaim(placeId, signal ? AbortSignal.any([signal, slotSignal]) : slotSignal);
            } catch (error) {
                if (
                    (
                        error as {
                            code?: string;
                        }
                    ).code === 'TARGET_CHANGED'
                )
                    return true;
                throw error;
            }
            const started = Date.now();
            const claimStartedAt = deadlineNow();
            const lease = await store.claim({
                kind: 'generate',
                placeId,
                leaseMs: GENERATION_LEASE_MS,
                currentActiveOnly: true,
                visitedSince: dependencies.visitedSince,
            });
            if (!lease) return false;
            const controller = new AbortController();
            const abort = () => controller.abort();
            signal?.addEventListener('abort', abort, { once: true });
            slotSignal.addEventListener('abort', abort, { once: true });
            if (signal?.aborted || slotSignal.aborted) abort();
            controllers.set(placeId, {controller,lease});
            const watch = maintainGenerationLease(store, lease, { ...dependencies, knowledge }, controller.signal);
            let publication: 'pending' | 'committed' | null = null;
            let publicationIssues: ReturnType<typeof diagnoseJournalIssues> = [];
            let transferring = false;
            const report = async (event: DiagnosticEvent) => {
                try { await store.recordDiagnostic(lease, event); }
                catch (error) { dependencies.onError?.(error, lease); }
            };
            try {
                await recordAttempt(store, lease);
                const sources = await store.findRecoverySources(lease);
                const reject = async (sourceFence: number | null, reason: RecoveryRejection, issues: typeof publicationIssues = []) =>
                    report({step:'candidate-recovery-rejected',sourceFence,reason,issues});
                const assertRunning = () => {
                    if (watch.error) throw watch.error;
                    if (watch.signal.aborted)
                        throw Object.assign(new Error('Generation cancelled'), {code:'ABORTED'});
                };
                const target = await store.getEvidence(lease.evidenceId!);
                const inputs = await computationInputs(store, lease.evidenceId!);
                if (!target || !inputs) {
                    for (const fence of sources) await reject(fence, !target ? 'source-evidence' : 'computation-inputs');
                    throw new JournalTargetChangedError(['missing-evidence']);
                }
                const targetSlot = scheduledEditionSlot(target.analysis.models.photography.assessedAt);
                if (targetSlot === null || scheduledEditionSlot(store.instant()) !== targetSlot)
                    throw new JournalTargetChangedError(['time-projection']);
                const latestCheck = async () => {
                    const state = await store.read(dayKey(lease));
                    if (state.status !== 'available' || !state.latest)
                        throw new JournalTargetChangedError(['missing-check']);
                    const completed = await store.getCompletedCheck(dayKey(lease),state.latest.checkSequence);
                    if (!completed || completed.evidenceId !== state.latest.evidenceId)
                        throw new JournalTargetChangedError(['missing-check']);
                    return {completed,expected:targetSnapshot(state)!};
                };
                const weatherExpired = (weather: JournalGenerationInput['evidence']) => {
                    const now = store.instant().getTime();
                    return weather.series.some(s => seriesExpired(s,now,JOURNAL_WEATHER_MAX_AGE_MS));
                };
                const initial = await latestCheck();
                if (weatherExpired(initial.completed.weather)) {
                    for (const fence of sources) await reject(fence, 'weather-expired');
                    await store.failAttempt(lease, {code:'upstream-unavailable'}, {step:'generation-failed',reason:'upstream-unavailable'});
                    return true;
                }

                const publicationReview = async (
                    original: {body: JournalContent; analysis: JournalAnalysis; inputs: ComputationInputs},
                    {completed,expected}: Awaited<ReturnType<typeof latestCheck>>,
                ) => {
                    const sameTargetWeather = weatherEvidenceId(target.weather) === weatherEvidenceId(completed.weather);
                    const basis = sameTargetWeather ? target : await store.getEvidence(completed.evidenceId);
                    const basisInputs = sameTargetWeather ? inputs : await computationInputs(store,completed.evidenceId);
                    if (!basis || !basisInputs) throw new JournalTargetChangedError(['missing-evidence']);
                    const assessedAt = store.instant().toISOString();
                    const editionSlot = editionSlotFromInstant(original.body.asOf);
                    if (scheduledEditionSlot(assessedAt) !== editionSlot)
                        throw new JournalTargetChangedError(['time-projection']);
                    const models = projectModelsAt({...basis.analysis.models,evidence:completed.weather},assessedAt,basisInputs);
                    const selected = await readPreparedKnowledge(models,basis.analysis,knowledge.authority,basisInputs);
                    const currentConfig = await config();
                    if (!currentConfig.enabled || currentConfig.version !== lease.versions!.siteConfig)
                        throw new JournalTargetChangedError(['site-config']);
                    await knowledge.authority.assert(lease.versions!.knowledgeReferences);
                    assertRunning();
                    const latestInputs = journalComputationInputs({
                        ...dependencies.parameters,evidence:completed.weather,solar:models.solar,
                        pointId:basisInputs.observerPointId,configVersion:currentConfig.version,
                    },selected);
                    const applicable = assessPublishedContent(original,models,latestInputs,selected);
                    const issues = diagnoseJournalIssues(applicable.reasons,models,selected);
                    const authorize = async (client: PoolClient) => {
                        assertRunning();
                        await assertCurrentTarget(client,lease,expected,store.instant());
                        const current = projectModelsAt(models,store.instant().toISOString(),latestInputs);
                        const rechecked = assessPublishedContent(original,current,latestInputs,selected);
                        if (!rechecked.applicable) {
                            publicationIssues = diagnoseJournalIssues(rechecked.reasons,current,selected);
                            throw new JournalTargetChangedError(['time-projection']);
                        }
                        if (transferring && digest(rechecked.references) !== digest(applicable.references))
                            throw new JournalTargetChangedError(['time-projection']);
                        if (weatherExpired(completed.weather))
                            throw new JournalTargetChangedError(['weather-content']);
                        assertRunning();
                        await recordPublication(client,lease,store.instant());
                        await assertActivePublication(client,store,lease);
                        const end = store.instant();
                        if (scheduledEditionSlot(end) !== editionSlot)
                            throw new JournalTargetChangedError(['time-projection']);
                        const v3Audit = original.analysis.v3Audit;
                        if (!v3Audit) throw Error('JOURNAL_V3_RUN_CLOSED');
                        const deadlineCheckAt = new Date(deadlineNow());
                        if (isDeadlineExpired(v3Audit.deadlineAt, deadlineCheckAt.getTime()))
                            throw Error('JOURNAL_V3_DEADLINE');
                        const runJobId = transfer?.proof.source.jobId ?? lease.jobId;
                        const updatedRun = await client.query(
                            `UPDATE journal_v2_runs SET status='completed',version=version+1,updated_at=$3
                             WHERE run_id=$1 AND job_id=$2 AND status='assembled' AND deadline_at>$4
                               AND protocol_version=$5 AND evidence_id=$6 AND config_version=$7 AND knowledge_digest=$8
                             RETURNING deadline_at`,
                            [v3Audit.runId, runJobId, end, deadlineCheckAt, v3Audit.plan.protocol, v3Audit.plan.evidenceId,
                                v3Audit.plan.configVersion, v3Audit.plan.knowledgeDigest],
                        );
                        if (updatedRun.rowCount !== 1) {
                            const {rows: [currentRun]} = await client.query<{deadline_at: Date}>(
                                'SELECT deadline_at FROM journal_v2_runs WHERE run_id=$1 AND job_id=$2',
                                [v3Audit.runId, runJobId],
                            );
                            if (currentRun && currentRun.deadline_at.getTime() <= deadlineCheckAt.getTime())
                                throw Error('JOURNAL_V3_DEADLINE');
                            throw Error('JOURNAL_V3_RUN_CLOSED');
                        }
                    };
                    return {applicable,issues,authorize,assessedAt};
                };
                type Review = Awaited<ReturnType<typeof publicationReview>>;
                let candidateDigest: string | undefined, review: Review | undefined;
                let transfer: {proof:CandidateHandoff;body:JournalContent} | undefined;
                const handoffSource = await store.findHandoffSource(lease);
                if (handoffSource) {
                    const {source,read} = handoffSource;
                    const candidate = 'candidate' in read ? read.candidate : null;
                    const originalBasis = candidate ? await store.getEvidence(candidate.source.evidenceId) : null;
                    const originalInputs = candidate ? await computationInputs(store,candidate.source.evidenceId) : null;
                    const strict = candidate && originalBasis ? checkSavedJournalCandidate(candidate,originalBasis) : null;
                    const check = {
                        evidenceId:initial.completed.evidenceId,sequence:initial.completed.checkSequence,
                        weatherCheckedAt:initial.completed.weatherCheckedAt,assessedAt:store.instant().toISOString(),
                        projectedEvent:projectionEvent(target.analysis.models),validator:strict?.validator ?? target.analysis.checks.version,
                    };
                    if (!candidate || candidate.payload.body.editorial?.pendingGenres.length || !originalInputs || !strict?.sourceMatches || !strict.authored || strict.issues.length) {
                        const reason = 'reason' in read ? read.reason : !originalBasis || !strict?.sourceMatches ? 'source-evidence'
                            : !originalInputs ? 'computation-inputs' : !strict.authored ? 'unauthored' : 'current-validation';
                        const issues = strict?.issues.length ? diagnoseJournalIssues(strict.issues,strict.analysis.models,strict.analysis.knowledge) : [];
                        await store.rejectHandoff(lease,source,check,{step:'candidate-recovery-rejected',sourceFence:source.fence,reason,issues});
                    } else if (!strict.analysis.v3Audit || isDeadlineExpired(strict.analysis.v3Audit.deadlineAt)) {
                        await store.rejectHandoff(lease,source,check,{step:'candidate-recovery-rejected',sourceFence:source.fence,reason:'deadline-expired',issues:[]});
                    } else {
                        const checked = await publicationReview({body:candidate.payload.body,analysis:strict.analysis,inputs:originalInputs},initial);
                        if (checked.applicable.applicable) {
                            const proof: CandidateHandoff = {
                                schemaVersion:'journal-candidate-handoff-v1',source:candidate.source,retainedFence:source.fence,
                                bodyDigest:digest(checked.applicable.body),
                                check:{...check,assessedAt:checked.assessedAt,projectedEvent:checked.applicable.event},
                                target:{jobId:lease.jobId,fence:lease.fence,generationVersion:lease.generationVersion!,evidenceId:lease.evidenceId!,identity:digest({evidenceId:lease.evidenceId,versions:lease.versions})},
                                references:checked.applicable.references,
                            };
                            transfer = {proof,body:checked.applicable.body};
                            candidateDigest = store.handoffCandidate(lease,candidate,proof,transfer.body).digest;
                            review = checked;
                        } else {
                            await store.rejectHandoff(lease,source,check,{step:'candidate-recovery-rejected',sourceFence:source.fence,reason:'current-applicability',issues:checked.issues});
                        }
                    }
                }
                for (const fence of sources) {
                    if (transfer) break;
                    assertRunning();
                    const read = await store.candidateSource(lease.jobId,fence);
                    if (!('candidate' in read)) { await reject(fence,read.reason); continue; }
                    const candidate = read.candidate;
                    if (candidate.analysis.recovery) continue;
                    const strict = checkSavedJournalCandidate(candidate,target);
                    if (!strict.sourceMatches) { await reject(fence,'source-evidence'); continue; }
                    if (!strict.authored) { await reject(fence,'unauthored'); continue; }
                    if (strict.issues.length) {
                        await reject(fence,'current-validation',diagnoseJournalIssues(strict.issues,strict.analysis.models,strict.analysis.knowledge));
                        continue;
                    }
                    if (!strict.analysis.v3Audit || isDeadlineExpired(strict.analysis.v3Audit.deadlineAt)) {
                        await reject(fence,'deadline-expired');
                        throw Error('JOURNAL_V3_DEADLINE');
                    }
                    try {
                        const original = {body:candidate.payload.body,analysis:strict.analysis,inputs};
                        const checked = await publicationReview(original,initial);
                        if (!checked.applicable.applicable) {
                            await reject(fence,'current-applicability',checked.issues);
                            continue;
                        }
                        const proof: CandidateRecovery = {
                            schemaVersion:'journal-candidate-recovery-v1',source:candidate.source,
                            check:{evidenceId:initial.completed.evidenceId,sequence:initial.completed.checkSequence,
                                weatherCheckedAt:initial.completed.weatherCheckedAt,projectedEvent:checked.applicable.event,
                                assessedAt:checked.assessedAt,validator:strict.validator},
                        };
                        await assertRunning();
                        candidateDigest = (await store.bindRecoveredCandidate(lease,proof)).digest;
                        review = checked;
                        break;
                    } catch (error) {
                        const code = diagnosticCode(error);
                        const dimensions = error instanceof JournalTargetChangedError ? error.dimensions : [];
                        const reason = code === 'KNOWLEDGE_CHANGED' ? 'knowledge'
                            : code === 'SITE_CONFIG_CHANGED' || dimensions.includes('site-config') ? 'site-config'
                            : dimensions.includes('date') ? 'date'
                            : code === 'PUBLISH_CONFLICT' ? 'source-binding' : 'current-applicability';
                        await reject(fence,reason);
                        throw error;
                    }
                }

                if (!candidateDigest || !review) {
                    if (lease.attempt > MAX_ATTEMPTS) {
                        if (!sources.length) await reject(null,'source-missing');
                        await store.failAttempt(lease,{code:'validation-failed'});
                        return true;
                    }
                    assertRunning();
                    const input: JournalGenerationInput = {
                        photographyParameters: inputs.parameters.photography,
                        sunsetParameters: inputs.parameters.sunset,
                        fusionParameters: inputs.parameters.fusion,
                        evidence: target.weather,
                        solar: target.analysis.models.solar,
                        now: target.analysis.models.photography.assessedAt,
                        pointId: inputs.observerPointId,
                        configVersion: lease.versions!.siteConfig,
                        requestId: randomUUID(),
                        signal: watch.signal,
                        authorize: async client => {
                            if (scheduledEditionSlot(store.instant()) !== targetSlot) throw new JournalTargetChangedError(['time-projection']);
                            await assertActivePublication(client, store, lease);
                        },
                    };
                    const saved = await execute(store,lease,input,{...dependencies,knowledge,leaseWatch:watch,claimStartedAt});
                    candidateDigest = saved.candidate.digest;
                    publication = 'pending';
                    await report({step:'publication-started'});
                    const latest = await latestCheck();
                    if (latest.expected.generationVersion !== lease.generationVersion) {
                        await report({step:'publication-rejected',code:'TARGET_CHANGED',dimensions:['generation-version'],issues:[]});
                        return true;
                    }
                    const original = {body:saved.result.candidate.body,analysis:saved.result.candidate.analysis,inputs};
                    review = await publicationReview(original,latest);
                } else {
                    publication = 'pending';
                    await report({step:'publication-started'});
                }
                await report({step:'applicability-checked',passed:review.applicable.applicable,issues:review.issues});
                if (!review.applicable.applicable) {
                    publicationIssues = review.issues;
                    await store.failAttempt(lease,{code:'validation-failed'},{
                        step:'publication-rejected',code:'INVALID_PUBLIC_PAYLOAD',dimensions:[],issues:publicationIssues,
                    });
                    return true;
                }
                assertRunning();
                await store.heartbeat(lease,GENERATION_LEASE_MS);
                const operation = {operationId:lease.jobId,expectedDigest:candidateDigest};
                transferring = !!transfer;
                try {
                    await store.publish(lease,operation,review.authorize,transfer);
                } catch (error) {
                    if (!await store.getPublicationReceipt(lease,operation).catch(() => null)) throw error;
                }
                publication = 'committed';
                return true;
            } catch (error) {
                const code = diagnosticCode(error);
                const dimensions: readonly TargetDimension[] = error instanceof JournalTargetChangedError ? error.dimensions
                    : code === 'SITE_CONFIG_CHANGED' ? ['site-config'] as const
                    : code === 'KNOWLEDGE_CHANGED' ? ['knowledge'] as const
                    : [];
                if (publication === 'pending') {
                    await report({ step: 'publication-rejected', code, dimensions: [...dimensions], issues: publicationIssues });
                } else if (dimensions.length) {
                    await report({ step: 'target-changed', dimensions: [...dimensions] });
                }
                dependencies.onError?.(error, lease);
                const retainedWork = publication === 'pending' && dimensions.includes('generation-version');
                if (watch.signal.aborted || !retainedWork && !transferring && (code === 'LEASE_LOST' || code === 'TARGET_CHANGED'))
                    await store
                        .pool()
                        .query(
                            'UPDATE journal_runtime_queue SET cancelled_ms=cancelled_ms+$2 WHERE place_id=$1',
                            [placeId, Date.now() - started],
                        );
                // A stopping worker can leave a durable candidate for the next
                // lease. Expiry closes its attempt even when shutdown is abrupt.
                if (!signal?.aborted && !slotSignal.aborted) {
                    if (!retainedWork) {
                        if (publication === 'pending' && dimensions.some(d => d === 'latest-evidence' || d === 'check-sequence'))
                            await store.failAttempt(lease,{code:'worker-error'}).catch(() => {});
                        else await fail(lease, error, { transferring }).catch(() => {});
                    }
                }
                return true;
            } finally {
                await watch.stop();
                controllers.delete(placeId);
                signal?.removeEventListener('abort', abort);
                slotSignal.removeEventListener('abort', abort);
            }
        });
    }
    async function fail(lease: Lease, error: unknown, options?: { transferring?: boolean }) {
        const code = diagnosticCode(error);
        const terminal = lease.kind === 'generate' && !options?.transferring && terminalGenerationFailures.has(code);
        if (code === 'LEASE_LOST' || lease.kind === 'generate' && ['SITE_CONFIG_CHANGED', 'KNOWLEDGE_CHANGED'].includes(code)) return;
        const transport = error instanceof Error && error.cause instanceof SiteModelError ? error.cause : error;
        const providerCode = diagnosticCode(transport);
        if (code === 'SITE_MODEL_AUTH_FAILED' && lease.versions) {
            await store.pool().query(`UPDATE journal_runtime_queue q SET blocked_config_version=$2
                WHERE q.place_id=$1 AND EXISTS (SELECT 1 FROM site_inference_configs
                    WHERE id='site' AND version=$2 AND enabled)`, [lease.placeId, lease.versions.siteConfig]);
        }
        const retryAt = transport instanceof SiteModelError ? transport.execution?.receipt?.retryAfterAt : null;
        await store.failAttempt(lease, {
            code: attemptFailures[providerCode] ?? attemptFailures[code] ?? 'worker-error',
            ...(!terminal && retryAt && {retryAfterMs: Math.max(0, Date.parse(retryAt) - Date.now())}),
        }, undefined, terminal ? { terminal: true } : undefined);
    }
    return {
        store,
        reader,
        tick,
        checkOne,
        generateOne,
        refreshBeforeClaim,
    };
}
