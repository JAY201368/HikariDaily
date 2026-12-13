import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { BriefingController, fetchBriefing, MAX_PREPARATION_POLLS, PREPARATION_REFRESH_MS, SHARED_REFRESH_MS, VISIT_TIMEOUT_MS, READ_TIMEOUT_MS, READ_RETRY_MS, type ClientRuntime } from '../../src/components/briefing-client/controller';
import { sharedJournalFixture } from '../fixtures/shared-journal';
import type { JournalReadResult } from '../../src/shared/journal-read';

const base = sharedJournalFixture();
const initial = await base.service(base.location.id);
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }
function response(result: JournalReadResult) { return Response.json({ journal: result.journal, error: result.error }, { status: result.status }); }
function harness(result = initial, registered = false) {
  vi.useFakeTimers(); vi.setSystemTime(Date.parse(result.journal!.projectedAt));
  let visible = true, url = `https://local.test/?place=${base.location.id}`;
  const fetcher = vi.fn<ClientRuntime['fetch']>(async path => path === '/api/journal/visit' ? Response.json({ data: { preparing: true }, error: null }, { status: 202 }) : response(result));
  const runtime: ClientRuntime = { now: Date.now, fetch: fetcher, visible: () => visible, timer: (cb, ms) => { const id = setTimeout(cb, ms); return () => clearTimeout(id); },
    readUrl: () => url, writeUrl: s => { url = `https://local.test/?place=${s.place}&genre=${s.genre}`; }, readMemory: () => null, writeMemory: () => {} };
  const controller = new BriefingController({ place: base.location.id, genre: 'landscape', result, visitRegistered: registered });
  return { controller, runtime, fetcher, setVisible(value: boolean) { visible = value; controller.visibilityChanged(); } };
}
const settle = () => vi.advanceTimersByTimeAsync(0);
afterEach(() => vi.useRealTimers());
describe('shared reading controller', () => {
  it('reuses a fresh registered SSR snapshot through hydration and StrictMode until its next refresh', async () => {
    const h = harness(initial, true);
    vi.advanceTimersByTime(1200);
    h.controller.start(h.runtime); h.controller.stop(); h.controller.start(h.runtime); await settle();
    expect(h.controller.getSnapshot().result).toBe(initial);
    expect(h.fetcher).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(SHARED_REFRESH_MS - 1200);
    expect(h.fetcher.mock.calls.map(c => c[0])).toEqual([`/api/briefing?place=${encodeURIComponent(base.location.id)}`]);
    h.controller.stop();
  });
  it('refreshes immediately if hydration crosses a photography window', async () => {
    const end = initial.journal!.projection!.windows.find(w => Date.parse(w.range.end) > Date.parse(initial.journal!.projectedAt))!.range.end;
    const result = await sharedJournalFixture({now: new Date(Date.parse(end) - 100).toISOString()}).service(base.location.id);
    const h = harness(result, true);
    vi.advanceTimersByTime(101);
    h.controller.start(h.runtime); await settle();
    expect(h.fetcher.mock.calls.map(c => c[0])).toEqual([`/api/briefing?place=${encodeURIComponent(base.location.id)}`]);
    h.controller.stop();
  });
  it('keeps fast polling for a registered preparing document and immediately refreshes an expired one', async () => {
    const result = await sharedJournalFixture({status: 'preparing'}).service(base.location.id);
    const h = harness(result, true);
    h.controller.start(h.runtime); await vi.advanceTimersByTimeAsync(PREPARATION_REFRESH_MS - 1);
    expect(h.fetcher).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1); expect(h.fetcher).toHaveBeenCalledOnce(); h.controller.stop();
    const expired = harness(initial, true);
    vi.advanceTimersByTime(SHARED_REFRESH_MS);
    expired.controller.start(expired.runtime); await settle();
    expect(expired.fetcher).toHaveBeenCalledOnce(); expired.controller.stop();
  });
  it('registers one browser entry, reuses that visit through StrictMode, and never invokes private models', async () => {
    const h = harness(), visit = deferred<Response>();
    h.fetcher.mockReturnValueOnce(visit.promise);
    h.controller.start(h.runtime); h.controller.stop(); h.controller.start(h.runtime);
    visit.resolve(Response.json({ data: {}, error: null }, { status: 202 })); await settle();
    h.controller.focusChanged(); h.controller.selectHour(18); h.controller.selectGenre('street'); await settle();
    expect(h.fetcher.mock.calls.map(c => c[0])).toEqual(['/api/journal/visit', `/api/briefing?place=${encodeURIComponent(base.location.id)}`]);
    expect(h.fetcher.mock.calls[0][1]).toMatchObject({ method: 'POST', credentials: 'same-origin', cache: 'no-store', body: JSON.stringify({ placeId: base.location.id }) });
    expect(h.controller.getSnapshot()).toMatchObject({ selectedHour: 18, genre: 'street' }); h.controller.stop();
  });
  it('continues public reading after bounded visit registration even when transport ignores cancellation', async () => {
    const h = harness(), visit = deferred<Response>(); h.fetcher.mockReturnValueOnce(visit.promise);
    h.controller.start(h.runtime); await settle();
    await vi.advanceTimersByTimeAsync(VISIT_TIMEOUT_MS);
    expect(h.fetcher.mock.calls[0][1].signal?.aborted).toBe(true);
    expect(h.fetcher).toHaveBeenCalledTimes(2); expect(h.controller.getSnapshot().result?.journal?.edition?.id).toBe('synthetic-edition-1');
    visit.resolve(Response.json({ data: {}, error: null }, { status: 202 })); await settle(); expect(h.fetcher).toHaveBeenCalledTimes(2); h.controller.stop();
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
    h.fetcher.mockResolvedValueOnce(response({ status: 503, journal: null, error: { code: 'LOCATION_UNAVAILABLE', message: '地点服务暂不可用' } }))
      .mockResolvedValueOnce(response(unavailable));
    await vi.advanceTimersByTimeAsync(SHARED_REFRESH_MS);
    expect(h.controller.getSnapshot().refreshFailed).toBe(true);
    await vi.advanceTimersByTimeAsync(READ_RETRY_MS);
    expect(h.controller.getSnapshot()).toMatchObject({ refreshFailed: false, result: { status: 503, journal: { observer: { solar: unavailable.journal!.observer!.solar } }, error: { code: 'WEATHER_UNAVAILABLE' } } });
    h.controller.stop();
  });
  it('commits the weather and new edition together, preserving selections', async () => {
    const h = harness(); h.controller.start(h.runtime); await settle(); h.controller.selectHour(17); h.controller.selectGenre('portrait');
    const next = await sharedJournalFixture({ edition: 2 }).service(base.location.id);
    const snapshots: ReturnType<BriefingController['getSnapshot']>[] = [];
    h.controller.subscribe(() => snapshots.push(h.controller.getSnapshot()));
    h.fetcher.mockResolvedValueOnce(response(next)); h.controller.retry(); await settle();
    expect(h.controller.getSnapshot().result?.journal?.edition?.edition).toBe(2);
    expect(h.controller.getSnapshot()).toMatchObject({ selectedHour: 17, genre: 'portrait' });
    for (const state of snapshots) {
      const result = state.result!;
      expect(result.journal?.weather?.hours).toHaveLength(24);
      expect(result.journal?.edition?.evidenceId).toBe(result.journal?.body?.evidenceId);
      expect(result.journal?.body?.timeline.windows).toEqual(result.journal?.projection?.windows);
    }
    expect(h.fetcher.mock.calls.filter(c => c[0] === '/api/journal/visit')).toHaveLength(1); h.controller.stop();
  });
  it('uses minute refresh, pauses while hidden and never renews activity on resume or focus', async () => {
    const h = harness(); h.controller.start(h.runtime); await settle();
    await vi.advanceTimersByTimeAsync(SHARED_REFRESH_MS - 1); expect(h.fetcher).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1); expect(h.fetcher).toHaveBeenCalledTimes(3);
    h.setVisible(false); await vi.advanceTimersByTimeAsync(SHARED_REFRESH_MS * 3); expect(h.fetcher).toHaveBeenCalledTimes(3);
    h.setVisible(true); await settle(); expect(h.fetcher).toHaveBeenCalledTimes(4);
    h.controller.focusChanged(); await settle(); expect(h.fetcher).toHaveBeenCalledTimes(4);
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
    expect(h.controller.getSnapshot().result).toMatchObject({ journal: null, error: { code: 'BRIEFING_UNAVAILABLE' } });
    expect(h.fetcher.mock.calls.filter(c => c[0] === '/api/journal/visit')).toHaveLength(1); h.controller.stop();
  });
  it('late old-place requests cannot install a snapshot after switching locations', async () => {
    const h = harness(); h.controller.start(h.runtime); await settle();
    const pending = deferred<Response>(); h.fetcher.mockReturnValueOnce(pending.promise); h.controller.retry();
    const oldSignal = h.fetcher.mock.calls.at(-1)![1].signal!;
    const other = structuredClone(initial); const id = 'geonames:1816670';
    other.journal!.location.id = id;
    other.journal!.body!.target.locationId = id; other.journal!.projection!.target.locationId = id;
    h.fetcher.mockResolvedValueOnce(Response.json({ data: {}, error: null }, { status: 202 })).mockResolvedValueOnce(response(other));
    h.controller.selectPlace(id); await settle(); pending.resolve(response(initial)); await settle();
    expect(oldSignal.aborted).toBe(true); expect(h.controller.getSnapshot().result?.journal?.location.id).toBe(id);
    expect(h.fetcher.mock.calls.filter(c => c[0] === '/api/journal/visit')).toHaveLength(2); h.controller.stop();
  });
  it('leaves the GET cache mode unset while preserving cancellation', async () => {
    const signal = new AbortController().signal;
    const fetcher = vi.fn<ClientRuntime['fetch']>(async () => response(initial));
    await fetchBriefing({ fetch: fetcher }, base.location.id, signal);
    expect(fetcher).toHaveBeenCalledWith(`/api/briefing?place=${encodeURIComponent(base.location.id)}`, { signal });
    expect(fetcher.mock.calls[0][1]).not.toHaveProperty('cache');
  });
  it('preserves location errors before a journal can exist', async () => {
    for (const [status, code] of [[400, 'INVALID_LOCATION'], [404, 'LOCATION_NOT_FOUND'], [503, 'LOCATION_UNAVAILABLE']] as const) {
      const error = { code, message: '地点服务状态' };
      const fetch = async () => Response.json({ journal: null, error }, { status });
      await expect(fetchBriefing({ fetch }, base.location.id, new AbortController().signal)).resolves.toEqual({ status, journal: null, error });
    }
  });
  it('rejects retired v2 envelopes and non-contract status codes', async () => {
    const signal = new AbortController().signal;
    await expect(fetchBriefing({ fetch: async () => Response.json({ data: {}, error: null }) }, base.location.id, signal)).rejects.toThrow();
    await expect(fetchBriefing({ fetch: async () => Response.json({ journal: initial.journal, error: null }, { status: 202 }) }, base.location.id, signal)).rejects.toThrow();
  });
});
