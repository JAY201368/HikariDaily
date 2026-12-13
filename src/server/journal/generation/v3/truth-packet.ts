/**
 * 文件作用：把确定性天气、光线、太阳时段、拍摄窗口与引用范围整理成 V3 事实包和编辑简报。
 *
 * 模块调用关系：
 * - 上游调用方：v3/director 与 v3/engine 创建编辑输入，v3/index 转出接口。
 * - 下游依赖：fact-projection 提供事实与绑定，content/journal、content/interpret 格式化摄影判断，domain/photography/evidence-opportunities 提供拍摄主题名称。
 */
import { clock, rangeText } from '../../../../content/journal';
import { contrastLabel, lightCharacterLabel, transparencyLabel } from '../../../../content/journal/wording';
import type { FusionResult } from '../../../../domain/photography/fusion';
import { PHYSICAL_SUNSET_WORDS } from '../../../../content/interpret/sunset-words';
import { PHOTOGRAPHY_GOALS } from '../../../../domain/photography/evidence-opportunities';
import type { KnowledgeSelection, ModelArtifact } from '../contracts';
import { briefBindings, coalesce, editorialRiskLines, editorialWeatherLines, genreLabels, isCandidate, riskBrief, sunsetBrief, weatherBrief } from '../fact-projection';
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

function solarPeriodLines(solar: ModelArtifact['solar'], components: LightComponent[], assessedMs?: number) {
    const coverage = coalesce(components.map(c => ({range: c.range, value: knownLight(c)})));
    return solarPeriods.flatMap(([key, period, phase, altitude]) => {
        const primary = solar[key];
        const ranges = solar.occurrences?.[key] ?? (primary ? [primary] : []);
        if (!ranges.length) return [`${period}${altitude}：无对应区间。`];
        return ranges.map(range => {
            const fullyKnown = coverage.some(c => c.value && Date.parse(c.range.start) <= Date.parse(range.start) &&
                Date.parse(c.range.end) >= Date.parse(range.end));
            const ended = assessedMs !== undefined && Date.parse(range.end) <= assessedMs;
            return `${period}${fullyKnown ? phases[phase] : altitude} ${rangeText(range)}${ended ? '（已结束）' : ''}`;
        });
    });
}

const wetWeatherCodes = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99]);

// Inspect only fresh local surface forecasts. A recent preceding interval can
// matter on a morning edition even when it falls on the previous calendar day.
function rainInForecast({evidence, photography, sunset}: ModelArtifact) {
    const recent = Date.parse(photography.assessedAt) - 6 * 3600_000;
    const end = Date.parse(evidence.requestedRange.end);
    return evidence.series.some(series => {
        if (series.pointId !== sunset.input.pointId || series.pressureHpa !== null) return false;
        const amount = series.field === 'precipitation' && series.unit === 'mm';
        const weatherCode = series.field === 'weatherCode' && series.unit === 'wmo code';
        if (!amount && !weatherCode) return false;
        return series.samples.some(({state, value, validRange, validTime}) => {
            if (state !== 'ok' || value === null) return false;
            const wet = amount ? value > 0 : wetWeatherCodes.has(value);
            const start = Date.parse(validRange?.start ?? validTime);
            return wet && start < end && (validRange ? Date.parse(validRange.end) > recent : start >= recent);
        });
    });
}
const wetSurfaceAdvice = '若路面湿润或可见反光，再安排倒影。';

export function buildTruthPacket(models: ModelArtifact, knowledge: readonly KnowledgeSelection[], legacyDiagnostics = false) {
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
        ...weatherBrief(models), ...(legacyDiagnostics ? ['降水为预报，不能据此确认积水。' + wetSurfaceAdvice] : rainInForecast(models) ? [wetSurfaceAdvice] : []),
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

// Old frozen director angles can contain verbatim diagnostic labels.
const diagnosticPhrases = ['模型等级', '窗口资格', '合格等待窗口', '低角度起伏窗口', '来源分歧', '覆盖缺失', '缺项', '美国标准AQI', '不作承诺'];

export function editorialTiming({photography, sunset, solar}: ModelArtifact, packet: TruthPacket, fusion: FusionResult) {
    const assessedMs = Date.parse(photography.assessedAt);
    const waits = sunset.windows.filter(w => w.status !== 'past' && w.qualification === 'eligible' && w.remainingLevel !== null && w.remainingRange &&
        (w.waitingValue === 'worthwhile' || w.waitingValue === 'nearby'));
    const sunsetPast = sunset.selection.state === 'past';
    const daylight = photography.components.filter(c => c.phase !== 'night');
    // Missing light coverage alone cannot close a daytime edition.
    const daylightEnded = daylight.length > 0 && daylight.every(c => Date.parse(c.range.end) <= assessedMs) &&
        !(solar.sunset && Date.parse(solar.sunset) > assessedMs) &&
        solarPeriods.every(([key]) => (solar.occurrences?.[key] ?? (solar[key] ? [solar[key]] : []))
            .every(range => Date.parse(range.end) <= assessedMs));
    const sunsetEnded = sunset.evaluationRanges.every(range => Date.parse(range.end) <= assessedMs);
    const closedDay = (!packet.windows.length && !waits.length && (sunsetPast || (daylightEnded && sunsetEnded))) ||
        (sunsetPast && !fusion.mainWindowIds.length && !fusion.waitingWindowIds.length);
    return {assessedMs, waits, closedDay, sunsetPast};
}

/** A separate projection of the evidence. The v1 rendering is used only to verify frozen plans. */
export function buildEditorialBrief(models: ModelArtifact, packet: TruthPacket, fusion: FusionResult, angle: string,
    version: 'editorial-v1' | 'editorial-v2' = 'editorial-v2', timing = editorialTiming(models, packet, fusion)) {
    const {evidence, solar, sunset, photography} = models;
    const {assessedMs, waits, closedDay, sunsetPast} = timing;
    const historical = version === 'editorial-v1';
    const lighting = coalesce(photography.components.map(c => {
        const light = knownLight(c) ? [phases[c.phase], lightCharacterLabel(c.directDiffuse.value), contrastLabel(c.contrast.value)]
            : [neutralPhases[c.phase], '光线未知', '反差未知'];
        return {range: c.range, value: [...light, transparencyLabel(c.transparency.value)].join('，')};
    }));
    const byId = new Map(photography.windows.map(w => [w.id, w]));
    const windows = new Map(packet.windows.map(w => [w.id, w]));
    const describe = (ids: string[], includeLight = false) => ids.map(id => {
        const w = windows.get(id)!;
        const range = byId.get(id)!.remainingRange!;
        const light = includeLight && lighting.find(l => Date.parse(l.range.start) <= Date.parse(range.start) &&
            Date.parse(l.range.end) >= Date.parse(range.end));
        const subject = w.goal === 'blue-city' ? '城市天际轮廓' : PHOTOGRAPHY_GOALS[w.goal].title;
        return `${genreLabels[w.genre]} ${w.range}（${light ? subject + '，' + light.value : subject}）`;
    }).join('；') || '无';
    const remaining = lighting.filter(l => Date.parse(l.range.end) > assessedMs);
    const noOutdoorLight = !remaining.length || (!packet.windows.length && !waits.length &&
        !photography.components.some(c => c.phase !== 'night' && Date.parse(c.range.end) > assessedMs));
    const lightingLines = historical ? ['各时段可能遇到的光线：', ...lighting.map(l => `${rangeText(l.range)} ${l.value}`)] : [
        ...(remaining.length ? ['截稿后剩余时段可能遇到的光线：'] : []),
        ...remaining.map(l => {
            const start = Date.parse(l.range.start) < assessedMs ? photography.assessedAt : l.range.start;
            return `${rangeText({start, end: l.range.end})} ${l.value}`;
        }),
        ...(noOutdoorLight ? ['截稿时间已过今日主要户外光线时段，剩余时段无可用外拍窗口。'] : []),
    ];
    const sunsetOutlook = {available: '可以为晚霞留出时间', nearby: '适合就近看看', 'no-opportunity': '无需专程等候',
        unknown: '天边能否出彩还摸不准，无需专程等候', blocked: '留在室内', past: '今天可等的时段已过'};
    const strength = fusion.sunset.physicalScore;
    const sunsetLevel = strength === null ? null : Math.round(strength) as NonNullable<typeof sunset.overall.level>;
    const boundaries = coalesce(photography.eligibility.map(e => ({range: e.range, value: e.qualification})));
    const byKey = new Map(packet.windows.map(w => [w.key, w.range]));
    return [
        `日期 ${evidence.target.localDate} 仅供背景参考，页眉已有日期与时段。截稿 ${clock(photography.assessedAt)}，全刊使用北京时间。`,
        ...(!historical && closedDay ? ['今日状态：日落与户外拍摄时段均已结束，严禁向读者推荐在截稿前已过去的钟点出门拍摄；全刊转为今日收尾回顾、室内/夜间可拍思路或次日准备建议。'] : []),
        ...editorialWeatherLines(models),
        ...(rainInForecast(models) ? [wetSurfaceAdvice] : []),
        `日出 ${solar.sunrise ? clock(solar.sunrise) : '无对应事件'}，日落 ${solar.sunset ? clock(solar.sunset) : '无对应事件'}。`,
        ...solarPeriodLines(solar, photography.components, historical ? undefined : assessedMs),
        ...lightingLines,
        ...editorialRiskLines([...photography.risks, ...sunset.risks]),
        ...boundaries.filter(b => b.value !== 'eligible').map(b => `${rangeText(b.range)} ${b.value === 'blocked' ? '户外拍摄停下，改在室内拍' : '户外条件还不清楚，不安排外拍'}。`),
        `各题材主推时段：${describe(fusion.mainWindowIds, true)}。`, `可等的其他拍摄时段：${describe(fusion.waitingWindowIds)}。`,
        `晚霞：${sunsetOutlook[!historical && closedDay ? 'past' : sunset.selection.state]}。`,
        ...(sunsetLevel !== null ? [`全天云层着色条件：${PHYSICAL_SUNSET_WORDS[sunsetLevel]}。`] : []),
        ...waits.map(w => `${rangeText(w.remainingRange!)} ${w.waitingValue === 'worthwhile' ? '值得等晚霞' : '就近看天边'}。`),
        ...(sunset.peak && (historical || (!sunsetPast && Date.parse(sunset.peak.at) > assessedMs)) ? [`天边局部最有看头的时间 ${clock(sunset.peak.at)}，方位 ${sunset.peak.azimuthRange.join('–')}°。`] : []),
        ...((!historical && closedDay) || diagnosticPhrases.some(word => angle.replaceAll(' ', '').includes(word)) ? [] :
            [`编辑立意（拍摄安排以各题材主推时段为准）：${angle}`]),
        '案头摄影资料（授权键仅用于 knowledgeKeys）：',
        ...packet.sources.map(s => {
            const timing = [...new Set(s.windows.map(key => byKey.get(key)))].join('、') || '通用';
            // Keep the archived original and its reference intact. These house-copy
            // edits apply only to our first fieldcraft collection.
            const text = s.key.startsWith('hikari-original-fieldcraft:1:')
                ? s.text.replaceAll('获准进入的室内', '室内').replaceAll('可进入的室内', '室内').replaceAll('可进入的商场', '商场')
                : s.text;
            return `${s.alias} ${genreLabels[s.genre]}（${timing}）${s.title}｜${text}`;
        }),
    ].join('\n');
}
