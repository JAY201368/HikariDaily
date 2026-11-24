vi.mock('server-only', () => ({}));
import { describe, expect, it, vi } from 'vitest';
import { sharedJournalFixture } from '../fixtures/shared-journal';
import { bookHtml, detailHtml, newspaperHtml, pageHtml } from '../../src/components/prototype-frontend/adapter';
import { journalIdentity, journalStatus } from '../../src/components/prototype-frontend/journal-view';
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
            `<dl>\n<dt>当前期次</dt>\n<dd>${label}（${time}） · 第 ${edition} 期</dd>\n<dt>内容生成</dt>`,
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
            '<dl>\n<dt>当前期次</dt>\n<dd>天气与摄影基础版</dd>\n<dt>内容生成</dt>',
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
        for (const label of ['内容生成', '天气检查', '阅读投影', '原始证据', '署名与使用许可'])
            expect(detailHtml(data!, 'sources', 8, null, journal!)).toContain(label);
        expect(html).not.toMatch(/以现场为准|不保证|仅供参考|实际.*仍需.*判断|别抱太大期望|参考价值打折扣/);
    });
    it('escapes authored text and limits source links to HTTP(S)', async () => {
        const f = sharedJournalFixture();
        const { data, journal } = await f.service(f.location.id);
        journal!.body!.headline.short = '<img src=x onerror=alert(1)>';
        journal!.body!.sources[0].attributionUrl = 'javascript:alert(1)';
        expect(pageHtml(data!, 8, null, journal!)).toContain('&lt;img src=x onerror=alert(1)&gt;');
        expect(detailHtml(data!, 'sources', 8, null, journal!)).not.toContain('href="javascript:');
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
