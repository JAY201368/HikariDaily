/**
 * 文件作用：集中定义北京时间晨刊与午刊的时点、晨刊前访问检查时段及天气有效期，统一服务端调度和前端刊期显示。
 *
 * 模块调用关系：
 * - 上游调用方：server/journal 的 scheduler、reader、store 和 runtime/weather-recovery 使用时点及有效期。journal-read 和日刊前端使用刊期定义与标签。
 * - 下游依赖：无项目内部依赖，使用 Zod 与原生日期运算。
 */

import { z } from 'zod';

export const EditionSlotSchema = z.enum(['morning', 'afternoon']);
export type JournalEditionSlot = z.infer<typeof EditionSlotSchema>;

export const PRE_MORNING_CHECK_HOUR = 0;
export const JOURNAL_WEATHER_MAX_AGE_MS = 12 * 60 * 60_000;
export const JOURNAL_EDITION_SLOTS = Object.freeze({
    morning: { id: 'morning', label: '晨刊', scheduledTime: '08:00', checkHour: 8 },
    afternoon: { id: 'afternoon', label: '午刊', scheduledTime: '14:00', checkHour: 14 },
} as const);

type Instant = Date | string | number;
const HOUR_MS = 60 * 60_000;
const SHANGHAI_OFFSET_MS = 8 * HOUR_MS;
const shanghaiDate = (instant: Instant) => new Date(new Date(instant).getTime() + SHANGHAI_OFFSET_MS);

export function shanghaiHourOf(instant: Instant): number {
    return shanghaiDate(instant).getUTCHours();
}

export function scheduledEditionSlot(instant: Instant): JournalEditionSlot | null {
    const hour = shanghaiHourOf(instant);
    if (hour < JOURNAL_EDITION_SLOTS.morning.checkHour) return null;
    return hour < JOURNAL_EDITION_SLOTS.afternoon.checkHour ? 'morning' : 'afternoon';
}

export function scheduledCheckHour(instant: Instant): 8 | 14 | null {
    const slot = scheduledEditionSlot(instant);
    return slot === null ? null : JOURNAL_EDITION_SLOTS[slot].checkHour;
}

export function visitCheckHour(instant: Instant): 0 | 8 | 14 {
    return scheduledCheckHour(instant) ?? PRE_MORNING_CHECK_HOUR;
}

export function editionSlotFromInstant(instant: Instant): JournalEditionSlot {
    return scheduledEditionSlot(instant) ?? 'morning';
}

export function slotStartMs(instant: Instant): number {
    return shanghaiDate(instant).setUTCHours(visitCheckHour(instant), 0, 0, 0) - SHANGHAI_OFFSET_MS;
}

export function nextEditionSlotStartMs(instant: Instant): number {
    const local = shanghaiDate(instant);
    const slot = scheduledEditionSlot(instant);
    if (slot === 'afternoon') local.setUTCDate(local.getUTCDate() + 1);
    const next = slot === 'morning' ? JOURNAL_EDITION_SLOTS.afternoon : JOURNAL_EDITION_SLOTS.morning;
    return local.setUTCHours(next.checkHour, 0, 0, 0) - SHANGHAI_OFFSET_MS;
}

export function editionSlotLabel(slot: JournalEditionSlot): '晨刊' | '午刊' {
    return JOURNAL_EDITION_SLOTS[slot].label;
}

export function editionSlotScheduleLabel(slot: JournalEditionSlot): '晨刊（08:00）' | '午刊（14:00）' {
    const { morning, afternoon } = JOURNAL_EDITION_SLOTS;
    return slot === 'morning' ? `${morning.label}（${morning.scheduledTime}）` : `${afternoon.label}（${afternoon.scheduledTime}）`;
}
