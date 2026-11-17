vi.mock('server-only', () => ({}));
import { describe, expect, it, vi } from 'vitest';
import { sharedJournalFixture } from '../fixtures/shared-journal';
import { pageHtml, detailHtml } from '../../src/components/prototype-frontend/adapter';
import { journalStatus } from '../../src/components/prototype-frontend/journal-view';
describe('shared journal presentation', () => {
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
