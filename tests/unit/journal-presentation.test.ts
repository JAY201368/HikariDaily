vi.mock('server-only', () => ({}));
import { describe, expect, it, vi } from 'vitest';
import { sharedJournalFixture } from '../fixtures/shared-journal';
import { bookHtml, detailHtml, newspaperHtml, pageHtml } from '../../src/components/prototype-frontend/adapter';
import fieldcraft from '../../src/content/knowledge/original-fieldcraft.v1.json';
import {
    journalAdviceHtml, journalBookHtml, journalIdentity, journalLightHtml, journalSourcesHtml, journalStatus,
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
    it.each([
        { status: 'preparing', label: '正在准备当地天气与基础版。 · 后台正在检查或更新' },
        { status: 'foundation', label: '天气与摄影基础版' },
    ] as const)('renders the pre-morning $status dateline and foundation sources', async ({ status, label }) => {
        const f = sharedJournalFixture({ status, now: '2026-11-17T02:30:00+08:00' });
        const { data, journal } = await f.service(f.location.id);
        expect(journal!.edition).toBeNull();
        expect(journal!.recordedEdition?.slot).toBe('morning');
        expect(newspaperHtml(data!, null, journal!)).toContain(`<span>${journal!.localDate} · ${label}</span>`);
        expect(detailHtml(data!, 'sources', 2, null, journal!)).toContain(
            '<dt>当前期次</dt><dd>天气与摄影基础版</dd>',
        );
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
        expect(paper).toContain('首期日刊正在准备');
        expect(journal!.body!.risks.filter(risk => risk.code === 'air-quality').length).toBeGreaterThan(3);
        expect(paper.match(/class="briefing-risk"[^>]*>(.*?)<\/div>/s)?.[1]).toBe(
            '<ul><li>15–17 时空气不健康（美国标准 AQI 最高 157），户外别久留</li></ul>',
        );
    });
    it('uses the authoritative issue for paper, all genres, timeline, sunset and no-script', async () => {
        const f = sharedJournalFixture();
        const { data, journal } = await f.service(f.location.id);
        const body = journal!.body!;
        body.headline.short = '共享正文头条。';
        data!.interpretation.headline = '旧适配头条';
        const html = pageHtml(data!, 8, null, journal!);
        expect(html).toContain('共享正文头条。');
        expect(html).not.toContain('旧适配头条');
        for (const genre of body.genres)
            for (const copy of Object.values(genre.manual)) {
                expect(html).toContain(copy.short);
                expect(detailHtml(data!, `advice-${genre.genre}`, 8, null, journal!)).toContain(copy.full);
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
            expect(left).toContain(item.manual.composition.id);
            expect(left).not.toMatch(/journal-manual-visual|journal-page-link/);
            expect(right).toContain(item.manual.operation.id);
            expect(right).toContain(item.manual.film.short);
            expect(right).toContain(item.manual.alternative.id);
            expect(right).toContain('示例 · ');
            expect(right).toContain('class="film-can"');
            expect(right).toContain(`data-diagram="${item.genre === 'landscape' ? 'horizon' : item.genre}"`);
            expect(spreads[index].match(/class="paper-action journal-page-link"/g)).toHaveLength(1);
        }
        expect(journalBookHtml(journal!)).not.toContain('class="film-can"');
        data!.advice.landscape.film = { ...data!.advice.landscape.film, type: '彩色反转片', sensitivity: '低感' };
        const landscape = journalBookHtml(journal!, data!).split('</article>')[0];
        expect(landscape).toContain('FUJICHROME PROVIA 100F');
        expect(landscape).not.toContain('示例 · ');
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
        landscape.advice.short = historic;
        landscape.advice.full = historic + '\n用横幅拍一张带地景的全景。';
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
        expect(detail('advice-landscape')).toContain(landscape.advice.full);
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
        expect(timeline.match(/data-window-genre=/g)).toHaveLength(journal!.body!.timeline.windows.length);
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
        window.reasons = [aod];
        expect(reason()).toBe(opportunityReason);

        opportunity.reasons = [radiation];
        opportunity.action = '先沿岸线安排前景。再补拍近处细节。';
        expect(reason()).toBe('先沿岸线安排前景。');
        const evidence = html().split('<details class="detail-evidence"><summary>判断依据与气象说明</summary>')[1].split('</details>')[0];
        expect(evidence).toContain('气溶胶光学厚度预报为 0.10。');
        expect(evidence).toContain(radiation);

        window.qualification = 'unknown';
        expect(reason()).toBe('气溶胶光学厚度预报为 0.10。');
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
        genre.advice.knowledgeKeys = entries.map(item => item.key);
        const html = detailHtml(data!, 'advice-landscape', 8, null, journal!);
        expect(html.match(/data-toc-target="manual-/g)).toHaveLength(6);
        expect(html.match(/class="knowledge-number"/g)).toHaveLength(2);
        expect(html.match(/逐光原创摄影现场方法/g)).toHaveLength(1);
        expect(html).toContain('CC BY 4.0');
        expect(html).not.toMatch(/#\/chunks|版本 1/);
        for (const [part, copy] of Object.entries(genre.manual)) {
            expect(html).toContain(`data-detail-section="manual-${part}" data-copy-id="${copy.id}"`);
            expect(html).toContain(copy.full);
        }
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

    it('escapes authored text and limits source links to HTTP(S)', async () => {
        const f = sharedJournalFixture();
        const { data, journal } = await f.service(f.location.id);
        journal!.body!.headline.short = '<img src=x onerror=alert(1)>';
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
        journal!.body!.sunset.copy.short = '人工合成晚霞观察。';
        data!.sunsetOpportunity.level = null;
        expect(pageHtml(data!, 8, null, journal!)).toContain('4 / 5 · 较高');
        expect(detailHtml(data!, 'sunset', 8, null, journal!)).toContain('4 / 5 · 较高');
    });
});
