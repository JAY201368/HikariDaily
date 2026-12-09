/**
 * 文件作用：把日刊分析投影为编辑可读的天气、晚霞和风险事实，并绑定拍摄窗口、候选机会和知识引用。
 *
 * 模块调用关系：
 * - 上游调用方：v3/truth-packet 与 v3/prompts。
 * - 下游依赖：content/interpret 和 content/journal 提供用词与格式，generation/knowledge 与 workspace/knowledge 约束引用适用性和标识。
 */
import { HAZARD_WORDS } from '../../../content/interpret/hazard-words';
import { clock, rangeText } from '../../../content/journal';
import { shanghaiDate } from '../../../domain/time';
import type { EvidenceRange, EvidenceWindow } from '../../../domain/photography/evidence-types';
import type { EvidenceSeries } from '../../../domain/schemas/evidence';
import { evidenceReference, referenceKey } from '../../workspace/knowledge';
import type { KnowledgeSelection, ModelArtifact } from './contracts';
import { assertSafeExternal, knowledgeApplies } from './knowledge';

const unique = <T>(items: readonly T[]) => [...new Set(items)];
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export const isCandidate = (w: EvidenceWindow) => w.status !== 'past' && w.qualification === 'eligible' && !w.short;
export const genreLabels = {landscape: '风光', portrait: '人像', street: '街拍'} as const;
export const timingLabels = {past: '已过', ongoing: '进行中', future: '未开始'} as const;
export const assessmentLabels = {assessed: '已评估', partial: '部分可评估', unknown: '未知'} as const;
export const selectionLabels = {
    available: '有合格窗口', 'short-only': '仅有短时机会', blocked: '风险阻断',
    unknown: '资格未知', 'no-opportunity': '无对应机会', past: '已过', nearby: '邻近可拍',
} as const;
const fieldLabels: Record<string, string> = {
    temperature: '气温', humidity: '相对湿度', cloudTotal: '总云量', cloudLow: '低云量',
    cloudMid: '中云量', cloudHigh: '高云量', visibility: '能见度', windSpeed: '风速', windGust: '阵风',
    precipitation: '降水量', aerosolOpticalDepth550: 'AOD（550 nm）', referenceAqi: '空气质量指数',
    precipitationProbability: '降水概率', weatherCode: '天气代码', shortwaveRadiation: '总辐射',
    directRadiationHorizontal: '水平直射辐射', diffuseRadiation: '散射辐射',
};
export const riskWritingGuidance = '户外阻断风险：停止户外推荐，给出室内拍法。空气质量提醒：不改变窗口原合格状态，建议缩短户外停留或改用室内、有遮挡的拍法；不要把非阻断的空气质量提醒写成阻断。';

/** Scoped inputs come from public knowledge authority. Current revocations are checked by the caller. */
export function briefBindings(models: ModelArtifact, knowledge: readonly KnowledgeSelection[]) {
    const {opportunities, windows} = models.photography;
    const opportunityById = new Map(opportunities.map(item => [item.id, item]));
    const windowById = new Map(windows.map(item => [item.id, item]));
    if (opportunityById.size !== opportunities.length || windowById.size !== windows.length ||
        opportunities.some(o => o.windowIds.length !== new Set(o.windowIds).size ||
            o.windowIds.some(id => windowById.get(id)?.opportunityId !== o.id)) ||
        windows.some(w => !opportunityById.get(w.opportunityId)?.windowIds.includes(w.id) ||
            opportunityById.get(w.opportunityId)?.genre !== w.genre || (isCandidate(w) && !w.remainingRange)))
        throw new Error('JOURNAL_V2_MODEL_WINDOW_SCOPE');

    const orderedWindows = [...windows].sort((a, b) => Date.parse(a.range.start) - Date.parse(b.range.start) ||
        Date.parse(a.range.end) - Date.parse(b.range.end) || compare(a.id, b.id));
    const candidates = orderedWindows.filter(isCandidate).map((window, index) => ({key: `W${index + 1}`, window}));
    const candidateKeys = new Map(candidates.map(({key, window}) => [window.id, key]));
    const aliasKeys = new Set<string>();
    const selections = new Set<string>();
    const entries = [...knowledge]
        .sort((a, b) => compare(a.key, b.key) || compare(a.genre, b.genre))
        .map(selection => {
            const {key, genre, entry} = selection;
            const scope = `${genre}:${key}`;
            if (selections.has(scope) || key !== referenceKey(evidenceReference(entry)) || !knowledgeApplies(models, selection))
                throw new Error('JOURNAL_V2_KNOWLEDGE_AUTHORITY');
            selections.add(scope);
            const base = `K_${entry.id}`;
            let alias = base;
            for (let suffix = 2; aliasKeys.has(alias); suffix++) alias = `${base}-${suffix}`;
            aliasKeys.add(alias);
            return {alias, selection};
        });
    assertSafeExternal(models, entries.map(({selection}) => selection.entry));

    const goals = unique(opportunities.map(o => o.goal)).sort(compare).map(goal => {
        const items = opportunities.filter(o => o.goal === goal);
        const genre = items[0].genre;
        if (items.some(o => o.genre !== genre)) throw new Error('JOURNAL_V2_MODEL_GOAL_SCOPE');
        const goalWindows = orderedWindows.filter(w => opportunityById.get(w.opportunityId)!.goal === goal);
        const valid = goalWindows.filter(isCandidate);
        const activeOpportunities = unique(valid.map(w => w.opportunityId));
        const keys = activeOpportunities.length ? entries.filter(({selection}) =>
            selection.genre === genre && activeOpportunities.every(id => selection.opportunityIds.includes(id))) : [];
        return {goal, genre, items, goalWindows, activeOpportunities, keys, candidateWindowKeys: valid.map(w => candidateKeys.get(w.id)!)};
    });
    return {goals, orderedWindows, opportunityById, candidates, candidateKeys, entries};
}

/** Join adjacent intervals only. Overlaps and gaps retain their original boundaries. */
export function coalesce<T>(items: readonly {range: EvidenceRange; value: T}[]) {
    const result: {range: EvidenceRange; value: T}[] = [];
    for (const {range, value} of items) {
        const last = result.at(-1);
        if (last && Date.parse(last.range.end) === Date.parse(range.start) && last.value === value)
            last.range.end = range.end;
        else result.push({range: {...range}, value});
    }
    return result;
}

function weatherLine(series: EvidenceSeries[], field: string, range: EvidenceRange, editorial = false) {
    const matching = series.filter(s => s.field === field);
    const start = Date.parse(range.start), end = Date.parse(range.end);
    const forDay = (rows: EvidenceSeries[]) => rows.flatMap(s => s.samples.filter(sample => sample.validRange
        ? Date.parse(sample.validRange.end) > start && Date.parse(sample.validRange.start) < end
        : Date.parse(sample.validTime) >= start && Date.parse(sample.validTime) < end));
    const number = (n: number) => Number(n.toFixed(3)).toString();
    const band = (values: number[], unit: string) => {
        const low = Math.min(...values), high = Math.max(...values);
        return `${number(low)}${low === high ? '' : `–${number(high)}`}${unit === '1' ? '' : ` ${unit}`}`;
    };
    const bands = unique(matching.map(s => s.unit)).map(unit => {
        const samples = forDay(matching.filter(s => s.unit === unit));
        const fresh = samples.flatMap(s => s.state === 'ok' && s.value !== null ? [s.value] : []);
        const stale = samples.flatMap(s => s.state === 'stale' && s.value !== null ? [s.value] : []);
        const missing = samples.filter(s => s.state === 'missing').length;
        if (editorial) {
            const current = fresh.length ? band(fresh, unit) : '未知';
            const prior = stale.length ? `（较早预报 ${band(stale, unit)}）` : '';
            return current + prior + (missing && fresh.length ? '（部分时段暂无数值）' : '');
        }
        return `${fresh.length ? band(fresh, unit) : '未知'}${stale.length ? `（旧值 ${band(stale, unit)}，${stale.length}项）` : ''}${missing ? `（缺${missing}项）` : ''}`;
    });
    return `${fieldLabels[field]} ${bands.join(' / ') || '未知'}`;
}

export function editorialWeatherLines({evidence, sunset}: ModelArtifact) {
    const local = evidence.series.filter(s => s.pointId === sunset.input.pointId && s.pressureHpa === null);
    const weather = ['temperature', 'cloudTotal', 'visibility', 'windSpeed', 'windGust', 'precipitation']
        .map(field => weatherLine(local, field, evidence.requestedRange, true));
    const disputed = evidence.comparisons.filter(c => c.pointId === sunset.input.pointId && c.diverged);
    const names = unique(disputed.map(c => c.field === 'cloudTotal' ? '云量' : c.field === 'referenceAqi' ? '空气质量' : fieldLabels[c.field] ?? '天气情况'));
    return [`天气预报：${weather.join('；')}。`, ...(names.length ? [`几份预报给出的${names.join('、')}不一。`] : [])];
}

export function weatherBrief({evidence, sunset}: ModelArtifact) {
    const {pointId} = sunset.input;
    const local = evidence.series.filter(s => s.pointId === pointId);
    const surface = local.filter(s => s.pressureHpa === null);
    const fields = ['temperature', 'cloudTotal', 'visibility', 'windSpeed', 'windGust', 'precipitation', 'aerosolOpticalDepth550'];
    const sources = unique(local.map(s => `${s.provider} / ${s.dataset}`));
    const divergence = evidence.comparisons.filter(c => c.pointId === pointId);
    const divergent = new Map<string, number>();
    for (const {field, diverged} of divergence) {
        if (diverged) divergent.set(field, (divergent.get(field) ?? 0) + 1);
    }
    const unknownComparisons = divergence.filter(c => c.diverged === null).length;
    const divergenceText = [...divergent].map(([field, count]) => `${fieldLabels[field] ?? field} ${count}项`).join('、');
    const measured = divergenceText ? `达到差异阈值：${divergenceText}`
        : divergence.length > unknownComparisons ? '已评估项未达差异阈值' : '';
    const comparisonText = [measured, unknownComparisons ? `${unknownComparisons}项分歧阈值未知` : ''].filter(Boolean).join('；');
    const failed = unique(evidence.failures.map(f => `${f.sourceId} ${f.field ? fieldLabels[f.field] ?? f.field : '数据'} ${f.code}`));
    return [
        `天气预报（降水为各有效区间统计）｜${fields.map(f => weatherLine(surface, f, evidence.requestedRange)).join('；')}。`,
        `天气来源｜${sources.join('；') || '未知'}。`,
        `来源分歧｜${comparisonText || '缺少同地点可比数据'}。`,
        ...(failed.length ? [`数据缺失｜${failed.join('；')}。`] : []),
    ];
}

export function sunsetBrief({sunset}: ModelArtifact) {
    const {peak, overall} = sunset;
    const peakText = peak ? `${clock(peak.at)}，${peak.level}级，方位 ${peak.azimuthRange.join('–')}°，仰角 ${peak.elevationRange.join('–')}°` : '无已知局部峰值';
    const waiting = sunset.windows.filter(w => w.status !== 'past' && w.qualification === 'eligible' && w.remainingLevel !== null && w.remainingRange);
    const horizon = sunset.sunsetTimes.map(clock).join('、') || '无对应事件';
    const states = {worthwhile: '值得等待', nearby: '就近拍摄', none: '无等待建议', unknown: '未知', blocked: '阻断'};
    return [
        `晚霞物理推断｜${assessmentLabels[sunset.state]}；当前${selectionLabels[sunset.selection.state]}；整体 ${overall.level === null ? '未知' : `${overall.level}级`}；局部峰值 ${peakText}。`,
        `日落 ${horizon}；评价 ${sunset.evaluationRanges.map(rangeText).join('、') || '无对应范围'}；等待窗口 ${waiting.map(w =>
            `${rangeText(w.remainingRange!)} ${w.remainingLevel}级，${states[w.waitingValue]}`).join('；') || '无合格窗口'}。`,
        ...(sunset.unknowns.length ? [`晚霞缺失｜${unique(sunset.unknowns).join(' ')}`] : []),
    ];
}

type Risk = ModelArtifact['photography']['risks'][number];
const disagreementSuffix = '两家预报对这一点有分歧，按更危险的一家算。';
const rainRate = /约\s*([\d.]+)\s*毫米\/小时/gu;

function numericRange(values: number[]) {
    const min = Math.min(...values), max = Math.max(...values);
    return min === max ? String(min) : `${min}–${max}`;
}

function riskMessage(code: Risk['code'], messages: string[]) {
    const cleaned = unique(messages.map(message => message.replaceAll(disagreementSuffix, '').trim()));
    let message = cleaned.join(' ');
    if (code === 'air-quality') {
        const values = [...message.matchAll(/AQI\s*(\d+)/giu)].map(match => Number(match[1]));
        if (values.length) message = `空气不健康（美国标准 AQI ${numericRange(values)}），户外别久留。`;
    } else if (code === 'heavy-rain') {
        const rates = [...message.matchAll(rainRate)].map(match => Number(match[1])).filter(Number.isFinite);
        if (rates.length > 1) {
            const rate = `约 ${numericRange(rates)} 毫米/小时`;
            message = unique(cleaned.flatMap(entry => entry.replaceAll(rainRate, rate).split(/(?<=。)\s+/u))).join(' ');
        }
    }
    if (messages.some(entry => entry.includes(disagreementSuffix))) message += ` ${disagreementSuffix}`;
    return message.trim().replace(/。+$/u, '');
}

function riskSpans(risks: Risk[]) {
    const byCode = new Map<Risk['code'], Risk[]>();
    for (const risk of risks) {
        const group = byCode.get(risk.code);
        if (group) group.push(risk);
        else byCode.set(risk.code, [risk]);
    }
    const result: {code: Risk['code']; range: EvidenceRange; messages: string[]}[] = [];
    for (const [code, group] of byCode) {
        group.sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || Date.parse(a.end) - Date.parse(b.end));
        const spans: {range: EvidenceRange; messages: string[]}[] = [];
        for (const risk of group) {
            const last = spans.at(-1);
            if (last && Date.parse(risk.start) <= Date.parse(last.range.end)) {
                if (Date.parse(risk.end) > Date.parse(last.range.end)) last.range.end = risk.end;
                last.messages.push(risk.message);
            } else {
                spans.push({range: {start: risk.start, end: risk.end}, messages: [risk.message]});
            }
        }
        result.push(...spans.map(span => ({code, ...span})));
    }
    return result;
}

export function editorialRiskLines(risks: Risk[]) {
    return riskSpans(risks).map(({code, range}) => {
        const timing = clock(range.start) === '00:00' && shanghaiDate(range.start) === shanghaiDate(range.end)
            ? `${clock(range.end)} 前` : rangeText(range);
        return `${timing} ${HAZARD_WORDS[code].label}，${code === 'air-quality' ? '户外不宜久留' : HAZARD_WORDS[code].detail}。`;
    });
}

export function riskBrief(risks: Risk[]) {
    const blocking: string[] = [], advisory: string[] = [];
    for (const {code, range, messages} of riskSpans(risks)) {
        (code === 'air-quality' ? advisory : blocking).push(`${rangeText(range)} ${riskMessage(code, messages)}`);
    }
    if (!blocking.length && !advisory.length) return '天气风险｜已取得的预报中未识别风险条目。';
    const outdoors = blocking.length ? `户外阻断风险：${blocking.join('；')}。` : '无户外阻断风险；';
    const air = advisory.length ? `空气质量提醒（不阻断窗口资格，建议缩短户外停留）：${advisory.join('；')}。` : '';
    return `天气风险｜${outdoors}${air}`;
}
