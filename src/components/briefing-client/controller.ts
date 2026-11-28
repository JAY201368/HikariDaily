import { z } from 'zod';
import { GenreSchema, LocationSchema } from '../../domain/schemas';
import { shanghaiDate, shanghaiDayBounds } from '../../domain/time';
import { canonicalSnapshot } from '../../domain/workspace/snapshot';
import { BriefingEnvelopeSchema } from '../../shared/journal-read';
import type { Genre } from '../../domain/types';
import type { AdviceContext, AdviceEnhancementResult } from '../../domain/workspace/advice';
import type { BriefingResult } from '../../server/briefing-service';

export const MEMORY_KEY = 'hikari-daily.preferences.v1';
/** Explicit legacy/fixture refresh cadence; shared reads use the minute clock. */
export const REFRESH_MS = 15 * 60 * 1000;
export const SHARED_REFRESH_MS = 60 * 1000;
export const PREPARATION_REFRESH_MS = 5000;
export const MAX_PREPARATION_POLLS = 12;
export const VISIT_TIMEOUT_MS = 10000;
export const READ_TIMEOUT_MS = 30000;
export const READ_RETRY_MS = 5000;
export const WORKSPACE_INVALIDATION_KEY = 'hikari:workspace:invalidate';
const placeId = z.string().regex(/^geonames:[1-9]\d*$/);
const memorySchema = z.strictObject({ place: placeId.nullable(), genre: GenreSchema });
const searchEnvelope = z.strictObject({ data: z.array(LocationSchema).max(10), error: z.null() });
const errorCodes = ['INVALID_LOCATION', 'LOCATION_NOT_FOUND', 'LOCATION_UNAVAILABLE', 'WEATHER_UNAVAILABLE', 'BRIEFING_UNAVAILABLE', 'SHARED_STORAGE_UNAVAILABLE'];
const failed = (): BriefingResult => ({ status: 503, data: null, error: { code: 'BRIEFING_UNAVAILABLE', message: '暂时无法读取简报，请重试。' } });
const retryableReadErrors = new Set(['BRIEFING_UNAVAILABLE', 'LOCATION_UNAVAILABLE', 'SHARED_STORAGE_UNAVAILABLE']);
export type Selection = { place: string | null; genre: Genre };
export type ClientState = Selection & { result: BriefingResult | null; loading: boolean; refreshFailed: boolean; selectedHour: number | null; visitError: string | null;
  // Kept for explicit legacy display consumers. Public reading never installs
  // account narrative or calls its generation endpoint.
  advice: AdviceEnhancementResult | null; adviceContext: AdviceContext | null; adviceLoading: boolean; adviceError: string | null };
export type ClientRuntime = {
  now: () => number; fetch: (url: string, init: RequestInit) => Promise<Response>;
  visible: () => boolean; timer: (callback: () => void, ms: number) => () => void;
  readUrl: () => string; writeUrl: (selection: Selection, replace: boolean) => void;
  readMemory: () => string | null; writeMemory: (value: string) => void;
  workspace?: boolean;
  /** Normal homepage only; standalone legacy fixtures never register visits. */
  sharedJournal?: boolean;
};
export function readSelection(url: string, stored: string | null = null): Selection {
  let memory: z.infer<typeof memorySchema> | null = null;
  try { memory = memorySchema.parse(JSON.parse(stored ?? 'null')); } catch { /* Optional untrusted storage. */ }
  const params = new URL(url, 'https://local.invalid').searchParams;
  const genre = params.has('genre') ? GenreSchema.safeParse(params.get('genre')) : GenreSchema.safeParse(memory?.genre);
  return { place: params.has('place') ? (params.getAll('place').length === 1 ? params.get('place') : '') : memory?.place ?? null,
    genre: genre.success ? genre.data : 'landscape' };
}
export async function fetchBriefing(runtime: Pick<ClientRuntime, 'fetch' | 'sharedJournal'>, place: string, signal: AbortSignal): Promise<BriefingResult> {
  const response = await runtime.fetch(`/api/briefing?${new URLSearchParams({ place })}`, { signal });
  const parsed = BriefingEnvelopeSchema.parse(await response.json());
  if (runtime.sharedJournal && !parsed.journal && (response.status === 200 || parsed.data)) throw new Error('MISSING_SHARED_JOURNAL');
  const preparingWithoutWeather = (parsed.journal?.status === 'preparing' || parsed.journal?.status === 'updating') && !parsed.journal.latest;
  if (![200, 400, 404, 503].includes(response.status) ||
    (response.status === 200 ? parsed.error !== null || !parsed.data || parsed.data.state === 'unavailable' && !preparingWithoutWeather
      : !parsed.error || !errorCodes.includes(parsed.error.code) || parsed.data !== null && (response.status !== 503 || parsed.data.state !== 'unavailable')) ||
    parsed.data && parsed.data.location.id !== place || parsed.journal && parsed.journal.location.id !== place)
    throw new Error('INVALID_BRIEFING_RESPONSE');
  return { status: response.status as BriefingResult['status'], ...parsed };
}
export async function fetchLocations(fetcher: ClientRuntime['fetch'], query: string, signal: AbortSignal) {
  const response = await fetcher(`/api/locations?${new URLSearchParams({ q: query })}`, { signal });
  if (!response.ok) throw new Error('LOCATION_UNAVAILABLE');
  return searchEnvelope.parse(await response.json()).data;
}

/** All reading outlets receive one whole, validated shared snapshot per commit. */
export class BriefingController {
  private state: ClientState;
  private listeners = new Set<() => void>();
  private runtime: ClientRuntime | null = null;
  private cancelTimer: (() => void) | null = null;
  private request: AbortController | null = null;
  private cancelReadTimeout: (() => void) | null = null;
  private generation = 0;
  private checkedAt: number | null;
  private readFailures = 0;
  private preparationPolls = 0;
  private lastVisit: { place: string; promise: Promise<boolean>; status: 'pending' | 'succeeded' | 'failed' } | null = null;
  constructor(initial: Selection & { result: BriefingResult | null; visitRegistered?: boolean; workspace?: { context: AdviceContext | null; advice: AdviceEnhancementResult | null } }) {
    const supplied = initial.workspace?.advice;
    const advice = !initial.result?.journal && supplied && initial.result?.data && canonicalSnapshot(supplied.baseBriefing) === canonicalSnapshot(initial.result.data)
      ? { ...supplied, baseBriefing: initial.result.data } : null;
    this.state = { place: initial.place, genre: initial.genre, result: initial.result, loading: false, refreshFailed: false, selectedHour: null, visitError: null,
      advice, adviceContext: advice ? initial.workspace?.context ?? null : null, adviceLoading: false, adviceError: null };
    if (initial.visitRegistered && initial.place) this.lastVisit = { place: initial.place, promise: Promise.resolve(true), status: 'succeeded' };
    this.checkedAt = initial.result?.journal ? Date.parse(initial.result.journal.projectedAt) : initial.result?.data ? Date.parse(initial.result.data.generatedAt) : null;
  }
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private update(patch: Partial<ClientState>) { this.state = { ...this.state, ...patch }; this.listeners.forEach(listener => listener()); }
  private remember(replace = false) {
    const selection = { place: this.state.place, genre: this.state.genre };
    this.runtime?.writeUrl(selection, replace);
    try { this.runtime?.writeMemory(JSON.stringify(selection)); } catch { /* Optional storage. */ }
  }
  start(runtime: ClientRuntime) {
    this.runtime = runtime;
    let stored = null;
    try { stored = runtime.readMemory(); } catch { /* Optional storage. */ }
    const selection = readSelection(runtime.readUrl(), stored);
    const changed = selection.place !== this.state.place;
    this.update({ genre: selection.genre });
    this.checkedAt ??= runtime.now();
    if (changed) this.changePlace(selection.place);
    this.remember(true);
    if (!changed) {
      if (runtime.sharedJournal && this.state.place !== null) void this.enterPlace(this.state.place);
      else if (this.state.loading) void this.load();
      else this.check();
    }
    return () => this.stop();
  }
  stop() { this.cancelTimer?.(); this.cancelTimer = null; this.request?.abort(); this.request = null; this.cancelReadTimeout?.(); this.cancelReadTimeout = null; this.generation++; this.runtime = null; }
  navigate() {
    if (!this.runtime) return;
    const selection = readSelection(this.runtime.readUrl());
    this.update({ genre: selection.genre });
    if (selection.place !== this.state.place) this.changePlace(selection.place);
    try { this.runtime.writeMemory(JSON.stringify(selection)); } catch { /* Optional storage. */ }
  }
  selectPlace(place: string | null) { this.changePlace(place); this.remember(); }
  selectGenre(genre: Genre) { this.update({ genre }); this.remember(); }
  selectHour(hour: number) { if (Number.isInteger(hour) && hour >= 0 && hour < 24) this.update({ selectedHour: hour }); }
  private changePlace(place: string | null) {
    if (place !== this.state.place) this.lastVisit = null;
    this.cancelTimer?.(); this.cancelTimer = null;
    this.request?.abort(); this.generation++; this.request = null; this.cancelReadTimeout?.(); this.cancelReadTimeout = null; this.preparationPolls = 0;
    this.readFailures = 0;
    this.update({ place, result: null, selectedHour: null, loading: false, refreshFailed: false, visitError: null, advice: null, adviceLoading: false, adviceError: null });
    if (place !== null) void this.enterPlace(place); else this.schedule();
  }
  private async enterPlace(place: string, retryRegistration = false) {
    const runtime = this.runtime, generation = this.generation;
    if (!runtime) return;
    if (runtime.sharedJournal && placeId.safeParse(place).success) {
      this.update({ loading: true, visitError: null });
      if (this.lastVisit?.place !== place || retryRegistration && this.lastVisit.status === 'failed') {
        // The browser visit is independent of GET polling. Keep the promise over
        // StrictMode restarts, so cleanup cannot silently cancel registration.
        const controller = new AbortController();
        let cancel = () => {};
        const timeout = new Promise<boolean>(resolve => { cancel = runtime.timer(() => { controller.abort(); resolve(false); }, VISIT_TIMEOUT_MS); });
        const dispatched = Promise.resolve().then(() => runtime.fetch('/api/journal/visit', { method: 'POST', credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ placeId: place }) })).then(response => response.ok, () => false);
        const registration = { place, promise: Promise.resolve(false), status: 'pending' as 'pending' | 'succeeded' | 'failed' };
        registration.promise = Promise.race([dispatched, timeout]).then(succeeded => { registration.status = succeeded ? 'succeeded' : 'failed'; return succeeded; }).finally(() => cancel());
        this.lastVisit = registration;
      }
      const registered = await this.lastVisit.promise;
      if (this.runtime !== runtime || this.state.place !== place) return;
      this.update({ visitError: registered ? null : '地点后台更新登记暂未完成。' });
      if (this.generation !== generation) return;
    }
    await this.load();
  }
  retry = () => {
    if (this.state.place === null) return;
    if (this.runtime?.sharedJournal && this.lastVisit?.place === this.state.place && this.lastVisit.status === 'failed') void this.enterPlace(this.state.place, true);
    else void this.load();
  };
  visibilityChanged = () => { this.check(); };
  // Account UI and planner own their sessions. Account events never replace a
  // public journal with a private model result or renew place activity.
  workspaceChanged = () => { if (this.state.advice || this.state.adviceContext) this.update({ advice: null, adviceContext: null }); };
  focusChanged = () => { this.check(); };
  retryAdvice = () => { this.retry(); };
  private shared() { return !!this.runtime?.sharedJournal || !!this.state.result?.journal; }
  private interval() {
    if (this.readFailures) return this.readFailures === 1 ? READ_RETRY_MS : SHARED_REFRESH_MS;
    const status = this.state.result?.journal?.status;
    return this.shared() ? (status === 'preparing' || status === 'updating') && this.preparationPolls < MAX_PREPARATION_POLLS ? PREPARATION_REFRESH_MS : SHARED_REFRESH_MS : REFRESH_MS;
  }
  private boundaries(now: number) {
    const journal = this.state.result?.journal;
    return journal?.projection ? [...journal.projection.windows.flatMap(w => [w.range.start, w.range.end]),
      ...journal.projection.sunset.windows.flatMap(w => [w.range.start, w.range.end])].map(Date.parse).filter(t => t > now) : [];
  }
  private nextBoundary: number | null = null;
  private check() {
    const runtime = this.runtime;
    this.cancelTimer?.(); this.cancelTimer = null;
    if (!runtime?.visible() || this.state.place === null) return;
    const now = runtime.now();
    const date = this.state.result?.journal?.localDate ?? this.state.result?.data?.localDate;
    const wrongDay = this.checkedAt !== null && shanghaiDate(this.checkedAt) !== shanghaiDate(now) || date !== undefined && date !== shanghaiDate(now);
    const due = this.nextBoundary !== null && now >= this.nextBoundary || this.checkedAt !== null && now - this.checkedAt >= this.interval();
    if (wrongDay || !this.request && due) void this.load();
    else this.schedule();
  }
  private schedule() {
    this.cancelTimer?.(); this.cancelTimer = null;
    const runtime = this.runtime;
    if (!runtime?.visible() || this.state.place === null) return;
    const now = runtime.now(), midnight = shanghaiDayBounds(shanghaiDate(now)).end;
    this.nextBoundary = this.readFailures ? midnight : Math.min(midnight, ...this.boundaries(now));
    const due = this.request ? midnight : Math.min(this.nextBoundary, (this.checkedAt ?? now) + this.interval());
    this.cancelTimer = runtime.timer(() => this.check(), Math.max(1, due - now));
  }
  private async load() {
    const runtime = this.runtime, place = this.state.place;
    if (!runtime || place === null) return;
    this.request?.abort(); this.cancelReadTimeout?.(); this.cancelReadTimeout = null;
    const request = new AbortController(), generation = ++this.generation;
    this.request = request;
    const now = runtime.now();
    const targetDay = shanghaiDate(now);
    const checkedDate = this.checkedAt === null ? null : shanghaiDate(this.checkedAt);
    this.checkedAt = now;
    const currentDate = this.state.result?.journal?.localDate ?? this.state.result?.data?.localDate;
    const sameDay = currentDate === targetDay || currentDate === undefined && checkedDate === targetDay;
    if (!sameDay) this.readFailures = 0;
    this.update({ loading: true, result: sameDay ? this.state.result : null, selectedHour: sameDay ? this.state.selectedHour : null,
      refreshFailed: sameDay && this.state.refreshFailed, advice: null, adviceContext: null });
    this.schedule();
    let timedOut = false;
    let cancelTimeout = () => {};
    const timeout = new Promise<BriefingResult>(resolve => { cancelTimeout = runtime.timer(() => { timedOut = true; request.abort(); resolve(failed()); }, READ_TIMEOUT_MS); });
    this.cancelReadTimeout = cancelTimeout;
    const resultPromise = fetchBriefing(runtime, place, request.signal).catch(() => failed());
    let result = await Promise.race([resultPromise, timeout]);
    cancelTimeout();
    if (this.cancelReadTimeout === cancelTimeout) this.cancelReadTimeout = null;
    if (generation !== this.generation || request.signal.aborted && !timedOut || this.runtime !== runtime) return;
    this.request = null;
    if (shanghaiDate(runtime.now()) !== targetDay) {
      this.update({ result: null, selectedHour: null, loading: false, refreshFailed: false });
      if (runtime.visible()) void this.load();
      return;
    }
    if (result.data && result.data.localDate !== targetDay || result.journal && result.journal.localDate !== targetDay) result = failed();
    const readFailed = this.shared() && result.status === 503 && !result.data && !!result.error && retryableReadErrors.has(result.error.code);
    this.readFailures = readFailed ? this.readFailures + 1 : 0;
    if (!readFailed) {
      if (result.journal?.status === 'preparing' || result.journal?.status === 'updating') this.preparationPolls++;
      else this.preparationPolls = 0;
    }
    this.checkedAt = runtime.now();
    const previous = this.state.result;
    const previousData = previous?.data;
    const refreshFailed = readFailed && previous?.status === 200 && previousData?.location.id === place
      && previousData.localDate === targetDay && previousData.state !== 'unavailable';
    this.update({ result: refreshFailed ? previous : result, loading: false, refreshFailed });
    this.schedule();
  }
}
