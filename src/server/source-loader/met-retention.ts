import "server-only";
import { finishSnapshot, SourceSnapshotSchema, type SourceSnapshot, type SourceTarget } from "../../domain/normalization/snapshot";
import { DAY_MS, HOUR_MS, type MetCapture } from "../../domain/schemas/primitives";
import { shanghaiDate, shanghaiDayBounds } from "../../domain/time";
import { createMemoryMetForecastStore, metRequestKey, type MetForecastStore, type MetHttp, type MetState, type RetainedDay, type RetainedRow } from "../cache/met-forecast-store";
import { formatMetCapture } from "../../shared/weather-evidence-notes";
import { MAX_SOURCE_AGE_MS, REVALIDATE_MS, SourceErrorSchema, expiresTime, retryAfterTime, type SharedSourceStore } from "../cache/source-store";
import { entityCapture, fetchMetEntity, metDayTemplate, metMetric, type MetEntityResult } from "../providers/met-norway";
import { EMPTY_HTTP, SOURCE_TIMEOUT_MS } from "../providers/shared/http";
import type { EvidenceRequestIdentity } from "../cache/evidence-key";
import { abortable } from "./abortable";
import { metSnapshotEvidence } from "./evidence-met";
import { waitForRuntime } from "./metadata";
import type { SourceFetcher } from "./types";
import { emptyHourlySource, sameHourlyTarget } from "./hourly-policy";

type Entity = NonNullable<MetHttp["entity"]>;
type Options = {
  store: MetForecastStore; clock: () => number; signal: AbortSignal; userAgent: string;
  fetcher?: typeof fetch; legacyFetcher?: SourceFetcher;
};
const legacyStores = new WeakMap<SharedSourceStore, MetForecastStore>();
export function injectedMetStore(store?: SharedSourceStore | null) {
  if (!store) return null;
  let met = legacyStores.get(store);
  if (!met) { met = createMemoryMetForecastStore(); legacyStores.set(store, met); }
  return met;
}

function mergeDay(date: string, prior: RetainedDay | undefined, entity: Entity, validatedAt: number): RetainedDay {
  const rows = { ...prior?.rows };
  const bounds = shanghaiDayBounds(date);
  for (let start = bounds.start; start < bounds.end; start += HOUR_MS) {
    const fresh = entity.rows[start], old = rows[start];
    if (!fresh || start + HOUR_MS <= entity.fetchedAt) continue;
    if (old?.entitySeq === entity.entitySeq && Date.parse(old.capture.fetchedAt) === entity.fetchedAt) {
      if (start + HOUR_MS > validatedAt) rows[start] = { ...old, capture: entityCapture(entity, validatedAt) };
      continue;
    }
    const capture = entityCapture(entity, start + HOUR_MS <= validatedAt ? entity.fetchedAt : validatedAt);
    const row: RetainedRow = { ...fresh, capture, entitySeq: entity.entitySeq };
    if (start <= entity.fetchedAt && entity.fetchedAt < start + HOUR_MS && !fresh.hasPeriod && old?.hasPeriod) {
      row.hasPeriod = true;
      row.periodCapture = old.periodCapture ?? old.capture;
      row.values = { ...fresh.values }; row.missingReasons = { ...fresh.missingReasons };
      for (const field of ["precipitation", "weatherCode"]) {
        row.values[field] = old.values[field];
        if (old.missingReasons[field]) row.missingReasons[field] = old.missingReasons[field];
        else delete row.missingReasons[field];
      }
    }
    rows[start] = row;
  }
  return { version: "met-retained-day-v1", rows };
}
function projectDay(target: SourceTarget, state: MetState, now: number): SourceSnapshot {
  const { http } = state, entity = http.entity;
  const stored = state.days[target.localDate];
  // A specifically requested horizon day can outlive the seven-day HTTP entity.
  const latest = stored && !entity ? Object.values(stored.rows).reduce<MetCapture | null>(
    (last,row) => !last || Date.parse(row.capture.fetchedAt) > Date.parse(last.fetchedAt) ? row.capture : last, null) : null;
  const source = entity ?? latest;
  if (!source) return emptyHourlySource("crosscheck", target, SourceErrorSchema.safeParse(http.lastError).data ?? "INVALID_RESPONSE");
  const fetchedAt = entity?.fetchedAt ?? Date.parse(latest!.fetchedAt);
  const snapshot = metDayTemplate(target, source);
  const day = stored ?? mergeDay(target.localDate, undefined, entity!, entity!.fetchedAt);
  for (const hour of snapshot.hours) {
    const end = Date.parse(hour.end), storedRow = day.rows[Date.parse(hour.start)];
    // Older retained days can contain hours first downloaded after they ended.
    const row = storedRow && Date.parse(storedRow.capture.fetchedAt) < end ? storedRow : undefined;
    if (row) {
      hour.metCapture = row.capture;
      if (row.periodCapture) hour.metPeriodCapture = row.periodCapture;
    }
    for (const field of Object.keys(snapshot.semantics)) {
      const metric = metMetric(row, field);
      if (!row && end > fetchedAt) metric.notes = ["OUTSIDE_RESPONSE_COVERAGE_OR_MISSING"];
      if (row) {
        const capture = snapshot.semantics[field].timing === "following-hour" ? row.periodCapture ?? row.capture : row.capture;
        const age = now - Date.parse(capture.validatedAt);
        if (end > now && (age < 0 || age > MAX_SOURCE_AGE_MS)) Object.assign(metric, { value: null, state: "missing", sourceIds: [], notes: ["CACHE_EXPIRED"] });
        else if (end > now && metric.value !== null && (http.lastError || row.entitySeq !== entity?.entitySeq || Date.parse(row.capture.fetchedAt) !== fetchedAt)) {
          metric.state = "stale"; snapshot.source.status = "stale";
        }
        if (metric.value !== null) metric.notes.push(formatMetCapture(capture.fetchedAt, end <= now));
      }
      Object.assign(hour.weather, { [field]: metric });
    }
  }
  if (http.lastError) snapshot.notes.push(http.lastError);
  return finishSnapshot(snapshot, fetchedAt);
}

// Preserve the public snapshot-fetcher injection contract for older test clients.
async function fetchEntity(target: SourceTarget, options: Options, validator?: string): Promise<MetEntityResult> {
  const opts = { clock: options.clock, userAgent: options.userAgent, ifModifiedSince: validator, fetcher: options.fetcher, signal: options.signal };
  if (!options.legacyFetcher) return fetchMetEntity(target, opts);
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(SOURCE_TIMEOUT_MS)]);
  try {
    const result = await abortable(options.legacyFetcher(target, { ...opts, signal }), signal);
    if (result.kind === "not-modified") return result;
    if (result.kind === "unavailable") return { kind: "failure", code: result.code, http: result.http };
    const s = SourceSnapshotSchema.parse(result.snapshot);
    if (!sameHourlyTarget(s, target) || s.source.id !== "met-norway" || !s.source.fetchedAt) throw new Error("INVALID_RESPONSE");
    const rows: Entity["rows"] = {};
    for (const h of s.hours) {
      if (!h.metCapture && !Object.values(h.weather).some(m => m.value !== null)) continue;
      const fields = Object.entries(h.weather).filter(([field]) => field in s.semantics);
      rows[Date.parse(h.start)] = {
        validTime: new Date(h.start).toISOString(),
        hasPeriod: !h.weather.precipitation.notes.includes("MET_PERIOD_MISSING"),
        values: Object.fromEntries(fields.map(([field, m]) => [field, m.value])),
        missingReasons: Object.fromEntries(fields.filter(([, m]) => m.value === null).map(([field, m]) => [field, m.notes[0]]))
      };
    }
    return { kind: "entity", entity: { rows, responseReference: s.grid, fetchedAt: Date.parse(s.source.fetchedAt), providerUpdatedAt: s.source.issuedAt }, http: result.http };
  } catch {
    return { kind: "failure", code: options.signal.aborted ? "ABORTED" : signal.aborted ? "TIMEOUT" : "NETWORK_ERROR", http: EMPTY_HTTP };
  }
}
function responseState(prior: MetHttp, result: MetEntityResult, dispatched: number, now: number, validator?: string): MetHttp {
  const http: MetHttp = { ...prior, lastDispatchedAt: dispatched, lastCheckedAt: now, lastError: null };
  const expires = expiresTime(result.http.expires);
  switch (result.kind) {
    case "failure":
      http.lastError = result.http.status === 429 ? "RETRY_AFTER" : result.code;
      break;
    case "not-modified":
      if (!prior.entity || !validator) http.lastError = "NOT_MODIFIED_WITHOUT_DATA";
      else {
        http.lastModified = result.http.lastModified ?? prior.lastModified;
        http.expiresAt = expires ?? prior.expiresAt;
      }
      break;
    case "entity": {
      const entity = result.entity;
      const hasValues = Object.values(entity.rows).some(row => Object.values(row.values).some(v => v !== null));
      const previousUpdate = prior.entity?.providerUpdatedAt;
      if (!hasValues || (previousUpdate && entity.providerUpdatedAt && Date.parse(entity.providerUpdatedAt) < Date.parse(previousUpdate))) {
        http.lastError = "INVALID_RESPONSE";
        break;
      }
      http.entity = { ...entity, entitySeq: (prior.entity?.entitySeq ?? 0) + 1 };
      http.lastModified = result.http.lastModified;
      http.expiresAt = expires;
      break;
    }
  }
  http.nextAllowedAt = Math.max(now + REVALIDATE_MS, expires ?? 0, http.expiresAt ?? 0,
    result.http.status === 429 ? retryAfterTime(result.http.retryAfter, now) ?? 0 : 0);
  return http;
}
function datesToRetain(entity: Entity, requestedDates: string[], now: number) {
  const today = shanghaiDate(now), tomorrow = shanghaiDate(shanghaiDayBounds(today).end);
  const times = Object.keys(entity.rows).map(Number);
  const firstDay = shanghaiDate(Math.min(...times)), lastDay = shanghaiDate(Math.max(...times));
  return [...new Set([today, tomorrow, ...requestedDates.filter(date => date >= firstDay && date <= lastDay)])];
}
async function loadState(target: SourceTarget, dates: string[], opts: Options) {
  const { store, clock, signal } = opts, key = metRequestKey(target.latitude, target.longitude);
  const read = () => store.readState(key, dates, clock());
  let state = await read();
  let method: "cache" | "fetch" | "not-modified" = "cache";
  while (!signal.aborted && clock() >= (state.http.nextAllowedAt ?? 0)) {
    const claim = await store.claim(key, clock(), 10_000);
    if (!("lease" in claim)) { await waitForRuntime(signal); state = await read(); continue; }
    let finished = false;
    try {
      const prior = claim.http, dispatched = clock();
      if (signal.aborted || dispatched < (prior.nextAllowedAt ?? 0)) { state = await read(); break; }
      const validator = prior.entity && prior.lastModified && !/[\r\n]/.test(prior.lastModified) && Number.isFinite(Date.parse(prior.lastModified)) ? prior.lastModified : undefined;
      const result = await fetchEntity(target, opts, validator), now = clock();
      const http = responseState(prior, result, dispatched, now, validator);
      const entity = http.entity;
      method = result.kind === "not-modified" ? "not-modified" : "fetch";
      const validationTime = method === "not-modified" ? now : entity?.fetchedAt ?? now;
      const localDates = !entity || http.lastError ? [] : datesToRetain(entity, dates, validationTime);
      const committed = await store.finish(claim.lease, { http, localDates, merge: (date, current) => mergeDay(date, current, entity!, validationTime) }, now);
      finished = !!committed;
      state = committed && dates.every(d => d in committed.days) ? committed : await read();
      if (!committed) return { state, method: "cache" as const, error: "LEASE_LOST" };
      break;
    } finally { if (!finished) await store.release(claim.lease); }
  }
  return { state, method, error: signal.aborted ? "ABORTED" : state.http.lastError };
}
export async function loadMetRetainedDay(target: SourceTarget, opts: Options) {
  opts.signal.throwIfAborted();
  const { state, method, error } = await abortable(loadState(target, [target.localDate], opts), opts.signal);
  return { snapshot: projectDay(target, state, opts.clock()), method, error, checkedAt: state.http.lastCheckedAt };
}
export async function loadMetEvidenceRange(request: EvidenceRequestIdentity, opts: Options) {
  opts.signal.throwIfAborted();
  if (request.run.kind === "exact-run") throw new Error("ROLLING_MET_REQUIRES_LATEST_COMPOSITE");
  const dates = [];
  for (let start = shanghaiDayBounds(request.target.localDate).start; start < Date.parse(request.range.end); start += DAY_MS) dates.push(shanghaiDate(start));
  const { state, method, error } = await abortable(loadState(request.target, dates, opts), opts.signal);
  const now = opts.clock();
  const snapshots = dates.map(localDate => projectDay({ ...request.target, localDate }, state, now));
  const batch = metSnapshotEvidence(snapshots[0], request, state.http.lastCheckedAt, snapshots.flatMap(s => s.hours));
  if (error) {
    batch.failures = batch.failures.filter(f => f.field !== null);
    batch.failures.push({ sourceId: "met-norway", pointId: null, field: null, range: request.range, code: error, message: `MET 天气来源：${error}` });
  }
  return { ...batch, method, error, checkedAt: state.http.lastCheckedAt ?? now, nextAllowedAt: state.http.nextAllowedAt };
}
