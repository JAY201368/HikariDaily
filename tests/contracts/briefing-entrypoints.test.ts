import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const entry = vi.hoisted(() => ({ getBriefing: vi.fn(), visit: vi.fn(), wake: vi.fn(), headers: new Headers() }));
vi.mock("../../src/server/briefing-service", async () => {
  const service = await import("../../src/server/briefing-service/result");
  return { ...service, getBriefing: entry.getBriefing };
});
vi.mock('next/headers', () => ({ headers: async () => entry.headers }));
vi.mock('../../src/server/briefing-service/navigation', async () => {
  const actual = await vi.importActual<typeof import('../../src/server/briefing-service/navigation')>('../../src/server/briefing-service/navigation');
  return { ...actual, registerBriefingNavigation: actual.createBriefingNavigationRegistration({ visit: entry.visit, wake: entry.wake }) };
});
import { renderToReadableStream } from "react-dom/server";
import { GET, dynamic as apiDynamic } from "../../src/app/api/briefing/route";
import HomePage, { dynamic as pageDynamic } from "../../src/app/page";
import { pageHtml } from "../../src/components/daily-journal/adapter";
import { briefingFailure } from "../../src/server/briefing-service/result";
import { JournalReadEnvelopeSchema } from "../../src/shared/journal-read";
import { sharedJournalFixture } from "../fixtures/shared-journal";

// Wait for lazy SSR modules just as the document renderer does, with no client scripts.
async function renderDocument(page: Awaited<ReturnType<typeof HomePage>>) {
  const stream = await renderToReadableStream(page);
  await stream.allReady;
  return new Response(stream).text();
}

const fixture = sharedJournalFixture({ variedWeather: true });
const { location } = fixture;
async function readFixture() { return fixture.service(location.id); }
beforeEach(() => { entry.getBriefing.mockReset(); entry.visit.mockReset(); entry.wake.mockReset(); entry.headers = new Headers(); });
describe("T07 SSR/API share the direct service result", () => {
  it("both entrypoints explicitly stay dynamic", () => {
    expect(apiDynamic).toBe("force-dynamic"); expect(pageDynamic).toBe("force-dynamic");
  });
  it.each(["", "?place=", "?place=geonames:1&place=geonames:2", "?place=geonames:1&date=2020-01-01",
    "?place=geonames:1&latitude=39&longitude=116", "?place=geonames:1&url=https://secret.test",
    "?place=geonames:1&fields=temperature", "?place=geonames:1&genre=street"])("rejects non-contract API parameters %s", async (query) => {
    // ID validation belongs to the shared service for a single place value.
    entry.getBriefing.mockImplementation(async () => briefingFailure("INVALID_LOCATION"));
    const response = await GET(new Request(`https://local.test/api/briefing${query}`));
    expect(response.status).toBe(400); expect(await response.json()).toMatchObject({ journal: null, error: { code: "INVALID_LOCATION" } });
    if (query !== "?place=") expect(entry.getBriefing).not.toHaveBeenCalled();
  });
  it("same validated service document is returned by API and rendered directly by SSR", async () => {
    const result = await readFixture(); entry.getBriefing.mockResolvedValue(result);
    const response = await GET(new Request(`https://local.test/api/briefing?place=${location.id}`));
    expect(response.status).toBe(200); expect(response.headers.get("Cache-Control")).toBe("no-store");
    const envelope = JournalReadEnvelopeSchema.parse(await response.json());
    expect(envelope).toEqual({ journal: result.journal, error: null });
    const html = await renderDocument(await HomePage({ searchParams: Promise.resolve({ place: location.id, genre: "street" }) }));
    expect(entry.getBriefing.mock.calls).toEqual([[location.id], [location.id]]);
    expect(html).toContain(result.journal!.body!.editorial!.frontPage.headline);
    expect(html).toContain("内容生成");
    expect(html).toContain("数据获取");
    expect(html).toContain("上游发布");
    expect(html).toContain('data-frontend="journal"');
    expect(html).toContain('id="newspaper"');
    expect(html).toContain('id="handbook"');
    expect(html).toContain("拨针选择小时，北京时间");
    expect(html).toContain("24 小时明细");
    expect(html).not.toContain("window.HIKARI");
  });
  it.each(["ready", "partial", "stale"] as const)("API preserves 200 %s", async (state) => {
    const result = await readFixture(); result.journal!.weather!.state = state; entry.getBriefing.mockResolvedValue(result);
    const response = await GET(new Request(`https://local.test/api/briefing?place=${location.id}`));
    expect(response.status).toBe(200); expect((await response.json()).journal.weather.state).toBe(state);
  });
  it.each(["INVALID_LOCATION", "LOCATION_NOT_FOUND", "LOCATION_UNAVAILABLE", "BRIEFING_UNAVAILABLE"] as const)("preserves stable %s errors in SSR and API", async (code) => {
    const result = briefingFailure(code); entry.getBriefing.mockResolvedValue(result);
    const response = await GET(new Request(`https://local.test/api/briefing?place=${location.id}`));
    expect(response.status).toBe(result.status); expect(await response.json()).toEqual({ journal: null, error: result.error });
    const html = await renderDocument(await HomePage({ searchParams: Promise.resolve({ place: location.id }) }));
    expect(html).toContain(result.error!.message); expect(html).toContain(code); expect(html).not.toContain("24 小时天气与光照");
  });
  it("503 unavailable can still render solar and missing indicators", async () => {
    const outage = sharedJournalFixture({ status: 'data-only', missing: true });
    const result = await outage.service(outage.location.id);
    entry.getBriefing.mockResolvedValue(result);
    const response = await GET(new Request(`https://local.test/api/briefing?place=${location.id}`));
    expect(response.status).toBe(503); expect((await response.json()).journal.observer.solar).toEqual(result.journal!.observer!.solar);
    const html = await renderDocument(await HomePage({ searchParams: Promise.resolve({ place: location.id }) }));
    expect(html).toContain("WEATHER_UNAVAILABLE"); expect(html).toContain("光线时刻 · 天文推算"); expect(html).toContain("天气与空气数据暂不可用");
  });
  it("no location produces no fabricated data or service call; invalid genre defaults", async () => {
    const html = await renderDocument(await HomePage({}));
    expect(html).toContain("日刊投递登记单"); expect(html).not.toContain("id=\"newspaper\""); expect(entry.getBriefing).not.toHaveBeenCalled();
    entry.getBriefing.mockResolvedValue(await readFixture());
    const selected = await renderDocument(await HomePage({ searchParams: Promise.resolve({ place: location.id, genre: "invalid" }) }));
    expect(selected).toContain("当前题材：风光");
  });
  it("duplicate SSR place is invalid and does not resolve", async () => {
    const html = await renderDocument(await HomePage({ searchParams: Promise.resolve({ place: [location.id, location.id] }) }));
    expect(html).toContain("INVALID_LOCATION"); expect(entry.getBriefing).not.toHaveBeenCalled();
  });
  it("renders untrusted text safely and retains long source/missing content in natural flow", async () => {
    const journal = await fixture.readable();
    journal.location.name = '<script>alert("fixture")</script>';
    journal.weather.warnings.push("人工长文".repeat(150));
    const html = pageHtml(journal);
    expect(html).not.toContain('<script>alert("fixture")'); expect(html).toContain("&lt;script&gt;");

  });
});

describe('T11 shared edition SSR/API contract', () => {
  it('returns the same public edition to guests and signed-in requests, and SSR uses that exact edition', async () => {
    const { sharedJournalFixture } = await import('../fixtures/shared-journal');
    const f = sharedJournalFixture(), result = await f.service(f.location.id);
    entry.getBriefing.mockResolvedValue(result);
    const guest = await GET(new Request(`https://local.test/api/briefing?place=${f.location.id}`));
    const member = await GET(new Request(`https://local.test/api/briefing?place=${f.location.id}`, { headers: { cookie: 'private-account-session=synthetic-member' } }));
    const publicView = await guest.json();
    expect(publicView).toEqual(await member.json());
    expect(publicView.journal).toMatchObject({
      edition: { slot: 'morning' }, recordedEdition: { slot: 'morning' },
    });
    const html = await renderDocument(await HomePage({ searchParams: Promise.resolve({ place: f.location.id }) }));
    expect(html).toContain('data-journal-edition="synthetic-edition-1"');
    expect(html).toContain('aria-label="共享日刊状态"');
    expect(html).toContain(result.journal!.body!.editorial!.frontPage.headline);
    expect(html).toContain(result.journal!.body!.editorial!.chapters.landscape!.lead);
    expect(html).toContain('<noscript>'); expect(html).toContain('光线时刻 · 天文推算');
    expect(html).not.toContain('登录后可配置模型'); expect(html).not.toContain('重新生成建议');
    expect(html).not.toContain('<strong>null'); expect(html).toContain(result.journal!.body!.editorial!.chapters.landscape!.film.note);
  });
  it('prints background update status while preserving the current edition and editorial clocks', async () => {
    const { sharedJournalFixture } = await import('../fixtures/shared-journal');
    const f = sharedJournalFixture({ backgroundUpdating: true }), result = await f.service(f.location.id);
    entry.getBriefing.mockResolvedValue(result);
    const response = await GET(new Request(`https://local.test/api/briefing?place=${f.location.id}`));
    expect((await response.json()).journal).toMatchObject({ status: 'published', backgroundUpdating: true, edition: result.journal!.edition,
      contentGeneratedAt: result.journal!.contentGeneratedAt, weatherCheckedAt: result.journal!.weatherCheckedAt });
    const html = await renderDocument(await HomePage({ searchParams: Promise.resolve({ place: f.location.id }) }));
    expect(html).toContain('后台正在检查或更新'); expect(html).toContain('data-journal-edition="synthetic-edition-1"');
  });
  it('escapes shared editorial, location and source text in static and no-script outlets', async () => {
    const { sharedJournalFixture } = await import('../fixtures/shared-journal');
    const f = sharedJournalFixture();
    f.location.name = '<img src=x onerror="location()">';
    f.body.editorial!.chapters.landscape!.lead = '<script>editorial()</script>';
    f.body.editorial!.chapters.landscape!.film.note = '<img src=x onerror="film()">';
    f.models.evidence.series[0].provider = '<script>source()</script>';
    const result = await f.service(f.location.id); expect(result.status).toBe(200);
    entry.getBriefing.mockResolvedValue(result);
    const html = await renderDocument(await HomePage({ searchParams: Promise.resolve({ place: f.location.id }) }));
    expect(html).not.toContain('<script>editorial()'); expect(html).not.toContain('<script>source()'); expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;editorial()'); expect(html).toContain('&lt;img');
    const noScript = html.slice(html.indexOf('<noscript>'));
    expect(noScript).toContain('&lt;script&gt;editorial()'); expect(noScript).toContain('&lt;img src=x onerror=&quot;film()&quot;&gt;');
  });
});

describe('SSR visit registration and no-script preparation', () => {
  it('registers a real no-script first navigation before reading and includes a native reread link', async () => {
    const { sharedJournalFixture } = await import('../fixtures/shared-journal');
    const { createSharedBriefingService } = await import('../../src/server/briefing-service/shared-service');
    const f = sharedJournalFixture();
    const service = createSharedBriefingService({ clock: () => Date.parse(f.input.now), resolveLocation: async () => f.location,
      reader: { read: async () => ({ status: 'place-not-registered', body: null, edition: null, projectedAt: f.input.now }) } });
    entry.headers = new Headers({ 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' });
    entry.getBriefing.mockImplementation(service);
    const html = await renderDocument(await HomePage({ searchParams: Promise.resolve({ place: f.location.id }) }));
    expect(entry.visit).toHaveBeenCalledExactlyOnceWith(f.location.id); expect(entry.wake).toHaveBeenCalledOnce();
    expect(entry.visit.mock.invocationCallOrder[0]).toBeLessThan(entry.getBriefing.mock.invocationCallOrder[0]);
    expect(html).toContain('正在准备当地天气与首期日刊。');
    expect(html).toContain('<noscript><p class="empty-state"><a href="/?place=geonames%3A1792947&amp;genre=landscape">重新读取日刊</a>');
    expect(html).toContain('光线时刻 · 天文推算');
  });
  it('never registers an API GET or a speculative SSR read', async () => {
    const { sharedJournalFixture } = await import('../fixtures/shared-journal');
    const f = sharedJournalFixture(); entry.getBriefing.mockResolvedValue(await f.service(f.location.id));
    await GET(new Request(`https://local.test/api/briefing?place=${f.location.id}`, { headers: { 'sec-fetch-mode': 'navigate' } }));
    entry.headers = new Headers({ 'sec-fetch-mode': 'navigate', 'next-router-prefetch': '1' });
    await HomePage({ searchParams: Promise.resolve({ place: f.location.id }) });
    expect(entry.visit).not.toHaveBeenCalled(); expect(entry.wake).not.toHaveBeenCalled();
  });
});
