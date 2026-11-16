import type { EvidenceRange, EvidenceLight } from '../../../domain/photography/evidence-types';
import { chooseReading, fieldReadings, readingRange, readingsAt, type EvidenceReading } from '../../../domain/photography/evidence-sampling';
import type { ModelArtifact } from './contracts';

type Comparison = 'eq' | 'lt' | 'lte' | 'gt' | 'gte';
export type QuantityClaim = {
    field: string; value: number; unit: string; approximate: boolean; digits: number; comparison: Comparison; index: number;
};
/** These records are internal validation evidence, not an unscoped number list.
 * Rounded program prose retains its precision interval; strict comparisons use
 * the original value, or must hold throughout that precision interval. */
export type ProgramQuantity = {
    field: string; value: number; unit: string; range: EvidenceRange; pointId: string;
    evidenceIds: string[]; origin: 'sample' | 'program' | 'ratio' | 'range' | 'remainingRange';
    nativeStatistic: string; precision: number | null;
    denominator?: {fields: string[]; value: number; unit: string; range: EvidenceRange};
};
const subjects: [string, RegExp][] = [
    ['visibility', /能见度/gu], ['windSpeed', /风速/gu], ['windGust', /阵风/gu], ['temperature', /气温|温度/gu],
    ['humidity', /相对湿度|湿度/gu], ['cloudTotal', /总云量|云量/gu], ['lowCloud', /低层最大云覆盖/gu], ['effectiveCloud', /有效云覆盖/gu],
    ['shortwaveRadiation', /总短波(?:辐射)?|短波辐射|总辐射/gu], ['directRadiationHorizontal', /水平(?:面)?直射辐射/gu], ['diffuseRadiation', /散射辐射/gu],
    ['directFraction', /水平直射(?:约)?占直射与散射之和|水平直射(?:约)?占直散射合量|直射比例|直射占比/gu],
    ['hourlyPrecipitation', /小时(?:降水|雨量)/gu], ['precipitation', /降水量|雨量/gu], ['aerosolOpticalDepth550', /AOD|气溶胶光学厚度/giu],
    ['overallLevel', /整体(?:评估)?(?:等级|评分|评级)?/gu], ['peakLevel', /局部峰值|峰值/gu], ['level', /机会(?:等级)?|物理等级|模型(?:等级|机会)|等级|评分/gu],
    ['azimuth', /方位(?:角)?/gu], ['elevation', /仰角|高度角/gu], ['pressure', /压力|气压/gu],
];
const unitExpression = /^(?:\s*)(公里每小时|米每秒|瓦\/平方米|瓦每平方米|摄氏度|小时|分钟|秒钟|公里|千米|毫米|纳米|百帕|级|度|米|秒|km\/h|m\/s|W\/m2|km|mm|min|m|hPa|h|s|°C|℃|%|％)/u;
const normalizeUnit = (unit: string) => ({'公里':'km','千米':'km','米':'m','毫米':'mm','米每秒':'m/s','公里每小时':'km/h','瓦/平方米':'W/m2','瓦每平方米':'W/m2','％':'%','℃':'°C','摄氏度':'°C','度':'deg','级':'level','纳米':'nm','百帕':'hPa','分钟':'min','小时':'h','秒':'s','秒钟':'s'} as Record<string,string>)[unit] ?? unit;
const nativeUnits: Record<string,string> = {visibility:'m',windSpeed:'m/s',windGust:'m/s',temperature:'°C',precipitation:'mm',hourlyPrecipitation:'mm',shortwaveRadiation:'W/m2',directRadiationHorizontal:'W/m2',diffuseRadiation:'W/m2',overallLevel:'level',peakLevel:'level',level:'level',azimuth:'deg',elevation:'deg',pressure:'hPa',directFraction:'%',lowCloud:'%',effectiveCloud:'%',cloudTotal:'%',humidity:'%',aerosolOpticalDepth550:'1'};
const chineseDigits: Record<string, number> = {'零':0,'〇':0,'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};
function chineseNumber(token: string): number {
    const negative=/^[-负]/u.test(token);
    const [integer, decimal] = token.replace(/^[-负]/u,'').split('点');
    let value = 0, section = 0, digit = 0;
    if (!/[十百千万]/u.test(integer)) value = Number([...integer].map(c => chineseDigits[c]).join(''));
    else {
        for (const c of integer) {
            if (c in chineseDigits) digit = chineseDigits[c];
            else if (c === '万') {value += (section + digit) * 10000; section = 0; digit = 0;}
            else {section += (digit || 1) * ({'十':10,'百':100,'千':1000}[c] ?? NaN); digit = 0;}
        }
        value += section + digit;
    }
    if (/[十百千万]/u.test(integer) && chineseInteger(value)!==integer.replace(/两/gu,'二').replace(/〇/gu,'零')) return NaN;
    return (negative?-1:1)*(value + (decimal ? Number('0.' + [...decimal].map(c => chineseDigits[c]).join('')) : 0));
}
function chineseInteger(value: number): string {
    if(value===0)return '零';
    if(value>=10000){const rest=value%10000;return chineseInteger(Math.floor(value/10000))+'万'+(rest?(rest<1000?'零':'')+chineseInteger(rest):'');}
    const digits='零一二三四五六七八九',units=['','十','百','千'];
    let result='',zero=false;
    for(let power=3;power>=0;power--){const digit=Math.floor(value/10**power)%10;
        if(digit){if(zero)result+='零';result+=digits[digit]+units[power];zero=false;}
        else if(result&&value%10**power)zero=true;
    }
    return value<20?result.replace(/^一十/u,'十'):result;
}
/** Deliberately bounded grammar: Arabic/common Chinese numbers, declared units,
 * approx and ordered comparisons. Unknown numerical constructions fail closed. */
export function quantityClaims(original: string): QuantityClaim[] {
    const text = original.normalize('NFKC');
    const result: QuantityClaim[] = [];
    for (const match of text.matchAll(/-?\d+(?:\.\d+)?|[-负]?[零〇一二两三四五六七八九十百千万]+(?:点[零〇一二三四五六七八九]+)?/gu)) {
        if (/W\/m$/u.test(text.slice(0, match.index))) continue;
        const before = text.slice(0, match.index).split(/[。！？；，,\n]/u).at(-1)!;
        const after = text.slice(match.index + match[0].length);
        if (match[0]==='百'&&after.startsWith('分之')) continue;
        const rawUnit = after.match(unitExpression)?.[1] ?? '';
        const subject = subjects.flatMap(([field, expression]) => [...before.matchAll(expression)].map(subject => ({field, end:subject.index + subject[0].length, length:subject[0].length})))
            .sort((a,b) => b.end-a.end || b.length-a.length)[0];
        const percentPrefix = /百分之$/u.test(before);
        // Ordinary Chinese action counts ("一张", "两侧") are not weather facts.
        if (!/\d/u.test(match[0]) && !rawUnit && !percentPrefix && !/[百千万]/u.test(match[0]) &&
            (!subject || !/^(?:为|是|约|大约|近|不足|不到|超过|至少|至多|不超过|不低于)*$/u.test(before.slice(subject.end)))) continue;
        const rangeUnit = after.match(/^[—至到~–-]\s*(?:-?\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千万]+(?:点[零〇一二三四五六七八九]+)?)(度|级|%)/u)?.[1]??'';
        const unit = percentPrefix ? '%' : normalizeUnit(rawUnit||rangeUnit);
        const duration = ['min','h','s'].includes(unit);
        const durationSubject=[...before.matchAll(/剩余(?:窗口)?|还剩|尚余|余下|还有|仍有|可用(?:时长)?|总时长|总共|窗口(?:时长)?|持续/gu)].at(-1);
        const field = duration ? subject&&(!durationSubject||subject.end>durationSubject.index+durationSubject[0].length) ? subject.field : durationSubject && /剩余|还剩|尚余|余下|还有|仍有|可用/u.test(durationSubject[0]) ? 'remainingDuration' : 'duration'
            : unit === 'nm' ? 'wavelength' : subject?.field ?? (unit === 'level' ? 'level' : 'unknown');
        const tail = before.slice(duration ? durationSubject?.index??0 : subject?.end ?? 0).replace(/百分之$/u,'');
        const afterUnit=after.replace(unitExpression,'');
        const exactDuration=/(?:恰好|正好|精确|整)/u.test(tail)||/^整/u.test(afterUnit);
        const comparison: Comparison = /(?:不超过|不高于|不大于|至多|最多)$/u.test(tail) || /^(?:以下|以内)/u.test(afterUnit) ? 'lte'
            : /(?:不少于|不低于|不小于|至少)$/u.test(tail) || /^以上/u.test(afterUnit) ? 'gte'
            : /(?:不足|不到|少于|低于|小于|短于)$/u.test(tail) ? 'lt'
            : /(?:超过|多于|高于|大于|长于)$/u.test(tail) ? 'gt' : 'eq';
        // Historical program analyses omit native units in forms such as
        // "总短波约0使…". Only a clear end/separator/predicate may inherit the
        // field's native unit; an unknown explicit unit never does ("80成").
        const implicitUnit=/^\s*(?:$|[。！？；，、,\n]|使|让|令|会|可|的|时|并|且|但|利于)/u.test(after)?nativeUnits[field]??'':'';
        result.push({field, value:/\d/u.test(match[0]) ? Number(match[0]) : chineseNumber(match[0]), unit:unit || implicitUnit,
            approximate:(!duration||!exactDuration) && (duration || /约|大约|近/u.test(tail) || !!subject && /约/u.test(before.slice(subject.end-subject.length,subject.end))), digits:match[0].includes('点') ? match[0].split('点')[1].length : match[0].split('.')[1]?.length ?? 0,
            comparison, index:match.index});
    }
    return result;
}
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
    const program = [component.reasons,component.directDiffuse.reasons,component.contrast.reasons,component.transparency.reasons,component.change.reasons].flat().join('；');
    for (const claim of quantityClaims(program)) {
        if (claim.field === 'unknown') continue;
        quantities.push({field:claim.field,value:claim.value,unit:claim.unit,range:component.range,pointId,evidenceIds:component.evidenceIds,
            origin:'program',nativeStatistic:'published-program-precision',precision:claim.field==='wavelength' ? null : 10**-claim.digits});
    }
    // Use exactly the pairing preference employed by the deterministic model,
    // restricted to the actual direct/diffuse support and mean intervals.
    if (quantityClaims(program).some(claim => claim.field === 'directFraction')) {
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
    return quantities;
}
function converted(support: ProgramQuantity, unit: string) {
    const factor = support.unit === unit ? 1 : ({'m:km':.001,'km:m':1000,'m/s:km/h':3.6,'km/h:m/s':1/3.6,'min:h':1/60,'min:s':60} as Record<string,number>)[support.unit+':'+unit];
    return factor === undefined ? null : {value:support.value*factor,precision:support.precision === null ? null : support.precision*factor};
}
export function quantitySupported(claim: QuantityClaim, supports: ProgramQuantity[]): boolean {
    if (claim.field === 'unknown' || !Number.isFinite(claim.value)) return false;
    if (!claim.unit) return false;
    return supports.some(support => {
        if (claim.field !== support.field) return false;
        const conversion = converted(support,claim.unit || support.unit);
        if (!conversion) return false;
        const {value,precision}=conversion;
        // A rounded statement is an interval, not proof of a strict bound at
        // its centre. Derived raw values can independently prove that bound.
        const low=value-(precision??0)/2,high=value+(precision??0)/2;
        if (claim.comparison === 'lt') return high < claim.value;
        if (claim.comparison === 'lte') return high <= claim.value;
        if (claim.comparison === 'gt') return low > claim.value;
        if (claim.comparison === 'gte') return low >= claim.value;
        if (Math.abs(value-claim.value)<1e-9) return true;
        return claim.approximate && claim.digits<=6 && (precision===null || 10**-claim.digits>=precision) && Math.round(value*10**claim.digits)/10**claim.digits===claim.value;
    });
}

export function unsupportedQuantities(value: string, models: ModelArtifact, opportunityId: string | null, ranges: EvidenceRange[], physicalText: string): boolean {
    const components=models.photography.components.filter(component=>ranges.some(range=>overlap(component.range,range)));
    const windows=models.photography.windows.filter(window=>window.opportunityId===opportunityId && ranges.some(range=>overlap(window.range,range)));
    const supports=components.map(component=>componentQuantities(models,component));
    const physical=quantityClaims(physicalText).map(claim=>({field:claim.field,value:claim.value,unit:claim.unit,range:ranges[0],pointId:models.sunset.input.pointId,evidenceIds:[],origin:'program' as const,nativeStatistic:'program-fact',precision:null}));
    const clocks=[...value.normalize('NFKC').matchAll(/\d{1,2}:\d{2}/gu)];
    return quantityClaims(value).some(claim=>{
        if (clocks.some(clock=>claim.index>=clock.index && claim.index<clock.index+clock[0].length)) return false;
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
