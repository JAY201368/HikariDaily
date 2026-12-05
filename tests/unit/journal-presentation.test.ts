vi.mock('server-only', () => ({}));
import { parseHTML } from 'linkedom';
import { buildUnifiedWindowSlots } from '../../src/components/prototype-frontend/journal-windows';
import { describe, expect, it, vi } from 'vitest';
import { sharedJournalFixture } from '../fixtures/shared-journal';
import { bookHtml, detailHtml, newspaperHtml, pageHtml } from '../../src/components/prototype-frontend/adapter';
import {
    journalAdviceHtml, journalBookHtml, journalIdentity, journalLightHtml, journalSourcesHtml, journalStaticEditorialHtml, journalStatus,
    journalSunsetHtml, journalTimelineDetailHtml, journalWindowHtml, timelineLightPeriods, overlappingPeriods,
} from '../../src/components/prototype-frontend/journal-view';
describe('solar light periods in Shanghai time', () => {
    it.each([
        ['2026-12-22', '06:51', '17:15', '08:51', '15:15'],
        ['2026-06-21', '04:45', '19:32', '06:45', '17:32'],
        ['2026-12-22', '11:20', '14:00', '12:40', '12:40'],
    ])('bounds %s sunrise %s and sunset %s', (date, rise, set, morning, evening) => {
        const at = (hhmm: string) => `${date}T${hhmm}:00+08:00`;
        const periods = timelineLightPeriods(date, { sunrise: at(rise), sunset: at(set) });
        expect(periods.map(p => [p.startMs, p.endMs, p.hint])).toEqual([
            [Date.parse(at('00:00')), Date.parse(at(morning)), `${morning}前`],
            [Date.parse(at(morning)), Date.parse(at(evening)), `${morning}–${evening}`],
            [Date.parse(at(evening)), Date.parse(at('24:00')), `${evening}后`],
        ]);
        if (morning === evening) {
            expect(overlappingPeriods({start: at(rise), end: at(set)}, periods)).toEqual(['morning', 'evening']);
        }
    });
    it.each([null, 'invalid', '2026-11-17T19:00:00+08:00'])('uses fallback bounds for sunrise %s', sunrise => {
        const at = (hhmm: string) => `2026-11-17T${hhmm}:00+08:00`;
        const periods = timelineLightPeriods('2026-11-17', {sunrise, sunset: at('17:15')});
        expect(periods.map(p => p.hint)).toEqual(['09:00前', '09:00–16:00', '16:00后']);
        const match = (start: string, end: string) => overlappingPeriods({start: at(start), end: at(end)}, periods);
        expect(match('08:00', '09:00')).toEqual(['morning']);
        expect(match('09:00', '10:00')).toEqual(['daytime']);
        expect(match('08:00', '17:00')).toEqual(['morning', 'daytime', 'evening']);
        expect(match('09:00', '09:00')).toEqual(['daytime']);
        expect(match('16:00', '16:00')).toEqual(['evening']);
        expect(match('24:00', '24:00')).toEqual(['evening']);
    });
});

describe('shared journal presentation', () => {
    it.each([
        { now: '2026-11-17T08:00:00+08:00', edition: 1, slot: 'morning', label: '晨刊', time: '08:00' },
        { now: '2026-11-17T14:00:00+08:00', edition: 2, slot: 'afternoon', label: '午刊', time: '14:00' },
    ])('keeps $label concise on paper and shows the schedule and issue number in sources', async ({ now, edition, slot, label, time }) => {
        const f = sharedJournalFixture({ now, edition });
        const journal = await f.readable();
        const heading = `${journal.localDate} · ${label}`;
        const dateline = newspaperHtml(journal).split('<div class="dateline">')[1].split('</div>')[0];
        expect(journal.edition?.slot).toBe(slot);
        expect(journal.recordedEdition?.slot).toBe(slot);
        expect(dateline).toContain(`<span>${heading}</span>`);
        expect(dateline).not.toContain(`第 ${edition} 期`);
        expect(dateline).toMatch(/内容生成 \d{2}:\d{2} · 天气检查 \d{2}:\d{2}/);
        expect(bookHtml(journal)).toContain(`<span>${heading}</span>`);
        const identity = `${f.location.name} · ${heading} · 北京时间`;
        expect(journalIdentity(journal)).toBe(identity);
        expect(detailHtml(journal, 'overview', 8)).toContain(identity);
        expect(detailHtml(journal, 'sources', 8)).toContain(
            `<dt>当前版本</dt><dd>${label}（${time}） · 第 ${edition} 期</dd>`,
        );
    });
    it.each(['preparing', 'data-only'] as const)('prints the pre-morning %s data edition', async status => {
        const f = sharedJournalFixture({ status, now: '2026-11-17T02:30:00+08:00' });
        const journal = await f.readable();
        const paper = newspaperHtml(journal);
        expect(paper).toContain(`<span>${journal.localDate} · 天气与摄影数据版</span>`);
        expect(paper).toContain('今日总编手记');
        expect(paper).not.toContain('今日候选拍摄时段');
        expect(paper).toContain('编辑部留言');
        expect(paper).toContain('北京时间 08:00');
        const sources = detailHtml(journal, 'sources', 2);
        expect(sources).toContain('<dt>当前版本</dt><dd>天气与摄影数据版（纯数据版，待 08:00 / 14:00 出正式刊）');
        expect(sources).toContain('<dt>内容生成</dt><dd>暂无 AI 专栏生成（纯数据版）</dd>');
        expect(sources.match(/天气与摄影数据版/g)).toHaveLength(1);
    });
    it('distinguishes disabled editorial from a legacy snapshot without a configuration signal', async () => {
        const f = sharedJournalFixture({status: 'data-only', editorialDisabled: true});
        const journal = await f.readable();
        expect(journal.editorialDisabled).toBe(true);
        expect(newspaperHtml(journal)).toContain('站点尚未启用 AI 撰稿');
        expect(detailHtml(journal, 'sources', 8)).toContain('天气与摄影数据版（AI 专栏已停用）');
        delete journal.editorialDisabled;
        const staticHtml = journalStaticEditorialHtml(journal);
        expect(staticHtml).toContain('本期已发布的总编手记与外拍专栏');
        expect(staticHtml).not.toContain('尚未启用 AI');
        expect(staticHtml).toContain('今日总编手记');
        expect(staticHtml).not.toContain('今日候选拍摄时段');
        for (const item of journal.body.genres) expect(staticHtml).toContain(`id="static-chapter-${item.genre}"`);
    });
    it('keeps short, past, blocked and unknown windows out of candidate summaries and prints the remaining time', async () => {
        const f = sharedJournalFixture({status: 'data-only'});
        const journal = await f.readable();
        const body = journal.body, base = body.timeline.windows[0];
        const remainingRange = {start: '2026-11-17T09:37:00+08:00', end: '2026-11-17T10:00:00+08:00'};
        const valid = {...base, id:'valid', genre:'landscape' as const, status:'ongoing' as const, qualification:'eligible' as const, short:false, remainingRange,
            range: {...remainingRange, start: '2026-11-17T09:00:00+08:00'}};
        body.timeline.windows = [valid, {...valid,id:'past',status:'past'}, {...valid,id:'short',short:true},
            {...valid,id:'blocked',qualification:'blocked'}, {...valid,id:'unknown',qualification:'unknown'}];
        const html = journalBookHtml(journal);
        expect(html).toContain('余下 09:37–10:00</button>');
        expect([...html.matchAll(/data-window-id="([^"]+)"/g)].map(m => m[1])).toEqual(['valid']);
    });
    it('prints the fused main window first when earlier candidates fill the three chapter chips', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const body = journal.body;
        const base = body.timeline.windows[0];
        body.timeline.windows = [13, 14, 16, 17].map(hour => {
            const range = {start: `2026-11-17T${hour}:00:00+08:00`, end: `2026-11-17T${hour}:15:00+08:00`};
            const remainingRange = hour === 13 ? { ...range, start: '2026-11-17T13:05:00+08:00' } : range;
            return {...base, id: `w-${hour}`, genre: 'landscape', range, remainingRange,
                status: hour === 13 ? 'ongoing' : 'future', short: false, qualification: 'eligible'};
        });
        body.timeline.mainWindowIds = ['w-17'];
        const strip = journalBookHtml(journal).split('class="journal-time-strip"')[1].split('</div>')[0];
        expect([...strip.matchAll(/data-window-id="([^"]+)"/g)].map(m => m[1])).toEqual(['w-17', 'w-13', 'w-14']);
        const chips = parseHTML(journalBookHtml(journal)).document.querySelectorAll('.journal-time-strip button');
        expect(chips[0].querySelector('time')!.textContent).toBe('17:00–17:15');
        expect(chips[1].querySelector('time')!.textContent).toBe('余下 13:05–13:15');
        const title = chips[1].querySelector('span')!.textContent;
        expect(title).toBeTruthy();
        expect(chips[1].getAttribute('aria-label')).toBe(`风光 · ${title} · 余下 13:05–13:15`);
    });
    it('keeps the published head and other columns when one chapter awaits reprint', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const editorial = journal.body.editorial!;
        editorial.chapters.portrait = null;
        editorial.pendingGenres.push('portrait');
        const staticHtml = journalStaticEditorialHtml(journal);
        expect(staticHtml).toContain(editorial.frontPage.headline);
        expect(staticHtml).toContain('本篇待补印');
        const book = journalBookHtml(journal).split('</article>');
        expect(book[1]).toContain('本篇待补印');
        expect(book[1]).not.toContain('journal-film-card');
        expect(book[2]).toContain('journal-film-card');
        const paper = newspaperHtml(journal);
        const [main, atlas] = paper.split('<div class="journal-atlas">');
        expect(main).toContain(editorial.frontPage.paragraphs[0]);
        expect(atlas).not.toContain(editorial.frontPage.paragraphs[0]);
        for (const item of journal.body.genres) expect(main).toContain(`data-genre-target="${item.genre}"`);
    });
    it('honors an explicit fixture slot even when reading during a later slot', async () => {
        const f = sharedJournalFixture({ slot: 'morning', now: '2026-11-17T14:30:00+08:00' });
        const journal = await f.readable();
        expect(journal.edition?.slot).toBe('morning');
        expect(journal.recordedEdition?.slot).toBe('morning');
    });
    it('reports initial preparation accurately before weather is available', async () => {
        const f = sharedJournalFixture({ status: 'preparing' });
        const journal = await f.readable();
        expect(journalStatus(journal)).toContain('当地天气已就绪，首期日刊正在准备。');
        journal.latest = null;
        expect(journalStatus(journal)).toContain('正在准备当地天气与首期日刊。');
    });
    it('prints one AQI warning for consecutive risk hours while the first issue is preparing', async () => {
        const f = sharedJournalFixture({
            status: 'preparing', now: '2026-11-17T15:47:00+08:00', aqiByHour: { 15: 155, 16: 156, 17: 157 },
        });
        const journal = await f.readable();
        const paper = newspaperHtml(journal);
        expect(paper).toContain('本期总编手记与外拍专栏正在准备');
        expect(journal.body.risks.filter(risk => risk.code === 'air-quality').length).toBeGreaterThan(3);
        expect(paper.match(/class="briefing-risk"[^>]*>(.*?)<\/div>/s)?.[1]).toBe(
            '<ul><li>15–17 时空气不健康（美国标准 AQI 最高 157），户外别久留</li></ul>',
        );
    });
    it('uses the authoritative issue for paper, all genres, timeline, sunset and no-script', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const body = journal.body;
        body.editorial!.frontPage.headline = '共享正文头条。';
        const html = pageHtml(journal, 8);
        expect(html).toContain('共享正文头条。');
        for (const genre of body.genres) {
            const chapter = body.editorial!.chapters[genre.genre]!;
            expect(html).toContain(chapter.lead);
            expect(detailHtml(journal, `advice-${genre.genre}`, 8)).not.toContain(chapter.lead);
        }
        expect(detailHtml(journal, 'sunset', 8)).toContain('观察结论');
        expect(detailHtml(journal, 'sunset', 8)).not.toContain('技术记录');
        for (const w of body.timeline.windows)
            expect(detailHtml(journal, 'timeline', 8)).toContain(w.id);
        for (const label of ['数据状态', '当前版本', '内容生成', '天气检查', '署名与使用许可'])
            expect(detailHtml(journal, 'sources', 8)).toContain(label);
        expect(detailHtml(journal, 'sources', 8)).not.toMatch(/当前阅读时间|原始证据/);
        expect(html).not.toMatch(/以现场为准|不保证|仅供参考|实际.*仍需.*判断|别抱太大期望|参考价值打折扣/);
    });
    it.each(['structured', 'legacy'] as const)('keeps the lead and risk alert together for a %s window', async version => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const body = journal.body;
        const window = body.timeline.windows[0];
        const lead = '侧光勾出山脊的层次. 暗部适合保留轮廓。';
        const risk = '空气不健康（美国标准 AQI 151–158），户外别久留。';
        window.reasons = [' 侧光勾出山脊的层次。 ', '暗部适合保留轮廓。'];
        window.blockers = [];
        window.qualification = 'eligible';
        window.riskIntervals = version === 'structured' ? [
            { range: window.range, code: 'air-quality', blocking: false, messages: [risk], sourceIds: [] },
        ] : undefined;
        if (version === 'legacy') {
            window.segments = undefined;
            body.risks = [{ start: window.range.start, end: window.range.end, code: 'air-quality', message: risk, sourceIds: [] }];
        }
        const opportunity = body.genres.flatMap(genre => genre.goals).flatMap(goal => goal.opportunities)
            .find(item => item.id === window.opportunityId)!;
        opportunity.reasons = ['暗部适合保留轮廓. 空气不健康（美国标准 AQI 153），户外别久留.'];
        opportunity.unknowns = [];
        body.fusion.opportunities = [];
        body.fusion.windowDecisions = [{ windowId: window.id, preferred: true, reason: lead }];
        const html = detailHtml(journal, `window-${window.id}`, 8);
        const detail = parseHTML(html).document;
        const overview = detail.querySelector('[data-detail-section="overview"]')!;
        expect(overview.querySelector('.detail-window-meta > .detail-status')).not.toBeNull();
        expect(overview.querySelector('.detail-window-meta > .detail-window-model')).not.toBeNull();
        expect(overview.querySelector('.detail-window-lead')!.textContent).toBe(lead);
        expect(detail.querySelectorAll('.detail-kpi-grid > div')).toHaveLength(4);
        expect(detail.querySelectorAll('.detail-risk-list')).toHaveLength(1);
        const alert = overview.querySelector('.detail-risk-list[role="note"]')!;
        expect(overview.querySelector('.detail-window-lead')!.nextElementSibling).toBe(alert);
        expect(alert.querySelector('p.detail-risk-item')!.textContent).toContain(risk);
        expect(alert.querySelector('ul')).toBeNull();
        expect(html).not.toContain('技术记录');
        expect(html).not.toContain('detail-tech');
    });
    it('deduplicates matched opportunity titles in merged window metadata', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const body = journal.body;
        const opportunities = body.genres.find(item => item.genre === 'landscape')!.goals.flatMap(goal => goal.opportunities);
        const [first, second] = opportunities;
        first.title = '低角度轮廓光人像'; first.level = 4;
        second.title = '低角度轮廓光人像'; second.level = 5;
        const windows = body.timeline.windows.filter(window => window.genre === 'landscape').slice(0, 2);
        windows[0].opportunityId = first.id; windows[1].opportunityId = second.id;
        const html = detailHtml(journal, `windows-${windows.map(window => window.id).join(',')}`, 8);
        const model = parseHTML(html).document.querySelector('.detail-window-meta > .detail-window-model')!.textContent;
        expect(model.split('低角度轮廓光人像')).toHaveLength(2);
        expect(model).toContain('4–5 / 5 · 较高至很高');
    });
    it('rates opportunities in their schedule rows and lists only goals without windows below the table', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const item = journal.body.genres.find(item => item.genre === 'landscape')!;
        const goal = item.goals.find(goal => goal.goal === 'distant-layers')!;
        const opportunity = goal.opportunities[0];
        opportunity.level = 4;
        const window = journal.body.timeline.windows.find(window => window.opportunityId === opportunity.id)!;
        journal.body.timeline.windows = [window];
        item.goals = [goal, {
            goal: 'low-angle-relief', windowIds: [], opportunities: [
                { ...opportunity, id: 'other-1', goal: 'low-angle-relief', title: '低角度光下的地形', level: 4 },
                { ...opportunity, id: 'other-2', goal: 'low-angle-relief', title: '低角度光下的地形', level: 5 },
            ],
        }, { goal: 'fog-layers', windowIds: [], opportunities: [] }];
        const html = detailHtml(journal, 'advice-landscape', 8);
        const { document } = parseHTML(html);
        expect([...document.querySelectorAll('.detail-toc-link')].map(node => node.textContent)).toEqual(['相关时段', '参考知识']);
        expect(document.querySelector('tr[data-single-slot] th[scope="row"] .schedule-rating')?.textContent).toBe('较高 · 4/5');
        const other = document.querySelector('[data-detail-section="windows"] .schedule-other-goals')!;
        expect([...other.querySelectorAll('li small')].map(node => node.textContent)).toEqual(['较高至很高 · 4–5/5', '资料不足']);
        expect(other.querySelector('button')).toBeNull();
        expect(document.querySelectorAll('.schedule-slot-chip')).toHaveLength(1);
        expect(html).not.toMatch(/技术记录|模型等级|目标模型评估|detail-goal-times/u);
    });

    it('distinguishes morning and evening blue-hour rows and refreshes the wording of stored reasons', async () => {
        const journal = await sharedJournalFixture().readable();
        const goal = journal.body.genres.find(item => item.genre === 'street')!.goals.find(goal => goal.goal === 'blue-city')!;
        const opportunity = goal.opportunities[0];
        const template = journal.body.timeline.windows.find(window => window.opportunityId === opportunity.id)!;
        const reason = '时段位于计算的蓝调范围内，天空与城市轮廓形成色调关系。';
        const at = (clock: string) => `${journal.localDate}T${clock}:00+08:00`;
        journal.body.timeline.windows = [['06:00', '06:30'], ['17:30', '18:00']].map(([start, end], i) => ({
            ...template, id: `blue-${i}`, status: 'past', range: { start: at(start), end: at(end) }, reasons: [reason],
        }));
        const { document } = parseHTML(journalAdviceHtml(journal, 'street'));
        expect([...document.querySelectorAll('th[scope="row"] strong')].map(node => node.textContent))
            .toEqual(['清晨 · 蓝调城市轮廓', '傍晚 · 蓝调城市轮廓']);
        expect(document.querySelector('.schedule-reason')?.textContent).toBe('蓝调时段可用偏冷的天光衬出建筑剪影。');
    });
    it('prints diagrams, film examples and one footer entry per genre, preferring supplied film stock', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const html = bookHtml(journal);
        const spreads = html.split('<article').slice(1);
        for (const [index, item] of journal.body.genres.entries()) {
            const [left, right] = spreads[index].split('<section class="book-page">').slice(1);
            const chapter = journal.body.editorial!.chapters[item.genre]!;
            expect(left).toContain(chapter.lead);
            expect(right).toContain(chapter.film.note);
            expect(right).not.toContain('示例 · ');
            expect(right).toContain('class="film-can"');
            expect(left).toContain(`data-diagram="${item.genre === 'landscape' ? 'horizon' : item.genre}"`);
            expect(spreads[index].match(/class="paper-action journal-page-link"/g)).toHaveLength(1);
        }
        Object.assign(journal.body.editorial!.chapters.landscape!.film,{type:'彩色反转片',sensitivity:'低感'});
        const landscape = journalBookHtml(journal).split('</article>')[0];
        expect(landscape).toContain('FUJICHROME PROVIA 100F');
        expect(landscape).not.toContain('示例 · ');
    });
    it('matches all nine editorial film combinations to their printed can and caption', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const film = journal.body.editorial!.chapters.landscape!.film;
        const cans = {
            '彩色负片': ['Kodak GOLD 200', 'Kodak ULTRAMAX 400', 'Kodak PORTRA 800'],
            '黑白负片': ['ILFORD DELTA 100', 'ILFORD DELTA 400', 'ILFORD DELTA 3200'],
            '彩色反转片': ['FUJICHROME PROVIA 100F', null, null],
        } as const;
        for (const type of ['彩色负片','黑白负片','彩色反转片'] as const) {
            for (const [i,sensitivity] of (['低感','中感','较高感'] as const).entries()) {
                Object.assign(film,{type,sensitivity});
                const card = journalBookHtml(journal).split('<section class="journal-film-card"')[1].split('</section>')[0];
                expect(card).toContain(`<strong>${type} · ${sensitivity}</strong>`);
                expect(card).toContain(film.note);
                const stock = cans[type][i];
                if (stock) expect(card).toContain(`alt="${stock}"`);
                else {
                    expect(card).toContain(`aria-label="彩色反转片 · ${sensitivity}胶片罐示意"`);
                    expect(card).toContain(`>${sensitivity}</text>`);
                    expect(card).not.toContain('100F');
                }
            }
        }
    });
    it('renders complete authored prose and groups repeated data gaps once per sheet', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const body = journal.body;
        const landscape = body.genres.find(g => g.genre === 'landscape')!;
        const windows = body.timeline.windows.filter(w => w.genre === 'landscape');
        expect(windows.length).toBeGreaterThan(1);
        const historic = '天气预报：云量较少。天文计算：17:00–17:16 为蓝调。摄影推断：保留天际线。';
        const diagnostic = '天气证据：COVERAGE_INCOMPLETE';
        const translated = '部分时段预报覆盖不完整';
        const method = '测试用光线推断方法。';
        body.editorial!.frontPage.genreHighlights.landscape = historic;
        landscape.state.state = 'no-opportunity';
        for (const window of windows) {
            window.status = 'past';
            window.qualification = 'eligible';
        }
        for (const opportunity of landscape.goals.flatMap(goal => goal.opportunities).filter(item =>
            windows.some(window => window.opportunityId === item.id))) opportunity.unknowns.push(diagnostic);
        const unrelated = body.genres.find(genre => genre.genre === 'street')!.goals.flatMap(goal => goal.opportunities)[0];
        const unrelatedGap = '缺少街拍路段的风速预报';
        unrelated.unknowns.push(unrelatedGap);
        body.fusion.windowDecisions = windows.map(w => ({windowId: w.id, preferred: false, reason: '同一条时段取舍。物理分项3.00，画面价值3.00。'}));
        for (const component of body.lightSequence) {
            component.unknowns.push(diagnostic);
            component.approximations.push(method);
        }
        body.unknowns.push(diagnostic);
        journal.invalidationReasons.push('computation-authority-changed');
        const paper = newspaperHtml(journal);
        const detail = (kind: string) => detailHtml(journal, kind, 8);
        expect(paper).toContain(historic);
        expect(paper).toContain('<span class="state-pill" data-state-tone="muted">今日已结束</span>');
        expect(detail('advice-landscape')).not.toContain(historic);
        for (const html of [detail('advice-landscape'), detail('timeline'), detail('overview')]) {
            const note = parseHTML(html).document.querySelectorAll('.detail-main > .detail-data-note:last-child[aria-label="数据说明"]');
            expect(note).toHaveLength(1);
            expect(note[0].textContent!.split(translated)).toHaveLength(2);
            expect(note[0].textContent).not.toContain('同一条时段取舍');
            expect(html).not.toContain('detail-tech');
        }
        expect(detail('timeline')).toContain(unrelatedGap);
        expect(detail('advice-landscape')).not.toContain(unrelatedGap);
        expect(detail('overview')).not.toContain(method);
        expect(detail('overview')).not.toContain('detail-tech');
        expect(detail('sources')).toContain('日刊采用的计算依据或版本已更新。');
        expect(detail('sources')).not.toContain('当前阅读时间');
        expect(detail('sources').split(translated)).toHaveLength(2);
        expect(detail(`window-${windows[0].id}`)).toContain('detail-kpi-grid');
        expect(detail(`window-${windows[0].id}`)).not.toContain('detail-tech');
        expect([paper, detail('advice-landscape'), detail('timeline'), detail('overview'), detail('sunset'), detail(`window-${windows[0].id}`)].join(''))
            .not.toMatch(/纸面短段|当前无符合资格的主推窗口|天气条件可用|COVERAGE_INCOMPLETE|物理分项3\.00/);
        Object.assign(windows[0], {status: 'ongoing', qualification: 'unknown', remainingRange: windows[0].range});
        const uncertainWindow = detail(`window-${windows[0].id}`);
        expect(uncertainWindow).toContain('气象风险资料不足');
        expect(uncertainWindow).not.toContain('余下时段');
        expect(uncertainWindow).not.toContain('可用时段');
    });

    it('uses one reading shell for every article and groups the schedule by time status', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const detail = (kind: string) => detailHtml(journal, kind, 8);
        const window = journal.body.timeline.windows[0];
        const grouped = journal.body.timeline.windows.slice(0, 2).map(w => w.id).join(',');
        const kinds = ['overview', 'timeline', `window-${window.id}`, 'window-retired', 'advice-landscape',
            'advice-portrait', 'advice-street', 'sunset', `windows-${grouped}`, 'sources'];
        for (const kind of kinds) {
            const html = detail(kind);
            expect(html.match(/<h2>/g)).toHaveLength(1);
            if (kind === 'timeline' || /^windows?-/u.test(kind)) expect(html).not.toContain('class="detail-toc"');
            else expect(html).toContain('<nav class="detail-toc" aria-label="详情目录">');
            expect(html).toContain('<div class="detail-main">');
            const targets = [...html.matchAll(/data-toc-target="([^"]+)"/g)];
            for (const [, id] of targets) expect(html).toContain(`id="detail-sec-${id}" data-detail-section="${id}"`);
            if (kind !== 'sources') {
                expect(html, kind).not.toContain('主要判断理由');
                expect(parseHTML(html).document.querySelector('[data-detail-section="evidence"], [data-toc-target="evidence"], .detail-telemetry-summary'), kind).toBeNull();
            }
        }
        const timeline = detail('timeline');
        expect(parseHTML(detail('window-retired')).document.querySelector('.detail-main > .note')?.textContent).toBe('新一期已重新安排拍摄时段。');
        expect(timeline.match(/data-timeline-genre=/g)).toHaveLength(4);
        const {document} = parseHTML(timeline);
        const slots = [...document.querySelectorAll('.schedule-slot-chip')];
        expect(document.querySelector('.timeline-header-meta')?.textContent).toMatch(/日出 \d\d:\d\d日落 \d\d:\d\d共 \d+ 段/u);
        expect(document.querySelector('[data-detail-section="overview"], [data-detail-section="past"] h3')).toBeNull();
        expect(document.querySelectorAll('.schedule-slot-arrow[aria-hidden="true"]')).toHaveLength(slots.length);
        expect(document.querySelector('.detail-main > :first-child')?.className).toBe('timeline-filter-bar');
        expect(document.querySelector('[data-timeline-genre="all"] small')?.textContent).toBe(`(${slots.length})`);
        expect(document.querySelector('[data-timeline-period="all"] small')?.textContent).toBe(`(${slots.length})`);
        for (const genre of ['landscape', 'portrait', 'street']) {
            const groups = [...document.querySelectorAll(`.schedule-genre-group[data-window-genre="${genre}"]`)];
            let total = 0;
            for (const group of groups) {
                const count = group.querySelectorAll('.schedule-slot-chip').length;
                expect(group.querySelector('.schedule-genre-heading small')?.textContent).toBe(`${count} 段`);
                total += count;
            }
            expect(document.querySelector(`[data-timeline-genre="${genre}"] small`)?.textContent).toBe(`(${total})`);
        }
        for (const key of ['morning', 'daytime', 'evening']) {
            const count = slots.filter(chip => chip.matches(`[data-window-periods~="${key}"]`)).length;
            expect(document.querySelector(`[data-timeline-period="${key}"]`)?.textContent).toContain(`(${count})`);
        }
        for (const table of document.querySelectorAll('.window-schedule-table')) {
            expect([...table.querySelectorAll('thead th')].map(th => th.textContent)).toEqual(['机会', '时段', '取舍说明']);
        }
        const [pendingLandscape, pastLandscape] = journal.body.timeline.windows.filter(window => window.genre === 'landscape');
        pendingLandscape.status = 'future';
        pastLandscape.status = 'past';
        const advice = parseHTML(detail('advice-landscape')).document;
        expect(advice.querySelector('h2')?.textContent).toBe('风光 · 气象依据与参考知识');
        expect(advice.querySelector('.schedule-genre-heading, .schedule-other-goals')).toBeNull();
        expect(advice.querySelector('.timeline-past-group')?.hasAttribute('open')).toBe(false);
        const ids = [...timeline.matchAll(/data-detail="windows?-([^"]+)"/gu)].flatMap(([, value]) => value.split(','));
        expect(ids.sort()).toEqual(journal.body.timeline.windows.map(w => w.id).sort());
        expect(timeline).toContain('<details class="timeline-past-group">');
        for (const row of journal.body.timeline.windows) row.status = 'past';
        const finished = parseHTML(detail('timeline')).document;
        expect(finished.querySelector('[data-detail-section="active"], .timeline-past-group')).toBeNull();
        expect(finished.querySelector('[data-detail-section="past"] h3')?.textContent).toContain('今日已结束');
        expect(finished.querySelector('.timeline-schedule-status')?.textContent).toMatch(/今日可拍时段均已结束。明早清晨蓝调 \d\d:\d\d/u);
        const finishedAdvice = parseHTML(detail('advice-landscape')).document;
        const finishedSlots = finishedAdvice.querySelectorAll('.schedule-slot-chip');
        expect(finishedAdvice.querySelector('[data-detail-section="windows"] > .note')?.textContent)
            .toBe(`今日 ${finishedSlots.length} 段拍摄时段均已结束。`);
        expect(finishedAdvice.querySelector('.timeline-past-group')).toBeNull();
        expect(finishedAdvice.querySelector('.window-schedule-table')).not.toBeNull();
        journal.body.timeline.windows = [];
        const empty = parseHTML(detail('timeline')).document;
        expect(empty.querySelector('.detail-main')?.textContent?.trim()).toBe('当天缺少可评价的拍摄时段。');
        expect(empty.querySelector('.timeline-filter-bar, .window-schedule-table, h3')).toBeNull();
        const emptyAdvice = parseHTML(detail('advice-landscape')).document;
        expect(emptyAdvice.querySelector('[data-detail-section="windows"] > .note')?.textContent).toBe('当天缺少可评价的拍摄时段。');
        expect(emptyAdvice.querySelector('.state-pill, .window-schedule-table')).toBeNull();
    });

    it('places a single paragraph-based risk alert before the first section when risks exist', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const body = journal.body;
        const window = body.timeline.windows[0];
        const message = '空气不健康（美国标准 AQI 155），户外别久留。';
        const riskRange = { ...window.range, end: new Date(Date.parse(window.range.start) + 60_000).toISOString() };
        const risks = [{ ...riskRange, code: 'air-quality' as const, message, sourceIds: [] }];
        body.timeline.windows = [window];
        body.sunset.windows = [];
        body.sunset.evaluationRanges = [riskRange];
        window.blockers = [];
        const kinds = ['overview', 'timeline', `advice-${window.genre}`, 'sunset'];
        const detail = (kind: string) => parseHTML(detailHtml(journal, kind, 8)).document;

        body.risks = risks;
        window.riskIntervals = [{ range: riskRange, code: 'air-quality', blocking: false, messages: [message], sourceIds: [] }];
        for (const kind of kinds) {
            const doc = detail(kind);
            const alerts = doc.querySelectorAll('.detail-risk-list');
            const main = doc.querySelector('.detail-main')!;
            expect(alerts, kind).toHaveLength(1);
            const [alert] = alerts;
            expect(alert.getAttribute('role')).toBe('note');
            expect(alert.parentElement).toBe(main);
            if (kind === 'timeline') {
                expect(main.firstElementChild?.className).toBe('timeline-filter-bar');
                expect(alert.nextElementSibling?.classList.contains('timeline-schedule-status')).toBe(true);
            } else {
                expect(alert.nextElementSibling).toBe(main.querySelector('section'));
                expect(main.firstElementChild).toBe(alert);
            }
            if (kind === 'timeline' || kind.startsWith('advice-')) {
                expect(main.querySelector('.schedule-reason')?.textContent).not.toContain(message);
                expect(main.querySelector('.schedule-reason-risk')?.textContent).toMatch(/\d\d:\d\d–\d\d:\d\d AQI 155/u);
            }
            expect(alert.children).toHaveLength(1);
            expect(alert.firstElementChild?.matches('p.detail-risk-item')).toBe(true);
            expect(alert.querySelector('p strong')?.textContent).toBe('气象风险提示');
            expect(alert.querySelector('p time')).not.toBeNull();
            expect(alert.textContent).toContain(message);
        }

        window.riskIntervals[0].range = window.range;
        expect(detail('timeline').querySelector('.detail-risk-item time')).toBeNull();
        const distinct = ['阵风较强。', '雷暴临近。', '浓雾持续。', '道路湿滑。', '降水增多。', '气温下降。'];
        window.riskIntervals.unshift(...distinct.map(text => ({
            range: window.range, code: 'strong-wind' as const, blocking: false, messages: [text], sourceIds: [],
        })));
        const truncated = detail('timeline');
        expect(truncated.querySelector('.detail-risk-list')?.textContent).not.toContain(message);
        expect(truncated.querySelector('.schedule-reason')?.textContent).toContain(message);
        expect(truncated.querySelector('.schedule-reason-risk')).toBeNull();
        body.risks = [];
        window.riskIntervals = [];
        for (const kind of [...kinds, `window-${window.id}`]) expect(detail(kind).querySelector('.detail-risk-list'), kind).toBeNull();
    });

    it('omits nighttime radiation pairing and combines daytime gaps and divergence in one data note', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const body = journal.body;
        const night = body.lightSequence.find(component => component.phase === 'night')!;
        const day = body.lightSequence.find(component => component.phase === 'day')!;
        const rawPair = '缺少同源同区间的水平直射与散射辐射配对';
        const pair = '缺少同来源的直射与散射辐射配对数据';
        night.unknowns = [rawPair, `${pair}。`, 'UNKNOWN_DIAGNOSTIC', '', '。'];
        day.unknowns = [
            'COVERAGE_INCOMPLETE', '部分时段预报覆盖不完整.',
            '受光云位置超出高度场空间支持', '部分天气来源在本时段达到显著分歧阈值。',
            '对应预报区间总短波辐射约500瓦/平方米。', '太阳事件按地点坐标与北京时间日期计算。',
        ];
        body.lightSequence = [night, day];
        const detail = () => parseHTML(journalLightHtml(journal)).document;
        const noteSelector = '.detail-main > .detail-data-note[aria-label="数据说明"]:last-child';
        expect(detail().querySelector(noteSelector)?.querySelector('span')?.textContent).toBe(
            '部分时段预报覆盖不完整；远方受光云层位置超出高空预报覆盖范围；多家天气预报在该时段结论分歧较大。',
        );

        day.unknowns.push(`${rawPair}。`, `${pair}.`);
        const notes = detail().querySelectorAll('.detail-data-note');
        expect(notes).toHaveLength(1);
        expect(notes[0].querySelector('span')?.textContent?.split(pair)).toHaveLength(2);
        expect(notes[0].textContent?.endsWith(`${pair}。`)).toBe(true);
        body.lightSequence = [night];
        expect(detail().querySelector('.detail-data-note')).toBeNull();
    });

    it('keeps window and segment data gaps in the note and drops radiation pairing for a night window', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const body = journal.body;
        const window = body.timeline.windows[0];
        const opportunity = body.genres.flatMap(genre => genre.goals).flatMap(goal => goal.opportunities)
            .find(item => item.id === window.opportunityId)!;
        const rawPair = '缺少同源同区间的水平直射与散射辐射配对。';
        const pair = '缺少同来源的直射与散射辐射配对数据';
        const cloudGap = '远方受光云层位置超出高空预报覆盖范围';
        opportunity.unknowns = ['COVERAGE_INCOMPLETE', rawPair];
        const segment = { ...window.segments![0], phase: 'night' as const, unknowns: [pair, '受光云位置超出高度场空间支持'] };
        window.segments = [segment, { ...segment, unknowns: [rawPair] }];
        window.reasons = ['侧光适合保留远景轮廓。'];
        body.timeline.windows = [window];
        const light = { ...body.lightSequence[0], range: window.range };
        body.lightSequence = [{ ...light, phase: 'night' }];
        const detail = () => parseHTML(journalWindowHtml(journal, window.id)).document;
        const night = detail();
        expect(night.querySelector('.detail-data-note span')?.textContent).toBe(`部分时段预报覆盖不完整；${cloudGap}。`);
        expect(night.querySelector('[data-detail-section="segments"]')?.textContent).not.toContain(cloudGap);
        for (const html of [journalTimelineDetailHtml(journal), journalAdviceHtml(journal, window.genre)]) {
            expect(parseHTML(html).document.querySelector('.detail-data-note span')?.textContent).toBe('部分时段预报覆盖不完整。');
        }
        body.lightSequence = [{ ...light, phase: 'day' }];
        expect(detail().querySelector('.detail-data-note span')?.textContent).toBe(`部分时段预报覆盖不完整；${pair}；${cloudGap}。`);
    });

    it('prioritizes useful schedule reasons without adding numeric evidence to the data note', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const body = journal.body;
        const window = body.timeline.windows[0];
        body.timeline.windows = [window];
        const opportunity = body.genres.flatMap(g => g.goals.flatMap(goal => goal.opportunities))
            .find(o => o.id === window.opportunityId)!;
        const aod = '550纳米整柱AOD为0.10。';
        const radiation = '对应预报区间总短波辐射约500瓦/平方米。';
        const windowReason = '侧光能勾出地形轮廓。';
        const opportunityReason = '远景轮廓适合叠出层次。';
        const decision = '优先给宽画幅留出取景时间。';
        const blocker = '阵风较强，改从室内取景。';
        const html = () => detailHtml(journal, 'timeline', 8);
        const reason = () => html().match(/<td class="schedule-reason">([^<]*)<\/td>/u)?.[1];
        window.qualification = 'blocked';
        window.blockers = ['NEW_RISK_DIAGNOSTIC', blocker];
        window.reasons = [aod, windowReason];
        opportunity.reasons = [opportunityReason];
        body.fusion.windowDecisions = [{windowId: window.id, preferred: false, reason: `${aod}${decision}`}];
        expect(reason()).toBe(blocker);

        window.blockers = [];
        window.qualification = 'eligible';
        expect(reason()).toBe(decision);
        delete body.fusion.windowDecisions;
        expect(reason()).toBe(windowReason);
        window.reasons = [aod, 'NEW_EVIDENCE_DIAGNOSTIC'];
        expect(reason()).toBe(opportunityReason);

        opportunity.reasons = [radiation];
        opportunity.action = '先沿岸线安排前景。再补拍近处细节。';
        expect(reason()).toBe('气溶胶光学厚度预报为 0.10。');
        expect(detailHtml(journal, `window-${window.id}`, 8)).not.toContain(opportunity.action);
        opportunity.unknowns = [radiation, 'NEW_EVIDENCE_DIAGNOSTIC'];
        expect(html()).not.toContain('detail-data-note');
        expect(html()).not.toContain(radiation);
        expect(html()).not.toContain('detail-tech');
        expect(html()).not.toContain('NEW_EVIDENCE_DIAGNOSTIC');

        window.qualification = 'unknown';
        expect(reason()).toBe('气溶胶光学厚度预报为 0.10。');
    });

    it('merges touching rows across interleaved opportunities and retains each segment in the detail sheet', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const read = journal, body = read.body;
        const landscape = body.genres.find(genre => genre.genre === 'landscape')!;
        const [firstOpportunity, anotherOpportunity] = landscape.goals.flatMap(goal => goal.opportunities);
        firstOpportunity.title = '远景与天际线';
        anotherOpportunity.title = '低角度光下的地形';
        const original = body.timeline.windows.find(w => w.genre === 'landscape')!;
        const temperature = read.observer!.series.find(s => s.field === 'temperature')!;
        temperature.id = `evidence:${'a'.repeat(64)}`;
        const instant = (time: string) => `2026-11-17T${time}:00+08:00`;
        const span = (start: string, end: string) => ({ start: instant(start), end: instant(end) });
        const segment = (id: string, start: string, end: string, aqi: number, aod = '0.45'): typeof original => ({
            ...original, segments: undefined, riskIntervals: undefined, id, range: span(start, end), opportunityId: firstOpportunity.id,
            qualification: 'blocked', status: 'past', remainingRange: null, remainingMinutes: 0, short: false,
            reasons: [`550纳米整柱AOD为${aod}。`, '云层柔光。'], blockers: [`空气不健康（美国标准 AQI ${aqi}），阵风 12.5 米/秒，户外别久留。`],
            evidenceIds: [temperature.id], astronomicalRanges: [{ phase: 'golden', range: span('06:22', '07:22') }],
            weatherCoverage: [{ evidenceId: temperature.id, validRange: span('06:00', '07:00'), validTime: instant('07:00'), nativeStepSeconds: 3600, outputStepSeconds: 3600 }],
        });
        const first = segment('far-a', '06:22', '06:32', 160);
        const repeated = segment('far-repeat', '06:32', '06:51', 160);
        const middle = segment('far-b', '06:51', '07:00', 161);
        const interleaved = { ...segment('terrain', '06:51', '07:00', 161), opportunityId: anotherOpportunity.id };
        const last = segment('far-c', '07:00', '07:22', 165, '0.49');
        const gap = segment('far-gap', '07:23', '08:00', 165);
        body.timeline.windows = [first, repeated, middle, interleaved, last, gap];
        delete body.fusion.windowDecisions;
        const goal = landscape.goals.find(goal => goal.opportunities.includes(firstOpportunity))!;
        goal.windowIds = [first.id, repeated.id, middle.id, last.id, gap.id];
        const before = structuredClone(body.timeline.windows);
        const detail = (kind: string) => detailHtml(read, kind, 8);
        const timeline = detail('timeline');
        expect(parseHTML(timeline).document.querySelector('[data-detail-section="past"] h3 small')?.textContent).toBe('共 3 段（合并自 6 个子段）');
        expect(timeline).toContain('风光</span> <small>(3)</small>');
        expect(timeline).toContain('<time>06:22–07:22</time><small class="schedule-slot-meta">4段</small>');
        const summary = '空气不健康（美国标准 AQI 160–165），阵风 12.5 米/秒，户外别久留。';
        expect(timeline).toContain(`<td class="schedule-reason">${summary}</td>`);
        expect(timeline.indexOf('data-detail="windows-far-a,far-repeat,far-b,far-c"')).toBeLessThan(timeline.indexOf('data-detail="window-terrain"'));
        expect(timeline).toContain('data-detail="window-far-gap"');
        expect(detail('advice-landscape')).toContain('今日 3 段拍摄时段均已结束。');

        const groupKey = 'windows-far-a,far-repeat,far-b,far-c';
        const bar = parseHTML(newspaperHtml(read)).document.querySelector(`.tl-opp-bar[data-detail="${groupKey}"]`);
        expect(bar?.getAttribute('data-window-id')).toBe('far-a');
        expect(pageHtml(read, 8)).toContain(`id="static-${groupKey}"`);

        const group = detail('windows-far-c,far-b,far-repeat,far-a');
        const groupDoc = parseHTML(group).document;
        expect(groupDoc.querySelector('h2')?.textContent).toBe('远景与天际线 · 06:22–07:22');
        const overview = groupDoc.querySelector('[data-detail-section="overview"]')!;
        expect(overview.querySelector('.detail-window-meta')!.textContent).toContain('共合并 4 个连续子时段');
        expect(overview.querySelector('.detail-window-lead')!.textContent).toBe('暂停这段时间的户外拍摄。');
        expect(overview.querySelector('.detail-risk-list > .detail-risk-item')!.textContent).toContain(summary);
        expect(groupDoc.querySelectorAll('.detail-risk-list')).toHaveLength(1);
        expect(overview.textContent).not.toContain('改从室内取景');
        expect(groupDoc.querySelector('[data-detail-section="segments"] details')).toBeNull();
        expect(groupDoc.querySelector('.detail-segments-summary')!.textContent).toBe('共 3 段（归并自 4 个子时段）');
        const segments = group.split('aria-label="包含子时段"')[1].split('</table>')[0];
        expect([...segments.matchAll(/<time>([^<]+)<\/time>/gu)].map(([, value]) => value))
            .toEqual(['06:22–06:51', '06:51–07:00', '07:00–07:22']);
        for (const aqi of [160, 161, 165]) expect(segments).toContain(`AQI ${aqi}`);
        const solar = groupDoc.querySelector('.detail-kpi-grid + .detail-window-solar')!;
        expect(solar.querySelector('dt')!.textContent).toBe('天文交叠');
        expect(solar.querySelector('dd')!.textContent).toBe('黄金 06:22–07:22');
        expect(group).toContain('detail-kpi-grid');
        expect(group).not.toContain('涉及序列');
        expect(group).not.toContain('0.10–0.49');
        expect(group).not.toContain('气溶胶光学厚度预报为');
        expect(group).not.toContain(temperature.id);
        expect(detail('windows-missing,far-a')).toBe(detail('window-far-a'));
        expect(detail('window-far-a')).not.toContain(temperature.id);
        expect(detail('windows-missing')).toContain('该时段已更新');
        const identical = detail('windows-far-a,far-repeat');
        expect(identical).toContain('共合并 2 个连续子时段');
        expect(identical).toContain(`<div class="detail-risk-list" role="note">`);
        expect(identical).toContain(first.blockers[0]);
        expect(identical).not.toMatch(/data-toc-target="segments"|data-detail-section="segments"/u);
        expect(parseHTML(detail('windows-far-c,far-gap')).document.querySelectorAll('[aria-label="包含子时段"] tbody tr')).toHaveLength(2);
        expect(body.timeline.windows).toEqual(before);

        body.timeline.windows = [
            { ...first, range: span('06:22', '06:51'), status: 'ongoing', remainingRange: span('06:30', '06:51'), remainingMinutes: 21 },
            { ...middle, status: 'ongoing', remainingRange: middle.range, remainingMinutes: 9 },
        ];
        expect(detail('timeline')).toContain('进行中 · 剩 30 分');
        const meta = parseHTML(detail('windows-far-a,far-b')).document.querySelector('.detail-window-meta')!.textContent;
        expect(meta).not.toContain('完整窗口');
        expect(meta).toContain('余下时段 06:30–07:00');
    });

    it.each([5, 6])('uses the segment disclosure threshold at %i rows for structured and merged windows', async count => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const body = journal.body;
        const window = body.timeline.windows[0];
        const segment = window.segments![0];
        const at = (minute: number) => `2026-11-17T10:${String(minute).padStart(2, '0')}:00+08:00`;
        const span = (minute: number) => ({ start: at(minute), end: at(minute + 5) });
        window.segments = Array.from({ length: count }, (_, index) => ({ ...segment, range: span(index * 5) }));
        window.range = { start: at(0), end: at(count * 5) };
        const merged = Array.from({ length: count + 1 }, (_, index) => ({
            ...window, id: `threshold-${index}`, range: span(index * 5), segments: undefined, riskIntervals: undefined,
            blockers: [], reasons: [index < 2 ? '沿岸取景。' : `向第 ${index} 座桥取景。`],
        }));
        body.timeline.windows = [window, ...merged];
        const keys = [`window-${window.id}`, `windows-${merged.map(item => item.id).join(',')}`];
        for (const [index, key] of keys.entries()) {
            const detail = parseHTML(detailHtml(journal, key, 8)).document;
            const section = detail.querySelector('[data-detail-section="segments"]')!;
            const table = section.querySelector('table[aria-label="包含子时段"]')!;
            expect(table.querySelectorAll('tbody tr')).toHaveLength(count);
            expect(section.querySelector('.timeline-past-group')).toBeNull();
            if (count === 5) {
                expect(section.querySelector('details')).toBeNull();
                expect(table.parentElement).toBe(section);
                if (index === 1) expect(section.querySelector('.detail-segments-summary')!.textContent).toBe('共 5 段（归并自 6 个子时段）');
            } else {
                const disclosure = section.querySelector('details.detail-segments-disclosure')!;
                expect(disclosure.hasAttribute('open')).toBe(false);
                const label = index === 0 ? '全部 6 个子时段明细' : '分段变化明细 · 共 6 段（归并自 7 个子时段）';
                expect(disclosure.querySelector('summary > .disclosure-closed')!.textContent).toBe('展开' + label);
                expect(disclosure.querySelector('summary > .disclosure-open')!.textContent).toBe('收起' + label);
                expect(table.parentElement).toBe(disclosure);
            }
        }
    });

    it.each(['v1', 'v2'] as const)('uses identical %s targets for the paper, handbook, advice, timeline and static links', async version => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const body = journal.body;
        const base = body.timeline.windows.find(window => window.genre === 'landscape')!;
        const light = base.segments![0];
        const at = (hour: number) => `2026-11-17T${hour}:00:00+08:00`;
        body.timeline.windows = (['mixed', 'clear', 'mixed'] as const).map((transparency, i) => {
            const range = { start: at(12 + i), end: at(13 + i) };
            return { ...base, id: 'slot-' + i, status: 'future', short: false, remainingMinutes: 60, range, remainingRange: range,
                reasons: ['沿江岸取景。'], segments: version === 'v2' ? [{ ...light, range, transparency }] : undefined,
                riskIntervals: version === 'v2' ? [] : undefined };
        });
        body.timeline.mainWindowIds = ['slot-1'];
        body.timeline.waitingWindowIds = ['slot-2'];
        const slots = buildUnifiedWindowSlots(body);
        const keys = version === 'v1' ? ['windows-slot-0,slot-1,slot-2'] : ['window-slot-0', 'window-slot-1', 'window-slot-2'];
        expect(slots.map(s => s.detailKey)).toEqual(keys);
        expect(slots.filter(s => s.isMain)).toHaveLength(1);
        const targets = (html: string, selector: string) => [...parseHTML(html).document.querySelectorAll(selector)]
            .map(node => [node.getAttribute('data-detail'), node.getAttribute('data-window-id')]).sort();
        const expected = slots.map(s => [s.detailKey, s.primaryId]).sort();
        const paper = newspaperHtml(journal);
        const advice = journalAdviceHtml(journal, 'landscape');
        for (const [html, selector] of [
            [paper, '.tl-opp-bar'], [paper, '.journal-guide-windows [data-window-id]'],
            [journalBookHtml(journal), '.journal-time-strip button'],
            [advice, '.schedule-slot-chip'], [journalTimelineDetailHtml(journal), '.schedule-slot-chip'],
        ]) expect(targets(html, selector)).toEqual(expected);
        body.editorial = null;
        expect(targets(journalBookHtml(journal), '.chapter-candidates button')).toEqual(expected);
        const staticPage = pageHtml(journal, 8);
        for (const key of keys) {
            expect(staticPage).toContain(`href="#static-${key}"`);
            expect(staticPage).toContain(`id="static-${key}"`);
        }
    });

    it('prints blocked rain rates as a range and locates AQI advisories inside a longer window', async () => {
        const f = sharedJournalFixture({ aqiByHour: { 8: 151, 9: 158, 11: 161 } });
        const journal = await f.readable();
        const body = journal.body;
        const slot = buildUnifiedWindowSlots(body).find(s => s.goal === 'distant-layers')!;
        expect(slot.reason).toContain('能见度充足且大气通透，适合表现远景层次。');
        expect(slot.reason).toContain('08:00–10:00 空气不健康（美国标准 AQI 151–158）');
        const detail = parseHTML(journalWindowHtml(journal, slot.primaryId)).document;
        const riskItems = detail.querySelectorAll('[data-detail-section="overview"] .detail-risk-list .detail-risk-item');
        expect(riskItems[0].textContent).toBe('户外健康提示 · 08:00–10:00 空气不健康（美国标准 AQI 151–158），户外别久留。');
        expect(riskItems[1].textContent).toBe('户外健康提示 · 11:00–12:00 空气不健康（美国标准 AQI 161），户外别久留。');
        expect(detail.querySelectorAll('.detail-risk-list')).toHaveLength(1);
        expect(detail.querySelector('.detail-window-model')!.textContent).toContain('4–5 / 5 · 较高至很高');
        const window = slot.windows[0];
        window.qualification = 'blocked';
        window.blockers = [5.5, 7.2, 7.8].map(rate => `雨势较大（约 ${rate} 毫米/小时），别安排户外拍摄。`);
        expect(buildUnifiedWindowSlots(body, [window])[0].reason).toBe('雨势较大（约 5.5–7.8 毫米/小时），别安排户外拍摄。');
    });

    it('sets the clock, clipped bands, current segment and compact weather brief from the same slot', async () => {
        const journal = await sharedJournalFixture().readable();
        const { body, weather } = journal;
        const window = body.timeline.windows.find(w => w.genre === 'landscape')!;
        const at = (clock: string) => `${journal.localDate}T${clock}:00+08:00`;
        const span = (start: string, end: string) => ({ start: at(start), end: at(end) });
        const advisory = span('08:00', '10:00');
        const first = { ...window.segments![0], level: 3 as const };
        window.range = span('08:00', '17:46');
        window.status = 'ongoing';
        window.qualification = 'eligible';
        window.remainingRange = span('08:58', '17:46');
        window.remainingMinutes = 528;
        window.segments = [{ ...first, range: advisory }, { ...first, range: span('10:00', '17:46') }];
        window.riskIntervals = [{ code: 'air-quality', blocking: false, range: advisory,
            messages: ['空气不健康（美国标准 AQI 151–154），户外别久留。'], sourceIds: [] }];
        window.astronomicalRanges = [{ phase: 'golden', range: span('16:05', '17:36') },
            { phase: 'blue', range: span('17:36', '18:01') }];
        const initialLight = body.lightSequence[0];
        body.lightSequence = (['mixed', 'mixed', 'direct', 'twilight'] as const).map((value, i) => ({
            ...initialLight, range: span(['08:00', '09:00', '10:00', '17:36'][i], ['09:00', '10:00', '17:36', '17:46'][i]),
            directDiffuse: { ...initialLight.directDiffuse, value, state: 'assessed' },
        }));
        for (let i = 8; i <= 17; i++) {
            const hour = weather.hours[i], reading = weather.interpretation.hours[i];
            hour.weather.windFrom.value = i < 11 ? 225 : 180;
            hour.weather.windSpeed.value = i < 11 ? 3 : 6;
            hour.weather.windGust.value = i === 8 ? 12 : i === 9 ? 14 : 3;
            hour.weather.temperature.value = i === 8 ? 20 : 30;
            hour.weather.visibility.value = i === 8 ? 24_000 : 24_100;
            hour.air.referenceAqi.value = i === 8 ? 151 : i === 9 ? 154 : 107;
            reading.sky = { ...reading.sky, key: i === 14 ? 'drizzle' : i < 12 ? 'clear' : 'partly',
                label: i === 14 ? '毛毛雨' : i < 12 ? '晴' : '少云' };
            reading.rain = { ...reading.rain, key: i === 14 ? 'light' : 'none', label: i === 14 ? '小雨' : '无雨' };
        }
        const render = () => parseHTML(journalWindowHtml(journal, window.id)).document;
        const doc = render();
        expect(doc.querySelector('h2')?.textContent).toMatch(/ · 08:00–17:46$/u);
        expect(doc.querySelector('.detail-toc, [data-detail-section="overview"] h3')).toBeNull();
        const meta = doc.querySelector('.detail-window-meta')!.textContent;
        expect(meta).toContain('进行中 · 剩 8 小时 48 分');
        expect(meta).toContain('风光 · 光影条件 3 / 5 · 一般');
        expect(meta).toContain('余下时段 08:58–17:46');
        expect(meta).not.toMatch(/完整窗口|远景与天际线/u);
        const timeline = doc.querySelector('.detail-window-timeline')!;
        expect(timeline.previousElementSibling?.classList.contains('detail-risk-list')).toBe(true);
        expect(timeline.querySelector('[role="img"]')?.getAttribute('aria-label'))
            .toContain('08:00–10:00 健康提示；16:05–17:36 黄金；17:36–17:46 蓝调；08:58 当前北京时间');
        expect([...timeline.querySelectorAll('.detail-strip-ticks time')].map(node => node.textContent)).toEqual(['08:00', '10:00', '16:05', '17:46']);
        const strip = timeline.querySelector('.detail-window-strip')!;
        const percent = (selector: string, property: string) => parseFloat((strip.querySelector(selector) as HTMLElement).style.getPropertyValue(property));
        expect(percent('.detail-strip-now', '--strip-start')).toBeCloseTo(58 / 586 * 100);
        expect(percent('[data-strip-kind="health"]', '--strip-width')).toBeCloseTo(120 / 586 * 100);
        expect(percent('[data-strip-kind="blue"]', '--strip-width')).toBeCloseTo(10 / 586 * 100);
        const rows = [...doc.querySelectorAll('.detail-kpi-grid dd')].map(node => node.textContent);
        expect(rows[0]).toContain('云隙混合光 → 阳光直射 → 晨昏暮光');
        expect(rows[1]).toBe('晴至少云，14:00–15:00 毛毛雨 · 20–30°C');
        expect(rows[2]).toBe('西南至南风 2–4 级 · 阵风 6–7 级（08:00–10:00） · 能见度 24 公里');
        expect(rows[3]).toBe('14:00–15:00 毛毛雨 · 空气不健康（08:00–10:00） · AQI 107–154');
        expect(doc.querySelector('tr[aria-current="time"]')?.textContent).toMatch(/08:00–10:00.*AQI 151–154.*阵风 6–7 级/u);
        expect(doc.querySelector('[data-detail-section="segments"] tr:last-child .detail-segment-cue')?.textContent).toBe('毛毛雨');
        expect(doc.querySelector('.detail-window-actions a')?.getAttribute('data-hour')).toBe('08');
        expect(doc.querySelector('.detail-window-actions a')?.getAttribute('href')).toBe('#static-hours');
        weather.hours[8].weather.visibility.value = 3_500;
        for (let i = 9; i <= 17; i++) weather.hours[i].weather.visibility.value = 8_200;
        window.remainingMinutes = 60;
        window.remainingRange = span('16:46', '17:46');
        const later = render();
        expect(later.querySelector('.detail-kpi-grid')?.textContent).toContain('3.5–8.2 公里');
        expect(later.querySelector('.detail-status')?.textContent).toBe('进行中 · 剩 1 小时');
    });

    it.each([undefined, [], 'health-only'] as const)('shows the actual legacy blocker when timed blocker data is %j', async stored => {
        const journal = await sharedJournalFixture().readable();
        const window = journal.body.timeline.windows[0];
        const blocker = '预报有冻雨，取消常规户外拍摄安排。';
        window.qualification = 'blocked';
        window.status = 'ongoing';
        window.short = true;
        window.remainingMinutes = 20;
        window.blockers = [blocker];
        window.riskIntervals = stored === 'health-only' ? [{ range: window.range, code: 'air-quality', blocking: false,
            messages: ['空气不健康（美国标准 AQI 155），户外别久留。'], sourceIds: [] }] : stored ? [...stored] : undefined;
        const detail = parseHTML(journalWindowHtml(journal, window.id)).document;
        expect(detail.querySelector('.detail-status .state-pill')?.getAttribute('data-state-tone')).toBe('muted');
        expect(detail.querySelector('.detail-status [data-state-tone="risk"]')?.textContent).toBe('天气风险阻断');
        expect(detail.querySelector('.detail-status [data-state-tone="good"], .detail-status [data-state-tone="warn"]')).toBeNull();
        expect(detail.querySelector('.detail-risk-item')?.textContent).toMatch(/天气风险阻断 · \d\d:\d\d–\d\d:\d\d 预报有冻雨/u);
        expect(detail.querySelector('.detail-window-strip [data-strip-kind="blocked"]')).not.toBeNull();
        if (stored === 'health-only') expect(detail.querySelectorAll('.detail-risk-item')).toHaveLength(2);
    });

    it('rejects mixed qualification groups and keeps status changes within a qualification', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const body = journal.body, window = body.timeline.windows[0];
        const reason = '沿岸取景，让天际线留出空间。';
        const opportunity = body.genres.flatMap(g => g.goals.flatMap(goal => goal.opportunities)).find(o => o.id === window.opportunityId)!;
        opportunity.action = reason;
        delete body.fusion.windowDecisions;
        const statuses = [
            { status: 'past', qualification: 'eligible', short: false },
            { status: 'past', qualification: 'unknown', short: false },
            { status: 'future', qualification: 'unknown', short: false },
            { status: 'future', qualification: 'unknown', short: true },
        ] as const;
        body.timeline.windows = statuses.map((status, i) => ({
            ...window, ...status, id: `status-${i}`, blockers: [], reasons: [reason],
            range: { start: `2026-11-17T0${6 + i}:00:00+08:00`, end: `2026-11-17T${String(7 + i).padStart(2, '0')}:00:00+08:00` },
        }));
        expect(detailHtml(journal, 'windows-status-0,status-1,status-2,status-3', 8)).toContain('该时段已更新');
        const html = detailHtml(journal, 'windows-status-1,status-2,status-3', 8);
        const detail = parseHTML(html).document;
        expect(detail.querySelector('[data-detail-section="segments"] details')).toBeNull();
        expect(detail.querySelectorAll('[aria-label="包含子时段"] tbody tr')).toHaveLength(3);
        const overview = html.split('data-detail-section="overview"')[1].split('</section>')[0];
        expect(overview.split(`<p class="detail-window-lead">${reason}</p>`)).toHaveLength(2);
    });

    it('omits technical forecast sequences from window details', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const html = journalWindowHtml(journal, journal.body.timeline.windows[0].id);
        expect(html).toContain('detail-kpi-grid');
        expect(html).toContain('detail-window-lead');
        expect(html).not.toContain('预报时段与粒度');
        expect(html).not.toContain('技术记录');
        expect(html).not.toContain('1000–100 hPa');
    });

    it('groups adjacent unknown sunset frames and shows their shared data gap once', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const model = journal.modelDetails.sunset;
        const first = model.sequence[0];
        const frame = (start: string, end: string) => ({
            ...first, range: { start: `2026-11-17T${start}:00+08:00`, end: `2026-11-17T${end}:00+08:00` },
            score: null, level: null, directions: [], qualification: 'eligible' as const,
            unknowns: ['气溶胶光路超出其真实网格支持。'],
        });
        model.sequence = [frame('16:45', '17:00'), frame('17:00', '17:15')];
        const html = detailHtml(journal, 'sunset', 8);
        expect(html).toContain('16:45–17:15 · 各方向资料不足');
        expect(html.split('各方向资料不足')).toHaveLength(2);
        const note = parseHTML(html).document.querySelector('[data-detail-section="summary"] .detail-data-note span');
        expect(note?.textContent).toBe('部分光路超出气溶胶网格覆盖范围。');
        expect(html).not.toContain(model.methodVersion);
        expect(html).not.toContain('detail-tech');
    });
    it('renders Chinese technical summaries and keeps JSON out of every reading surface', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const read = journal, observer = read.observer;
        const temperature = observer.series.find(series => series.field === 'temperature')!;
        temperature.sourceId = 'open-meteo-ecmwf-ifs';
        const peer = { ...temperature, id: 'peer-temperature', sourceId: 'met-norway', provider: 'MET Norway' };
        const future = { ...temperature, id: 'future-series', sourceId: 'future-provider-v2', provider: '未来预报' };
        observer.series.push(peer, future);
        read.weather.sources = [
            { ...read.weather.sources[0], id: `${temperature.sourceId}:${temperature.model}`, provider: 'Open-Meteo' },
        ];
        temperature.nativeStepSeconds = null;
        temperature.outputStepSeconds = 600;
        temperature.samples[0].state = 'stale';
        Object.assign(temperature.samples[1], { state: 'missing', value: null });
        const comparison = {
            id: 'temperature-divergence', evidenceIds: [temperature.id, peer.id] as [string, string],
            field: 'temperature', pointId: observer.pointId, validTime: temperature.samples[0].validTime,
            validRange: null, difference: 6, diverged: true, threshold: 4,
            independent: false, commonUpstream: ['ecmwf-ifs', 'noaa-gfs', 'cams'],
        };
        observer.comparisons = [comparison,
            { ...comparison, id: 'second-divergence', difference: 4, validTime: temperature.samples[1].validTime },
            { ...comparison, id: 'unknown-threshold', evidenceIds: [future.id, 'missing-series'], difference: 3, diverged: null, threshold: null, independent: true, commonUpstream: [] },
        ];
        const sources = journalSourcesHtml(read, { providers: '', dataNote: '', credits: '' });
        const sunsetDetail = journalSunsetHtml(read);
        const surfaces = {
            sunset: sunsetDetail, sources, light: journalLightHtml(read),
            advice: journalAdviceHtml(read, 'landscape'), timeline: journalTimelineDetailHtml(read),
            window: journalWindowHtml(read, read.body.timeline.windows[0].id), page: pageHtml(read, 8),
        };
        for (const [name, html] of Object.entries(surfaces)) {
            expect(html, name).not.toMatch(/<pre\b|(?:&quot;|")(?:directionalReadings|pointId|temporalSemantics)(?:&quot;|")\s*:|\{\s*(?:&quot;|")[\w-]+(?:&quot;|")\s*:/iu);
        }

        expect(sunsetDetail).toContain('方向与依据');
        expect(sunsetDetail).not.toContain('1000–100 hPa');
        expect(sunsetDetail).not.toContain('技术记录');
        expect(sources).toContain('期次与时间');
        expect(sources).toContain('来源状态');
        expect(sources).toContain('缺失与分歧');
        expect(sources).not.toContain('参考知识');
        expect(sources).not.toContain('knowledge-list');
        expect(sources).not.toContain('观测点预报序列');
        expect(sources).not.toContain('1000–100 hPa');
        expect(sources).not.toContain('技术记录');
        expect(sources).toContain('气温 · 高分辨率气象预报 与 交叉核对预报：显著分歧 2 次 · 最大差值 6 °C（00:00） · 共同上游 ECMWF IFS、NOAA GFS、CAMS');
        expect(sources).toContain('气温 · 未来预报 与 来源未提供：分歧阈值未设定 1 次 · 最大差值 3 °C');
        expect(sources).not.toMatch(/open-meteo-ecmwf-ifs|met-norway|ecmwf-ifs|future-provider-v2|missing-series/);
        expect(sources).toContain('1 组来源有显著分歧 · 1 组来源比较未设分歧阈值');
    });

    it('keeps the source drawer focused on readable source sections', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const html = detailHtml(journal, 'sources', 8);
        for (const label of ['期次与时间', '来源状态', '缺失与分歧', '署名与使用许可', '查看逐小时数据与指标依据 →']) {
            expect(html).toContain(label);
        }
        const document = parseHTML(html).document;
        expect([...document.querySelectorAll('.detail-toc-link')].map(link => link.textContent)).toEqual(['期次与时间', '来源状态', '缺失与分歧', '署名与使用许可']);
        expect(document.querySelectorAll('[data-detail-section="credits"] h3')).toHaveLength(1);
        expect(document.querySelectorAll('.sources-credits a[target="_blank"][rel="noreferrer"]')).toHaveLength(4);
        expect(document.querySelector('[data-detail-section="providers"] .detail-section-head [data-source-table]')).not.toBeNull();
        expect(document.querySelector('[data-toc-target="knowledge"], [data-detail-section="knowledge"], .knowledge-list')).toBeNull();
        expect(html).not.toContain('参考知识');
        expect(html).not.toContain('技术记录');
        expect(html).not.toContain('观测点预报序列');
    });

    it('escapes authored text and limits source links to HTTP(S)', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        journal.body.editorial!.frontPage.headline = '<img src=x onerror=alert(1)>';
        journal.body.sources[0].attributionUrl = 'javascript:alert(1)';
        expect(pageHtml(journal, 8)).toContain('&lt;img src=x onerror=alert(1)&gt;');
        expect(detailHtml(journal, 'sources', 8)).not.toContain('href="javascript:');
    });
    it('prints concrete diagnostics, coalesces them and omits the empty footer summary', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        journal.body.unknowns = [];
        const paper = () => newspaperHtml(journal);
        const empty = paper();
        expect(empty).not.toContain('<footer class="paper-footer">');
        expect(empty).not.toContain('data-detail="sources"');
        journal.weather.hours[8].weather.cloudTotal.state = 'conflict';
        journal.weather.hours[9].weather.cloudTotal.state = 'conflict';
        journal.body.unknowns = [
            '部分天气来源在本时段达到显著分歧阈值。',
            '缺少同源同区间的水平直射与散射辐射配对。',
            '天气证据：COVERAGE_INCOMPLETE',
        ];
        const withDiagnostics = paper();
        expect(withDiagnostics).toContain('<footer class="paper-footer"><span>总云量多源分歧；直射与散射辐射未配对等 3 项</span></footer>');
        expect(withDiagnostics).not.toContain('data-detail="sources"');
    });

    it('collapses empty selections, distinguishing elapsed light and outdoor risk', async () => {
        const f = sharedJournalFixture({ now: '2026-11-17T23:00:00+08:00' });
        const journal = await f.readable();
        const paper = () => newspaperHtml(journal);
        expect(paper()).toContain('今日自然光时段已结束。明早清晨蓝调');
        expect(paper()).not.toContain('journal-window-groups');
        journal.body.timeline.windows = [];
        expect(paper()).toContain('今日全天暂无户外拍摄窗口');
        expect(paper()).toContain('今日暂无符合条件的主推或等待时段。');
        const range = { start: journal.weather.hours[8].start, end: journal.weather.hours[8].end };
        journal.body.risks.push({ ...range, code: 'air-quality', message: '空气污染', sourceIds: [] });
        expect(paper()).toContain('今日暂无符合条件的主推或等待时段。');
        journal.body.risks[0].code = 'strong-wind';
        expect(paper()).toContain('今日户外受天气风险限制，转室内或窗边取景。');
    });

    it('consolidates genre candidates into valid guide rows without a newspaper window strip', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const html = newspaperHtml(journal);
        expect(html).not.toContain('journal-window-groups');
        expect(html).toContain('<section class="journal-book-guide"');
        expect(html).toContain('class="journal-guide-item" data-genre="landscape"');
        expect(html).toContain('class="journal-guide-windows"');
        expect(html).toContain('data-nav="book" data-genre-target="landscape"');
        expect(html).not.toContain('journal-guide-row');
        expect(html).toContain('翻开风光外拍手册');
        const body = journal.body;
        const chips = [...parseHTML(html).document.querySelectorAll('.journal-guide-windows [data-window-id]')];
        const staticHtml = pageHtml(journal, 8);
        for (const chip of chips) {
            const id = chip.getAttribute('data-window-id');
            const target = chip.getAttribute('data-detail');
            const window = body.timeline.windows.find(w => w.id === id)!;
            expect(window.qualification).toBe('eligible');
            expect(window.status).not.toBe('past');
            expect(target).toBe('window-' + id);
            expect(staticHtml).toContain(`href="#static-${target}"`);
            expect(staticHtml).toContain(`id="static-${target}"`);
        }
    });

    it('keeps a known sunset rating independent from legacy unknown compatibility fields', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        journal.body.sunset.overall.level = 4;
        expect(pageHtml(journal, 8)).toContain('4 / 5 · 较高');
        expect(detailHtml(journal, 'sunset', 8)).toContain('4 / 5 · 较高');
    });

    it('shows absolute waiting times and ordered, deduplicated sunset directions on the newspaper', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const sunset = journal.body.sunset;
        type Window = typeof sunset.windows[number];
        const at = (clock: string) => `2026-11-17T${clock}:00+08:00`;
        const sector = (a: number, b: number) => ({ azimuthRange: [a, b] as [number, number], elevationRange: [10, 25] as [number, number] });
        const extent = { solidAngleSr: 0.5, skyFraction: 0.08, sectors: [sector(240, 270)] };
        const nearby: Window = { id: 'nearby', range: { start: at('16:45'), end: at('16:50') }, frameIds: [], level: 2,
            qualification: 'eligible', blockers: [], status: 'future', remainingRange: null, remainingMinutes: 5,
            waitingValue: 'nearby', extent, remainingExtent: { ...extent, sectors: [] }, remainingLevel: 2 };
        const first: Window = { ...nearby, id: 'first', range: { start: at('17:00'), end: at('17:20') }, level: 4,
            status: 'ongoing', remainingRange: { start: at('17:05'), end: at('17:20') }, remainingMinutes: 15, waitingValue: 'worthwhile',
            remainingLevel: 4, remainingExtent: { ...extent, sectors: [sector(240, 270), sector(270, 300), sector(300, 330), sector(330, 360), sector(30, 60)] } };
        const later: Window = { ...first, id: 'later', status: 'future', range: { start: at('17:25'), end: at('17:45') }, remainingRange: null };
        sunset.windows = [later, nearby, first];
        sunset.selection.state = 'available';
        sunset.selection.windowIds = ['later', 'nearby', 'first'];
        sunset.overall.level = 4;
        const summary = () => parseHTML(newspaperHtml(journal)).document.querySelector('.sun-column .sunset-summary')!;
        const waiting = summary();
        expect(waiting.querySelector('strong')?.textContent).toBe('17:05–17:20 值得等待');
        expect(waiting.textContent).toBe('17:05–17:20 值得等待 · 留意西侧等多方向天空（共 3 段）。');
        sunset.peak = { frameId: 'peak', at: at('17:10'), score: 0.2, level: 4, frameScore: 0.1,
            azimuthRange: [30, 60], elevationRange: [10, 25], pressureHpa: 500 };
        expect(summary().textContent).toBe('17:05–17:20 值得等待 · 留意东北侧等多方向天空（共 3 段）。');
        journal.body.risks = [{ start: at('17:10'), end: at('17:40'), code: 'air-quality', sourceIds: [],
            message: '空气不健康（美国标准 AQI 268），户外别久留。' }];
        const detail = () => parseHTML(detailHtml(journal, 'sunset', 8)).document;
        const reading = detail();
        expect(reading.querySelector('.detail-risk-item time')?.textContent).toBe('17:10–17:40');
        expect(reading.querySelector('.detail-risk-list')?.nextElementSibling?.getAttribute('data-detail-section')).toBe('summary');
        const rows = [...reading.querySelectorAll('[data-detail-section="summary"] .sunset-wait h4 time')];
        expect(rows.map(row => row.textContent)).toEqual(['剩余 17:05–17:20，15 分钟', '16:45–16:50', '17:25–17:45']);
        expect(reading.querySelector('.sunset-wait-primary')?.textContent).toContain('空气质量提示与 17:10–17:20 重叠');
        expect(reading.querySelector('.sunset-wait-primary .sunset-wait-direction')?.textContent).toBe('局部峰值 17:10 · 东北 30–60° · 仰角 10–25°');
        sunset.peak.at = at('17:01');
        expect(detail().querySelector('.sunset-wait-primary')?.textContent).not.toContain('局部峰值');
        expect(detail().querySelector('.detail-sunset-diagram figcaption')?.textContent).toContain('评价时段局部峰值 · 17:01');
        sunset.peak = null;
        expect(waiting.previousElementSibling?.outerHTML).toBe('<strong class="opportunity opportunity-assessed state-pill">4 / 5 · 较高</strong>');
        expect(sunset.windows.map(w => w.id)).toEqual(['later', 'nearby', 'first']);
        sunset.selection.state = 'nearby';
        sunset.selection.windowIds = ['nearby'];
        expect(summary().textContent).toBe('16:45–16:50 可就近留意 · 西侧有局部云色。');
        sunset.windows = [nearby];
        sunset.selection.windowIds = [];
        expect(summary().textContent).toBe('16:45–16:50 可就近留意 · 西侧有局部云色。');
    });

    it('renders sunset coverage, peak and risk states with direct copy on the newspaper', async () => {
        const f = sharedJournalFixture();
        const journal = await f.readable();
        const body = journal.body, sunset = body.sunset;
        const evening = { start: '2026-11-17T16:40:00+08:00', end: '2026-11-17T17:40:00+08:00' };
        const peak = { frameId: 'local-peak', at: '2026-11-17T09:12:00Z', score: 0.2, level: 4 as const, frameScore: null,
            azimuthRange: [300, 330] as [number, number], elevationRange: [10, 25] as [number, number], pressureHpa: 500 };
        sunset.evaluationRanges = [evening];
        sunset.windows = [];
        body.risks = [
            { ...evening, code: 'air-quality', message: '空气质量提示。', sourceIds: [] },
            { ...evening, end: evening.start, start: '2026-11-17T16:00:00+08:00', code: 'strong-wind', message: '大风预报。', sourceIds: [] },
            { ...evening, code: 'heavy-rain', message: ' ！ ', sourceIds: [] },
            { ...evening, code: 'thunderstorm', message: ' 雷暴预报，暂停户外拍摄！！ ', sourceIds: [] },
        ];
        type Scenario = [typeof sunset.selection.state, typeof sunset.overall.level, number, boolean, string];
        const cases: Scenario[] = [
            ['blocked', 4, 1, true, '雷暴预报，暂停户外拍摄。'],
            ['no-opportunity', 1, 1, false, '整体可着色条件很少，无需专程等候。'],
            ['no-opportunity', null, 0, false, '可着色云层或光路条件较少，无需专程等候。'],
            ['past', 3, 1, true, '今日评价时段已过 · 整体霞色中等、有可拍云层。'],
            ['past', null, 0.425, true, '今日评价时段已过 · 天空覆盖 43%，17:12 西北侧曾有局部 4/5 信号。'],
            ['past', null, 0.42, false, '今日评价时段已过 · 天空覆盖 42%，未达整窗定级门槛。'],
            ['past', null, 0, false, '今日评价时段已过，缺少高空云场与光路资料。'],
            ['unknown', 3, 1, false, '整体霞色中等、有可拍云层；部分时段气象风险资料不足。'],
            ['unknown', null, 0.425, true, '天空光路覆盖 43%，整体未达定级门槛；17:12 西北侧有局部 4/5 信号。'],
            ['unknown', null, 0.42, false, '天空光路覆盖 42%，整体未达定级门槛，暂未形成等待时段。'],
            ['unknown', null, 0, false, '缺少高空云场与光路资料，暂未形成等待时段。'],
        ];
        const card = () => parseHTML(newspaperHtml(journal)).document.querySelector('.sun-column')!;
        for (const [state, level, coverageFraction, hasPeak, message] of cases) {
            sunset.selection.state = state;
            Object.assign(sunset.overall, { level, coverageFraction });
            sunset.peak = hasPeak ? peak : null;
            const rendered = card(), summary = rendered.querySelector('.sunset-summary')!;
            expect(summary.textContent).toBe(message);
            expect(summary.classList.contains('sunset-summary-risk')).toBe(state === 'blocked');
            if (level === null) expect(summary.previousElementSibling?.outerHTML)
                .toBe('<strong class="opportunity opportunity-muted state-pill" data-state-tone="muted">资料不足</strong>');
            if (hasPeak) expect(rendered.querySelector('.sunset-facts')?.textContent).toContain('17:12 · 4/5 · 300–330°');
            expect(rendered.querySelector('.sunset-elevation') !== null).toBe(hasPeak);
            expect(rendered.querySelector('.sunset-compass')).not.toBeNull();
            expect(rendered.querySelector('.sunset-evaluation')?.textContent).toContain('16:40–17:40');
            expect(rendered.querySelector('button[data-detail="sunset"]')).not.toBeNull();
            expect(rendered.textContent).not.toMatch(/以现场为准|实际效果仍|到现场再判断|不保证|仅供参考|别抱太大期望|参考价值打折|现在|刚刚|还剩/);
        }
        sunset.selection.state = 'blocked';
        const extent = { skyFraction: 0, solidAngleSr: 0, sectors: [] };
        sunset.windows = [{ id: 'blocked', range: evening, frameIds: [], level: 2, qualification: 'blocked', blockers: [' ', ' 暴雨阻断！ '],
            status: 'future', remainingRange: evening, remainingMinutes: 60, waitingValue: 'blocked', extent, remainingLevel: 2, remainingExtent: extent }];
        expect(card().querySelector('.sunset-summary')?.textContent).toBe('暴雨阻断。');
        const detail = () => parseHTML(journalSunsetHtml(journal)).document;
        expect(detail().querySelector('.sunset-empty-lead')?.textContent).toBe('天气风险阻断');
        expect(detail().querySelector('.detail-risk-list')?.textContent).toContain('暴雨阻断');
        expect(detail().querySelector('.sunset-window-records')?.textContent).toContain('暴雨阻断。');
        expect(detail().querySelector('.sunset-wait-primary, .sunset-window-records [data-state-tone="good"]')).toBeNull();
        sunset.selection.state = 'past';
        sunset.windows[0].status = 'past';
        expect(detail().querySelector('.sunset-empty-lead')?.textContent).toBe('今日评价时段已过');
        expect(detail().querySelector('.sunset-window-records')?.textContent).toContain('已结束');
        sunset.selection.state = 'no-opportunity';
        expect(detail().querySelector('.sunset-empty-lead')?.textContent).toBe('暂无等待机会');
        sunset.selection.state = 'blocked';
        sunset.windows = [];
        body.risks = body.risks.slice(0, 2);
        expect(card().querySelector('.sunset-summary')?.textContent).toBe('评价时段存在户外天气风险，暂不安排外出守候。');
    });
});
