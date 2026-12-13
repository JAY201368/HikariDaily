/**
 * 文件作用：提取拍摄窗口覆盖的天气、天文和风险证据，生成窗口详情的时间轴、条件摘要和分段提示。
 *
 * 模块调用关系：
 * - 上游调用方：schedule.ts 与 light-sunset.ts 用于拍摄窗口和晚霞详情。
 * - 下游依赖：domain/photography/risks 和 content/interpret 提供风险及等级术语，windows、format、html 与 shared/journal-read 提供时段和展示基础。
 */

import { HAZARD_WORDS } from '../../../content/interpret/hazard-words';
import { airLevel, bearingName, windLevel } from '../../../content/interpret/levels';
import { OUTDOOR_GUST_LIMIT_MS } from '../../../domain/photography/risks';
import type { Metric } from '../../../domain/types';
import type { ReadableJournal } from '../../../shared/journal-read';
import { escapeHtml as e, range, time } from './html';
import { contrastLabel, lightCharacterLabel, mergeRanges, reasonTemplate, transparencyLabel } from './format';
import { chronological, riskMessage } from './windows';

type Body = ReadableJournal['body'];
type Window = Body['timeline']['windows'][number];
type Range = Window['range'];
type RiskInterval = NonNullable<Window['riskIntervals']>[number];
type SlotRisk = Pick<RiskInterval, 'range' | 'blocking' | 'messages'> & { code: RiskInterval['code'] | null };
type Weather = ReadableJournal['weather'];

export function intersection(a: Range, b: Range): Range | null {
    const start = Date.parse(a.start) > Date.parse(b.start) ? a.start : b.start;
    const end = Date.parse(a.end) < Date.parse(b.end) ? a.end : b.end;
    return Date.parse(start) < Date.parse(end) ? { start, end } : null;
}

export function containsTime(range: Range, instant: string | undefined) {
    if (!instant) return false;
    const epoch = Date.parse(instant);
    return Date.parse(range.start) <= epoch && epoch < Date.parse(range.end);
}

export function slotRisks(body: Body, windows: Window[]) {
    const intervals: SlotRisk[] = windows.flatMap((window): SlotRisk[] => {
        const recorded = (window.riskIntervals ?? []).flatMap(interval => {
            const clipped = intersection(window.range, interval.range);
            return clipped ? [{ ...interval, range: clipped }] : [];
        });
        const legacy = window.riskIntervals ? [] : body.risks.flatMap(risk => {
            const clipped = intersection(window.range, risk);
            return clipped ? [{ code: risk.code, range: clipped, blocking: risk.code !== 'air-quality', messages: [risk.message] }] : [];
        });
        const knownBlockers = new Set([...recorded, ...legacy].filter(risk => risk.blocking).flatMap(risk => risk.messages));
        const blockers = window.blockers.filter(message => !knownBlockers.has(message));
        const fallback = blockers.length ? [{ code: null, range: window.range, blocking: true, messages: blockers }] : [];
        return [...recorded, ...legacy, ...fallback];
    });
    const merged: SlotRisk[] = [];
    const lastByHazard = new Map<string, SlotRisk>();
    for (const interval of intervals.sort(chronological)) {
        const key = JSON.stringify([interval.blocking, interval.code, interval.code === null ? interval.messages.map(reasonTemplate) : null]);
        const last = lastByHazard.get(key);
        if (last && Date.parse(interval.range.start) <= Date.parse(last.range.end)) {
            if (Date.parse(interval.range.end) > Date.parse(last.range.end)) last.range = { ...last.range, end: interval.range.end };
            last.messages = [...new Set([...last.messages, ...interval.messages])];
        } else {
            const item = { ...interval };
            lastByHazard.set(key, item);
            merged.push(item);
        }
    }
    return merged.sort((a, b) => Number(b.blocking) - Number(a.blocking) || chronological(a, b));
}

export function slotAstronomy(windows: Window[], full: Range) {
    return (['golden', 'blue'] as const).flatMap(phase => mergeRanges(windows.flatMap(window =>
        window.astronomicalRanges.flatMap(astronomy => {
            const clipped = astronomy.phase === phase && intersection(full, astronomy.range);
            return clipped ? [clipped] : [];
        }))).map(range => ({ phase, range }))).sort(chronological);
}

const stripLabels = {
    eligible: '可拍', unknown: '资格未知', health: '健康提示', blocked: '阻断', golden: '黄金', blue: '蓝调', now: '当前',
} as const;
type StripKind = keyof typeof stripLabels;

export function slotTimelineHtml(full: Range, qualification: Window['qualification'], risks: SlotRisk[],
    astronomy: ReturnType<typeof slotAstronomy>, current: string | undefined) {
    const start = Date.parse(full.start), end = Date.parse(full.end);
    if (end <= start) return '';
    const percent = (instant: string) => (Date.parse(instant) - start) / (end - start) * 100;
    const spans = (['health', 'blocked'] as const).flatMap(kind =>
        mergeRanges(risks.filter(risk => risk.blocking === (kind === 'blocked')).map(risk => risk.range)).map(range => ({ kind, range })));
    const bands = [...spans, ...astronomy.map(({ phase, range }) => ({ kind: phase, range }))];
    const now = containsTime(full, current) ? current : undefined;
    const labels = new Set<StripKind>([qualification, ...bands.map(band => band.kind)]);
    if (now) labels.add('now');
    const breakdown = [
        qualification === 'blocked' ? '天气风险阻断' : qualification === 'eligible' ? '可拍时段' : '拍摄资格未知',
        ...bands.map(band => `${range(band.range)} ${stripLabels[band.kind]}`),
        ...(now ? [`${time(now)} 当前北京时间`] : []),
    ];
    // Leave 15% between labels, including the clock labels anchored to each edge.
    const ticks = [full.start];
    const boundaries = [...new Set(bands.flatMap(({ kind, range }) =>
        kind === 'golden' || kind === 'blue' ? [range.start] : [range.start, range.end]))].sort((a, b) => Date.parse(a) - Date.parse(b));
    for (const instant of boundaries) {
        if (percent(instant) - percent(ticks.at(-1)!) >= 15 && percent(instant) <= 85) ticks.push(instant);
    }
    ticks.push(full.end);
    return `<div class="detail-window-timeline">
<div role="img" aria-label="${e(`${range(full)} 时段分布：${breakdown.join('；')}`)}">
<div class="detail-window-strip" data-strip-base="${qualification}" aria-hidden="true">
${bands.map(band => `<span class="detail-strip-span" data-strip-kind="${band.kind}" style="--strip-start:${percent(band.range.start)}%;--strip-width:${percent(band.range.end) - percent(band.range.start)}%"></span>`).join('')}
${now ? `<span class="detail-strip-now" style="--strip-start:${percent(now)}%" aria-hidden="true"></span>` : ''}
</div>
<div class="detail-strip-ticks" aria-hidden="true">${ticks.map(instant =>
        `<time style="--strip-start:${percent(instant)}%">${e(time(instant))}</time>`).join('')}</div>
</div>
<div class="detail-strip-legend" aria-hidden="true">${[...labels].map(kind =>
        `<span><i data-strip-kind="${kind}"></i>${stripLabels[kind]}</span>`).join('')}</div>
</div>`;
}

type SlotHour = { range: Range; weather: Weather['hours'][number]; reading: Weather['interpretation']['hours'][number] };

export function slotHours(weather: Weather, full: Range): SlotHour[] {
    return weather.hours.flatMap((hour, index) => {
        const clipped = intersection(hour, full);
        return clipped ? [{ range: clipped, weather: hour, reading: weather.interpretation.hours[index] }] : [];
    });
}

function numberRange(values: number[], digits = 0) {
    const min = Math.min(...values).toFixed(digits), max = Math.max(...values).toFixed(digits);
    return min === max ? min : `${min}–${max}`;
}

function phaseSummary(labels: string[], fallback: string) {
    const distinct = [...new Set(labels)];
    if (distinct.length <= 2) return distinct.join('、') || fallback;
    const phases = labels.filter((label, index) => label !== labels[index - 1]);
    return phases.length <= 5 ? phases.join(' → ') : distinct.join('、') + '交替';
}

function hourlyValues(hours: SlotHour[], value: (hour: SlotHour) => number | null) {
    return hours.flatMap(hour => {
        const sample = value(hour);
        return sample === null ? [] : [sample];
    });
}

function timedLabels(hours: SlotHour[], labelFor: (hour: SlotHour) => string | null) {
    const phases: { range: Range; label: string }[] = [];
    for (const hour of hours) {
        const label = labelFor(hour);
        if (!label) continue;
        const previous = phases.at(-1);
        if (previous?.label === label && Date.parse(previous.range.end) === Date.parse(hour.range.start)) {
            previous.range = { ...previous.range, end: hour.range.end };
        } else phases.push({ range: hour.range, label });
    }
    return phases;
}

const wetSky = new Set(['drizzle', 'showers', 'snow', 'sleet', 'thunder', 'rain']);
function rainLabel({ reading: { sky, rain } }: SlotHour) {
    if (wetSky.has(sky.key) && sky.key !== 'rain') return sky.label;
    if (rain.key !== 'none' && rain.key !== 'unknown') return rain.label;
    return sky.key === 'rain' ? sky.label : null;
}
function peakReading(metric: Metric<number>) {
    const values = metric.alternatives?.map(reading => reading.value) ?? [];
    if (metric.value !== null) values.push(metric.value);
    return values.length ? Math.max(...values) : null;
}
const gustSpeed = (hour: SlotHour) => peakReading(hour.weather.weather.windGust);
const isStrongGust = (hour: SlotHour) => (gustSpeed(hour) ?? 0) > OUTDOOR_GUST_LIMIT_MS;
const aqiValue = (hour: SlotHour) => peakReading(hour.weather.air.referenceAqi);
const isUnhealthy = (hour: SlotHour) => (aqiValue(hour) ?? 0) >= 151;
const timedText = (spans: Range[]) => spans.map(range).join('、');

export function slotConditions(hours: SlotHour[], light: Body['lightSequence'], risks: SlotRisk[]): [string, string][] {
    const characters = light.flatMap(item => item.directDiffuse.value ? [lightCharacterLabel(item.directDiffuse.value)] : []);
    const contrasts = light.flatMap(item => item.contrast.value ? [contrastLabel(item.contrast.value)] : []);
    const transparency = light.flatMap(item => item.transparency.value ? [transparencyLabel(item.transparency.value)] : []);
    const lightSummary = [phaseSummary(characters, '光线未知'), phaseSummary(contrasts, '反差未知'),
        phaseSummary(transparency, '通透度未知')].join(' · ');

    const skies = ['clear', 'partly', 'cloudy', 'overcast'];
    const skyLabels = [...new Map(hours.filter(({ reading }) => !wetSky.has(reading.sky.key) && reading.sky.key !== 'unknown')
        .map(({ reading }) => [reading.sky.key, reading.sky.label])).entries()];
    const clouds = skyLabels.filter(([key]) => skies.includes(key)).sort(([a], [b]) => skies.indexOf(a) - skies.indexOf(b));
    const skyRange = clouds.length > 1 ? `${clouds[0][1]}至${clouds.at(-1)![1]}` : clouds[0]?.[1];
    const rain = timedLabels(hours, rainLabel);
    const rainSpans = rain.map(item => `${range(item.range)} ${item.label}`).join('；');
    const skySummary = [skyRange, skyLabels.find(([key]) => key === 'fog')?.[1], rainSpans].filter(Boolean).join('，');
    const temperature = hourlyValues(hours, hour => hour.weather.weather.temperature.value);

    const wind = hourlyValues(hours, hour => hour.weather.weather.windSpeed.value).map(windLevel);
    const directions = [...new Set(hours.flatMap(({ weather: { weather } }) =>
        weather.windFrom.value !== null && weather.windSpeed.value !== null && windLevel(weather.windSpeed.value) >= 2
            ? [bearingName(weather.windFrom.value)] : []))];
    const direction = directions.length > 2 ? '风向多变 ' : directions.length ? directions.join('至') + '风 ' : '';
    const windSummary = !wind.length ? '风力未知' : Math.max(...wind) <= 1 ? '几乎无风' : `${direction}${numberRange(wind)} 级`;
    const strongGusts = hours.filter(isStrongGust);
    const gusts = hourlyValues(strongGusts.length ? strongGusts : hours, gustSpeed).map(windLevel).filter(value => value >= 4);
    const gustTiming = strongGusts.length && strongGusts.length < hours.length ? `（${timedText(mergeRanges(strongGusts.map(hour => hour.range)))}）` : '';
    const gustSummary = gusts.length ? `阵风 ${numberRange(gusts)} 级${gustTiming}` : '';
    const visibility = hourlyValues(hours, hour => hour.weather.weather.visibility.value).map(meters => meters / 1000);
    const visibilitySummary = visibility.length ? `能见度 ${numberRange(visibility, Math.min(...visibility) >= 10 ? 0 : 1)} 公里` : '能见度未知';

    const aqi = hourlyValues(hours, aqiValue);
    const unhealthy = timedLabels(hours, hour => isUnhealthy(hour) ? '空气' + airLevel(aqiValue(hour)!).label : null);
    const unmapped = risks.filter(risk => risk.code === 'air-quality' && !unhealthy.some(item => intersection(item.range, risk.range)));
    const airAlerts = [...unhealthy.map(item => `${item.label}（${range(item.range)}）`),
        ...unmapped.map(risk => `户外健康提示（${range(risk.range)}）`)];
    const airSummary = airAlerts.length ? airAlerts.join('；') : aqi.length ? '空气' + airLevel(Math.max(...aqi)).label : '空气不明';
    const drySummary = hours.length && hours.every(({ reading }) => reading.rain.key === 'none') ? '无雨' : '降水资料不足';
    return [
        ['光线与反差', lightSummary],
        ['天色与气温', `${skySummary || '天色未知'} · ${temperature.length ? numberRange(temperature) + '°C' : '气温未知'}`],
        ['风力与能见度', [windSummary, gustSummary, visibilitySummary].filter(Boolean).join(' · ')],
        ['降水与空气', [rainSpans || drySummary, airSummary, aqi.length && `AQI ${numberRange(aqi)}`].filter(Boolean).join(' · ')],
    ];
}

export function slotSegmentCues(segment: Range, hours: SlotHour[], risks: SlotRisk[]) {
    const overlap = hours.filter(hour => intersection(hour.range, segment));
    const hazards = risks.filter(risk => intersection(risk.range, segment));
    const aqi = hourlyValues(overlap.filter(isUnhealthy), aqiValue);
    const gusts = hourlyValues(overlap.filter(isStrongGust), gustSpeed).map(windLevel);
    const rain = [...new Set(overlap.flatMap(hour => rainLabel(hour) ?? []))];
    const notices = [
        aqi.length ? `AQI ${numberRange(aqi)}` : hazards.some(risk => risk.code === 'air-quality') ? '户外健康提示' : '',
        ...rain, gusts.length ? `阵风 ${numberRange(gusts)} 级` : '',
        ...hazards.filter(risk => risk.blocking).flatMap(risk => {
            if (!risk.code) return ['天气风险阻断'];
            if (risk.code === 'strong-wind' && gusts.length) return [];
            if (risk.code === 'heavy-rain' && risk.messages.some(message => message.includes('冻雨'))) return [HAZARD_WORDS.sleet.printedLabel];
            return [HAZARD_WORDS[risk.code].printedLabel];
        }),
    ];
    return [...new Set(notices.filter(Boolean))].map(notice => ` · <span class="detail-segment-cue">${e(notice)}</span>`).join('');
}

export function slotRiskText(risk: SlotRisk) {
    return riskMessage(risk.messages) || (risk.blocking ? risk.messages.join(' ') : '');
}
