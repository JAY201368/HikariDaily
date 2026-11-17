import 'server-only';
import type { WeatherEvidence } from '../../../domain/schemas/evidence';
import type { SourceTarget } from '../../../domain/normalization';
import { calculateSolarEvents } from '../../../domain/solar';
import { weatherEvidenceId } from '../../cache/evidence-key';
import { fuseJournalAnalysis } from '../../../domain/photography/fusion';
import { allCopies, createFoundation } from '../../../content/journal';
import { assertSiteConfigVersion } from '../model/config';
import { assertKnowledgeActive } from '../../workspace/knowledge';
import { MAX_SOURCE_AGE_MS } from '../../cache/source-store';
import type { GenerationStore } from '../generation/store';
import {
    generationVersions,
    prepareJournalModels,
    projectJournalModels,
    type JournalGenerationInput,
} from '../generation/service';
import {
    JournalAnalysisSchema,
    type JournalAnalysis,
    type ModelArtifact,
} from '../generation/contracts';
import { publicKnowledge, selectKnowledge, type KnowledgeGateway } from '../generation/knowledge';
import { journalComputationInputs } from '../generation/persistence';
import { DayKeySchema, digest, shanghaiDay, type DayKey } from '../store/contracts';
import {
    assertCurrentTarget,
    computationInputs,
    recordApplicability,
    requestRefresh,
    type CurrentTarget,
} from '../store/runtime';
import { assessPublishedContent, projectModelsAt, projectionEvent } from './applicability';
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
        knowledge?: KnowledgeGateway;
        wake?: () => void | Promise<void>;
    } = {},
) {
    const knowledge = options.knowledge ?? publicKnowledge;
    async function read(
        keyInput: DayKey,
        context: {
            registerRefresh?: boolean;
        } = {},
    ) {
        const key = DayKeySchema.parse(keyInput);
        const now = store.instant().toISOString();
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
                Date.parse(now) - Date.parse(s.fetchedAt) > MAX_SOURCE_AGE_MS,
        );
        if (expired) {
            const evidence = structuredClone(models.evidence);
            const expiredIds = new Set<string>();
            for (const series of evidence.series)
                if (
                    Date.parse(now) < Date.parse(series.fetchedAt) ||
                    Date.parse(now) - Date.parse(series.fetchedAt) > MAX_SOURCE_AGE_MS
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
        let body = createFoundation(models, fusion, [], 'empty');
        let result: ReturnType<typeof assessPublishedContent> | null = null;
        let auditId: string | null = null;
        const config = (
            await store
                .pool()
                .query("SELECT version,enabled FROM site_inference_configs WHERE id='site'")
        ).rows[0];
        let currentInputs = inputs;
        let authority =
            !!inputs && !!config?.enabled && config.version === inputs.siteConfigVersion;
        if (inputs && !expired) {
            try {
                const currentKnowledge = await selectKnowledge(models, knowledge);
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
            state.edition &&
            expected &&
            inputs &&
            currentInputs &&
            !expired &&
            authority &&
            shanghaiDay(new Date(now)) === key.localDate
        ) {
            const stored = await store.getEvidence(state.edition.evidenceId);
            const oldInputs = await computationInputs(store, state.edition.evidenceId);
            const audit = state.edition.generationAnalysisDigest
                ? await store.getGenerationAnalysis(state.edition.generationAnalysisDigest)
                : null;
            if (stored && oldInputs && audit && !audit.analysis.failure) {
                const {
                    evidenceIdentity: _identity,
                    storedEvidenceId: _stored,
                    failure: _failure,
                    ...raw
                } = audit.analysis;
                const analysis = JournalAnalysisSchema.parse({
                    ...raw,
                    schemaVersion: 'journal-analysis-v1',
                    models: stored.analysis.models,
                });
                result = assessPublishedContent(
                    {
                        body: state.edition.payload.body,
                        analysis,
                        inputs: oldInputs,
                    },
                    models,
                    currentInputs,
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
            }
        }
        let refreshEventId: string | null = null;
        const weatherRefresh =
            expected &&
            active &&
            shanghaiDay(new Date(now)) === key.localDate &&
            context.registerRefresh !== false &&
            (expired || (!inputs && config?.enabled))
                ? await store.requestWeatherRecheck(
                      key,
                      { evidenceId: expected.evidenceId, checkSequence: expected.checkSequence },
                      digest({
                          kind: expired ? 'source-expired' : 'configuration-enabled',
                          sources: expired
                              ? models.evidence.series
                                    .filter((s) =>
                                        s.samples.some((v) => v.reasonCode === 'CACHE_EXPIRED'),
                                    )
                                    .map((s) => [s.id, s.fetchedAt])
                              : [],
                          config: config?.version ?? 0,
                      }),
                  )
                : null;
        if (weatherRefresh) await options.wake?.();
        // Work registration is a DB-only idempotent side effect. It never renews a visit.
        if (
            expected &&
            inputs &&
            active &&
            shanghaiDay(new Date(now)) === key.localDate &&
            context.registerRefresh !== false &&
            (!authority ||
                (result &&
                    !result.applicable &&
                    !state.jobs.some((job) => job.kind === 'generate')))
        ) {
            try {
                refreshEventId = await requestRefresh(
                    store,
                    key,
                    expected,
                    state.edition?.digest ?? state.generation.identity ?? expected.evidenceId,
                    result?.event ?? projectionEvent(models),
                    authority ? 'time' : 'authority',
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
                    const foundationFusion = fuseJournalAnalysis(
                        models.photography,
                        models.sunset,
                        null,
                        inputs?.parameters.fusion,
                    );
                    body = createFoundation(models, foundationFusion, [], 'empty');
                    fusion = foundationFusion;
                    if (result) {
                        result = {
                            ...result,
                            applicable: false,
                            body,
                            fusion: foundationFusion,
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
                    if (active && context.registerRefresh !== false) {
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
                )
                    return {
                        status: 'updating' as const,
                        models,
                        body: createFoundation(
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
                else throw error;
            }
        return {
            // Internal adapters derive legacy observations from this same checked snapshot.
            // Public serialization selects observer fields and excludes the spatial grid.
            models,
            status: result?.applicable
                ? ('published' as const)
                : !config?.enabled
                  ? ('foundation' as const)
                  : state.jobs.some((j) =>
                          [
                              'queued',
                              'leased',
                              'retry_wait',
                              'generating',
                              'validating',
                              'ready',
                          ].includes(j.status),
                      ) || refreshEventId
                    ? ('preparing' as const)
                    : ('foundation' as const),
            body,
            edition:
                result?.applicable && state.edition
                    ? {
                          id: state.edition.id,
                          edition: state.edition.edition,
                          digest: state.edition.digest,
                          evidenceId: state.edition.evidenceId,
                          contentGeneratedAt: state.edition.contentGeneratedAt,
                          publishedAt: state.edition.publishedAt,
                      }
                    : null,
            recordedEdition:
                state.edition && state.edition.localDate === key.localDate
                    ? {
                          id: state.edition.id,
                          edition: state.edition.edition,
                          contentGeneratedAt: state.edition.contentGeneratedAt,
                          publishedAt: state.edition.publishedAt,
                      }
                    : null,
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
                (expired ? ['source-expired'] : !authority ? ['authority-changed'] : []),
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
    return { read };
}
export type JournalReader = ReturnType<typeof createJournalReader>;
