import 'server-only';
import type { WeatherEvidence } from '../../../domain/schemas/evidence';
import type { SourceTarget } from '../../../domain/normalization';
import { calculateSolarEvents } from '../../../domain/solar';
import { weatherEvidenceId } from '../../cache/evidence-key';
import { fuseJournalAnalysis } from '../../../domain/photography/fusion';
import { createDataOnlyContent } from '../../../content/journal';
import { assertSiteConfigVersion } from '../model/config';
import { assertKnowledgeActive } from '../../workspace/knowledge';
import { editionSlotFromInstant, JOURNAL_WEATHER_MAX_AGE_MS, scheduledEditionSlot } from '../../../shared/journal-schedule';
import type { GenerationStore } from '../generation/store';
import {
    generationVersions,
    prepareJournalModels,
    projectJournalModels,
    type JournalGenerationInput,
} from '../generation/service';
import { JOURNAL_PROMPT_VERSION, JOURNAL_VALIDATOR_VERSION, type KnowledgeSelection, type ModelArtifact } from '../generation/contracts';
import { createSqlKnowledgeAuthority, type PublicKnowledgeAuthority } from '../../workspace/knowledge/retrieval';
import { readPreparedKnowledge } from '../generation/knowledge';
import { journalComputationInputs, readPublishedOriginal } from '../generation/persistence';
import { DayKeySchema, digest, JournalStoreError, shanghaiDay, type DayKey } from '../store/contracts';
import { LruCache } from '../store/lru';
import {
    assertCurrentTarget,
    computationInputs,
    recordApplicability,
    requestRefresh,
    type CurrentTarget,
} from '../store/runtime';
import { assessPublishedContent, projectModelsAt, projectionEvent, verifyPublishedOriginal, type VerifiedPublishedOriginal } from './applicability';

const RETRYABLE_WEATHER_FAILURES = new Set([
    'ABORTED', 'CACHE_INVALID', 'CACHE_UNAVAILABLE', 'COVERAGE_INCOMPLETE', 'DEADLINE_EXCEEDED',
    'HTTP_ERROR', 'INVALID_JSON', 'INVALID_RESPONSE', 'LEASE_LOST', 'METADATA_NOT_READY',
    'NETWORK_ERROR', 'NO_VALID_SAMPLES', 'NOT_MODIFIED_WITHOUT_DATA', 'PERSISTENCE_FAILED',
    'RETRY_AFTER', 'TIMEOUT',
]);

function hasRetryableUnavailableWeather(evidence: WeatherEvidence, observerPointId: string): boolean {
    const hasObserverData = evidence.series.some(
        (series) => series.pointId === observerPointId &&
            series.samples.some((sample) => sample.value !== null && sample.state !== 'missing'),
    );
    return !hasObserverData && evidence.failures.some((failure) => RETRYABLE_WEATHER_FAILURES.has(failure.code));
}

export function emptyJournalModels(
    target: SourceTarget,
    now: string,
    message = '正在准备当地天气证据。',
): ModelArtifact {
    const start = Date.parse(`${target.localDate}T00:00:00+08:00`);
    const evidence: WeatherEvidence = {
        schemaVersion: 'weather-evidence-v1',
        id: `unavailable:${target.locationId}:${target.localDate}`,
        target,
        requestedRange: {
            start: new Date(start).toISOString(),
            end: new Date(start + 86400000).toISOString(),
        },
        samplingPlan: {
            id: 'no-weather-observer',
            version: 'unavailable-v1',
            points: [
                {
                    id: 'observer',
                    latitude: target.latitude,
                    longitude: target.longitude,
                },
            ],
            pressureLevelsHpa: [],
        },
        series: [],
        actualCoverage: [],
        comparisons: [],
        failures: [
            {
                sourceId: 'journal-weather',
                field: null,
                pointId: 'observer',
                range: {
                    start: new Date(start).toISOString(),
                    end: new Date(start + 86400000).toISOString(),
                },
                code: 'WEATHER_UNAVAILABLE',
                message,
            },
        ],
    };
    return prepareJournalModels({
        evidence,
        solar: calculateSolarEvents(target.localDate, target),
        now,
        pointId: 'observer',
    });
}
export function targetSnapshot(read: {
    latest: {
        evidenceId: string;
        checkSequence: number;
    } | null;
    generation: {
        version: number;
        identity: string | null;
        evidenceId: string | null;
    };
}): CurrentTarget | null {
    return read.latest
        ? {
              evidenceId: read.latest.evidenceId,
              checkSequence: read.latest.checkSequence,
              generationVersion: read.generation.version,
              identity: read.generation.identity,
              generationEvidenceId: read.generation.evidenceId,
          }
        : null;
}
export function createJournalReader(
    store: GenerationStore,
    options: {
        parameters?: Pick<
            JournalGenerationInput,
            'photographyParameters' | 'sunsetParameters' | 'fusionParameters'
        >;
        knowledgeAuthority?: Pick<PublicKnowledgeAuthority, 'read' | 'assert'>;
        wake?: () => void | Promise<void>;
    } = {},
) {
    const knowledge = options.knowledgeAuthority ?? createSqlKnowledgeAuthority(() => store.pool(), work => store.transaction(work));
    const verifiedOriginals = new LruCache<string, VerifiedPublishedOriginal>(16);
    async function readOnce(
        keyInput: DayKey,
        context: {
            registerRefresh?: boolean;
        } = {},
        snapshotRetry = true,
    ) {
        const key = DayKeySchema.parse(keyInput);
        const now = store.instant().toISOString();
        const currentSlot = scheduledEditionSlot(now);
        const state = await store.read(key);
        if (state.status !== 'available')
            return {
                status: 'storage-unavailable' as const,
                body: null,
                edition: null,
                projectedAt: now,
            };
        const place = (
            await store
                .pool()
                .query('SELECT target,pinned,active_until FROM journal_places WHERE id=$1', [
                    key.placeId,
                ])
        ).rows[0];
        if (!place)
            return {
                status: 'place-not-registered' as const,
                body: null,
                edition: null,
                projectedAt: now,
            };
        const target = { ...place.target, localDate: key.localDate } as SourceTarget;
        const active =
            place.pinned ||
            (place.active_until && new Date(place.active_until).getTime() > Date.parse(now));
        const expected = targetSnapshot(state);
        let latest = state.latest ? await store.getEvidence(state.latest.evidenceId) : null;
        const completed = state.latest
            ? await store.getCompletedCheck(key, state.latest.checkSequence)
            : null;
        let inputs = state.latest ? await computationInputs(store, state.latest.evidenceId) : null;
        if (
            latest &&
            completed &&
            state.generation.evidenceId &&
            state.generation.evidenceId !== state.latest?.evidenceId
        ) {
            const generationEvidence = await store.getEvidence(state.generation.evidenceId);
            const generationInputs = await computationInputs(store, state.generation.evidenceId);
            if (
                generationEvidence &&
                generationInputs &&
                weatherEvidenceId(generationEvidence.weather) ===
                    weatherEvidenceId(completed.weather)
            ) {
                latest = generationEvidence;
                inputs = generationInputs;
            }
        }
        let models = latest
            ? projectModelsAt(
                  { ...latest.analysis.models, evidence: completed?.weather ?? latest.weather },
                  now,
                  inputs ??
                      (options.parameters?.photographyParameters
                          ? {
                                parameters: {
                                    photography: options.parameters.photographyParameters,
                                },
                            }
                          : undefined),
              )
            : emptyJournalModels(target, now);
        const recipe = (i: ReturnType<typeof journalComputationInputs>) => ({
            solar: i.solar,
            observerPointId: i.observerPointId,
            goals: i.goals,
            models: i.models,
            parameters: i.parameters,
        });
        if (inputs) {
            const current = journalComputationInputs(
                {
                    ...options.parameters,
                    evidence: models.evidence,
                    solar: models.solar,
                    pointId: models.sunset.input.pointId,
                    configVersion: inputs.siteConfigVersion,
                },
                [],
            );
            if (digest(recipe(current)) !== digest(recipe(inputs)))
                models = prepareJournalModels({
                    ...options.parameters,
                    evidence: models.evidence,
                    solar: models.solar,
                    now,
                    pointId: models.sunset.input.pointId,
                });
        }
        const expired = models.evidence.series.some(
            (s) =>
                Date.parse(now) < Date.parse(s.fetchedAt) ||
                Date.parse(now) - Date.parse(s.fetchedAt) > JOURNAL_WEATHER_MAX_AGE_MS,
        );
        if (expired) {
            const evidence = structuredClone(models.evidence);
            const expiredIds = new Set<string>();
            for (const series of evidence.series)
                if (
                    Date.parse(now) < Date.parse(series.fetchedAt) ||
                    Date.parse(now) - Date.parse(series.fetchedAt) > JOURNAL_WEATHER_MAX_AGE_MS
                ) {
                    expiredIds.add(series.id);
                    series.samples = series.samples.map((sample) => ({
                        ...sample,
                        value: null,
                        state: 'missing',
                        reasonCode: 'CACHE_EXPIRED',
                    }));
                    evidence.failures.push({
                        sourceId: series.sourceId,
                        field: series.field,
                        pointId: series.pointId,
                        range: evidence.requestedRange,
                        code: 'CACHE_EXPIRED',
                        message: `${series.provider}的${series.field}来源已超过可用时限。`,
                    });
                }
            evidence.actualCoverage = evidence.actualCoverage.filter(
                (c) => !expiredIds.has(c.evidenceId),
            );
            evidence.comparisons = evidence.comparisons.filter(
                (comparison) => !comparison.evidenceIds.some((id) => expiredIds.has(id)),
            );
            evidence.id = weatherEvidenceId(evidence);
            // Pure deterministic recomputation on explicit missing inputs; fresh
            // sources and their real clocks survive. No upstream or model I/O.
            models = prepareJournalModels({
                ...options.parameters,
                evidence,
                solar: models.solar,
                now,
                pointId: models.sunset.input.pointId,
            });
        }
        let fusion = fuseJournalAnalysis(
            models.photography,
            models.sunset,
            null,
            inputs?.parameters.fusion,
        );
        let body = createDataOnlyContent(models, fusion, [], 'empty');
        let result: ReturnType<typeof assessPublishedContent> | null = null;
        let auditId: string | null = null;
        const config = (
            await store
                .pool()
                .query("SELECT version,enabled FROM site_inference_configs WHERE id='site'")
        ).rows[0];
        let currentInputs = inputs;
        let currentKnowledge: KnowledgeSelection[] = [];
        const legacy = !!state.edition && state.edition.payload.body.schemaVersion !== 'journal-content-v2';
        let authority =
            !!inputs && !!config?.enabled && config.version === inputs.siteConfigVersion;
        if (inputs && latest && authority && !expired) {
            try {
                currentKnowledge = await readPreparedKnowledge(models, latest.analysis, knowledge, inputs);
                await knowledge.assert(inputs.knowledgeReferences);
                currentInputs = journalComputationInputs(
                    {
                        ...options.parameters,
                        evidence: models.evidence,
                        solar: models.solar,
                        pointId: models.sunset.input.pointId,
                        configVersion: config?.version ?? inputs.siteConfigVersion,
                    },
                    currentKnowledge,
                );
                authority = authority && digest(currentInputs) === digest(inputs);
            } catch {
                authority = false;
            }
        }
        if (
            state.edition && !legacy &&
            currentSlot !== null &&
            expected &&
            inputs &&
            currentInputs &&
            !expired &&
            authority &&
            shanghaiDay(new Date(now)) === key.localDate
        ) {
            const edition = state.edition;
            const cacheKey = `${edition.id}:${edition.digest}:${edition.evidenceId}:${edition.generationAnalysisDigest ?? 'null'}:${JOURNAL_PROMPT_VERSION}:${JOURNAL_VALIDATOR_VERSION}`;
            let verified = verifiedOriginals.get(cacheKey);
            if (verified && edition.generationAnalysisDigest) {
                const record = await store.getGenerationAnalysis(edition.generationAnalysisDigest).catch(error => {
                    if (error instanceof JournalStoreError && ['INVALID_PUBLIC_PAYLOAD', 'PUBLISH_CONFLICT'].includes(error.code))
                        return null;
                    throw error;
                });
                const source = record?.analysis.handoff?.source;
                // A handoff's candidate validation metadata can change independently of the published row.
                const candidate = source ? await store.candidateSource(source.jobId, source.fence) : null;
                const originalInputs = record ? await computationInputs(store, source?.evidenceId ?? edition.evidenceId) : null;
                if (!originalInputs || digest(originalInputs) !== digest(verified.inputs) ||
                    source && (!candidate || !('candidate' in candidate) || digest(candidate.candidate.source) !== digest(source))) {
                    verifiedOriginals.delete(cacheKey);
                    verified = undefined;
                }
            }
            const original = verified ?? await readPublishedOriginal(store, edition);
            if (original) {
                if (!verified) {
                    const verification = verifyPublishedOriginal(original);
                    if (!('invalidReasons' in verification)) {
                        verified = verification;
                        if (!verified.originalIssues.length) verifiedOriginals.set(cacheKey, verified);
                    }
                }
                result = assessPublishedContent(
                    original,
                    models,
                    currentInputs,
                    currentKnowledge,
                    verified,
                );
                body = result.body;
                fusion = result.fusion;
                auditId = await recordApplicability(
                    store,
                    key,
                    expected,
                    state.edition.digest,
                    result,
                );
            } else authority = false;
        }
        const currentGenerationExists = state.jobs.some(job => job.kind === 'generate');
        const legacyNeedsRefresh = legacy && (state.generation.versions?.prompt !== JOURNAL_PROMPT_VERSION || !currentGenerationExists);
        let refreshEventId: string | null = null;
        const retryUnavailableWeather = hasRetryableUnavailableWeather(
            models.evidence,
            models.sunset.input.pointId,
        );
        const weatherRefresh =
            expected &&
            active &&
            shanghaiDay(new Date(now)) === key.localDate &&
            context.registerRefresh !== false &&
            (expired || retryUnavailableWeather || (currentSlot !== null && !inputs && config?.enabled))
                ? await store.requestWeatherRecheck(
                      key,
                      { evidenceId: expected.evidenceId, checkSequence: expected.checkSequence },
                      digest(expired
                          ? {
                              kind: 'source-expired',
                              sources: models.evidence.series
                                  .filter((s) => s.samples.some((v) => v.reasonCode === 'CACHE_EXPIRED'))
                                  .map((s) => [s.id, s.fetchedAt]),
                          }
                          : retryUnavailableWeather
                              ? { kind: 'weather-unavailable', slot: currentSlot ?? 'pre-morning' }
                              : { kind: 'configuration-enabled', config: config?.version ?? 0 }),
                  ).catch((error: unknown) => {
                      if ((error as {code?: string}).code !== 'TARGET_CHANGED') throw error;
                      return null;
                  })
                : null;
        if (weatherRefresh) await options.wake?.();
        // Work registration is a DB-only idempotent side effect. It never renews a visit.
        if (
            currentSlot !== null &&
            expected &&
            inputs &&
            active &&
            !expired &&
            shanghaiDay(new Date(now)) === key.localDate &&
            context.registerRefresh !== false &&
            (legacyNeedsRefresh || !authority ||
                (result &&
                    !result.applicable &&
                    !currentGenerationExists))
        ) {
            try {
                refreshEventId = await requestRefresh(
                    store,
                    key,
                    expected,
                    state.edition?.digest ?? state.generation.identity ?? expected.evidenceId,
                    digest({ config: config ?? null, inputs: currentInputs, reasons: result?.reasons ?? [] }),
                    'authority',
                );
                await options.wake?.();
            } catch (error) {
                if (
                    (
                        error as {
                            code?: string;
                        }
                    ).code !== 'TARGET_CHANGED'
                )
                    throw error;
            }
        }
        // Recheck the snapshot after DB knowledge reads; readers never compose a new
        // head with an older risk projection during a concurrent atomic publication.
        if (expected)
            try {
                await store.transaction(async (client) => {
                    await assertCurrentTarget(client, key, expected, store.instant());
                    if (result?.applicable && inputs) {
                        await assertSiteConfigVersion(client, inputs.siteConfigVersion);
                        await assertKnowledgeActive(
                            client,
                            result.body.knowledge.map((k) => ({
                                sourceId: k.entry.source.id,
                                version: k.entry.source.version,
                                chunkId: k.entry.id,
                            })),
                        );
                    }
                });
            } catch (error) {
                if (
                    ['SITE_CONFIG_CHANGED', 'KNOWLEDGE_CHANGED'].includes(
                        (
                            error as {
                                code?: string;
                            }
                        ).code ?? '',
                    )
                ) {
                    const dataFusion = fuseJournalAnalysis(
                        models.photography,
                        models.sunset,
                        null,
                        inputs?.parameters.fusion,
                    );
                    body = createDataOnlyContent(models, dataFusion, [], 'empty');
                    fusion = dataFusion;
                    if (result) {
                        result = {
                            ...result,
                            applicable: false,
                            body,
                            fusion: dataFusion,
                            reasons: [...result.reasons, 'authority-revoked-at-read'],
                        };
                        auditId = await recordApplicability(
                            store,
                            key,
                            expected!,
                            state.edition!.digest,
                            result,
                        );
                    }
                    if (currentSlot !== null && active && context.registerRefresh !== false) {
                        refreshEventId = await requestRefresh(
                            store,
                            key,
                            expected!,
                            state.edition?.digest ?? expected!.evidenceId,
                            projectionEvent(models),
                            'authority',
                        );
                        await options.wake?.();
                    }
                } else if (
                    (
                        error as {
                            code?: string;
                        }
                    ).code === 'TARGET_CHANGED'
                ) {
                    if (snapshotRetry) return null;
                    return {
                        status: 'updating' as const,
                        backgroundUpdating: true,
                        models,
                        body: createDataOnlyContent(
                            models,
                            fuseJournalAnalysis(
                                models.photography,
                                models.sunset,
                                null,
                                inputs?.parameters.fusion,
                            ),
                            [],
                            'empty',
                        ),
                        edition: null,
                        projectedAt: now,
                    };
                } else throw error;
            }
        const pendingWork = state.jobs.some((job) =>
            (currentSlot !== null || job.kind === 'check') &&
            ['queued', 'leased', 'retry_wait', 'generating', 'validating', 'ready'].includes(job.status),
        );
        const recordedEdition = state.edition && state.edition.localDate === key.localDate ? {
            id: state.edition.id,
            edition: state.edition.edition,
            slot: editionSlotFromInstant(state.edition.payload.body.asOf),
            contentGeneratedAt: state.edition.contentGeneratedAt,
            publishedAt: state.edition.publishedAt,
        } : null;
        return {
            // Internal adapters derive legacy observations from this same checked snapshot.
            // Public serialization selects observer fields and excludes the spatial grid.
            models,
            editorialDisabled: !config?.enabled,
            backgroundUpdating: pendingWork || !!refreshEventId || !!weatherRefresh,
            status: result?.applicable
                ? ('published' as const)
                : !legacy && (currentSlot === null || config?.enabled) && (pendingWork || refreshEventId)
                  ? ('preparing' as const)
                  : ('data-only' as const),
            body,
            edition: result?.applicable && state.edition && recordedEdition
                ? { ...recordedEdition, digest: state.edition.digest, evidenceId: state.edition.evidenceId }
                : null,
            recordedEdition,
            projectedAt: now,
            latest: state.latest
                ? {
                      evidenceId: state.latest.evidenceId,
                      checkSequence: state.latest.checkSequence,
                      weatherCheckedAt: state.latest.weatherCheckedAt,
                  }
                : null,
            projection: projectJournalModels(models, fusion),
            contentGeneratedAt: result?.applicable ? state.edition!.contentGeneratedAt : null,
            weatherCheckedAt: state.latest?.weatherCheckedAt ?? null,
            weatherRefresh,
            refreshEventId,
            auditId,
            invalidationReasons:
                result?.reasons ??
                (legacy ? ['legacy-content-schema'] : expired ? ['source-expired'] : currentSlot !== null && !authority ? ['authority-changed'] : []),
            versions:
                inputs && config
                    ? generationVersions(
                          models,
                          config.version,
                          result?.applicable ? body.knowledge : [],
                          inputs.parameters.fusion,
                      )
                    : null,
        };
    }
    return {
        async read(key: DayKey, context: {registerRefresh?:boolean} = {}) {
            return await readOnce(key,context) ?? (await readOnce(key,context,false))!;
        },
    };
}
export type JournalReader = ReturnType<typeof createJournalReader>;
