vi.mock('server-only', () => ({}));
import { describe, expect, it, vi } from 'vitest';
import { sharedJournalFixture } from '../fixtures/shared-journal';
import { bookHtml, detailHtml, newspaperHtml, pageHtml } from '../../src/components/prototype-frontend/adapter';
import fieldcraft from '../../src/content/knowledge/original-fieldcraft.v1.json';
import {
    journalAdviceHtml, journalBookHtml, journalIdentity, journalLightHtml, journalSourcesHtml, journalStaticEditorialHtml, journalStatus,
    journalSunsetHtml, journalTimelineDetailHtml, journalWindowHtml,
} from '../../src/components/prototype-frontend/journal-view';
describe('shared journal presentation', () => {
    it.each([
        { now: '2026-11-17T08:00:00+08:00', edition: 1, slot: 'morning', label: '晨刊', time: '08:00' },
        { now: '2026-11-17T14:00:00+08:00', edition: 2, slot: 'afternoon', label: '午刊', time: '14:00' },
    ])('keeps $label concise on paper and shows the schedule and issue number in sources', async ({ now, edition, slot, label, time }) => {
        const f = sharedJournalFixture({ now, edition });
        const { data, journal } = await f.service(f.location.id);
        const heading = `${journal!.localDate} · ${label}`;
        const dateline = newspaperHtml(data!, null, journal!).split('<div class="dateline">')[1].split('</div>')[0];
        expect(journal!.edition?.slot).toBe(slot);
        expect(journal!.recordedEdition?.slot).toBe(slot);
        expect(dateline).toContain(`<span>${heading}</span>`);
        expect(dateline).not.toContain(`第 ${edition} 期`);
        expect(dateline).toMatch(/内容生成 \d{2}:\d{2} · 天气检查 \d{2}:\d{2}/);
        expect(bookHtml(data!, null, journal!)).toContain(`<span>${heading}</span>`);
        const identity = `${f.location.name} · ${heading} · 北京时间`;
        expect(journalIdentity(journal!)).toBe(identity);
        expect(detailHtml(data!, 'overview', 8, null, journal!)).toContain(identity);
        expect(detailHtml(data!, 'sources', 8, null, journal!)).toContain(
            `<dt>当前期次</dt><dd>${label}（${time}） · 第 ${edition} 期</dd>`,
        );
    });
    it.each(['preparing', 'data-only'] as const)('prints the pre-morning %s data edition', async status => {
        const f = sharedJournalFixture({ status, now: '2026-11-17T02:30:00+08:00' });
        const { data, journal } = await f.service(f.location.id);
        const paper = newspaperHtml(data!, null, journal!);
        expect(paper).toContain(`<span>${journal!.localDate} · 天气与摄影数据版</span>`);
        expect(paper).toContain('晨刊出刊时段从北京时间 08:00 开始');
        expect(detailHtml(data!, 'sources', 2, null, journal!)).toContain('<dt>当前期次</dt><dd>天气与摄影数据版</dd>');
    });
    it('distinguishes disabled editorial from a legacy snapshot without a configuration signal', async () => {
        const f = sharedJournalFixture({status: 'data-only', editorialDisabled: true});
        const { data, journal } = await f.service(f.location.id);
        expect(journal!.editorialDisabled).toBe(true);
        expect(newspaperHtml(data!, null, journal!)).toContain('站点尚未启用 AI 撰稿');
        delete journal!.editorialDisabled;
        const staticHtml = journalStaticEditorialHtml(journal!);
        expect(staticHtml).toContain('本期尚无已发布的总编手记与外拍专栏');
        expect(staticHtml).not.toContain('尚未启用 AI');
        expect(staticHtml).toContain('今日候选拍摄时段');
        for (const item of journal!.body!.genres) expect(staticHtml).toContain(`id="static-chapter-${item.genre}"`);
    });
    it('keeps short, past, blocked and unknown windows out of candidate summaries and prints the remaining time', async () => {
        const f = sharedJournalFixture({status: 'data-only'});
        const {journal} = await f.service(f.location.id);
        const body = journal!.body!, base = body.timeline.windows[0];
        const remainingRange = {start: '2026-11-17T09:37:00+08:00', end: '2026-11-17T10:00:00+08:00'};
        const valid = {...base, id:'valid', genre:'landscape' as const, status:'ongoing' as const, qualification:'eligible' as const, short:false, remainingRange};
        body.timeline.windows = [valid, {...valid,id:'past',status:'past'}, {...valid,id:'short',short:true},
            {...valid,id:'blocked',qualification:'blocked'}, {...valid,id:'unknown',qualification:'unknown'}];
        const html = journalBookHtml(journal!);
        expect(html).toContain('09:37–10:00</button>');
        expect([...html.matchAll(/data-window-id="([^"]+)"/g)].map(m => m[1])).toEqual(['valid']);
    });
    it('prints the fused main window first when earlier candidates fill the three chapter chips', async () => {
        const f = sharedJournalFixture();
        const {journal} = await f.service(f.location.id);
        const body = journal!.body!;
        const base = body.timeline.windows[0];
        body.timeline.windows = [13, 14, 16, 17].map(hour => {
            const range = {start: `2026-11-17T${hour}:00:00+08:00`, end: `2026-11-17T${hour}:15:00+08:00`};
            return {...base, id: `w-${hour}`, genre: 'landscape', range, remainingRange: range,
                status: hour === 13 ? 'ongoing' : 'future', short: false, qualification: 'eligible'};
        });
        body.timeline.mainWindowIds = ['w-17'];
        const strip = journalBookHtml(journal!).split('class="journal-time-strip"')[1].split('</div>')[0];
        expect([...strip.matchAll(/data-window-id="([^"]+)"/g)].map(m => m[1])).toEqual(['w-17', 'w-13', 'w-14']);
        expect(strip).toContain('17:00–17:15</button>');
    });
    it('keeps the published head and other columns when one chapter awaits reprint', async () => {
        const f = sharedJournalFixture();
        const {data, journal} = await f.service(f.location.id);
        const editorial = journal!.body!.editorial!;
        editorial.chapters.portrait = null;
        editorial.pendingGenres.push('portrait');
        const staticHtml = journalStaticEditorialHtml(journal!);
        expect(staticHtml).toContain(editorial.frontPage.headline);
        expect(staticHtml).toContain('本篇待补印');
        const book = journalBookHtml(journal!).split('</article>');
        expect(book[1]).toContain('本篇待补印');
        expect(book[1]).not.toContain('journal-film-card');
        expect(book[2]).toContain('journal-film-card');
        const paper = newspaperHtml(data!, null, journal!);
        const [main, atlas] = paper.split('<div class="journal-atlas">');
        expect(main).toContain(editorial.frontPage.paragraphs[0]);
        expect(atlas).not.toContain(editorial.frontPage.paragraphs[0]);
        for (const item of journal!.body!.genres) expect(main).toContain(`data-genre-target="${item.genre}"`);
    });
    it('honors an explicit fixture slot even when reading during a later slot', async () => {
        const f = sharedJournalFixture({ slot: 'morning', now: '2026-11-17T14:30:00+08:00' });
        const { journal } = await f.service(f.location.id);
        expect(journal!.edition?.slot).toBe('morning');
        expect(journal!.recordedEdition?.slot).toBe('morning');
    });
    it('reports initial preparation accurately before weather is available', async () => {
        const f = sharedJournalFixture({ status: 'preparing' });
        const { journal } = await f.service(f.location.id);
        expect(journalStatus(journal!)).toContain('当地天气已就绪，首期日刊正在准备。');
        journal!.latest = null;
        expect(journalStatus(journal!)).toContain('正在准备当地天气与首期日刊。');
    });
    it('prints one AQI warning for consecutive risk hours while the first issue is preparing', async () => {
        const f = sharedJournalFixture({
            status: 'preparing', now: '2026-11-17T15:47:00+08:00', aqiByHour: { 15: 155, 16: 156, 17: 157 },
        });
        const { data, journal } = await f.service(f.location.id);
        const paper = newspaperHtml(data!, null, journal!);
        expect(paper).toContain('本期总编手记与外拍专栏正在准备');
        expect(journal!.body!.risks.filter(risk => risk.code === 'air-quality').length).toBeGreaterThan(3);
        expect(paper.match(/class="briefing-risk"[^>]*>(.*?)<\/div>/s)?.[1]).toBe(
            '<ul><li>15–17 时空气不健康（美国标准 AQI 最高 157），户外别久留</li></ul>',
        );
    });
    it('uses the authoritative issue for paper, all genres, timeline, sunset and no-script', async () => {
        const f = sharedJournalFixture();
        const { data, journal } = await f.service(f.location.id);
        const body = journal!.body!;
        body.editorial!.frontPage.headline = '共享正文头条。';
        data!.interpretation.headline = '旧适配头条';
        const html = pageHtml(data!, 8, null, journal!);
        expect(html).toContain('共享正文头条。');
        expect(html).not.toContain('旧适配头条');
        for (const genre of body.genres) {
            const chapter = body.editorial!.chapters[genre.genre]!;
            expect(html).toContain(chapter.lead);
            expect(detailHtml(data!, `advice-${genre.genre}`, 8, null, journal!)).not.toContain(chapter.lead);
        }
        expect(detailHtml(data!, 'sunset', 8, null, journal!)).toContain(journal!.modelDetails!.sunset.methodVersion);
        for (const w of body.timeline.windows)
            expect(detailHtml(data!, 'timeline', 8, null, journal!)).toContain(w.id);
        for (const label of ['内容生成', '天气检查', '当前阅读时间', '原始证据', '署名与使用许可'])
            expect(detailHtml(data!, 'sources', 8, null, journal!)).toContain(label);
        expect(html).not.toMatch(/以现场为准|不保证|仅供参考|实际.*仍需.*判断|别抱太大期望|参考价值打折扣/);
    });
    it('prints diagrams, film examples and one footer entry per genre, preferring supplied film stock', async () => {
        const f = sharedJournalFixture();
        const { data, journal } = await f.service(f.location.id);
        const html = bookHtml(data!, null, journal!);
        const spreads = html.split('<article').slice(1);
        for (const [index, item] of journal!.body!.genres.entries()) {
            const [left, right] = spreads[index].split('<section class="book-page">').slice(1);
            const chapter = journal!.body!.editorial!.chapters[item.genre]!;
            expect(left).toContain(chapter.lead);
            expect(right).toContain(chapter.film.note);
            expect(right).not.toContain('示例 · ');
            expect(right).toContain('class="film-can"');
            expect(left).toContain(`data-diagram="${item.genre === 'landscape' ? 'horizon' : item.genre}"`);
            expect(spreads[index].match(/class="paper-action journal-page-link"/g)).toHaveLength(1);
        }
        Object.assign(journal!.body!.editorial!.chapters.landscape!.film,{type:'彩色反转片',sensitivity:'低感'});
        const landscape = journalBookHtml(journal!).split('</article>')[0];
        expect(landscape).toContain('FUJICHROME PROVIA 100F');
        expect(landscape).not.toContain('示例 · ');
    });
    it('matches all nine editorial film combinations to their printed can and caption', async () => {
        const f = sharedJournalFixture();
        const {journal} = await f.service(f.location.id);
        const film = journal!.body!.editorial!.chapters.landscape!.film;
        const cans = {
            '彩色负片': ['Kodak GOLD 200', 'Kodak ULTRAMAX 400', 'Kodak PORTRA 800'],
            '黑白负片': ['ILFORD DELTA 100', 'ILFORD DELTA 400', 'ILFORD DELTA 3200'],
            '彩色反转片': ['FUJICHROME PROVIA 100F', null, null],
        } as const;
        for (const type of ['彩色负片','黑白负片','彩色反转片'] as const) {
            for (const [i,sensitivity] of (['低感','中感','较高感'] as const).entries()) {
                Object.assign(film,{type,sensitivity});
                const card = journalBookHtml(journal!).split('<section class="journal-film-card"')[1].split('</section>')[0];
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
    it('renders complete authored prose and groups repeated evidence once per sheet', async () => {
        const f = sharedJournalFixture();
        const { data, journal } = await f.service(f.location.id);
        const body = journal!.body!;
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
            window.reasons.push(diagnostic);
        }
        body.fusion.windowDecisions = windows.map(w => ({windowId: w.id, preferred: false, reason: '同一条时段取舍。物理分项3.00，画面价值3.00。'}));
        for (const component of body.lightSequence) {
            component.unknowns.push(diagnostic);
            component.approximations.push(method);
        }
        body.unknowns.push(diagnostic);
        journal!.invalidationReasons.push('computation-authority-changed');
        const paper = newspaperHtml(data!, null, journal!);
        const detail = (kind: string) => detailHtml(data!, kind, 8, null, journal!);
        expect(paper).toContain(historic);
        expect(paper).toContain('<span class="state-pill" data-state-tone="muted">今日已结束</span>');
        expect(detail('advice-landscape')).not.toContain(historic);
        for (const html of [detail('advice-landscape'), detail('timeline'), detail('overview')]) {
            expect(html.split(translated)).toHaveLength(2);
            expect(html).toContain('<details class="detail-evidence"><summary>判断依据与气象说明</summary>');
            expect(html).toContain('适用时段：');
        }
        const evidence = detail('advice-landscape').split('<details class="detail-evidence">')[1].split('</details>')[0];
        expect(evidence.split('同一条时段取舍。')).toHaveLength(2);
        expect(detail('overview').split(method)).toHaveLength(2);
        expect(detail('overview')).toContain('<details class="detail-tech"><summary>光线推断方法与数据说明</summary>');
        expect(detail('sources')).toContain('日刊采用的计算依据或版本已更新。');
        expect(detail('sources').split('当前阅读时间')).toHaveLength(2);
        expect(detail('sources').split(translated)).toHaveLength(2);
        expect(detail(`window-${windows[0].id}`)).toContain('<details class="detail-tech"><summary>预报时段与粒度</summary>');
        expect([paper, detail('advice-landscape'), detail('timeline'), detail('overview'), detail('sunset'), detail(`window-${windows[0].id}`)].join(''))
            .not.toMatch(/纸面短段|当前无符合资格的主推窗口|天气条件可用|COVERAGE_INCOMPLETE|物理分项3\.00/);
        Object.assign(windows[0], {status: 'ongoing', qualification: 'unknown', remainingRange: windows[0].range});
        const uncertainWindow = detail(`window-${windows[0].id}`);
        expect(uncertainWindow).toContain('气象风险资料不足');
        expect(uncertainWindow).toContain('余下时段');
        expect(uncertainWindow).not.toContain('可用时段');
    });

    it('uses one reading shell for every article and groups the schedule by time status', async () => {
        const f = sharedJournalFixture();
        const { data, journal } = await f.service(f.location.id);
        const detail = (kind: string) => detailHtml(data!, kind, 8, null, journal!);
        const window = journal!.body!.timeline.windows[0];
        const kinds = ['overview', 'timeline', `window-${window.id}`, 'window-retired', 'advice-landscape',
            'advice-portrait', 'advice-street', 'sunset', 'sources'];
        for (const kind of kinds) {
            const html = detail(kind);
            expect(html.match(/<h2>/g)).toHaveLength(1);
            expect(html).toContain('<nav class="detail-toc" aria-label="详情目录">');
            expect(html).toContain('<div class="detail-main">');
            const targets = [...html.matchAll(/data-toc-target="([^"]+)"/g)];
            for (const [, id] of targets) expect(html).toContain(`id="detail-sec-${id}" data-detail-section="${id}"`);
        }
        const timeline = detail('timeline');
        expect(timeline.match(/data-timeline-genre=/g)).toHaveLength(4);
        expect(timeline.match(/class="window-schedule-table"/g)).toHaveLength(2);
        const ids = [...timeline.matchAll(/data-detail="windows?-([^"]+)"/gu)].flatMap(([, value]) => value.split(','));
        expect(ids.sort()).toEqual(journal!.body!.timeline.windows.map(w => w.id).sort());
        expect(timeline).toContain('<details class="timeline-past-group">');
        for (const row of journal!.body!.timeline.windows) row.status = 'past';
        expect(detail('timeline')).toContain('<details class="timeline-past-group" open>');
        expect(detail('timeline')).toContain('今日可拍时段均已结束。');
    });

    it('prioritizes useful schedule reasons and keeps numeric evidence in the disclosure', async () => {
        const f = sharedJournalFixture();
        const { data, journal } = await f.service(f.location.id);
        const body = journal!.body!;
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
        const html = () => detailHtml(data!, 'timeline', 8, null, journal!);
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
        expect(detailHtml(data!, `window-${window.id}`, 8, null, journal!)).not.toContain(opportunity.action);
        const evidence = html().split('<details class="detail-evidence"><summary>判断依据与气象说明</summary>')[1].split('</details>')[0];
        expect(evidence).toContain('<dl class="detail-telemetry-summary">');
        expect(evidence).toContain('<dt>气溶胶光学厚度（550 nm）</dt><dd><strong>0.10</strong>');
        expect(evidence).toContain('<dt>总短波辐射</dt><dd><strong>约 500 瓦/平方米</strong>');
        expect(evidence).not.toContain(radiation);
        expect(evidence).not.toContain('气溶胶光学厚度预报为 0.10。');
        expect(evidence).toMatch(/<details class="detail-tech"><summary>诊断记录<\/summary><ul><li>NEW_EVIDENCE_DIAGNOSTIC/u);

        window.qualification = 'unknown';
        expect(reason()).toBe('气溶胶光学厚度预报为 0.10。');
    });

    it('merges touching rows across interleaved opportunities and retains each segment in the detail sheet', async () => {
        const f = sharedJournalFixture();
        const { data, journal } = await f.service(f.location.id);
        const read = journal!, body = read.body!;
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
            ...original, id, range: span(start, end), opportunityId: firstOpportunity.id,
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
        const detail = (kind: string) => detailHtml(data!, kind, 8, null, read);
        const timeline = detail('timeline');
        expect(timeline).toContain('今日已结束 · 共 3 段（合并自 6 个子段）');
        expect(timeline).toContain('风光 <small>(3)</small>');
        expect(timeline).toContain('<time>06:22–07:22</time><small class="schedule-merge-note">含 4 个连续子段</small>');
        const summary = '空气不健康（美国标准 AQI 160–165），阵风 12.5 米/秒，户外别久留。';
        expect(timeline).toContain(`<td class="schedule-reason">${summary}</td>`);
        expect(timeline.indexOf('data-detail="windows-far-a,far-repeat,far-b,far-c"')).toBeLessThan(timeline.indexOf('data-detail="window-terrain"'));
        expect(timeline).toContain('data-detail="window-far-gap"');
        expect(detail('advice-landscape')).toContain('今日 2 段相关时段均已结束');

        const group = detail('windows-far-c,far-b,far-repeat,far-a');
        expect(group).toContain('<h2>远景与天际线 · 06:22–07:22</h2>');
        const overview = group.split('data-detail-section="overview"')[1].split('</section>')[0];
        expect(overview).toContain('共合并 4 个连续子时段');
        expect(overview).toContain(`<p>${summary}</p>`);
        expect(overview).not.toContain('改从室内取景');
        expect(group).toContain('<details class="timeline-past-group"><summary>分段变化明细 · 共 3 段（归并自 4 个子时段）</summary>');
        const segments = group.split('aria-label="包含子时段"')[1].split('</table>')[0];
        expect([...segments.matchAll(/<time>([^<]+)<\/time>/gu)].map(([, value]) => value))
            .toEqual(['06:22–06:51', '06:51–07:00', '07:00–07:22']);
        for (const aqi of [160, 161, 165]) expect(segments).toContain(`AQI ${aqi}`);
        expect(group.split('黄金 06:22–07:22')).toHaveLength(2);
        expect(group.split('<th scope="row">气温</th><td>synthetic-gfs</td><td>06:00–07:00</td>')).toHaveLength(2);
        expect(group).not.toContain('涉及序列');
        expect(group).toContain('<strong>0.10–0.49</strong>');
        expect(group).not.toContain('气溶胶光学厚度预报为');
        expect(group).not.toContain(temperature.id);
        expect(detail('windows-missing,far-a')).toBe(detail('window-far-a'));
        expect(detail('window-far-a')).not.toContain(temperature.id);
        expect(detail('windows-missing')).toContain('该时段已更新');
        const identical = detail('windows-far-a,far-repeat');
        expect(identical).toContain('共合并 2 个连续子时段');
        expect(identical).toContain(`<p>${first.blockers[0]}</p>`);
        expect(identical).not.toMatch(/data-toc-target="segments"|data-detail-section="segments"/u);
        expect(detail('windows-far-c,far-gap')).toContain('分段明细 · 共 2 段');
        expect(body.timeline.windows).toEqual(before);

        body.timeline.windows = [
            { ...first, range: span('06:22', '06:51'), status: 'ongoing', remainingRange: span('06:30', '06:51'), remainingMinutes: 21 },
            { ...middle, status: 'ongoing', remainingRange: middle.range, remainingMinutes: 9 },
        ];
        expect(detail('timeline')).toContain('进行中 · 剩 30 分');
        expect(detail('windows-far-a,far-b')).toContain('余下时段 06:30–07:00');
    });

    it('keeps qualification, running status and short-window changes even when the exact reason matches', async () => {
        const f = sharedJournalFixture();
        const { data, journal } = await f.service(f.location.id);
        const body = journal!.body!, window = body.timeline.windows[0];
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
        const html = detailHtml(data!, 'windows-status-0,status-1,status-2,status-3', 8, null, journal!);
        expect(html).toContain('<details class="timeline-past-group"><summary>分段明细 · 共 4 段</summary>');
        const overview = html.split('data-detail-section="overview"')[1].split('</section>')[0];
        expect(overview.split(`<p>${reason}</p>`)).toHaveLength(2);
    });

    it('aggregates forecast coverage by source, metric and cadence and lists only other evidence fields', async () => {
        const f = sharedJournalFixture();
        const { journal } = await f.service(f.location.id);
        const read = journal!, body = read.body!;
        const window = body.timeline.windows[0];
        const base = read.observer!.series.find(s => s.field === 'cloudCoverPressure')!;
        const layers = [850, 500, 1000, 700, 600].map(pressureHpa => ({
            ...base, id: `cloud-${pressureHpa}`, pressureHpa,
        }));
        const alternate = { ...layers[0], id: 'cloud-peer', sourceId: 'peer' };
        const other = [500, 850].map(pressureHpa => ({
            ...base, id: `height-${pressureHpa}`, field: 'geopotentialHeight', pressureHpa,
        }));
        read.observer!.series = [...layers, alternate, ...other];
        const instant = (time: string) => `2026-11-17T${time}:00+08:00`;
        const row = (evidenceId: string, end: string, start?: string) => ({
            evidenceId, validTime: instant(end), validRange: start ? { start: instant(start), end: instant(end) } : null,
            nativeStepSeconds: 3600, outputStepSeconds: 600,
        });
        const rows = layers.flatMap(layer => [
            row(layer.id, '08:00', '07:00'), row(layer.id, '07:00', '06:00'),
            row(layer.id, '09:00'), row(layer.id, '08:00'), row(layer.id, '11:00', '10:00'),
        ]);
        const unresolvedId = `evidence:${'b'.repeat(64)}`;
        window.weatherCoverage = [
            ...rows,
            { ...row(layers[0].id, '08:00'), validTime: '2026-11-17T00:00:00Z' },
            { ...row(layers[0].id, '09:00'), nativeStepSeconds: 1800 },
            row(alternate.id, '09:00'),
            row(unresolvedId, '08:00'),
        ];
        window.evidenceIds = [...layers.map(layer => layer.id), alternate.id, unresolvedId, other[0].id, other[1].id, other[0].id];
        const opportunity = body.genres.flatMap(g => g.goals.flatMap(goal => goal.opportunities)).find(o => o.id === window.opportunityId)!;
        opportunity.approximations = ['网格采用最近点采样。', '网格采用最近点采样'];
        const html = journalWindowHtml(read, window.id);
        const technical = html.split('<details class="detail-tech"><summary>预报时段与粒度</summary>')[1].split('</details>')[0];
        const table = technical.split('</table>')[0].replace(/\n/g, '');
        expect(table).toContain('<th scope="col">指标</th><th scope="col">来源</th><th scope="col">覆盖时段</th><th scope="col">步长（原生 / 输出）</th>');
        expect([...table.matchAll(/<th scope="row">(.+?)<\/th><td>(.+?)<\/td><td>(.+?)<\/td><td>(.+?)<\/td>/gu)]
            .map(([, label, source, coverage, cadence]) => [label, source, coverage, cadence])).toEqual([
            ['云量（1000–500 hPa · 5 层）', base.sourceId, '06:00–08:00、10:00–11:00、08:00–09:00（2 个时点）', '1 小时 / 10 分钟'],
            ['云量（850 hPa）', base.sourceId, '09:00', '30 分钟 / 10 分钟'],
            ['云量（850 hPa）', 'peer', '09:00', '1 小时 / 10 分钟'],
            [unresolvedId, '未提供', '08:00', '1 小时 / 10 分钟'],
        ]);
        expect(technical.split('</table>')[1]).toBe(
            `<h4>其他涉及序列</h4><ul><li>${base.sourceId} · 位势高度（850、500 hPa）</li></ul><ul><li>网格采用最近点采样。</li></ul>`,
        );
    });

    it('shows only active goal chips and keeps ended windows in the related schedule', async () => {
        const f = sharedJournalFixture();
        const { data, journal } = await f.service(f.location.id);
        const body = journal!.body!;
        const landscape = body.genres.find(g => g.genre === 'landscape')!;
        const goal = landscape.goals[0];
        const window = body.timeline.windows.find(w => goal.windowIds.includes(w.id))!;
        const past = Array.from({length: 12}, (_, i) => ({...window, id: `goal-past-${i}`, status: 'past' as const}));
        const ongoing = {...window, id: 'goal-ongoing', status: 'ongoing' as const};
        const future = {...window, id: 'goal-future', status: 'future' as const};
        body.timeline.windows = [...past, ongoing, future];
        goal.windowIds = body.timeline.windows.map(w => w.id);
        const html = () => detailHtml(data!, 'advice-landscape', 8, null, journal!);
        const goals = () => html().split('data-detail-section="goals"')[1].split('data-detail-section="manual"')[0];
        const schedule = html().split('data-detail-section="windows"')[1].split('data-detail-section="goals"')[0];

        expect([...goals().matchAll(/class="window-time-chip" data-detail="window-([^"]+)"/g)].map(([, id]) => id))
            .toEqual([ongoing.id, future.id]);
        expect(schedule).toContain('<details class="timeline-past-group"><summary>今日已结束 · 共 12 段</summary>');
        for (const w of past) expect(schedule).toContain(`class="table-open-btn" data-detail="window-${w.id}"`);

        for (const w of body.timeline.windows) w.status = 'past';
        expect(goals()).not.toContain('window-time-chip');
        expect(goals()).toContain('<p class="note">今日 14 段相关时段均已结束，可在上方「相关时段」展开查看。</p>');
        expect(html()).toContain('<details class="timeline-past-group" open><summary>今日已结束 · 共 14 段</summary>');
    });

    it('consolidates genre references and leaves each manual anchor and full paragraph intact', async () => {
        const f = sharedJournalFixture();
        const { data, journal } = await f.service(f.location.id);
        const body = journal!.body!;
        const genre = body.genres.find(item => item.genre === 'landscape')!;
        const entries = fieldcraft.chunks.slice(0, 2).map(chunk => ({
            key: chunk.id, entry: { ...chunk, source: fieldcraft.source }, genre: 'landscape',
            opportunityIds: [], windowIds: [],
        } as typeof body.knowledge[number]));
        body.knowledge = [...entries, entries[0]];
        body.editorial!.chapters[genre.genre]!.knowledgeKeys = entries.map(item => item.key);
        const html = detailHtml(data!, 'advice-landscape', 8, null, journal!);
        expect(html).toContain('data-toc-target="knowledge"');
        expect(html.match(/class="knowledge-number"/g)).toHaveLength(2);
        expect(html.match(/逐光原创摄影现场方法/g)).toHaveLength(1);
        expect(html).toContain('CC BY 4.0');
        expect(html).not.toMatch(/#\/chunks|版本 1/);
    });

    it('groups adjacent unknown sunset frames and keeps the methods collapsed', async () => {
        const f = sharedJournalFixture();
        const { data, journal } = await f.service(f.location.id);
        const model = journal!.modelDetails!.sunset;
        const first = model.sequence[0];
        const frame = (start: string, end: string) => ({
            ...first, range: { start: `2026-11-17T${start}:00+08:00`, end: `2026-11-17T${end}:00+08:00` },
            score: null, level: null, directions: [], qualification: 'eligible' as const,
            unknowns: ['气溶胶光路超出其真实网格支持。'],
        });
        model.sequence = [frame('16:45', '17:00'), frame('17:00', '17:15')];
        const html = detailHtml(data!, 'sunset', 8, null, journal!);
        expect(html).toContain('16:45–17:15 · 各方向资料不足');
        expect(html.split('各方向资料不足')).toHaveLength(2);
        expect(html.split('部分光路超出气溶胶网格覆盖范围。')).toHaveLength(2);
        expect(html.split('<details class="detail-tech"><summary>模型方法与技术记录</summary>')[1])
            .toContain(model.methodVersion);
    });
    it('renders Chinese technical summaries and keeps JSON out of every reading surface', async () => {
        const f = sharedJournalFixture();
        const { data, journal } = await f.service(f.location.id);
        const read = journal!, briefing = data!, observer = read.observer!, sunset = read.modelDetails!.sunset;
        const temperature = observer.series.find(series => series.field === 'temperature')!;
        const peer = { ...temperature, id: 'peer-temperature', sourceId: 'peer-source' };
        observer.series.push(peer);
        temperature.nativeStepSeconds = null;
        temperature.outputStepSeconds = 600;
        temperature.samples[0].state = 'stale';
        Object.assign(temperature.samples[1], { state: 'missing', value: null });
        const comparison = {
            id: 'temperature-divergence', evidenceIds: [temperature.id, peer.id] as [string, string],
            field: 'temperature', pointId: observer.pointId, validTime: temperature.samples[0].validTime,
            validRange: null, difference: 6, diverged: true, threshold: 4, independent: true, commonUpstream: [],
        };
        observer.comparisons = [comparison,
            { ...comparison, id: 'second-divergence', difference: 4, validTime: temperature.samples[1].validTime },
            { ...comparison, id: 'unknown-threshold', difference: 3, diverged: null, threshold: null },
        ];
        const sources = journalSourcesHtml(read, briefing, { facts: '', providers: '', anomalies: '', credits: '' });
        const sunsetDetail = journalSunsetHtml(read, briefing.solar);
        const surfaces = {
            sunset: sunsetDetail, sources, light: journalLightHtml(read, briefing),
            advice: journalAdviceHtml(read, 'landscape'), timeline: journalTimelineDetailHtml(read),
            window: journalWindowHtml(read, read.body!.timeline.windows[0].id), page: pageHtml(briefing, 8, null, read),
        };
        for (const [name, html] of Object.entries(surfaces)) {
            expect(html, name).not.toMatch(/<pre\b|(?:&quot;|")(?:directionalReadings|pointId|temporalSemantics)(?:&quot;|")\s*:|\{\s*(?:&quot;|")[\w-]+(?:&quot;|")\s*:/iu);
        }

        expect(sunsetDetail).toContain('<dt>观测点坐标</dt><dd>北纬 31.23° · 东经 121.47°</dd>');
        expect(sunsetDetail).toContain(`<dt>时间采样</dt><dd>${sunset.sequence.length} 帧 · 每 ${sunset.parameters.geometryStepMinutes} 分钟</dd>`);
        expect(sunsetDetail).toContain('<dt>着色强度分级阈值</dt>');
        for (const {id, url, use} of sunset.references) {
            expect(sunsetDetail).toContain(`href="${url}"`);
            expect(sunsetDetail).toContain(`>${id}</a> · ${use}`);
        }
        expect(sources).toContain('aria-label="观测点预报序列"');
        expect(sources).toContain('<th scope="row">气温</th>');
        expect(sources).toContain('<th scope="row">位势高度（850 hPa）</th>');
        expect(sources).toContain('<td>前一小时平均</td>');
        expect(sources).toContain('<td>未知 / 10 分钟</td><td>时刻值</td><td>有效 22 · 旧值 1 · 缺失 1</td>');
        expect(sources).toContain('气温 · synthetic-gfs 与 peer-source：显著分歧 2 次 · 最大差值 6 °C（00:00）');
        expect(sources).toContain('分歧阈值未设定 1 次 · 最大差值 3 °C');
    });

    it('renders one model row per readable source and suppresses stray evidence hashes', async () => {
        const f = sharedJournalFixture();
        const { data, journal } = await f.service(f.location.id);
        const source = data!.sources[0];
        const extra = { ...source, id: `evidence:${'a'.repeat(64)}` };
        data!.sources.push(source, extra, { ...extra, id: `evidence:${'b'.repeat(64)}`, model: 'unlinked' });
        const html = journalSourcesHtml(journal!, data!, { facts: '', providers: '', anomalies: '', credits: '' });
        const models = html.split('aria-label="来源所用模型"')[1].split('</table>')[0];
        expect(models).toContain('<th scope="col">来源标识</th><th scope="col">提供方</th><th scope="col">模型</th>');
        expect(models.match(/<th scope="row">synthetic-gfs<\/th>/gu)).toHaveLength(1);
        expect(models).toContain('<th scope="row">未提供</th><td>synthetic</td><td>unlinked</td>');
        expect(html).not.toMatch(/evidence:[a-f0-9]{64}/iu);
    });

    it('escapes authored text and limits source links to HTTP(S)', async () => {
        const f = sharedJournalFixture();
        const { data, journal } = await f.service(f.location.id);
        journal!.body!.editorial!.frontPage.headline = '<img src=x onerror=alert(1)>';
        journal!.body!.sources[0].attributionUrl = 'javascript:alert(1)';
        expect(pageHtml(data!, 8, null, journal!)).toContain('&lt;img src=x onerror=alert(1)&gt;');
        expect(detailHtml(data!, 'sources', 8, null, journal!)).not.toContain('href="javascript:');
    });
    it('prints concrete diagnostics, coalesces them and omits the empty footer summary', async () => {
        const f = sharedJournalFixture();
        const { data, journal } = await f.service(f.location.id);
        journal!.body!.unknowns = [];
        const footer = () => newspaperHtml(data!, null, journal!).split('<footer class="paper-footer">')[1].split('</footer>')[0];
        expect(footer()).not.toContain('<span>');
        data!.hours[8].weather.cloudTotal.state = 'conflict';
        data!.hours[9].weather.cloudTotal.state = 'conflict';
        journal!.body!.unknowns = [
            '部分天气来源在本时段达到显著分歧阈值。',
            '缺少同源同区间的水平直射与散射辐射配对。',
            '天气证据：COVERAGE_INCOMPLETE',
        ];
        expect(footer()).toContain('总云量多源分歧；直射与散射辐射未配对等 3 项');
    });

    it('collapses empty selections, distinguishing elapsed light and outdoor risk', async () => {
        const f = sharedJournalFixture({ now: '2026-11-17T23:00:00+08:00' });
        const { data, journal } = await f.service(f.location.id);
        const paper = () => newspaperHtml(data!, null, journal!);
        expect(paper()).toContain('今日自然光时段已结束。明早清晨蓝调');
        expect(paper()).not.toContain('journal-window-groups');
        journal!.body!.timeline.windows = [];
        expect(paper()).toContain('今日全天暂无户外拍摄窗口');
        expect(paper()).toContain('今日暂无符合条件的主推或等待时段。');
        const range = { start: data!.hours[8].start, end: data!.hours[8].end };
        journal!.body!.risks.push({ ...range, code: 'air-quality', message: '空气污染', sourceIds: [] });
        expect(paper()).toContain('今日暂无符合条件的主推或等待时段。');
        journal!.body!.risks[0].code = 'strong-wind';
        expect(paper()).toContain('今日户外受天气风险限制，转室内或窗边取景。');
    });

    it('keeps a known sunset rating independent from legacy unknown compatibility fields', async () => {
        const f = sharedJournalFixture();
        const { data, journal } = await f.service(f.location.id);
        journal!.body!.sunset.overall.level = 4;
        data!.sunsetOpportunity.level = null;
        expect(pageHtml(data!, 8, null, journal!)).toContain('4 / 5 · 较高');
        expect(detailHtml(data!, 'sunset', 8, null, journal!)).toContain('4 / 5 · 较高');
    });
});
