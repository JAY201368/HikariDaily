vi.mock('server-only', () => ({}));
import { describe, expect, it, vi } from 'vitest';
import { sharedJournalFixture } from '../fixtures/shared-journal';
import {
    journalSkyTimelineHtml, lightMiniTableHtml, opportunityTracksHtml, packOpportunityBars,
    selectedHourMarker, sunsetCompassSvg, sunsetElevationHtml,
} from '../../src/components/prototype-frontend/journal-graphics';

describe('journal graphics', () => {
    it('positions real solar intervals, the reading clock and the selected hour on the same day', async () => {
        const fixture = sharedJournalFixture();
        const { data } = await fixture.service(fixture.location.id);
        const briefing = data!;
        const html = journalSkyTimelineHtml(briefing, '2026-11-17T09:30:00+08:00', 15);
        expect(html).toContain('清晨蓝调 05:58–06:08');
        expect(html).toContain('left:24.8809%;width:0.6874%');
        expect(html).toContain('class="tl-now" style="left:39.5833%"');
        expect(html).toContain('data-selected-hour="15:00（表盘所选）" title="15:00（表盘所选）" style="left:64.58%"');
        expect(selectedHourMarker(0)).toEqual({ left: '2.08%', label: '00:00（表盘所选）' });
        expect(selectedHourMarker(23)).toEqual({ left: '97.92%', label: '23:00（表盘所选）' });
    });

    it('stacks overlapping hit areas, clips at day bounds and preserves blocked semantics', async () => {
        const fixture = sharedJournalFixture();
        const { data, journal } = await fixture.service(fixture.location.id);
        const first = journal!.body!.timeline.windows[0];
        const short = { ...first, id: 'short', range: { start: '2026-11-17T06:00:00+08:00', end: '2026-11-17T06:10:00+08:00' } };
        const next = { ...first, id: 'next', range: { start: short.range.end, end: '2026-11-17T08:00:00+08:00' } };
        const last = { ...first, id: 'last', range: { start: '2026-11-17T23:55:00+08:00', end: '2026-11-18T00:05:00+08:00' }, qualification: 'blocked' as const };
        const dayStart = Date.parse(data!.hours[0].start);
        const rows = packOpportunityBars([next, last, short], dayStart);
        expect(rows.map(row => row.map(bar => bar.window.id))).toEqual([['short', 'last'], ['next']]);
        expect(rows[0][0]).toMatchObject({ left: 25, width: 1.8 });
        expect(rows[0][1]).toMatchObject({ left: 98.2, width: 1.8 });
        const html = opportunityTracksHtml([last], dayStart, () => '<画面>');
        expect(html).toContain('tl-opp-blocked');
        expect(html).toContain('data-detail="window-last"');
        expect(html).toContain('&lt;画面&gt;');
        expect(html).toContain('天气风险阻断');
    });

    it('merges adjacent daylight with matching readings and groups both nights into a single row', async () => {
        const fixture = sharedJournalFixture();
        const { journal } = await fixture.service(fixture.location.id);
        const html = lightMiniTableHtml(journal!.body!, '2026-11-17T22:30:00+08:00');
        expect(html).toContain('06:26–16:51');
        expect(html.match(/class="light-night"/g)).toHaveLength(1);
        expect(html).toContain('<tr aria-current="time" class="light-night">');
        expect(html).toContain('夜间 00:00–05:58、17:22–00:00（次日）');
    });

    it('draws the setting sun, a north-crossing peak sector and its elevation extent', async () => {
        const fixture = sharedJournalFixture();
        const { data, journal } = await fixture.service(fixture.location.id);
        const sunset = journal!.body!.sunset;
        expect(sunsetCompassSvg(sunset, data!.solar, null)).not.toContain('compass-sector');
        const peak = {
            score: .7, azimuthRange: [350, 10] as [number, number], elevationRange: [5, 20] as [number, number],
            pressureHpa: 500, frameId: 'test', at: data!.solar.sunset!, level: 4 as const, frameScore: .6,
        };
        const html = sunsetCompassSvg({ ...sunset, peak }, data!.solar, 270);
        expect(html).toContain('role="img"');
        expect(html).toContain('M 74 74 L 21.00 74.00');
        expect(html).toContain('A 48 48 0 0 1');
        expect(html).toContain('局部峰值方位 350–10°，仰角 5–20°');
        expect(sunsetElevationHtml(peak)).toContain('left:5.5556%;width:16.6667%');
    });
});
