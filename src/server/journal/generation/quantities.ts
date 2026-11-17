import type { EvidenceRange, EvidenceLight } from '../../../domain/photography/evidence-types';
import { chooseReading, fieldReadings, readingRange, readingsAt, type EvidenceReading } from '../../../domain/photography/evidence-sampling';
import type { ModelArtifact } from './contracts';

import { parseQuantityText, quantityClaims, type QuantityClaim, type QuantityText } from './quantity-phrases';
export { parseQuantityText, quantityClaims, type QuantityClaim, type QuantityText } from './quantity-phrases';

/** These records are internal validation evidence, not an unscoped number list.
 * Rounded program prose retains its precision interval; strict comparisons use
 * the original value, or must hold throughout that precision interval. */
export type ProgramQuantity = {
    field: string; value: number; unit: string; range: EvidenceRange; pointId: string;
    evidenceIds: string[]; origin: 'sample' | 'program' | 'ratio' | 'range' | 'remainingRange';
    nativeStatistic: string; precision: number | null;
    denominator?: {fields: string[]; value: number; unit: string; range: EvidenceRange};
};
const covers = (a: EvidenceRange, b: EvidenceRange) => Date.parse(a.start) <= Date.parse(b.start) && Date.parse(a.end) >= Date.parse(b.end);
const overlap = (a: EvidenceRange, b: EvidenceRange) => Date.parse(a.start) < Date.parse(b.end) && Date.parse(a.end) > Date.parse(b.start);
const sameRadiationContext = (a: EvidenceReading, b: EvidenceReading) =>
    a.series.sourceId === b.series.sourceId && a.series.model === b.series.model && a.series.issuedAt === b.series.issuedAt && a.series.runIdentity === b.series.runIdentity &&
    a.sample.validRange !== null && b.sample.validRange !== null && covers(a.sample.validRange,b.sample.validRange) && covers(b.sample.validRange,a.sample.validRange);

/** A component is already bound to the observer and its original forecast slice.
 * Preserve native statistics and the real ratio denominator rather than granting
 * permission to any matching digit elsewhere in the input. */
export function componentQuantities(models: ModelArtifact, component: EvidenceLight): ProgramQuantity[] {
    const pointId = models.sunset.input.pointId, quantities: ProgramQuantity[] = [];
    const readings = readingsAt(models.evidence,pointId,(Date.parse(component.range.start)+Date.parse(component.range.end))/2)
        .filter(reading => {const range=readingRange(reading.series,reading.sample);return !!range && covers(range,component.range);});
    for (const {series,sample} of readings) {
        const range = readingRange(series,sample)!;
        const base: ProgramQuantity = {field:series.field,value:sample.value!,unit:series.unit,range,pointId,evidenceIds:[series.id],origin:'sample',nativeStatistic:series.temporalSemantics,precision:null};
        quantities.push(base);
        if (series.field === 'precipitation' && ['preceding-hour-sum','following-hour-sum','interval-sum'].includes(series.temporalSemantics) && Date.parse(range.end)-Date.parse(range.start)===3600000)
            quantities.push({...base,field:'hourlyPrecipitation'});
    }
    const programClaims = publishedComponentQuantities(component);
    for (const claim of programClaims) {
        if (claim.field === 'unknown' || !claim.unit || !Number.isFinite(claim.value)) continue;
        quantities.push({field:claim.field,value:claim.value,unit:claim.unit,range:component.range,pointId,evidenceIds:component.evidenceIds,
            origin:'program',nativeStatistic:'published-program-precision',precision:claim.field==='wavelength' ? null : 10**-claim.digits});
    }
    // Use exactly the pairing preference employed by the deterministic model,
    // restricted to the actual direct/diffuse support and mean intervals.
    if (programClaims.some(claim => claim.field === 'directFraction')) {
        const radiation = readings.filter(reading => component.directDiffuse.evidenceIds.includes(reading.series.id) && ['preceding-hour-mean','interval-mean'].includes(reading.series.temporalSemantics) && reading.sample.validRange);
        const pairedDirects = fieldReadings(radiation,'directRadiationHorizontal','W/m2').filter(direct => fieldReadings(radiation,'diffuseRadiation','W/m2').some(diffuse => sameRadiationContext(direct,diffuse)));
        const direct = chooseReading(pairedDirects,'directRadiationHorizontal','W/m2');
        const diffuse = direct && fieldReadings(radiation,'diffuseRadiation','W/m2').find(diffuse => sameRadiationContext(direct,diffuse));
        if (direct && diffuse && direct.sample.value!+diffuse.sample.value!>0) {
            const sum = direct.sample.value!+diffuse.sample.value!, range=direct.sample.validRange!;
            quantities.push({field:'directFraction',value:100*direct.sample.value!/sum,unit:'%',range,pointId,evidenceIds:[direct.series.id,diffuse.series.id],origin:'ratio',nativeStatistic:direct.series.temporalSemantics,precision:null,
                denominator:{fields:['directRadiationHorizontal','diffuseRadiation'],value:sum,unit:'W/m2',range}});
        }
    }
    for (const [field, value] of [['solarAltitude', component.altitude], ['solarAzimuth', component.azimuth]] as const)
        if (value !== null) quantities.push({field, value, unit:'deg', range:component.range, pointId, evidenceIds:[], origin:'program', nativeStatistic:'component-midpoint-solar-calculation', precision:null});
    return quantities;
}
/** Decode only the versioned templates emitted by assessEvidenceLight. Model
 * prose is never an input to this finite program-value adapter. */
export function publishedComponentQuantities(component: EvidenceLight) {
    const templates: [string, string, RegExp][] = [
        ['directFraction','%',/^同一预报区间的水平直射占直射与散射之和约(-?\d+(?:\.\d+)?)%。$/u],
        ['lowCloud','%',/^低层最大云覆盖约(-?\d+(?:\.\d+)?)%。$/u],
        ['effectiveCloud','%',/^有效云覆盖约(-?\d+(?:\.\d+)?)%，据云场推断受光倾向。$/u],
        ['shortwaveRadiation','W/m2',/^对应预报区间总短波辐射约(-?\d+(?:\.\d+)?)瓦\/平方米。$/u],
        ['visibility','km',/^能见度预报约(-?\d+(?:\.\d+)?)公里。$/u],
        ['aerosolOpticalDepth550','1',/^550纳米整柱AOD为(-?\d+(?:\.\d+)?)。$/u],
        ['wavelength','nm',/^(550)纳米整柱AOD为-?\d+(?:\.\d+)?。$/u],
    ];
    const prose = [...new Set([component.reasons, component.directDiffuse.reasons, component.transparency.reasons].flat())];
    return prose.flatMap(text => templates.flatMap(([field, unit, pattern]) => {
        const match = text.match(pattern);
        return match ? [{field, unit, value:Number(match[1]), digits:match[1].split('.')[1]?.length ?? 0}] : [];
    }));
}
const quantityConversionFactors: Readonly<Record<string, number>> = Object.freeze({
    'm:km': .001, 'km:m': 1000, 'm/s:km/h': 3.6, 'km/h:m/s': 1 / 3.6, 'min:h': 1 / 60, 'min:s': 60
});
/** Identity units and direct conversions only; no inferred transitive conversions. */
export function quantityUnitOptions(canonicalUnit: string): string[] {
    return [canonicalUnit, ...Object.keys(quantityConversionFactors)
        .filter(pair => pair.startsWith(canonicalUnit + ':')).map(pair => pair.slice(canonicalUnit.length + 1))];
}
/** All direct-conversion source/target tokens plus the supplied native units. */
export function quantityUnitCatalog(nativeUnits: string[]): Record<string, string[]> {
    const units = new Set([...nativeUnits, ...Object.keys(quantityConversionFactors).flatMap(pair => pair.split(':'))]);
    return Object.fromEntries([...units].map(unit => [unit, quantityUnitOptions(unit)]));
}
export function convertedQuantity(support: Pick<ProgramQuantity,'value'|'unit'|'precision'>, unit: string) {
    const factor = support.unit === unit ? 1 : quantityConversionFactors[support.unit+':'+unit];
    return factor === undefined ? null : {value:support.value*factor,precision:support.precision === null ? null : support.precision*factor};
}
export function quantitySupported(claim: QuantityClaim, supports: ProgramQuantity[]): boolean {
    if (claim.field === 'unknown' || !Number.isFinite(claim.value)) return false;
    if (!claim.unit) return false;
    return supports.some(support => {
        if (claim.field !== support.field) return false;
        const conversion = convertedQuantity(support,claim.unit || support.unit);
        if (!conversion) return false;
        const {value,precision}=conversion;
        // A rounded statement is an interval, not proof of a strict bound at
        // its centre. Derived raw values can independently prove that bound.
        const low=value-(precision??0)/2,high=value+(precision??0)/2;
        if (claim.comparison === 'lt') return high < claim.value;
        if (claim.comparison === 'lte') return high <= claim.value;
        if (claim.comparison === 'gt') return low > claim.value;
        if (claim.comparison === 'gte') return low >= claim.value;
        if (Math.abs(value-claim.value)<1e-9 && (!claim.exact || precision===null)) return true;
        return claim.approximate && claim.digits<=6 && (precision===null || 10**-claim.digits>=precision) && Math.round(value*10**claim.digits)/10**claim.digits===claim.value;
    });
}

/** Sunset aggregates keep their actual metric and evaluation scope. A window
 * reference grants only overall/peak levels, while sunset's own reason can also
 * describe its aggregate active duration and area-time integral. */
function sunsetQuantities(models: ModelArtifact, levelsOnly: boolean): ProgramQuantity[] {
    const sunset=models.sunset;
    const values: {field:string;value:number|null;unit:string;statistic:string}[] = [
        {field:'overallLevel',value:sunset.overall.level,unit:'level',statistic:'space-time-overall-level'},
        {field:'peakLevel',value:sunset.peak?.level??null,unit:'level',statistic:'local-peak-level'},
    ];
    if (!levelsOnly) values.push(
        {field:'activeDuration',value:sunset.overall.activeMinutes,unit:'min',statistic:'active-duration'},
        {field:'colouredAreaTime',value:sunset.overall.colouredAreaMinutes,unit:'sky-fraction*min',statistic:'sky-area-time-integral'},
    );
    return values.flatMap(value => value.value === null ? [] : sunset.evaluationRanges.map(range => ({
        field:value.field,value:value.value!,unit:value.unit,range,pointId:sunset.input.pointId,evidenceIds:sunset.evidenceIds,
        origin:'program' as const,nativeStatistic:value.statistic,precision:null,
    })));
}

export function unsupportedQuantities(value: string | QuantityText, models: ModelArtifact, opportunityId: string | null, ranges: EvidenceRange[], physicalText: string, referencedSunset = false): boolean {
    const components=models.photography.components.filter(component=>ranges.some(range=>overlap(component.range,range)));
    const windows=models.photography.windows.filter(window=>window.opportunityId===opportunityId && ranges.some(range=>overlap(window.range,range)));
    const supports=components.map(component=>componentQuantities(models,component));
    const globalFields=new Set(['overallLevel','peakLevel','activeDuration','colouredAreaTime']);
    const globalSupports=opportunityId===null || referencedSunset ? sunsetQuantities(models,opportunityId!==null) : [];
    const physical=quantityClaims(physicalText).filter(claim=>!globalFields.has(claim.field)).map(claim=>({field:claim.field,value:claim.value,unit:claim.unit,range:ranges[0],pointId:models.sunset.input.pointId,evidenceIds:[],origin:'program' as const,nativeStatistic:'program-fact',precision:null}));
    const parsed=typeof value==='string'?parseQuantityText(value):value;
    return parsed.claims.some(claim=>{
        if (globalFields.has(claim.field)) return !!claim.localScope || !quantitySupported(claim,globalSupports);
        if (claim.field==='duration'||claim.field==='remainingDuration') {
            return windows.length===0 || !windows.every(window=>{
                const range=claim.field==='duration'?window.range:window.remainingRange;
                if (!range) return false;
                return quantitySupported(claim,[{field:claim.field,value:(Date.parse(range.end)-Date.parse(range.start))/60000,unit:'min',range,pointId:models.sunset.input.pointId,evidenceIds:window.evidenceIds,
                    origin:claim.field==='duration'?'range':'remainingRange',nativeStatistic:'elapsed-time',precision:null}]);
            });
        }
        return !quantitySupported(claim,physical) && (supports.length===0 || !supports.every(support=>quantitySupported(claim,support)));
    });
}
