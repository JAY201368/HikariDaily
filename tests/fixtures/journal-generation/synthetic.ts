import { randomUUID } from 'node:crypto';
import { calculateSolarEvents } from '../../../src/domain/solar';
import { evidenceCoverage } from '../../../src/domain/normalization/evidence';
import type { WeatherEvidence, EvidenceSeries } from '../../../src/domain/schemas/evidence';
import { DEFAULT_PHYSICAL_SUNSET_PARAMETERS } from '../../../src/domain/photography/sunset-physics/parameters';
import type { JournalGenerationInput } from '../../../src/server/journal/generation/service';
import type { SiteModelRequest, SiteModelResult } from '../../../src/server/journal/model';
import type { CompactAIAnalysisWire } from '../../../src/server/journal/generation/v2/contracts';
import corpus from '../../../src/content/knowledge/original-fieldcraft.v1.json';
import { evidenceReference, rankKnowledge, referenceKey } from '../../../src/server/workspace/knowledge';
import { digest } from '../../../src/server/journal/store/contracts';
import type { KnowledgeEvidence } from '../../../src/domain/workspace/knowledge';
import type { KnowledgeGateway } from '../../../src/server/journal/generation/knowledge';
export function generationFixture(id = 'synthetic-generation', localDate = '2026-11-17'): JournalGenerationInput {
    const target = {
        locationId: 'geonames:1792947', localDate, latitude: 31.23, longitude: 121.47
    };
    const iso = (hour: number) => new Date(Date.parse(`${target.localDate}T00:00:00+08:00`) + hour * 3600000).toISOString();
    const fields: [
        string,
        string,
        number,
        number | null
    ][] = [['weatherCode', 'wmo code', 1, null], ['windSpeed', 'm/s', 2, null], ['windGust', 'm/s', 3, null], ['precipitation', 'mm', 0, null], ['cloudTotal', '%', 20, null], ['humidity', '%', 60, null], ['visibility', 'm', 25000, null], ['aerosolOpticalDepth550', '1', .1, null], ['shortwaveRadiation', 'W/m2', 500, null], ['directRadiationHorizontal', 'W/m2', 400, null], ['diffuseRadiation', 'W/m2', 100, null], ['cloudCoverPressure', '%', 15, 850], ['geopotentialHeight', 'm', 1500, 850], ['cloudCoverPressure', '%', 30, 500], ['geopotentialHeight', 'm', 5500, 500]];
    const series: EvidenceSeries[] = fields.map(([field, unit, value, pressureHpa]) => {
        const interval = field === 'precipitation' || unit === 'W/m2';
        return {
            id: `synthetic:${field}:${pressureHpa ?? 'surface'}`, sourceId: field === 'aerosolOpticalDepth550' ? 'synthetic-cams' : 'synthetic-gfs', provider: 'synthetic', dataset: 'Synthetic generation regression only', model: 'synthetic', upstreamLineage: ['synthetic'], field, pressureHpa, unit, rawUnit: unit, pointId: 'local',
            grid: {
                requested: {
                    latitude: target.latitude, longitude: target.longitude
                }, responseReference: {
                    latitude: target.latitude, longitude: target.longitude
                }, nativeResolutionDegrees: .25, nativeCell: null, nativeCellStatus: 'unavailable', selection: 'nearest', elevationM: 10
            }, issuedAt: null, runIdentity: 'latest-composite', fetchedAt: iso(6), checkedAt: iso(6), nativeStepSeconds: 3600, outputStepSeconds: 3600,
            temporalSemantics: field === 'precipitation' ? 'preceding-hour-sum' : unit === 'W/m2' ? 'preceding-hour-mean' : 'instant', derivation: {
                status: 'native', method: null, inputFields: [], references: ['https://example.org/synthetic']
            }, attributionUrl: 'https://example.org/synthetic', notes: ['Explicit synthetic regression.'],
            samples: Array.from({
                length: 24
            }, (_, i) => ({
                validTime: iso(i + Number(interval)), validRange: interval ? {
                    start: iso(i), end: iso(i + 1)
                } : null, value, state: 'ok' as const, reasonCode: null
            }))
        };
    });
    const requestedRange = {
        start: iso(0), end: iso(24)
    };
    const evidence: WeatherEvidence = {
        schemaVersion: 'weather-evidence-v1', id, target, requestedRange, samplingPlan: {
            id: 'synthetic-local', version: '1', points: [{
                    id: 'local', latitude: target.latitude, longitude: target.longitude
                }], pressureLevelsHpa: [850, 500]
        }, series, actualCoverage: evidenceCoverage(series, requestedRange), comparisons: [], failures: []
    };
    return {
        evidence, solar: calculateSolarEvents(target.localDate, target), now: iso(8), pointId: 'local', configVersion: 1, requestId: id,
        sunsetParameters: {
            ...structuredClone(DEFAULT_PHYSICAL_SUNSET_PARAMETERS), parameterVersion: 'synthetic-journal-physics-v1', pressureLevelsHpa: [850, 500], azimuthStepDegrees: 90, elevationEdgesDegrees: [0, 30, 90], geometryStepMinutes: 15, beforeSunsetMinutes: 15, afterSunsetMinutes: 15
        }
    };
}
export function fixtureKnowledge(entries: KnowledgeEvidence[]): KnowledgeGateway {
    const version = 'fixture-keywords-v1';
    return {
        retriever: {
            version,
            async retrieve({context, terms}, limit) {
                return {retrieverVersion: version, candidates: rankKnowledge(entries, context, terms, limit)
                    .map((entry, index) => ({...evidenceReference(entry), rank: index + 1}))};
            },
        },
        authority: {
            async corpusIdentity() {
                return digest([...new Set(entries.map(entry => `${entry.source.id}:${entry.source.version}`))].sort());
            },
            async read(references) {
                return references.map(reference => {
                    const evidence = entries.find(entry => referenceKey(evidenceReference(entry)) === referenceKey(reference));
                    return evidence ? {reference, evidence} : {reference, rejected: 'unknown-reference'};
                });
            },
            assert: async () => {},
        },
    };
}
export const syntheticKnowledge = fixtureKnowledge(corpus.chunks.map(c => ({...c, source: corpus.source})) as KnowledgeEvidence[]);
export const emptyKnowledge = fixtureKnowledge([]);
export const fixtureModelProfile = {provider: 'codex-subscription'} as const;

export function analysisReply(goals: CompactAIAnalysisWire['goals'][number]['goal'][]): CompactAIAnalysisWire {
    return {
        editionAngle: '沿全天光线变化安排主体与环境的关系。',
        goals: goals.map(goal => ({
            goal, physicalLevel: null, imageLevel: 3, reason: '沿明暗分界取出单独的主体轮廓。', knowledgeKeys: [],
        })),
        preferredWindowIds: [], windowNotes: [],
        sunset: {physicalLevel: null, reason: '沿本期的云层与光路安排傍晚的取景。', knowledgeKeys: []},
    };
}

export function editorialReply(request: SiteModelRequest) {
    return Object.fromEntries(request.allowedWriteKeys.map(key => [key, {
        short: '沿窗光整理画面的明暗。',
        full: '先用宽画幅交代主体的位置，再缩小取景范围，沿光线较亮的一边取一张细节。',
        knowledgeKeys: [] as string[],
    }]));
}

export function outputFor(request: SiteModelRequest) {
    if (request.purpose === 'v2-analysis') {
        const text = request.prompt?.user.split('结构示例')[0] ?? '';
        const goals = [...text.matchAll(/^([a-z-]+) · [^\n]+\n(?:依据：[^\n]*\n)?可评价：W\d+/gm)]
            .map(match => match[1] as CompactAIAnalysisWire['goals'][number]['goal']);
        return analysisReply(goals);
    }
    return request.operation === 'review' ? {findings: []} : editorialReply(request);
}

export function syntheticModel(onCall?: (request: SiteModelRequest, count: number) => unknown | Promise<unknown>) {
    const calls: SiteModelRequest[] = [];
    const model = async (request: SiteModelRequest): Promise<SiteModelResult> => {
        calls.push(request);
        const override = await onCall?.(request, calls.length);
        const payload = JSON.stringify(override ?? outputFor(request));
        const {configVersion, requestId, purpose, promptVersion, operation, generationRunId} = request;
        return {
            configVersion, requestId, purpose, promptVersion, payload,
            writeScope: operation === 'review' ? {operation, allowedWriteKeys: []} : {operation, allowedWriteKeys: request.allowedWriteKeys},
            requested: {provider: 'codex-subscription', model: 'synthetic', effort: null},
            observed: {model: null, effort: null}, runtimeVersion: null, isolation: null,
            durationMs: 5, finishedAt: new Date().toISOString(),
            usage: {inputTokens: 25, cachedInputTokens: 12, outputTokens: 5, totalTokens: 30},
            receipt: {configVersion, requestId, operation, generationRunId, profileId: randomUUID(), profileRevision: 1,
                outputMode: null, dispatchState: 'dispatched', usageState: 'reported', dispatchWaitMs: 0,
                lockWaitMs: null, providerDurationMs: 5, httpStatus: null, retryAfterAt: null,
                finishReason: 'stop', responseBytes: Buffer.byteLength(payload), responseComplete: true},
        };
    };
    return {calls, model};
}

export async function fixtureEdition(input = generationFixture(), callModel = syntheticModel().model) {
    const [{prepareFoundationCheck}, {runJournalV2}, {MemoryJournalCheckpointStore}, {JOURNAL_V2_PROTOCOL}] = await Promise.all([
        import('../../../src/server/journal/runtime/preparation'),
        import('../../../src/server/journal/generation/v2/engine'),
        import('../../../src/server/journal/generation/v2/memory-store'),
        import('../../../src/server/journal/generation/v2/contracts'),
    ]);
    const {analysis} = prepareFoundationCheck(input);
    const result = await runJournalV2({
        identity: {
            jobId: randomUUID(), placeId: input.evidence.target.locationId, localDate: input.evidence.target.localDate,
            generationVersion: 1, evidenceId: input.evidence.id, configVersion: input.configVersion,
            knowledgeDigest: digest([]), protocolVersion: JOURNAL_V2_PROTOCOL,
        },
        models: analysis.models, knowledge: [], fusionParameters: input.fusionParameters,
        store: new MemoryJournalCheckpointStore(), model: fixtureModelProfile, callModel,
    });
    return {
        body: result.body, audit: result.audit, analysis: {
            ...analysis, ai: result.analysis, fusion: result.analysis.fusion, v2Audit: result.audit, calls: result.audit.usage.calls,
        },
    };
}
