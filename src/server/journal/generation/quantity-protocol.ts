import { createHash } from 'node:crypto';
import { z } from 'zod';
import { AIAnalysisSchema, type AIAnalysis, type AIAnalysisWire, type ModelArtifact } from './contracts';
import { type BoundQuantity, type QuantityReference, type QuantityRequest, type QuantitySnapshot, type QuantityAssertion, type ReasonBinding, type WireReason, BlockQuantityProtocolSchema, QuantityProtocolSchema, QuantitySnapshotSchema, QuantityUnitError } from './quantity-contracts';
import { factualQuantityFindings } from './quantity-phrases';
import { componentQuantities, convertedQuantity, quantitySupported, quantityUnitOptions, quantityUnitCatalog, type QuantityClaim } from './quantities';
import { evidenceGroupApplies, type SupportIndex } from './evidence';
import { PHOTOGRAPHY_GOAL_UNITS } from '../../../domain/photography/evidence-units';
import { readingRange } from '../../../domain/photography/evidence-sampling';
import { factsFor, rangeText, clock } from '../../../content/journal';
import type { EvidenceRange } from '../../../domain/photography/evidence-types';
import { digest } from '../store/contracts';
export const quantityDigest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const same = (a: unknown, b: unknown) => quantityDigest(a) === quantityDigest(b);
const overlap = (a: EvidenceRange, b: EvidenceRange) => Date.parse(a.start) < Date.parse(b.end) && Date.parse(a.end) > Date.parse(b.start);
const covers = (a: EvidenceRange, b: EvidenceRange) => Date.parse(a.start) <= Date.parse(b.start) && Date.parse(a.end) >= Date.parse(b.end);
const fail = (code: string): never => { throw new Error(`quantity-${code}`); };
type Scope = ReasonBinding['scope'];
export type QuantityContext = {
    scope: Scope;
    ranges: EvidenceRange[];
    factIds: string[];
    evidenceIds: string[];
    availableEvidence?: Set<string>;
};
type Resolved = {
    snapshot: QuantitySnapshot;
    label: string;
    scopeLabel: string;
};
const fields: Record<string, [
    string,
    string
]> = {
    temperature: ['气温', '°C'],
    humidity: ['相对湿度', '%'],
    cloudTotal: ['总云量', '%'],
    visibility: ['能见度', 'm'],
    windSpeed: ['风速', 'm/s'],
    windGust: ['阵风', 'm/s'],
    precipitation: ['原生区间降水量', 'mm'],
    hourlyPrecipitation: ['小时降水量', 'mm'],
    shortwaveRadiation: ['总短波辐射', 'W/m2'],
    directRadiationHorizontal: ['水平直射辐射', 'W/m2'],
    diffuseRadiation: ['散射辐射', 'W/m2'],
    aerosolOpticalDepth550: ['550纳米整柱AOD', '1'],
    directFraction: ['水平直射占直散射合量', '%'],
    lowCloud: ['低层最大云覆盖', '%'],
    effectiveCloud: ['有效云覆盖', '%'],
    solarAltitude: ['太阳高度', 'deg'],
    solarAzimuth: ['太阳方位', 'deg'],
    cloudCoverPressure: ['压力层云覆盖', '%'],
    geopotentialHeight: ['位势高度', 'm'],
    weatherCode: ['天气代码', 'wmo code'],
    referenceAqi: ['参考空气质量指数', PHOTOGRAPHY_GOAL_UNITS.referenceAqi],
};
const sunsetFields: Record<string, [
    string,
    string
]> = {
    level: ['模型等级', 'level'],
    score: ['模型得分', '1'],
    frameScore: ['峰值所在帧得分', '1'],
    coverageFraction: ['数据覆盖比例', '1'],
    meanScoreLowerBound: ['平均得分已知下界', '1'],
    knownScoreLowerBound: ['得分已知下界', '1'],
    colouredAreaMinutes: ['着色面积时间', 'sky-fraction*min'],
    activeMinutes: ['满足着色条件的持续时间', 'min'],
    persistenceFactor: ['持续性系数', '1'],
    skyFraction: ['着色天空比例', '1'],
    solidAngleSr: ['着色立体角', 'sr'],
    azimuthRange: ['方位边界', 'deg'],
    elevationRange: ['天空仰角边界', 'deg'],
    pressureHpa: ['峰值气压', 'hPa'],
    remainingMinutes: ['剩余时长', 'min'],
    remainingLevel: ['剩余模型等级', 'level'],
};
const opportunityUnit = 'level', solarUnit = 'clock';
const windowFields: Record<string, [string, string]> = {
    duration: ['窗口总时长', 'min'], remainingDuration: ['窗口剩余时长', 'min'],
    start: ['窗口开始', 'clock'], end: ['窗口结束', 'clock'],
    remainingStart: ['剩余窗口开始', 'clock'], remainingEnd: ['剩余窗口结束', 'clock']
};
const sunsetClockFields: Record<string, [string, string]> = {
    at: ['峰值时刻', 'clock'], start: ['评价边界时刻', 'clock'], end: ['评价边界时刻', 'clock']
};
const unitGuidance = (unit: string) => ({canonicalUnit: unit, allowedUnits: quantityUnitOptions(unit)});
const fieldUnitGuidance = (definitions: Record<string, [string, string]>) => Object.fromEntries(
    Object.entries(definitions).map(([field, [, unit]]) => [field, unitGuidance(unit)])
);
const allowedQuantityProse = ['一张', '一段', '一侧', '两侧', '一处', '一道', '一片', '一个', '一种', '一次', '一组', '一条', '一点', '统一', '一致', '一样', '一起', '一同', '第一眼', '进一步'];
const quantityNumerals = '零〇一二两三四五六七八九十百千万亿半';
const forbiddenQuantityProse = `[0-9${quantityNumerals}]|百分之|翻倍|倍数|几成|数成|刻钟|分钟|小时|点钟|级别为`;
// Keep the provider constraint linear and leave phrase-aware normalization
// and all quantity semantics to the full validator after merging.
const repairExcludedNumerals = [...quantityNumerals].filter(char => !allowedQuantityProse.some(phrase => phrase.includes(char))).join('');
export const repairQuantityExplanationPattern = new RegExp(`^[^0-9０-９${repairExcludedNumerals}]*$`, 'u');
/** Compact path contract; values stay in the existing summary dictionaries. */
export const QUANTITY_INPUT_CONTRACT = Object.freeze({
    version: 'journal-quantity-protocol-v1',
    reference: {
        kind: 'component|weather|opportunity|window|sunset|solar|comparison',
        id: 'original fact/support ID',
        path: 'exact path below'
    },
    component: {
        id: 'light:N fact',
        path: '[field]',
        fields: fieldUnitGuidance(fields),
        unitSource: 'canonical field units; selected native sample or published program value retains its own unit (e.g. visibility m or km); use allowedUnits'
    },
    weather: {
        id: 'sN support or original series ID',
        path: '[sampleIndex, statistic]',
        sampleIndex: 'index in the supplied weather row.samples, with its timeVector',
        statistic: 'value for observer; min|max|mean for spatial',
        canonicalUnit: 'summary.weather row.unit (same for value/min/max/mean); allowedUnits = units[canonicalUnit], or [canonicalUnit] if absent'
    },
    opportunity: {
        id: 'opportunity fact',
        path: '[level]',
        fields: {level: unitGuidance(opportunityUnit)}
    },
    window: {
        id: 'window fact',
        path: '[duration|remainingDuration|start|end|remainingStart|remainingEnd]',
        fields: fieldUnitGuidance(windowFields)
    },
    sunset: {
        id: 'sunset',
        path: '[overall|peak,...] or [sequence,index,...] or [windows,index,...]',
        fields: fieldUnitGuidance({...sunsetFields, ...sunsetClockFields}),
        summaryMapping: 'sequence[index] = physical.frames[index]; coverageFraction = frame.coverage; directions use directionIndices into directionIndex: [azimuthRange,score,coverageFraction,cells]; cell tuple = [elevationRange,state,score,knownScoreLowerBound]; extent IDs resolve in extentIndex',
        geometry: 'extent/remainingExtent sectors[index].azimuthRange/elevationRange[0|1]; sequence[index].directions[index].cells[index]',
        clock: 'peak.at and range.start/end'
    },
    solar: {
        id: 'solar',
        path: 'sunrise|sunset or morningBlue/morningGolden/eveningGolden/eveningBlue.start/end; occurrences permits an explicit index',
        ...unitGuidance(solarUnit)
    },
    comparison: {
        id: 'comparison:N',
        path: '[difference|threshold]',
        canonicalUnit: 'unit of referenced comparison.evidenceIds source weather row; both paths use the same unit; allowedUnits = units[canonicalUnit], or [canonicalUnit] if absent'
    },
    display: {
        unit: 'exact canonicalUnit or one of its allowedUnits; strings are case-sensitive protocol tokens (deg, not °); rendering supplies human-readable symbols',
        precision: '0..6',
        mode: 'exact|approximate|lt|lte|gt|gte',
        threshold: 'null for exact/approximate; finite number for bounds'
    },
    units: quantityUnitCatalog([...Object.values(fields), ...Object.values(sunsetFields), ...Object.values(windowFields), ...Object.values(sunsetClockFields)].map(([, unit]) => unit)),
    explanation: '8–120 characters of qualitative causal photography analysis; all quantities and clock assertions use references',
    proseLiteralPolicy: {
        normalization: 'NFKC',
        removeExactPhrases: allowedQuantityProse,
        rejectRemainingPattern: forbiddenQuantityProse,
        instruction: 'This list is exhaustive. Every remaining match is invalid even inside an idiom. Rephrase qualitatively without a forbidden literal or use a typed quantity.'
    },
});

function contextFor(analysis: AIAnalysis | AIAnalysisWire, scope: Scope, models: ModelArtifact): QuantityContext {
    if (scope.kind === 'sunset')
        return {
            scope,
            ranges: models.sunset.evaluationRanges,
            factIds: [...analysis.sunset.factIds, ...analysis.sunset.factors.flatMap(f => f.factIds)],
            evidenceIds: analysis.sunset.evidenceIds
        };
    if (scope.kind === 'opportunity') {
        const item = analysis.opportunities.find(o => o.id === scope.id);
        if (!item)
            return fail('scope-reference');
        return {
            scope,
            ranges: models.photography.windows.filter(w => w.opportunityId === scope.id).map(w => w.range),
            factIds: [...item.factIds, ...item.factors.flatMap(f => f.factIds)],
            evidenceIds: item.evidenceIds
        };
    }
    const item = analysis.tradeoffs.find(t => t.windowId === scope.id), window = models.photography.windows.find(w => w.id === scope.id);
    if (!item || !window)
        return fail('scope-reference');
    return {
        scope,
        ranges: [window.range],
        factIds: item.factIds,
        evidenceIds: 'evidenceIds' in item && Array.isArray(item.evidenceIds) ? item.evidenceIds : []
    };
}

type WeatherSeries = ModelArtifact['evidence']['series'][number];
function seriesIdentity(models: ModelArtifact, id: string, indexed?: WeatherSeries) {
    const series = indexed ?? models.evidence.series.find(s => s.id === id);
    if (!series)
        return fail('reference-unresolved');
    const point = models.evidence.samplingPlan.points.find(p => p.id === series.pointId);
    return {
        source: series.sourceId,
        provider: series.provider,
        dataset: series.dataset,
        model: series.model,
        point,
        field: series.field,
        pressure: series.pressureHpa,
        unit: series.unit,
        statistic: series.temporalSemantics,
        nativeStep: series.nativeStepSeconds,
        outputStep: series.outputStepSeconds,
        derivation: series.derivation
    };
}

function snapshot(models: ModelArtifact, field: string, value: number, unit: string, precision: number | null, ranges: EvidenceRange[], evidenceIds: string[], identity: unknown, provenance: unknown, semanticRanges = ranges): QuantitySnapshot {
    if (!Number.isFinite(value) || !ranges.length)
        return fail('unavailable');
    return QuantitySnapshotSchema.parse({
        field,
        value,
        unit,
        precision,
        ranges,
        evidenceIds,
        semanticIdentity: JSON.parse(JSON.stringify({
            identity,
            point: models.evidence.samplingPlan.points.find(p => p.id === models.sunset.input.pointId),
            ranges: [...semanticRanges].sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || Date.parse(a.end) - Date.parse(b.end))
        })) as z.infer<ReturnType<typeof z.json>>,
        provenance: JSON.parse(JSON.stringify(provenance)) as z.infer<ReturnType<typeof z.json>>
    });
}
const sortedIdentities = (models: ModelArtifact, ids: string[]) => ids.map(id => seriesIdentity(models, id)).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
// Exactly the ordering used by summarizeModels weather entries, including the
// original ISO spellings. The timeVector describes each displayed sample.
const weatherSampleKeys = (models: ModelArtifact, ids: string[]) => [...new Set(ids.flatMap(id => (models.evidence.series.find(s => s.id === id) ?? fail('reference-unresolved')).samples.map(s => JSON.stringify([s.validTime, s.validRange]))))].sort((a, b) => a.localeCompare(b));

function getPath(value: unknown, path: QuantityReference['path']): unknown {
    for (const part of path) {
        if (typeof part === 'string' && ['__proto__', 'constructor', 'prototype'].includes(part))
            return fail('path');
        if (value === null || typeof value !== 'object' || !Object.hasOwn(value, part))
            return fail('path');
        value = (value as Record<string | number, unknown>)[part];
    }
    return value;
}

function assertRange(ranges: EvidenceRange[], context: QuantityContext) {
    if (!ranges.length || ranges.some(range => !context.ranges.some(scope => overlap(range, scope))))
        fail('range');
}

export function quantityEvidenceForScope(
    models: ModelArtifact, support: SupportIndex, context: QuantityContext,
    facts: Iterable<ReturnType<typeof factsFor>[number]> = factsFor(models),
    physical = new Set(models.sunset.evidenceIds),
) {
    const allowed = new Set(context.evidenceIds.flatMap(id => support[id] ?? [id]));
    for (const fact of facts)
        if (context.factIds.includes(fact.id))
            for (const id of fact.evidenceIds) allowed.add(id);
    if (context.scope.kind === 'sunset')
        for (const id of allowed)
            if (!physical.has(id)) allowed.delete(id);
    return allowed;
}
const allowedEvidence = (models: ModelArtifact, support: SupportIndex, context: QuantityContext) =>
    context.availableEvidence ?? quantityEvidenceForScope(models, support, context);

const weatherKey = (sample: WeatherSeries['samples'][number]) => JSON.stringify([sample.validTime, sample.validRange]);
function weatherMembers(models: ModelArtifact, rows: WeatherSeries[]) {
    // Spatial groups differ only by point coordinates. Check the same identity
    // for both catalog availability and the selected assertion.
    const metadata = rows.map(row => {
        const identity = seriesIdentity(models, row.id, row);
        delete identity.point;
        return quantityDigest(identity);
    });
    if (metadata.some(identity => identity !== metadata[0])) return fail('ambiguous-source');
    return rows.map(row => {
        const samples = new Map<string, WeatherSeries['samples'][number]>();
        for (const sample of row.samples) {
            const key = weatherKey(sample);
            if (!samples.has(key)) samples.set(key, sample);
        }
        return {row, samples};
    });
}
function weatherReading(members: ReturnType<typeof weatherMembers>, key: string) {
    const samples = members.map(({row, samples}) => ({row, sample: samples.get(key)}));
    if (samples.some(v => !v.sample)) return fail('unavailable');
    const ranges = samples.map(({row, sample}) => readingRange(row, sample!) ?? fail('unavailable'));
    if (!ranges.every(range => range.start === ranges[0].start && range.end === ranges[0].end))
        return fail('ambiguous-source');
    const values = samples.flatMap(v => v.sample!.value === null ? [] : [v.sample!.value]);
    if (!values.length) return fail('unavailable');
    return { samples, range: ranges[0], values };
}

export function weatherQuantityRanges(models: ModelArtifact, support: SupportIndex, groups: Iterable<string>) {
    const series = new Map(models.evidence.series.map(row => [row.id, row]));
    return new Map([...groups].flatMap(id => {
        const rows = support[id].map(id => series.get(id) ?? fail('reference-unresolved'));
        let members;
        try { members = weatherMembers(models, rows); }
        catch { return []; }
        const keys = [...new Set(members.flatMap(({samples}) => [...samples.keys()]))].sort((a, b) => a.localeCompare(b));
        const ranges = keys.map(key => {
            try { return weatherReading(members, key).range; }
            catch { return null; }
        });
        return [[id, ranges] as const];
    }));
}
function resolveWeather(ref: QuantityReference, models: ModelArtifact, support: SupportIndex, context: QuantityContext): Resolved {
    const ids = models.evidence.series.some(s => s.id === ref.id) ? [ref.id] : support[ref.id];
    if (!ids?.length) return fail('reference-unresolved');
    const rows = ids.map(id => models.evidence.series.find(s => s.id === id) ?? fail('reference-unresolved'));
    const [index, statistic] = ref.path;
    if (ref.path.length !== 2 || typeof index !== 'number' || !['value', 'min', 'max', 'mean'].includes(String(statistic)))
        return fail('path');
    const members = weatherMembers(models, rows);
    const spatial = rows.some(row => row.pointId !== models.sunset.input.pointId);
    if (spatial && context.scope.kind !== 'sunset' || statistic === 'value' && rows.length !== 1 || !spatial && statistic !== 'value')
        return fail('statistic');
    const allowed = allowedEvidence(models, support, context);
    if (!evidenceGroupApplies(models, ids, context.ranges, context.scope.kind === 'sunset', allowed))
        return fail('evidence-scope');
    const keys = weatherSampleKeys(models, ids);
    const key = keys[index];
    if (!key)
        return fail('path');
    const {samples, range, values} = weatherReading(members, key);
    assertRange([range], context);
    const value = statistic === 'min' ? Math.min(...values) : statistic === 'max' ? Math.max(...values) : statistic === 'mean' ? values.reduce((a, b) => a + b, 0) / values.length : values[0];
    const row = rows[0], label = fields[row.field]?.[0] ?? row.field;
    const identity = {
        kind: 'weather',
        members: sortedIdentities(models, ids),
        sample: JSON.parse(key),
        statistic
    };
    return {
        snapshot: snapshot(models, row.field, value, row.unit, null, [range], ids, identity, samples.map(({ row, sample }) => ({
            id: row.id,
            issuedAt: row.issuedAt,
            runIdentity: row.runIdentity,
            state: sample!.state,
            value: sample!.value,
            validTime: sample!.validTime,
            validRange: sample!.validRange
        }))),
        label: `${row.pressureHpa === null ? '' : `${row.pressureHpa}百帕层`}${label}${spatial ? ({
            min: '空间最小值',
            max: '空间最大值',
            mean: '空间平均值'
        } as Record<string, string>)[String(statistic)] : ''}`,
        scopeLabel: `${rangeText(range)}原生预报区间`
    };
}
/** Resolve finite, named model paths. No arbitrary JSON leaf becomes a claim. */

export function resolveQuantity(ref: QuantityReference, models: ModelArtifact, support: SupportIndex, context: QuantityContext, readComponent = componentQuantities): Resolved {
    if (ref.kind === 'weather')
        return resolveWeather(ref, models, support, context);
    if (ref.kind === 'comparison') {
        const id = support[ref.id]?.[0] ?? ref.id, comparison = models.evidence.comparisons.find(c => c.id === id);
        if (!comparison || ref.path.length !== 1 || !['difference', 'threshold'].includes(String(ref.path[0])))
            return fail('path');
        const rows = models.evidence.series.filter(s => comparison.evidenceIds.includes(s.id));
        if (!rows.length || !evidenceGroupApplies(models, comparison.evidenceIds, context.ranges, context.scope.kind === 'sunset', allowedEvidence(models, support, context)))
            return fail('evidence-scope');
        const range = comparison.validRange ?? {
            start: comparison.validTime,
            end: new Date(Date.parse(comparison.validTime) + 1).toISOString()
        };
        assertRange([range], context);
        const field = String(ref.path[0]), value = comparison[field as 'difference' | 'threshold'];
        if (value === null)
            return fail('unavailable');
        return {
            snapshot: snapshot(models, `comparison.${field}`, value, rows[0].unit, null, [range], comparison.evidenceIds, {
                kind: 'comparison',
                field: comparison.field,
                path: ref.path,
                members: sortedIdentities(models, comparison.evidenceIds)
            }, comparison),
            label: `${fields[comparison.field]?.[0] ?? comparison.field}来源${field === 'difference' ? '差值' : '分歧阈值'}`,
            scopeLabel: rangeText(range)
        };
    }
    if (!context.factIds.includes(ref.id))
        return fail('fact-reference');
    if (ref.kind === 'component') {
        const index = /^light:(\d+)$/u.exec(ref.id)?.[1], component = index === undefined ? undefined : models.photography.components[Number(index)];
        const field = String(ref.path[0]);
        if (!component || ref.path.length !== 1 || !fields[field])
            return fail('path');
        assertRange([component.range], context);
        const quantities = readComponent(models, component).filter(q => q.field === field);
        // Prefer the exact selected ratio, then a single native support value.
        const preferred = quantities.filter(q => q.origin === 'ratio');
        const published = quantities.filter(q => q.origin === 'program');
        const samples = quantities.filter(q => q.origin === 'sample' && q.evidenceIds.every(id => component.evidenceIds.includes(id)));
        const matching = samples.filter(sample => !published.length || published.some(q => quantitySupported({
            field: q.field,
            value: q.value,
            unit: q.unit,
            approximate: true,
            exact: false,
            digits: Math.max(0, -Math.log10(q.precision ?? 1)),
            comparison: 'eq',
            index: 0
        }, [sample])));
        const uniqueNative = matching.length && matching.every(q => q.value === matching[0].value && q.unit === matching[0].unit) ? matching : [];
        const candidates = preferred.length ? preferred : uniqueNative.length ? uniqueNative : published.length ? published : samples;
        if (!candidates.length)
            return fail('unavailable');
        if (!candidates.every(q => q.value === candidates[0].value && q.unit === candidates[0].unit && q.precision === candidates[0].precision))
            return fail('ambiguous-source');
        const q = candidates[0];
        const identities = sortedIdentities(models, q.evidenceIds);
        return {
            snapshot: snapshot(models, field, q.value, q.unit, q.precision, [component.range], q.evidenceIds, {
                kind: 'component',
                field,
                range: component.range,
                statistic: q.nativeStatistic,
                members: identities,
                denominator: q.denominator ? {
                    fields: q.denominator.fields,
                    unit: q.denominator.unit,
                    range: q.denominator.range
                } : null
            }, {
                quantity: q,
                samples: q.evidenceIds.map(id => {
                    const s = models.evidence.series.find(s => s.id === id)!;
                    return {
                        id,
                        issuedAt: s.issuedAt,
                        runIdentity: s.runIdentity,
                        samples: s.samples.filter(sample => {
                            const r = readingRange(s, sample);
                            return r && covers(r, component.range);
                        })
                    };
                })
            }),
            label: fields[field][0],
            scopeLabel: rangeText(component.range)
        };
    }
    if (ref.kind === 'opportunity') {
        const opportunity = models.photography.opportunities.find(o => o.id === ref.id);
        if (!opportunity || ref.path.length !== 1 || ref.path[0] !== 'level' || context.scope.kind === 'opportunity' && context.scope.id !== ref.id)
            return fail('path');
        const ranges = models.photography.windows.filter(w => w.opportunityId === ref.id).map(w => w.range);
        assertRange(ranges, context);
        return {
            snapshot: snapshot(models, 'level', opportunity.level, opportunityUnit, null, ranges, opportunity.evidenceIds, {
                kind: 'opportunity',
                id: ref.id,
                path: ref.path
            }, {
                modelVersion: models.photography.modelVersion,
                parameterVersion: models.photography.parameterVersion
            }),
            label: '模型机会等级',
            scopeLabel: ranges.map(rangeText).join('、')
        };
    }
    if (ref.kind === 'window') {
        const window = models.photography.windows.find(w => w.id === ref.id), field = String(ref.path[0]);
        if (!window || ref.path.length !== 1 || !Object.hasOwn(windowFields, field))
            return fail('path');
        if (context.scope.kind === 'tradeoff' && context.scope.id !== ref.id)
            return fail('scope-reference');
        if (context.scope.kind === 'opportunity' && context.scope.id !== window.opportunityId)
            return fail('scope-reference');
        const range = field.startsWith('remaining') ? window.remainingRange : window.range;
        if (!range)
            return fail('unavailable');
        assertRange([window.range], context);
        const duration = field.endsWith('Duration') || field === 'duration';
        const value = duration ? (Date.parse(range.end) - Date.parse(range.start)) / 60000 : Date.parse(field.endsWith('End') || field === 'end' ? range.end : range.start);
        return {
            snapshot: snapshot(models, field, value, windowFields[field][1], null, [range], window.evidenceIds, {
                kind: 'window',
                id: ref.id,
                field,
                opportunityId: window.opportunityId
            }, {
                range: window.range,
                remainingRange: window.remainingRange,
                assessedAt: models.photography.assessedAt
            }, [window.range]),
            label: windowFields[field][0],
            scopeLabel: rangeText(window.range)
        };
    }
    if (ref.kind === 'solar') {
        if (ref.id !== 'solar' || !/^(?:occurrences\.)?(?:sunrise|sunset|morningBlue|morningGolden|eveningGolden|eveningBlue)(?:\.\d+)?(?:\.(?:start|end))?$/u.test(ref.path.join('.')))
            return fail('path');
        const value = getPath(models.solar, ref.path);
        if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)))
            return fail('unavailable');
        return {
            snapshot: snapshot(models, `solar.${ref.path.join('.')}`, Date.parse(value), solarUnit, null, [models.evidence.requestedRange], [], {
                kind: 'solar',
                path: ref.path
            }, { solar: models.solar }),
            label: `太阳计算${({
                sunrise: '日出',
                sunset: '日落',
                morningBlue: '晨间蓝调',
                morningGolden: '晨间黄金时段',
                eveningGolden: '傍晚黄金时段',
                eveningBlue: '傍晚蓝调'
            } as Record<string, string>)[String(ref.path.find(p => typeof p === 'string' && p !== 'occurrences'))]}${ref.path.includes('start') ? '开始' : ref.path.includes('end') ? '结束' : ''}`,
            scopeLabel: '北京时间'
        };
    }
    if (ref.kind !== 'sunset' || ref.id !== 'sunset')
        return fail('path');
    const path = ref.path.join('.');
    const permitted = /^(?:(?:overall|peak)\.|sequence\.\d+\.|windows\.\d+\.)(?:(?:extent|remainingExtent)\.(?:sectors\.\d+\.)?|directions\.\d+\.(?:cells\.\d+\.)?)?(?:level|score|frameScore|coverageFraction|meanScoreLowerBound|knownScoreLowerBound|colouredAreaMinutes|activeMinutes|persistenceFactor|skyFraction|solidAngleSr|azimuthRange\.[01]|elevationRange\.[01]|pressureHpa|remainingMinutes|remainingLevel|at|range\.(?:start|end))$/u;
    if (!permitted.test(path))
        return fail('path');
    if (context.scope.kind !== 'sunset' && !['overall.level', 'peak.level'].includes(path))
        return fail('scope-reference');
    const raw = getPath(models.sunset, ref.path), isClock = typeof raw === 'string';
    const value = isClock ? Date.parse(raw) : raw;
    if (typeof value !== 'number' || !Number.isFinite(value))
        return fail('unavailable');
    const leaf = String(ref.path.at(typeof ref.path.at(-1) === 'number' ? -2 : -1));
    const definition = isClock ? sunsetClockFields[leaf] : sunsetFields[leaf];
    if (!definition)
        return fail('path');
    const ranges = ref.path[0] === 'sequence' ? [models.sunset.sequence[Number(ref.path[1])].range] : ref.path[0] === 'windows' ? [models.sunset.windows[Number(ref.path[1])].range] : models.sunset.evaluationRanges;
    assertRange(ranges, context);
    const field = path === 'overall.level' ? 'overallLevel' : path === 'peak.level' ? 'peakLevel' : leaf === 'activeMinutes' ? 'activeDuration' : leaf === 'colouredAreaMinutes' ? 'colouredAreaTime' : `sunset.${path}`;
    return {
        snapshot: snapshot(models, field, value, definition[1], null, ranges, ['sunset'], {
            kind: 'sunset',
            path: ref.path,
            modelVersion: models.sunset.modelVersion,
            parameterVersion: models.sunset.parameterVersion
        }, {
            inputHash: models.sunset.input.hash,
            evidenceIdsDigest: quantityDigest(models.sunset.evidenceIds),
            assessedAt: models.sunset.assessedAt
        }),
        label: `${ref.path[0] === 'overall' ? '整体' : ref.path[0] === 'peak' ? '局部峰值' : ref.path[0] === 'sequence' ? '评价帧' : '晚霞窗口'}${definition[0]}${typeof ref.path.at(-1) === 'number' ? (ref.path.at(-1) === 0 ? '起点' : '终点') : ''}`,
        scopeLabel: ranges.map(rangeText).join('、')
    };
}

function convert(snapshot: QuantitySnapshot, unit: string) {
    if (snapshot.unit === 'clock')
        return unit === 'clock' ? {
            value: snapshot.value,
            precision: null
        } : null;
    return convertedQuantity(snapshot, unit);
}

function assertionFor(request: QuantityRequest, source: QuantitySnapshot): QuantityAssertion {
    const { display } = request, converted = convert(source, display.unit);
    if (!converted)
        throw new QuantityUnitError({expectedUnit: source.unit, allowedUnits: quantityUnitOptions(source.unit)});
    const bound = ['lt', 'lte', 'gt', 'gte'].includes(display.mode);
    if (bound !== (display.threshold !== null))
        return fail('threshold');
    if (source.unit === 'clock' && (display.mode !== 'exact' || display.precision !== 0))
        return fail('clock-format');
    const requestedValue = bound ? display.threshold! : converted.value;
    const roundedValue = Math.round(requestedValue * 10 ** display.precision) / 10 ** display.precision;
    if (source.unit !== 'clock' && display.mode !== 'approximate' && Math.abs(requestedValue - roundedValue) > 1e-9)
        return fail('display-precision');
    const value = source.unit === 'clock' ? requestedValue : roundedValue;
    return {
        field: source.field,
        value,
        unit: display.unit,
        approximate: display.mode === 'approximate',
        exact: display.mode === 'exact',
        digits: display.precision,
        comparison: bound ? display.mode as QuantityAssertion['comparison'] : 'eq'
    };
}

function supportsAssertion(assertion: QuantityAssertion, source: QuantitySnapshot) {
    if (source.unit === 'clock')
        return assertion.unit === 'clock' && assertion.comparison === 'eq' && assertion.value === source.value;
    return quantitySupported({
        ...assertion,
        index: 0
    } as QuantityClaim, [
        {
            ...source,
            range: source.ranges[0],
            pointId: 'bound',
            origin: 'program',
            nativeStatistic: 'typed-reference'
        }
    ]);
}
const displayUnits: Record<string, string> = {
    m: '米',
    km: '公里',
    'm/s': '米/秒',
    'km/h': '公里/小时',
    min: '分钟',
    h: '小时',
    s: '秒',
    deg: '°',
    level: '级',
    'W/m2': '瓦/平方米',
    '°C': '℃',
    hPa: '百帕',
    'sky-fraction*min': '天空比例·分钟',
    sr: '球面度',
    '1': ''
};

function numberText(assertion: QuantityAssertion) {
    if (assertion.unit === 'clock')
        return clock(new Date(assertion.value).toISOString());
    const modifier = assertion.comparison === 'eq' ? (assertion.approximate ? '约' : '') : ({
        lt: '不足',
        lte: '至多',
        gt: '超过',
        gte: '至少'
    } as const)[assertion.comparison];
    return `${modifier}${assertion.value}${displayUnits[assertion.unit] ?? assertion.unit}`;
}

export type JournalProsePolicy = 'legacy' | 'block-publication';

export function freeQuantityExplanationIssues(text: string): string[] {
    // Fixed photography action counts are prose. Numerical conditions, clocks,
    // fractions, multipliers and Chinese numerical claims use typed references.
    const prose = text.normalize('NFKC').replace(new RegExp(allowedQuantityProse.join('|'), 'gu'), '');
    return new RegExp(forbiddenQuantityProse, 'u').test(prose) ? ['analysis-free-quantity'] : [];
}

const freeQuantity = ['analysis-free-quantity'];
type Explanation = ReasonBinding['blocks'][number];
type ProofSource = {quantity: BoundQuantity; current: QuantitySnapshot};
const otherScope = /(?:[上下另](?:一|二|两)?|[前后](?:一|二|两)|其他|其余|别的)个?(?:窗口|时段|小时|机会|地点|站点)|昨(?:天|日|晚)|明(?:天|日|早|晚)|后天|异地|外地|全[日天窗程]|各(?:地|时段|窗口)|全市|全区|实测|测得|观测到/u;
const mismatchedAggregate = (claim: QuantityClaim) => !!claim.localScope &&
    ['overallLevel', 'peakLevel', 'activeDuration', 'colouredAreaTime'].includes(claim.field);

function sameQuantitySource(sources: ProofSource[]) {
    return sources.length > 0 && sources.every(({quantity}) =>
        same(quantity.originalSupport.semanticIdentity, sources[0].quantity.originalSupport.semanticIdentity));
}

const proofRange = QuantitySnapshotSchema.shape.ranges.element;
const windowTime = z.object({range: proofRange, remainingRange: proofRange.nullable(), assessedAt: z.string()});
function wholeWindowRemains(snapshot: QuantitySnapshot) {
    const {data} = windowTime.safeParse(snapshot.provenance);
    return !!data?.remainingRange && same(data.range, data.remainingRange) &&
        Date.parse(data.assessedAt) === Date.parse(data.range.start);
}

function claimWithSelectedField(claim: QuantityClaim, {quantity, current}: ProofSource) {
    const {field} = quantity.assertion;
    if (claim.field === field) return claim;
    if (quantity.ref.kind === 'window' && claim.field === 'remainingDuration' && field === 'duration' &&
        wholeWindowRemains(quantity.originalSupport) && wholeWindowRemains(current)) return {...claim, field};
    return null;
}

/** Use the already authorized display as well as the underlying snapshot.
 * A bound also cannot become an equality or a stricter comparison in prose. */
function repeatsQuantity(claim: QuantityClaim, {quantity, current}: ProofSource) {
    const {assertion, originalSupport} = quantity;
    if (!supportsAssertion(claim, originalSupport) || !supportsAssertion(claim, current)) return false;
    const factor = convertedQuantity({unit: originalSupport.unit, value: 1, precision: null}, assertion.unit)?.value;
    if (!factor) return false;
    const display = {...originalSupport, value: assertion.value / factor,
        precision: assertion.approximate ? 10 ** -assertion.digits / factor : originalSupport.precision};
    if (assertion.comparison === 'eq') return supportsAssertion(claim, display);
    const threshold = convert(display, claim.unit)?.value;
    if (threshold === undefined || claim.comparison === 'eq') return false;
    const inclusive = claim.comparison.endsWith('e') || !assertion.comparison.endsWith('e');
    if (assertion.comparison.startsWith('l')) return claim.comparison.startsWith('l') &&
        (threshold < claim.value || threshold === claim.value && inclusive);
    return claim.comparison.startsWith('g') && (threshold > claim.value || threshold === claim.value && inclusive);
}

function clockField(clause: string, instant: string, quantity: BoundQuantity) {
    const phrase = clause.trim().replace(instant, '#').replace(/\s+/gu, '');
    const window = /^(剩余)?(?:窗口|时段)(?:(开始|结束)(?:于|在|为)?#|(?:于|在)?#(开始|结束))$/u.exec(phrase);
    if (window) {
        const end = (window[2] ?? window[3]) === '结束';
        return quantity.ref.kind === 'window' && quantity.assertion.field === (window[1] ? end ? 'remainingEnd' : 'remainingStart' : end ? 'end' : 'start');
    }
    const solar = /^(?:今天|今日)?(日出|日落)(?:时刻)?(?:于|在|为)?#$/u.exec(phrase);
    return !!solar && quantity.ref.kind === 'solar' && quantity.ref.path.length === 1 &&
        quantity.ref.path[0] === (solar[1] === '日出' ? 'sunrise' : 'sunset');
}

export function blockExplanationQuantityIssues(block: Explanation, sources = block.quantities.map(quantity =>
    ({quantity, current: quantity.originalSupport}))): string[] {
    const parsed = factualQuantityFindings(block.explanation);
    if (parsed.unresolved) return freeQuantity;
    for (const {claim, clause} of parsed.quantities) {
        const exactField = sources.filter(({quantity}) => quantity.assertion.field === claim.field);
        const field = (exactField.length ? exactField : sources).flatMap(item => {
            const selectedClaim = claimWithSelectedField(claim, item);
            return selectedClaim ? [{...item, selectedClaim}] : [];
        });
        if (mismatchedAggregate(claim) || otherScope.test(parsed.text.slice(clause.sentenceStart, clause.end)) ||
            !sameQuantitySource(field) || !field.some(item => repeatsQuantity(item.selectedClaim, item))) return freeQuantity;
    }
    for (const time of parsed.clocks) {
        const clause = parsed.clauses.find(clause => time.index >= clause.index && time.end <= clause.end);
        if (!clause || otherScope.test(parsed.text.slice(clause.sentenceStart, clause.end))) return freeQuantity;
        const field = sources.filter(({quantity}) => quantity.assertion.unit === 'clock' && clockField(clause.text, time.text, quantity));
        if (!sameQuantitySource(field) || !field.some(({quantity, current}) =>
            clock(new Date(quantity.assertion.value).toISOString()) === time.text.padStart(5, '0') &&
            supportsAssertion(quantity.assertion, current))) return freeQuantity;
    }
    return [];
}

/** The renderer inserts a program sentence before a segment's typed quantities.
 * Adjacent free segments may otherwise form a new claim across their boundary. */
export function joinedExplanationQuantityIssues(blocks: Explanation[]): string[] {
    if (blocks.length !== 2 || blocks[1].quantities.length) return [];
    const [first, second] = blocks.map(block => factualQuantityFindings(block.explanation));
    const combined = factualQuantityFindings(first.text + second.text);
    if (combined.unresolved && !first.unresolved && !second.unresolved) return freeQuantity;
    const claims = [...first.quantities.map(({claim}) => claim), ...second.quantities.map(({claim}) =>
        ({...claim, index: claim.index + first.text.length}))];
    const clocks = [...first.clocks, ...second.clocks.map(time => ({...time, index: time.index + first.text.length, end: time.end + first.text.length}))];
    if (combined.quantities.some(({claim, clause}) => !claims.some(item => same(item, claim)) ||
        otherScope.test(combined.text.slice(clause.sentenceStart, clause.end))) ||
        combined.clocks.some(time => !clocks.some(item => same(item, time)))) return freeQuantity;
    return [];
}

export const renderBlocks = (blocks: ReasonBinding['blocks']) => blocks.map(block => [...block.quantities.map(q => q.originalText), block.explanation].join('')).join('');

export function bindQuantity(request: QuantityRequest, resolved: ReturnType<typeof resolveQuantity>) {
    const assertion = assertionFor(request, resolved.snapshot);
    if (!supportsAssertion(assertion, resolved.snapshot)) return fail('unsupported-assertion');
    return {
        ref: request.ref, originalRef: request.ref, display: request.display, assertion,
        originalSupport: resolved.snapshot, originalSupportDigest: quantityDigest(resolved.snapshot),
        originalText: `${resolved.scopeLabel}的${resolved.label}${numberText(assertion)}。`,
    };
}

export function compileAnalysisQuantities(wire: AIAnalysisWire, models: ModelArtifact, support: SupportIndex): AIAnalysis {
    const reasons: ReasonBinding[] = [];
    const compile = (scope: Scope, blocks: WireReason, limit: number) => {
        const context = contextFor(wire, scope, models);
        const bound = blocks.map((block, blockIndex) => ({
            explanation: block.explanation,
            quantities: block.quantities.map((request, quantityIndex) => {
                try {
                    return bindQuantity(request, resolveQuantity(request.ref, models, support, context));
                }
                catch (error) {
                    const code = error instanceof Error && /^quantity-[a-z-]+$/u.test(error.message) ? error.message : 'quantity-invalid';
                    const location = `${scope.kind === 'sunset' ? 'sunset' : scope.id}/reason[${blockIndex}]/quantities[${quantityIndex}]`;
                    if (error instanceof QuantityUnitError)
                        throw new QuantityUnitError(error.guidance, location + '/display');
                    throw Error(`${code}:${location}`);
                }
            })
        }));
        const renderedReason = renderBlocks(bound);
        if (renderedReason.length > limit)
            throw Error(`quantity-reason-length:${scope.kind === 'sunset' ? 'sunset' : scope.id}/reason`);
        reasons.push({
            scope,
            blocks: bound,
            renderedReason,
            renderedDigest: quantityDigest(renderedReason)
        });
        return renderedReason;
    };
    return AIAnalysisSchema.parse({
        ...wire,
        schemaVersion: 'journal-ai-analysis-v1',
        opportunities: wire.opportunities.map(o => ({
            ...o,
            reason: compile({
                kind: 'opportunity',
                id: o.id
            }, o.reason, 600)
        })),
        sunset: {
            ...wire.sunset,
            reason: compile({
                kind: 'sunset',
                id: 'sunset'
            }, wire.sunset.reason, 600)
        },
        tradeoffs: wire.tradeoffs.map(t => ({
            ...t,
            reason: compile({
                kind: 'tradeoff',
                id: t.windowId
            }, t.reason, 400)
        })),
        quantityProtocol: {
            version: 'journal-quantity-protocol-v1',
            reasons
        }
    });
}

/** Pick a precision using the same rounding, interval and threshold rules as
 * the persisted assertion. An explicit choice is still checked verbatim. */
export function selectQuantityPrecision(
    ref: QuantityReference,
    snapshot: QuantitySnapshot,
    display: Omit<QuantityRequest['display'], 'precision'>,
): number {
    const candidates = snapshot.unit === 'clock' ? [0] : display.mode === 'approximate' ? [2, 1, 0] : [0, 1, 2, 3, 4, 5, 6];
    for (const precision of candidates) {
        try {
            const assertion = assertionFor({ref, display: {...display, precision}}, snapshot);
            if (supportsAssertion(assertion, snapshot)) return precision;
        } catch (error) {
            if (!(error instanceof Error) || error.message !== 'quantity-display-precision') throw error;
        }
    }
    return fail(display.mode === 'exact' ? 'display-precision' : 'unsupported-assertion');
}
export function quantityDisplayProfile(ref: QuantityReference, snapshot: QuantitySnapshot) {
    return quantityUnitOptions(snapshot.unit).map(unit => {
        const permitted = (mode: 'exact' | 'approximate') => {
            let mask = 0;
            for (let precision = 0; precision <= 6; precision++) {
                try {
                    const assertion = assertionFor({ref, display: {unit, precision, mode, threshold: null}}, snapshot);
                    if (supportsAssertion(assertion, snapshot)) mask |= 1 << precision;
                } catch (error) {
                    if (!(error instanceof Error) || !['quantity-display-precision', 'quantity-clock-format'].includes(error.message)) throw error;
                }
            }
            return mask;
        };
        return [unit, permitted('exact'), permitted('approximate')] as const;
    });
}

/** JSONB can reorder nested keys in an archived, order-sensitive proof. Restore
 * the original serialization on the parsed copy only when the original model
 * independently reproduces both the exact values and the saved digest. */
export function restoreQuantitySnapshotOrder(analysis: AIAnalysis, models: ModelArtifact, support: SupportIndex) {
    for (const {scope, blocks} of analysis.quantityProtocol?.reasons ?? []) {
        for (const {quantities} of blocks) for (const quantity of quantities) {
            if (quantityDigest(quantity.originalSupport) === quantity.originalSupportDigest) continue;
            try {
                const context = contextFor(analysis,scope,models);
                const {snapshot} = resolveQuantity(quantity.originalRef,models,support,context);
                if (quantityDigest(snapshot) === quantity.originalSupportDigest && digest(snapshot) === digest(quantity.originalSupport))
                    quantity.originalSupport = snapshot;
            } catch {
                // The existing quantity validator reports unreadable or invalid proofs.
            }
        }
    }
}
/** Validate the saved assertion and text against current evidence, without
 * replacing either with a freshly rendered current value. */

export function validateAnalysisQuantities(analysis: AIAnalysis, models: ModelArtifact, support: SupportIndex,
    policy: JournalProsePolicy = 'legacy'): string[] {
    const schema = policy === 'block-publication' ? BlockQuantityProtocolSchema : QuantityProtocolSchema;
    const protocol = schema.safeParse(analysis.quantityProtocol);
    if (!protocol.success)
        return ['analysis-quantity-protocol'];
    const scopes = [
        ...analysis.opportunities.map(o => ({
            scope: {
                kind: 'opportunity' as const,
                id: o.id
            },
            reason: o.reason
        })),
        {
            scope: {
                kind: 'sunset' as const,
                id: 'sunset'
            },
            reason: analysis.sunset.reason
        },
        ...analysis.tradeoffs.map(t => ({
            scope: {
                kind: 'tradeoff' as const,
                id: t.windowId
            },
            reason: t.reason
        }))
    ];
    const issues: string[] = [];
    if (protocol.data.reasons.length !== scopes.length || new Set(protocol.data.reasons.map(r => JSON.stringify(r.scope))).size !== scopes.length)
        issues.push('analysis-quantity-coverage');
    for (const { scope, reason } of scopes) {
        const binding = protocol.data.reasons.find(r => same(r.scope, scope));
        const add = (code: string) => issues.push(code, `${code}:${scope.kind === 'sunset' ? 'sunset.reason' : scope.id}`);
        if (!binding) {
            add('analysis-quantity-coverage');
            continue;
        }
        if (reason !== binding.renderedReason || quantityDigest(reason) !== binding.renderedDigest || reason !== renderBlocks(binding.blocks))
            add('analysis-quantity-render');
        try {
            const context = contextFor(analysis, scope, models);
            for (const block of binding.blocks) {
                if (policy === 'legacy') for (const issue of freeQuantityExplanationIssues(block.explanation)) add(issue);
                const sources: ProofSource[] = [];
                for (const quantity of block.quantities) {
                    if (quantityDigest(quantity.originalSupport) !== quantity.originalSupportDigest)
                        fail('snapshot-digest');
                    const original = assertionFor({
                        ref: quantity.originalRef,
                        display: quantity.display
                    }, quantity.originalSupport);
                    if (!same(original, quantity.assertion) || !supportsAssertion(quantity.assertion, quantity.originalSupport))
                        fail('original-assertion');
                    const current = resolveQuantity(quantity.ref, models, support, context);
                    if (!same(current.snapshot.semanticIdentity, quantity.originalSupport.semanticIdentity))
                        fail('identity-changed');
                    if (!supportsAssertion(quantity.assertion, current.snapshot))
                        fail('assertion-expired');
                    const expected = `${current.scopeLabel}的${current.label}${numberText(quantity.assertion)}。`;
                    if (expected !== quantity.originalText)
                        fail('render-changed');
                    sources.push({quantity, current: current.snapshot});
                }
                if (policy === 'block-publication') for (const issue of blockExplanationQuantityIssues(block, sources)) add(issue);
            }
            if (policy === 'block-publication') for (const issue of joinedExplanationQuantityIssues(binding.blocks)) add(issue);
        }
        catch (error) {
            add(error instanceof Error ? error.message : 'analysis-quantity-invalid');
        }
    }
    return [...new Set(issues)];
}
/** T10 calls this after migrating ordinary fact/evidence references. Original
 * proofs, displayed values and reason strings are preserved byte for byte. */

export function migrateAnalysisQuantityReferences(ai: AIAnalysis, originalModels: ModelArtifact, currentModels: ModelArtifact, originalSupport: SupportIndex, currentSupport: SupportIndex, map: {
    fact: (id: string) => string;
    evidence: (id: string) => string;
}): AIAnalysis {
    if (!ai.quantityProtocol)
        return ai;
    const migrate = (ref: QuantityReference): QuantityReference => {
        if (ref.kind === 'weather') {
            const id = map.evidence(ref.id), oldIds = originalModels.evidence.series.some(s => s.id === ref.id) ? [ref.id] : originalSupport[ref.id], newIds = currentModels.evidence.series.some(s => s.id === id) ? [id] : currentSupport[id];
            if (!oldIds?.length || !newIds?.length)
                return fail('reference-unresolved');
            const oldKeys = weatherSampleKeys(originalModels, oldIds), newKeys = weatherSampleKeys(currentModels, newIds), key = oldKeys[Number(ref.path[0])], index = newKeys.indexOf(key);
            if (index < 0)
                return fail('reference-time-changed');
            return {
                ...ref,
                id,
                path: [index, ...ref.path.slice(1)]
            };
        }
        if (ref.kind === 'comparison') {
            const oldId = originalSupport[ref.id]?.[0] ?? ref.id, old = originalModels.evidence.comparisons.find(c => c.id === oldId);
            if (!old)
                return fail('reference-unresolved');
            const members = old.evidenceIds.map(id => map.evidence(id)).flatMap(id => currentSupport[id] ?? [id]).sort();
            const matches = currentModels.evidence.comparisons.filter(c => c.field === old.field && c.pointId === old.pointId && c.validTime === old.validTime && same(c.validRange, old.validRange) && same([...c.evidenceIds].sort(), members));
            if (matches.length !== 1)
                return fail('reference-ambiguous');
            return {
                ...ref,
                id: matches[0].id
            };
        }
        return {
            ...ref,
            id: map.fact(ref.id)
        };
    };
    return {
        ...ai,
        tradeoffs: ai.tradeoffs.map(tradeoff => tradeoff.evidenceIds ? {
            ...tradeoff, evidenceIds: tradeoff.evidenceIds.map(map.evidence)
        } : tradeoff),
        quantityProtocol: {
            ...ai.quantityProtocol,
            reasons: ai.quantityProtocol.reasons.map(binding => ({
                ...binding,
                scope: binding.scope.kind === 'sunset' ? binding.scope : {
                    ...binding.scope,
                    id: map.fact(binding.scope.id)
                },
                blocks: binding.blocks.map(block => ({
                    ...block,
                    quantities: block.quantities.map(quantity => ({
                        ...quantity,
                        ref: migrate(quantity.ref)
                    }))
                }))
            }))
        }
    };
}
