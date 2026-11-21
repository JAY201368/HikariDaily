export type Comparison = 'eq' | 'lt' | 'lte' | 'gt' | 'gte';
export type QuantityClaim = {
    field: string; value: number; unit: string; approximate: boolean; exact: boolean;
    digits: number; comparison: Comparison; index: number; localScope?: true;
};
type Span = {index: number; end: number};
type FieldToken = Span & {field: string; text: string};
type NumberToken = Span & {
    raw: string; value: number; digits: number; numberIndex: number;
    unit: string; unitEnd: number; percentPrefix: boolean; invalidUnit: boolean;
};
export type QuantityText = {
    text: string;
    clauses: (Span & {text: string; sentenceStart: number})[];
    clocks: (Span & {text: string})[];
    claims: QuantityClaim[];
};

const subjects: [string, RegExp][] = [
    ['visibility', /能见度/gu], ['windSpeed', /风速/gu], ['windGust', /阵风/gu], ['temperature', /气温|温度/gu],
    ['humidity', /相对湿度|湿度/gu], ['cloudTotal', /总云量|云量/gu], ['lowCloud', /低层最大云覆盖/gu], ['effectiveCloud', /有效云覆盖/gu],
    ['shortwaveRadiation', /(?:总)?短波(?:辐射)?|总辐射/gu], ['directRadiationHorizontal', /水平(?:面)?直射辐射/gu], ['diffuseRadiation', /散射辐射/gu],
    ['directFraction', /水平直射(?:约)?占直射与散射之和|水平直射(?:约)?占直散射合量|直射比例|直射占比/gu],
    ['hourlyPrecipitation', /小时(?:降水|雨量)/gu], ['precipitation', /降水量|雨量/gu], ['aerosolOpticalDepth550', /AOD|气溶胶光学厚度/giu],
    ['overallLevel', /整体(?:评估)?(?:等级|评分|评级)?/gu], ['peakLevel', /局部峰值|峰值/gu], ['level', /机会(?:等级)?|物理等级|模型(?:等级|机会)|等级|评分/gu],
    ['azimuth', /方位(?:角)?/gu], ['elevation', /仰角|高度角/gu], ['pressure', /压力|气压/gu],
    ['remainingDuration', /剩余(?:窗口)?(?:时长)?|还剩|尚余|余下|还有|仍有|可用(?:时长)?/gu],
    ['duration', /总时长|总共|窗口(?:时长)?|持续/gu],
    ['activeDuration', /(?:满足着色条件|着色持续|有色持续)(?:的)?(?:时长|时间)?|着色时长|有色时长/gu],
    ['colouredAreaTime', /(?:着色)?面积时间(?:积分|积)?/gu],
];
// In this construction 窗口 identifies the object and 还剩 identifies
// the numeric field. The longer subject owns both spans.
const blockSubjects: typeof subjects = [
    ['remainingDuration', /(?:窗口|时段)(?:目前|现在)?(?:还剩|剩余|尚余|余下)/gu],
    ...subjects,
];
const unitExpression = /^\s*(天空(?:面积)?比例[×·*]分钟|公里每小时|米每秒|瓦\/平方米|瓦每平方米|摄氏度|小时|分钟|秒钟|公里|千米|毫米|纳米|百帕|档|级|度|米|秒|km\/h|m\/s|W\/m2|hPa|km|mm|min|nm|m|h|s|°C|%)/u;
const normalizeUnit = (unit: string) => /^天空(?:面积)?比例[×·*]分钟$/u.test(unit) ? 'sky-fraction*min' : ({'公里':'km','千米':'km','米':'m','毫米':'mm','米每秒':'m/s','公里每小时':'km/h','瓦/平方米':'W/m2','瓦每平方米':'W/m2','摄氏度':'°C','度':'deg','级':'level','档':'level','纳米':'nm','百帕':'hPa','分钟':'min','小时':'h','秒':'s','秒钟':'s'} as Record<string,string>)[unit] ?? unit;
const nativeUnits: Record<string,string> = {visibility:'m',windSpeed:'m/s',windGust:'m/s',temperature:'°C',precipitation:'mm',hourlyPrecipitation:'mm',shortwaveRadiation:'W/m2',directRadiationHorizontal:'W/m2',diffuseRadiation:'W/m2',overallLevel:'level',peakLevel:'level',level:'level',azimuth:'deg',elevation:'deg',pressure:'hPa',directFraction:'%',lowCloud:'%',effectiveCloud:'%',cloudTotal:'%',humidity:'%',aerosolOpticalDepth550:'1',activeDuration:'min',colouredAreaTime:'sky-fraction*min'};
const chineseDigits: Record<string, number> = {'零':0,'〇':0,'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9};
const numberExpression = /(百分之\s*)?(-?\d+(?:\.\d+)?|[-负]?[零〇一二两三四五六七八九十百千万]+(?:点[零〇一二三四五六七八九]+)?)/gu;
const modifiers = '不超过|不高于|不大于|不少于|不低于|不小于|大约|不足|不到|少于|低于|小于|短于|超过|多于|高于|大于|长于|至少|至多|最多|恰好|正好|精确|只有|仅|整|约|近';
const beforeFieldGap = new RegExp(`^(?:\\s|${modifiers}|晚霞|预报|预计|计算|模型|达到|亦|均|都|同|为|是|有|的|[:=])*$`, 'u');
const afterFieldGap = /^(?:\s|的|以下|以内|以上|整柱|整(?!柱))*$/u;
const fieldChainGap = /^(?:\s|晚霞|模型|预报|的|与|和|及|或|、|,|[/])*$/u;
const coordinationGap = /^(?=[\s\S]*[与和及、,])(?:\s|晚霞|模型|预报|与|和|及|、|,)+$/u;
const valueListGap = new RegExp(`^(?=[\\s\\S]*[与和及、,])(?:\\s|与|和|及|、|,|${modifiers})+$`, 'u');
const prefixModifiers = new RegExp(`(?:\\s|${modifiers})*$`, 'u');
const suffixModifiers = /^(?:\s|以下|以内|以上|整(?!柱))*/u;
// A following clause predicate ends the quantity phrase, permitting its known
// native unit. Unknown unit suffixes remain part of the unresolved phrase.
const nativeUnitBoundary = /^\s*(?:$|使|让|令|会|可|的|时|并|且|但|利于|支持|支撑|与|和|及)/u;
const comparisons: [Comparison, RegExp][] = [
    ['lte', /不超过|不高于|不大于|至多|最多|以下|以内/gu],
    ['gte', /不少于|不低于|不小于|至少|以上/gu],
    ['lt', /不足|不到|少于|低于|小于|短于/gu],
    ['gt', /超过|多于|高于|大于|长于/gu],
];
const comparisonExpression = new RegExp([...comparisons.flatMap(([, expression]) => expression.source.split('|'))].sort((a,b) => b.length-a.length).join('|'), 'gu');

function chineseInteger(value: number): string {
    if (value === 0) return '零';
    if (value >= 10000) {
        const rest = value % 10000;
        return chineseInteger(Math.floor(value/10000))+'万'+(rest ? (rest<1000?'零':'')+chineseInteger(rest) : '');
    }
    const digits='零一二三四五六七八九', units=['','十','百','千'];
    let result='', zero=false;
    for (let power=3; power>=0; power--) {
        const digit=Math.floor(value/10**power)%10;
        if (digit) {if (zero) result+='零'; result+=digits[digit]+units[power]; zero=false;}
        else if (result && value%10**power) zero=true;
    }
    return value<20 ? result.replace(/^一十/u,'十') : result;
}
function chineseNumber(token: string): number {
    const negative=/^[-负]/u.test(token), [integer, decimal]=token.replace(/^[-负]/u,'').split('点');
    let value=0, section=0, digit=0;
    if (!/[十百千万]/u.test(integer)) value=Number([...integer].map(c => chineseDigits[c]).join(''));
    else {
        for (const c of integer) {
            if (c in chineseDigits) digit=chineseDigits[c];
            else if (c==='万') {value+=(section+digit)*10000; section=0; digit=0;}
            else {section+=(digit||1)*({'十':10,'百':100,'千':1000}[c]??NaN); digit=0;}
        }
        value+=section+digit;
        if (chineseInteger(value)!==integer.replace(/两/gu,'二').replace(/〇/gu,'零')) return NaN;
    }
    return (negative?-1:1)*(value+(decimal ? Number('0.'+[...decimal].map(c => chineseDigits[c]).join('')) : 0));
}

/** All spans below refer to this one NFKC string. Decimal points and clock
 * colons are lexical content; comma/list punctuation ends a quantity clause. */
function clauses(text: string, blockPublication: boolean): QuantityText['clauses'] {
    const result: QuantityText['clauses']=[];
    const lists=respectiveListSpans(text, blockPublication);
    let start=0, sentenceStart=0;
    for (let index=0; index<=text.length; index++) {
        const char=text[index], decimal=char==='.' && /\d/u.test(text[index-1]??'') && /\d/u.test(text[index+1]??'');
        if ((index!==text.length && !/[。.!?;,、\r\n]/u.test(char)) || decimal || /[,、]/u.test(char??'') && lists.some(span=>index>=span.index&&index<span.end)) continue;
        if (index>start) result.push({index:start,end:index,text:text.slice(start,index),sentenceStart});
        start=index+1;
        if (!/[,、]/u.test(char??'')) sentenceStart=start;
    }
    return result;
}
function fieldTokens(text: string, blockPublication: boolean): FieldToken[] {
    const all=(blockPublication ? blockSubjects : subjects).flatMap(([field, expression]) =>
        [...text.matchAll(expression)].map(match => ({field,text:match[0],index:match.index,end:match.index+match[0].length})));
    // A named field owns its complete span: "整体等级" is not also "等级".
    return all.filter(token => !all.some(other => other!==token && other.index<=token.index && other.end>=token.end && other.end-other.index>token.end-token.index)).sort((a,b) => a.index-b.index);
}
function numberTokens(text: string, clocks: QuantityText['clocks'], offset: number, fields: FieldToken[]): NumberToken[] {
    const result: NumberToken[]=[];
    let consumed=0;
    for (const match of text.matchAll(numberExpression)) {
        if (match.index<consumed || clocks.some(clock => match.index+offset>=clock.index && match.index+offset<clock.end)) continue;
        const numberIndex=match.index+(match[1]?.length??0);
        // Chinese numeral glyphs can also begin a declared unit (千米/百帕).
        // Prefer the longest unit whose preceding number is valid, rather than
        // greedily swallowing the unit into an invalid number such as 二十五千.
        const unitCandidates=Array.from({length:match[2].length},(_,offset)=>{
            const raw=match[2].slice(0,match[2].length-offset), end=numberIndex+raw.length;
            return {raw,end,unitMatch:text.slice(end).match(unitExpression),value:/\d/u.test(raw)?Number(raw):chineseNumber(raw)};
        }).filter(candidate=>candidate.unitMatch && Number.isFinite(candidate.value))
            .sort((a,b)=>b.unitMatch![1].length-a.unitMatch![1].length || b.end-a.end);
        const {raw,end,unitMatch}=unitCandidates[0]??{raw:match[2],end:match.index+match[0].length,unitMatch:text.slice(match.index+match[0].length).match(unitExpression)};
        const unitEnd=end+(unitMatch?.[0].length??0), tail=text.slice(unitEnd);
        const followingField=fields.some(field => field.index>=unitEnd && /^\s*$/u.test(text.slice(unitEnd,field.index)));
        const invalidUnit=!!unitMatch && ((/^[A-Za-z0-9/%]/u.test(tail) && !followingField) || !!tail.match(unitExpression)) || !!match[1] && !!unitMatch;
        result.push({index:match.index,end,raw,value:/\d/u.test(raw)?Number(raw):chineseNumber(raw),digits:raw.split(/[.点]/u)[1]?.length??0,
            numberIndex,unit:match[1]?'%':normalizeUnit(unitMatch?.[1]??''),unitEnd,percentPrefix:!!match[1],invalidUnit});
        consumed=unitEnd;
    }
    return result;
}
/** Commas remain clause boundaries except inside explicit respectively lists.
 * The span is established by adjacent field/value tokens, so a later sentence
 * cannot donate a missing field or value. */
function respectiveListSpans(text: string, blockPublication: boolean): Span[] {
    if (!text.includes('分别')) return [];
    const fields=fieldTokens(text, blockPublication);
    const clocks=[...text.matchAll(/\d{1,2}:\d{2}/gu)].map(match=>({text:match[0],index:match.index,end:match.index+match[0].length}));
    const numbers=numberTokens(text,clocks,0,fields), result: Span[]=[];
    for (const marker of text.matchAll(/分别/gu)) {
        let fieldIndex=fields.findLastIndex(field=>field.end<=marker.index);
        let numberIndex=numbers.findIndex(number=>number.index>=marker.index+2);
        if (fieldIndex<0 || numberIndex<0 || !/^\s*$/u.test(text.slice(fields[fieldIndex].end,marker.index)) ||
            !beforeFieldGap.test(text.slice(marker.index+2,numbers[numberIndex].index))) continue;
        while (fieldIndex>0 && coordinationGap.test(text.slice(fields[fieldIndex-1].end,fields[fieldIndex].index))) fieldIndex--;
        while (numberIndex+1<numbers.length && valueListGap.test(text.slice(numbers[numberIndex].unitEnd,numbers[numberIndex+1].index))) numberIndex++;
        result.push({index:fields[fieldIndex].index,end:numbers[numberIndex].unitEnd});
    }
    return result;
}

type Binding = {fields: FieldToken[]; shared: boolean; invalid: boolean; inheritedUnit?: string; modifiers?: string};

/** Direct phrase edges establish ownership before coordination is considered.
 * A field already attached to its own value cannot leak into its neighbour. */
function quantityBindings(text: string, numbers: NumberToken[], fields: FieldToken[]): Binding[] {
    const bindings: Binding[] = numbers.map(token => ({
        fields: fields.filter(field => field.end <= token.index && beforeFieldGap.test(text.slice(field.end, token.index)) ||
            field.index >= token.unitEnd && afterFieldGap.test(text.slice(token.unitEnd, field.index))),
        shared: false, invalid: false,
    }));
    const groups: FieldToken[][] = [];
    for (const field of fields) {
        const group = groups.at(-1);
        if (group && fieldChainGap.test(text.slice(group.at(-1)!.end, field.index))) group.push(field);
        else groups.push([field]);
    }
    for (const group of groups.filter(group => group.length > 1)) {
        const lastField = group.at(-1)!;
        const firstNumber = numbers.findIndex(token => token.index >= lastField.end);
        const predicate = firstNumber < 0 ? '' : text.slice(lastField.end, numbers[firstNumber].index);
        const respective = predicate.trimStart().startsWith('分别') && beforeFieldGap.test(predicate.trimStart().slice(2));
        if (respective) {
            let lastNumber = firstNumber;
            while (lastNumber + 1 < numbers.length && valueListGap.test(text.slice(numbers[lastNumber].unitEnd, numbers[lastNumber + 1].index))) lastNumber++;
            const values = numbers.slice(firstNumber, lastNumber + 1);
            const otherOwner = bindings.some((binding, index) => index < firstNumber && binding.fields.some(field => group.includes(field)));
            const valid = !otherOwner && values.length === group.length &&
                group.slice(1).every((field,index)=>coordinationGap.test(text.slice(group[index].end,field.index)));
            for (let index = firstNumber; index <= lastNumber; index++) {
                const binding = bindings[index];
                binding.invalid ||= !valid || binding.fields.some(field => !group.includes(field));
                binding.fields = valid ? [group[index - firstNumber]] : group;
                binding.modifiers = predicate.match(prefixModifiers)![0];
                // A respective list can share a trailing unit only across fields
                // with the same native dimension. Different dimensions need units.
                if (!numbers[index].unit && new Set(group.map(field => nativeUnits[field.field])).size === 1)
                    binding.inheritedUnit = values.at(-1)!.unit;
            }
            continue;
        }
        const owners = bindings.flatMap((binding, index) => binding.fields.some(field => group.includes(field)) ? [index] : []);
        const shared = /均|都|同为/u.test(predicate) && beforeFieldGap.test(predicate) &&
            group.slice(1).every((field,index)=>coordinationGap.test(text.slice(group[index].end,field.index)));
        if (shared && owners.length === 1 && owners[0] === firstNumber) {
            const binding = bindings[firstNumber];
            binding.invalid ||= binding.fields.some(field => !group.includes(field));
            binding.fields = group;
            binding.shared = true;
            let next=firstNumber+1;
            while (next<numbers.length && valueListGap.test(text.slice(numbers[next-1].unitEnd,numbers[next].index))) {
                binding.invalid=true;
                bindings[next].invalid=true;
                next++;
            }
            continue;
        }
        const allOwned = group.every(field => bindings.some(binding => binding.fields.includes(field)));
        const coordinated = group.slice(1).every((field, position) => coordinationGap.test(text.slice(group[position].end, field.index)));
        for (const index of owners) {
            // Coordinated fields each with a direct value retain independent
            // ownership. Unowned coordinated fields and adjacent field conflicts
            // have no unique interpretation and must remain invalid.
            if (!allOwned || !coordinated || owners.length < group.length) bindings[index].invalid = true;
        }
    }
    return bindings;
}
function clauseClaims(clause: QuantityText['clauses'][number], clocks: QuantityText['clocks'], blockPublication: boolean): QuantityClaim[] {
    const {text}=clause, fields=fieldTokens(text, blockPublication), numbers=numberTokens(text,clocks,clause.index,fields);
    const bindings=quantityBindings(text,numbers,fields);
    const result: QuantityClaim[]=[];
    for (let index=0; index<numbers.length; index++) {
        const token=numbers[index];
        let first=index, last=index;
        while (first>0 && /^[—至到~–-]\s*$/u.test(text.slice(numbers[first-1].unitEnd,numbers[first].index))) first--;
        while (last+1<numbers.length && /^[—至到~–-]\s*$/u.test(text.slice(numbers[last].unitEnd,numbers[last+1].index))) last++;
        const binding=bindings[index];
        const attached=bindings.slice(first,last+1).flatMap(binding => binding.fields), fieldNames=new Set(attached.map(field => field.field));
        let unit=token.unit || binding.inheritedUnit || '';
        // Program angular/level ranges use a single trailing unit (10—20度).
        if (!unit && first!==last && ['deg','level','%'].includes(numbers[last].unit)) unit=numbers[last].unit;
        let field=fieldNames.size===1 ? [...fieldNames][0] : 'unknown';
        const duration=['min','h','s'].includes(unit);
        if (!fieldNames.size) {
            const allFieldsOwned=fields.every(subject=>bindings.some(binding=>binding.fields.includes(subject)));
            field=duration?'duration':allFieldsOwned && unit==='level'?'level':allFieldsOwned && unit==='nm'?'wavelength':'unknown';
        }
        // A wavelength can qualify AOD; it is not the optical-depth value.
        if (unit==='nm' && fieldNames.size===1 && fieldNames.has('aerosolOpticalDepth550')) field='wavelength';
        const before=text.slice(0,token.index), ownPrefix=before.match(prefixModifiers)![0];
        const prefix=ownPrefix.trim() ? ownPrefix : binding.modifiers??ownPrefix;
        const suffix=text.slice(token.unitEnd).match(suffixModifiers)![0];
        const exact=/(?:恰好|正好|精确|整)/u.test(prefix+suffix);
        const operators=[...new Set([...(prefix+suffix).matchAll(comparisonExpression)].map(match => comparisons.find(([,expression]) => new RegExp(`^(?:${expression.source})$`,'u').test(match[0]))![0]))];
        // Chinese action counters without a field or declared unit are prose.
        // Explicit weather fields, percentages and time units remain claims.
        if (!/\d/u.test(token.raw) && !unit && !token.percentPrefix && !/[百千万]/u.test(token.raw) && !attached.length) continue;
        const following=text.slice(Math.max(token.unitEnd,...attached.filter(subject => subject.index>=token.end).map(subject => subject.end)));
        const outputFields=binding.shared ? [...fieldNames] : [field];
        for (const outputField of outputFields) {
            let claimField=outputField, claimUnit=unit;
            if (!claimUnit && nativeUnitBoundary.test(following)) claimUnit=nativeUnits[claimField]??'';
            if (token.invalidUnit || operators.length>1 || bindings.slice(first,last+1).some(binding=>binding.invalid)) claimField='unknown';
            const subjectStart=Math.min(token.index,...attached.map(subject=>subject.index));
            const subjectPrefix=text.slice(0,subjectStart).split(/且|而|但/u).at(-1)!;
            const localScope=/(?:本|此|该|当前|这个)(?:窗(?:口)?|时段)/u.test(subjectPrefix);
            result.push({field:claimField,value:token.value,unit:claimUnit,approximate:!exact && (duration && !blockPublication || /约|近/u.test(prefix) || attached.some(subject => /约/u.test(subject.text))),
                exact,digits:token.digits,comparison:operators[0]??'eq',index:clause.index+token.numberIndex,...(localScope?{localScope:true as const}:{})});
        }
    }
    return result;
}

/** Bounded prose grammar, shared by quantity, field, comparison and clock
 * validation. Unsupported constructions stay claims with no valid binding. */
export function parseQuantityText(original: string, {blockPublication = false} = {}): QuantityText {
    const text=original.normalize('NFKC');
    const document: QuantityText={text,clauses:clauses(text, blockPublication),clocks:[...text.matchAll(/\d{1,2}:\d{2}/gu)].map(match => ({text:match[0],index:match.index,end:match.index+match[0].length})),claims:[]};
    document.claims=document.clauses.flatMap(clause => clauseClaims(clause,document.clocks,blockPublication));
    return document;
}
export const quantityClaims = (original: string): QuantityClaim[] => parseQuantityText(original).claims;

const weatherContext = /天气|预报|实测|云(?:量|层|覆盖)|能见度|气温|温度|风(?:力|速|级)|阵风|湿度|直射(?:比|辐射)|辐照|辐射|降水|下雨|降雨|雨量|降雪|晚霞|霞色|着色|气压|污染|空气质量|太阳高度/u;
const timingContext = /(?:窗口|(?:本|此|该)窗|时段|日[出落]|今[天晚晨]|明[天早晚]|清晨|凌晨|早上|上午|中午|下午|傍晚|黄昏|夜间|开始|结束|截至|预留)/u;
const clockOrDate = /\d{1,2}点(?!位|钟头|布光|透视)|[零〇一二两三四五六七八九十]+点(?:半|整|[零〇一二三四五六七八九十\d]+分(?!钟))|\d{1,2}时(?:[\d一二三四五六七八九十]+分|整)|(?:\d{4}年)?\d{1,2}月\d{1,2}[日号]|\d{4}[-/]\d{1,2}[-/]\d{1,2}/u;
const actionCount = /^-?\d+(?:\.\d+)?\s*(?:张|组|次|帧|部|台|套|个(?:机位|画面|角度|画幅))/u;
const unresolvedTime = /[零〇一二两三四五六七八九十\d]+(?:点(?!位|钟头|布光|透视|[零〇一二三四五六七八九十]+(?:分钟|小时|秒))|时(?!段|间|机|光|钟|长|分|候)|刻钟)|半(?:小时|钟头)/u;
const unparsedWeatherNumber = /[一二两三四五六七八九十半几数]成|[半几数][级度]|[零〇一二两三四五六七八九十半\d]+倍|翻倍|倍增|减半|归零/u;

export function factualQuantityFindings(value: string) {
    const parsed = parseQuantityText(value, {blockPublication: true});
    let unresolved = clockOrDate.test(parsed.text);
    const quantities = parsed.clauses.flatMap(clause => {
        const local = parsed.claims.filter(claim => claim.index >= clause.index && claim.index < clause.end);
        const weather = weatherContext.test(clause.text);
        const timing = timingContext.test(clause.text);
        if (weather) {
            unresolved ||= unparsedWeatherNumber.test(clause.text) || [...clause.text.matchAll(/百分之\s*/gu)].some(match =>
                !local.some(claim => claim.unit === '%' && claim.index === clause.index + match.index + match[0].length));
        }
        if (timing && !weather) unresolved ||= unresolvedTime.test(clause.text);
        return local.filter(claim => !['unknown', 'duration', 'wavelength'].includes(claim.field) ||
            weather && !actionCount.test(parsed.text.slice(claim.index, clause.end)) ||
            timing && ['min', 'h', 's'].includes(claim.unit))
            .map(claim => ({claim, clause}));
    });
    return {...parsed, quantities, unresolved};
}

/** A value in a declared fact field or a weather/time assertion needs a typed
 * reference. Camera settings, action counts and words such as 半身 stay prose. */
export function containsFactualQuantity(value: string): boolean {
    const {clocks, quantities, unresolved} = factualQuantityFindings(value);
    return !!(clocks.length || quantities.length || unresolved);
}
