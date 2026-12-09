/**
 * 文件作用：把日刊时间轴上的窗口与题材机会对应起来，汇总等级、理由、风险提示和可展示区段。
 *
 * 模块调用关系：
 * - 上游调用方：advice、detail-shell、editorial、graphics、light-sunset、schedule 和 window-detail 使用。
 * - 下游依赖：shared/journal-read 提供日刊正文类型，format 提供原因和时段归并工具。
 */

import type { SharedJournalRead } from '../../../shared/journal-read';
import {
    compactTimeRange, diagnosticSentences, genreNames, humanizeDiagnostics, isBoilerplateDiagnostic,
    isTechnicalDiagnostic, isTelemetryDiagnostic, mergedReason, qualificationBadge, reasonTemplate,
} from './format';

type Body = NonNullable<SharedJournalRead['body']>;
type Window = Body['timeline']['windows'][number];
type Range = Window['range'];
export const chronological = (a: { range: Range }, b: { range: Range }) => Date.parse(a.range.start) - Date.parse(b.range.start);
const readable = (notes: string[]) => humanizeDiagnostics(notes.flatMap(diagnosticSentences))
    .filter(reason => !isTechnicalDiagnostic(reason) && !isBoilerplateDiagnostic(reason));

export function riskMessage(messages: string[]) {
    const groups = new Map<string, string[]>();
    for (const message of readable(messages)) {
        const key = reasonTemplate(message);
        const group = groups.get(key);
        if (group) group.push(message);
        else groups.set(key, [message]);
    }
    return [...groups.values()].map(mergedReason).join(' ');
}

export function isDeterministicRiskNotice(text: string) {
    return (text.startsWith('空气') && text.includes('AQI')) ||
        ['风险阻断', '大风', '雷暴', '大雨', '暴雨', '浓雾'].some(label => text.includes(label));
}

export const opportunities = (body: Body) => body.genres.flatMap(item => item.goals.flatMap(goal => goal.opportunities));

const indexedOpportunities = (body: Body) => new Map(opportunities(body).map(opportunity => [opportunity.id, opportunity]));

export function scheduleReasonReader(body: Body, byId = indexedOpportunities(body)) {
    const decisions = new Map(body.fusion.windowDecisions?.map(decision => [decision.windowId, decision.reason]));
    type RiskInterval = NonNullable<Window['riskIntervals']>[number];
    return (window: Window, includeAdvisories = true, omitAdvisory?: (interval: RiskInterval, message: string) => boolean) => {
        const candidates = readable([...window.blockers, decisions.get(window.id) ?? '',
            ...window.reasons, ...(byId.get(window.opportunityId)?.reasons ?? [])]);
        const preferred = (items: string[]) => items.find(text => !isTelemetryDiagnostic(text)) ?? items[0];
        if (!window.segments && !window.riskIntervals) return preferred(candidates) ?? '—';
        if (window.qualification === 'blocked' && window.blockers.length) {
            const blockers = riskMessage(window.blockers);
            if (blockers) return blockers;
        }
        const intervals = window.riskIntervals ?? [];
        const notices = new Set(readable(intervals.flatMap(interval => interval.messages)));
        const primary = preferred(candidates.filter(text => !notices.has(text) && !isDeterministicRiskNotice(text)));
        const advisories = intervals.filter(interval => !interval.blocking).flatMap(interval => {
            const messages = interval.messages.filter(message => !omitAdvisory?.(interval, message));
            if (!messages.length) return [];
            const full = Date.parse(interval.range.start) === Date.parse(window.range.start) && Date.parse(interval.range.end) === Date.parse(window.range.end);
            return (full ? '' : compactTimeRange(interval.range) + ' ') + riskMessage(messages);
        });
        if (!intervals.length) {
            const notice = riskMessage(candidates.filter(isDeterministicRiskNotice));
            if (notice) advisories.push(notice);
        }
        return [primary, ...(includeAdvisories ? advisories : [])].filter(Boolean).join(' ') || '—';
    };
}

export type UnifiedWindowSlot = Pick<Window, 'genre' | 'range' | 'status' | 'remainingRange' | 'remainingMinutes' | 'qualification' | 'short'> & {
    detailKey: string; primaryId: string; ids: string[]; goal: string; title: string; badge: string | null;
    isMain: boolean; isWaiting: boolean; levelMin: number; levelMax: number; reason: string; reasons: string[]; windows: Window[];
};

export function windowLevels(windows: readonly Window[]) {
    const levels = windows.flatMap(w => w.segments?.length ? w.segments.map(segment => segment.level) : [w.level]);
    return { levelMin: Math.min(...levels), levelMax: Math.max(...levels) };
}

export function buildUnifiedWindowSlots(body: Body, windows: readonly Window[] = body.timeline.windows): UnifiedWindowSlot[] {
    const byId = indexedOpportunities(body);
    const reasonFor = scheduleReasonReader(body, byId);
    const ordered = [...windows].sort((a, b) => Number(b.status === 'ongoing') - Number(a.status === 'ongoing') || chronological(a, b));
    type Group = Pick<UnifiedWindowSlot, 'goal' | 'title' | 'badge' | 'windows' | 'reasons' | 'range'>;
    const groups: Group[] = [];
    const legacy = new Map<string, Group>();
    for (const window of ordered) {
        const opportunity = byId.get(window.opportunityId);
        const title = opportunity?.title ?? genreNames[window.genre];
        const badge = qualificationBadge(window.qualification) ?? (window.short ? '短时机会' : null);
        const reason = reasonFor(window);
        const key = Array.isArray(window.segments) ? null :
            JSON.stringify([window.genre, title, window.status, window.qualification, badge, reasonTemplate(reason)]);
        const previous = key === null ? undefined : legacy.get(key);
        if (previous && Date.parse(previous.range.end) === Date.parse(window.range.start)) {
            previous.range.end = window.range.end;
            previous.windows.push(window);
            previous.reasons.push(reason);
        } else {
            const group = { goal: opportunity?.goal ?? window.opportunityId, title, badge, windows: [window], reasons: [reason], range: { ...window.range } };
            groups.push(group);
            if (key !== null) legacy.set(key, group);
        }
    }
    return groups.map(group => {
        const first = group.windows[0], ids = group.windows.map(w => w.id);
        const remainingRange = group.windows.length === 1 ? first.remainingRange :
            first.remainingRange && { start: first.remainingRange.start, end: group.range.end };
        return { ...group, detailKey: ids.length === 1 ? 'window-' + first.id : 'windows-' + ids.join(','), primaryId: first.id,
            ids, genre: first.genre, status: first.status, qualification: first.qualification, short: first.short, remainingRange,
            remainingMinutes: group.windows.length === 1 ? first.remainingMinutes : remainingRange ? (Date.parse(remainingRange.end) - Date.parse(remainingRange.start)) / 60_000 : 0,
            isMain: ids.some(id => body.timeline.mainWindowIds.includes(id)), isWaiting: ids.some(id => body.timeline.waitingWindowIds.includes(id)),
            ...windowLevels(group.windows), reason: mergedReason(group.reasons) };
    });
}
