import { createHash } from 'node:crypto';
import type { ModelArtifact } from './contracts';
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
export type SupportIndex = Record<string, string[]>;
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
    for (const series of e.series) {
        const key = JSON.stringify([series.sourceId, series.model, series.field, series.pressureHpa, series.unit, series.temporalSemantics, series.nativeStepSeconds, series.outputStepSeconds, series.runIdentity, series.issuedAt, series.derivation.status]);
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
        const localOnly = series.length === 1 && series[0].pointId === s.input.pointId;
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
            id, definition: JSON.parse(key) as unknown[], pointCount: series.length, sampleFormat: localOnly ? 'local-values' : 'spatial', timeVector: timeVectorKeys.get(vectorKey),
            stateOverrides: localOnly ? entries.flatMap(([, value], index) => value.localState !== 'ok' || value.localReason ? [[index, value.localState, value.localReason]] : []) : [],
            fetchedAt: [...new Set(series.map(s => s.fetchedAt))], gridResolutions: [...new Set(series.map(s => s.grid.nativeResolutionDegrees))],
            // Tuple header is explicit in the prompt; no hourly resampling or accumulation division.
            samples: entries.map(([t, v]) => {
                const minimum = v.values.length ? Math.min(...v.values) : null, maximum = v.values.length ? Math.max(...v.values) : null;
                const mean = v.values.length ? v.values.reduce((a, b) => a + b, 0) / v.values.length : null;
                const compactNumber = (n: number | null) => n !== null && n === v.local ? '=local' : n;
                return localOnly ? v.local : [timeKeys.get(t), v.local, v.localState, compactNumber(minimum), compactNumber(maximum), compactNumber(mean), v.values.length, v.missing, v.stale];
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
            supportSet: supportSetKeys.get(key)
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
            target: e.target, evidenceId: e.id, range: e.requestedRange, solar: models.solar,
            timeIndex, timeVectors, supportSets, weatherTupleDefinitions: {
                definition: ['sourceId', 'model', 'field', 'pressureHpa', 'unit', 'temporalSemantics', 'nativeStepSeconds', 'outputStepSeconds', 'runIdentity', 'issuedAt', 'derivation'],
                localSample: 'samples contains exact local values in timeVectors[row.timeVector] order; null is missing; other state is ok unless stateOverrides[index,state,reasonCode] says otherwise',
                spatialSample: ['timeIndex', 'localValue', 'localState', 'spatialMin (=local means exactly localValue)', 'spatialMax', 'spatialMean', 'knownCount', 'missingCount', 'staleCount'],
                direction: ['azimuthRange', 'score', 'coverage', 'cells'], cell: ['elevationRange', 'state', 'score', 'knownLowerBound']
            },
            weather, comparisonTupleDefinitions: ['id', 'supportIds', 'field', 'pointId', 'validTime', 'validRange', 'difference', 'independent', 'commonUpstream', 'diverged', 'threshold'],
            comparisons: e.comparisons.map((c, i) => { const id = `comparison:${i}`; supportIndex[id] = [c.id]; return [id, supports(c.evidenceIds), c.field, c.pointId, c.validTime, c.validRange, c.difference, c.independent, c.commonUpstream, c.diverged, c.threshold]; }), failures: e.failures,
            photography, textIndex,
            physical: compact, extentIndex, directionIndex
        }
    };
}
