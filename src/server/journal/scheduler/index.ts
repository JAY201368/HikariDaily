import 'server-only';
import { randomUUID } from 'node:crypto';
import { calculateSolarEvents } from '../../../domain/solar';
import { fuseJournalAnalysis } from '../../../domain/photography/fusion';
import { loadPlaceWeatherEvidence } from '../../source-loader/place-evidence';
import { MAX_SOURCE_AGE_MS } from '../../cache/source-store';
import { weatherEvidenceId } from '../../cache/evidence-key';
import {
    createGenerationStore,
    executeLeasedJournalGeneration,
    prepareJournalCheck,
    type GenerationStore,
} from '../generation/store';
import {
    diagnoseJournalIssues,
    projectJournalModels,
    type GenerationDependencies,
    type JournalGenerationInput,
} from '../generation/service';
import {
    JournalAnalysisSchema,
    JOURNAL_GENERATION_BUDGET,
    type JournalAnalysis,
    type JournalContent,
} from '../generation/contracts';
import { journalComputationInputs } from '../generation/persistence';
import { publicKnowledge, selectKnowledge } from '../generation/knowledge';
import {
    digest,
    JournalStoreError,
    shanghaiDay,
    type DayKey,
    type Lease,
    type RetainGeneration,
} from '../store/contracts';
import {
    computationInputs,
    expireInactiveJobs,
    requestRefresh,
    assertCurrentTarget,
} from '../store/runtime';
import {
    diagnosticCode, JournalTargetChangedError, type DiagnosticEvent,
} from '../store/diagnostics';
import { createJournalReader, targetSnapshot } from '../reader';
import { assessPublishedContent, projectModelsAt, projectionEvent } from '../reader/applicability';
import { prepareFoundationCheck } from '../runtime/preparation';
import { synchronizePinnedPlaces } from '../places';
import {
    assertActivePublication,
    nextQueuedPlace,
    recordAttempt,
    recordPublication,
    withGenerationSlot,
} from './queue';
const dayKey = ({ placeId, localDate }: DayKey): DayKey => ({ placeId, localDate });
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
    pinSynchronizer?: typeof synchronizePinnedPlaces;
};
export function createJournalScheduler(dependencies: SchedulerDependencies = {}) {
    const store =
        dependencies.store ??
        createGenerationStore({ now: dependencies.now ?? (() => new Date()) });
    const knowledge = dependencies.knowledge ?? publicKnowledge;
    const load = dependencies.load ?? loadPlaceWeatherEvidence;
    const prepare = dependencies.prepare ?? prepareJournalCheck;
    const execute = dependencies.execute ?? executeLeasedJournalGeneration;
    const reader = createJournalReader(store, { knowledge, parameters: dependencies.parameters });
    let pinsSynchronized = false;
    const controllers = new Map<string, AbortController>();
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
        const active = await store.listActivePlaces();
        const checks = [];
        for (const place of active) checks.push(await store.enqueueCurrentCheck(place.placeId));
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
                    .query('SELECT target FROM journal_places WHERE id=$1', [lease.placeId])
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
            if (!(await config()).enabled) {
                await store.completeCheck(lease, prepareFoundationCheck(input));
                controllers.get(lease.placeId)?.abort();
                return true;
            }
            let reusable: {
                projection: typeof latest extends null
                    ? never
                    : NonNullable<typeof latest>['projection'];
                inputs: NonNullable<typeof oldInputs>;
            } | null = null;
            if (
                latest &&
                oldInputs &&
                weatherEvidenceId(latest.weather) === weatherEvidenceId(loaded.evidence)
            ) {
                const projected = projectModelsAt(
                    { ...latest.analysis.models, evidence: loaded.evidence },
                    input.now,
                    oldInputs,
                );
                const selected = await selectKnowledge(projected, knowledge);
                const inputs = journalComputationInputs(input, selected);
                if (digest(inputs) === digest(oldInputs))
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
                if (targetInputs && digest(targetInputs) === digest(reusable.inputs))
                    retained = {
                        generationVersion: prior.generation.version,
                        targetIdentity: prior.generation.identity,
                        evidenceId: prior.generation.evidenceId,
                        versions: prior.generation.versions,
                    };
            }
            if (reusable && latest && prior.latest) {
                await store.completeReusedCheck(lease, {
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
            } else {
                const checked = await prepare(input, { ...dependencies, knowledge });
                const inputs = journalComputationInputs(input, checked.analysis.knowledge);
                let applicable = false;
                if (prior.edition) {
                    const original = await publishedOriginal(prior.edition);
                    if (original)
                        applicable = assessPublishedContent(
                            original,
                            checked.analysis.models,
                            inputs,
                            checked.analysis.knowledge,
                        ).applicable;
                }
                await store.completeCheck(lease, {
                    ...checked,
                    generation: applicable ? null : checked.generation,
                    reuseContext: { computationInputs: inputs, verification: loaded.validation },
                });
                // Local cancellation is immediate; cross-instance heartbeat/dispatch CAS
                // rejects the superseded job and cancels within its heartbeat interval.
                controllers.get(lease.placeId)?.abort();
            }
            await heartbeat;
            if (heartbeatError) throw heartbeatError;
            // Only an explicit later hourly check starts another bounded failed cycle.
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
                const hourStart = Math.floor(store.instant().getTime() / 3600000) * 3600000;
                if (
                    row &&
                    new Date(row.updated_at).getTime() < hourStart &&
                    blocked !== input.configVersion
                ) {
                    const current = await store.read(dayKey(lease));
                    if (current.status === 'available' && current.latest)
                        await requestRefresh(
                            store,
                            dayKey(lease),
                            targetSnapshot(current)!,
                            retained.targetIdentity,
                            digest({ failure: row.id, hour: current.latest.checkSequence }),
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
                !view.edition
            ) {
                // First issue after recovery/no target. A temporal event goes through the
                // refresh CAS below instead of reusing a completed identity.
                const evidence = await store.getEvidence(after.latest.evidenceId);
                if (evidence)
                    await store.requireGeneration(dayKey(lease), {
                        evidenceId: after.latest.evidenceId,
                        versions: evidence.analysis
                            ? (
                                  await prepare(
                                      await inputFor(
                                          evidence.weather,
                                          evidence.analysis.models.sunset.input.pointId,
                                      ),
                                      { ...dependencies, knowledge },
                                  )
                              ).generation
                            : prior.generation.versions!,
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
    async function publishedOriginal(edition: {
        evidenceId: string;
        generationAnalysisDigest: string | null;
        payload: {
            body: JournalContent;
        };
    }) {
        const stored = await store.getEvidence(edition.evidenceId);
        const inputs = await computationInputs(store, edition.evidenceId);
        const record = edition.generationAnalysisDigest
            ? await store.getGenerationAnalysis(edition.generationAnalysisDigest)
            : null;
        if (!stored || !inputs || !record || record.analysis.failure) return null;
        const {
            evidenceIdentity: _identity,
            storedEvidenceId: _stored,
            failure: _failure,
            ...raw
        } = record.analysis;
        const analysis = JournalAnalysisSchema.parse({
            ...raw,
            schemaVersion: 'journal-analysis-v1',
            models: stored.analysis.models,
        });
        return {
            body: edition.payload.body,
            analysis,
            inputs,
        };
    }
    async function refreshBeforeClaim(placeId: string) {
        const key = { placeId, localDate: shanghaiDay(store.instant()) };
        let state = await store.read(key);
        if (state.status !== 'available' || !state.latest) return;
        const expected = targetSnapshot(state)!;
        let request = (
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
        if (!request && state.generation.evidenceId) {
            const target = await store.getEvidence(state.generation.evidenceId);
            const inputs = await computationInputs(store, state.generation.evidenceId);
            const job = (
                await store
                    .pool()
                    .query(
                        "SELECT attempt,status FROM journal_jobs WHERE place_id=$1 AND local_date=$2 AND generation_version=$3 AND kind='generate'",
                        [placeId, key.localDate, state.generation.version],
                    )
            ).rows[0];
            if (target && inputs && job?.attempt === 0 && job.status === 'queued') {
                const projected = projectModelsAt(
                    target.analysis.models,
                    store.instant().toISOString(),
                    inputs,
                );
                if (projectionEvent(projected) !== projectionEvent(target.analysis.models)) {
                    const eventId = await requestRefresh(
                        store,
                        key,
                        expected,
                        state.generation.identity!,
                        projectionEvent(projected),
                        'time',
                    );
                    request = (
                        await store
                            .pool()
                            .query(
                                'SELECT * FROM journal_refresh_requests WHERE event_id=$1 AND consumed_at IS NULL',
                                [eventId],
                            )
                    ).rows[0];
                }
            }
        }
        if (!request) return;
        const completed = await store.getCompletedCheck(key, expected.checkSequence);
        if (!completed) return;
        const old = await store.getEvidence(expected.evidenceId);
        if (!old) return;
        const input = await inputFor(completed.weather, old.analysis.models.sunset.input.pointId);
        // Re-evaluate NOW, after fair queue wait and before acquiring a model lease.
        const checked = await prepare(input, { ...dependencies, knowledge });
        await store.refreshTimeTarget(key, {
            eventId: request.event_id,
            expected,
            weather: checked.weather,
            analysis: checked.analysis,
            projection: checked.projection,
            versions: checked.generation,
            computationInputs: journalComputationInputs(input, checked.analysis.knowledge),
        });
        state = await store.read(key);
    }
    async function generateOne(signal?: AbortSignal) {
        return withGenerationSlot(store, async (slotSignal) => {
            const placeId = await nextQueuedPlace(store);
            if (!placeId) return false;
            try {
                await refreshBeforeClaim(placeId);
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
            const lease = await store.claim({
                kind: 'generate',
                placeId,
                leaseMs: 60000,
                currentActiveOnly: true,
            });
            if (!lease) return false;
            await recordAttempt(store, lease);
            const controller = new AbortController();
            const abort = () => controller.abort();
            signal?.addEventListener('abort', abort, { once: true });
            slotSignal.addEventListener('abort', abort, { once: true });
            if (signal?.aborted || slotSignal.aborted) abort();
            controllers.set(placeId, controller);
            const started = Date.now();
            let publication: 'pending' | 'committed' | null = null;
            let publicationIssues: ReturnType<typeof diagnoseJournalIssues> = [];
            const report = async (event: DiagnosticEvent) => {
                try { await store.recordDiagnostic(lease, event); }
                catch (error) { dependencies.onError?.(error, lease); }
            };
            try {
                const target = await store.getEvidence(lease.evidenceId!);
                const inputs = await computationInputs(store, lease.evidenceId!);
                if (!target || !inputs) throw new JournalTargetChangedError(['missing-evidence']);
                const currentState = await store.read(dayKey(lease));
                const fresh =
                    currentState.status === 'available' && currentState.latest
                        ? await store.getCompletedCheck(
                              dayKey(lease),
                              currentState.latest.checkSequence,
                          )
                        : null;
                if (
                    !fresh ||
                    fresh.weather.series.some(
                        (s) =>
                            store.instant().getTime() - Date.parse(s.fetchedAt) > MAX_SOURCE_AGE_MS,
                    )
                ) {
                    await store.failAttempt(lease, { code: 'upstream-unavailable' }, { step: 'generation-failed', reason: 'upstream-unavailable' });
                    return true;
                }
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
                    signal: controller.signal,
                    deadline: Date.now() + JOURNAL_GENERATION_BUDGET.durationMs,
                    authorize: (client) => assertActivePublication(client, store, lease),
                };
                const saved = await execute(store, lease, input, { ...dependencies, knowledge });
                if (!saved.candidate) {
                    const analysis =
                        saved.result.status === 'foundation' ? saved.result.analysis : null;
                    if (analysis?.attempts.some((a) => a.code === 'SITE_MODEL_AUTH_FAILED'))
                        await store
                            .pool()
                            .query(
                                'UPDATE journal_runtime_queue SET blocked_config_version=$2 WHERE place_id=$1',
                                [placeId, lease.versions!.siteConfig],
                            );
                    await store.failAttempt(lease, { code: 'validation-failed' });
                    return true;
                }
                publication = 'pending';
                await report({ step: 'publication-started' });
                await store.heartbeat(lease, 60000);
                const state = await store.read(dayKey(lease));
                if (state.status !== 'available' || !state.latest)
                    throw new JournalTargetChangedError(['missing-check']);
                const expected = targetSnapshot(state)!;
                const latest = await store.getEvidence(state.latest.evidenceId);
                const completed = await store.getCompletedCheck(
                    dayKey(lease),
                    state.latest.checkSequence,
                );
                if (!latest) throw new JournalTargetChangedError(['missing-evidence']);
                if (!completed) throw new JournalTargetChangedError(['missing-check']);
                if (saved.result.status !== 'generated') throw new JournalStoreError('TARGET_CHANGED');
                if (weatherEvidenceId(target.weather) !== weatherEvidenceId(completed.weather))
                    throw new JournalTargetChangedError(['weather-content']);
                const models = projectModelsAt(
                    { ...target.analysis.models, evidence: completed.weather },
                    store.instant().toISOString(),
                    inputs,
                );
                const selected = await selectKnowledge(models, knowledge);
                const currentConfig = await config();
                const latestInputs = journalComputationInputs(
                    {
                        ...dependencies.parameters,
                        evidence: completed.weather,
                        solar: models.solar,
                        pointId: inputs.observerPointId,
                        configVersion: currentConfig.version,
                    },
                    selected,
                );
                if (!currentConfig.enabled) throw new JournalTargetChangedError(['site-config']);
                const original = { body: saved.result.candidate.body, analysis: saved.result.candidate.analysis, inputs };
                const applicable = assessPublishedContent(original, models, latestInputs);
                const applicability: DiagnosticEvent = {
                    step: 'applicability-checked', passed: applicable.applicable,
                    issues: diagnoseJournalIssues(applicable.reasons, models, selected, original.analysis.supportIndex),
                };
                if (!applicable.applicable) {
                    publicationIssues = applicability.issues;
                    await report(applicability);
                    await store.failAttempt(lease, { code: 'validation-failed' }, {
                        step: 'publication-rejected', code: 'INVALID_PUBLIC_PAYLOAD', dimensions: [], issues: applicability.issues,
                    });
                    return true;
                }
                await report(applicability);
                const publicationEvent = projectionEvent(models);
                // Final synchronous time projection is repeated while the publication
                // day/config/knowledge/target locks are held; no network in this guard.
                await store.publish(
                    lease,
                    { operationId: lease.jobId, expectedDigest: saved.candidate.digest },
                    async (client) => {
                        await assertActivePublication(client, store, lease);
                        await assertCurrentTarget(client, lease, expected, store.instant());
                        const current = projectModelsAt(
                            models,
                            store.instant().toISOString(),
                            latestInputs,
                        );
                        if (projectionEvent(current) !== publicationEvent)
                            throw new JournalTargetChangedError(['time-projection']);
                        const rechecked = assessPublishedContent(original, current, latestInputs);
                        if (!rechecked.applicable) {
                            publicationIssues = diagnoseJournalIssues(rechecked.reasons, current, selected, original.analysis.supportIndex);
                            throw new JournalStoreError('TARGET_CHANGED');
                        }
                    },
                );
                publication = 'committed';
                await recordPublication(store, lease);
                return true;
            } catch (error) {
                const code = diagnosticCode(error);
                const dimensions = error instanceof JournalTargetChangedError ? error.dimensions
                    : code === 'SITE_CONFIG_CHANGED' ? ['site-config'] as const
                    : code === 'KNOWLEDGE_CHANGED' ? ['knowledge'] as const
                    : [];
                if (publication === 'pending') {
                    await report({ step: 'publication-rejected', code, dimensions: [...dimensions], issues: publicationIssues });
                } else if (dimensions.length) {
                    await report({ step: 'target-changed', dimensions: [...dimensions] });
                }
                dependencies.onError?.(error, lease);
                if (
                    controller.signal.aborted ||
                    ['LEASE_LOST', 'TARGET_CHANGED'].includes(
                        (
                            error as {
                                code?: string;
                            }
                        ).code ?? '',
                    )
                )
                    await store
                        .pool()
                        .query(
                            'UPDATE journal_runtime_queue SET cancelled_ms=cancelled_ms+$2 WHERE place_id=$1',
                            [placeId, Date.now() - started],
                        );
                await fail(lease, error).catch(() => {});
                return true;
            } finally {
                controllers.delete(placeId);
                signal?.removeEventListener('abort', abort);
                slotSignal.removeEventListener('abort', abort);
            }
        });
    }
    async function fail(lease: Lease, error: unknown) {
        const code = (
            error as {
                code?: string;
            }
        ).code;
        if (code === 'LEASE_LOST') return;
        if (code === 'TARGET_CHANGED') {
            await store.failAttempt(lease, { code: 'validation-failed' }).catch(() => {});
            return;
        }
        await store.failAttempt(lease, {
            code:
                code === 'SITE_MODEL_RATE_LIMITED'
                    ? 'rate-limited'
                    : code === 'ABORTED'
                      ? 'cancelled'
                      : 'worker-error',
        });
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
