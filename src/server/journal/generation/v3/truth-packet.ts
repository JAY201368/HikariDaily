import { clock, rangeText } from '../../../../content/journal';
import { contrastLabel, lightCharacterLabel, transparencyLabel } from '../../../../content/journal/wording';
import type { KnowledgeSelection, ModelArtifact } from '../contracts';
import { briefBindings, coalesce, isCandidate, riskBrief, sunsetBrief, weatherBrief } from '../fact-projection';
import { genres, type UnitId } from './contracts';

const phases = {golden: '黄金时段', blue: '蓝调时段', night: '夜间', day: '白昼', twilight: '晨昏', unknown: '阶段未知'};
const neutralPhases = {...phases, golden: '低太阳高度', blue: '地平线以下'};
const solarPeriods = [
    ['morningBlue', '晨间', 'blue', '太阳高度 −6° 至 −4°'],
    ['morningGolden', '晨间', 'golden', '太阳高度 −4° 至 +6°'],
    ['eveningGolden', '傍晚', 'golden', '太阳高度 +6° 至 −4°'],
    ['eveningBlue', '傍晚', 'blue', '太阳高度 −4° 至 −6°'],
] as const;
type LightComponent = ModelArtifact['photography']['components'][number];
const knownLight = (c: LightComponent) => c.directDiffuse.value !== null && c.contrast.value !== null;

function solarPeriodLines(solar: ModelArtifact['solar'], components: LightComponent[]) {
    const coverage = coalesce(components.map(c => ({range: c.range, value: knownLight(c)})));
    return solarPeriods.flatMap(([key, period, phase, altitude]) => {
        const primary = solar[key];
        const ranges = solar.occurrences?.[key] ?? (primary ? [primary] : []);
        if (!ranges.length) return [`${period}${altitude}：无对应区间。`];
        return ranges.map(range => {
            const fullyKnown = coverage.some(c => c.value && Date.parse(c.range.start) <= Date.parse(range.start) &&
                Date.parse(c.range.end) >= Date.parse(range.end));
            return `${period}${fullyKnown ? phases[phase] : altitude} ${rangeText(range)}`;
        });
    });
}
export function buildTruthPacket(models: ModelArtifact, knowledge: readonly KnowledgeSelection[]) {
    const {evidence, solar, photography} = models;
    const {candidates, entries, orderedWindows, opportunityById} = briefBindings(models, knowledge);
    const lights = coalesce(photography.components.map(c => {
        const transparency = transparencyLabel(c.transparency.value);
        const value = knownLight(c)
            ? `${phases[c.phase]}，${lightCharacterLabel(c.directDiffuse.value)}，${contrastLabel(c.contrast.value)}，${transparency}。`
            : `${neutralPhases[c.phase]}，光质与反差未知，${transparency}。可写天际轮廓、已知通透度或室内构图，保留软硬与色温未知。`;
        return {range: c.range, value};
    }));
    const windows = candidates.map(({key, window}) => ({
        key, id: window.id, opportunityId: window.opportunityId, genre: window.genre, goal: opportunityById.get(window.opportunityId)!.goal,
        range: rangeText(window.remainingRange!), level: window.level,
    }));
    const boundaries = new Map<string, number>();
    for (const w of orderedWindows.filter(w => !isCandidate(w))) {
        const state = [w.status === 'past' ? '已结束' : '', w.qualification === 'blocked' ? '风险阻断' : '',
            w.qualification === 'unknown' ? '资格未知' : '', w.short ? '短时' : ''].filter(Boolean).join('、');
        boundaries.set(state, (boundaries.get(state) ?? 0) + 1);
    }
    const sources = entries.map(({alias, selection}) => ({
        alias, key: selection.key, genre: selection.genre, title: selection.entry.title, text: selection.entry.text,
        windows: windows.filter(w => selection.windowIds.includes(w.id)).map(w => w.key),
        generic: !selection.opportunityIds.length,
    })).filter(k => k.generic || k.windows.length);
    const goals = [...new Set(windows.map(w => w.goal))];
    const allowedKeys = (unit: UnitId) => sources.filter(s => unit === 'front-page' || unit === `chapter:${s.genre}`).map(s => s.alias);
    const unitKeys = Object.fromEntries((['front-page', ...genres.map(g => `chapter:${g}` as const)] as const).map(u => [u, allowedKeys(u)])) as Record<UnitId, string[]>;
    const target = evidence.target;
    const text = [
        `北京时间 ${target.localDate}，地点 ${target.latitude}° / ${target.longitude}°，截稿 ${clock(photography.assessedAt)}。`,
        ...weatherBrief(models), '降水为预报，不能据此确认积水。若路面湿润或可见反光，再安排倒影。',
        `天文计算：日出 ${solar.sunrise ? clock(solar.sunrise) : '无对应事件'}，日落 ${solar.sunset ? clock(solar.sunset) : '无对应事件'}。`,
        ...solarPeriodLines(solar, photography.components),
        '光线推断', ...lights.map(l => `${rangeText(l.range)} ${l.value}`),
        riskBrief([...photography.risks, ...models.sunset.risks]),
        '户外阻断时段仅给室内或有遮蔽场所的拍法。空气质量提醒保留原有窗口资格，缩短户外停留。',
        '可选时段（键、题材、目标、合格时段、模型等级）',
        ...windows.map(w => `${w.key} ${w.genre} ${w.goal} ${w.range} ${w.level}级`),
        `其余时段边界：${[...boundaries].map(([s, n]) => `${s} ${n}段`).join('；') || '无'}。`,
        ...sunsetBrief(models), '公共摄影知识（按题材与适用时段引用）',
        ...sources.map(k => `${k.alias} ${k.genre} [${k.windows.join('、') || '通用'}] ${k.title}｜${k.text}`),
    ].join('\n');
    return {text, goals, windows, sources, unitKeys};
}
export type TruthPacket = ReturnType<typeof buildTruthPacket>;
