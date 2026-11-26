vi.mock('server-only', () => ({}));
import { describe, expect, it, vi } from 'vitest';
import { parseHTML } from 'linkedom';
import { sharedJournalFixture } from '../fixtures/shared-journal';
import {
    journalSkyTimelineHtml, lightMiniTableHtml, lightRadiationChartSvg, lightStageTableHtml, opportunityTracksHtml, packOpportunityBars,
    selectedHourMarker, sunsetCompassSvg, sunsetElevationHtml, sunsetHeatmapHtml,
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
        expect(html).toContain('title="&lt;画面&gt;">&lt;画面&gt;</span>');
        expect(parseHTML(html).document.querySelector('.tl-opp-topic')?.textContent).toBe('<画面>');
        expect(html).toContain('天气风险阻断');
    });

    it('prefers the last row used by the same goal when several rows are free', async () => {
        const fixture = sharedJournalFixture();
        const { data, journal } = await fixture.service(fixture.location.id);
        const base = journal!.body!.timeline.windows[0];
        const bar = (goal: string, start: number, end: number) => ({ ...base, opportunityId: goal,
            range: { start: data!.hours[start].start, end: data!.hours[end].start } });
        const rows = packOpportunityBars([bar('terrain', 6, 9), bar('skyline', 7, 10), bar('skyline', 12, 14)], Date.parse(data!.hours[0].start));
        expect(rows.map(row => row.map(bar => bar.window.opportunityId))).toEqual([['terrain'], ['skyline', 'skyline']]);
    });

    it('gives each topic its own lane and stacks only overlapping bars within that lane', async () => {
        const fixture = sharedJournalFixture();
        const { data, journal } = await fixture.service(fixture.location.id);
        const base = journal!.body!.timeline.windows[0];
        const bar = (id: string, goal: string, start: number, end: number) => ({
            ...base, id, genre: 'street' as const, opportunityId: goal,
            range: { start: data!.hours[start].start, end: data!.hours[end].start },
        });
        const windows = [
            bar('blue-second', 'blue-city', 20, 22),
            bar('shadows-wide', 'street-shadows', 8, 13),
            bar('blue-first', 'blue-city', 17, 19),
            bar('shadows-overlap', 'street-shadows', 10, 12),
        ];
        const { document } = parseHTML(opportunityTracksHtml(windows, Date.parse(data!.hours[0].start),
            window => window.opportunityId === 'blue-city' ? '蓝调城市轮廓' : '街头光影'));
        const group = document.querySelector('.tl-opp-group')!;
        expect(group.getAttribute('aria-label')).toBe('街拍时段');
        expect(group.querySelector('.tl-opp-genre')?.textContent).toBe('街拍');
        const topics = [...group.querySelectorAll('.tl-opp-topic')];
        expect(topics.map(topic => [topic.getAttribute('data-goal'), topic.textContent])).toEqual([
            ['street-shadows', '街头光影'],
            ['blue-city', '蓝调城市轮廓'],
        ]);
        expect(topics.map(topic => [...topic.nextElementSibling!.querySelectorAll('.tl-opp-row')].map(row =>
            [...row.querySelectorAll('.tl-opp-bar')].map(button => button.getAttribute('data-window-id'))))).toEqual([
            [['shadows-wide'], ['shadows-overlap']],
            [['blue-first', 'blue-second']],
        ]);
        const wide = document.querySelector('#timeline-window-shadows-wide')!;
        expect(wide.getAttribute('style')).toContain('width:20.8333%');
        expect(wide.getAttribute('title')).toContain('街拍 · 街头光影 · 08:00–13:00');
        expect(wide.getAttribute('aria-label')).toBe(wide.getAttribute('title'));
        expect(document.querySelectorAll('.tl-opp-label')).toHaveLength(0);
        expect([...group.querySelectorAll('.tl-opp-bar')].map(button => button.innerHTML)).toEqual(['', '', '', '']);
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
    it('consolidates unknown sunset frames, coverage and qualification in one notice', async () => {
        const fixture = sharedJournalFixture();
        const { journal } = await fixture.service(fixture.location.id);
        const frames = journal!.modelDetails!.sunset.sequence.map((frame, i) => ({
            ...frame, coverageFraction: i === 0 ? .25 : 0, score: null, level: null, directions: [],
            qualification: i === 0 ? 'blocked' as const : 'eligible' as const,
        }));
        const html = sunsetHeatmapHtml(frames);
        expect(html.match(/class="sunset-heatmap-empty"/g)).toHaveLength(1);
        expect(html).toContain(`平均覆盖 ${Math.round(25 / frames.length)}% · 最高 25%`);
        expect(html).toContain('天气风险阻断');
        expect(html).not.toMatch(/<details|<button|<table/);
    });

    it('sorts measured sectors and frame times, keeps known zero and hatches missing scores', async () => {
        const fixture = sharedJournalFixture();
        const { journal } = await fixture.service(fixture.location.id);
        const [first, second] = journal!.modelDetails!.sunset.sequence;
        const native = first.directions[0];
        const html = sunsetHeatmapHtml([
            { ...second, directions: [{ ...native, azimuthRange: [350, 10], score: 0, coverageFraction: 1 }] },
            { ...first, directions: [{ ...native, azimuthRange: [250, 280], score: .3, coverageFraction: .8 }] },
        ]);
        expect(html.indexOf(first.at)).toBeLessThan(html.indexOf(second.at));
        expect(html.indexOf('250–280° 西')).toBeLessThan(html.indexOf('350–10° 北'));
        expect(html.match(/class="hm-cell hm-tone-unknown"/g)).toHaveLength(2);
        expect(html).toContain('着色强度 很低 · 覆盖率 100%');
        expect(html).toContain('着色强度 很高 · 覆盖率 80%');
        expect(html).not.toMatch(/（\d+\.\d+）/u);
        expect(html).toContain('data-heatmap-readout aria-live="polite"');
        expect(html).not.toContain('<details');
    });

    it('shows native radiation and low cloud, then uses the documented daylight and total-cloud fallback', async () => {
        const fixture = sharedJournalFixture();
        const { data, journal } = await fixture.service(fixture.location.id);
        const briefing = data!, read = journal!, body = read.body!;
        briefing.hours[8].weather.cloudLow.value = 42;
        const measured = lightRadiationChartSvg(body, read, briefing);
        expect(measured).toContain('短波辐射与低云量');
        expect(measured).toContain('42%');
        expect(measured).toContain('500 W/m²');
        expect(measured).toContain('<path class="light-chart-line"');
        expect(measured).not.toContain('对应预报区间');
        for (const hour of briefing.hours) hour.weather.cloudLow.value = null;
        const historical = { ...read, observer: null };
        expect(lightRadiationChartSvg(body, historical, briefing)).toContain('短波辐射与总云量');
        const noRadiation = { ...body, lightSequence: body.lightSequence.map(item =>
            ({ ...item, directDiffuse: { ...item.directDiffuse, reasons: [] } })) };
        const fallback = lightRadiationChartSvg(noRadiation, historical, briefing);
        expect(fallback).toContain('日照时段（天文计算）');
        expect(fallback).not.toContain('class="light-chart-line"');
        const stages = lightStageTableHtml(body, read.projectedAt);
        expect(stages).toContain('大气通透');
        expect(stages.match(/aria-current="time"/g)).toHaveLength(1);
        expect(stages.match(/<tr/g)!.length).toBeLessThan(body.lightSequence.length);
    });

});
