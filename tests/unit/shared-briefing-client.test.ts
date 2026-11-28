import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { BriefingController, fetchBriefing, MAX_PREPARATION_POLLS, PREPARATION_REFRESH_MS, SHARED_REFRESH_MS, VISIT_TIMEOUT_MS, READ_TIMEOUT_MS, READ_RETRY_MS, type ClientRuntime } from '../../src/components/briefing-client/controller';
import { sharedJournalFixture } from '../fixtures/shared-journal';
import type { BriefingResult } from '../../src/server/briefing-service';

const base = sharedJournalFixture();
const initial = await base.service(base.location.id);
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }
function response(result: BriefingResult) { return Response.json({ data: result.data, error: result.error, ...(result.journal ? { journal: result.journal } : {}) }, { status: result.status }); }
function harness(result = initial, registered = false) {
  vi.useFakeTimers(); vi.setSystemTime(Date.parse(result.journal!.projectedAt));
  let visible = true, url = `https://local.test/?place=${base.location.id}`;
  const fetcher = vi.fn<ClientRuntime['fetch']>(async path => path === '/api/journal/visit' ? Response.json({ data: { preparing: true }, error: null }, { status: 202 }) : response(result));
  const runtime: ClientRuntime = { now: Date.now, fetch: fetcher, visible: () => visible, timer: (cb, ms) => { const id = setTimeout(cb, ms); return () => clearTimeout(id); },
    readUrl: () => url, writeUrl: s => { url = `https://local.test/?place=${s.place}&genre=${s.genre}`; }, readMemory: () => null, writeMemory: () => {}, sharedJournal: true, workspace: true };
  const controller = new BriefingController({ place: base.location.id, genre: 'landscape', result, visitRegistered: registered });
  return { controller, runtime, fetcher, setVisible(value: boolean) { visible = value; controller.visibilityChanged(); } };
}
const settle = () => vi.advanceTimersByTimeAsync(0);
afterEach(() => vi.useRealTimers());
describe('shared reading controller', () => {
  it('does not repeat the SSR document visit during hydration', async () => {
    const h = harness(initial, true); h.controller.start(h.runtime); await settle();
    expect(h.fetcher.mock.calls.map(c => c[0])).toEqual([`/api/briefing?place=${encodeURIComponent(base.location.id)}`]);
    h.controller.stop(); h.controller.start(h.runtime); await settle();
    expect(h.fetcher.mock.calls.some(c => c[0] === '/api/journal/visit')).toBe(false); h.controller.stop();
  });
  it('registers one browser entry, reuses that visit through StrictMode, and never invokes private models', async () => {
    const h = harness(), visit = deferred<Response>();
    h.fetcher.mockReturnValueOnce(visit.promise);
    h.controller.start(h.runtime); h.controller.stop(); h.controller.start(h.runtime);
    visit.resolve(Response.json({ data: {}, error: null }, { status: 202 })); await settle();
    h.controller.workspaceChanged(); h.controller.focusChanged(); h.controller.selectHour(18); h.controller.selectGenre('street'); await settle();
    expect(h.fetcher.mock.calls.map(c => c[0])).toEqual(['/api/journal/visit', `/api/briefing?place=${encodeURIComponent(base.location.id)}`]);
    expect(h.fetcher.mock.calls[0][1]).toMatchObject({ method: 'POST', credentials: 'same-origin', cache: 'no-store', body: JSON.stringify({ placeId: base.location.id }) });
    expect(h.controller.getSnapshot()).toMatchObject({ selectedHour: 18, genre: 'street', advice: null, adviceContext: null }); h.controller.stop();
  });
  it('continues public reading after bounded visit registration even when transport ignores cancellation', async () => {
    const h = harness(), visit = deferred<Response>(); h.fetcher.mockReturnValueOnce(visit.promise);
    h.controller.start(h.runtime); await settle();
    await vi.advanceTimersByTimeAsync(VISIT_TIMEOUT_MS);
    expect(h.fetcher.mock.calls[0][1].signal?.aborted).toBe(true);
    expect(h.fetcher).toHaveBeenCalledTimes(2); expect(h.controller.getSnapshot().result?.journal?.edition?.id).toBe('synthetic-edition-1');
    visit.resolve(Response.json({ data: {}, error: null }, { status: 202 })); await settle(); expect(h.fetcher).toHaveBeenCalledTimes(2); h.controller.stop();
  });
  it('ignores a supplied private pair when the initial result is a public journal', () => {
    const controller = new BriefingController({ place: base.location.id, genre: 'landscape', result: initial,
      workspace: { context: { ownerId: 'private-owner' } as never, advice: { metadata: { ownerId: 'private-owner' } } as never } });
    expect(controller.getSnapshot()).toMatchObject({ advice: null, adviceContext: null });
    expect(controller.getSnapshot().result).toBe(initial);
  });
  it.each(['network', 'http'] as const)('retries a failed %s registration only on explicit user retry, then resumes read-only refresh', async mode => {
    const h = harness();
    if (mode === 'network') h.fetcher.mockRejectedValueOnce(new Error('visit network'));
    else h.fetcher.mockResolvedValueOnce(Response.json({ data: null, error: { code: 'UNAVAILABLE' } }, { status: 503 }));
    h.controller.start(h.runtime); await settle();
    expect(h.controller.getSnapshot().visitError).toBe('地点后台更新登记暂未完成。');
    expect(h.fetcher.mock.calls.filter(c => c[0] === '/api/journal/visit')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(SHARED_REFRESH_MS); h.controller.focusChanged(); await settle();
    expect(h.fetcher.mock.calls.filter(c => c[0] === '/api/journal/visit')).toHaveLength(1);
    h.controller.retry(); await settle();
    expect(h.fetcher.mock.calls.filter(c => c[0] === '/api/journal/visit')).toHaveLength(2);
    h.controller.retry(); await settle(); h.controller.focusChanged(); await vi.advanceTimersByTimeAsync(SHARED_REFRESH_MS);
    expect(h.fetcher.mock.calls.filter(c => c[0] === '/api/journal/visit')).toHaveLength(2);
    expect(h.controller.getSnapshot().visitError).toBeNull();
    expect(h.controller.getSnapshot().result?.journal?.edition?.id).toBe('synthetic-edition-1'); h.controller.stop();
  });
  it('ends a stalled read at 30 seconds, preserves selection and recovers without renewing a successful visit', async () => {
    const h = harness(); h.controller.start(h.runtime); await settle(); h.controller.selectHour(17); h.controller.selectGenre('portrait');
    const previous = h.controller.getSnapshot().result;
    const pending = deferred<Response>(); h.fetcher.mockReturnValueOnce(pending.promise); h.controller.retry();
    const signal = h.fetcher.mock.calls.at(-1)![1].signal!;
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS - 1); expect(h.controller.getSnapshot().loading).toBe(true);
    await vi.advanceTimersByTimeAsync(1); expect(signal.aborted).toBe(true);
    expect(h.controller.getSnapshot()).toMatchObject({ loading: false, refreshFailed: true, selectedHour: 17, genre: 'portrait' });
    expect(h.controller.getSnapshot().result).toBe(previous);
    const newer = await sharedJournalFixture({ edition: 2 }).service(base.location.id);
    h.fetcher.mockResolvedValueOnce(response(newer)); h.controller.retry(); await settle();
    pending.resolve(response(initial)); await settle();
    expect(h.controller.getSnapshot()).toMatchObject({ loading: false, refreshFailed: false, selectedHour: 17, genre: 'portrait', result: { journal: { edition: { edition: 2 } } } });
    expect(h.fetcher.mock.calls.filter(c => c[0] === '/api/journal/visit')).toHaveLength(1); h.controller.stop(); expect(vi.getTimerCount()).toBe(0);
  });
  it('keeps the visible edition through a gateway error and an offline retry, then recovers on the minute clock', async () => {
    const h = harness(); h.controller.start(h.runtime); await settle();
    const previous = h.controller.getSnapshot().result;
    h.fetcher.mockResolvedValueOnce(new Response('<html>Bad gateway</html>', { status: 502 }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await vi.advanceTimersByTimeAsync(SHARED_REFRESH_MS);
    expect(h.controller.getSnapshot().result).toBe(previous);
    expect(h.controller.getSnapshot().refreshFailed).toBe(true);
    await vi.advanceTimersByTimeAsync(READ_RETRY_MS - 1);
    expect(h.fetcher).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.fetcher).toHaveBeenCalledTimes(4);
    expect(h.controller.getSnapshot().result).toBe(previous);
    expect(h.controller.getSnapshot().refreshFailed).toBe(true);
    await vi.advanceTimersByTimeAsync(SHARED_REFRESH_MS - 1);
    expect(h.fetcher).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.fetcher).toHaveBeenCalledTimes(5);
    expect(h.controller.getSnapshot()).toMatchObject({ refreshFailed: false, result: { error: null } });
    h.controller.stop();
  });
  it('installs an authoritative weather outage, including the astronomy data, after a transient failure', async () => {
    const h = harness(); h.controller.start(h.runtime); await settle();
    const unavailable = await sharedJournalFixture({ status: 'data-only', missing: true }).service(base.location.id);
    h.fetcher.mockResolvedValueOnce(response({ status: 503, data: null, error: { code: 'LOCATION_UNAVAILABLE', message: '地点服务暂不可用' } }))
      .mockResolvedValueOnce(response(unavailable));
    await vi.advanceTimersByTimeAsync(SHARED_REFRESH_MS);
    expect(h.controller.getSnapshot().refreshFailed).toBe(true);
    await vi.advanceTimersByTimeAsync(READ_RETRY_MS);
    expect(h.controller.getSnapshot()).toMatchObject({ refreshFailed: false, result: { status: 503, data: { solar: unavailable.data!.solar }, error: { code: 'WEATHER_UNAVAILABLE' } } });
    h.controller.stop();
  });
  it('commits compatible weather and the entire new edition atomically, preserving selections', async () => {
    const h = harness(); h.controller.start(h.runtime); await settle(); h.controller.selectHour(17); h.controller.selectGenre('portrait');
    const next = await sharedJournalFixture({ edition: 2 }).service(base.location.id);
    const snapshots: ReturnType<BriefingController['getSnapshot']>[] = [];
    h.controller.subscribe(() => snapshots.push(h.controller.getSnapshot()));
    h.fetcher.mockResolvedValueOnce(response(next)); h.controller.retry(); await settle();
    expect(h.controller.getSnapshot().result?.journal?.edition?.edition).toBe(2);
    expect(h.controller.getSnapshot()).toMatchObject({ selectedHour: 17, genre: 'portrait' });
    for (const state of snapshots) {
      const result = state.result!;
      expect(result.data?.generatedAt).toBe(result.journal?.projectedAt);
      expect(result.data?.summary.headline).toBe(result.journal?.body?.editorial?.frontPage.headline);
      expect(result.journal?.body?.timeline.windows).toEqual(result.journal?.projection?.windows);
    }
    expect(h.fetcher.mock.calls.filter(c => c[0] === '/api/journal/visit')).toHaveLength(1); h.controller.stop();
  });
  it('uses minute refresh, pauses while hidden and never renews activity on resume or account events', async () => {
    const h = harness(); h.controller.start(h.runtime); await settle();
    await vi.advanceTimersByTimeAsync(SHARED_REFRESH_MS - 1); expect(h.fetcher).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1); expect(h.fetcher).toHaveBeenCalledTimes(3);
    h.setVisible(false); await vi.advanceTimersByTimeAsync(SHARED_REFRESH_MS * 3); expect(h.fetcher).toHaveBeenCalledTimes(3);
    h.setVisible(true); await settle(); expect(h.fetcher).toHaveBeenCalledTimes(4);
    h.controller.workspaceChanged(); h.controller.focusChanged(); await settle(); expect(h.fetcher).toHaveBeenCalledTimes(4);
    expect(h.fetcher.mock.calls.filter(c => c[0] === '/api/journal/visit')).toHaveLength(1); h.controller.stop();
  });
  it('bounds fast preparation polling, then continues on the ordinary minute clock', async () => {
    const preparing = await sharedJournalFixture({ status: 'preparing' }).service(base.location.id);
    const h = harness(preparing); h.controller.start(h.runtime); await settle();
    await vi.advanceTimersByTimeAsync(PREPARATION_REFRESH_MS * (MAX_PREPARATION_POLLS - 1));
    expect(h.fetcher).toHaveBeenCalledTimes(MAX_PREPARATION_POLLS + 1);
    await vi.advanceTimersByTimeAsync(PREPARATION_REFRESH_MS); expect(h.fetcher).toHaveBeenCalledTimes(MAX_PREPARATION_POLLS + 1);
    await vi.advanceTimersByTimeAsync(SHARED_REFRESH_MS - PREPARATION_REFRESH_MS); expect(h.fetcher).toHaveBeenCalledTimes(MAX_PREPARATION_POLLS + 2);
    h.controller.stop();
  });
  it('does not abort a slow current read at every fast-poll tick', async () => {
    const preparing = await sharedJournalFixture({ status: 'preparing' }).service(base.location.id);
    const h = harness(preparing); h.controller.start(h.runtime); await settle();
    const pending = deferred<Response>(); h.fetcher.mockReturnValueOnce(pending.promise);
    await vi.advanceTimersByTimeAsync(PREPARATION_REFRESH_MS); const call = h.fetcher.mock.calls.at(-1)!;
    await vi.advanceTimersByTimeAsync(PREPARATION_REFRESH_MS * 3);
    h.controller.visibilityChanged(); h.controller.focusChanged();
    expect(call[1].signal?.aborted).toBe(false); expect(h.fetcher).toHaveBeenCalledTimes(3);
    pending.resolve(response(preparing)); await settle(); expect(h.controller.getSnapshot().loading).toBe(false); h.controller.stop();
  });
  it('projects again at an exact window boundary before the next minute tick', async () => {
    const first = initial.journal!.projection!.windows.find(w => Date.parse(w.range.end) > Date.parse(initial.journal!.projectedAt))!;
    const at = new Date(Date.parse(first.range.end) - 100).toISOString();
    const result = await sharedJournalFixture({ now: at }).service(base.location.id);
    const h = harness(result); h.controller.start(h.runtime); await settle(); const count = h.fetcher.mock.calls.length;
    await vi.advanceTimersByTimeAsync(99); expect(h.fetcher).toHaveBeenCalledTimes(count);
    await vi.advanceTimersByTimeAsync(1); expect(h.fetcher).toHaveBeenCalledTimes(count + 1); h.controller.stop();
  });
  it('clears old-day content at midnight without recording another visit and rejects the old-day response', async () => {
    const now = '2026-11-17T23:59:59.900+08:00';
    const result = await sharedJournalFixture({ now }).service(base.location.id);
    const h = harness(result); h.controller.start(h.runtime); await settle(); h.controller.selectHour(23);
    h.fetcher.mockRejectedValueOnce(new TypeError('Failed to fetch')); h.controller.retry(); await settle();
    expect(h.controller.getSnapshot().refreshFailed).toBe(true);
    const next = deferred<Response>(); h.fetcher.mockReturnValueOnce(next.promise);
    await vi.advanceTimersByTimeAsync(100);
    expect(h.controller.getSnapshot()).toMatchObject({ result: null, selectedHour: null, loading: true, refreshFailed: false });
    next.resolve(response(result)); await settle();
    expect(h.controller.getSnapshot().result).toMatchObject({ data: null, error: { code: 'BRIEFING_UNAVAILABLE' } });
    expect(h.fetcher.mock.calls.filter(c => c[0] === '/api/journal/visit')).toHaveLength(1); h.controller.stop();
  });
  it('late old-place requests cannot install a snapshot after switching locations', async () => {
    const h = harness(); h.controller.start(h.runtime); await settle();
    const pending = deferred<Response>(); h.fetcher.mockReturnValueOnce(pending.promise); h.controller.retry();
    const oldSignal = h.fetcher.mock.calls.at(-1)![1].signal!;
    const other = structuredClone(initial); const id = 'geonames:1816670';
    other.data!.location.id = id; other.journal!.location.id = id;
    other.journal!.body!.target.locationId = id; other.journal!.projection!.target.locationId = id;
    h.fetcher.mockResolvedValueOnce(Response.json({ data: {}, error: null }, { status: 202 })).mockResolvedValueOnce(response(other));
    h.controller.selectPlace(id); await settle(); pending.resolve(response(initial)); await settle();
    expect(oldSignal.aborted).toBe(true); expect(h.controller.getSnapshot().result?.journal?.location.id).toBe(id);
    expect(h.fetcher.mock.calls.filter(c => c[0] === '/api/journal/visit')).toHaveLength(2); h.controller.stop();
  });
  it('leaves the GET cache mode unset for legacy and shared reads while preserving cancellation', async () => {
    for (const sharedJournal of [false, true]) {
      const signal = new AbortController().signal;
      const fetcher = vi.fn<ClientRuntime['fetch']>(async () => sharedJournal ? response(initial) : Response.json({ data: initial.data, error: null }));
      await fetchBriefing({ sharedJournal, fetch: fetcher }, base.location.id, signal);
      expect(fetcher).toHaveBeenCalledWith(`/api/briefing?place=${encodeURIComponent(base.location.id)}`, { signal });
      expect(fetcher.mock.calls[0][1]).not.toHaveProperty('cache');
    }
  });
  it('preserves invalid-location and resolver errors before a journal can exist', async () => {
    for (const [status, code] of [[400, 'INVALID_LOCATION'], [404, 'LOCATION_NOT_FOUND'], [503, 'LOCATION_UNAVAILABLE']] as const) {
      await expect(fetchBriefing({ sharedJournal: true, fetch: async () => Response.json({ data: null, error: { code, message: '地点服务状态' } }, { status }) }, base.location.id, new AbortController().signal)).resolves.toMatchObject({ status, data: null, error: { code } });
    }
  });
  it('formal shared reads reject an unlabelled legacy payload but explicit legacy readers remain supported', async () => {
    const legacy = { data: initial.data, error: null };
    await expect(fetchBriefing({ sharedJournal: true, fetch: async () => Response.json(legacy) }, base.location.id, new AbortController().signal)).rejects.toThrow('MISSING_SHARED_JOURNAL');
    await expect(fetchBriefing({ fetch: async () => Response.json(legacy) }, base.location.id, new AbortController().signal)).resolves.toMatchObject({ status: 200, data: { schemaVersion: '2' } });
  });
});
