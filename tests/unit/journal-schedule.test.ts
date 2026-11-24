import { describe, expect, it } from 'vitest';
import {
    editionSlotFromInstant,
    editionSlotLabel,
    editionSlotScheduleLabel,
    JOURNAL_EDITION_SLOTS,
    JOURNAL_WEATHER_MAX_AGE_MS,
    PRE_MORNING_CHECK_HOUR,
    scheduledCheckHour,
    scheduledEditionSlot,
    shanghaiHourOf,
    slotStartMs,
    visitCheckHour,
} from '../../src/shared/journal-schedule';

describe('Shanghai journal schedule', () => {
    it.each([
        ['00:00:00', 0, null, null, 0, 'morning', '00:00'],
        ['07:59:59', 7, null, null, 0, 'morning', '00:00'],
        ['08:00:00', 8, 'morning', 8, 8, 'morning', '08:00'],
        ['13:59:59', 13, 'morning', 8, 8, 'morning', '08:00'],
        ['14:00:00', 14, 'afternoon', 14, 14, 'afternoon', '14:00'],
        ['23:59:59', 23, 'afternoon', 14, 14, 'afternoon', '14:00'],
    ] as const)('uses the slot at %s in Shanghai', (time, hour, slot, check, visit, edition, start) => {
        const instant = new Date(`2026-11-17T${time}+08:00`);
        for (const value of [instant, instant.toISOString(), instant.getTime()]) {
            expect(shanghaiHourOf(value)).toBe(hour);
            expect(scheduledEditionSlot(value)).toBe(slot);
            expect(scheduledCheckHour(value)).toBe(check);
            expect(visitCheckHour(value)).toBe(visit);
            expect(editionSlotFromInstant(value)).toBe(edition);
            expect(slotStartMs(value)).toBe(Date.parse(`2026-11-17T${start}:00+08:00`));
        }
    });

    it('exposes the edition labels and stored weather age', () => {
        expect(JOURNAL_EDITION_SLOTS).toEqual({
            morning: { id: 'morning', label: '晨刊', scheduledTime: '08:00', checkHour: 8 },
            afternoon: { id: 'afternoon', label: '午刊', scheduledTime: '14:00', checkHour: 14 },
        });
        expect(editionSlotLabel('morning')).toBe('晨刊');
        expect(editionSlotLabel('afternoon')).toBe('午刊');
        expect(editionSlotScheduleLabel('morning')).toBe('晨刊（08:00）');
        expect(editionSlotScheduleLabel('afternoon')).toBe('午刊（14:00）');
        expect(PRE_MORNING_CHECK_HOUR).toBe(0);
        expect(JOURNAL_WEATHER_MAX_AGE_MS).toBe(43_200_000);
    });
});
