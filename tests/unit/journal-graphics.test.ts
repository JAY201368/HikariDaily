vi.mock('server-only', () => ({}));
import { describe, expect, it, vi } from 'vitest';
import { parseHTML } from 'linkedom';
import { sharedJournalFixture } from '../fixtures/shared-journal';
import {
    journalSkyTimelineHtml, lightMiniTableHtml, lightRadiationChartSvg, lightStageTableHtml, opportunityTracksHtml, packOpportunityBars,
    selectedHourMarker, sunsetCompassSvg, sunsetElevationHtml, sunsetHeatmapHtml,
} from '../../src/components/prototype-frontend/journal-graphics';

const sunsetPeak = {
    score: .7, azimuthRange: [350, 10] as [number, number], elevationRange: [5, 20] as [number, number],
    pressureHpa: 500, frameId: 'test', at: '2026-11-17T16:51:00+08:00', level: 4 as const, frameScore: .6,
};

describe('journal graphics', () => {
    it('positions real solar intervals, the reading clock and the selected hour on the same day', async () => {
        const fixture = sharedJournalFixture();
        const journal = await fixture.readable();
        journal.projectedAt = '2026-11-17T09:30:00+08:00';
        const html = journalSkyTimelineHtml(journal, 15);
        expect(html).toContain('清晨蓝调 05:58–06:08');
        expect(html).toContain('left:24.8809%;width:0.6874%');
        expect(html).toContain('class="tl-now" style="left:39.5833%"');
        expect(html).toContain('data-selected-hour="15:00（表盘所选）" title="15:00（表盘所选）" style="left:64.58%"');
        expect(selectedHourMarker(0)).toEqual({ left: '2.08%', label: '00:00（表盘所选）' });
        expect(selectedHourMarker(23)).toEqual({ left: '97.92%', label: '23:00（表盘所选）' });
    });

    it('stacks overlapping hit areas, clips at day bounds and preserves blocked semantics', async () => {
        const fixture = sharedJournalFixture();
        const journal = await fixture.readable();
        const first = journal.body.timeline.windows[0];
        const short = { ...first, id: 'short', range: { start: '2026-11-17T06:00:00+08:00', end: '2026-11-17T06:10:00+08:00' } };
        const next = { ...first, id: 'next', range: { start: short.range.end, end: '2026-11-17T08:00:00+08:00' } };
        const last = { ...first, id: 'last', range: { start: '2026-11-17T23:55:00+08:00', end: '2026-11-18T00:05:00+08:00' }, qualification: 'blocked' as const };
        const dayStart = Date.parse(journal.weather.hours[0].start);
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
        const journal = await fixture.readable();
        const base = journal.body.timeline.windows[0];
        const bar = (goal: string, start: number, end: number) => ({ ...base, opportunityId: goal,
            range: { start: journal.weather.hours[start].start, end: journal.weather.hours[end].start } });
        const rows = packOpportunityBars([bar('terrain', 6, 9), bar('skyline', 7, 10), bar('skyline', 12, 14)], Date.parse(journal.weather.hours[0].start));
        expect(rows.map(row => row.map(bar => bar.window.opportunityId))).toEqual([['terrain'], ['skyline', 'skyline']]);
    });

    it('gives each topic its own lane and stacks only overlapping bars within that lane', async () => {
        const fixture = sharedJournalFixture();
        const journal = await fixture.readable();
        const base = journal.body.timeline.windows[0];
        const bar = (id: string, goal: string, start: number, end: number) => ({
            ...base, id, genre: 'street' as const, opportunityId: goal,
            range: { start: journal.weather.hours[start].start, end: journal.weather.hours[end].start },
        });
        const windows = [
            bar('blue-second', 'blue-city', 20, 22),
            bar('shadows-wide', 'street-shadows', 8, 13),
            bar('blue-first', 'blue-city', 17, 19),
            bar('shadows-overlap', 'street-shadows', 10, 12),
        ];
        const { document } = parseHTML(opportunityTracksHtml(windows, Date.parse(journal.weather.hours[0].start),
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
        const journal = await fixture.readable();
        const html = lightMiniTableHtml(journal.body, '2026-11-17T22:30:00+08:00');
        expect(html).toContain('06:26–16:51');
        expect(html.match(/class="light-night"/g)).toHaveLength(1);
        expect(html).toContain('<tr aria-current="time" class="light-night">');
        expect(html).toContain('夜间 00:00–05:58、17:22–00:00（次日）');
    });

    it('labels the cardinal bearings and omits unknown sunset graphics', async () => {
        const fixture = sharedJournalFixture();
        const journal = await fixture.readable();
        const { document } = parseHTML(sunsetCompassSvg({ ...journal.body.sunset, peak: null }, journal.observer.solar, null));
        const compass = document.querySelector('.sunset-compass')!;
        expect(compass.getAttribute('role')).toBe('img');
        expect(compass.getAttribute('aria-label')).toContain('日落方位未知。局部峰值方向未知');
        const cardinals = [...compass.querySelectorAll('.compass-labels text')].map(label => label.textContent);
        expect(cardinals).toEqual(['北 0°', '东', '90°', '南 180°', '西', '270°']);
        expect(cardinals.join(' ')).not.toMatch(/[NESW]/);
        expect(compass.querySelector('.compass-sector, .compass-sunset, .compass-marker, .compass-sunset-label')).toBeNull();
    });

    it('moves the rounded sunset bearing inward near a cardinal and away from the peak sector', async () => {
        const fixture = sharedJournalFixture();
        const journal = await fixture.readable();
        const sunset = journal.body.sunset;
        const render = (azimuth: number, peak: typeof sunset.peak = sunsetPeak) =>
            parseHTML(sunsetCompassSvg({ ...sunset, peak }, journal.observer.solar, azimuth)).document.querySelector('.sunset-compass')!;
        const labelPosition = (label: Element) => {
            const x = Number(label.getAttribute('x'));
            const y = Number(label.getAttribute('y'));
            return { x, y, radius: Math.hypot(x - 86, y - 82) };
        };

        const outside = render(246.1);
        const outsideLabel = outside.querySelector('.compass-sunset-label')!;
        expect(outsideLabel.textContent).toBe('246°');
        expect(labelPosition(outsideLabel).radius).toBeGreaterThan(49);
        expect(labelPosition(outsideLabel).y).toBeGreaterThan(90);
        expect(outside.querySelector('.compass-sunset title')?.textContent).toBe('日落 246°');
        expect(outside.getAttribute('aria-label')).toContain('方位 246°');

        const inside = render(270);
        const insideLabel = inside.querySelector('.compass-sunset-label')!;
        expect(insideLabel.textContent).toBe('270°');
        expect(labelPosition(insideLabel)).toMatchObject({ x: 58, y: 92 });
        expect(labelPosition(insideLabel).radius).toBeLessThan(49);
        expect(inside.querySelector('.compass-sunset')?.getAttribute('d')).toBe('M 86 82 L 33.00 82.00');
        expect(inside.querySelector('.compass-sector')?.getAttribute('d')).toContain('A 48 48 0 0 1');
        expect(inside.getAttribute('aria-label')).toContain('局部峰值方位 350–10°，仰角 5–20°');
        expect(labelPosition(render(270, null).querySelector('.compass-sunset-label')!).y).toBe(72);
        expect(labelPosition(render(247).querySelector('.compass-sunset-label')!).radius).toBeLessThan(49);
        const southLabel = labelPosition(render(180).querySelector('.compass-sunset-label')!);
        expect(Math.abs(southLabel.x - 86)).toBeGreaterThan(14);
        expect(southLabel.radius).toBeLessThan(49);
        expect(render(-0.6).querySelector('.compass-sunset-label')?.textContent).toBe('359°');
        expect(render(359.8).querySelector('.compass-sunset-label')?.textContent).toBe('0°');
        expect(render(270, { ...sunsetPeak, azimuthRange: [0, 360] }).querySelector('circle.compass-sector')).not.toBeNull();
    });

    it('draws the elevation quadrant and its labeled peak range', () => {
        const { document } = parseHTML(sunsetElevationHtml(sunsetPeak));
        const elevation = document.querySelector('.sunset-elevation')!;
        const diagram = elevation.querySelector('.sunset-elevation-svg')!;
        expect(elevation.getAttribute('role')).toBe('img');
        expect(elevation.getAttribute('aria-label')).toContain('局部峰值仰角 5–20°');
        expect([...diagram.querySelectorAll('text')].map(label => label.textContent)).toEqual(['90° 天顶', '45°', '0° 地平线']);
        expect(diagram.querySelector('.elevation-sector')?.getAttribute('d'))
            .toBe('M 20 68 L 64.17 51.93 A 47 47 0 0 1 66.82 63.90 Z');
        expect(elevation.querySelector('.sunset-elevation-title')?.textContent).toBe('峰值仰角');
        expect(elevation.querySelector('.sunset-elevation-range')?.textContent).toBe('5–20°');
        expect(elevation.querySelector('.sunset-elevation-zone')?.textContent).toBe('中低空 · 地平线上方');
    });

    it('describes the peak sky zone and keeps extreme or zero-width ranges on the quadrant', () => {
        const render = (elevationRange: [number, number]) =>
            parseHTML(sunsetElevationHtml({ ...sunsetPeak, elevationRange })).document;
        expect(render([50, 90]).querySelector('.sunset-elevation-zone')?.textContent).toBe('高空 · 接近天顶');
        expect(render([50, 90]).querySelector('.sunset-elevation-range')?.textContent).toBe('50–90°');
        expect(render([0, 15]).querySelector('.sunset-elevation-zone')?.textContent).toBe('低空 · 贴近地平线');
        expect(render([20, 60]).querySelector('.sunset-elevation-zone')?.textContent).toBe('中空 · 平视偏上');
        const fullSky = render([95, -5]);
        expect(fullSky.querySelector('.sunset-elevation-zone')?.textContent).toBe('跨多高度层');
        expect(fullSky.querySelector('.elevation-sector')?.getAttribute('d'))
            .toBe('M 20 68 L 20.00 21.00 A 47 47 0 0 1 67.00 68.00 Z');
        expect(render([90, 90]).querySelector('.elevation-sector')?.getAttribute('d')).toBe('M 20 68 L 20.00 21.00');
    });
    it('consolidates unknown sunset frames, coverage and qualification in one notice', async () => {
        const fixture = sharedJournalFixture();
        const journal = await fixture.readable();
        const frames = journal.modelDetails.sunset.sequence.map((frame, i) => ({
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
        const journal = await fixture.readable();
        const [first, second] = journal.modelDetails.sunset.sequence;
        const native = first.directions[0];
        const frames: Parameters<typeof sunsetHeatmapHtml>[0] = [
            { ...second, directions: [{ ...native, azimuthRange: [350, 10], score: 0, coverageFraction: 1 }] },
            { ...first, directions: [{ ...native, azimuthRange: [250, 280], score: .3, coverageFraction: .8 }] },
        ];
        const html = sunsetHeatmapHtml(frames);
        expect(html.indexOf(first.at)).toBeLessThan(html.indexOf(second.at));
        expect(html.indexOf('250–280° 西')).toBeLessThan(html.indexOf('350–10° 北'));
        expect(html.match(/class="hm-cell hm-tone-unknown"/g)).toHaveLength(2);
        expect(html).toContain('着色强度 很低 · 覆盖率 100%');
        expect(html).toContain('着色强度 很高 · 覆盖率 80%');
        expect(html).not.toMatch(/（\d+\.\d+）/u);
        expect(html).toContain('data-heatmap-readout aria-live="polite"');
        expect(html).not.toContain('<details');
        const staticTable = parseHTML(sunsetHeatmapHtml(frames, undefined, false)).document;
        expect(staticTable.querySelector('tbody')?.textContent).toContain('很低 · 100%');
        expect(staticTable.querySelector('tbody')?.textContent).toContain('很高 · 80%');
        expect(staticTable.querySelector('button, [data-heatmap-readout]')).toBeNull();
    });

    it('shows native radiation and low cloud, then uses the documented daylight and total-cloud fallback', async () => {
        const fixture = sharedJournalFixture();
        const journal = await fixture.readable();
        const { body, weather } = journal;
        weather.hours[8].weather.cloudLow.value = 42;
        const measured = lightRadiationChartSvg(journal);
        expect(measured).toContain('短波辐射与低云量');
        expect(measured).toContain('42%');
        expect(measured).toContain('500 W/m²');
        expect(measured).toContain('<path class="light-chart-line"');
        expect(measured).not.toContain('对应预报区间');
        for (const hour of weather.hours) hour.weather.cloudLow.value = null;
        const historical = { ...journal, observer: { ...journal.observer, series: [] } };
        expect(lightRadiationChartSvg(historical)).toContain('短波辐射与总云量');
        const noRadiation = { ...body, lightSequence: body.lightSequence.map(item =>
            ({ ...item, directDiffuse: { ...item.directDiffuse, reasons: [] } })) };
        const fallback = lightRadiationChartSvg({ ...historical, body: noRadiation });
        expect(fallback).toContain('日照时段（天文计算）');
        expect(fallback).not.toContain('class="light-chart-line"');
        const stages = lightStageTableHtml(body, journal.projectedAt);
        expect(stages).toContain('大气通透');
        expect(stages.match(/aria-current="time"/g)).toHaveLength(1);
        expect(stages.match(/<tr/g)!.length).toBeLessThan(body.lightSequence.length);
    });

});
