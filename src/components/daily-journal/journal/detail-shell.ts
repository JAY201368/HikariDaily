/**
 * 文件作用：为日刊详情统一生成身份信息、目录和分区结构，并提供风险、资料缺失、评级和知识条目的展示工具。
 *
 * 模块调用关系：
 * - 上游调用方：advice、editorial、light-sunset、schedule、sources 和 view 复用。
 * - 下游依赖：shared/journal-read 与 journal-schedule 提供刊期和快照，content/journal/genres 提供题材命名，format、html 和 windows 格式化风险、时段及展示文字。
 */

import { genreNames } from '../../../content/journal/genres';
import type { SharedJournalRead } from '../../../shared/journal-read';
import { editionSlotLabel, scheduledEditionSlot } from '../../../shared/journal-schedule';
import {
    humanizeDiagnostic,
    humanizeDiagnostics,
    isBoilerplateDiagnostic,
    isTechnicalDiagnostic,
    isTelemetryDiagnostic,
    summarizeDecisionReasons,
} from './format';
import { escapeHtml as e, paragraph } from './html';
import { isDeterministicRiskNotice, opportunities } from './windows';

export type Body = NonNullable<SharedJournalRead['body']>;

export type Window = Body['timeline']['windows'][number];

export type TimeRange = Window['range'];

const levels = ['很低', '偏低', '一般', '较高', '很高'];

export const level = (value: number | null) => value === null ? '资料不足' : `${value} / 5 · ${levels[value - 1] ?? '模型判断'}`;

export const ratingRange = (min: number, max: number) => min === max ? level(min) : `${min}–${max} / 5 · ${levels[min - 1]}至${levels[max - 1]}`;

export const conditionRating = (min: number, max: number) => min === max ? `${levels[min - 1]} · ${min}/5`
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
        ? (journal.weatherOnly || scheduledEditionSlot(journal.projectedAt) === null ? '正在准备当地天气数据。'
            : journal.latest ? '当地天气已就绪，首期日刊正在准备。' : '正在准备当地天气与首期日刊。')
        : journal.status === 'updating' ? (journal.weatherOnly ? '正在更新当地天气数据。' : '日刊正在更新，当前阅读天气与摄影数据版。')
            : journal.status === 'storage-unavailable' ? '共享日刊存储暂不可用。'
                : journal.edition ? editionSlotLabel(journal.edition.slot) : '天气与摄影数据版';
    return `${status}${journal.backgroundUpdating ? ' · 后台正在检查或更新' : ''}`;
}

export const disclosure = (className: string, label: string, content: string) =>
    content ? `<details class="${className}"><summary>${label}</summary>${content}</details>` : '';

export const definitionRows = (rows: readonly (readonly [string, string])[]) =>
    rows.map(([label, value]) => `<div><dt>${e(label)}</dt><dd>${e(value)}</dd></div>`).join('');

export function detailRiskListHtml(items: string[]) {
    return items.length ? `<div class="detail-risk-list" role="note">${items.join('')}</div>` : '';
}

export type RiskSummary = ReturnType<typeof summarizeDecisionReasons>['risks'];

export function detailRiskSummaryHtml(summary: RiskSummary) {
    return detailRiskListHtml(summary.map(({ text, ranges }) =>
        `<p class="detail-risk-item"><strong>气象风险提示</strong>${ranges.length ? ` · <time>${e(ranges.join('、'))}</time>` : ''} ${e(text)}</p>`));
}

export function detailRiskAlertHtml(risks: Parameters<typeof summarizeDecisionReasons>[0], fullRanges: TimeRange[]) {
    return detailRiskSummaryHtml(summarizeDecisionReasons([], [], { fullRanges, risks }).risks);
}

const stripTrailingPeriods = (text: string) => text.replace(/[。.]+$/u, '').trimEnd();

export function detailDataNoteHtml(rawNotes: readonly string[]) {
    const notes = humanizeDiagnostics(rawNotes.map(note => stripTrailingPeriods(note.trim())))
        .map(stripTrailingPeriods)
        .filter(note => note && !isTechnicalDiagnostic(note) && !isTelemetryDiagnostic(note) && !isBoilerplateDiagnostic(note));
    return notes.length ? `<aside class="detail-data-note" aria-label="数据说明"><strong>数据说明</strong><span>${e([...new Set(notes)].join('；'))}。</span></aside>` : '';
}

export function filterRadiationPairingNote(unknowns: string[], isNight: boolean) {
    return isNight ? unknowns.filter(note =>
        stripTrailingPeriods(humanizeDiagnostic(stripTrailingPeriods(note.trim()))) !== '缺少同来源的直射与散射辐射配对数据') : unknowns;
}

type TocItem = { id: string; label: string };

type DetailSection = TocItem & { content: string; subItems?: TocItem[]; hideHeading?: boolean; headingNote?: string; action?: string };

export function detailShellHtml(title: string, identity: string, sections: DetailSection[], {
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

export function knowledgeHtml(body: Body, selected?: readonly string[]) {
    const keys = new Set(selected ?? [body.editorial?.frontPage, ...Object.values(body.editorial?.chapters ?? {})].flatMap(article => article?.knowledgeKeys ?? []));
    const entries = new Map(body.knowledge.filter(item => keys.has(item.key)).map(({ key, entry }) => [key, entry]));
    if (!entries.size) return '';
    const sources = new Map([...entries.values()].map(({ source }) =>
        [JSON.stringify([source.title, source.author, source.permission, source.permissionUrl]), source]));
    return `<ol class="knowledge-list">${[...entries.entries()].map(([key, entry], i) =>
        `<li><span class="knowledge-number" aria-hidden="true">[${i + 1}]</span><div><h4>${e(entry.title)}<button type="button" class="clip-snips" data-clip="knowledge|${e(key)}" aria-label="摘录这条知识"></button></h4>${paragraph(entry.text)}</div></li>`).join('')}
</ol><footer class="knowledge-attribution">参考来源：${[...sources.values()].map(source =>
        `${e(source.title)}${source.author === source.title ? '' : ` · ${e(source.author)}`}（${safeLink(source.permissionUrl, source.permission)}）`).join('；')}</footer>`;
}

export function windowName(body: Body, window: Window) {
    return opportunities(body).find(item => item.id === window.opportunityId)?.title ?? genreNames[window.genre];
}

type RatedOpportunity = ReturnType<typeof opportunities>[number];

export function summarizeOpportunityRatings(items: readonly RatedOpportunity[], format = ratingRange) {
    const grouped = new Map<string, (number | null)[]>();
    for (const opportunity of items) grouped.set(opportunity.title, [...(grouped.get(opportunity.title) ?? []), opportunity.level]);
    return [...grouped].map(([title, values]) => {
        const numeric = values.filter((value): value is number => value !== null);
        const rating = !numeric.length ? '资料不足' : format(Math.min(...numeric), Math.max(...numeric));
        return { title, rating };
    });
}

export const rangesOverlap = (a: TimeRange, b: TimeRange) => Date.parse(a.start) < Date.parse(b.end) && Date.parse(a.end) > Date.parse(b.start);

export const isNightOnly = (light: Body['lightSequence']) => light.length > 0 && light.every(component => component.phase === 'night');

export function opportunityDataNotes(body: Body, items: RatedOpportunity[], windows: Window[]) {
    return items.flatMap(item => {
        const related = windows.filter(window => window.opportunityId === item.id);
        const light = body.lightSequence.filter(component => related.some(window => rangesOverlap(window.range, component.range)));
        return filterRadiationPairingNote(item.unknowns, isNightOnly(light));
    });
}

export function windowRiskEvidence(body: Body, windows: Window[]) {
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

export function bodyRiskEvidence(body: Body, ranges?: readonly Window['range'][]): { range: Window['range']; notes: string[] }[] {
    return body.risks.filter(risk => !ranges?.length || ranges.some(range => rangesOverlap(risk, range)))
        .map(risk => ({ range: { start: risk.start, end: risk.end }, notes: [risk.message] }));
}

export function statePill(label: string, tone = 'muted') {
    return `<span class="state-pill" data-state-tone="${tone}">${e(label)}</span>`;
}
