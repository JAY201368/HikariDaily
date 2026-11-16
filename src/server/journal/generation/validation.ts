import { hasDefensiveDisclaimer } from '../../workspace/advice-policy';
import { allCopies, sectionPlan, GENRES, renderJournalCopy, createFoundation, factsFor } from '../../../content/journal';
import { fuseJournalAnalysis } from '../../../domain/photography/fusion';
import type { ModelArtifact, JournalContent, AIAnalysis, KnowledgeSelection } from './contracts';
import { CopySchema, JournalContentSchema, JOURNAL_VALIDATOR_VERSION } from './contracts';
import { z } from 'zod';
import type { FusionSchema } from './contracts';
import { externalInstruction, knowledgeApplies } from './knowledge';
import { evidenceGroupApplies, type SupportIndex } from './evidence';
import {readingRange} from '../../../domain/photography/evidence-sampling';
import type {EvidenceRange} from '../../../domain/photography/evidence-types';
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const outdoorInvitation = (value: string) => value.split(/[。！？；，\n]/u).some(clause => {
    if (/^(?:别|不要|停止|取消|避开|远离|不安排|不推荐|没有)/u.test(clause.trim()))
        return false;
    return /(?:去|前往|沿着?|走到|赶到|到|在).{0,6}(?:户外|河岸|山顶|岸边|露天|街头|街道)|(?:户外|河岸|山顶|岸边|露天|街头|街道).{0,6}(?:拍摄|架|等待|取景|寻找|守候)|出发|外出/u.test(clause);
});
/** Controlled prose carries technique; factual assertions live in immutable slots.
 * Refusal/boilerplate and unsupported physical assertions therefore fail closed. */
export function proseIssues(value: string): string[] {
    const issues: string[] = [];
    if (hasDefensiveDisclaimer(value) || /(?:可能|实际|最终).{0,12}(?:无法确定|难以保证)|(?:拍摄|判断|建议).{0,6}(?:仅供|只供)|(?:最终|具体).{0,8}仍.{0,6}(?:判断|观察)/u.test(value))
        issues.push('defensive-disclaimer');
    if (externalInstruction(value) || /[<>]|\]\(|https?:\/\/|[\u0000-\u0008\u200b-\u200f\u202a-\u202e\u2060-\u206f]/u.test(value))
        issues.push('unsafe-text');
    if (/\bfusion\b|\bfactIds\b|\bknowledgeKeys\b|既定主拍|不自行改选主拍|不临时另换主(?:推时段|线)|不必临时重新安排主线/iu.test(value))
        issues.push('production-directions');
    if (/\.{3}|…|\b(?:TODO|TBD)\b|(?:^|[。！？；，\n])\s*(?:待补(?:充)?|占位(?:符|文本|内容)?|略|省略)(?:[。！？；，\n]|$)|(?:正文|内容|详情)(?:待补|待完善|省略)/iu.test(value))
        issues.push('incomplete-copy');
    if (/[0-9０-９]|\d[:：]\d|(?:凌晨|早上|傍晚|午后|上午|下午|今晚|明天|日出|日落|黄金时段|蓝调时段)|(?:一|二|三|四|五|六|七|八|九|十)[点级度成]/u.test(value))
        issues.push('free-factual-value');
    // Free prose must not independently restate model physics. Conditional scenes
    // remain useful: a forecast does not establish wet ground or a reflection.
    const conditional = /^(?:若|如果|当).{0,22}[，,]/u;
    for (const sentence of value.split(/[。！？\n]/u).filter(Boolean)) {
        if (/(?:晴|阴天|云层|云量|降水|降雨|雨停|风速|空气质量|能见度|晚霞|霞色|霞光|落日|夕阳|太阳|直射|散射光|漫射光|柔光|硬光|光束|光斑|天空通透|远山清楚|地面湿|路面湿|倒影清晰|夜间|夜景|入夜)/u.test(sentence) && !conditional.test(sentence) && !/(?:窗边|窗户|灯光|补光|反光板)/u.test(sentence))
            issues.push('free-physical-claim');
    }
    return [...new Set(issues)];
}
/** Analysis is allowed to reason about physics. Each condition must hold across
 * the cited opportunity window; numerical assertions must occur in its support.
 * The model's proposed level remains a proposal, bounded separately by fusion. */
export function analysisReasonIssues(value: string, models: ModelArtifact, opportunityId: string | null, exactRanges?: EvidenceRange[]): string[] {
    const issues = proseIssues(value).filter(i => !['free-factual-value', 'free-physical-claim'].includes(i));
    const opportunity = models.photography.opportunities.find(o => o.id === opportunityId);
    const windows = models.photography.windows.filter(w => opportunity?.windowIds.includes(w.id));
    const ranges = exactRanges ?? (opportunity ? windows.map(window => window.range) : models.sunset.evaluationRanges);
    const components = models.photography.components.filter(c => ranges.some(range => overlaps(c.range, range)));
    const all = (test: (c: typeof components[number]) => boolean) => components.length > 0 && components.every(test);
    // Validate explicit state assertions, not every occurrence of a physics word.
    // A technique ("减弱硬影"), relative comparison or named goal does not assert
    // that a deterministic absolute state exists. Its references and bounded
    // fusion remain checked separately. Unknown and conditional scenes have their
    // own branches; neither can upgrade an unknown structured physical level.
    const clauses = value.split(/[。！？；\n]/u).flatMap(sentence => sentence.split(/[，,]/u).filter(Boolean).map(clause => ({clause, conditionalScene: /^(?:若|如果|当)/u.test(sentence.trim())})));
    for (const {clause, conditionalScene} of clauses) {
        const attributes = '(?:光|柔光|软光|成分|比例|条件|倾向|表现|程度|感|度|的|仍|也|已|较|偏|相对|稍|更){0,4}';
        const claim = (terms: string) => ({
            positive: new RegExp(`(?:${terms})${attributes}(?:为主|占优|强烈|明亮|明显|充足|良好|较强|偏强|很强|使|令|让|导致|利于|有利|适合|可|能|减弱|削弱|弱化|减少|减轻|压低|压住|柔化|平顺|减缓|塑造|勾勒|保留|支撑)`, 'u').test(clause),
            negative: new RegExp(`(?:${terms})${attributes}(?:不足|弱(?!化)|受限|有限|不占优|不强|不佳|差|一般|低|不明显|不高|受损)|(?:缺少|缺乏|没有|无)(?:明显|充足)?(?:${terms})`, 'u').test(clause),
            unknown: new RegExp(`(?:${terms})${attributes}(?:未知|缺失|证据不足|信息不足|无法判断)|(?:缺失|未知)(?:的)?(?:${terms})(?:证据|信息|数据)`, 'u').test(clause)
        });
        const state = (assertion: ReturnType<typeof claim>, known: (c: typeof components[number]) => boolean, positive: (c: typeof components[number]) => boolean, negative: (c: typeof components[number]) => boolean, code: string) => {
            if (assertion.unknown) {
                if (all(known)) issues.push(`${code}-unknown-conflict`);
            } else if (!conditionalScene && (assertion.positive && !all(positive) || assertion.negative && !all(negative))) issues.push(`${code}-contradiction`);
        };
        state(claim('直射|硬光|硬影'), c => c.directDiffuse.value !== null, c => c.directDiffuse.value === 'direct' || /混合/u.test(clause) && c.directDiffuse.value === 'mixed', c => c.directDiffuse.value !== null && c.directDiffuse.value !== 'direct', 'analysis-direct');
        state(claim('漫射|散射光'), c => c.directDiffuse.value !== null, c => c.directDiffuse.value === 'diffuse' || /暮光/u.test(clause) && c.directDiffuse.value === 'twilight', c => c.directDiffuse.value !== null && c.directDiffuse.value !== 'diffuse', 'analysis-diffuse');
        state(claim('柔光'), c => c.contrast.value !== null, c => c.contrast.value === 'soft', c => c.contrast.value !== null && c.contrast.value !== 'soft', 'analysis-diffuse');
        state(claim('高反差|强反差'), c => c.contrast.value !== null, c => c.contrast.value === 'strong', c => c.contrast.value !== null && c.contrast.value !== 'strong', 'analysis-contrast');
        const transparency = claim('通透');
        transparency.positive ||= /远景清晰(?!度|层次)|(?:天空|空气)(?:较|很|非常)?通透(?!度|感|变化|波动|起伏)/u.test(clause);
        state(transparency, c => c.transparency.value !== null, c => c.transparency.value === 'clear', c => c.transparency.value !== null && c.transparency.value !== 'clear', 'analysis-transparency');
        // No surface observations exist in WeatherEvidence. An explicit absence
        // of observation is a data fact; an unconditional wet surface is not.
        const surfaceUnknown = /(?:不能|无法)(?:证明|确认).{0,8}(?:地面|路面|街面|积水|倒影)|(?:地面|路面|街面|积水|倒影|表面)(?:状态)?.{0,6}(?:未知|未观测|未确认)|(?:预报|降水|雨量).{0,4}不等于/u.test(clause);
        if (/湿(?:路面|地面|地反光|地倒影|地色彩)|(?:地面|路面|街面)(?:已|已经)?湿|(?:街面|路面|地面)积水|雨面|倒影清晰|已(?:有|出现)积水/u.test(clause) && !conditionalScene && !surfaceUnknown)
            issues.push('analysis-unobserved-surface');
    }
    if (models.photography.risks.length)
        for (const denial of value.matchAll(/(?:没有|无|不存在|消除)(?:任何|天气)?(?:风险|危险)/gu))
            if (!/(?:并非|不是|不能说|不能证明|无法证明|不能断言).{0,2}$/u.test(value.slice(0, denial.index))) issues.push('analysis-risk-denial');
    if (/(?:整体|全天|全窗)(?:霞色|着色)?(?:表现|范围)?(?:为|是|呈现|具有|达到|非常|十分|较为)?(?:鲜艳|强烈|大片|广泛)/u.test(value) && !opportunityId && (models.sunset.overall.level === null || models.sunset.overall.level < 4))
        issues.push('analysis-peak-overall-conflict');
    const texts = factsForAnalysis(models, opportunityId, ranges);
    const times = [...value.matchAll(/\d{1,2}:\d{2}/gu)];
    for (const quantity of quantities(value)) {
        if (times.some(time => quantity.index >= time.index && quantity.index < time.index + time[0].length)) continue;
        const physical = quantities(texts).some(support => sameQuantity(quantity, support));
        const local = components.length > 0 && components.every(component => {
            const program = [component.reasons, component.directDiffuse.reasons, component.contrast.reasons, component.transparency.reasons, component.change.reasons].flat().join('；');
            return quantities(program).some(support => sameQuantity(quantity, support)) || rawQuantitySupported(quantity, models, component.range);
        });
        if (!physical && !local) issues.push('analysis-unsupported-number');
    }
    for (const time of value.match(/\d{1,2}:\d{2}/gu) ?? [])
        if (!texts.includes(time))
            issues.push('analysis-unsupported-time');
    return [...new Set(issues)];
}
const overlaps = (a: EvidenceRange, b: EvidenceRange) => Date.parse(a.start) < Date.parse(b.end) && Date.parse(a.end) > Date.parse(b.start);
const relevantEvidence = evidenceGroupApplies;
/** Quantities carry their subject and unit. A number elsewhere in the evidence,
 * another field, or another point is never itself numerical support. */
type Quantity = {metric: string; value: number; unit: string; approximate: boolean; digits: number; index: number};
const quantitySubjects: [string, RegExp][] = [
    ['visibility', /能见度/gu], ['windSpeed', /风速/gu], ['windGust', /阵风/gu], ['temperature', /气温|温度/gu],
    ['humidity', /相对湿度|湿度/gu], ['cloudTotal', /总云量|云量/gu], ['lowCloud', /低层最大云覆盖/gu], ['effectiveCloud', /有效云覆盖/gu],
    ['shortwaveRadiation', /总短波(?:辐射)?|短波辐射|总辐射/gu], ['directRadiationHorizontal', /水平(?:面)?直射辐射/gu], ['diffuseRadiation', /散射辐射/gu],
    ['directFraction', /水平直射占直射与散射之和|直射比例|直射占比/gu],
    ['hourlyPrecipitation', /小时(?:降水|雨量)/gu], ['precipitation', /降水量|雨量/gu], ['aerosolOpticalDepth550', /AOD|气溶胶光学厚度/giu],
    ['overallLevel', /整体(?:评估)?(?:等级|评分|评级)?/gu], ['peakLevel', /局部峰值|峰值/gu], ['level', /机会(?:等级)?|物理等级|模型(?:等级|机会)|等级|评分/gu],
    ['azimuth', /方位(?:角)?/gu], ['elevation', /仰角|高度角/gu], ['pressure', /压力|气压/gu],
];
const normalizeUnit = (unit: string) => ({'公里':'km','千米':'km','米':'m','毫米':'mm','米每秒':'m/s','公里每小时':'km/h','瓦/平方米':'W/m2','瓦每平方米':'W/m2','％':'%','℃':'°C','摄氏度':'°C','度':'deg','级':'level','纳米':'nm','百帕':'hPa'} as Record<string,string>)[unit] ?? unit;
const metricUnits: Record<string,string> = {overallLevel:'level',peakLevel:'level',level:'level',azimuth:'deg',elevation:'deg',pressure:'hPa',wavelength:'nm',directFraction:'%',lowCloud:'%',effectiveCloud:'%',cloudTotal:'%',humidity:'%'};
function quantities(text: string): Quantity[] {
    return [...text.matchAll(/-?\d+(?:\.\d+)?/gu)].filter(match => !/W\/m$/u.test(text.slice(0,match.index))).map(match => {
        const before = text.slice(0, match.index).split(/[。！？；，,\n]/u).at(-1)!;
        const after = text.slice(match.index + match[0].length);
        const unit = normalizeUnit(after.match(/^\s*(公里每小时|米每秒|瓦\/平方米|瓦每平方米|摄氏度|公里|千米|毫米|纳米|百帕|级|度|米|km\/h|m\/s|W\/m2|km|mm|m|hPa|°C|℃|%|％)/u)?.[1] ?? '');
        const subjects = quantitySubjects.flatMap(([metric, expression]) => [...before.matchAll(expression)].map(subject => ({metric, end:subject.index + subject[0].length, length:subject[0].length})));
        // The longest subject wins a tie: "整体等级" must not become "等级".
        const subject = subjects.sort((a,b) => b.end-a.end || b.length-a.length)[0];
        const metric = unit === 'nm' ? 'wavelength' : subject?.metric ?? (unit === 'level' ? 'level' : 'unknown');
        return {metric, value:Number(match[0]), unit:unit || metricUnits[metric] || '', approximate:/约|大约|近/u.test(before.slice(subject?.end ?? 0)), digits:match[0].split('.')[1]?.length ?? 0, index:match.index};
    });
}
function sameQuantity(claim: Quantity, support: Quantity) {
    return claim.metric !== 'unknown' && claim.metric === support.metric && claim.value === support.value &&
        (claim.unit === support.unit || claim.unit === '' && !['visibility','windSpeed','windGust','temperature','precipitation','hourlyPrecipitation'].includes(claim.metric) || claim.unit === 'level' && support.unit === '' || claim.unit === '' && support.unit === 'level');
}
function rawQuantitySupported(claim: Quantity, models: ModelArtifact, range: EvidenceRange) {
    const field = claim.metric === 'hourlyPrecipitation' ? 'precipitation' : claim.metric;
    return models.evidence.series.some(series => {
        if (series.pointId !== models.sunset.input.pointId || series.field !== field) return false;
        return series.samples.some(sample => {
            const support = readingRange(series, sample);
            if (sample.value === null || sample.state === 'missing' || !support || Date.parse(support.start) > Date.parse(range.start) || Date.parse(support.end) < Date.parse(range.end)) return false;
            if (claim.metric === 'hourlyPrecipitation' && (!['preceding-hour-sum','following-hour-sum','interval-sum'].includes(series.temporalSemantics) || Date.parse(support.end)-Date.parse(support.start)!==3600000)) return false;
            let value = sample.value;
            const unit = claim.unit || series.unit;
            if (series.unit === 'm' && unit === 'km') value /= 1000;
            else if (series.unit === 'm/s' && unit === 'km/h') value *= 3.6;
            else if (unit !== series.unit) return false;
            return Math.abs(value-claim.value)<1e-9 || claim.approximate && claim.digits<=6 && Math.round(value*10**claim.digits)/10**claim.digits === claim.value;
        });
    });
}
function factsForAnalysis(models: ModelArtifact, opportunityId: string | null, ranges: EvidenceRange[]) {
    const opportunities = models.photography.opportunities.filter(o => o.id === opportunityId);
    const windows = models.photography.windows.filter(w => opportunities.some(o => o.windowIds.includes(w.id)) && ranges.some(range => overlaps(w.range, range)));
    const clock = (iso: string) => new Intl.DateTimeFormat('zh-CN', {
        timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false
    }).format(new Date(iso));
    return [
        ...opportunities.map(o => `机会${o.level}级`), ...windows.flatMap(w => [clock(w.range.start), clock(w.range.end)]),
        ...(opportunityId ? [] : [models.sunset.overall.level === null ? '' : `整体等级${models.sunset.overall.level}级`,
            ...(models.sunset.peak ? [`局部峰值${models.sunset.peak.level}级`, clock(models.sunset.peak.at), `方位${models.sunset.peak.azimuthRange.join('—')}度`, `仰角${models.sunset.peak.elevationRange.join('—')}度`, `压力${models.sunset.peak.pressureHpa}hPa`] : [])])
    ].join('；');
}
function scopeFor(id: string, models: ModelArtifact): {
    genre: string | null;
    opportunityIds: string[];
} {
    if (id.startsWith('goal:')) {
        const os = models.photography.opportunities.filter(o => `goal:${o.goal}` === id);
        return {
            genre: os[0]?.genre ?? null, opportunityIds: os.map(o => o.id)
        };
    }
    const genre = GENRES.find(g => id.startsWith(`${g}:`));
    return {
        genre: genre ?? null, opportunityIds: models.photography.opportunities.filter(o => !genre || o.genre === genre).map(o => o.id)
    };
}
export function validateEditorial(value: unknown, models: ModelArtifact, knowledge: KnowledgeSelection[]): string[] {
    const parsed = z.strictObject({
        sections: z.array(CopySchema)
    }).safeParse(value);
    if (!parsed.success)
        return ['editorial-structure'];
    const plan = sectionPlan(models), sections = parsed.data.sections, issues: string[] = [];
    if (sections.length !== plan.length || new Set(sections.map(s => s.id)).size !== plan.length || sections.some(s => !plan.some(p => p.id === s.id)))
        issues.push('section-coverage');
    for (const section of sections) {
        const expected = plan.find(p => p.id === section.id);
        if (!expected)
            continue;
        if (!same(section.factIds, expected.factIds))
            issues.push(`fact-envelope:${section.id}`);
        const scope = scopeFor(section.id, models);
        for (const key of section.knowledgeKeys) {
            const entry = knowledge.find(k => k.key === key && k.genre === scope.genre);
            if (!entry || !knowledgeApplies(models, entry) || scope.opportunityIds.some(id => !entry.opportunityIds.includes(id)))
                issues.push(`knowledge-scope:${section.id}`);
            if (entry) {
                const part = section.id.split(':')[1];
                const topic: Record<string, string[]> = {
                    film: ['film'], composition: ['composition', 'viewpoint'], operation: ['gear', 'viewpoint', 'subject', 'alternative'], light: ['light', 'direct', 'night', 'viewpoint'], alternative: ['alternative'], timing: ['subject', 'light', 'night', 'alternative']
                };
                if (topic[part] && !entry.entry.topics.some(t => topic[part].includes(t)))
                    issues.push(`knowledge-topic:${section.id}`);
            }
        }
        for (const variant of ['short', 'full'] as const) {
            const v = section[variant];
            issues.push(...proseIssues(v).map(i => `${i}:${section.id}:${variant}`));
            if (!/[。！？]$/u.test(v) || v.length < 6)
                issues.push(`incomplete-sentence:${section.id}:${variant}`);
            if (models.photography.risks.some(r => r.code !== 'air-quality') && outdoorInvitation(v))
                issues.push(`risk-action:${section.id}`);
        }
        if (section.short === section.full)
            issues.push(`short-full-duplicate:${section.id}`);
    }
    for (const genre of GENRES) {
        const actions = sections.filter(s => s.id.startsWith(`${genre}:`) && !s.id.endsWith(':timing')).map(s => s.full);
        if (new Set(actions).size !== actions.length)
            issues.push(`duplicated-manual:${genre}`);
    }
    return [...new Set(issues)];
}
export function validateAIAnalysis(a: AIAnalysis, models: ModelArtifact, knowledge: KnowledgeSelection[], support: SupportIndex): string[] {
    const issues: string[] = [];
    const facts = new Map(factsFor(models).map(fact => [fact.id, fact]));
    const evidence = new Set(models.evidence.series.map(series => series.id));
    const windows = models.photography.windows;
    const add = (code: string, scope: string) => issues.push(code, `${code}:${scope}`);
    const resolve = (id: string) => evidence.has(id) ? [id] : support[id] ?? [];
    const factApplies = (id: string, opportunityId: string, ranges: EvidenceRange[]) => {
        const fact = facts.get(id);
        if (!fact) return false;
        if (id === 'day' || id === 'solar' || id === opportunityId) return true;
        if (id === 'sunset') return ranges.some(range => models.sunset.evaluationRanges.some(sunset => Date.parse(range.start) < Date.parse(sunset.end) && Date.parse(range.end) > Date.parse(sunset.start)));
        const window = windows.find(window => window.id === id);
        if (window) return window.opportunityId === opportunityId;
        if (id.startsWith('weather:')) return relevantEvidence(models, fact.evidenceIds, ranges, false);
        return !!fact.range && ranges.some(range => Date.parse(fact.range!.start) < Date.parse(range.end) && Date.parse(fact.range!.end) > Date.parse(range.start));
    };
    const opportunitySupport = (opportunityId: string, ranges: EvidenceRange[], factIds: string[]) => new Set([
        ...(models.photography.opportunities.find(opportunity => opportunity.id === opportunityId)?.evidenceIds ?? []),
        ...models.photography.components.filter(component => ranges.some(range => overlaps(component.range, range))).flatMap(component => component.evidenceIds),
        ...models.photography.eligibility.filter(item => ranges.some(range => overlaps(item.range, range))).flatMap(item => item.evidenceIds),
        // Weather facts explicitly name their field. A risk fact's source-wide
        // provenance is not permission to cite every unrelated field upstream.
        ...factIds.filter(id => id.startsWith('weather:') && factApplies(id, opportunityId, ranges)).flatMap(id => facts.get(id)?.evidenceIds ?? [])
    ]);
    if (a.opportunities.length !== models.photography.opportunities.length || new Set(a.opportunities.map(o => o.id)).size !== a.opportunities.length)
        add('analysis-opportunity-coverage', `expected=${models.photography.opportunities.length},received=${a.opportunities.length}`);
    for (const opportunity of models.photography.opportunities)
        if (!a.opportunities.some(proposal => proposal.id === opportunity.id)) add('analysis-opportunity-missing', opportunity.id);
    for (const proposal of a.opportunities) {
        const deterministic = models.photography.opportunities.find(opportunity => opportunity.id === proposal.id);
        const ranges = windows.filter(window => window.opportunityId === proposal.id).map(window => window.range);
        const allowed = opportunitySupport(proposal.id, ranges, [...proposal.factIds, ...proposal.factors.flatMap(factor => factor.factIds)]);
        if (!deterministic) add('analysis-opportunity-reference', proposal.id);
        for (const id of proposal.evidenceIds) {
            const underlying = resolve(id);
            if (!underlying.length || underlying.some(id => !evidence.has(id))) add('analysis-evidence-reference', `${proposal.id}/${id}`);
            else if (!relevantEvidence(models, underlying, ranges, false, allowed)) add('analysis-evidence-scope', `${proposal.id}/${id}`);
        }
        for (const id of proposal.factIds)
            if (!facts.has(id)) add('analysis-fact-reference', `${proposal.id}/${id}`);
            else if (!factApplies(id, proposal.id, ranges)) add('analysis-fact-scope', `${proposal.id}/${id}`);
        for (const key of proposal.knowledgeKeys)
            if (!knowledge.some(entry => entry.key === key && entry.opportunityIds.includes(proposal.id) && knowledgeApplies(models, entry))) add('analysis-knowledge-scope', `${proposal.id}/${key}`);
        for (const issue of analysisReasonIssues(proposal.reason, models, proposal.id)) add(issue, proposal.id);
        for (const [index, factor] of proposal.factors.entries())
            for (const id of factor.factIds)
                if (!factApplies(id, proposal.id, ranges)) add('factor-fact-reference', `${proposal.id}/factors[${index}]/${id}`);
    }
    if (a.sunset.physicalLevel !== null && models.sunset.overall.level === null) add('unknown-sunset-promoted', 'sunset.physicalLevel');
    for (const id of a.sunset.factIds)
        if (!facts.has(id)) add('sunset-reference', id);
    for (const id of a.sunset.evidenceIds)
        if (!relevantEvidence(models, resolve(id), models.sunset.evaluationRanges, true, new Set(models.sunset.evidenceIds))) add('sunset-reference', id);
    if (a.sunset.knowledgeKeys.length) add('sunset-knowledge-scope', 'sunset.knowledgeKeys');
    for (const issue of analysisReasonIssues(a.sunset.reason, models, null)) add(issue, 'sunset.reason');
    for (const [index, factor] of a.sunset.factors.entries())
        for (const id of factor.factIds)
            if (!facts.has(id)) add('factor-fact-reference', `sunset/factors[${index}]/${id}`);
    for (const id of a.preferredWindowIds)
        if (!windows.some(window => window.id === id && window.qualification === 'eligible' && !window.short && window.status !== 'past')) add('ineligible-preference', id);
    if (a.tradeoffs.length !== windows.length || new Set(a.tradeoffs.map(tradeoff => tradeoff.windowId)).size !== windows.length)
        add('tradeoff-coverage', `expected=${windows.length},received=${a.tradeoffs.length}`);
    for (const window of windows)
        if (!a.tradeoffs.some(tradeoff => tradeoff.windowId === window.id)) add('tradeoff-missing', window.id);
    for (const tradeoff of a.tradeoffs) {
        const window = windows.find(window => window.id === tradeoff.windowId);
        if (!window) add('tradeoff-window-reference', tradeoff.windowId);
        for (const id of tradeoff.factIds)
            if (!facts.has(id) || window && !factApplies(id, window.opportunityId, [window.range])) add('tradeoff-fact-reference', `${tradeoff.windowId}/${id}`);
        for (const issue of analysisReasonIssues(tradeoff.reason, models, window?.opportunityId ?? null, window ? [window.range] : [])) add(issue, tradeoff.windowId);
    }
    return [...new Set(issues)];
}

export function checkJournal(body: JournalContent, models: ModelArtifact, fusion: z.infer<typeof FusionSchema>, ai: AIAnalysis | null, knowledge: KnowledgeSelection[]) {
    const issues: string[] = [];
    if (!JournalContentSchema.safeParse(body).success)
        issues.push('content-structure');
    const baseline = createFoundation(models, fusion, knowledge, body.knowledgeCoverage);
    const immutable = (b: JournalContent) => {
        const value = structuredClone(b);
        value.mode = 'foundation';
        for (const c of allCopies(value)) {
            c.short = '';
            c.full = '';
            c.factIds = [];
            c.knowledgeKeys = [];
        }
        return value;
    };
    if (!same(immutable(body), immutable(baseline)))
        issues.push('immutable-fact-risk-time-envelope');
    if (!same(fusion, fuseJournalAnalysis(models.photography, models.sunset, ai, fusion.parameters)))
        issues.push('fusion-boundary');
    if (body.mode === 'ai')
        issues.push(...validateEditorial({
            sections: allCopies(body)
        }, models, knowledge));
    // Every public factual/metadata and deterministic sentence is scanned too.
    if (hasDefensiveDisclaimer(JSON.stringify(body)))
        issues.push('defensive-disclaimer');
    if (models.photography.risks.some(r => r.code !== 'air-quality'))
        for (const c of allCopies(body))
            if (outdoorInvitation(`${c.short}${c.full}`))
                issues.push('foundation-risk-action');
    for (const c of allCopies(body))
        for (const variant of ['short', 'full'] as const)
            if (!renderJournalCopy(body, c, variant).trim())
                issues.push('empty-export');
    if (knowledge.some(k => !knowledgeApplies(models, k)))
        issues.push('knowledge-inapplicable');
    return {
        version: JOURNAL_VALIDATOR_VERSION, passed: issues.length === 0, issues: [...new Set(issues)]
    };
}
