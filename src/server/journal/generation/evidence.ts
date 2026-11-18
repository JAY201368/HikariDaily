import { createHash } from 'node:crypto';
import type { ModelArtifact } from './contracts';
import { readingRange } from '../../../domain/photography/evidence-sampling';
import type { EvidenceRange } from '../../../domain/photography/evidence-types';
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
export type SupportIndex = Record<string, string[]>;
export const rangesOverlap = (a: EvidenceRange, b: EvidenceRange) => Date.parse(a.start) < Date.parse(b.end) && Date.parse(a.end) > Date.parse(b.start);
export function indexedEvidenceApplicability(models: ModelArtifact) {
    const series = new Map(models.evidence.series.map(row => [row.id, row]));
    return (ids: string[], ranges: EvidenceRange[], spatial: boolean, allowed?: Set<string>) =>
        evidenceGroupApplies(models, ids, ranges, spatial, allowed, series);
}
export function evidenceGroupApplies(models: ModelArtifact, ids: string[], ranges: EvidenceRange[], spatial: boolean, allowed?: Set<string>, index?: ReadonlyMap<string, ModelArtifact['evidence']['series'][number]>) {
    return ids.length > 0 && ids.every(id => {
        const series = index ? index.get(id) : models.evidence.series.find(series => series.id === id);
        return !!series && (!allowed || allowed.has(id)) && (spatial || series.pointId === models.sunset.input.pointId) && series.samples.some(sample => {
            const support = readingRange(series, sample);
            return ranges.some(range => support ? Date.parse(support.start) < Date.parse(range.end) && Date.parse(support.end) > Date.parse(range.start)
                : Date.parse(sample.validTime) >= Date.parse(range.start) && Date.parse(sample.validTime) < Date.parse(range.end));
        });
    });
}
/** The exact model-owned opportunity/window projection dispatched to analysis.
 * Shared with frozen-response verification so the supplied facts are checked. */
export function analysisModelProjection(models:ModelArtifact,supportIndex:SupportIndex) {
    return {
        opportunities:models.photography.opportunities.map(o=>({
            id:o.id,genre:o.genre,goal:o.goal,level:o.level,windowIds:o.windowIds,reasons:o.reasons,unknowns:o.unknowns,
            evidenceIds:Object.entries(supportIndex).filter(([id,ids])=>/^s\d+$/u.test(id)&&ids.some(id=>o.evidenceIds.includes(id))&&evidenceGroupApplies(models,ids,models.photography.windows.filter(window=>o.windowIds.includes(window.id)).map(window=>window.range),false)).map(([id])=>id),
        })),
        windows:models.photography.windows.map(w=>({
            id:w.id,opportunityId:w.opportunityId,range:w.range,status:w.status,qualification:w.qualification,short:w.short,remainingRange:w.remainingRange,blockers:w.blockers,
        })),
    };
}
/** Lossless local forecast, spatial statistics for EVERY actual time/field/layer,
 * and EVERY physical frame/direction. Never takes only favourable/peak samples.
 * Raw records and this support resolver remain in the analysis artifact. */
export function summarizeModels(models: ModelArtifact) {
    const { evidence: e, photography: p, sunset: s } = models;
    const supportIndex: SupportIndex = {};
    const textIndex: string[] = [], textKeys = new Map<string, number>();
    const strings = (values: string[]) => values.map(value => {
        if (!textKeys.has(value)) {
            textKeys.set(value, textIndex.length);
            textIndex.push(value);
        }
        return textKeys.get(value)!;
    });
    const timeIndex: unknown[] = [];
    const timeKeys = new Map<string, number>();
    const groups = new Map<string, typeof e.series>();
    const physicalSupport = new Set(s.evidenceIds);
    for (const series of e.series) {
        const definition = [series.sourceId, series.model, series.field, series.pressureHpa, series.unit, series.temporalSemantics, series.nativeStepSeconds, series.outputStepSeconds, series.runIdentity, series.issuedAt, series.derivation.status];
        // A support ID must never silently broaden a local fact to remote points,
        // or to another series with a disjoint accumulation/forecast interval.
        // Local rows stay lossless even if a provider has several runs/intervals
        // with the same metadata. Remote statistics share an exact time vector.
        const local = series.pointId === s.input.pointId;
        const key = JSON.stringify([definition, local ? 'observer' : 'spatial', local ? series.id : series.samples.map(sample => [sample.validTime, sample.validRange]), physicalSupport.has(series.id)]);
        groups.set(key, [...(groups.get(key) ?? []), series]);
    }
    const timeVectors: number[][] = [];
    const timeVectorKeys = new Map<string, number>();
    const weather = [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([key, series], i) => {
        const id = `s${i}`;
        supportIndex[id] = series.map(s => s.id);
        const times = new Map<string, {
            values: number[];
            missing: number;
            stale: number;
            local: number | null;
            localState: string | null;
            localReason: string | null;
        }>();
        for (const row of series)
            for (const sample of row.samples) {
                const t = JSON.stringify([sample.validTime, sample.validRange]);
                const v = times.get(t) ?? {
                    values: [], missing: 0, stale: 0, local: null, localState: null, localReason: null
                };
                if (sample.value === null)
                    v.missing++;
                else
                    v.values.push(sample.value);
                if (sample.state === 'stale')
                    v.stale++;
                if (row.pointId === s.input.pointId) {
                    v.local = sample.value;
                    v.localState = sample.state;
                    v.localReason = sample.reasonCode;
                }
                times.set(t, v);
            }
        const localOnly = series[0].pointId === s.input.pointId;
        const entries = [...times].sort(([a], [b]) => a.localeCompare(b));
        for (const [key] of entries)
            if (!timeKeys.has(key)) {
                timeKeys.set(key, timeIndex.length);
                timeIndex.push(JSON.parse(key));
            }
        const vector = entries.map(([key]) => timeKeys.get(key)!);
        const vectorKey = JSON.stringify(vector);
        if (!timeVectorKeys.has(vectorKey)) {
            timeVectorKeys.set(vectorKey, timeVectors.length);
            timeVectors.push(vector);
        }
        return {
            id, definition: (JSON.parse(key) as unknown[][])[0], scope: localOnly ? 'observer' : 'spatial',
            pointId: localOnly ? s.input.pointId : null, pointCount: new Set(series.map(row => row.pointId)).size, seriesCount: series.length,
            physicalSupport: physicalSupport.has(series[0].id),
            sampleFormat: localOnly ? 'local-values' : 'spatial', timeVector: timeVectorKeys.get(vectorKey),
            stateOverrides: localOnly ? entries.flatMap(([, value], index) => value.localState !== 'ok' || value.localReason ? [[index, value.localState, value.localReason]] : []) : [],
            fetchedAt: [...new Set(series.map(s => s.fetchedAt))], gridResolutions: [...new Set(series.map(s => s.grid.nativeResolutionDegrees))],
            // Tuple header is explicit in the prompt; no hourly resampling or accumulation division.
            samples: entries.map(([t, v]) => {
                const minimum = v.values.length ? Math.min(...v.values) : null, maximum = v.values.length ? Math.max(...v.values) : null;
                const mean = v.values.length ? v.values.reduce((a, b) => a + b, 0) / v.values.length : null;
                return localOnly ? v.local : [timeKeys.get(t), minimum, maximum, mean, v.values.length, v.missing, v.stale];
            })
        };
    });
    const physical = {
        state: s.state, evaluationRanges: s.evaluationRanges, sunsetTimes: s.sunsetTimes, overall: s.overall, peak: s.peak,
        frames: s.sequence.map(f => ({
            id: f.id, range: f.range, level: f.level, score: f.score, coverage: f.coverageFraction,
            qualification: f.qualification, blockers: f.blockers, unknowns: f.unknowns, extent: f.extent,
            directions: f.directions.map(d => [d.azimuthRange, d.score, d.coverageFraction,
                d.cells.map(c => [c.elevationRange, c.state, c.score, c.knownScoreLowerBound])])
        })),
        windows: s.windows, selection: s.selection, unknowns: s.unknowns, approximations: s.approximations,
    };
    // Explanatory extents contain many repeated sectors; exact directions/score remain
    // above. Compact mode replaces repeated extent lists with an indexed dictionary.
    const extentIndex: Record<string, unknown> = {};
    const directionIndex: unknown[] = [], directionKeys = new Map<string, number>();
    const compact = JSON.parse(JSON.stringify(physical, (key, value) => {
        if (key === 'directions' && Array.isArray(value))
            return {
                directionIndices: value.map(direction => {
                    const key = JSON.stringify(direction);
                    if (!directionKeys.has(key)) {
                        directionKeys.set(key, directionIndex.length);
                        directionIndex.push(direction);
                    }
                    return directionKeys.get(key);
                })
            };
        if (['unknowns', 'blockers', 'reasons'].includes(key) && Array.isArray(value))
            return {
                textIndices: strings(value)
            };
        if ((key === 'extent' || key === 'remainingExtent') && value && typeof value === 'object') {
            const id = `extent:${hash(value).slice(0, 16)}`;
            extentIndex[id] = value;
            return id;
        }
        return value;
    })) as unknown;
    const supportSets: string[][] = [];
    const supportSetKeys = new Map<string, number>();
    const supports = (ids: string[]) => {
        const aliases = Object.entries(supportIndex).filter(([, underlying]) => underlying.some(id => ids.includes(id))).map(([id]) => id);
        const key = JSON.stringify(aliases);
        if (!supportSetKeys.has(key)) {
            supportSetKeys.set(key, supportSets.length);
            supportSets.push(aliases);
        }
        return {
            supportSet: supportSetKeys.get(key)!
        };
    };
    const component = (v: {
        state: string;
        value: string | null;
        reasons: string[];
        evidenceIds: string[];
    }) => [v.state, v.value, strings(v.reasons), supports(v.evidenceIds)];
    const photography = {
        state: p.state,
        tupleDefinitions: {
            component: ['range', 'altitude', 'azimuth', 'phase', 'directDiffuse', 'contrast', 'transparency', 'change', 'reasonTextIndices', 'supportIds', 'unknownTextIndices'],
            lightPart: ['state', 'value', 'reasonTextIndices', 'supportIds'], opportunity: ['id', 'genre', 'goal', 'level', 'windowIds', 'reasonTextIndices', 'supportIds', 'unknownTextIndices'],
            window: ['id', 'opportunityId', 'range', 'status', 'remainingRange', 'qualification', 'short', 'level', 'reasonTextIndices', 'blockerTextIndices', 'supportIds'], eligibility: ['range', 'qualification', 'blockerTextIndices', 'unknownTextIndices', 'supportIds']
        },
        components: p.components.map(c => [c.range, c.altitude, c.azimuth, c.phase, component(c.directDiffuse), component(c.contrast), component(c.transparency), component(c.change), strings(c.reasons), supports(c.evidenceIds), strings(c.unknowns)]),
        opportunities: p.opportunities.map(o => [o.id, o.genre, o.goal, o.level, o.windowIds, strings(o.reasons), supports(o.evidenceIds), strings(o.unknowns)]),
        windows: p.windows.map(w => [w.id, w.opportunityId, w.range, w.status, w.remainingRange, w.qualification, w.short, w.level, strings(w.reasons), strings(w.blockers), supports(w.evidenceIds)]),
        eligibility: p.eligibility.map(v => [v.range, v.qualification, strings(v.blockers), strings(v.unknowns), supports(v.evidenceIds)]),
        risks: p.risks, unknownTextIndices: strings(p.unknowns), approximationTextIndices: strings(p.approximations), astronomicalRanges: p.astronomicalRanges
    };
    return {
        supportIndex, input: {
            version: 'journal-evidence-summary-v2', observerPointId: s.input.pointId,
            target: e.target, evidenceId: e.id, range: e.requestedRange, solar: models.solar,
            timeIndex, timeVectors, supportSets, weatherTupleDefinitions: {
                definition: ['sourceId', 'model', 'field', 'pressureHpa', 'unit', 'temporalSemantics', 'nativeStepSeconds', 'outputStepSeconds', 'runIdentity', 'issuedAt', 'derivation'],
                localSample: 'samples contains exact local values in timeVectors[row.timeVector] order; null is missing; other state is ok unless stateOverrides[index,state,reasonCode] says otherwise',
                scope: 'observer rows support only observerPointId; spatial rows exclude the observer and support only their mapped remote series; all rows retain exact native intervals',
                spatialSample: ['timeIndex', 'spatialMin', 'spatialMax', 'spatialMean', 'knownCount', 'missingCount', 'staleCount'],
                direction: ['azimuthRange', 'score', 'coverage', 'cells'], cell: ['elevationRange', 'state', 'score', 'knownLowerBound']
            },
            weather, comparisonTupleDefinitions: ['id', 'supportIds', 'field', 'pointId', 'validTime', 'validRange', 'difference', 'independent', 'commonUpstream', 'diverged', 'threshold'],
            comparisons: e.comparisons.map((c, i) => { const id = `comparison:${i}`; supportIndex[id] = [c.id]; return [id, supports(c.evidenceIds), c.field, c.pointId, c.validTime, c.validRange, c.difference, c.independent, c.commonUpstream, c.diverged, c.threshold]; }), failures: e.failures,
            photography, textIndex,
            physical: compact, physicalSupport: supports(s.evidenceIds), extentIndex, directionIndex
        }
    };
}

/** Scope and the shared observer ID already identify local and spatial sample
 * rows. Share fetch instants without changing the series or sample ordering. */
export function scopedWeatherSummary(summary: ReturnType<typeof summarizeModels>['input']) {
    const fetchTimeIndex: string[] = [], indices = new Map<string, number>();
    const weather = summary.weather.map(({pointId: _point, sampleFormat: _format, fetchedAt, ...row}) => ({
        ...row,
        fetchedAtIndices: fetchedAt.map(instant => {
            const previous = indices.get(instant);
            if (previous !== undefined) return previous;
            const index = fetchTimeIndex.push(instant) - 1;
            indices.set(instant, index);
            return index;
        }),
    }));
    const timeIndex = [...summary.timeIndex];
    const timeKeys = new Map(timeIndex.map((range, index) => [JSON.stringify(range), index]));
    const comparisons = summary.comparisons.map(([id, support, field, point, validTime, validRange, ...rest]) => {
        const pair = [validTime, validRange], key = JSON.stringify(pair);
        let index = timeKeys.get(key);
        if (index === undefined) {
            index = timeIndex.push(pair) - 1;
            timeKeys.set(key, index);
        }
        return [id, support, field, point, index, ...rest];
    });
    return {
        weather, fetchTimeIndex, timeIndex, comparisons, version: 'journal-evidence-summary-v3',
        comparisonTupleDefinitions: ['id', 'supportIds', 'field', 'pointId', 'timeIndex', 'difference', 'independent', 'commonUpstream', 'diverged', 'threshold'],
    };
}
