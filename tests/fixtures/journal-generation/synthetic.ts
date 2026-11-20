import { z } from 'zod';
import { calculateSolarEvents } from '../../../src/domain/solar';
import { evidenceCoverage } from '../../../src/domain/normalization/evidence';
import type { WeatherEvidence, EvidenceSeries } from '../../../src/domain/schemas/evidence';
import { DEFAULT_PHYSICAL_SUNSET_PARAMETERS } from '../../../src/domain/photography/sunset-physics/parameters';
import type { JournalGenerationInput } from '../../../src/server/journal/generation/service';
import type { StructuredRequest, StructuredResult } from '../../../src/server/journal/model';
import corpus from '../../../src/content/knowledge/original-fieldcraft.v1.json';
import { evidenceReference, rankKnowledge, referenceKey } from '../../../src/server/workspace/knowledge';
import { digest } from '../../../src/server/journal/store/contracts';
import type { KnowledgeEvidence } from '../../../src/domain/workspace/knowledge';
import type { KnowledgeGateway } from '../../../src/server/journal/generation/knowledge';
import { AIAnalysisSchema, AIAnalysisWireSchema, CORRECTION_WIRE_VERSION, type AIAnalysis, type AIAnalysisWire, type ScopedAIAnalysisWire } from '../../../src/server/journal/generation/contracts';
import type { scopedQuantityCatalog } from '../../../src/server/journal/generation/scoped-quantities';
import { SiteModelError } from '../../../src/server/journal/model';
import type { RepairIssue } from '../../../src/server/journal/generation/correction';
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
export function outputFor(request: StructuredRequest<unknown>): unknown {
    const input = request.input as Record<string, unknown>;
    if (request.purpose === 'journal-analysis') {
        const os = input.opportunities as {
            id: string;
            level: number;
            evidenceIds: string[];
        }[], ws = input.windows as {
            id: string;
            qualification: string;
            short: boolean;
            status: string;
        }[];
        return {
            schemaVersion: 'journal-ai-analysis-v1', opportunities: os.map(o => ({
                id: o.id, physicalLevel: o.level, imageLevel: Math.min(5, o.level + .8), reason: '先整理主体轮廓，再移动机位拉开前后层次。', evidenceIds: o.evidenceIds, factIds: [o.id], knowledgeKeys: [], factors: [{
                        kind: 'composition', effect: 'boost', factIds: [o.id]
                    }]
            })),
            sunset: {
                physicalLevel: null, reason: '保留完整画幅，同时准备近景与背景的组合。', evidenceIds: [], factIds: ['sunset'], knowledgeKeys: [], factors: [{
                        kind: 'missing', effect: 'neutral', factIds: ['sunset']
                    }]
            }, preferredWindowIds: ws.filter(w => w.qualification === 'eligible' && !w.short && w.status !== 'past').slice(0, 1).map(w => w.id),
            tradeoffs: ws.map(w => ({
                windowId: w.id, factIds: [w.id], reason: '按该段资格安排拍摄，先选主体再整理边缘。'
            }))
        };
    }
    return {
        sections: (input.sectionPlan as {
            id: string;
            factIds: string[];
        }[]).map((p, i) => ({
            id: p.id, short: `${p.id === 'headline' ? '把日常装进画面' : '先选主体，再整理画面'}。`, full: `${['移动机位', '降低视角', '靠近主体', '留出边缘', '整理轮廓', '检查背景'][i % 6]}，让前后景各自留出间隔。${i % 2 ? '拍下完整画幅，再补一张细节。' : '用横竖画幅比较主体与背景的关系。'}先看${({
                advice: '主体与环境的关系', light: '受光方向', composition: '画面边缘', operation: '对焦位置', film: '色彩组织', alternative: '室内安排'
            } as Record<string, string>)[p.id.split(':')[1]] ?? '主要轮廓'}，再完成取景。`, knowledgeKeys: []
        }))
    };
}
export function repairInput(request: StructuredRequest<unknown>) {
    return request.input as {
        draftDigest: string;
        blocks: {
            blockId: string;
            kind: string;
            originals: {index: number | null; value: unknown}[];
            issues: RepairIssue[];
        }[];
        source: unknown;
    };
}
export function patchFor(request: StructuredRequest<unknown>, edit: (block: ReturnType<typeof repairInput>['blocks'][number]) => unknown) {
    const {draftDigest, blocks} = repairInput(request);
    return {
        schemaVersion: request.purpose === 'journal-analysis' ? CORRECTION_WIRE_VERSION.analysis : CORRECTION_WIRE_VERSION.editorial,
        draftDigest,
        patches: Object.fromEntries(blocks.map(block => {
            if (block.kind === 'discard') return [block.blockId, null];
            const value = edit(block);
            if (block.kind === 'window' || block.kind === 'opportunity' || block.kind === 'section') {
                const body = {...value as Record<string, unknown>};
                delete body[block.kind === 'window' ? 'windowId' : 'id'];
                return [block.blockId, body];
            }
            return [block.blockId, value];
        })) as Record<string, unknown>,
    };
}
export function syntheticModel(onCall?: (r: StructuredRequest<unknown>, count: number) => unknown | Promise<unknown>) {
    const calls: StructuredRequest<unknown>[] = [];
    const model = async <T>(r: StructuredRequest<T>): Promise<StructuredResult<T>> => {
        calls.push(r as StructuredRequest<unknown>);
        const override = await onCall?.(r as StructuredRequest<unknown>, calls.length);
        const authored=override ?? outputFor(r as StructuredRequest<unknown>);
        // Older fixture callbacks author canonical prose or v2 selectors. Adapt
        // them inside the test provider, never through the production boundary.
        const legacy=r.purpose==='journal-analysis'?AIAnalysisSchema.safeParse(authored):null;
        const candidate = legacy?.success ? wireFor(legacy.data) : authored;
        const typed = r.purpose === 'journal-analysis' && Object.hasOwn(r.input as object, 'references')
            ? AIAnalysisWireSchema.safeParse(candidate) : null;
        const value = typed?.success ? scopedFixtureWire(typed.data, r.input) : candidate;
        const parsed = r.outputSchema.safeParse(value);
        if (!parsed.success) {
            r.onSchemaRejected?.(value);
            throw new SiteModelError('SITE_MODEL_INVALID_OUTPUT');
        }
        const output = parsed.data;
        return {
            output, configVersion: r.configVersion, requestId: r.requestId, purpose: r.purpose, promptVersion: r.promptVersion, requested: {
                provider: 'codex-subscription', model: 'synthetic-model', effort: 'max'
            }, observed: {
                model: null, effort: null
            }, runtimeVersion: 'synthetic-runtime', usage: {
                inputTokens: 10, outputTokens: 20, totalTokens: 30, cachedInputTokens: null
            }, durationMs: 5, finishedAt: '2026-11-17T00:00:00Z', isolation: null
        };
    };
    return {
        model, calls
    };
}
export function wireFor(analysis: AIAnalysis): AIAnalysisWire {
    const value = {...analysis};
    delete value.quantityProtocol;
    delete value.referenceVersion;
    const reason=(explanation:string)=>[{quantities:[],explanation}];
    return {...value,schemaVersion:'journal-ai-analysis-v2',opportunities:value.opportunities.map(o=>({...o,reason:reason(o.reason)})),sunset:{...value.sunset,reason:reason(value.sunset.reason)},tradeoffs:value.tradeoffs.map(({windowId, factIds, reason: prose})=>({windowId,factIds,reason:reason(prose)}))};
}
export function scopedFixtureWire(wire: AIAnalysisWire, input: unknown): ScopedAIAnalysisWire {
    const {references} = input as {references: ReturnType<typeof scopedQuantityCatalog>['prompt']};
    const reason = (blocks: AIAnalysisWire['sunset']['reason']) => blocks.map(block => ({
        explanation: block.explanation,
        quantities: block.quantities.map(({ref, display}) => {
            for (const [group, [owner, choices]] of references.scalars.entries()) {
                if (owner !== ref.id) continue;
                const choice = choices.findIndex(([field]) =>
                    references.fields[field][0] === ref.kind && references.fields[field][1] === ref.path.join('.'));
                if (choice >= 0) return {id: `q${group}.${choice}`, display};
            }
            throw new Error(`TEST_QUANTITY_CHOICE_UNAVAILABLE:${JSON.stringify(ref)}`);
        }),
    }));
    return {
        ...wire, schemaVersion: 'journal-ai-analysis-v3' as const,
        opportunities: wire.opportunities.map(item => ({...item, reason: reason(item.reason)})),
        sunset: {...wire.sunset, reason: reason(wire.sunset.reason)},
        tradeoffs: wire.tradeoffs.map(item => ({...item, reason: reason(item.reason), evidenceIds: [], knowledgeKeys: []})),
    };
}
export { z };
