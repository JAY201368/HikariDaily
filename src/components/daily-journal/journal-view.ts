import { calculateSolarEvents, calculateSolarPosition } from '../../domain/solar';
import { PHOTOGRAPHY_GOALS } from '../../domain/photography/evidence-opportunities';
import { shanghaiDate } from '../../domain/time';
import { genreNames, genres } from '../../content/journal/genres';
import { PHYSICAL_SUNSET_WORDS } from '../../content/interpret/sunset-words';
import { bearingName } from '../../content/interpret/levels';
import type { Genre } from '../../domain/types';
import type { GenreColumn } from '../../shared/journal-editorial';
import type { ReadableJournal, SharedJournalRead } from '../../shared/journal-read';
import { editionSlotLabel, editionSlotScheduleLabel, scheduledEditionSlot } from '../../shared/journal-schedule';
import {
    compactTimeRange, decisionReasonCoverage, genreDisplayState, humanizeDiagnostic, humanizeDiagnostics, isBoilerplateDiagnostic, isTechnicalDiagnostic, isTelemetryDiagnostic,
    mergeRanges, mergedReason, qualificationBadge, reasonTemplate, summarizeDecisionReasons,
} from './journal-format';
import { compactStamp, escapeHtml as e, notes, paragraph, range, time } from './html';
import { filmIllustrationHtml, filmLabel } from './film-illustration';
import {
    currentWeatherGridHtml, detailTable, journalSkyTimelineHtml, lightMiniTableHtml, lightPhases, lightRadiationChartSvg, lightStageTableHtml, opportunityTracksHtml,
    roundSunsetBearing, solarHtml, sunsetCompassSvg, sunsetElevationHtml, sunsetHeatmapHtml, timelineLegendHtml, windowStatusNames,
} from './journal-graphics';
import { contrastLabel, lightCharacterLabel, transparencyLabel } from './journal-format';
import { containsTime, intersection, slotAstronomy, slotConditions, slotHours, slotRisks, slotRiskText,
    slotSegmentCues, slotTimelineHtml } from './journal-window-detail';
import { anomaliesHtml, anomalyRanges, fieldKeys, fieldNames, groupedAnomalyRows, hourMetric, sourceRole } from './sources-view';
import { buildUnifiedWindowSlots, chronological, isDeterministicRiskNotice, opportunities,
    scheduleReasonReader, windowLevels, type UnifiedWindowSlot } from './journal-windows';
type Body = NonNullable<SharedJournalRead['body']>;
type SunsetWindow = Body['sunset']['windows'][number];

type Window = Body['timeline']['windows'][number];
type TimeRange = Window['range'];
type Observer = NonNullable<SharedJournalRead['observer']>;
const heading = (value: string) => `<h3>${e(value)}</h3>`;
const levels = ['很低', '偏低', '一般', '较高', '很高'];
const level = (value: number | null) => value === null ? '资料不足' : `${value} / 5 · ${levels[value - 1] ?? '模型判断'}`;
const ratingRange = (min: number, max: number) => min === max ? level(min) : `${min}–${max} / 5 · ${levels[min - 1]}至${levels[max - 1]}`;
const conditionRating = (min: number, max: number) => min === max ? `${levels[min - 1]} · ${min}/5`
    : `${levels[min - 1]}至${levels[max - 1]} · ${min}–${max}/5`;
function safeLink(url: string, label: string) {
    const arrow = label.includes('↗') ? '' : '<span aria-hidden="true"> ↗</span>';
    return /^https?:\/\//i.test(url) ? `<a href="${e(url)}" target="_blank" rel="noreferrer noopener">${e(label)}${arrow}</a>` : e(label);
}
export function journalIdentity(journal: SharedJournalRead) {
    return `${journal.location.name} · ${journal.localDate} · ${journal.edition ? editionSlotLabel(journal.edition.slot) : '天气与摄影数据版'} · 北京时间`;
}
export function journalStatus(journal: SharedJournalRead) {
    const status = journal.status === 'preparing'
        ? (scheduledEditionSlot(journal.projectedAt) === null ? '正在准备当地天气数据。'
            : journal.latest ? '当地天气已就绪，首期日刊正在准备。' : '正在准备当地天气与首期日刊。')
        : journal.status === 'updating' ? '日刊正在更新，当前阅读天气与摄影数据版。'
            : journal.status === 'storage-unavailable' ? '共享日刊存储暂不可用。'
                : journal.edition ? editionSlotLabel(journal.edition.slot) : '天气与摄影数据版';
    return `${status}${journal.backgroundUpdating ? ' · 后台正在检查或更新' : ''}`;
}
const disclosure = (className: string, label: string, content: string) =>
    content ? `<details class="${className}"><summary>${label}</summary>${content}</details>` : '';
const definitionRows = (rows: readonly (readonly [string, string])[]) =>
    rows.map(([label, value]) => `<div><dt>${e(label)}</dt><dd>${e(value)}</dd></div>`).join('');

function detailRiskListHtml(items: string[]) {
    return items.length ? `<div class="detail-risk-list" role="note">${items.join('')}</div>` : '';
}

type RiskSummary = ReturnType<typeof summarizeDecisionReasons>['risks'];

function detailRiskSummaryHtml(summary: RiskSummary) {
    return detailRiskListHtml(summary.map(({ text, ranges }) =>
        `<p class="detail-risk-item"><strong>气象风险提示</strong>${ranges.length ? ` · <time>${e(ranges.join('、'))}</time>` : ''} ${e(text)}</p>`));
}

function detailRiskAlertHtml(risks: Parameters<typeof summarizeDecisionReasons>[0], fullRanges: TimeRange[]) {
    return detailRiskSummaryHtml(summarizeDecisionReasons([], [], { fullRanges, risks }).risks);
}

const stripTrailingPeriods = (text: string) => text.replace(/[。.]+$/u, '').trimEnd();

function detailDataNoteHtml(rawNotes: readonly string[]) {
    const notes = humanizeDiagnostics(rawNotes.map(note => stripTrailingPeriods(note.trim())))
        .map(stripTrailingPeriods)
        .filter(note => note && !isTechnicalDiagnostic(note) && !isTelemetryDiagnostic(note) && !isBoilerplateDiagnostic(note));
    return notes.length ? `<aside class="detail-data-note" aria-label="数据说明"><strong>数据说明</strong><span>${e([...new Set(notes)].join('；'))}。</span></aside>` : '';
}

function filterRadiationPairingNote(unknowns: string[], isNight: boolean) {
    return isNight ? unknowns.filter(note =>
        stripTrailingPeriods(humanizeDiagnostic(stripTrailingPeriods(note.trim()))) !== '缺少同来源的直射与散射辐射配对数据') : unknowns;
}

type TocItem = { id: string; label: string };
type DetailSection = TocItem & { content: string; subItems?: TocItem[]; hideHeading?: boolean; headingNote?: string; action?: string };

function detailShellHtml(title: string, identity: string, sections: DetailSection[], {
    stickyHeader = '', shellClass = '', topNotice = '', dataNote = '', headerMeta = '', showToc = true, footer = '', titleRange = '',
} = {}) {
    const tocLink = ({ id, label }: TocItem, current = false) =>
        `<button type="button" class="detail-toc-link" data-toc-target="${e(id)}"${current ? ' aria-current="location"' : ''}>${e(label)}</button>`;
    const visible = sections.filter(section => section.content || section.action);
    const toc = showToc ? `<nav class="detail-toc" aria-label="详情目录">
${visible.map((section, i) => tocLink(section, i === 0) + (section.subItems ?
        `<div class="detail-toc-sub">${section.subItems.map(item => tocLink(item)).join('')}</div>` : '')).join('')}
</nav>` : '';
    const sectionHeading = ({ label, hideHeading, headingNote, action }: DetailSection) => {
        if (hideHeading) return '';
        const title = `<h3 tabindex="-1">${e(label)}${headingNote ? ` <small>${e(headingNote)}</small>` : ''}</h3>`;
        return action ? `<div class="detail-section-head">${title}${action}</div>` : title;
    };
    return `<header class="detail-header"><h2>${e(title)}${titleRange ? ` <span class="detail-window-title-range">· ${e(titleRange)}</span>` : ''}</h2>${paragraph(identity, 'note')}${headerMeta}</header>
<div class="detail-shell${shellClass ? ` ${shellClass}` : ''}">${toc}<div class="detail-main">${stickyHeader}${topNotice}${visible.map(section => `<section id="detail-sec-${e(section.id)}" data-detail-section="${e(section.id)}">
${sectionHeading(section)}${section.content}</section>`).join('')}${footer}${dataNote}</div></div>`;
}

function knowledgeHtml(body: Body, selected?: readonly string[]) {
    const keys = new Set(selected ?? [body.editorial?.frontPage, ...Object.values(body.editorial?.chapters ?? {})].flatMap(article => article?.knowledgeKeys ?? []));
    const entries = new Map(body.knowledge.filter(item => keys.has(item.key)).map(({ key, entry }) => [key, entry]));
    if (!entries.size) return '';
    const sources = new Map([...entries.values()].map(({ source }) =>
        [JSON.stringify([source.title, source.author, source.permission, source.permissionUrl]), source]));
    return `<ol class="knowledge-list">${[...entries.values()].map((entry, i) =>
        `<li><span class="knowledge-number" aria-hidden="true">[${i + 1}]</span><div><h4>${e(entry.title)}</h4>${paragraph(entry.text)}</div></li>`).join('')}
</ol><footer class="knowledge-attribution">参考来源：${[...sources.values()].map(source =>
        `${e(source.title)}${source.author === source.title ? '' : ` · ${e(source.author)}`}（${safeLink(source.permissionUrl, source.permission)}）`).join('；')}</footer>`;
}

function windowName(body: Body, window: Window) {
    return opportunities(body).find(item => item.id === window.opportunityId)?.title ?? genreNames[window.genre];
}

type RatedOpportunity = ReturnType<typeof opportunities>[number];
function summarizeOpportunityRatings(items: readonly RatedOpportunity[], format = ratingRange) {
    const grouped = new Map<string, (number | null)[]>();
    for (const opportunity of items) grouped.set(opportunity.title, [...(grouped.get(opportunity.title) ?? []), opportunity.level]);
    return [...grouped].map(([title, values]) => {
        const numeric = values.filter((value): value is number => value !== null);
        const rating = !numeric.length ? '资料不足' : format(Math.min(...numeric), Math.max(...numeric));
        return { title, rating };
    });
}

const rangesOverlap = (a: TimeRange, b: TimeRange) => Date.parse(a.start) < Date.parse(b.end) && Date.parse(a.end) > Date.parse(b.start);

const compassNames = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'] as const;
const sectorDirection = ({ azimuthRange: [a, b] }: { azimuthRange: [number, number] }) =>
    compassNames[Math.round((a + b) / 2 / 45) % 8];

function directionLabel(sectors: readonly { azimuthRange: [number, number] }[], peak?: { azimuthRange: [number, number] } | null) {
    const unique = [...new Set(sectors.map(sectorDirection))];
    if (!unique.length) return '';
    const primary = peak ? sectorDirection(peak) : null;
    const ordered = primary && unique.includes(primary) ? [primary, ...unique.filter(dir => dir !== primary)] : unique;
    return ordered.length <= 3 ? `${ordered.join('、')}侧` : `${ordered[0]}侧等多方向`;
}

function recommendedSunsetWindows({ windows, selection }: Body['sunset']) {
    const actionable = windows.filter(w => w.waitingValue === 'worthwhile' || w.waitingValue === 'nearby');
    const selected = actionable.filter(w => selection.windowIds.includes(w.id));
    return (selected.length ? selected : actionable).sort((a, b) =>
        Number(b.waitingValue === 'worthwhile') - Number(a.waitingValue === 'worthwhile') || chronological(a, b));
}

function sunsetSummaryHtml(sunset: Body['sunset'], risks: Body['risks']) {
    const { evaluationRanges, overall, peak, selection, windows } = sunset;
    const summary = (text: string) => paragraph(text, 'sunset-summary');
    if (selection.state === 'blocked') {
        const messages = risks.filter(r => r.code !== 'air-quality' && evaluationRanges.some(interval => rangesOverlap(r, interval)))
            .map(r => r.message);
        const text = [...windows.flatMap(w => w.blockers), ...messages]
            .map(value => value.trim().replace(/[。！？；，：.!?;,:]+$/u, '').trimEnd()).find(Boolean)
            ?? '评价时段存在户外天气风险，暂不安排外出守候';
        return paragraph(`${text}。`, 'sunset-summary sunset-summary-risk');
    }
    if (selection.state === 'available' || selection.state === 'nearby') {
        const ordered = recommendedSunsetWindows(sunset);
        const primary = ordered[0];
        if (primary) {
            const span = range(primary.remainingRange ?? primary.range);
            const dir = directionLabel(primary.remainingExtent.sectors.length ? primary.remainingExtent.sectors : primary.extent.sectors, peak);
            const worthwhile = primary.waitingValue === 'worthwhile';
            const verb = worthwhile ? '值得等待' : '可就近留意';
            const tail = dir ? (worthwhile ? ` · 留意${dir}天空` : ` · ${dir}有局部云色`) : '';
            const extra = ordered.length > 1 ? `（共 ${ordered.length} 段）` : '';
            return `<p class="sunset-summary"><strong>${e(span)} ${e(verb)}</strong>${e(tail)}${e(extra)}。</p>`;
        }
    }
    const overallLabel = overall.level === null ? null : `整体${PHYSICAL_SUNSET_WORDS[overall.level]}`;
    if (selection.state === 'no-opportunity') {
        return summary(`${overallLabel ?? '可着色云层或光路条件较少'}，无需专程等候。`);
    }
    const coverage = Math.round(overall.coverageFraction * 100);
    const peakLabel = peak ? `${time(peak.at)} ${directionLabel([peak])}` : '';
    if (selection.state === 'past') {
        if (overallLabel) return summary(`今日评价时段已过 · ${overallLabel}。`);
        if (coverage <= 0) return summary('今日评价时段已过，缺少高空云场与光路资料。');
        const detail = peak ? `${peakLabel}曾有局部 ${peak.level}/5 信号` : '未达整窗定级门槛';
        return summary(`今日评价时段已过 · 天空覆盖 ${coverage}%，${detail}。`);
    }
    if (overallLabel) return summary(`${overallLabel}；部分时段气象风险资料不足。`);
    if (coverage <= 0) return summary('缺少高空云场与光路资料，暂未形成等待时段。');
    const detail = peak ? `；${peakLabel}有局部 ${peak.level}/5 信号` : '，暂未形成等待时段';
    return summary(`天空光路覆盖 ${coverage}%，整体未达定级门槛${detail}。`);
}
const isNightOnly = (light: Body['lightSequence']) => light.length > 0 && light.every(component => component.phase === 'night');

function opportunityDataNotes(body: Body, items: RatedOpportunity[], windows: Window[]) {
    return items.flatMap(item => {
        const related = windows.filter(window => window.opportunityId === item.id);
        const light = body.lightSequence.filter(component => related.some(window => rangesOverlap(window.range, component.range)));
        return filterRadiationPairingNote(item.unknowns, isNightOnly(light));
    });
}

function windowRiskEvidence(body: Body, windows: Window[]) {
    const decisions = new Map(body.fusion.windowDecisions?.map(decision => [decision.windowId, decision.reason]));
    const legacy = windows.filter(window => !window.riskIntervals);
    return [
        ...windows.flatMap(window => (window.riskIntervals ?? []).map(interval => ({ range: interval.range, notes: interval.messages }))),
        ...windows.flatMap(window => {
            const timed = new Set(window.riskIntervals?.flatMap(interval => interval.messages));
            return window.blockers.filter(text => !timed.has(text)).map(text => ({ range: window.range, notes: [text] }));
        }),
        ...legacy.flatMap(window => [
            ...window.reasons.filter(isDeterministicRiskNotice),
            ...(decisions.get(window.id) && isDeterministicRiskNotice(decisions.get(window.id)!) ? [decisions.get(window.id)!] : []),
        ].map(text => ({ range: window.range, notes: [text] }))),
        ...(legacy.length ? bodyRiskEvidence(body, legacy.map(window => window.range)) : []),
    ];
}

function bodyRiskEvidence(body: Body, ranges?: readonly Window['range'][]): { range: Window['range']; notes: string[] }[] {
    return body.risks.filter(risk => !ranges?.length || ranges.some(range => rangesOverlap(risk, range)))
        .map(risk => ({ range: { start: risk.start, end: risk.end }, notes: [risk.message] }));
}

function genreStateHtml(genre: Body['genres'][number], body: Body) {
    const { label, tone } = genreDisplayState(genre, body.timeline.windows);
    return statePill(label, tone);
}

const timelineAction = '<button type="button" class="paper-action" data-detail="timeline">全部时段与当天记录 →</button>';

function emptyWindowStatus(journal: ReadableJournal, surface: 'newspaper' | 'schedule' = 'newspaper') {
    const { body } = journal;
    const windows = body.timeline.windows;
    if (surface === 'newspaper' && body.risks.some(risk => risk.code !== 'air-quality') && !windows.some(window => window.qualification === 'eligible' && window.status !== 'past'))
        return '今日户外受天气风险限制，转室内或窗边取景。';
    if (windows.length && windows.every(window => window.status === 'past')) {
        const tomorrow = calculateSolarEvents(shanghaiDate(journal.weather.hours[23].end), journal.location);
        const ended = surface === 'schedule' ? '今日可拍时段均已结束。' : '今日自然光时段已结束。';
        if (tomorrow.morningBlue) return `${ended}明早清晨蓝调 ${range(tomorrow.morningBlue)}。`;
        if (tomorrow.sunrise) return `${ended}明早日出 ${time(tomorrow.sunrise)}。`;
        return ended;
    }
    return '今日暂无符合条件的主推或等待时段。';
}

export function journalTimelineHtml(journal: ReadableJournal, selectedHour: number, slots = buildUnifiedWindowSlots(journal.body)) {
    const body = journal.body;
    const { windows, mainWindowIds, waitingWindowIds } = body.timeline;
    const empty = !mainWindowIds.length && !waitingWindowIds.length;
    const periods = timelineLightPeriods(journal.localDate, journal.observer.solar);
    const percentOfDay = (ms: number) => (ms - periods[0].startMs) / 86_400_000 * 100;
    const bounds = periods.map(p => [p.key, percentOfDay(p.startMs), percentOfDay(p.endMs)]);
    return `<section class="journal-timeline" data-period-bounds="${e(JSON.stringify(bounds))}" data-reading-anchor="timeline" aria-label="全天拍摄时间轴">
<div class="journal-timeline-heading">
<h3>一天的天气与拍摄时段</h3>
<span>现在 ${e(time(journal.projectedAt))} · 北京时间</span>
${empty ? '' : timelineAction}
</div>
<div class="tl-period-bar"><div class="tl-overview-mini" aria-hidden="true"></div>
<div class="tl-period-tabs" role="group" aria-label="分时阅读">${periods.map(p => `<button type="button" data-paper-period="${p.key}" aria-pressed="false">${p.label}<small>${p.hint}</small></button>`).join('')}</div></div>
${journalSkyTimelineHtml(journal, selectedHour)}
${opportunityTracksHtml(slots, Date.parse(journal.weather.hours[0].start))}
<p class="tl-period-empty" hidden>该时段暂无拍摄机会</p>
${timelineLegendHtml(windows)}
<div class="mobile-paper-links"><button type="button" data-paper-anchor="light">今日光线 ↓</button><button type="button" data-paper-anchor="sunset">晚霞观察 ↓</button></div>
${empty ? `<div class="journal-window-empty">${paragraph(emptyWindowStatus(journal))}${timelineAction}</div>` : ''}
</section>`;
}

const shortDiagnostics = new Map([
    ['缺少同来源的直射与散射辐射配对数据', '直射与散射辐射未配对'],
    ['缺少相邻时段同源预报，该段光线变化未知', '相邻时段缺少同源预报'],
    ['远方受光云层位置超出高空预报覆盖范围', '高空预报未覆盖远方受光云层'],
    ['多家天气预报在该时段结论分歧较大', '部分时段多源预报分歧'],
]);

function footerUnknownSummary(journal: ReadableJournal) {
    const { body } = journal;
    const conflicts = fieldKeys.filter(key => journal.weather.hours.some(hour => hourMetric(hour, key).state === 'conflict'))
        .map(key => `${fieldNames[key]}多源分歧`);
    const unknowns = humanizeDiagnostics(body.unknowns)
        .filter(item => !isTechnicalDiagnostic(item))
        .map(item => item.replace(/[。.]$/u, ''))
        .map(item => shortDiagnostics.get(item) ?? item)
        .filter(item => item && !(conflicts.length && item === '部分时段多源预报分歧'));
    const items = [...new Set([...conflicts, ...unknowns])];
    return items.slice(0, 2).join('；') + (items.length > 2 ? `等 ${items.length} 项` : '');
}

function editorialNotice(journal: SharedJournalRead) {
    if (journal.editorialDisabled) return '本站编辑部今日暂歇笔墨（站点尚未启用 AI 撰稿），本期以天气与摄影数据版为您播报光影与气象预报。';
    if (scheduledEditionSlot(journal.projectedAt) === null) return '夜色还未退场，总编与编辑部也在等第一杯早茶落肚。晨刊将于北京时间 08:00 开始编印；在这之前，今日光线、气象图谱与候选拍摄时段已经提前就位，早起赶光的您不妨先按图索骥。';
    if (journal.status === 'preparing') return journal.latest
        ? '编辑部正伏案赶稿，本期总编手记与外拍专栏正在准备中，墨迹稍干便为您呈上；此刻光线图谱与候选时段已先一步就位。'
        : '当地天气与首期日刊正在准备中，编辑部已架好机器，还请稍坐片刻。';
    if (journal.status === 'updating') return '最新一轮气象电报已送达案头，本期日刊正在更新修订，请稍候片刻。';
    return '案头暂未收到本期已发布的总编手记与外拍专栏，今日光线、天气与候选拍摄时段均已整理在侧，请先查阅。';
}

function candidateSummary(body: Body, item: Body['genres'][number], slots: UnifiedWindowSlot[], chips = false) {
    const windows = slots.filter(w => w.genre === item.genre && w.qualification === 'eligible' && !w.short && w.status !== 'past')
        .sort((a, b) => Number(b.isMain) - Number(a.isMain) || Number(b.status === 'ongoing') - Number(a.status === 'ongoing') || chronological(a, b));
    if (!windows.length) {
        const state = genreDisplayState(item, body.timeline.windows);
        return paragraph(state.tone === 'good' ? '当前没有合格的待拍时段。' : state.label, 'journal-window-note');
    }
    const selected = windows.slice(0, 3).map(w => {
        const full = range(w.range);
        const remaining = w.status === 'ongoing' && w.remainingRange ? range(w.remainingRange) : full;
        return { w, label: remaining === full ? full : `余下 ${remaining}` };
    });
    if (chips) return `<div class="journal-time-strip" aria-label="候选拍摄时段">${selected.map(({ w, label }) => windowOpen(w, label, 'window-time-chip', true)).join('')}</div>`;
    return `<dl class="journal-candidate-list">${selected.map(({ w, label }) => `<div><dt>${windowOpen(w, label, 'window-time-chip')}</dt><dd>${e(w.title)} · ${e(windowStatusNames[w.status])}</dd></div>`).join('')}</dl>`;
}

function dispatchPlaceholder(journal: SharedJournalRead) {
    return `<section class="journal-dispatch journal-dispatch-placeholder" data-reading-anchor="dispatch"><h3 class="column-title">今日总编手记</h3><aside class="editorial-notice"><strong>编辑部留言</strong>${paragraph(editorialNotice(journal))}</aside></section>`;
}

function bookGuide(body: Body, slots: UnifiedWindowSlot[]) {
    return `<section class="journal-book-guide" data-reading-anchor="genres" aria-label="外拍手册导览"><h3 class="column-title">外拍手册导览</h3>
${body.genres.map(item => {
        const windows = guideWindows(slots, item.genre);
        const total = windows.length;
        const chips = windows.slice(0, 3).map(group => {
            return `<button type="button" class="window-time-chip" data-genre="${item.genre}" data-detail="${e(group.detailKey)}" data-window-id="${e(group.primaryId)}" aria-label="${e(`${genreNames[item.genre]} · ${range(group.range)} · ${group.title}`)}"><time>${e(range(group.range))}</time><span>${e(group.title)}</span></button>`;
        }).join('');
        return `<article class="journal-guide-item" data-genre="${item.genre}"><div class="journal-guide-head"><strong>${genreNames[item.genre]}</strong>${genreStateHtml(item, body)}<button type="button" class="journal-guide-open" data-nav="book" data-genre-target="${item.genre}" aria-label="${e(`翻开${genreNames[item.genre]}外拍手册`)}">翻开手册 →</button></div>
${body.editorial ? `<p class="journal-guide-summary">${e(body.editorial.frontPage.genreHighlights[item.genre])}</p>` : ''}
${total ? `<div class="journal-guide-windows" aria-label="${genreNames[item.genre]}候选拍摄时段">${chips}${total > 3 ? '<button type="button" class="window-time-chip window-time-more" data-detail="timeline">其余 ' + (total - 3) + ' 段 →</button>' : ''}</div>` : ''}</article>`;
    }).join('')}</section>`;
}

function guideWindows(slots: UnifiedWindowSlot[], genre: Genre) {
    const candidates = slots.filter(w => w.genre === genre && w.status !== 'past' && w.qualification === 'eligible');
    const eligible = candidates.some(w => !w.short) ? candidates.filter(w => !w.short) : candidates;
    return eligible.sort((a, b) => Number(b.isMain) - Number(a.isMain) || Number(b.isWaiting) - Number(a.isWaiting) ||
        Number(a.short) - Number(b.short) || Number(b.status === 'ongoing') - Number(a.status === 'ongoing') || chronological(a, b));
}

export function journalNewspaperHtml(journal: ReadableJournal, selectedHour: number) {
    const body = journal.body;
    const slots = buildUnifiedWindowSlots(body);
    const risks = journal.weather.interpretation.risks;
    const sunset = body.sunset;
    const azimuth = journal.observer.solar.sunset ? calculateSolarPosition(journal.observer.solar.sunset, journal.location).azimuth : null;
    const footerSummary = footerUnknownSummary(journal);
    return `<article class="newspaper plain journal-paper" id="newspaper" tabindex="-1" aria-label="逐光日刊，今天的拍摄天气" data-edition="${e(journal.edition?.id ?? 'data-only')}">
<div class="masthead">
<div class="ear">拍摄地点<strong>${e(journal.location.name)}</strong>
<span>${e(journal.location.administrativePath.join(' · '))}</span>
</div>
<div class="mast-title">
<h1>逐光日刊</h1>
<p>THE HIKARI DAILY</p>
</div>
<div class="ear right">今日日落<strong>${e(time(journal.observer.solar.sunset))}</strong>
<span>日出 ${e(time(journal.observer.solar.sunrise))}</span>
</div>
</div>
<div class="dateline">
<span>${e(journal.localDate)} · ${e(journal.edition ? editionSlotLabel(journal.edition.slot) : '天气与摄影数据版')}</span>
<span>${journal.contentGeneratedAt ? `内容生成 ${e(time(journal.contentGeneratedAt))} · ` : ''}天气检查 ${e(time(journal.weatherCheckedAt))}</span>
</div>
<header class="headline" data-reading-anchor="headline">
<h2>${e(body.editorial?.frontPage.headline ?? `${journal.location.name}天气与拍摄时段`)}</h2>${risks.length ? `<div class="briefing-risk" role="note">${notes(risks.map(r => r.text))}</div>` : ''}</header>
${journalTimelineHtml(journal, selectedHour, slots)}
<div class="journal-editorial-grid">
<div class="journal-editorial-main${body.editorial ? '' : ' journal-editorial-main-placeholder'}">
${body.editorial ? `<section class="journal-dispatch" data-reading-anchor="dispatch"><h3 class="column-title">今日总编手记</h3>${body.editorial.frontPage.paragraphs.map(p => paragraph(p)).join('')}</section>` : dispatchPlaceholder(journal)}
${bookGuide(body, slots)}
</div>
<div class="journal-atlas"><section data-reading-anchor="light">
<h3 class="column-title">今日光线</h3>
${lightMiniTableHtml(body, journal.projectedAt)}
${currentWeatherGridHtml(journal)}
<button type="button" class="paper-action" data-detail="overview">光线变化与辐射图表 →</button>
</section>
<section class="sun-column" data-reading-anchor="sunset">
<h3 class="column-title">晚霞观察</h3>
${sunset.overall.level === null ? '<strong class="opportunity opportunity-muted state-pill" data-state-tone="muted">资料不足</strong>' :
        `<strong class="opportunity opportunity-assessed state-pill">${e(level(sunset.overall.level))}</strong>`}
${sunsetSummaryHtml(sunset, body.risks)}
<div class="sunset-diagram">${sunsetCompassSvg(sunset, journal.observer.solar, azimuth)}
<dl class="sunset-facts">
<div><dt class="sunset-ray-key">日落方位</dt><dd>${azimuth === null ? '未知' : `${roundSunsetBearing(azimuth)}°`}</dd></div>
${sunset.peak ? `<div><dt class="sunset-sector-key">局部峰值</dt><dd>${e(time(sunset.peak.at))} · ${sunset.peak.level}/5 · ${e(sunset.peak.azimuthRange.join('–'))}°</dd></div>` :
        '<div><dt>局部峰值方向</dt><dd>未知</dd></div>'}
</dl></div>
${sunset.peak ? sunsetElevationHtml(sunset.peak) : ''}
<p class="sunset-evaluation">评价时段 <span>${e(sunset.evaluationRanges.map(range).join('、') || '未知')}</span></p>
<button type="button" class="paper-action" data-detail="sunset">晚霞热力图与模型依据 →</button>
</section></div>
</div>
${footerSummary ? `<footer class="paper-footer"><span>${e(footerSummary)}</span></footer>` : ''}
</article>`;
}
function statePill(label: string, tone = 'muted') {
    return `<span class="state-pill" data-state-tone="${tone}">${e(label)}</span>`;
}

function windowStatusPill(window: Window, remainingMinutes = window.remainingMinutes) {
    const total = Math.round(remainingMinutes);
    const hours = Math.floor(total / 60), minutes = total % 60;
    const duration = hours ? `${hours} 小时${minutes ? ` ${minutes} 分` : ''}` : `${minutes} 分`;
    const tone = window.qualification === 'blocked' ? 'muted' :
        window.status === 'ongoing' ? 'good' : window.status === 'future' ? 'future' : 'muted';
    return statePill(window.status === 'ongoing' ? `进行中 · 剩 ${duration}` : windowStatusNames[window.status], tone);
}

function windowOpen(slot: UnifiedWindowSlot, label: string, className: string, showTitle = false) {
    const description = `${genreNames[slot.genre]} · ${slot.title} · ${label}`;
    const content = showTitle ? `<time>${e(label)}</time><span>${e(slot.title)}</span>` : e(label);
    return `<button type="button" class="${className}" data-detail="${e(slot.detailKey)}" data-window-id="${e(slot.primaryId)}" aria-label="${e(description)}">${content}</button>`;
}

function mergedRemainingRange(first: Window, full: Window['range']) {
    return first.status === 'ongoing' && first.remainingRange ? { start: first.remainingRange.start, end: full.end } : null;
}

function mergedStatusPill(first: Window, full: Window['range']) {
    const remaining = mergedRemainingRange(first, full);
    return remaining ? windowStatusPill(first, (Date.parse(remaining.end) - Date.parse(remaining.start)) / 60_000) : windowStatusPill(first);
}

export type LightPeriod = 'morning' | 'daytime' | 'evening';
type SolarTimes = Pick<ReadableJournal['observer']['solar'], 'sunrise' | 'sunset'>;
type PeriodBoundary = { key: LightPeriod; label: string; hint: string; startMs: number; endMs: number };

export function timelineLightPeriods(localDate: string, solar: SolarTimes): PeriodBoundary[] {
    const localMs = (clock: string) => Date.parse(`${localDate}T${clock}:00+08:00`);
    const sunrise = Date.parse(solar.sunrise ?? ''), sunset = Date.parse(solar.sunset ?? '');
    let morningEnd = localMs('09:00'), eveningStart = localMs('16:00');
    if (Number.isFinite(sunrise) && Number.isFinite(sunset) && sunset > sunrise) {
        const twoHours = 2 * 60 * 60_000;
        morningEnd = sunrise + twoHours;
        eveningStart = sunset - twoHours;
        if (morningEnd > eveningStart) morningEnd = eveningStart = Math.round((sunrise + sunset) / 2);
    }
    const morningLabel = time(new Date(morningEnd).toISOString());
    const eveningLabel = time(new Date(eveningStart).toISOString());
    return [
        { key: 'morning', label: '晨光', hint: `${morningLabel}前`, startMs: localMs('00:00'), endMs: morningEnd },
        { key: 'daytime', label: '日间', hint: `${morningLabel}–${eveningLabel}`, startMs: morningEnd, endMs: eveningStart },
        { key: 'evening', label: '暮光', hint: `${eveningLabel}后`, startMs: eveningStart, endMs: localMs('24:00') },
    ];
}

export function overlappingPeriods(windowRange: Window['range'], periods: PeriodBoundary[]): LightPeriod[] {
    const start = Date.parse(windowRange.start), end = Date.parse(windowRange.end);
    return periods.filter(p => {
        if (start === end) return start >= p.startMs && (start < p.endMs || (p.key === 'evening' && start === p.endMs));
        return p.startMs < p.endMs && start < p.endMs && end > p.startMs;
    }).map(p => p.key);
}

function aggregateScheduleGroups(slots: UnifiedWindowSlot[], describeSlot: ScheduleOptions['describeSlot']) {
    const rows = new Map<string, { title: string; rating: string; badge: string | null; slots: UnifiedWindowSlot[] }>();
    for (const slot of slots) {
        const { title, rating } = describeSlot?.(slot) ?? { title: slot.title, rating: '' };
        const key = JSON.stringify([slot.genre, title, rating, slot.badge ?? '',
            slot.windows[0].segments ? slot.reason : reasonTemplate(slot.reason)]);
        const row = rows.get(key);
        if (row) row.slots.push(slot);
        else rows.set(key, { title, rating, badge: slot.badge, slots: [slot] });
    }
    return [...rows.values()];
}

function scheduleChip(slot: UnifiedWindowSlot, title: string, periods?: PeriodBoundary[]) {
    const first = slot.windows[0], count = slot.windows.length;
    const target = `data-detail="${e(slot.detailKey)}" data-window-id="${e(slot.primaryId)}"`;
    const minutes = slot.remainingMinutes;
    const status = first.status === 'ongoing' ? `进行中 · 剩 ${Math.round(minutes)} 分` : first.status === 'future' ? '未开始' : '';
    const timeLabel = range(slot.range);
    const description = [genreNames[first.genre], title, timeLabel, status, count > 1 ? `含 ${count} 个连续子段` : ''].filter(Boolean).join(' · ');
    return `<button type="button" class="window-time-chip schedule-slot-chip" ${target} data-window-periods="${periods ? overlappingPeriods(slot.range, periods).join(' ') : ''}" data-slot-status="${first.status}" aria-label="${e(description)}"><span class="schedule-slot-copy"><time>${e(timeLabel)}</time>${count > 1 ? `<small class="schedule-slot-meta">${count}段</small>` : ''}${status ? `<span class="${first.status === 'ongoing' ? 'schedule-slot-live' : 'schedule-slot-status'}">${e(status)}</span>` : ''}</span><span class="schedule-slot-arrow" aria-hidden="true">→</span></button>`;
}

type SlotAdvisories = { reasons: string[]; labels: string[] };
type ScheduleOptions = {
    periods?: PeriodBoundary[];
    airAdvisories?: Map<UnifiedWindowSlot, SlotAdvisories>;
    describeSlot?: (slot: UnifiedWindowSlot) => { title: string; rating: string };
};

function scheduleAirAdvisories(body: Body, slots: UnifiedWindowSlot[], banner: RiskSummary) {
    const readReason = scheduleReasonReader(body);
    const edits = new Map<UnifiedWindowSlot, SlotAdvisories>();
    const contains = (outer: TimeRange, inner: TimeRange) =>
        Date.parse(outer.start) <= Date.parse(inner.start) && Date.parse(outer.end) >= Date.parse(inner.end);
    for (const slot of slots) {
        if (slot.qualification === 'blocked') continue;
        const readings = new Map<string, { range: TimeRange; values: number[] }>();
        const reasons = slot.windows.map((window, index) => {
            if (!window.riskIntervals?.length) return slot.reasons[index];
            return readReason(window, true, (interval, message) => {
                if (interval.code !== 'air-quality' || window.blockers.includes(message) || !contains(window.range, interval.range)) return false;
                const text = humanizeDiagnostic(message);
                const aqi = /^空气不健康（美国标准 AQI (\d+(?:[–-]\d+)?)）/u.exec(text)?.[1];
                if (!aqi || !banner.some(({ span, evidence }) => contains(span, interval.range) &&
                    evidence.some(entry => entry.text === text && entry.ranges.some(range => contains(range, interval.range))))) return false;
                const key = JSON.stringify(interval.range);
                const reading = readings.get(key) ?? { range: interval.range, values: [] };
                reading.values.push(...aqi.split(/[–-]/u).map(Number));
                readings.set(key, reading);
                return true;
            });
        });
        if (!readings.size) continue;
        const labels = [...readings.values()].map(({ range, values }) => {
            const min = Math.min(...values), max = Math.max(...values);
            return `${compactTimeRange(range)} AQI ${min === max ? min : `${min}–${max}`}`;
        });
        edits.set(slot, { reasons: reasons.filter(reason => reason !== '—'), labels });
    }
    return edits;
}

function opportunityTable(group: UnifiedWindowSlot[], label: string, { periods, airAdvisories, describeSlot }: ScheduleOptions) {
    const rows = aggregateScheduleGroups(group, describeSlot).map(({ title, rating, badge, slots }) => {
        const first = slots[0].windows[0];
        const tone = first.qualification === 'blocked' ? 'risk' : first.qualification === 'unknown' ? 'muted' : 'warn';
        // An explicitly written range can share a displayed template with a range formed by merging hours.
        const reasons = slots.map(slot => airAdvisories?.get(slot)?.reasons ?? slot.reasons);
        const reason = mergedReason(reasons.flat()) ||
            [...new Set(reasons.map(mergedReason).filter(Boolean))].join(' ');
        const annotations = new Map<string, Set<LightPeriod>>();
        for (const slot of slots) {
            for (const label of airAdvisories?.get(slot)?.labels ?? []) {
                const matching = annotations.get(label) ?? new Set<LightPeriod>();
                for (const period of overlappingPeriods(slot.range, periods ?? [])) matching.add(period);
                annotations.set(label, matching);
            }
        }
        const riskTags = [...annotations].map(([label, matching]) =>
            `<span class="schedule-reason-risk" data-schedule-risk-periods="${[...matching].join(' ')}"><span aria-hidden="true">· </span>${e(label)}</span>`).join(' ');
        return `<tr data-opportunity-row data-window-genre="${first.genre}"${slots.length === 1 ? ' data-single-slot' : ''}>
<th scope="row"><strong>${e(title)}</strong>${rating ? `<small class="schedule-rating">${e(rating)}</small>` : ''}${badge ? statePill(badge, tone) : ''}</th>
<td class="schedule-slots-cell"><div class="schedule-slot-list">${slots.map(slot => scheduleChip(slot, title, periods)).join('')}</div></td>
<td class="schedule-reason">${e(reason)}${reason && riskTags ? ' ' : ''}${riskTags}</td></tr>`;
    }).join('');
    return `<table class="window-schedule-table" aria-label="${e(label)}">
<thead><tr><th scope="col">机会</th><th scope="col">时段</th><th scope="col">取舍说明</th></tr></thead>
<tbody>${rows}</tbody></table>`;
}

function scheduleTable(slots: UnifiedWindowSlot[], label: string, options: ScheduleOptions) {
    const tables = options.periods ? genres.map(genre => {
        const group = slots.filter(slot => slot.genre === genre);
        return group.length ? `<div class="schedule-genre-group" data-window-genre="${genre}"><h4 class="schedule-genre-heading"><span class="schedule-genre" data-genre="${genre}">${genreNames[genre]}</span><small>${group.length} 段</small></h4>${opportunityTable(group, `${label} · ${genreNames[genre]}`, options)}</div>` : '';
    }).join('') : opportunityTable(slots, label, options);
    const empty = options.periods ? '<p class="note timeline-filter-empty" data-timeline-filter-empty hidden>本组暂无符合所选题材与光影时段的记录。 <button type="button" class="timeline-reset" data-timeline-reset>重置筛选</button></p>' : '';
    return `<div class="window-schedule">${tables}${empty}</div>`;
}

function scheduleGroups(grouped: UnifiedWindowSlot[], options: ScheduleOptions = {}) {
    const active = grouped.filter(group => group.status !== 'past');
    const past = grouped.filter(group => group.status === 'past');
    const pastCount = past.reduce((count, group) => count + group.windows.length, 0);
    return {
        active: active.length ? scheduleTable(active, '进行中与未开始', options) : '',
        past: past.length ? scheduleTable(past, '今日已结束', options) : '',
        pastCount: `共 ${past.length} 段${past.length < pastCount ? `（合并自 ${pastCount} 个子段）` : ''}`,
    };
}

function pastScheduleDisclosure(content: string, count: string) {
    return content ? `<details class="timeline-past-group"><summary>今日已结束 <small>${e(count)}</small></summary>${content}</details>` : '';
}

function windowPills(window: Window, status = windowStatusPill(window)) {
    const badge = qualificationBadge(window.qualification);
    return status + (badge ? statePill(badge, window.qualification === 'blocked' ? 'risk' : 'muted') : '') +
        (window.short && window.qualification !== 'blocked' ? statePill('短时机会', 'warn') : '');
}

function windowSegmentTable(count: number, headers: string[], rows: string, sourceCount = count) {
    const table = detailTable('包含子时段', headers, rows);
    const provenance = count < sourceCount ? `共 ${count} 段（归并自 ${sourceCount} 个子时段）` : '';
    if (count <= 5) return (provenance ? paragraph(provenance, 'detail-segments-summary') : '') + table;
    const label = provenance ? `分段变化明细 · ${provenance}` : `全部 ${count} 个子时段明细`;
    return disclosure('detail-segments-disclosure',
        `<span class="disclosure-closed">展开${e(label)}</span><span class="disclosure-open">收起${e(label)}</span>`, table);
}

function changedSegmentsHtml(windows: Window[], reasons: string[], segmentAttributes: (range: TimeRange) => string,
    segmentCues: (range: TimeRange) => string) {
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
    const rows = segments.map(({ window, range: segment, reason }) => {
        const status = segment.end === window.range.end ? undefined : mergedStatusPill(window, segment);
        return `<tr${segmentAttributes(segment)}><th scope="row"><time>${e(range(segment))}</time></th><td><div class="detail-status">${windowPills(window, status)}</div></td><td>${e(reason)}${segmentCues(segment)}</td></tr>`;
    }).join('');
    return windowSegmentTable(segments.length, ['时段', '状态', '取舍说明'], rows, windows.length);
}

function structuredSegmentsHtml(segments: Window['segments'], segmentAttributes: (range: TimeRange) => string,
    segmentCues: (range: TimeRange) => string) {
    if (!segments || segments.length < 2) return '';
    const rows = segments.map(segment => {
        const change = segment.change === 'changing' ? '光线变化中' : segment.change === 'steady' ? '光线平稳' : '光线变化未知';
        const note = [transparencyLabel(segment.transparency), change].join(' · ');
        const light = [lightPhases[segment.phase], lightCharacterLabel(segment.directDiffuse), contrastLabel(segment.contrast)].join(' · ');
        return `<tr${segmentAttributes(segment.range)}><th scope="row"><time>${e(range(segment.range))}</time></th><td>${e(light)}</td><td>${e(level(segment.level))}</td><td>${e(note)}${segmentCues(segment.range)}</td></tr>`;
    }).join('');
    return windowSegmentTable(segments.length, ['时段', '光线阶段与光质', '条件评级', '变化说明'], rows);
}

function windowDetailHtml(journal: ReadableJournal, windows: Window[], full: Window['range']) {
    const body = journal.body, first = windows[0], merged = windows.length > 1;
    const opportunitiesInWindow = opportunities(body).filter(opportunity => windows.some(window => window.opportunityId === opportunity.id));
    const remaining = merged ? mergedRemainingRange(first, full) : first.status === 'ongoing' ? first.remainingRange : null;
    const intervals = slotRisks(body, windows);
    const readReason = scheduleReasonReader(body);
    const reason = mergedReason(windows.map(window => readReason(window, false)));
    const legacyRisks = windowRiskEvidence(body, windows);
    const coveredByRisk = decisionReasonCoverage('', legacyRisks.flatMap(item => item.notes));
    const blocking = first.qualification === 'blocked' || intervals.some(interval => interval.blocking);
    const lead = blocking ? '暂停这段时间的户外拍摄。' : coveredByRisk(reason) ? '' : reason;
    const takeaway = lead && lead !== '—' ? paragraph(lead, 'detail-window-lead') : '';
    const riskItem = (blocking: boolean, interval: TimeRange, text: string) =>
        `<p class="detail-risk-item"><strong>${blocking ? '天气风险阻断' : '户外健康提示'}</strong> · <time>${e(range(interval))}</time> <span>${e(text)}</span></p>`;
    const riskItems = intervals.flatMap(interval => {
        const text = slotRiskText(interval);
        return text ? [riskItem(interval.blocking, interval.range, text)] : [];
    });
    if (blocking && !intervals.some(interval => interval.blocking && slotRiskText(interval))) {
        riskItems.unshift(riskItem(true, full, '这期记录缺少具体阻断原因。'));
    }
    const riskSummary = riskItems.length ? detailRiskListHtml(riskItems) : detailRiskAlertHtml(legacyRisks, [full]);
    const { levelMin, levelMax } = windowLevels(windows);
    const modelRating = merged && opportunitiesInWindow.length ? summarizeOpportunityRatings(opportunitiesInWindow)
        .map(({ title, rating }) => `${title} · 光影条件 ${rating}`).join('；') :
        `光影条件 ${ratingRange(levelMin, levelMax)}`;
    const meta = `<div class="detail-window-meta">
<div class="detail-status">${windowPills(first, merged ? mergedStatusPill(first, full) : undefined)}</div>
<span class="detail-window-model">${e(genreNames[first.genre])} · ${e(modelRating)}</span>
${merged ? `<span>共合并 ${windows.length} 个连续子时段</span>` : ''}
${remaining && Date.parse(remaining.start) !== Date.parse(full.start) ? `<span>余下时段 ${e(range(remaining))}</span>` : ''}
</div>`;
    const astronomy = slotAstronomy(windows, full);
    const strip = slotTimelineHtml(full, first.qualification, intervals, astronomy, remaining?.start);
    const hours = slotHours(journal.weather, full);
    const light = body.lightSequence.filter(component => rangesOverlap(component.range, full)).sort(chronological);
    const night = isNightOnly(light);
    const dataNote = detailDataNoteHtml([
        ...opportunitiesInWindow.flatMap(item => filterRadiationPairingNote(item.unknowns, night)),
        ...(first.segments ?? []).flatMap(segment => filterRadiationPairingNote(segment.unknowns, night || segment.phase === 'night')),
    ]);
    const conditions = `<dl class="detail-kpi-grid">${definitionRows(slotConditions(hours, light, intervals))}</dl>`;
    const solar = astronomy.map(item => `<span>${item.phase === 'golden' ? '黄金' : '蓝调'} <time>${e(range(item.range))}</time></span>`);
    const solarRow = solar.length ? `<dl class="detail-window-solar"><dt>天文交叠</dt><dd>${solar.join('；')}</dd></dl>` : '';
    const segmentAttributes = (segment: TimeRange) => containsTime(segment, remaining?.start) ? ' aria-current="time"' : '';
    const segmentCues = (segment: TimeRange) => slotSegmentCues(segment, hours, intervals);
    const segments = merged ? changedSegmentsHtml(windows, windows.map(window => readReason(window)), segmentAttributes, segmentCues) :
        structuredSegmentsHtml(first.segments, segmentAttributes, segmentCues);
    const footer = `<div class="detail-window-actions"><a class="paper-action" href="#static-hours" data-detail="hours" data-hour="${e(time(full.start).slice(0, 2))}">查看逐时气象明细 →</a></div>`;
    return detailShellHtml(windowName(body, first), journalIdentity(journal), [
        { id: 'overview', label: '时段概览', hideHeading: true, content: meta + takeaway + riskSummary + strip },
        { id: 'conditions', label: '该时段气象与光线', content: conditions + solarRow },
        { id: 'segments', label: '包含子时段', content: segments },
    ], { shellClass: 'detail-window-sheet', showToc: false, footer, dataNote, titleRange: range(full) });
}

function updatedWindowHtml(journal: ReadableJournal) {
    return journalTimelineDetailHtml(journal, '该时段已更新', paragraph('新一期已重新安排拍摄时段。', 'note'));
}

export function journalWindowHtml(journal: ReadableJournal, id: string) {
    const window = journal.body.timeline.windows.find(w => w.id === id);
    return window ? windowDetailHtml(journal, [window], window.range) : updatedWindowHtml(journal);
}

export function journalWindowGroupHtml(journal: ReadableJournal, ids: string[]) {
    const wanted = new Set(ids);
    const windows = journal.body.timeline.windows.filter(w => wanted.has(w.id)).sort(chronological);
    if (!windows.length || windows.some(window => window.qualification !== windows[0].qualification)) return updatedWindowHtml(journal);
    if (windows.length === 1) return journalWindowHtml(journal, windows[0].id);
    return windowDetailHtml(journal, windows, { start: windows[0].range.start, end: windows.at(-1)!.range.end });
}

export function journalStaticWindowsHtml(journal: ReadableJournal) {
    const body = journal.body;
    const slots = buildUnifiedWindowSlots(body);
    const sections = slots.map(slot =>
        `<section id="static-${e(slot.detailKey)}">${windowDetailHtml(journal, slot.windows, slot.range)}</section>`);
    const anchors = new Set(slots.map(slot => slot.detailKey));
    for (const window of body.timeline.windows) {
        if (!anchors.has('window-' + window.id)) sections.push(
            `<section id="static-window-${e(window.id)}">${windowDetailHtml(journal, [window], window.range)}</section>`);
    }
    return sections.join('');
}

export function journalTimelineDetailHtml(journal: ReadableJournal, title = '全天拍摄时段', notice = '') {
    const body = journal.body, windows = body.timeline.windows;
    const events = journal.observer.solar;
    const periods = timelineLightPeriods(journal.localDate, events);
    const slots = buildUnifiedWindowSlots(body);
    const banner = summarizeDecisionReasons([], [], {
        fullRanges: windows.map(window => window.range), risks: windowRiskEvidence(body, windows),
    }).risks;
    const groups = scheduleGroups(slots, { periods, airAdvisories: scheduleAirAdvisories(body, slots, banner) });
    const memberships = slots.map(slot => overlappingPeriods(slot.range, periods));
    const overlapHint = memberships.some(keys => keys.length > 1) ? '跨时段窗口计入各对应光影时段' : '';
    const filters = slots.length ? `<div class="timeline-filter-bar"><div class="timeline-primary-filters"><div class="timeline-filters" role="group" aria-label="按题材筛选时段">
${(['all', ...genres] as const).map(genre => {
        const count = genre === 'all' ? slots.length : slots.filter(slot => slot.genre === genre).length;
        const label = genre === 'all' ? '全部' : `<span class="schedule-genre" data-genre="${genre}">${genreNames[genre]}</span>`;
        return `<button type="button" data-timeline-genre="${genre}" aria-pressed="${genre === 'all'}">${label} <small>(${count})</small></button>`;
    }).join('')}</div><button type="button" class="timeline-reset" data-timeline-reset data-timeline-toolbar-reset aria-label="重置筛选" hidden>重置</button></div>
<div class="timeline-period-filters" role="group" aria-label="按光影时段筛选"${overlapHint ? ' aria-describedby="timeline-overlap-hint"' : ''}>
<button type="button" data-timeline-period="all" aria-pressed="true">全天 <small>(${slots.length})</small></button>
${periods.map(({ key, label, hint }) => `<button type="button" data-timeline-period="${key}" aria-pressed="false">${label} <small>${hint} (${memberships.filter(keys => keys.includes(key)).length})</small></button>`).join('')}</div>
<span class="sr-only" role="status" aria-live="polite" aria-atomic="true" data-timeline-filter-status>共 ${slots.length} 段拍摄记录。</span></div>` : '';
    const clock = (instant: string | null) => time(Number.isFinite(Date.parse(instant ?? '')) ? instant : null);
    const headerMeta = `<p class="note timeline-header-meta"><span>日出 ${e(clock(events.sunrise))}</span><span>日落 ${e(clock(events.sunset))}</span><strong>共 ${slots.length} 段</strong>${overlapHint ? `<span id="timeline-overlap-hint" class="timeline-overlap-hint">${overlapHint}</span>` : ''}</p>`;
    const status = !groups.active && groups.past ? paragraph(emptyWindowStatus(journal, 'schedule'), 'note timeline-schedule-status') : '';
    const topNotice = notice + detailRiskSummaryHtml(banner) + status;
    const dataNote = slots.length ? detailDataNoteHtml(opportunityDataNotes(body, opportunities(body), windows)) : '';
    return detailShellHtml(title, journalIdentity(journal), [
        { id: 'active', label: '进行中与未开始', content: groups.active },
        { id: 'past', label: '今日已结束', hideHeading: Boolean(groups.active), headingNote: groups.pastCount,
            content: groups.active ? pastScheduleDisclosure(groups.past, groups.pastCount) : groups.past },
        { id: 'empty', label: '拍摄时段', hideHeading: true, content: slots.length ? '' : paragraph('当天缺少可评价的拍摄时段。', 'note') },
    ], { stickyHeader: filters, shellClass: 'timeline-detail-sheet', showToc: false, headerMeta, topNotice, dataNote });
}

export function journalAdviceHtml(journal: ReadableJournal, genre: Genre) {
    const body = journal.body, item = body.genres.find(g => g.genre === genre)!;
    const windows = body.timeline.windows.filter(w => w.genre === genre);
    const slots = buildUnifiedWindowSlots(body, windows);
    const windowOpportunityIds = new Set(windows.map(window => window.opportunityId));
    const matched = item.goals.flatMap(goal => goal.opportunities).filter(opportunity => windowOpportunityIds.has(opportunity.id));
    const ratings = new Map(matched.map(opportunity => [opportunity.id, opportunity.level]));
    const periods = timelineLightPeriods(journal.localDate, journal.observer.solar);
    const slotPeriods = new Map(slots.map(slot => [slot, overlappingPeriods(slot.range, periods)[0]]));
    const titlePeriods = new Map<string, Set<LightPeriod | undefined>>();
    for (const slot of slots) {
        const seen = titlePeriods.get(slot.title) ?? new Set();
        seen.add(slotPeriods.get(slot));
        titlePeriods.set(slot.title, seen);
    }
    const periodNames = { morning: '清晨', daytime: '日间', evening: '傍晚' };
    const banner = summarizeDecisionReasons([], [], {
        fullRanges: windows.map(window => window.range), risks: windowRiskEvidence(body, windows),
    }).risks;
    const groups = scheduleGroups(slots, {
        airAdvisories: scheduleAirAdvisories(body, slots, banner),
        describeSlot: slot => {
            const period = slotPeriods.get(slot);
            const title = period && titlePeriods.get(slot.title)!.size > 1 ? `${periodNames[period]} · ${slot.title}` : slot.title;
            const values = slot.windows.map(window => {
                const rating = ratings.get(window.opportunityId);
                return rating === undefined ? window.level : rating;
            })
            .filter(value => value !== null);
            const rating = values.length ? conditionRating(Math.min(...values), Math.max(...values)) : '资料不足';
            return { title, rating };
        },
    });
    const { label, tone } = genreDisplayState(item, windows);
    const schedule = groups.active
        ? (label === '今日已结束' ? '' : statePill(label, tone)) + groups.active + pastScheduleDisclosure(groups.past, groups.pastCount)
        : groups.past ? paragraph(`今日 ${slots.length} 段拍摄时段均已结束。`, 'note') + groups.past
            : paragraph('当天缺少可评价的拍摄时段。', 'note');
    const representedGoals = new Set(slots.map(slot => slot.goal));
    const unmatched = item.goals.filter(goal => !representedGoals.has(goal.goal) &&
        !goal.opportunities.some(opportunity => windowOpportunityIds.has(opportunity.id)))
        .flatMap(goal => goal.opportunities.length ? summarizeOpportunityRatings(goal.opportunities, conditionRating)
            : [{ title: PHOTOGRAPHY_GOALS[goal.goal].title, rating: '资料不足' }]);
    const otherGoals = unmatched.length ? `<div class="schedule-other-goals"><h4>其他评估目标</h4><ul>${unmatched.map(({ title, rating }) =>
        `<li>${e(title)} <small class="schedule-rating">${e(rating)}</small></li>`).join('')}</ul></div>` : '';
    const references = [...(body.editorial?.chapters[genre]?.knowledgeKeys ?? []),
        ...(body.editorial?.frontPage.knowledgeKeys ?? []).filter(key => body.knowledge.some(k => k.key === key && k.genre === genre))];
    const dataNote = detailDataNoteHtml(opportunityDataNotes(body, matched, windows));
    return `<section class="advice-detail" data-advice-genre="${genre}" data-advice-origin="${e(body.mode)}">${detailShellHtml(`${genreNames[genre]} · 气象依据与参考知识`, journalIdentity(journal), [
        { id: 'windows', label: '相关时段', content: schedule + otherGoals },
        { id: 'knowledge', label: '参考知识', content: knowledgeHtml(body, references) || paragraph('本题材暂无引用条目。') },
    ], { topNotice: detailRiskSummaryHtml(banner), dataNote })}</section>`;
}

export function journalLightHtml(journal: ReadableJournal) {
    const body = journal.body;
    const fullRanges = body.lightSequence.map(component => component.range);
    const topNotice = detailRiskAlertHtml(bodyRiskEvidence(body, fullRanges), fullRanges);
    const dataNote = detailDataNoteHtml(body.lightSequence.flatMap(component =>
        filterRadiationPairingNote(component.unknowns, component.phase === 'night')));
    return detailShellHtml('今天的光线与拍摄要点', journalIdentity(journal), [
        { id: 'stages', label: '全天光线变化', content: lightStageTableHtml(body, journal.projectedAt) },
        { id: 'radiation', label: '辐射与云层走势', content: lightRadiationChartSvg(journal) },
        { id: 'solar', label: '天文时刻', content: solarHtml(journal) },
        { id: 'knowledge', label: '参考知识', content: knowledgeHtml(body, body.editorial?.frontPage.knowledgeKeys ?? []) },
    ], { topNotice, dataNote });
}

function sunsetPeakReading(peak: NonNullable<Body['sunset']['peak']>) {
    const [start, end] = peak.azimuthRange;
    const midpoint = (start + (end < start ? end + 360 : end)) / 2;
    return `${time(peak.at)} · ${bearingName(midpoint)} ${start}–${end}° · 仰角 ${peak.elevationRange.join('–')}°`;
}

function sunsetWaitHtml(window: SunsetWindow, airRisks: readonly TimeRange[], primary = false, direction = '') {
    const live = window.status === 'ongoing' && window.qualification === 'eligible' && window.remainingRange;
    const span = live || window.range;
    const overlaps = mergeRanges(airRisks.flatMap(risk => {
        const overlap = intersection(span, risk);
        return overlap ? [overlap] : [];
    }));
    const fullOverlap = overlaps.length === 1 && Date.parse(overlaps[0].start) === Date.parse(span.start) &&
        Date.parse(overlaps[0].end) === Date.parse(span.end);
    const air = fullOverlap ? '该时段全程有空气质量提示' : overlaps.length ? `空气质量提示与 ${overlaps.map(range).join('、')} 重叠` : '';
    const minutes = Math.round(window.remainingMinutes);
    const duration = minutes < 60 ? `${minutes} 分钟` : `${Math.floor(minutes / 60)} 小时${minutes % 60 ? ` ${minutes % 60} 分钟` : ''}`;
    const waiting = { worthwhile: '光影值得等待', nearby: '适合就近观察', none: '暂无等待机会', unknown: '等待价值未知', blocked: '天气风险阻断' };
    const status = window.status === 'past' ? windowStatusNames.past : qualificationBadge(window.qualification) ?? windowStatusNames[window.status];
    const title = live ? `剩余 ${range(span)}，${duration}` : range(span);
    const judgment = window.status === 'past' || window.qualification !== 'eligible' ? '' : waiting[window.waitingValue];
    const levels = [`全段着色 ${level(window.level)}`];
    if (live && window.remainingLevel !== null) levels.push(`余下时段 ${level(window.remainingLevel)}`);
    if (live) levels.unshift(`完整窗口 ${range(window.range)}`);
    const blockers = [...new Set(window.blockers.map(note => humanizeDiagnostic(note.trim()).replace(/[。！？!?\s]+$/u, '')).filter(Boolean))];
    return `<article class="sunset-wait${primary ? ' sunset-wait-primary' : ''}">
<h4><time>${e(title)}</time> ${statePill(status, live ? 'good' : window.qualification === 'blocked' && window.status !== 'past' ? 'risk' : 'muted')}</h4>
${judgment || air ? `<p class="sunset-wait-judgment">${judgment ? `<strong>${e(judgment)}</strong>` : ''}${air ? `<span>${e(air)}</span>` : ''}</p>` : ''}
${direction ? paragraph(direction, 'sunset-wait-direction') : ''}
${blockers.length ? paragraph(`${blockers.join('。')}。`, 'note') : ''}
${paragraph(levels.join(' · '), 'note')}</article>`;
}

export function journalSunsetHtml(journal: ReadableJournal, interactive = true) {
    const { solar } = journal.observer;
    const sunsetAzimuth = solar.sunset ? calculateSolarPosition(solar.sunset, journal.location).azimuth : null;
    const body = journal.body, s = body.sunset, model = journal.modelDetails.sunset;
    const candidates = s.selection.state === 'available' || s.selection.state === 'nearby' ? recommendedSunsetWindows(s) : [];
    const [primary, ...otherWindows] = candidates;
    const primarySpan = primary && (primary.remainingRange ?? primary.range);
    const peakInPrimary = primarySpan && s.peak && containsTime(primarySpan, s.peak.at);
    const primaryExtent = primary?.remainingExtent.sectors.length ? primary.remainingExtent : primary?.extent;
    const primaryDirection = directionLabel(primaryExtent?.sectors ?? []);
    const peakReading = s.peak ? sunsetPeakReading(s.peak) : '';
    const candidateIds = new Set(candidates.map(window => window.id));
    const records = s.windows.filter(window => !candidateIds.has(window.id)).sort(chronological);
    const scope = [...s.evaluationRanges, ...s.windows.map(window => window.range)];
    const periodRisks = body.risks.filter(risk => scope.some(span => rangesOverlap(span, risk)));
    const airRisks = periodRisks.filter(risk => risk.code === 'air-quality');
    const risks = [
        ...s.windows.flatMap(window => window.blockers.map(text => ({ range: window.range, notes: [text] }))),
        ...(model?.sequence ?? []).filter(frame => frame.blockers.length && scope.some(span => rangesOverlap(span, frame.range)))
            .map(frame => ({ range: frame.range, notes: frame.blockers })),
        ...periodRisks.map(risk => ({ range: { start: risk.start, end: risk.end }, notes: [risk.message] })),
    ];
    // Preserve the original risk spans even when one matches an entire window.
    const topNotice = detailRiskAlertHtml(risks, []);
    const dataNote = detailDataNoteHtml(model?.sequence.length ? model.sequence.flatMap(frame => frame.unknowns) : model?.unknowns ?? []);
    const missingData = s.selection.state === 'unknown';
    const emptyLead = {
        available: '暂无可等的晚霞时段', nearby: '暂无可等的晚霞时段', 'no-opportunity': '暂无等待机会',
        unknown: '晚霞判断资料不足', blocked: '天气风险阻断', past: '今日评价时段已过',
    }[s.selection.state];
    const lead = primary ? sunsetWaitHtml(primary, airRisks, true,
        peakInPrimary ? `局部峰值 ${peakReading}` : primaryDirection ? `留意${primaryDirection}天空` : '') :
        paragraph(emptyLead, 'sunset-empty-lead') + (missingData &&
            s.windows.some(window => window.qualification === 'unknown') ? paragraph('气象风险资料不足。', 'note') : '') +
            (missingData ? dataNote : '');
    const windows = lead + otherWindows.sort(chronological).map(window => sunsetWaitHtml(window, airRisks)).join('');
    const kpis = [
        ['评价时段', s.evaluationRanges.map(range).join('、') || '未知'],
        ['整体着色等级', level(s.overall.level)],
        ['累计着色时长', s.overall.level === null ? '未知' : `${s.overall.activeMinutes} 分钟`],
        ['模型资料覆盖', scope.length ? `${Math.round(s.overall.coverageFraction * 100)}%` : '未知', '评价时段内具备完整光路资料的天空面积，按时长加权。'],
        ['累计着色范围', s.overall.level === null ? '未知' : `${(s.overall.extent.skyFraction * 100).toFixed(1)}%`, '评价时段内曾达到着色阈值的天空范围。'],
    ];
    const diagrams = `<figure class="detail-sunset-diagram">
<figcaption>${s.peak ? `<strong class="sunset-sector-key">评价时段局部峰值</strong> · ${e(peakReading)} · ${e(level(s.peak.level))}` : '局部峰值方向与仰角未知'}</figcaption>
<div class="sunset-instruments"><div class="sunset-bearing">${sunsetCompassSvg(s, solar, sunsetAzimuth)}
<p><strong class="sunset-ray-key">日落方位</strong> · ${sunsetAzimuth === null ? '未知' : `${time(solar.sunset)} · ${roundSunsetBearing(sunsetAzimuth)}°`}</p></div>
${s.peak ? sunsetElevationHtml(s.peak) : ''}</div></figure>`;
    const metrics = `<dl class="detail-kpi-grid">${kpis.map(([label, value, extra]) =>
        `<div><dt>${label}</dt><dd><strong>${e(value)}</strong>${extra ? `<small>${e(extra)}</small>` : ''}</dd></div>`).join('')}</dl>`;
    const windowRecords = records.length ? `<div class="sunset-window-records"><h4>时段记录</h4>${records.map(window => sunsetWaitHtml(window, airRisks)).join('')}</div>` : '';
    return detailShellHtml('晚霞观察', journalIdentity(journal), [
        { id: 'summary', label: '观察结论', content: windows },
        { id: 'basis', label: '方向与依据', content: diagrams + metrics + windowRecords },
        { id: 'heatmap', label: '方向与时间变化', content: sunsetHeatmapHtml(model?.sequence ?? [], model?.parameters.levelThresholds, interactive) },
    ], { shellClass: 'sunset-detail-sheet', topNotice, dataNote: missingData ? '' : dataNote });
}

type SourcesSections = { providers: string; dataNote: string; credits: string };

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
function observerComparisons(observer: Observer, sources: ReadableJournal['weather']['sources']) {
    const seriesById = new Map(observer.series.map(series => [series.id, series]));
    const sourcesById = new Map(sources.map(source => [source.id, source]));
    const sourceLabel = (series: Observer['series'][number] | undefined) => {
        if (!series) return '来源未提供';
        const { sourceId, model, provider } = series;
        const source = sourcesById.get(`${sourceId}:${model}`) ?? sourcesById.get(sourceId);
        return sourceRole(source ?? { id: sourceId, kind: 'forecast', provider });
    };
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
    return [...groups.values()].map(({ peak, count }) => {
        const [left, right] = peak.evidenceIds.map(id => seriesById.get(id));
        const field = evidenceFieldName(peak.field, left?.pressureHpa);
        const sourceNames = [sourceLabel(left), sourceLabel(right)].join(' 与 ');
        const when = peak.validRange ? range(peak.validRange) : time(peak.validTime);
        const amount = Number(peak.difference.toPrecision(4));
        const unit = left?.unit && left.unit !== '1' ? ` ${left.unit}` : '';
        const status = peak.diverged ? '显著分歧' : '分歧阈值未设定';
        const upstreamNames = peak.commonUpstream.map(id => id.replace(/[-_]+/g, ' ').toUpperCase());
        const lineage = !peak.independent && upstreamNames.length ? ` · 共同上游 ${upstreamNames.join('、')}` : '';
        const text = `${field} · ${sourceNames}：${status} ${count} 次 · 最大差值 ${amount}${unit}（${when}）${lineage}`;
        return { diverged: peak.diverged === true, text };
    });
}

function sourcesIdentity({ location, localDate }: ReadableJournal) {
    const path = [...location.administrativePath, location.name].map(part => part.trim()).filter(Boolean);
    const placeStem = (part: string) => part.replace(/(?:自治县|市|县|区)$/u, '');
    const place = [...new Set(path.map(part => path.find(other => other !== part && placeStem(other) === part) ?? part))];
    return `${place.join(' / ')} · ${localDate} · 北京时间`;
}

const sourceWeatherStates = { ready: '数据可用', partial: '部分数据可用', stale: '使用旧数据', unavailable: '气象数据不可用' };

export function journalSourcesHtml(journal: ReadableJournal, sections: SourcesSections) {
    const { weather, edition, localDate } = journal;
    const diagnostics = humanizeDiagnostics([...journal.invalidationReasons, ...journal.body.unknowns, ...weather.warnings]);
    const gaps = diagnostics.filter(text => !isTechnicalDiagnostic(text)).map(text => {
        const impacted = /光路|高空|气溶胶/u.test(text) ? '晚霞观察' : /光线|辐射|直射|散射/u.test(text) ? '今日光线'
            : /云量|云层|预报覆盖|能见度/u.test(text) ? '天气与云量' : '';
        return `<li>${e(text)}${impacted ? ` <small>影响：${impacted}</small>` : ''}</li>`;
    });
    const ranges = anomalyRanges(journal);
    const comparisons = observerComparisons(journal.observer, weather.sources);
    const normal = weather.sources.filter(source => source.status === 'ok').length;
    const total = weather.sources.length;
    let old = 0, missingOrConflicting = 0;
    for (const row of groupedAnomalyRows(ranges)) {
        if (row.state === 'stale') old += row.spans.length;
        else missingOrConflicting += row.spans.length;
    }
    const disagreements = comparisons.filter(item => item.diverged).length;
    const unchecked = comparisons.length - disagreements;
    const state = weather.state === 'ready' && (normal < total || ranges.length || disagreements) ? 'partial' : weather.state;
    const health = [
        sourceWeatherStates[state],
        total === 0 ? '0 项来源记录' : `${normal === total ? total : `${normal}/${total}`} 项来源正常`,
        missingOrConflicting ? `${missingOrConflicting} 段小时数据缺失或分歧` : disagreements ? '' : '逐小时无缺失或分歧',
        old ? `${old} 段小时数据为旧数据` : '',
        disagreements ? `${disagreements} 组来源有显著分歧` : '',
        unchecked ? `${unchecked} 组来源比较未设分歧阈值` : '',
        gaps.length ? `${gaps.length} 条数据说明` : '',
    ].filter(Boolean).join(' · ');
    const version = edition ? `${editionSlotScheduleLabel(edition.slot)} · 第 ${edition.edition} 期`
        : `天气与摄影数据版（${journal.editorialDisabled ? 'AI 专栏已停用' : '纯数据版，待 08:00 / 14:00 出正式刊'}）`;
    const rows: [string, string][] = [
        ['数据状态', health],
        ['当前版本', version + (journal.backgroundUpdating ? ' · 后台正在检查或更新' : '')],
        ['内容生成', journal.contentGeneratedAt || edition ? compactStamp(journal.contentGeneratedAt, localDate) : '暂无 AI 专栏生成（纯数据版）'],
        ['天气检查', compactStamp(journal.weatherCheckedAt, localDate)],
    ];
    return `<article class="sources-sheet journal-sources">${detailShellHtml('数据与出处', sourcesIdentity(journal), [
        { id: 'edition', label: '期次与时间', content: `<dl class="sources-facts detail-edition-grid">${definitionRows(rows)}</dl>` },
        { id: 'providers', label: '来源状态', action: '<button type="button" class="paper-action" data-source-table>查看逐小时数据与指标依据 →</button>', content: sections.providers },
        { id: 'gaps', label: '缺失与分歧', content: (gaps.length ? `<ul class="source-gap-list">${gaps.join('')}</ul>` : '') +
            (comparisons.length ? '<h4>来源比较</h4>' + notes(comparisons.map(item => item.text)) : '') + sections.dataNote + anomaliesHtml(journal, ranges) },
        { id: 'credits', label: '署名与使用许可', content: sections.credits },
    ])}</article>`;
}
function chapterSections(genre: Genre, chapter: GenreColumn) {
    return chapter.sections.map((section, i) => `<section class="journal-manual-part">${heading(section.heading)}${section.paragraphs.map((p, j) => `<p data-copy-id="${genre}:section-${i}-${j}">${e(p)}</p>`).join('')}</section>`).join('');
}

// Authored handbook diagrams are independent of journal weather data.
const diagramArt = {
      horizon:'<path d="M15 143H355M20 151H350M40 143V116H72V143M260 143V102H284V143"/><path d="M40 143Q185-45 330 143" stroke-dasharray="4 5" opacity=".4"/><path d="M192 65H273M214 50H300M78 82H146" stroke="#943b2d" stroke-width="6" stroke-linecap="round"/><circle cx="301" cy="115" r="15" fill="#d7b33e"/><path d="M285 126L193 145M283 116L100 132" stroke="#943b2d" stroke-dasharray="4 4"/><text x="19" y="175">东</text><text x="319" y="175">西 · 日落</text><text x="126" y="25">本地云层 ≠ 远方光路</text>',
      portrait:'<circle cx="183" cy="78" r="28"/><path d="M183 106V148M183 121L145 144M183 121L217 144M169 148L157 171M193 148L204 171"/><circle cx="303" cy="43" r="20" fill="#d7b33e"/><path d="M279 61L211 88M271 44L211 65M284 76L219 112" stroke="#943b2d" stroke-dasharray="5 4"/><path d="M57 41L91 148H126L91 41Z" fill="#27251f" opacity=".12"/><text x="24" y="24">开放阴影 · 柔光备选</text><text x="226" y="174">太阳可见时再用侧逆光</text>',
      street:'<path d="M28 20V150H345M64 20V118H131V20M181 20V90H235V20M290 20V125H333V20"/><path d="M131 118L216 164H162L64 118M235 90L340 144H301L181 90" fill="#27251f" opacity=".15"/><circle cx="172" cy="104" r="9"/><path d="M172 113V139M172 120L159 130M172 120L187 129M172 138L163 153M172 138L183 153"/><path d="M41 171L308 171" stroke="#943b2d" stroke-dasharray="4 5"/><text x="31" y="193">云隙直射出现时，等主体走入亮处</text>'
};
export function diagramHtml(genre: Genre) {
    const kind = genre === 'landscape' ? 'horizon' : genre;
    const caption = kind === 'horizon' ? '日落与云层的方向关系示意。'
        : kind === 'portrait' ? '受光关系示意。' : '街头投影与人物构图示意。';
    return `<figure class="diagram" data-diagram="${kind}"><svg viewBox="0 0 370 205" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><g>${diagramArt[kind]}</g><style>text{font:11px sans-serif;fill:#686355;stroke:none}</style></svg><figcaption>${caption}</figcaption></figure>`;
}

export function journalBookHtml(journal: ReadableJournal) {
    const body = journal.body;
    const slots = buildUnifiedWindowSlots(body);
    const identity = `${e(journal.localDate)} · ${journal.edition ? editionSlotLabel(journal.edition.slot) : '天气与摄影数据版'}`;
    return genres.map((genre, index) => {
        const item = body.genres.find(g => g.genre === genre)!;
        const name = genreNames[genre], chapter = body.editorial?.chapters[genre];
        const film = chapter?.film;
        const visual = `<div class="journal-manual-visual">${diagramHtml(genre)}</div>`;
        const opening = chapter ? candidateSummary(body, item, slots, true) + `<p class="chapter-lead" data-copy-id="${genre}:lead">${e(chapter.lead)}</p>` + visual
            : visual + `<section class="chapter-candidates">${heading('候选拍摄时段')}${candidateSummary(body, item, slots)}</section>`;
        const article = chapter && film ? chapterSections(genre, chapter) +
            `<section class="journal-film-card" data-copy-id="${genre}:film">${heading('胶片装填')}<div class="journal-film-row">${filmIllustrationHtml(film)}<div><strong>${e(filmLabel(film))}</strong>${paragraph(film.note)}</div></div></section>`
            : `<aside class="editorial-notice"><strong>${body.editorial ? '本篇待补印' : '天气与摄影数据版'}</strong>${paragraph(body.editorial ? '本期已出刊，题材专栏将单独补印。' : editorialNotice(journal))}</aside>`;
        return `<article class="spread journal-spread" data-genre="${index}" aria-label="${name}，今天怎么拍">
<section class="book-page">
<div class="page-running"><span>逐光 / 外拍手册</span><span>${identity}</span></div>
<div class="genre-heading"><h2>${name}</h2>${genreStateHtml(item, body)}</div>
<div class="journal-page-content">${opening}</div>
<div class="page-number"><span>${name} · 外拍专栏</span><span>${index * 2 + 1}</span></div>
</section>
<section class="book-page">
<div class="page-running"><span>外拍手册 / ${name}</span><span>${identity}</span></div>
<div class="journal-page-content">${article}</div>
<button type="button" class="paper-action journal-page-link" data-detail="advice-${genre}">查看本题材气象依据与参考知识 →</button>
<div class="page-number"><span>${name} · 外拍专栏</span><span>${index * 2 + 2}</span></div>
</section>
</article>`;
    }).join('');
}

export function journalStaticEditorialHtml(journal: ReadableJournal) {
    const body = journal.body, front = body.editorial?.frontPage;
    const slots = buildUnifiedWindowSlots(body);
    const dispatch = front ? `<h2>${e(front.headline)}</h2>${heading('今日总编手记')}${front.paragraphs.map(p => paragraph(p)).join('')}
<dl>${genres.map(genre => `<div><dt><a href="#static-chapter-${genre}">${genreNames[genre]}</a></dt><dd>${e(front.genreHighlights[genre])}</dd></div>`).join('')}</dl>` : dispatchPlaceholder(journal);
    return `<section id="static-dispatch">${dispatch}</section>` +
        genres.map(genre => {
            const chapter = body.editorial?.chapters[genre];
            return `<section id="static-chapter-${genre}"><h2>${genreNames[genre]} · 外拍手册</h2>${chapter ?
                paragraph(chapter.lead) + chapterSections(genre, chapter) + heading('胶片装填') + paragraph(filmLabel(chapter.film)) + paragraph(chapter.film.note)
                : paragraph(body.editorial ? '本篇待补印' : editorialNotice(journal)) + candidateSummary(body, body.genres.find(g => g.genre === genre)!, slots)}</section>`;
        }).join('');
}
export function journalDetailHtml(journal: ReadableJournal, kind: string): string | null {
    if (kind.startsWith('window-'))
        return journalWindowHtml(journal, kind.slice(7));
    if (kind.startsWith('windows-'))
        return journalWindowGroupHtml(journal, kind.slice(8).split(','));
    if (kind === 'timeline')
        return journalTimelineDetailHtml(journal);
    if (kind === 'overview')
        return journalLightHtml(journal);
    if (kind === 'sunset')
        return journalSunsetHtml(journal);
    const genre = bodyGenre(kind);
    return genre ? journalAdviceHtml(journal, genre) : null;
}
function bodyGenre(kind: string): Genre | undefined {
    return (['landscape', 'portrait', 'street'] as const).find(genre => kind === `advice-${genre}`);
}
