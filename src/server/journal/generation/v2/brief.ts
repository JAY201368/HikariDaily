import { contrastLabel, lightCharacterLabel, transparencyLabel } from '../../../../content/journal/wording';
import { clock, rangeText } from '../../../../content/journal';
import type { EvidenceOpportunity, EvidenceRange, EvidenceWindow } from '../../../../domain/photography/evidence-types';
import type { EvidenceSeries } from '../../../../domain/schemas/evidence';
import { evidenceReference, referenceKey } from '../../../workspace/knowledge';
import type { KnowledgeSelection, ModelArtifact } from '../contracts';
import { assertSafeExternal, knowledgeApplies } from '../knowledge';
import type { CompactBrief, StablePrefix } from './contracts';

const unique = <T>(items: readonly T[]) => [...new Set(items)];
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export const isCandidate = (w: EvidenceWindow) => w.status !== 'past' && w.qualification === 'eligible' && !w.short;
export const genreLabels = {landscape: '风光', portrait: '人像', street: '街拍'} as const;
const timingLabels = {past: '已过', ongoing: '进行中', future: '未开始'} as const;
const assessmentLabels = {assessed: '已评估', partial: '部分可评估', unknown: '未知'} as const;
const selectionLabels = {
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
const condensedUnknowns: Record<string, string> = {
    '550纳米气溶胶光学厚度缺失。': 'AOD缺失。',
    '缺少同源同区间的水平直射与散射辐射配对。': '同源直射/散射配对缺失。',
};
export const riskWritingGuidance = '户外阻断风险：停止户外推荐，给出室内拍法。空气质量提醒：不改变窗口原合格状态，建议缩短户外停留或改用室内、有遮挡的拍法；不要把非阻断的空气质量提醒写成阻断。';

/** Scoped inputs come from public knowledge authority. Current revocations are checked by the caller. */
function briefBindings(models: ModelArtifact, knowledge: readonly KnowledgeSelection[]) {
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
function coalesce<T>(items: readonly {range: EvidenceRange; value: T}[]) {
    const result: {range: EvidenceRange; value: T}[] = [];
    for (const {range, value} of items) {
        const last = result.at(-1);
        if (last && Date.parse(last.range.end) === Date.parse(range.start) && last.value === value)
            last.range.end = range.end;
        else result.push({range: {...range}, value});
    }
    return result;
}

function weatherLine(series: EvidenceSeries[], field: string, range: EvidenceRange) {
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
        return `${fresh.length ? band(fresh, unit) : '未知'}${stale.length ? `（旧值 ${band(stale, unit)}，${stale.length}项）` : ''}${missing ? `（缺${missing}项）` : ''}`;
    });
    return `${fieldLabels[field]} ${bands.join(' / ') || '未知'}`;
}

function weatherBrief({evidence, sunset}: ModelArtifact) {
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

function lightBrief({solar, photography}: ModelArtifact) {
    const phases = {night: '夜间', blue: '蓝调', golden: '黄金时段', day: '白昼', twilight: '暮光', unknown: '阶段未知'};
    const events = (name: 'sunrise' | 'sunset') => {
        const main = solar[name];
        return (solar.occurrences?.[name] ?? (main ? [main] : [])).map(clock).join('、') || '无对应事件';
    };
    const solarRange = (name: 'morningBlue' | 'morningGolden' | 'eveningGolden' | 'eveningBlue') => {
        const main = solar[name];
        return (solar.occurrences?.[name] ?? (main ? [main] : [])).map(rangeText).join('、') || '无对应范围';
    };
    const merged = coalesce(photography.components.map(c => ({
        range: c.range,
        value: `${phases[c.phase]} ${lightCharacterLabel(c.directDiffuse.value)} / ${contrastLabel(c.contrast.value)} / ${transparencyLabel(c.transparency.value)}`,
    })));
    return [
        `天文计算｜日出 ${events('sunrise')}，日落 ${events('sunset')}；晨蓝调 ${solarRange('morningBlue')}，晨黄金 ${solarRange('morningGolden')}，晚黄金 ${solarRange('eveningGolden')}，晚蓝调 ${solarRange('eveningBlue')}。`,
        '全天光线推断（阶段、光线特点、反差、大气通透度）',
        ...(merged.length ? merged.map(({range, value}) => `${rangeText(range)} ${value}`) : ['当日光线分项未知。']),
    ];
}

export function nonCandidateState(w: EvidenceWindow): string {
    const qualification = w.qualification === 'blocked' ? '阻断'
        : w.qualification === 'unknown' ? '资格未知'
        : w.status === 'past' && w.qualification === 'eligible' ? '原合格' : '';
    return [timingLabels[w.status], qualification, w.short ? '短时' : ''].filter(Boolean).join('、');
}

function describeGoal(group: ReturnType<typeof briefBindings>['goals'][number], candidateKeys: ReadonlyMap<string, string>) {
    const {goal, genre, items, goalWindows, activeOpportunities, keys} = group;
    const representative = (opportunities: EvidenceOpportunity[]) => opportunities.reduce((best, item) => item.level > best.level ? item : best);
    const active = items.filter(o => activeOpportunities.includes(o.id));
    const best = representative(active.length ? active : items);
    const candidates = goalWindows.filter(isCandidate).map(w => {
        const remains = w.remainingRange && Date.parse(w.remainingRange.start) !== Date.parse(w.range.start)
            ? `（剩余 ${rangeText(w.remainingRange)}）` : '';
        return `${candidateKeys.get(w.id)} ${rangeText(w.range)} ${timingLabels[w.status]}${remains} ${w.level}级`;
    });
    const other = goalWindows.filter(w => !isCandidate(w));
    const stateGroups = unique(other.map(nonCandidateState));
    const unavailable = stateGroups.map(value => {
        const matching = other.filter(w => nonCandidateState(w) === value);
        const ranges = coalesce(matching.map(w => ({range: w.range, value}))).map(w => rangeText(w.range));
        return `${value} ${matching.length}段（${ranges.join('、')}）`;
    });
    const unknowns = unique(active.flatMap(o => o.unknowns)).map(note => condensedUnknowns[note] ?? note);
    return [
        `${goal} · ${genreLabels[genre]} / ${best.title}｜代表 ${best.level}级，共${items.length}项机会。`,
        ...(active.length ? [`依据：${best.reasons.join('')}${unknowns.length ? ` 未知：${unknowns.join('')}` : ''}`] : []),
        `可评价：${candidates.join('；') || '无'}。${unavailable.length ? ` 仅列状态：${unavailable.join('；')}。` : ''}`,
        ...(keys.length ? [`可引用：${keys.map(k => k.alias).join('、')}。`] : []),
    ];
}

function sunsetBrief({sunset}: ModelArtifact) {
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

function riskBrief(risks: Risk[]) {
    const byCode = new Map<Risk['code'], Risk[]>();
    for (const risk of risks) {
        const group = byCode.get(risk.code);
        if (group) group.push(risk);
        else byCode.set(risk.code, [risk]);
    }
    const blocking: string[] = [], advisory: string[] = [];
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
        const target = code === 'air-quality' ? advisory : blocking;
        target.push(...spans.map(({range, messages}) => `${rangeText(range)} ${riskMessage(code, messages)}`));
    }
    if (!blocking.length && !advisory.length) return '天气风险｜已取得的预报中未识别风险条目。';
    const outdoors = blocking.length ? `户外阻断风险：${blocking.join('；')}。` : '无户外阻断风险；';
    const air = advisory.length ? `空气质量提醒（不阻断窗口资格，建议缩短户外停留）：${advisory.join('；')}。` : '';
    return `天气风险｜${outdoors}${air}`;
}

function composeBrief(models: ModelArtifact, bindings: ReturnType<typeof briefBindings>): CompactBrief {
    const {evidence, photography, sunset} = models;
    const {latitude, longitude, localDate} = evidence.target;
    const unknowns = unique(photography.unknowns);
    const goalKnowledge = unique(bindings.goals.flatMap(g => g.keys));
    const goals = bindings.goals.map(g => Object.freeze({
        goal: g.goal, candidateWindowKeys: Object.freeze(g.candidateWindowKeys), knowledgeKeys: Object.freeze(g.keys.map(k => k.alias)),
    }));
    const text = [
        '《今日气象与摄影事实简报》',
        `地点 纬度 ${latitude}°、经度 ${longitude}°｜${localDate} 北京时间｜评估截点 ${clock(photography.assessedAt)}｜天气范围 ${rangeText(evidence.requestedRange)}`,
        ...weatherBrief(models),
        ...lightBrief(models),
        riskBrief([...photography.risks, ...sunset.risks]),
        `摄影状态｜${assessmentLabels[photography.state]}，${selectionLabels[photography.selection.state]}；${Object.entries(photography.genres).map(([genre, {state}]) =>
            `${genreLabels[genre as keyof typeof genreLabels]}${selectionLabels[state]}`).join('、')}。`,
        ...(unknowns.length ? [`摄影缺失及分歧｜${unknowns.join(' ')}`] : []),
        '摄影目标（模型机会与天气资格）',
        ...(bindings.goals.length ? bindings.goals.flatMap(g => describeGoal(g, bindings.candidateKeys)) : ['无摄影机会。']),
        ...sunsetBrief(models),
        ...(goalKnowledge.length ? [`综合分析可引用的公共摄影知识｜${goalKnowledge.map(({alias, selection}) => `${alias} ${selection.entry.title}`).join('；')}。`] : []),
    ].join('\n');
    return Object.freeze({text, goals: Object.freeze(goals), sunsetKnowledgeKeys: Object.freeze([])});
}

export function buildCompactBrief(models: ModelArtifact, knowledge: readonly KnowledgeSelection[]): CompactBrief {
    return projectBrief(models, knowledge).brief;
}

/** Compilers use the same projection and matching server-only bindings. */
export function projectBrief(models: ModelArtifact, knowledge: readonly KnowledgeSelection[]) {
    const bindings = briefBindings(models, knowledge);
    return {brief: composeBrief(models, bindings), bindings};
}

export function buildAnalysisPrompt(brief: CompactBrief): StablePrefix {
    const firstGoal = brief.goals.find(g => g.candidateWindowKeys.length);
    const windowId = firstGoal?.candidateWindowKeys[0];
    const goalExample = firstGoal ? [{goal: firstGoal.goal, physicalLevel: null, imageLevel: 3, reason: '取舍依据（8–240 字）', knowledgeKeys: []}] : [];
    const noteExample = windowId ? [{windowId, reason: '一句取舍（8–160 字）'}] : [];
    return Object.freeze({
        system: `你为中文摄影日刊整理当日拍摄决策。用简报中的资格、时段和光线支持结论。把天气预报、天文计算和摄影推断分别表达。未知保留未知，地表反光只写条件拍法。${riskWritingGuidance}直接写取舍，少用“以现场为准”等免责套话。面向读者的文案（editionAngle 与各 reason）只写绝对时间段、题材与条件，不写“现在 HH:MM”“正在进行”“刚刚过去”或相对剩余分钟，不出现 W 编号或 K_ 键名。用摄影白话说明光线、画面与拍法，能见度写远景清晰程度，大气通透度单独描述。只返回 JSON。`,
        user: [
            brief.text,
            '',
            '输出一期主线；每个有 W 候选的目标各给一次评分和理由，其余目标省略。physicalLevel 可填 null 沿用模型等级，imageLevel 给 1–5。preferredWindowIds 依偏好排列，只列可评价的 W 键；确定性评分、风险和时段资格仍控制最终主推。windowNotes 仅给有明确取舍的可评价窗口，最多 12 条。',
            ...(!firstGoal ? [
                '本期无任何可评价 W 候选：goals、preferredWindowIds、windowNotes 必须全部填空数组 []；editionAngle（10–240 字）与 sunset.reason（8–240 字）请严格控制在字数范围内。',
                'editionAngle 客观概括当日光影、风险及室内或通用拍摄方向。保留“原合格且已过”的窗口状态，不要改写成“风险阻断”，也不要编造已发生的过去拍摄经历。',
            ] : []),
            '比较窗口时写清候选范围和指标，例如同一目标的可评价窗口按剩余时长比较。有并列时写明并列。给出拍摄优先建议时，说明具体光线、构图或行动条件如何影响取舍。',
            'knowledgeKeys 只选对应目标可引用的键，可为空。晚霞 knowledgeKeys 固定为空；简报晚霞整体未知时 physicalLevel 必须为 null。',
            '结构示例（值按本期简报填写）：',
            '{ "editionAngle":"全期主线（10–240 字）",',
            `  "goals":${JSON.stringify(goalExample)},`,
            `  "preferredWindowIds":${JSON.stringify(windowId ? [windowId] : [])}, "windowNotes":${JSON.stringify(noteExample)},`,
            '  "sunset":{"physicalLevel":null,"reason":"判断依据（8–240 字）","knowledgeKeys":[]} }',
        ].join('\n'),
    });
}
