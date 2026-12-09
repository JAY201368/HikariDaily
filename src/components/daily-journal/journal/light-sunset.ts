/**
 * 文件作用：组织光线和晚霞阅读页，呈现太阳方向、主拍与守候时段、风险及模型依据。
 *
 * 模块调用关系：
 * - 上游调用方：editorial.ts 使用晚霞摘要，view.ts 分派和导出光线及晚霞详情。
 * - 下游依赖：content/interpret 提供等级与晚霞术语，domain/solar 提供天文时间，graphics 生成图表，detail-shell、format、html、window-detail 和 windows 组织证据与时段。
 */

import { bearingName } from '../../../content/interpret/levels';
import { PHYSICAL_SUNSET_WORDS } from '../../../content/interpret/sunset-words';
import { calculateSolarPosition } from '../../../domain/solar';
import type { ReadableJournal } from '../../../shared/journal-read';
import {
    type Body,
    bodyRiskEvidence,
    detailDataNoteHtml,
    detailRiskAlertHtml,
    detailShellHtml,
    filterRadiationPairingNote,
    journalIdentity,
    knowledgeHtml,
    level,
    rangesOverlap,
    statePill,
    type TimeRange,
} from './detail-shell';
import { humanizeDiagnostic, mergeRanges, qualificationBadge } from './format';
import {
    lightRadiationChartSvg,
    lightStageTableHtml,
    roundSunsetBearing,
    solarHtml,
    sunsetCompassSvg,
    sunsetElevationHtml,
    sunsetHeatmapHtml,
    windowStatusNames,
} from './graphics';
import { escapeHtml as e, paragraph, range, time } from './html';
import { containsTime, intersection } from './window-detail';
import { chronological } from './windows';

type SunsetWindow = Body['sunset']['windows'][number];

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

export function sunsetSummaryHtml(sunset: Body['sunset'], risks: Body['risks']) {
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
