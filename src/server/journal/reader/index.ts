/**
 * 文件作用：读取当前地点和版次的日刊，评估已发布版是否适用，必要时回落到纯数据版并登记天气复查。
 *
 * 模块调用关系：
 * - 上游调用方：briefing-service 的入口和组装服务，以及 journal/scheduler。
 * - 下游依赖：generation/persistence 恢复原始分析，applicability 与 weather-age 处理适用性和时效，runtime/weather-recovery 登记恢复，workspace/knowledge 核验证据引用。
 */
import 'server-only';
import type { WeatherEvidence } from '../../../domain/schemas/evidence';
import type { SourceTarget } from '../../../domain/normalization';
import { calculateSolarEvents } from '../../../domain/solar';
import { expireJournalWeather } from "./weather-age";
import { requestUnavailableWeatherRecovery, unavailableWeatherRecovery } from '../runtime/weather-recovery';
import { isWeatherOnlyPlace } from '../../public-demo';
import { weatherEvidenceId } from '../../cache/evidence-key';
import { fuseJournalAnalysis } from '../../../domain/photography/fusion';
import { createDataOnlyContent } from '../../../content/journal';
import { assertSiteConfigVersion } from '../model/config';
import { assertKnowledgeActive } from '../../workspace/knowledge';
import { editionSlotFromInstant, scheduledEditionSlot } from '../../../shared/journal-schedule';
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
import { journalComputationInputs, journalRecipe, readPublishedOriginal } from '../generation/persistence';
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
type ReadContext = {
    registerRefresh?: boolean;
    /** Operational probes must neither enqueue work nor create reuse audit rows. */
    readOnly?: boolean;
};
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
    const verifiedOriginals = new LruCache<string, VerifiedPublishedOriginal>(store.options.cacheEntries);
    async function readOnce(
        keyInput: DayKey,
        context: ReadContext = {},
        snapshotRetry = true,
    ) {
        const key = DayKeySchema.parse(keyInput);
        const weatherOnly = isWeatherOnlyPlace(key.placeId);
        const now = store.instant().toISOString();
        const currentSlot = scheduledEditionSlot(now);
        const sameDay = shanghaiDay(new Date(now)) === key.localDate;
        const registerRefresh = !context.readOnly && context.registerRefresh !== false;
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
            const current = journalRecipe({
                ...options.parameters,
                solar: models.solar,
                pointId: models.sunset.input.pointId,
            });
            if (digest(current) !== digest(recipe(inputs)))
                models = prepareJournalModels({
                    ...options.parameters,
                    evidence: models.evidence,
                    solar: models.solar,
                    now,
                    pointId: models.sunset.input.pointId,
                });
        }
        const evidence = expireJournalWeather(models.evidence,Date.parse(now));
        const expired = evidence !== null;
        if (evidence) {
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
        const config = weatherOnly ? undefined : (
            await store
                .pool()
                .query("SELECT version,enabled FROM site_inference_configs WHERE id='site'")
        ).rows[0];
        let currentInputs = inputs;
        let currentKnowledge: KnowledgeSelection[] = [];
        const legacy = !!state.edition && state.edition.payload.body.schemaVersion !== 'journal-content-v2';
        const editionSlot = state.edition ? editionSlotFromInstant(state.edition.payload.body.asOf) : null;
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
            editionSlot === currentSlot &&
            expected &&
            inputs &&
            currentInputs &&
            !expired &&
            authority &&
            sameDay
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
                if (!context.readOnly) auditId = await recordApplicability(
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
        let weatherRefresh = null;
        if (expected && active && sameDay && registerRefresh) {
            const check = {evidenceId: expected.evidenceId, checkSequence: expected.checkSequence};
            const nowMs = Date.parse(now);
            const recovery = !expired && unavailableWeatherRecovery(models.evidence, models.sunset.input.pointId, nowMs, completed?.verification);
            if (recovery && recovery.recoverable) {
                weatherRefresh = await requestUnavailableWeatherRecovery(store, key, check, nowMs, recovery.retryAfterMs);
                if (weatherRefresh?.created) await options.wake?.();
            } else if (expired || (currentSlot !== null && !inputs && config?.enabled)) {
                weatherRefresh = await store.requestWeatherRecheck(key, check, digest({
                    kind: expired ? 'source-expired' : 'configuration-enabled',
                    sources: expired ? models.evidence.series.filter(s => s.samples.some(v => v.reasonCode === 'CACHE_EXPIRED'))
                        .map(s => [s.id, s.fetchedAt]) : [],
                    config: config?.version ?? 0,
                })).catch((error: unknown) => {
                    if ((error as {code?: string}).code !== 'TARGET_CHANGED') throw error;
                    return null;
                });
                if (weatherRefresh) await options.wake?.();
            }
        }
        // Work registration is a DB-only idempotent side effect. It never renews a visit.
        if (
            !weatherOnly &&
            currentSlot !== null &&
            expected &&
            inputs &&
            active &&
            !expired &&
            sameDay &&
            registerRefresh &&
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
                        if (!context.readOnly) auditId = await recordApplicability(
                            store,
                            key,
                            expected!,
                            state.edition!.digest,
                            result,
                        );
                    }
                    if (currentSlot !== null && active && registerRefresh) {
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
            ((!weatherOnly && currentSlot !== null) || job.kind === 'check') &&
            ['queued', 'leased', 'retry_wait', 'generating', 'validating', 'ready'].includes(job.status),
        );
        const recordedEdition = !weatherOnly && state.edition && editionSlot && state.edition.localDate === key.localDate ? {
            id: state.edition.id,
            edition: state.edition.edition,
            slot: editionSlot,
            contentGeneratedAt: state.edition.contentGeneratedAt,
            publishedAt: state.edition.publishedAt,
        } : null;
        const weatherUpdating = pendingWork || weatherRefresh?.created === true;
        let status: 'published' | 'preparing' | 'updating' | 'data-only' = 'data-only';
        if (result?.applicable) status = 'published';
        else if (weatherOnly) {
            if (!latest) status = 'preparing';
            else if (weatherUpdating) status = 'updating';
        } else if (!legacy && (currentSlot === null || config?.enabled) && (pendingWork || refreshEventId)) {
            status = 'preparing';
        }
        return {
            // Internal adapters derive legacy observations from this same checked snapshot.
            // Public serialization selects observer fields and excludes the spatial grid.
            models,
            editorialDisabled: !weatherOnly && !config?.enabled,
            backgroundUpdating: weatherUpdating || !!refreshEventId,
            status,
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
                (!weatherOnly && legacy ? ['legacy-content-schema'] : expired ? ['source-expired'] :
                    !weatherOnly && currentSlot !== null && !authority ? ['authority-changed'] : []),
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
        async read(key: DayKey, context: ReadContext = {}) {
            return await readOnce(key,context) ?? (await readOnce(key,context,false))!;
        },
    };
}
export type JournalReader = ReturnType<typeof createJournalReader>;
