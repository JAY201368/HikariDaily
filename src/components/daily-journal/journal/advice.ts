/**
 * 文件作用：按摄影题材呈现建议等级、可拍时段、风险及知识依据，将日刊分析结果组装为建议详情。
 *
 * 模块调用关系：
 * - 上游调用方：editorial.ts 使用题材状态，view.ts 分派并导出建议详情。
 * - 下游依赖：evidence-opportunities 和 windows 整理机会，schedule、detail-shell、format 与 html 生成时段表、证据和排版，content/journal/genres 提供题材术语。
 */

import { genreNames } from '../../../content/journal/genres';
import { PHOTOGRAPHY_GOALS } from '../../../domain/photography/evidence-opportunities';
import type { Genre } from '../../../domain/types';
import type { ReadableJournal } from '../../../shared/journal-read';
import {
    type Body,
    conditionRating,
    detailDataNoteHtml,
    detailRiskSummaryHtml,
    detailShellHtml,
    journalIdentity,
    knowledgeHtml,
    opportunityDataNotes,
    statePill,
    summarizeOpportunityRatings,
    windowRiskEvidence,
} from './detail-shell';
import { genreDisplayState, summarizeDecisionReasons } from './format';
import { escapeHtml as e, paragraph } from './html';
import {
    type LightPeriod,
    overlappingPeriods,
    pastScheduleDisclosure,
    scheduleAirAdvisories,
    scheduleGroups,
    timelineLightPeriods,
} from './schedule';
import { buildUnifiedWindowSlots } from './windows';

export function genreStateHtml(genre: Body['genres'][number], body: Body) {
    const { label, tone } = genreDisplayState(genre, body.timeline.windows);
    return statePill(label, tone);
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
