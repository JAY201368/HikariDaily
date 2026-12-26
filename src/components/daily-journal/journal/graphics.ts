/**
 * 文件作用：生成日刊的太阳时刻、天空和拍摄机会时间轴，以及晚霞方向、云层仰角、热图和光照图表。
 *
 * 模块调用关系：
 * - 上游调用方：adapter.ts、instrument-controls.ts 及 editorial、instruments、light-sunset、schedule 使用。
 * - 下游依赖：domain/schemas/primitives 与 content/journal/genres 提供角度和题材约定，html、format 和 windows 处理展示数据，shared/journal-read 提供数据类型。
 */

import { DAY_MS } from '../../../domain/schemas/primitives';
import type { ReadableJournal, SharedJournalRead } from '../../../shared/journal-read';
import { genreNames, genres } from '../../../content/journal/genres';
import { escapeHtml as e, paragraph, range, time } from './html';
import { contrastLabel, lightCharacterLabel, qualificationBadge, transparencyLabel } from './format';

import type { UnifiedWindowSlot } from './windows';

type Body = NonNullable<SharedJournalRead['body']>;
type Window = Body['timeline']['windows'][number];
type Range = Window['range'];
type Solar = ReadableJournal['observer']['solar'];

const dayPercent = (instant: string, dayStart: number) =>
    Math.min(100, Math.max(0, (Date.parse(instant) - dayStart) / DAY_MS * 100));
const percent = (value: number) => `${value.toFixed(4)}%`;
const solarRanges = [
    ['morningBlue', '清晨蓝调', 'blue', 'early'],
    ['morningGolden', '清晨黄金', 'golden', 'early'],
    ['eveningGolden', '傍晚黄金', 'golden', 'late'],
    ['eveningBlue', '傍晚蓝调', 'blue', 'late'],
] as const;

export const solarNames = [
    ['morningBlue', '清晨蓝调时刻'],
    ['morningGolden', '清晨黄金时刻'],
    ['eveningGolden', '傍晚黄金时刻'],
    ['eveningBlue', '傍晚蓝调时刻'],
] as const;

export function solarHtml(journal: ReadableJournal) {
    const { solar } = journal.observer;
    const sunTimes = paragraph(`日出 ${time(solar.sunrise)} / 日落 ${time(solar.sunset)}`);
    const rows = solarNames.map(([key, label], index) => `<dt>${label}</dt><dd>${e(range(solar[key]))}${solar[key]?`<button type="button" class="clip-snips" aria-label="摘录${label}" data-clip="phase|${index}"></button>`:''}</dd>`).join('');
    const description = paragraph('蓝调时刻为太阳在地平线下 4°–6°的时段；黄金时刻为太阳高度在 −4°至 6°之间的时段。');
    return `<section class="detail-solar"><h3>光线时刻 · 天文推算</h3>${sunTimes}<dl>${rows}</dl>${description}</section>`;
}

export const windowStatusNames = { future: '未开始', ongoing: '进行中', past: '已结束' } as const;

export function selectedHourMarker(hour: number) {
    return { left: `${((hour + 0.5) / 24 * 100).toFixed(2)}%`, label: `${String(hour).padStart(2, '0')}:00（表盘所选）` };
}

export function journalSkyTimelineHtml(journal: ReadableJournal, selectedHour: number) {
    const { projectedAt, observer: { solar }, weather: { interpretation } } = journal;
    const dayStart = Date.parse(journal.weather.hours[0].start);
    const now = dayPercent(projectedAt, dayStart);
    const marker = selectedHourMarker(selectedHour);
    const solarLabels = solarRanges.flatMap(([key, label, color, side]) => {
        const segment = solar[key];
        if (!segment) return [];
        const start = dayPercent(segment.start, dayStart);
        const end = dayPercent(segment.end, dayStart);
        const caption = `${label} ${range(segment)}`;
        return [{ caption, html: `<span class="tl-solar-callout tl-solar-${side} lt-${color}" data-start-pct="${start}" data-end-pct="${end}" style="--sun-mark:${percent((start + end) / 2)}" title="${e(caption)}"><span>${e(label)} <time>${e(range(segment))}</time></span></span>` }];
    });
    const light = solarRanges.flatMap(([key, label, color]) =>
        (solar.occurrences?.[key] ?? (solar[key] ? [solar[key]] : [])).map(segment => {
            const start = dayPercent(segment.start, dayStart);
            const end = dayPercent(segment.end, dayStart);
            return `<i class="lt-${color}" data-start-pct="${start}" data-end-pct="${end}" style="left:${percent(start)};width:${percent(end - start)}" title="${e(`${label} ${range(segment)}`)}"></i>`;
        })).join('');
    const sky = interpretation.hours.map((reading, index) => {
        const risk = journal.weather.hours[index].risks.some(note => note.code !== 'air-quality');
        return `<i class="sky-${e(reading.sky.key)} rain-${e(reading.rain.key)}${risk ? ' risk' : ''}${index < Math.floor(now * 24 / 100) ? ' past' : ''}" data-h="${index}"></i>`;
    }).join('');
    const aria = [`今天的天色：${interpretation.weatherLine}`, ...solarLabels.map(item => item.caption), '打开 24 小时明细'].join('。');
    return `<button type="button" class="sky-timeline tl-grid-aligned" data-detail="hours" aria-label="${e(aria)}" aria-description="${marker.label}">
<span class="tl-solar-strip" aria-hidden="true">${solarLabels.map(item => item.html).join('')}</span>
<span class="tl-rail" aria-hidden="true">光线</span><span class="tl-light" aria-hidden="true">${light}</span>
<span class="tl-rail" aria-hidden="true">天色</span><span class="tl-sky" aria-hidden="true">${sky}<b class="tl-now" style="left:${percent(now)}" data-now-pct="${now}" title="现在 ${e(time(projectedAt))}"></b><b class="tl-selected" data-timeline-selected data-selected-hour="${marker.label}" title="${marker.label}" style="left:${marker.left}"></b><span class="tl-hover-guide" hidden aria-hidden="true"><b class="tl-hover-line"></b><span class="tl-hover-tag"></span></span></span>
<span class="tl-ticks" aria-hidden="true">${[0, 6, 12, 18, 24].map(hour => `<span style="left:${hour / 24 * 100}%">${String(hour).padStart(2, '0')}</span>`).join('')}</span>
</button>`;
}

// Pack by the drawn width so even adjacent short windows have separate hit areas.
type BarWindow = Window | UnifiedWindowSlot;
const barGoal = (item: BarWindow) => 'goal' in item ? item.goal : item.opportunityId;
export function packOpportunityBars<T extends BarWindow>(windows: readonly T[], dayStart: number) {
    const minWidth = 1.8;
    const bars = windows.map(window => {
        const start = dayPercent(window.range.start, dayStart);
        const width = Math.max(minWidth, dayPercent(window.range.end, dayStart) - start);
        return { window, left: Math.min(start, 100 - width), width };
    }).sort((a, b) => a.left - b.left || b.width - a.width);
    const rows: (typeof bars)[] = [];
    for (const bar of bars) {
        const available = rows.filter(row => {
            const previous = row.at(-1)!;
            return previous.left + previous.width <= bar.left + 1e-9;
        });
        const row = available.find(row => barGoal(row.at(-1)!.window) === barGoal(bar.window)) ?? available[0];
        if (row) row.push(bar);
        else rows.push([bar]);
    }
    return rows;
}

export function opportunityTracksHtml(windows: readonly UnifiedWindowSlot[], dayStart: number): string;
export function opportunityTracksHtml(windows: readonly Window[], dayStart: number, name: (window: Window) => string): string;
export function opportunityTracksHtml(windows: readonly BarWindow[], dayStart: number, name?: (window: Window) => string) {
    const presentGenres = genres.filter(genre => windows.some(window => window.genre === genre));
    if (!presentGenres.length) {
        return '<div class="tl-opportunities tl-grid-aligned"><span class="tl-rail">机会</span><p class="tl-no-opportunities">今日全天暂无户外拍摄窗口</p></div>';
    }
    const windowTitle = (window: BarWindow) => 'title' in window ? window.title : name!(window);
    return `<div class="tl-opportunities tl-grid-aligned" role="group" aria-label="按题材划分的全天拍摄机会">${presentGenres.map(genre => {
        const topics = new Map<string, BarWindow[]>();
        for (const window of windows.filter(window => window.genre === genre)) {
            const goal = barGoal(window);
            const items = topics.get(goal);
            if (items) items.push(window);
            else topics.set(goal, [window]);
        }
        const tracks = Array.from(topics, ([goal, items]) => {
            const rows = packOpportunityBars(items, dayStart);
            return {
                goal, title: windowTitle(items[0]), rows,
                start: Math.min(...items.map(window => dayPercent(window.range.start, dayStart))),
                maxWidth: Math.max(...rows.flat().map(bar => bar.width)),
            };
        }).sort((a, b) => a.start - b.start || b.maxWidth - a.maxWidth);
        return `<div class="tl-opp-group tl-opp-${genre}" role="group" aria-label="${genreNames[genre]}时段">
<span class="tl-rail tl-opp-genre" style="grid-row:1 / span ${tracks.length}">${genreNames[genre]}</span>
${tracks.map(({ goal, title, rows }) => `<span class="tl-opp-topic" data-goal="${e(goal)}" title="${e(title)}">${e(title)}</span>
<div class="tl-opp-lane" role="group" aria-label="${e(`${genreNames[genre]} · ${title}`)}">${rows.map(row =>
            `<div class="tl-opp-row">${row.map(({ window, left, width }) => {
                const slot = 'primaryId' in window ? window : null;
                const id = e('primaryId' in window ? window.primaryId : window.id);
                const badge = slot?.badge ?? qualificationBadge(window.qualification) ?? (window.short ? '短时机会' : null);
                const main = slot?.isMain ?? ('selection' in window && window.selection === 'main');
                const label = e([genreNames[genre], windowTitle(window), range(window.range), main ? '主推' : null, windowStatusNames[window.status], badge].filter(Boolean).join(' · '));
                return `<button type="button" class="tl-opp-bar tl-opp-${genre} tl-opp-${window.qualification === 'blocked' ? 'blocked' : window.status}" id="timeline-window-${id}" data-start-pct="${dayPercent(window.range.start, dayStart)}" data-end-pct="${dayPercent(window.range.end, dayStart)}" data-clock="${e(range(window.range))}" data-detail="${slot ? e(slot.detailKey) : 'window-' + id}" data-window-id="${id}" data-goal="${e(goal)}"${main ? ' data-main="true"' : ''} style="left:${percent(left)};width:${percent(width)}" title="${label}" aria-label="${label}"></button>`;
            }).join('')}</div>`).join('')}</div>`).join('')}</div>`;
    }).join('')}</div>`;
}

export function timelineLegendHtml(windows: readonly Window[]) {
    const keys = [
        ['lt-golden', '黄金时刻'], ['lt-blue', '蓝调时刻'], ['legend-rain', '降水'],
        ['legend-risk', '天气风险'], ['legend-now', '现在'], ['legend-selected', '表盘选时'],
        ...genres.filter(genre => windows.some(window => window.genre === genre)).map(genre => [`tl-opp-${genre} legend-genre`, genreNames[genre]]),
    ];
    return `<div class="tl-legend" aria-label="时间轴图例">${keys.map(([style, label]) => `<span><i class="${style}" aria-hidden="true"></i>${label}</span>`).join('')}</div>`;
}

export function lightMiniTableHtml(body: Body, projectedAt: string) {
    const rows: { ranges: Range[]; light: string; contrast: string; night: boolean }[] = [];
    const now = Date.parse(projectedAt);
    for (const item of body.lightSequence) {
        const night = item.phase === 'night';
        const light = night ? '无自然光' : lightCharacterLabel(item.directDiffuse.value);
        const contrast = night ? '—' : contrastLabel(item.contrast.value);
        const previous = rows.at(-1);
        const last = previous?.ranges.at(-1);
        if (previous && last && previous.night === night && previous.light === light && previous.contrast === contrast &&
            Date.parse(last.end) === Date.parse(item.range.start)) {
            last.end = item.range.end;
        } else {
            rows.push({ ranges: [{ ...item.range }], light, contrast, night });
        }
    }
    const night = rows.filter(row => row.night);
    const daytime = rows.filter(row => !row.night);
    if (night.length) daytime.push({ ...night[0], ranges: night.flatMap(row => row.ranges) });
    return `<table class="light-mini-table" aria-label="全天光质与反差"><thead><tr><th scope="col">时段</th><th scope="col">光质</th><th scope="col">反差</th></tr></thead><tbody>${daytime.map(row => {
        const current = row.ranges.some(period => Date.parse(period.start) <= now && now < Date.parse(period.end));
        const times = e(row.ranges.map(range).join('、'));
        return `<tr${current ? ' aria-current="time"' : ''}${row.night ? ' class="light-night"' : ''}><th scope="row"${row.night ? ` title="${times}" aria-label="夜间 ${times}"` : ''}>${row.night ? '夜间' : times}</th><td>${e(row.light)}</td><td>${e(row.contrast)}</td></tr>`;
    }).join('') || '<tr><td colspan="3">暂无分时光线资料</td></tr>'}</tbody></table>`;
}

export function currentWeatherGridHtml(journal: ReadableJournal) {
    const { projectedAt } = journal;
    const clock = time(projectedAt);
    const current = journal.weather.interpretation.hours[Number(clock.slice(0, 2))];
    const air = current.air.key === 'sensitive' ? '敏感人群注意' : current.air.label.replace(/^空气/u, '');
    const metrics = [['风况', current.wind.label], ['远景', current.visibility.label], ['空气', air]];
    return `<section class="weather-box" aria-label="当前天气">
<div class="weather-box-heading"><strong>${e(current.temperature.label)}</strong><span>${e(current.sky.label)}</span><time datetime="${e(projectedAt)}">${e(clock)}</time></div>
<dl class="weather-box-metrics">${metrics.map(([label, value]) => `<div><dt>${label}</dt><dd>${e(value)}</dd></div>`).join('')}</dl>
</section>`;
}

const compassX = 86;
const compassY = 82;
const compassPoint = (degrees: number, radius: number) => {
    const angle = degrees * Math.PI / 180;
    return { x: compassX + Math.sin(angle) * radius, y: compassY - Math.cos(angle) * radius };
};
const pathPoint = ({ x, y }: { x: number; y: number }) => `${x.toFixed(2)} ${y.toFixed(2)}`;
const wrapBearing = (degrees: number) => ((degrees % 360) + 360) % 360;
export const roundSunsetBearing = (azimuth: number) => wrapBearing(Math.round(azimuth));
const angularDistance = (a: number, b: number) => Math.abs(wrapBearing(a - b + 180) - 180);

function sunsetLabelPoint(azimuth: number, bearing: number, sectorMidpoint: number | null) {
    const fromCardinal = bearing - Math.round(bearing / 90) * 90;
    if (Math.abs(fromCardinal) >= 24) {
        const { x, y } = compassPoint(bearing + Math.sign(fromCardinal) * 4, 72);
        return { x: Math.max(18, Math.min(154, x)), y: Math.max(14, Math.min(150, y)) };
    }

    const clockwise = azimuth + 90;
    const counterclockwise = azimuth - 90;
    const offsetBearing = sectorMidpoint !== null &&
        angularDistance(counterclockwise, sectorMidpoint) > angularDistance(clockwise, sectorMidpoint)
        ? counterclockwise : clockwise;
    const ray = compassPoint(azimuth, 28);
    // Leave room for the horizontal label and its halo across the ray's perpendicular.
    const angle = azimuth * Math.PI / 180;
    const halfWidth = `${bearing}°`.length * 3.1;
    const clearance = halfWidth * Math.abs(Math.cos(angle)) + 6 * Math.abs(Math.sin(angle)) + 2.5;
    const offset = compassPoint(offsetBearing, Math.max(10, clearance));
    return { x: ray.x + offset.x - compassX, y: ray.y + offset.y - compassY };
}

export function sunsetCompassSvg(sunset: Body['sunset'], solar: Pick<Solar, 'sunset'>, azimuth: number | null) {
    const peak = sunset.peak;
    const bearing = azimuth === null ? null : roundSunsetBearing(azimuth);
    const description = [
        bearing === null ? '日落方位未知' : `日落 ${time(solar.sunset)}，方位 ${bearing}°`,
        peak ? `局部峰值方位 ${peak.azimuthRange.join('–')}°，仰角 ${peak.elevationRange.join('–')}°` : '局部峰值方向未知',
    ].join('。');
    let sector = '';
    let sectorMidpoint: number | null = null;
    if (peak) {
        const [start, end] = peak.azimuthRange;
        const sweep = end < start ? end - start + 360 : end - start;
        sectorMidpoint = start + sweep / 2;
        sector = sweep === 360 ? `<circle class="compass-sector" cx="${compassX}" cy="${compassY}" r="48"/>` :
            `<path class="compass-sector" d="M ${compassX} ${compassY} L ${pathPoint(compassPoint(start, 48))} A 48 48 0 ${sweep > 180 ? 1 : 0} 1 ${pathPoint(compassPoint(end, 48))} Z"/>`;
    }
    let sunsetMarker = '';
    if (azimuth !== null && bearing !== null) {
        const label = sunsetLabelPoint(azimuth, bearing, sectorMidpoint);
        sunsetMarker = `<path class="compass-sunset" d="M ${compassX} ${compassY} L ${pathPoint(compassPoint(azimuth, 53))}"><title>日落 ${bearing}°</title></path>
<path class="compass-marker" d="M ${compassX} ${compassY - 55} l 3 4 -3 4 -3 -4 Z" transform="rotate(${azimuth.toFixed(2)} ${compassX} ${compassY})"/>
<text class="compass-sunset-label" x="${label.x.toFixed(2)}" y="${label.y.toFixed(2)}" text-anchor="middle" dominant-baseline="central">${bearing}°</text>`;
    }
    return `<svg class="sunset-compass" viewBox="0 0 172 164" width="172" height="164" role="img" aria-label="${e(description)}">
<circle class="compass-ring" cx="${compassX}" cy="${compassY}" r="49"/><circle class="compass-inner" cx="${compassX}" cy="${compassY}" r="32"/>
<path class="compass-inner" d="M 37 82 H 135 M 86 33 V 131"/>
${sector}
<path class="compass-ticks" d="${Array.from({ length: 8 }, (_, i) => `M ${pathPoint(compassPoint(i * 45, 49))} L ${pathPoint(compassPoint(i * 45, i % 2 ? 45 : 42))}`).join(' ')}"/>
${sunsetMarker}
<circle class="compass-center" cx="${compassX}" cy="${compassY}" r="2"/>
<g class="compass-labels" text-anchor="middle">
<text class="compass-north" x="86" y="20">北 <tspan class="compass-deg">0°</tspan></text>
<text x="154" y="78">东</text><text class="compass-deg" x="154" y="90">90°</text>
<text x="86" y="151">南 <tspan class="compass-deg">180°</tspan></text>
<text x="18" y="78">西</text><text class="compass-deg" x="18" y="90">270°</text>
</g>
</svg>`;
}

const elevationX = 20;
const elevationY = 68;
const elevationPoint = (degrees: number, radius: number) => {
    const angle = degrees * Math.PI / 180;
    return pathPoint({ x: elevationX + Math.cos(angle) * radius, y: elevationY - Math.sin(angle) * radius });
};

function elevationZoneLabel(low: number, high: number) {
    if (high <= 15) return '低空 · 贴近地平线';
    if (low >= 45) return '高空 · 接近天顶';
    if (high <= 30) return '中低空 · 地平线上方';
    if (low >= 20 && high <= 60) return '中空 · 平视偏上';
    return '跨多高度层';
}

export function sunsetElevationHtml(peak: NonNullable<Body['sunset']['peak']>) {
    const [start, end] = peak.elevationRange;
    const low = Math.max(0, Math.min(start, end, 90));
    const high = Math.min(90, Math.max(start, end, 0));
    const origin = `${elevationX} ${elevationY}`;
    // The arc travels clockwise from the higher elevation down to the lower one.
    const sector = high > low
        ? `M ${origin} L ${elevationPoint(high, 47)} A 47 47 0 0 1 ${elevationPoint(low, 47)} Z`
        : `M ${origin} L ${elevationPoint(low, 47)}`;
    const guides = [30, 60].map(degrees => `M ${origin} L ${elevationPoint(degrees, 48)}`).join(' ');
    const ticks = [30, 45, 60].map(degrees => `M ${elevationPoint(degrees, 44)} L ${elevationPoint(degrees, 48)}`).join(' ');
    return `<div class="sunset-elevation" role="img" aria-label="局部峰值仰角 ${start}–${end}°，从 0° 地平线到 90° 天顶">
<svg class="sunset-elevation-svg" viewBox="0 0 132 84" width="132" height="84" aria-hidden="true">
<path class="elevation-dome" d="M ${origin} L 20 20 A 48 48 0 0 1 68 68 Z"/>
<path class="elevation-inner" d="M 20 38 A 30 30 0 0 1 50 68"/>
<path class="elevation-guide" d="${guides}"/>
<path class="elevation-sector" d="${sector}"/>
<path class="elevation-ticks" d="${ticks}"/>
<path class="elevation-horizon" d="M 12 68 H 74"/>
<circle class="elevation-observer" cx="${elevationX}" cy="${elevationY}" r="2.2"/>
<g class="elevation-labels">
<text x="12" y="12">90° 天顶</text>
<text class="elevation-reference" x="61" y="28">45°</text>
<text x="76" y="71">0° 地平线</text>
</g></svg>
<div class="sunset-elevation-meta" aria-hidden="true">
<span class="sunset-elevation-title sunset-sector-key">峰值仰角</span>
<strong class="sunset-elevation-range">${start}–${end}°</strong>
<span class="sunset-elevation-zone">${elevationZoneLabel(low, high)}</span>
</div>
</div>`;
}

type SunsetModel = NonNullable<SharedJournalRead['modelDetails']>['sunset'];
const heatmapLevels = ['很低', '偏低', '一般', '较高', '很高'];
const compassNames = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
const coverage = (fraction: number) => `${Math.round(fraction * 100)}%`;

export function sunsetHeatmapHtml(sequence: SunsetModel['sequence'], thresholds: readonly number[] = [0.001, 0.004, 0.16, 0.28], interactive = true) {
    if (!sequence.length) return '<p class="sunset-heatmap-empty">暂无逐帧方位资料。</p>';
    const frames = [...sequence].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    if (frames.every(frame => frame.level === null && frame.score === null && frame.directions.every(d => d.score === null))) {
        const mean = frames.reduce((sum, frame) => sum + frame.coverageFraction, 0) / frames.length;
        const max = Math.max(...frames.map(frame => frame.coverageFraction));
        const badges = [...new Set(frames.flatMap(frame => qualificationBadge(frame.qualification) ?? []))];
        return `<div class="sunset-heatmap-empty">
<strong>${e(range({ start: frames[0].range.start, end: frames.at(-1)!.range.end }))} · 各方向资料不足</strong>
<span>平均覆盖 ${coverage(mean)} · 最高 ${coverage(max)}</span>${badges.map(badge => `<span class="state-pill">${e(badge)}</span>`).join('')}
<p>该评价时段内高空云场或光路采样不足，暂无逐帧方位着色分布。</p></div>`;
    }

    const sectors = [...new Map(frames.flatMap(frame => frame.directions.map(d => [d.azimuthRange.join('–'), d.azimuthRange] as const))).entries()]
        .sort(([, a], [, b]) => a[0] - b[0] || a[1] - b[1]);
    if (!sectors.length) return '<p class="sunset-heatmap-empty">该评价时段暂无方位分项。</p>';
    const tone = (score: number | null) => score === null ? 'unknown' : 1 + thresholds.filter(threshold => score >= threshold).length;
    const labels = frames.map(frame => {
        const tier = frame.level ?? tone(frame.score);
        return `<th scope="col"><i class="hm-tone-${tier}" aria-hidden="true"></i><time datetime="${e(frame.at)}">${time(frame.at)}</time><span${interactive ? ' class="sr-only"' : ''}> · 整体${tier === 'unknown' ? '未知' : heatmapLevels[tier - 1]}</span></th>`;
    });
    const cellsByFrame = frames.map(frame => new Map(frame.directions.map(d => [d.azimuthRange.join('–'), d])));
    const rows = sectors.map(([key, [start, end]], rowIndex) => {
        const midpoint = (start + (end < start ? end + 360 : end)) / 2;
        const label = `${key}° ${compassNames[Math.round(midpoint / 45) % 8]}`;
        return `<tr><th scope="row">${e(label)}</th>${frames.map((frame, index) => {
            const cell = cellsByFrame[index].get(key);
            const tier = tone(cell?.score ?? null);
            const strength = tier === 'unknown' ? '未知' : heatmapLevels[tier - 1];
            const cellCoverage = cell ? coverage(cell.coverageFraction) : '未知';
            if (!interactive) return `<td><span class="hm-static-cell">${strength} · ${cellCoverage}</span></td>`;
            const info = e(`${time(frame.at)} · ${label} · 着色强度 ${strength} · 覆盖率 ${cellCoverage}`);
            return `<td><button type="button" class="hm-cell hm-tone-${tier}" data-hm-info="${info}" tabindex="${rowIndex === 0 && index === 0 ? 0 : -1}" aria-pressed="false" title="${info}" aria-label="${info}"></button></td>`;
        }).join('')}</tr>`;
    });
    const introduction = interactive
        ? '列首色点是该时刻的整体等级。选择方格查看着色强度和覆盖率，键盘用方向键移动，按 Enter 或空格选定。'
        : '列为时刻，行为方位。格内为着色强度与资料覆盖率。';
    const controls = interactive ? `
<ul class="hm-legend" aria-label="着色强度图例">${[...heatmapLevels, '未知'].map((label, i) => `<li><i class="hm-tone-${i === 5 ? 'unknown' : i + 1}" aria-hidden="true"></i>${label}</li>`).join('')}</ul>
<p class="hm-readout" data-heatmap-readout aria-live="polite" aria-atomic="true">尚未选定方格</p>` : '';
    return `<p class="hm-guide">${introduction}</p>${controls}
<div class="sunset-heatmap-scroll" role="region" aria-label="晚霞分时方位矩阵，可左右滚动" tabindex="${interactive ? -1 : 0}"><table class="sunset-heatmap" aria-label="各时刻与方位的着色强度">
<thead><tr><th scope="col">方位 / 时刻</th>${labels.join('')}</tr></thead>
<tbody>${rows.join('')}</tbody>
</table></div>`;
}

export const detailTable = (label: string, headers: string[], rows: string) =>
    `<table class="detail-data-table" aria-label="${label}"><thead><tr>${headers.map(name => `<th scope="col">${name}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`;

export const lightPhases = { day: '白昼', golden: '黄金时段', blue: '蓝调时段', twilight: '晨昏', night: '夜间', unknown: '阶段未知' };

export function lightStageTableHtml(body: Body, projectedAt: string) {
    const rows: { range: Range; phase: keyof typeof lightPhases; readings: string[] }[] = [];
    for (const item of body.lightSequence) {
        const night = item.phase === 'night';
        const readings = [night ? '无自然光' : lightCharacterLabel(item.directDiffuse.value), night ? '—' : contrastLabel(item.contrast.value), transparencyLabel(item.transparency.value)];
        const previous = rows.at(-1);
        if (previous?.phase === item.phase && previous.readings.every((value, i) => value === readings[i]) &&
            Date.parse(previous.range.end) === Date.parse(item.range.start)) previous.range.end = item.range.end;
        else rows.push({ range: { ...item.range }, phase: item.phase, readings });
    }
    const now = Date.parse(projectedAt);
    return rows.length ? detailTable('全天光线变化', ['时段', '光质', '反差', '大气通透'], rows.map(row => {
        const current = Date.parse(row.range.start) <= now && now < Date.parse(row.range.end);
        return `<tr${current ? ' aria-current="time"' : ''}><th scope="row"><time>${e(range(row.range))}</time><small>${lightPhases[row.phase]}${current ? ' · 当前' : ''}</small></th>${row.readings.map(label => `<td>${e(label)}</td>`).join('')}</tr>`;
    }).join('')) : '<p>暂无分时光线资料。</p>';
}

type LightSample = { start: number; end: number; value: number };
function radiationSamples(body: Body, journal: SharedJournalRead) {
    const observer = journal.observer;
    const used = new Set(body.lightSequence.flatMap(item => item.directDiffuse.evidenceIds));
    const series = observer?.series.filter(series => series.pointId === observer.pointId &&
        series.field === 'shortwaveRadiation' && series.unit === 'W/m2' &&
        (series.temporalSemantics === 'preceding-hour-mean' || series.temporalSemantics === 'interval-mean'))
        .map(series => ({ used: used.has(series.id), samples: series.samples.flatMap(sample =>
            sample.value === null || !sample.validRange ? [] : [{
                start: Date.parse(sample.validRange.start), end: Date.parse(sample.validRange.end), value: sample.value,
            }],
        ) }))
        .filter(series => series.samples.length)
        .sort((a, b) => Number(b.used) - Number(a.used) || b.samples.length - a.samples.length);
    if (series?.length) return series[0].samples;
    return body.lightSequence.flatMap(item => {
        // Older editions retain the rounded measurement in a deterministic analysis sentence.
        const value = item.directDiffuse.reasons.map(reason => /^对应预报区间总短波辐射约(\d+(?:\.\d+)?)瓦\/平方米。?$/u.exec(reason)).find(Boolean);
        return value ? [{ start: Date.parse(item.range.start), end: Date.parse(item.range.end), value: Number(value[1]) }] : [];
    });
}

export function lightRadiationChartSvg(journal: ReadableJournal) {
    const { body } = journal;
    const dayStart = Date.parse(journal.weather.hours[0].start), dayEnd = dayStart + DAY_MS;
    const overlaps = (sample: LightSample, start: number, end: number) => sample.start < end && sample.end > start;
    const radiation = radiationSamples(body, journal).filter(sample => overlaps(sample, dayStart, dayEnd));
    const cloudKey = journal.weather.hours.some(hour => hour.weather.cloudLow.value !== null) ? 'cloudLow' : 'cloudTotal';
    const cloudLabel = cloudKey === 'cloudLow' ? '低云量' : '总云量';
    const cloud = journal.weather.hours.flatMap(hour => {
        const value = hour.weather[cloudKey].value;
        return value === null ? [] : [{ start: Date.parse(hour.start), end: Date.parse(hour.end), value }];
    });
    if (!radiation.length && !cloud.length && !body.lightSequence.some(item => item.phase !== 'night' && item.phase !== 'unknown')) return '';

    const x = (epoch: number) => 72 + Math.min(1, Math.max(0, (epoch - dayStart) / DAY_MS)) * 580;
    const radiationMax = Math.max(100, Math.ceil(Math.max(...radiation.map(sample => sample.value)) / 100) * 100);
    const solar = journal.observer.solar;
    const daylight = solar.sunrise && solar.sunset ? [{ start: solar.sunrise, end: solar.sunset }] :
        body.lightSequence.filter(item => item.altitude !== null && item.altitude >= 0).map(item => item.range);
    const radiationLabel = radiation.length ? '短波辐射' : '日照时段';
    const radiationPanel = radiation.length ? radiation.map(sample => {
        const start = x(sample.start), end = x(sample.end), top = 76 - 47 * sample.value / radiationMax;
        return `<path class="light-chart-radiation" d="M ${start} 76 V ${top} H ${end} V 76 Z"/><path class="light-chart-line" d="M ${start} ${top} H ${end}"/>`;
    }).join('') : daylight.map(period => {
        const start = x(Date.parse(period.start)), end = x(Date.parse(period.end));
        return end > start ? `<rect class="light-chart-radiation" x="${start}" y="43" width="${end - start}" height="32"/>` : '';
    }).join('');
    const cloudPanel = cloud.map(sample => {
        const start = x(sample.start), height = Math.max(1, 39 * sample.value / 100);
        return `<rect class="light-chart-cloud" x="${start + 1}" y="${131 - height}" width="${x(sample.end) - start - 2}" height="${height}"/>`;
    }).join('');
    const ticks = [0, 6, 12, 18, 24].map(hour => {
        const at = x(dayStart + hour * DAY_MS / 24);
        return `<path class="light-chart-grid" d="M ${at} 24 V 132"/><text data-day-x="${at}" x="${at}" y="150" text-anchor="middle">${String(hour).padStart(2, '0')}</text>`;
    });
    const segments: { range: Range; phase: keyof typeof lightPhases; change: Body['lightSequence'][number]['change']['value'] }[] = [];
    for (const item of body.lightSequence) {
        if (item.phase === 'night' || item.phase === 'unknown') continue;
        const previous = segments.at(-1);
        const change = item.change.value;
        if (previous?.phase === item.phase && previous.change === change &&
            Date.parse(previous.range.end) === Date.parse(item.range.start)) previous.range.end = item.range.end;
        else segments.push({ phase: item.phase, range: { ...item.range }, change });
    }
    const span = (samples: LightSample[], start: number, end: number, unit: string) => {
        const values = samples.filter(sample => overlaps(sample, start, end)).map(sample => Math.round(sample.value));
        if (!values.length) return '—';
        const min = Math.min(...values), max = Math.max(...values);
        return `${min === max ? min : `${min}–${max}`}${unit}`;
    };
    const rows = segments.map(segment => {
        const start = Date.parse(segment.range.start), end = Date.parse(segment.range.end);
        const watts = span(radiation, start, end, ' W/m²'), clouds = span(cloud, start, end, '%');
        if (watts === '—' && clouds === '—' && segment.change !== 'changing') return '';
        return `<tr><th scope="row"><time>${e(range(segment.range))}</time><small>${lightPhases[segment.phase]}</small></th><td>${watts}</td><td>${clouds}</td><td>${segment.change === 'changing' ? '变化明显' : segment.change === 'steady' ? '变化较小' : '—'}</td></tr>`;
    }).join('');
    return `<figure class="light-chart">
<svg viewBox="0 0 680 158" role="img" aria-label="北京时间 00 至 24 时，${radiationLabel}与${cloudLabel}">
${ticks.join('')}<path class="light-chart-grid" d="M 72 76 H 652 M 72 132 H 652"/>
<text x="6" y="22">${radiationLabel}</text>${radiation.length ? `<text x="6" y="36">${radiationMax} W/m²</text>` : ''}
<text x="6" y="106">${cloudLabel}</text><text x="6" y="120">0–100%</text>
${radiationPanel}${cloudPanel}</svg>
<figcaption>金色 · ${radiation.length ? '短波辐射预报区间均值' : '日照时段（天文计算）'}　灰蓝 · ${cloudLabel}${cloud.length ? '预报' : '暂无预报'}　·　北京时间</figcaption></figure>
${rows ? detailTable('白昼与晨昏的辐射和云量', ['时段', '短波辐射', cloudLabel, '光线变化'], rows) : ''}`;
}
