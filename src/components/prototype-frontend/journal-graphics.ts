import { DAY_MS } from '../../domain/schemas/primitives';
import type { Briefing } from '../../domain/types';
import type { SharedJournalRead } from '../../shared/journal-read';
import { escapeHtml as e, genreNames, genres, range, time } from './adapter';
import { contrastLabel, lightCharacterLabel, qualificationBadge } from './journal-format';

type Body = NonNullable<SharedJournalRead['body']>;
type Window = Body['timeline']['windows'][number];
type Range = Window['range'];
type Solar = Briefing['solar'];

const dayPercent = (instant: string, dayStart: number) =>
    Math.min(100, Math.max(0, (Date.parse(instant) - dayStart) / DAY_MS * 100));
const percent = (value: number) => `${value.toFixed(4)}%`;
const solarRanges = [
    ['morningBlue', '清晨蓝调', 'blue', 'early'],
    ['morningGolden', '清晨黄金', 'golden', 'early'],
    ['eveningGolden', '傍晚黄金', 'golden', 'late'],
    ['eveningBlue', '傍晚蓝调', 'blue', 'late'],
] as const;
export const windowStatusNames = { future: '未开始', ongoing: '进行中', past: '已结束' } as const;

export function selectedHourMarker(hour: number) {
    return { left: `${((hour + 0.5) / 24 * 100).toFixed(2)}%`, label: `${String(hour).padStart(2, '0')}:00（表盘所选）` };
}

export function journalSkyTimelineHtml(briefing: Briefing, projectedAt: string, selectedHour: number) {
    const dayStart = Date.parse(briefing.hours[0].start);
    const now = dayPercent(projectedAt, dayStart);
    const { interpretation, solar } = briefing;
    const marker = selectedHourMarker(selectedHour);
    const solarLabels = solarRanges.flatMap(([key, label, color, side]) => {
        const segment = solar[key];
        if (!segment) return [];
        const start = dayPercent(segment.start, dayStart);
        const end = dayPercent(segment.end, dayStart);
        const caption = `${label} ${range(segment)}`;
        return [{ caption, html: `<span class="tl-solar-callout tl-solar-${side} lt-${color}" style="--sun-mark:${percent((start + end) / 2)}" title="${e(caption)}"><span>${e(label)} <time>${e(range(segment))}</time></span></span>` }];
    });
    const light = solarRanges.flatMap(([key, label, color]) =>
        (solar.occurrences?.[key] ?? (solar[key] ? [solar[key]] : [])).map(segment => {
            const start = dayPercent(segment.start, dayStart);
            const end = dayPercent(segment.end, dayStart);
            return `<i class="lt-${color}" style="left:${percent(start)};width:${percent(end - start)}" title="${e(`${label} ${range(segment)}`)}"></i>`;
        })).join('');
    const sky = interpretation.hours.map((reading, index) => {
        const risk = briefing.hours[index].risks.some(note => note.code !== 'air-quality');
        return `<i class="sky-${e(reading.sky.key)} rain-${e(reading.rain.key)}${risk ? ' risk' : ''}${index < Math.floor(now * 24 / 100) ? ' past' : ''}" data-h="${index}"></i>`;
    }).join('');
    const aria = [`今天的天色：${interpretation.weatherLine}`, ...solarLabels.map(item => item.caption), '打开 24 小时明细'].join('。');
    return `<button type="button" class="sky-timeline tl-grid-aligned" data-detail="hours" aria-label="${e(aria)}" aria-description="${marker.label}">
<span class="tl-solar-strip" aria-hidden="true">${solarLabels.map(item => item.html).join('')}</span>
<span class="tl-rail" aria-hidden="true">光线</span><span class="tl-light" aria-hidden="true">${light}</span>
<span class="tl-rail" aria-hidden="true">天色</span><span class="tl-sky" aria-hidden="true">${sky}<b class="tl-now" style="left:${percent(now)}" title="现在 ${e(time(projectedAt))}"></b><b class="tl-selected" data-timeline-selected data-selected-hour="${marker.label}" title="${marker.label}" style="left:${marker.left}"></b></span>
<span class="tl-ticks" aria-hidden="true">${[0, 6, 12, 18, 24].map(hour => `<span style="left:${hour / 24 * 100}%">${String(hour).padStart(2, '0')}</span>`).join('')}</span>
</button>`;
}

// Pack by the drawn width so even adjacent short windows have separate hit areas.
export function packOpportunityBars(windows: readonly Window[], dayStart: number) {
    const minWidth = 1.8;
    const bars = windows.map(window => {
        const start = dayPercent(window.range.start, dayStart);
        const width = Math.max(minWidth, dayPercent(window.range.end, dayStart) - start);
        return { window, left: Math.min(start, 100 - width), width };
    }).sort((a, b) => a.left - b.left || b.width - a.width);
    const rows: (typeof bars)[] = [];
    for (const bar of bars) {
        const row = rows.find(row => {
            const previous = row.at(-1)!;
            return previous.left + previous.width <= bar.left + 1e-9;
        });
        if (row) row.push(bar);
        else rows.push([bar]);
    }
    return rows;
}

export function opportunityTracksHtml(windows: readonly Window[], dayStart: number, name: (window: Window) => string) {
    const presentGenres = genres.filter(genre => windows.some(window => window.genre === genre));
    if (!presentGenres.length) {
        return '<div class="tl-opportunities tl-grid-aligned"><span class="tl-rail">机会</span><p class="tl-no-opportunities">今日全天暂无户外拍摄窗口</p></div>';
    }
    return `<div class="tl-opportunities tl-grid-aligned" role="group" aria-label="按题材划分的全天拍摄机会">${presentGenres.map(genre => {
        const rows = packOpportunityBars(windows.filter(window => window.genre === genre), dayStart);
        return `<span class="tl-rail">${genreNames[genre]}</span><div class="tl-opp-lane" role="group" aria-label="${genreNames[genre]}时段">${rows.map(row =>
            `<div class="tl-opp-row">${row.map(({ window, left, width }) => {
                const id = e(window.id);
                const badge = qualificationBadge(window.qualification);
                const label = e([genreNames[genre], name(window), range(window.range), windowStatusNames[window.status], badge].filter(Boolean).join(' · '));
                return `<button type="button" class="tl-opp-bar tl-opp-${genre} tl-opp-${window.qualification === 'blocked' ? 'blocked' : window.status}" id="timeline-window-${id}" data-detail="window-${id}" data-window-id="${id}" style="left:${percent(left)};width:${percent(width)}" title="${label}" aria-label="${label}"></button>`;
            }).join('')}</div>`).join('')}</div>`;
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

export function currentWeatherGridHtml(briefing: Briefing, projectedAt: string) {
    const clock = time(projectedAt);
    const current = briefing.interpretation.hours[Number(clock.slice(0, 2))];
    const air = current.air.key === 'sensitive' ? '敏感人群注意' : current.air.label.replace(/^空气/u, '');
    const metrics = [['风况', current.wind.label], ['远景', current.visibility.label], ['空气', air]];
    return `<section class="weather-box" aria-label="当前天气">
<div class="weather-box-heading"><strong>${e(current.temperature.label)}</strong><span>${e(current.sky.label)}</span><time datetime="${e(projectedAt)}">${e(clock)}</time></div>
<dl class="weather-box-metrics">${metrics.map(([label, value]) => `<div><dt>${label}</dt><dd>${e(value)}</dd></div>`).join('')}</dl>
</section>`;
}

const compassCenter = 74;
const compassPoint = (degrees: number, radius: number) => {
    const angle = degrees * Math.PI / 180;
    return [compassCenter + Math.sin(angle) * radius, compassCenter - Math.cos(angle) * radius].map(v => v.toFixed(2)).join(' ');
};

export function sunsetCompassSvg(sunset: Body['sunset'], solar: Solar, azimuth: number | null) {
    const peak = sunset.peak;
    const bearing = azimuth === null ? null : Math.round(azimuth) % 360;
    const description = [
        bearing === null ? '日落方位未知' : `日落 ${time(solar.sunset)}，方位 ${bearing}°`,
        peak ? `局部峰值方位 ${peak.azimuthRange.join('–')}°，仰角 ${peak.elevationRange.join('–')}°` : '局部峰值方向未知',
    ].join('。');
    let sector = '';
    if (peak) {
        const [start, end] = peak.azimuthRange;
        const sweep = end < start ? end - start + 360 : end - start;
        sector = sweep === 360 ? '<circle class="compass-sector" cx="74" cy="74" r="48"/>' :
            `<path class="compass-sector" d="M 74 74 L ${compassPoint(start, 48)} A 48 48 0 ${sweep > 180 ? 1 : 0} 1 ${compassPoint(end, 48)} Z"/>`;
    }
    return `<svg class="sunset-compass" viewBox="0 0 148 148" width="148" height="148" role="img" aria-label="${e(description)}">
<circle class="compass-ring" cx="74" cy="74" r="49"/><circle class="compass-inner" cx="74" cy="74" r="33"/>
<path class="compass-inner" d="M 25 74 H 123 M 74 25 V 123"/>
${sector}
<path class="compass-ticks" d="${Array.from({ length: 8 }, (_, i) => `M ${compassPoint(i * 45, 49)} L ${compassPoint(i * 45, i % 2 ? 45 : 42)}`).join(' ')}"/>
${azimuth === null ? '' : `<path class="compass-sunset" d="M 74 74 L ${compassPoint(azimuth, 53)}"><title>日落 ${bearing}°</title></path><path class="compass-marker" d="M 74 17 l 3 4 -3 4 -3 -4 Z" transform="rotate(${azimuth.toFixed(2)} 74 74)"/>`}
<circle class="compass-center" cx="74" cy="74" r="2"/>
<g class="compass-labels" text-anchor="middle"><text class="compass-north" x="74" y="13">北 N</text><text x="137" y="78">E</text><text x="74" y="142">南 S</text><text x="11" y="78">W</text><text x="137" y="92">东</text><text x="11" y="92">西</text></g>
</svg>`;
}

export function sunsetElevationHtml(peak: NonNullable<Body['sunset']['peak']>) {
    const [start, end] = peak.elevationRange;
    return `<div class="sunset-elevation" role="img" aria-label="局部峰值仰角 ${start}–${end}°，标尺从地平线到天顶">
<span class="sunset-elevation-rail"><i style="left:${percent(start / 90 * 100)};width:${percent((end - start) / 90 * 100)}"></i></span>
<span class="sunset-elevation-labels"><span>0° 地平线</span><span>90° 天顶</span></span>
</div>`;
}
