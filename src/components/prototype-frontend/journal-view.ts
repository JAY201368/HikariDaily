import { calculateSolarEvents, calculateSolarPosition } from '../../domain/solar';
import { shanghaiDate } from '../../domain/time';
import type { Briefing, Genre } from '../../domain/types';
import type { SharedJournalRead } from '../../shared/journal-read';
import { editionSlotLabel, editionSlotScheduleLabel, scheduledEditionSlot } from '../../shared/journal-schedule';
import {
    cleanReaderProse, diagnosticSentences, genreDisplayState, humanizeDiagnostics, isTechnicalDiagnostic, isTelemetryDiagnostic,
    mergeRanges, qualificationBadge, summarizeTelemetryNotes,
} from './journal-format';
import { diagramHtml, escapeHtml as e, genreNames, genres, notes, range, solarHtml, stamp, time } from './adapter';
import { filmIllustrationHtml, filmLabel } from './film-illustration';
import {
    currentWeatherGridHtml, detailTable, journalSkyTimelineHtml, lightMiniTableHtml, lightRadiationChartSvg, lightStageTableHtml, opportunityTracksHtml,
    sunsetCompassSvg, sunsetDirectionalScoresHtml, sunsetElevationHtml, sunsetHeatmapHtml, timelineLegendHtml, windowStatusNames,
} from './journal-graphics';
import { fieldKeys, fieldNames, hourMetric } from './sources-view';
type Body = NonNullable<SharedJournalRead['body']>;
type Copy = Body['headline'];
type Window = Body['timeline']['windows'][number];
type Observer = NonNullable<SharedJournalRead['observer']>;
const paragraph = (value: string, className = '') => `<p${className ? ` class="${className}"` : ''}>${e(value)}</p>`;
const heading = (value: string) => `<h3>${e(value)}</h3>`;
const manualNames = { timing: '时机', light: '用光', composition: '取景', operation: '操作', film: '胶片', alternative: '备选' };
export const journalManualParts = Object.keys(manualNames) as (keyof typeof manualNames)[];
// Shared issues carry film prose. The stock illustrations use labeled examples when the read has no structured stock.
const handbookFilmExamples = {
    landscape: { type: '彩色负片', sensitivity: '低感' },
    portrait: { type: '彩色负片', sensitivity: '较高感' },
    street: { type: '黑白负片', sensitivity: '中感' },
} as const;
const levels = ['很低', '偏低', '一般', '较高', '很高'];
const level = (value: number | null) => value === null ? '资料不足' : `${value} / 5 · ${levels[value - 1] ?? '模型判断'}`;
function safeLink(url: string, label: string) {
    return /^https?:\/\//i.test(url) ? `<a href="${e(url)}" target="_blank" rel="noreferrer">${e(label)}</a>` : e(label);
}
export function journalIdentity(journal: SharedJournalRead) {
    return `${journal.location.name} · ${journal.localDate} · ${journal.edition ? editionSlotLabel(journal.edition.slot) : '基础版'} · 北京时间`;
}
export function journalStatus(journal: SharedJournalRead) {
    const status = journal.status === 'preparing'
        ? (scheduledEditionSlot(journal.projectedAt) === null ? '正在准备当地天气与基础版。'
            : journal.latest ? '当地天气已就绪，首期日刊正在准备。' : '正在准备当地天气与首期日刊。')
        : journal.status === 'updating' ? '日刊正在更新，当前阅读天气与摄影基础版。'
            : journal.status === 'storage-unavailable' ? '共享日刊存储暂不可用。'
                : journal.edition ? editionSlotLabel(journal.edition.slot) : '天气与摄影基础版';
    return `${status}${journal.backgroundUpdating ? ' · 后台正在检查或更新' : ''}`;
}
const prose = (text: string) => paragraph(cleanReaderProse(text));
const disclosure = (className: string, label: string, content: string) =>
    content ? `<details class="${className}"><summary>${label}</summary>${content}</details>` : '';
const technicalHtml = (label: string, content: string) => disclosure('detail-tech', label, content);
const definitionRows = (rows: readonly (readonly [string, string])[]) =>
    rows.map(([label, value]) => `<div><dt>${e(label)}</dt><dd>${e(value)}</dd></div>`).join('');

function evidenceHtml(items: Parameters<typeof summarizeTelemetryNotes>[0], untimed: readonly string[] = []) {
    const { qualitative, telemetry, technical } = summarizeTelemetryNotes(items, untimed);
    const times = (ranges: string[]) => ranges.length ? `<small class="detail-evidence-range">适用时段：${e(ranges.join('、'))}</small>` : '';
    const list = (items: typeof qualitative) => items.length ?
        `<ul>${items.map(({ text, ranges }) => `<li>${e(text)}${times(ranges)}</li>`).join('')}</ul>` : '';
    const measurements = telemetry.length ? `<dl class="detail-telemetry-summary">${telemetry.map(({ label, value, ranges }) =>
        `<div><dt>${e(label)}</dt><dd><strong>${e(value)}</strong>${times(ranges)}</dd></div>`).join('')}</dl>` : '';
    return disclosure('detail-evidence', '判断依据与气象说明',
        list(qualitative) + measurements + technicalHtml('诊断记录', list(technical)));
}

type TocItem = { id: string; label: string };
type DetailSection = TocItem & { content: string; subItems?: TocItem[] };

function detailShellHtml(title: string, identity: string, sections: DetailSection[]) {
    const tocLink = ({ id, label }: TocItem, current = false) =>
        `<button type="button" class="detail-toc-link" data-toc-target="${e(id)}"${current ? ' aria-current="location"' : ''}>${e(label)}</button>`;
    const visible = sections.filter(section => section.content);
    return `<header class="detail-header"><h2>${e(title)}</h2>${paragraph(identity, 'note')}</header>
<div class="detail-shell"><nav class="detail-toc" aria-label="详情目录">
${visible.map((section, i) => tocLink(section, i === 0) + (section.subItems ?
        `<div class="detail-toc-sub">${section.subItems.map(item => tocLink(item)).join('')}</div>` : '')).join('')}
</nav><div class="detail-main">${visible.map(({ id, label, content }) => `<section id="detail-sec-${e(id)}" data-detail-section="${e(id)}">
<h3 tabindex="-1">${e(label)}</h3>${content}</section>`).join('')}</div></div>`;
}

function knowledgeHtml(body: Body, copies?: Copy[]) {
    const keys = copies ? new Set(copies.flatMap(copy => copy.knowledgeKeys)) : null;
    const entries = new Map(body.knowledge.filter(item => !keys || keys.has(item.key)).map(({ key, entry }) => [key, entry]));
    if (!entries.size) return '';
    const sources = new Map([...entries.values()].map(({ source }) =>
        [JSON.stringify([source.title, source.author, source.permission, source.permissionUrl]), source]));
    return `<ol class="knowledge-list">${[...entries.values()].map((entry, i) =>
        `<li><span class="knowledge-number" aria-hidden="true">[${i + 1}]</span><div><h4>${e(entry.title)}</h4>${paragraph(entry.text)}</div></li>`).join('')}
</ol><footer class="knowledge-attribution">参考来源：${[...sources.values()].map(source =>
        `${e(source.title)}${source.author === source.title ? '' : ` · ${e(source.author)}`}（${safeLink(source.permissionUrl, source.permission)}）`).join('；')}</footer>`;
}

const opportunities = (body: Body) => body.genres.flatMap(g => g.goals.flatMap(goal => goal.opportunities));
function windowName(body: Body, window: Window) {
    return opportunities(body).find(item => item.id === window.opportunityId)?.title ?? genreNames[window.genre];
}

function windowEvidence(body: Body, windows: Window[]) {
    const byId = new Map(opportunities(body).map(item => [item.id, item]));
    const decisions = new Map(body.fusion.windowDecisions?.map(d => [d.windowId, d.reason]));
    const judgments = new Map(body.fusion.opportunities.map(item => [item.id, item.reason]));
    return windows.map(window => {
        const opportunity = byId.get(window.opportunityId);
        const decision = decisions.get(window.id);
        const judgment = judgments.get(window.opportunityId);
        return { range: window.range, notes: [
            ...window.reasons, ...window.blockers, ...(opportunity?.reasons ?? []), ...(opportunity?.unknowns ?? []),
            ...(judgment ? [judgment] : []), ...(decision ? [decision] : []),
        ] };
    });
}

function genreStateHtml(genre: Body['genres'][number], body: Body) {
    const { label, tone } = genreDisplayState(genre, body.timeline.windows);
    return `<span data-state-tone="${tone}">${label}</span>`;
}

const timelineAction = '<button type="button" class="paper-action" data-detail="timeline">全部时段与当天记录</button>';

function windowLink(body: Body, window: Window) {
    const badge = qualificationBadge(window.qualification);
    const tone = window.qualification === 'blocked' ? 'risk'
        : window.qualification === 'unknown' || window.status === 'past' ? 'muted'
            : window.short ? 'warn' : 'good';
    const id = e(window.id);
    return `<button type="button" class="journal-window" id="paper-window-${id}" data-detail="window-${id}" data-window-id="${id}">
<span class="journal-window-time">${e(range(window.range))}</span><strong>${e(genreNames[window.genre])} · ${e(windowName(body, window))}</strong>
<span class="state-pill" data-state-tone="${tone}">${e(windowStatusNames[window.status])}</span>${badge ? `<span class="window-qualification">${e(badge)}</span>` : ''}</button>`;
}

function windowGroup(body: Body, label: string, ids: string[], empty: string) {
    const rows = ids.flatMap(id => body.timeline.windows.find(w => w.id === id) ?? []);
    return `<section><h4>${label}${rows.length > 3 ? ` <small>共 ${rows.length} 段</small>` : ''}</h4>
${rows.length ? `<div class="journal-window-cards">${rows.slice(0, 3).map(window => windowLink(body, window)).join('')}</div>` : paragraph(empty)}</section>`;
}

function emptyWindowStatus(body: Body, briefing: Briefing) {
    const windows = body.timeline.windows;
    if (body.risks.some(risk => risk.code !== 'air-quality') && !windows.some(window => window.qualification === 'eligible' && window.status !== 'past'))
        return '今日户外受天气风险限制，转室内或窗边取景。';
    if (windows.length && windows.every(window => window.status === 'past')) {
        const tomorrow = calculateSolarEvents(shanghaiDate(briefing.hours[23].end), briefing.location);
        if (tomorrow.morningBlue) return `今日自然光时段已结束。明早清晨蓝调 ${range(tomorrow.morningBlue)}。`;
        if (tomorrow.sunrise) return `今日自然光时段已结束。明早日出 ${time(tomorrow.sunrise)}。`;
        return '今日自然光时段已结束。';
    }
    return '今日暂无符合条件的主推或等待时段。';
}

export function journalTimelineHtml(briefing: Briefing, journal: SharedJournalRead, selectedHour: number) {
    const body = journal.body!;
    const { windows, mainWindowIds, waitingWindowIds } = body.timeline;
    const empty = !mainWindowIds.length && !waitingWindowIds.length;
    return `<section class="journal-timeline" data-reading-anchor="timeline" aria-label="全天拍摄时间轴">
<div class="journal-timeline-heading">
<h3>一天的天气与拍摄时段</h3>
<span>现在 ${e(time(journal.projectedAt))} · 北京时间</span>
${empty ? '' : timelineAction}
</div>
${journalSkyTimelineHtml(briefing, journal.projectedAt, selectedHour)}
${opportunityTracksHtml(windows, Date.parse(briefing.hours[0].start), window => windowName(body, window))}
${timelineLegendHtml(windows)}
${empty ? `<div class="journal-window-empty">${paragraph(emptyWindowStatus(body, briefing))}${timelineAction}</div>` :
        `<div class="journal-window-groups">${windowGroup(body, '接下来可拍', mainWindowIds, '暂无主推拍摄时段。')}${windowGroup(body, '值得等待', waitingWindowIds, '暂无推荐等待时段。')}</div>`}
</section>`;
}

const shortDiagnostics = new Map([
    ['缺少同来源的直射与散射辐射配对数据', '直射与散射辐射未配对'],
    ['缺少相邻时段同源预报，该段光线变化未知', '相邻时段缺少同源预报'],
    ['远方受光云层位置超出高空预报覆盖范围', '高空预报未覆盖远方受光云层'],
    ['多家天气预报在该时段结论分歧较大', '部分时段多源预报分歧'],
]);

function footerUnknownSummary(body: Body, briefing: Briefing) {
    const conflicts = fieldKeys.filter(key => briefing.hours.some(hour => hourMetric(hour, key).state === 'conflict'))
        .map(key => `${fieldNames[key]}多源分歧`);
    const unknowns = humanizeDiagnostics(body.unknowns)
        .filter(item => !isTechnicalDiagnostic(item))
        .map(item => item.replace(/[。.]$/u, ''))
        .map(item => shortDiagnostics.get(item) ?? item)
        .filter(item => item && !(conflicts.length && item === '部分时段多源预报分歧'));
    const items = [...new Set([...conflicts, ...unknowns])];
    return items.slice(0, 2).join('；') + (items.length > 2 ? `等 ${items.length} 项` : '');
}

export function journalNewspaperHtml(b: Briefing, journal: SharedJournalRead, selectedHour: number) {
    const body = journal.body!;
    const risks = b.interpretation.risks;
    const sunset = body.sunset;
    const azimuth = b.solar.sunset ? calculateSolarPosition(b.solar.sunset, b.location).azimuth : null;
    const footerSummary = footerUnknownSummary(body, b);
    return `<article class="newspaper plain journal-paper" id="newspaper" tabindex="-1" aria-label="逐光日刊，今天的拍摄天气" data-edition="${e(journal.edition?.id ?? 'foundation')}">
<div class="masthead">
<div class="ear">拍摄地点<strong>${e(b.location.name)}</strong>
<span>${e(b.location.administrativePath.join(' · '))}</span>
</div>
<div class="mast-title">
<h1>逐光日刊</h1>
<p>THE HIKARI DAILY</p>
</div>
<div class="ear right">今日日落<strong>${e(time(b.solar.sunset))}</strong>
<span>日出 ${e(time(b.solar.sunrise))}</span>
</div>
</div>
<div class="dateline">
<span>${e(b.localDate)} · ${e(journalStatus(journal))}</span>
<span>${journal.contentGeneratedAt ? `内容生成 ${e(time(journal.contentGeneratedAt))} · ` : ''}天气检查 ${e(time(journal.weatherCheckedAt))}</span>
</div>
<header class="headline" data-reading-anchor="headline">
<h2>${e(body.headline.short)}</h2>${paragraph(body.lead.short, 'lead')}${risks.length ? `<div class="briefing-risk" role="note">${notes(risks.map(r => r.text))}</div>` : ''}</header>${journalTimelineHtml(b, journal, selectedHour)}<div class="news-grid journal-columns">
<section data-reading-anchor="light">
<h3 class="column-title">今日光线</h3>${prose(body.light.short)}
${lightMiniTableHtml(body, journal.projectedAt)}
${currentWeatherGridHtml(b, journal.projectedAt)}
<button type="button" class="paper-action" data-detail="overview">光线变化与完整依据</button>
</section>
<section class="genre-column" data-reading-anchor="genres">
<h3 class="column-title">拍摄提案</h3>
<dl class="genre-summary">${body.genres.map(genre => {
        const { label, tone } = genreDisplayState(genre, body.timeline.windows);
        return `<div>
<dt><button type="button" class="genre-trigger" data-detail="advice-${genre.genre}">${genreNames[genre.genre]}</button>
<span class="state-pill" data-state-tone="${tone}">${label}</span></dt>
<dd>${prose(genre.advice.short)}</dd>
</div>`;
    }).join('')}</dl>
<button type="button" class="paper-action paper-action-primary" data-nav="book">翻开外拍手册 →</button>
</section>
<section class="sun-column" data-reading-anchor="sunset">
<h3 class="column-title">晚霞观察</h3>
${sunset.overall.level === null ? '<strong class="opportunity opportunity-muted state-pill" data-state-tone="muted">资料不足</strong>' :
        `<strong class="opportunity opportunity-assessed state-pill">${e(level(sunset.overall.level))}</strong>`}
${prose(sunset.copy.short)}
<div class="sunset-diagram">${sunsetCompassSvg(sunset, b.solar, azimuth)}
<dl class="sunset-facts">
<div><dt class="sunset-ray-key">日落方位</dt><dd>${azimuth === null ? '未知' : `${Math.round(azimuth) % 360}°`}</dd></div>
${sunset.peak ? `<div><dt class="sunset-sector-key">局部峰值</dt><dd>${e(time(sunset.peak.at))} · ${e(sunset.peak.azimuthRange.join('–'))}°<br>仰角 ${e(sunset.peak.elevationRange.join('–'))}°</dd></div>` :
        '<div><dt>局部峰值方向</dt><dd>未知</dd></div>'}
</dl></div>
${sunset.peak ? sunsetElevationHtml(sunset.peak) : ''}
<p class="sunset-evaluation">评价时段 <span>${e(sunset.evaluationRanges.map(range).join('、') || '未知')}</span></p>
<button type="button" class="paper-action" data-detail="sunset">方向、变化与模型依据</button>
</section>
</div>
<footer class="paper-footer">
<button type="button" class="paper-action" data-detail="sources">数据与出处</button>${footerSummary ? `<span>${e(footerSummary)}</span>` : ''}</footer>
</article>`;
}
function statePill(label: string, tone = 'muted') {
    return `<span class="state-pill" data-state-tone="${tone}">${e(label)}</span>`;
}

function windowStatusPill(window: Window, remainingMinutes = window.remainingMinutes) {
    return statePill(window.status === 'ongoing' ? `进行中 · 剩 ${Math.round(remainingMinutes)} 分` : windowStatusNames[window.status],
        window.status === 'ongoing' ? 'good' : window.status === 'future' ? 'future' : 'muted');
}

function windowOpen(window: Window, label: string, className: string) {
    const id = e(window.id);
    return `<button type="button" class="${className}" data-detail="window-${id}" data-window-id="${id}" aria-label="${e(`${label}，${genreNames[window.genre]} ${range(window.range)}`)}">${e(label)}</button>`;
}

const chronological = (a: Window, b: Window) => Date.parse(a.range.start) - Date.parse(b.range.start);
const reasonNumber = /[+-]?\d+(?:\.\d+)?/gu;
const reasonTemplate = (reason: string) => JSON.stringify(reason.split(reasonNumber));

function scheduleReasonReader(body: Body) {
    const decisions = new Map(body.fusion.windowDecisions?.map(decision => [decision.windowId, decision.reason]));
    const byId = new Map(opportunities(body).map(opportunity => [opportunity.id, opportunity]));
    return (window: Window) => {
        const opportunity = byId.get(window.opportunityId);
        const candidates = humanizeDiagnostics([
            ...window.blockers, decisions.get(window.id) ?? '', ...window.reasons, ...(opportunity?.reasons ?? []),
        ].flatMap(diagnosticSentences)).filter(reason => !isTechnicalDiagnostic(reason));
        const action = window.qualification === 'eligible' ? opportunity?.action.trim().match(/^[^。！？]+[。！？]?/u)?.[0] : undefined;
        return candidates.find(text => !isTelemetryDiagnostic(text)) ?? action ?? candidates[0] ?? '—';
    };
}

type ScheduleGroup = {
    title: string;
    badge: string | null;
    reasons: string[];
    range: Window['range'];
    windows: Window[];
};

const windowGroupId = (windows: Window[]) => windows.map(window => window.id).join(',');

function groupScheduleWindows(body: Body, windows: Window[]): ScheduleGroup[] {
    const reasonFor = scheduleReasonReader(body);
    const ordered = [...windows].sort((a, b) => Number(b.status === 'ongoing') - Number(a.status === 'ongoing') || chronological(a, b));
    const groups: ScheduleGroup[] = [];
    const open = new Map<string, ScheduleGroup>();
    for (const window of ordered) {
        const title = windowName(body, window);
        const badge = qualificationBadge(window.qualification) ?? (window.short ? '短时机会' : null);
        const reason = reasonFor(window);
        const key = JSON.stringify([window.genre, title, window.status, window.qualification, badge ?? '', reasonTemplate(reason)]);
        const previous = open.get(key);
        if (previous && Date.parse(window.range.start) === Date.parse(previous.range.end)) {
            previous.range.end = window.range.end;
            previous.windows.push(window);
            previous.reasons.push(reason);
        } else {
            const group = { title, badge, reasons: [reason], range: { ...window.range }, windows: [window] };
            groups.push(group);
            open.set(key, group);
        }
    }
    return groups;
}

function mergedReason(reasons: string[]) {
    const [first, ...rest] = reasons;
    if (!rest.length) return first;
    const template = reasonTemplate(first);
    if (rest.some(reason => reasonTemplate(reason) !== template)) return '';
    const values = reasons.map(reason => (reason.match(reasonNumber) ?? []).map(Number));
    let index = 0;
    return first.replace(reasonNumber, original => {
        const slot = values.map(numbers => numbers[index]);
        index++;
        const min = Math.min(...slot), max = Math.max(...slot);
        return min === max ? original : `${min}–${max}`;
    });
}

function mergedRemainingRange(first: Window, full: Window['range']) {
    return first.status === 'ongoing' && first.remainingRange ? { start: first.remainingRange.start, end: full.end } : null;
}

function mergedStatusPill(first: Window, full: Window['range']) {
    const remaining = mergedRemainingRange(first, full);
    return remaining ? windowStatusPill(first, (Date.parse(remaining.end) - Date.parse(remaining.start)) / 60_000) : windowStatusPill(first);
}

function scheduleTable(groups: ScheduleGroup[], label: string) {
    const rows = groups.map(group => {
        const { title, badge, windows } = group;
        const window = windows[0];
        const merged = windows.length > 1;
        const timeLabel = range(group.range);
        const action = merged ?
            `<button type="button" class="table-open-btn" data-detail="windows-${e(windowGroupId(windows))}" aria-label="${e(`详情，${genreNames[window.genre]} ${title} ${timeLabel}`)}">详情</button>` :
            windowOpen(window, '详情', 'table-open-btn');
        return `<tr data-window-genre="${window.genre}">
<th scope="row"><time>${e(timeLabel)}</time>${merged ? `<small class="schedule-merge-note">含 ${windows.length} 个连续子段</small>` : ''}</th>
<td><span class="schedule-genre" data-genre="${window.genre}">${genreNames[window.genre]}</span><strong>${e(title)}</strong>
${badge ? statePill(badge, window.qualification === 'blocked' ? 'risk' : window.qualification === 'unknown' ? 'muted' : 'warn') : ''}</td>
<td>${merged ? mergedStatusPill(window, group.range) : windowStatusPill(window)}</td><td class="schedule-reason">${e(mergedReason(group.reasons))}</td><td>${action}</td>
</tr>`;
    }).join('');
    return `<div class="window-schedule"><table class="window-schedule-table" aria-label="${e(label)}">
<thead><tr>${['时段', '题材 · 机会', '状态', '取舍说明', '操作'].map(name => `<th scope="col">${name}</th>`).join('')}</tr></thead>
<tbody>${rows}</tbody></table><p class="note" data-timeline-filter-empty role="status" hidden>本组暂无所选题材的时段。</p></div>`;
}

function scheduleGroups(body: Body, windows: Window[]) {
    const grouped = groupScheduleWindows(body, windows);
    const active = grouped.filter(group => group.windows[0].status !== 'past');
    const past = grouped.filter(group => group.windows[0].status === 'past');
    const pastCount = past.reduce((count, group) => count + group.windows.length, 0);
    const summary = `今日已结束 · 共 ${past.length} 段${past.length < pastCount ? `（合并自 ${pastCount} 个子段）` : ''}`;
    return {
        grouped,
        active: active.length ? scheduleTable(active, '进行中与未开始') :
            paragraph(past.length ? '今日可拍时段均已结束。' : '当天缺少可评价的拍摄时段。', 'note'),
        past: past.length ? `<details class="timeline-past-group"${active.length ? '' : ' open'}><summary>${summary}</summary>${scheduleTable(past, '今日已结束')}</details>` : '',
    };
}

function windowPills(window: Window, status = windowStatusPill(window)) {
    const badge = qualificationBadge(window.qualification);
    return status + (badge ? statePill(badge, window.qualification === 'blocked' ? 'risk' : 'muted') : '') +
        (window.short ? statePill('短时机会', 'warn') : '');
}

type EvidenceMetric = { field: string; source: string; levels: Set<number> };
type ForecastCoverage = EvidenceMetric & {
    intervals: Window['range'][];
    points: Set<number>;
    nativeStepSeconds: number | null;
    outputStepSeconds: number | null;
};

function forecastMetricLabel({ field, levels }: EvidenceMetric) {
    if (!levels.size) return field;
    const sorted = [...levels].sort((a, b) => b - a);
    const layers = sorted.length <= 2 ? `${sorted.join('、')} hPa` : `${sorted[0]}–${sorted.at(-1)} hPa · ${sorted.length} 层`;
    return `${field}（${layers}）`;
}

function forecastCoverageTime({ intervals, points }: ForecastCoverage) {
    const periods = mergeRanges(intervals).map(range);
    const instants = [...points].sort((a, b) => a - b);
    if (instants.length) {
        const first = time(new Date(instants[0]).toISOString());
        periods.push(instants.length === 1 ? first :
            `${first}–${time(new Date(instants.at(-1)!).toISOString())}（${instants.length} 个时点）`);
    }
    return periods.join('、');
}

function windowTechnicalHtml(journal: SharedJournalRead, windows: Window[], approximations: string[]) {
    const seriesById = new Map(journal.observer?.series.map(series => [series.id, series]));
    const metricFor = (id: string) => {
        const series = seriesById.get(id);
        return {
            key: JSON.stringify([series?.sourceId ?? null, series?.field ?? id]),
            field: series ? evidenceFieldName(series.field) : id,
            source: series?.sourceId ?? '未提供',
            pressure: series?.pressureHpa ?? null,
        };
    };
    const coverage = new Map<string, ForecastCoverage>();
    const coveredFields = new Set<string>();
    for (const { evidenceId, validRange, validTime, nativeStepSeconds, outputStepSeconds } of windows.flatMap(w => w.weatherCoverage)) {
        const metric = metricFor(evidenceId);
        const key = JSON.stringify([metric.key, nativeStepSeconds, outputStepSeconds]);
        const group = coverage.get(key) ?? {
            field: metric.field, source: metric.source, levels: new Set<number>(),
            intervals: [], points: new Set<number>(), nativeStepSeconds, outputStepSeconds,
        };
        if (metric.pressure !== null) group.levels.add(metric.pressure);
        if (validRange) group.intervals.push(validRange);
        else group.points.add(Date.parse(validTime));
        coverage.set(key, group);
        coveredFields.add(metric.key);
    }
    const other = new Map<string, EvidenceMetric>();
    for (const id of new Set(windows.flatMap(w => w.evidenceIds))) {
        const { key, field, source, pressure } = metricFor(id);
        if (coveredFields.has(key)) continue;
        const group = other.get(key) ?? { field, source, levels: new Set<number>() };
        if (pressure !== null) group.levels.add(pressure);
        other.set(key, group);
    }
    const rows = [...coverage.values()].map(group => `
<tr><th scope="row">${e(forecastMetricLabel(group))}</th><td>${e(group.source)}</td><td>${e(forecastCoverageTime(group))}</td>
<td>${e(cadence(group.nativeStepSeconds))} / ${e(cadence(group.outputStepSeconds))}</td></tr>`).join('');
    const table = rows ? detailTable('预报时段与粒度', ['指标', '来源', '覆盖时段', '步长（原生 / 输出）'], rows) :
        paragraph('暂无预报粒度记录。');
    const otherSeries = other.size ? '<h4>其他涉及序列</h4>' + notes([...other.values()].map(group =>
        `${group.source} · ${forecastMetricLabel(group)}`)) : '';
    return technicalHtml('预报时段与粒度', table + otherSeries + notes(humanizeDiagnostics(approximations)));
}

function changedSegmentsHtml(windows: Window[], reasons: string[]) {
    const segments: { window: Window; range: Window['range']; reason: string }[] = [];
    for (const [index, window] of windows.entries()) {
        const reason = reasons[index];
        const previous = segments.at(-1);
        if (previous && Date.parse(window.range.start) === Date.parse(previous.range.end) &&
            window.status === previous.window.status && window.qualification === previous.window.qualification &&
            window.short === previous.window.short && reason === previous.reason) {
            previous.range.end = window.range.end;
        } else {
            segments.push({ window, range: { ...window.range }, reason });
        }
    }
    if (segments.length <= 1) return '';
    const summary = segments.length < windows.length ?
        `分段变化明细 · 共 ${segments.length} 段（归并自 ${windows.length} 个子时段）` : `分段明细 · 共 ${segments.length} 段`;
    const rows = segments.map(({ window, range: segment, reason }) => {
        const status = segment.end === window.range.end ? undefined : mergedStatusPill(window, segment);
        return `<tr><th scope="row"><time>${e(range(segment))}</time></th><td><div class="detail-status">${windowPills(window, status)}</div></td><td>${e(reason)}</td></tr>`;
    }).join('');
    return disclosure('timeline-past-group', summary, detailTable('包含子时段', ['时段', '状态', '取舍说明'], rows));
}

function windowDetailHtml(journal: SharedJournalRead, windows: Window[], full: Window['range']) {
    const body = journal.body!, first = windows[0], merged = windows.length > 1;
    const opportunitiesInWindow = opportunities(body).filter(o => windows.some(w => w.opportunityId === o.id));
    const remaining = merged ? mergedRemainingRange(first, full) : first.status === 'ongoing' ? first.remainingRange : null;
    const actions = first.qualification === 'blocked' ? ['改从室内取景，用窗框收拢主体和背景。'] :
        [...new Set(opportunitiesInWindow.map(o => o.action))];
    const reasons = merged ? windows.map(scheduleReasonReader(body)) : [];
    const reason = merged ? mergedReason(reasons) : '';
    const takeaway = reason && reason !== '—' && !actions.includes(reason) ? paragraph(reason) : '';
    const solar = new Set(windows.flatMap(w => w.astronomicalRanges.map(r => `${r.phase === 'golden' ? '黄金' : '蓝调'} ${range(r.range)}`)));
    return detailShellHtml(`${windowName(body, first)} · ${range(full)}`, journalIdentity(journal), [
        { id: 'overview', label: '拍摄安排', content: `<div class="detail-status">${windowPills(first, merged ? mergedStatusPill(first, full) : undefined)}</div>` +
            (merged ? paragraph(`共合并 ${windows.length} 个连续子时段`) : '') +
            (remaining ? paragraph(`余下时段 ${range(remaining)}`) : '') + takeaway + actions.map(action => paragraph(action)).join('') },
        { id: 'segments', label: '包含子时段', content: merged ? changedSegmentsHtml(windows, reasons) : '' },
        { id: 'solar', label: '天文时段', content: notes([...solar]) },
        { id: 'evidence', label: '判断依据', content: evidenceHtml(windowEvidence(body, windows)) },
        { id: 'technical', label: '技术记录', content: windowTechnicalHtml(journal, windows, opportunitiesInWindow.flatMap(o => o.approximations)) },
    ]);
}

function updatedWindowHtml(journal: SharedJournalRead) {
    return journalTimelineDetailHtml(journal, '该时段已更新', paragraph('新一期已重新安排拍摄时段。'));
}

export function journalWindowHtml(journal: SharedJournalRead, id: string) {
    const window = journal.body!.timeline.windows.find(w => w.id === id);
    return window ? windowDetailHtml(journal, [window], window.range) : updatedWindowHtml(journal);
}

export function journalWindowGroupHtml(journal: SharedJournalRead, ids: string[]) {
    const wanted = new Set(ids);
    const windows = journal.body!.timeline.windows.filter(w => wanted.has(w.id)).sort(chronological);
    if (!windows.length) return updatedWindowHtml(journal);
    if (windows.length === 1) return journalWindowHtml(journal, windows[0].id);
    return windowDetailHtml(journal, windows, { start: windows[0].range.start, end: windows.at(-1)!.range.end });
}

export function journalStaticWindowsHtml(journal: SharedJournalRead) {
    const body = journal.body!;
    const singles = body.timeline.windows.map(window =>
        `<section id="static-window-${e(window.id)}">${windowDetailHtml(journal, [window], window.range)}</section>`);
    const groups = groupScheduleWindows(body, body.timeline.windows).filter(group => group.windows.length > 1).map(group =>
        `<section id="static-windows-${e(windowGroupId(group.windows))}">${windowDetailHtml(journal, group.windows, group.range)}</section>`);
    return [...singles, ...groups].join('');
}

export function journalTimelineDetailHtml(journal: SharedJournalRead, title = '全天拍摄时段', notice = '') {
    const body = journal.body!, windows = body.timeline.windows;
    const groups = scheduleGroups(body, windows);
    const filters = `<div class="timeline-filters" role="group" aria-label="按题材筛选时段">
${(['all', ...genres] as const).map(genre => {
        const count = genre === 'all' ? groups.grouped.length : groups.grouped.filter(group => group.windows[0].genre === genre).length;
        return `<button type="button" data-timeline-genre="${genre}" aria-pressed="${genre === 'all'}">${genre === 'all' ? '全部' : genreNames[genre]} <small>(${count})</small></button>`;
    }).join('')}</div>`;
    return detailShellHtml(title, journalIdentity(journal), [
        { id: 'overview', label: '时段概览', content: notice + prose(body.timeline.introduction.full) + filters },
        { id: 'active', label: '进行中与未开始', content: groups.active },
        { id: 'past', label: '今日已结束', content: groups.past },
        { id: 'evidence', label: '判断依据', content: evidenceHtml(windowEvidence(body, windows)) },
    ]);
}

export function journalAdviceHtml(journal: SharedJournalRead, genre: Genre) {
    const body = journal.body!, item = body.genres.find(g => g.genre === genre)!;
    const windows = body.timeline.windows.filter(w => w.genre === genre);
    const groups = scheduleGroups(body, windows);
    const byId = new Map(windows.map(w => [w.id, w]));
    const goals = item.goals.map(goal => {
        const goalWindows = goal.windowIds.flatMap(id => byId.get(id) ?? []);
        const active = goalWindows.filter(w => w.status !== 'past');
        const pastCount = active.length ? 0 : groupScheduleWindows(body, goalWindows).length;
        const times = active.length ? `<div class="detail-goal-times">${active.map(w => windowOpen(w, range(w.range), 'window-time-chip')).join('')}</div>`
            : pastCount ? paragraph(`今日 ${pastCount} 段相关时段均已结束，可在上方「相关时段」展开查看。`, 'note') : '';
        return `<section class="detail-goal"><h4>${e(goal.opportunities[0]?.title ?? '拍摄目标')}</h4>${prose(goal.copy.full)}${times}</section>`;
    }).join('');
    const manualItems = journalManualParts.map(part => ({ id: `manual-${part}`, label: manualNames[part] }));
    const manual = journalManualParts.map((part, index) => `<section class="detail-manual-part" id="detail-sec-${manualItems[index].id}" data-detail-section="${manualItems[index].id}" data-copy-id="${e(item.manual[part].id)}"><h4 tabindex="-1">${manualNames[part]}</h4>${prose(item.manual[part].full)}</section>`).join('');
    const methods = humanizeDiagnostics(item.goals.flatMap(goal => goal.opportunities.flatMap(o => o.approximations)));
    const state = genreDisplayState(item, body.timeline.windows);
    return `<section class="advice-detail" data-advice-genre="${genre}" data-advice-origin="${e(body.mode)}">${detailShellHtml(`${genreNames[genre]} · 今天怎么拍`, journalIdentity(journal), [
        { id: 'overview', label: '今日建议', content: statePill(state.label, state.tone) + prose(item.advice.full) },
        { id: 'windows', label: '相关时段', content: groups.active + groups.past },
        { id: 'goals', label: '拍摄目标', content: goals },
        { id: 'manual', label: '外拍方法', content: manual, subItems: manualItems },
        { id: 'evidence', label: '判断依据', content: evidenceHtml(windowEvidence(body, windows)) + technicalHtml('推断方法', notes(methods)) },
        { id: 'knowledge', label: '参考知识', content: knowledgeHtml(body, [item.advice, ...item.goals.map(g => g.copy), ...Object.values(item.manual)]) },
    ])}</section>`;
}

export function journalLightHtml(journal: SharedJournalRead, briefing?: Briefing) {
    const body = journal.body!;
    const judgments = body.lightSequence.map(c => ({ range: c.range, notes: [
        ...c.reasons, ...c.contrast.reasons, ...c.transparency.reasons, ...c.change.reasons, ...c.unknowns, ...(c.notes ?? []),
    ] }));
    const methods = humanizeDiagnostics([...body.lightSequence.flatMap(c => c.approximations), ...(journal.modelDetails?.photography.approximations ?? [])]);
    return detailShellHtml('今天的光线与拍摄要点', journalIdentity(journal), [
        { id: 'summary', label: '今日要点', content: `<p class="detail-lead">${e(body.headline.full)}</p>` + prose(body.lead.full) + prose(body.light.full) },
        { id: 'stages', label: '全天光线变化', content: lightStageTableHtml(body, journal.projectedAt) },
        { id: 'radiation', label: '辐射与云层走势', content: briefing ? lightRadiationChartSvg(body, journal, briefing) : '' },
        { id: 'solar', label: '天文时刻', content: briefing ? solarHtml(briefing) : '' },
        { id: 'methods', label: '方法与数据说明', content: evidenceHtml(judgments, journal.modelDetails?.photography.unknowns ?? body.unknowns) +
            technicalHtml('光线推断方法与数据说明', notes(methods)) },
        { id: 'knowledge', label: '参考知识', content: knowledgeHtml(body, [body.headline, body.lead, body.light]) },
    ]);
}

function sunsetTechnicalHtml(model: NonNullable<SharedJournalRead['modelDetails']>['sunset'], observer: SharedJournalRead['observer']) {
    const parameters = model.parameters;
    const point = observer?.series.find(series => series.pointId === model.input.pointId)?.grid.requested;
    const rows: [string, string][] = [
        ['天气证据记录', model.input.evidenceId],
        ['时间采样', `${model.sequence.length} 帧 · 每 ${parameters.geometryStepMinutes} 分钟`],
        ['空间采样', `半径 ${parameters.samplingRadiiKm.join('、')} 公里 · 方位间隔 ${parameters.azimuthStepDegrees}°`],
        ['等压面', `${parameters.pressureLevelsHpa.join('、')} hPa`],
        ['着色强度分级阈值', parameters.levelThresholds.map((threshold, i) => `${i + 2} 级 ≥ ${threshold}`).join(' · ')],
    ];
    if (point) rows.unshift(['观测点坐标', `${point.latitude < 0 ? '南纬' : '北纬'} ${Math.abs(point.latitude)}° · ${point.longitude < 0 ? '西经' : '东经'} ${Math.abs(point.longitude)}°`]);
    return technicalHtml('模型方法与技术记录', `
${paragraph(`${model.modelVersion} · ${model.methodVersion} · ${model.parameterVersion}`)}
${paragraph(`计算时间 ${stamp(model.assessedAt)}`)}
<dl class="detail-tech-facts">${definitionRows(rows)}</dl>
${notes(humanizeDiagnostics(model.approximations.map(a => a.description)))}
${model.references.map(ref => `<p>${safeLink(ref.url, ref.id)} · ${e(ref.use)}</p>`).join('')}
${technicalHtml('逐帧方位分值', sunsetDirectionalScoresHtml(model.sequence))}`);
}

export function journalSunsetHtml(journal: SharedJournalRead, solar: Pick<Briefing['solar'], 'sunset'> = { sunset: null }, sunsetAzimuth: number | null = null) {
    const body = journal.body!, s = body.sunset, model = journal.modelDetails?.sunset;
    const waiting = { worthwhile: '值得等待', nearby: '适合就近观察', none: '暂无等待价值', unknown: '等待价值未知', blocked: '天气风险阻断' };
    const windowRows = s.windows.map(w => {
        const badge = qualificationBadge(w.qualification);
        const labels = [...new Set([waiting[w.waitingValue], badge])].filter(Boolean).join(' · ');
        return `<article class="sunset-wait">
<h4><time>${e(range(w.range))}</time> ${statePill(windowStatusNames[w.status], w.status === 'ongoing' ? 'good' : 'muted')}</h4>
${paragraph([labels, w.status === 'ongoing' && w.remainingRange ? `剩余 ${range(w.remainingRange)}，${Math.round(w.remainingMinutes)} 分钟` : null].filter(Boolean).join(' · '))}
${paragraph(`全段 ${level(w.level)}${w.remainingLevel !== null && w.remainingLevel !== w.level ? ` · 余下时段 ${level(w.remainingLevel)}` : ''}`, 'note')}</article>`;
    });
    const judgments = [
        ...s.windows.map(w => ({ range: w.range, notes: w.blockers })),
        ...(model?.sequence.map(f => ({ range: f.range, notes: [...f.reasons, ...f.blockers, ...f.unknowns] })) ?? []),
    ];
    const technical = model ? sunsetTechnicalHtml(model, journal.observer) : '';
    const kpis = [
        ['评价时段', s.evaluationRanges.map(range).join('、') || '未知'],
        ['资料覆盖', `${Math.round(s.overall.coverageFraction * 100)}%`],
        ['整体表现', level(s.overall.level), s.overall.level === null ? '着色时长与天空比例未知' :
            `持续 ${s.overall.activeMinutes} 分钟 · 天空比例 ${(s.overall.extent.skyFraction * 100).toFixed(1)}%`],
        ['局部峰值', s.peak ? `${time(s.peak.at)} · ${level(s.peak.level)}` : '未知', s.peak ?
            `方位 ${s.peak.azimuthRange.join('–')}° · 仰角 ${s.peak.elevationRange.join('–')}°` : '无已知峰值方向'],
    ];
    const diagrams = `<figure class="detail-sunset-diagram">${sunsetCompassSvg(s, solar, sunsetAzimuth)}<figcaption>
<p><strong class="sunset-ray-key">日落方位</strong> · ${sunsetAzimuth === null ? '未知' : `${time(solar.sunset)} · ${Math.round(sunsetAzimuth) % 360}°`}</p>
${s.peak ? `<p class="sunset-sector-key">峰值仰角 ${e(s.peak.elevationRange.join('–'))}°</p>${sunsetElevationHtml(s.peak)}` : '<p>峰值仰角未知</p>'}
</figcaption></figure>`;
    return detailShellHtml('晚霞观察', journalIdentity(journal), [
        { id: 'summary', label: '结论与关键指标', content: prose(s.copy.full) + `<dl class="detail-kpi-grid">${kpis.map(([label, value, extra]) =>
            `<div><dt>${label}</dt><dd><strong>${e(value)}</strong>${extra ? `<small>${e(extra)}</small>` : ''}</dd></div>`).join('')}</dl>` + diagrams },
        { id: 'windows', label: '等待时段', content: windowRows.join('') || paragraph('暂无推荐的晚霞等待时段。', 'note') },
        { id: 'heatmap', label: '方向与时间变化', content: model ? sunsetHeatmapHtml(model.sequence, model.parameters.levelThresholds) : '' },
        { id: 'evidence', label: '判断依据', content: evidenceHtml(judgments, [...(model?.reasons ?? []), ...(model?.unknowns ?? []), body.fusion.sunset.reason]) },
        { id: 'technical', label: '技术记录', content: technical },
        { id: 'knowledge', label: '参考知识', content: knowledgeHtml(body, [s.copy]) },
    ]);
}

type SourcesSections = { facts: string; providers: string; anomalies: string; credits: string };

const evidenceFieldNames: Record<string, string> = {
    ...fieldNames, humidity: '相对湿度', precipitation: '降水量', windGust: '最大阵风',
    aerosolOpticalDepth550: '气溶胶光学厚度（550 纳米）', cloudCoverPressure: '云量', geopotentialHeight: '位势高度',
    shortwaveRadiation: '总短波辐射', directRadiationHorizontal: '水平直射辐射', diffuseRadiation: '散射辐射',
    directNormalIrradiance: '法向直射辐照度',
};
const evidenceFieldName = (field: string, pressureHpa: number | null = null) => {
    const label = Object.hasOwn(evidenceFieldNames, field) ? evidenceFieldNames[field] : `指标 ${field}`;
    return pressureHpa === null ? label : `${label}（${pressureHpa} hPa）`;
};
const evidenceTiming: Record<Observer['series'][number]['temporalSemantics'], string> = {
    instant: '时刻值', 'preceding-hour-mean': '前一小时平均', 'preceding-hour-sum': '前一小时累计',
    'preceding-hour-maximum': '前一小时最大值', 'preceding-hour-probability': '前一小时概率',
    'following-hour-sum': '后一小时累计', 'interval-mean': '区间平均', 'interval-sum': '区间累计',
};
const cadence = (seconds: number | null) => seconds === null ? '未知' :
    seconds % 3600 === 0 ? `${seconds / 3600} 小时` : seconds % 60 === 0 ? `${seconds / 60} 分钟` : `${seconds} 秒`;

function observerComparisonsHtml(observer: Observer) {
    const seriesById = new Map(observer.series.map(series => [series.id, series]));
    type Comparison = Observer['comparisons'][number];
    const groups = new Map<string, { peak: Comparison; count: number }>();
    for (const comparison of observer.comparisons) {
        if (comparison.diverged === false) continue;
        const key = [...comparison.evidenceIds, comparison.diverged].join('\u0000');
        const group = groups.get(key);
        if (!group) groups.set(key, { peak: comparison, count: 1 });
        else {
            group.count++;
            if (comparison.difference > group.peak.difference) group.peak = comparison;
        }
    }
    const comparisons = [...groups.values()].map(({ peak, count }) => {
        const [left, right] = peak.evidenceIds.map(id => seriesById.get(id));
        const field = evidenceFieldName(peak.field, left?.pressureHpa);
        const sources = [left?.sourceId, right?.sourceId].map((source, i) => source ?? peak.evidenceIds[i]).join(' 与 ');
        const when = peak.validRange ? range(peak.validRange) : time(peak.validTime);
        const amount = Number(peak.difference.toPrecision(4));
        const unit = left?.unit && left.unit !== '1' ? ` ${left.unit}` : '';
        const status = peak.diverged ? '显著分歧' : '分歧阈值未设定';
        const lineage = peak.independent ? '' : ` · 共同上游 ${peak.commonUpstream.join('、')}`;
        return `${field} · ${sources}：${status} ${count} 次 · 最大差值 ${amount}${unit}（${when}）${lineage}`;
    });
    return comparisons.length ? '<h4>来源比较</h4>' + notes(comparisons) : '';
}

function observerEvidenceHtml(observer: Observer) {
    const rows = observer.series.map(series => {
        const counts = { ok: 0, stale: 0, missing: 0 };
        for (const sample of series.samples) counts[sample.state]++;
        const source = `${series.provider} · ${series.model}（${series.sourceId}）`;
        const run = series.issuedAt ? `起报 ${stamp(series.issuedAt)}` : series.runIdentity === 'latest-composite' ? '最新组合预报' : '起报未提供';
        const steps = `${cadence(series.nativeStepSeconds)} / ${cadence(series.outputStepSeconds)}`;
        const samples = `有效 ${counts.ok} · 旧值 ${counts.stale} · 缺失 ${counts.missing}`;
        return `<tr><th scope="row">${e(evidenceFieldName(series.field, series.pressureHpa))}</th>
<td>${safeLink(series.attributionUrl, source)}<br>${e(run)}</td><td>${e(steps)}</td><td>${evidenceTiming[series.temporalSemantics]}</td><td>${samples}</td></tr>`;
    }).join('');
    const failed = observer.failures.map(failure =>
        `${failure.sourceId}${failure.field ? ` · ${evidenceFieldName(failure.field)}` : ''} · ${range(failure.range)}：${humanizeDiagnostics([failure.message])[0] ?? '获取失败'}`);
    const series = rows ? detailTable('观测点预报序列', ['指标', '来源与起报', '步长（原生 / 输出）', '时间口径', '样本数'], rows)
        : paragraph('观测点暂无预报序列。', 'note');
    return series + observerComparisonsHtml(observer) + (failed.length ? '<h4>获取失败</h4>' + notes(failed) : '');
}

export function journalSourcesHtml(journal: SharedJournalRead, briefing: Briefing, sections: SourcesSections) {
    const body = journal.body;
    const diagnostics = humanizeDiagnostics([...journal.invalidationReasons, ...(body?.unknowns ?? []), ...briefing.warnings]);
    const rawId = /^evidence:[\da-f]{64}$/iu;
    const modelKey = (source: Pick<Briefing['sources'][number], 'provider' | 'model'>) => `${source.provider}\u0000${source.model ?? ''}`;
    const recordKey = (source: Pick<Briefing['sources'][number], 'id' | 'provider' | 'model'>) => `${source.id}\u0000${modelKey(source)}`;
    const projectedRecords = new Set(briefing.sources.map(recordKey));
    const candidates = [...(body?.sources ?? []).map(source => {
        const qualified = { ...source, id: `${source.id}:${source.model}` };
        return projectedRecords.has(recordKey(qualified)) ? qualified : source;
    }), ...briefing.sources];
    const readableModels = new Set(candidates.filter(source => !rawId.test(source.id)).map(modelKey));
    const observerIds = new Map(journal.observer?.series.map(series => [series.id, series.sourceId]));
    const sourceModels = new Map<string, string>();
    for (const source of candidates) {
        if (rawId.test(source.id) && readableModels.has(modelKey(source))) continue;
        const id = rawId.test(source.id) ? observerIds.get(source.id) ?? '未提供' : source.id;
        sourceModels.set(recordKey({ ...source, id }),
            `<tr><th scope="row">${e(id)}</th><td>${e(source.provider)}</td><td>${e(source.model ?? '未提供')}</td></tr>`);
    }
    const technical = notes(diagnostics.filter(isTechnicalDiagnostic)) +
        (sourceModels.size ? '<h4>来源所用模型</h4>' + detailTable('来源所用模型', ['来源标识', '提供方', '模型'], [...sourceModels.values()].join('')) : '') +
        (journal.observer ? observerEvidenceHtml(journal.observer) : '');
    const rows: [string, string][] = [
        ['当前期次', journal.edition ? `${editionSlotScheduleLabel(journal.edition.slot)} · 第 ${journal.edition.edition} 期` : '天气与摄影基础版'],
        ['内容生成', stamp(journal.contentGeneratedAt)],
        ['天气检查', stamp(journal.weatherCheckedAt)],
        ['当前阅读时间', stamp(journal.projectedAt)],
    ];
    const gaps = diagnostics.filter(text => !isTechnicalDiagnostic(text)).map(text => {
        const impacted = /光路|高空|气溶胶/u.test(text) ? '晚霞观察' : /光线|辐射|直射|散射/u.test(text) ? '今日光线'
            : /云量|云层|预报覆盖|能见度/u.test(text) ? '天气与云量' : '';
        return `<li>${e(text)}${impacted ? ` <small>影响：${impacted}</small>` : ''}</li>`;
    });
    return `<article class="sources-sheet journal-sources">${detailShellHtml('数据与出处', journalIdentity(journal), [
        { id: 'edition', label: '期次与时间', content: '<p class="sources-kicker">共享日刊 · 原始证据</p>' +
            `<dl class="sources-facts detail-edition-grid journal-source-context">${definitionRows(rows)}${sections.facts}</dl>` },
        { id: 'providers', label: '来源状态', content: '<button type="button" class="paper-action" data-source-table>查看逐小时数据与指标依据 ↗</button>' + sections.providers },
        { id: 'gaps', label: '缺失与分歧', content: (gaps.length ? `<ul class="source-gap-list">${gaps.join('')}</ul>` : '') + sections.anomalies },
        { id: 'knowledge', label: '参考知识', content: (body ? knowledgeHtml(body) : '') + sections.credits },
        { id: 'technical', label: '技术记录', content: technicalHtml('观察点原生序列、时间与来源分歧', technical) },
    ])}</article>`;
}
export function journalBookHtml(journal: SharedJournalRead, briefing?: Briefing) {
    const body = journal.body!;
    const identity = `${e(journal.localDate)} · ${journal.edition ? editionSlotLabel(journal.edition.slot) : '基础版'}`;
    return body.genres.map((item, index) => {
        const name = genreNames[item.genre];
        const film = briefing?.advice[item.genre].film;
        const hasStock = film?.type != null && film.sensitivity != null;
        const illustrated = film && (hasStock ? film : { ...film, ...handbookFilmExamples[item.genre] });
        const cans = illustrated ? filmIllustrationHtml(illustrated) : '';
        const partHtml = (part: typeof journalManualParts[number]) => {
            const copy = item.manual[part];
            const text = prose(copy.short);
            return part === 'film'
                ? `<section class="journal-manual-part journal-film-part" data-copy-id="${e(copy.id)}"><h3>胶片${illustrated ? `<small>${hasStock ? '' : '示例 · '}${e(filmLabel(illustrated))}</small>` : ''}</h3><div class="journal-film-row">${cans}${text}</div></section>`
                : `<section class="journal-manual-part" data-copy-id="${e(copy.id)}">${heading(manualNames[part])}${text}</section>`;
        };
        return `<article class="spread journal-spread" data-genre="${index}" aria-label="${name}，今天怎么拍">
<section class="book-page">
<div class="page-running"><span>逐光 / 外拍手册</span><span>${identity}</span></div>
<div class="genre-heading"><h2>${name}</h2>${genreStateHtml(item, body)}</div>
<div class="journal-page-content">${journalManualParts.slice(0, 3).map(partHtml).join('')}</div>
<div class="page-number"><span>时机 / 用光 / 取景</span><span>${index * 2 + 1}</span></div>
</section>
<section class="book-page">
<div class="page-running"><span>看光的方法</span><span>${identity}</span></div>
<div class="journal-page-content"><div class="journal-manual-visual">${diagramHtml(item.genre)}</div>${journalManualParts.slice(3).map(partHtml).join('')}</div>
<button type="button" class="paper-action journal-page-link" data-detail="advice-${item.genre}">完整${name}建议与依据</button>
<div class="page-number"><span>图示 / 操作 / 胶片 / 备选</span><span>${index * 2 + 2}</span></div>
</section>
</article>`;
    }).join('');
}
export function journalDetailHtml(b: Briefing, journal: SharedJournalRead, kind: string): string | null {
    if (!journal.body)
        return null;
    if (kind.startsWith('window-'))
        return journalWindowHtml(journal, kind.slice(7));
    if (kind.startsWith('windows-'))
        return journalWindowGroupHtml(journal, kind.slice(8).split(','));
    if (kind === 'timeline')
        return journalTimelineDetailHtml(journal);
    if (kind === 'overview')
        return journalLightHtml(journal, b);
    if (kind === 'sunset')
        return journalSunsetHtml(journal, b.solar, b.solar.sunset ? calculateSolarPosition(b.solar.sunset, b.location).azimuth : null);
    const genre = bodyGenre(kind);
    return genre ? journalAdviceHtml(journal, genre) : null;
}
function bodyGenre(kind: string): Genre | undefined {
    return (['landscape', 'portrait', 'street'] as const).find(genre => kind === `advice-${genre}`);
}
