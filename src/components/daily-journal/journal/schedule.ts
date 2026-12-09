/**
 * 文件作用：将摄影机会整理成全天时段与分段详情，呈现题材、进行状态、风险、光线和逐时条件。
 *
 * 模块调用关系：
 * - 上游调用方：advice.ts 与 editorial.ts 使用时段表和入口，view.ts 分派详情。
 * - 下游依赖：windows 汇集机会，window-detail 提取时段证据，detail-shell、graphics、format 和 html 负责展示，domain 的太阳和时间工具处理分段。
 */

import { genreNames, genres } from '../../../content/journal/genres';
import { calculateSolarEvents } from '../../../domain/solar';
import { shanghaiDate } from '../../../domain/time';
import type { ReadableJournal } from '../../../shared/journal-read';
import {
    type Body,
    definitionRows,
    detailDataNoteHtml,
    detailRiskAlertHtml,
    detailRiskListHtml,
    detailRiskSummaryHtml,
    detailShellHtml,
    disclosure,
    filterRadiationPairingNote,
    isNightOnly,
    journalIdentity,
    level,
    opportunityDataNotes,
    rangesOverlap,
    ratingRange,
    type RiskSummary,
    statePill,
    summarizeOpportunityRatings,
    type TimeRange,
    type Window,
    windowName,
    windowRiskEvidence,
} from './detail-shell';
import {
    compactTimeRange,
    contrastLabel,
    decisionReasonCoverage,
    humanizeDiagnostic,
    lightCharacterLabel,
    mergedReason,
    qualificationBadge,
    reasonTemplate,
    summarizeDecisionReasons,
    transparencyLabel,
} from './format';
import { detailTable, lightPhases, windowStatusNames } from './graphics';
import { escapeHtml as e, paragraph, range, time } from './html';
import {
    containsTime,
    slotAstronomy,
    slotConditions,
    slotHours,
    slotRisks,
    slotRiskText,
    slotSegmentCues,
    slotTimelineHtml,
} from './window-detail';
import {
    buildUnifiedWindowSlots,
    chronological,
    opportunities,
    scheduleReasonReader,
    type UnifiedWindowSlot,
    windowLevels,
} from './windows';

export function emptyWindowStatus(journal: ReadableJournal, surface: 'newspaper' | 'schedule' = 'newspaper') {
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

function windowStatusPill(window: Window, remainingMinutes = window.remainingMinutes) {
    const total = Math.round(remainingMinutes);
    const hours = Math.floor(total / 60), minutes = total % 60;
    const duration = hours ? `${hours} 小时${minutes ? ` ${minutes} 分` : ''}` : `${minutes} 分`;
    const tone = window.qualification === 'blocked' ? 'muted' :
        window.status === 'ongoing' ? 'good' : window.status === 'future' ? 'future' : 'muted';
    return statePill(window.status === 'ongoing' ? `进行中 · 剩 ${duration}` : windowStatusNames[window.status], tone);
}

export function windowOpen(slot: UnifiedWindowSlot, label: string, className: string, showTitle = false) {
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

export function scheduleAirAdvisories(body: Body, slots: UnifiedWindowSlot[], banner: RiskSummary) {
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

export function scheduleGroups(grouped: UnifiedWindowSlot[], options: ScheduleOptions = {}) {
    const active = grouped.filter(group => group.status !== 'past');
    const past = grouped.filter(group => group.status === 'past');
    const pastCount = past.reduce((count, group) => count + group.windows.length, 0);
    return {
        active: active.length ? scheduleTable(active, '进行中与未开始', options) : '',
        past: past.length ? scheduleTable(past, '今日已结束', options) : '',
        pastCount: `共 ${past.length} 段${past.length < pastCount ? `（合并自 ${pastCount} 个子段）` : ''}`,
    };
}

export function pastScheduleDisclosure(content: string, count: string) {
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
