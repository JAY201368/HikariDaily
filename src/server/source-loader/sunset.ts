import "server-only";
import type { SourceTarget } from "../../domain/normalization/snapshot";
import { SUNSET_MODEL_VERSION, SUNSET_SOURCE_ID, SunsetCloudFieldSchema, createSunsetSamplingPlan } from "../../domain/photography/sunset-input";
import type { SunsetCloudField } from "../../domain/photography/sunset-input";
import { calculateSolarEvents } from "../../domain/solar";
import { shanghaiDayBounds } from "../../domain/time";
import { ECMWF_SUNSET_SOURCE, emptySunsetField, fetchSunsetField } from "../providers/sunset-ecmwf";
import type { SunsetProviderResult } from "../providers/sunset-ecmwf";
import { EMPTY_HTTP, SOURCE_TIMEOUT_MS } from "../providers/shared/http";
import type { RequestOptions } from "../providers/shared/http";
import { targetSchema } from "../providers/shared/values";
import { MAX_SOURCE_AGE_MS, SourceErrorSchema, retryAfterTime } from "../cache/source-store";
import type { SourceError } from "../cache/source-store";
import { SunsetSourceRecordSchema, SUNSET_REVALIDATE_MS, SUNSET_FAILURE_COOLDOWN_MS, sunsetCacheKey, sunsetRecordTtlSeconds } from "../cache/sunset-store";
import type { SunsetSourceRecord, SunsetSourceStore } from "../cache/sunset-store";

type Dependencies = { store?: SunsetSourceStore | null; clock?: () => number;
  fetcher?: (target: SourceTarget, options?: RequestOptions) => Promise<SunsetProviderResult> };
export type SunsetLoaded = { field: SunsetCloudField; warnings: string[] };

function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error("ABORTED"));
  return new Promise((resolve, reject) => {
    const cleanup = () => signal.removeEventListener("abort", abort);
    const abort = () => { cleanup(); reject(new Error("ABORTED")); };
    signal.addEventListener("abort", abort, { once: true });
    work.then((value) => { cleanup(); resolve(value); }, (error: unknown) => { cleanup(); reject(error); });
  });
}
function sameField(field: SunsetCloudField, target: SourceTarget, now: number) {
  const age = field.source.fetchedAt === null ? Infinity : now - Date.parse(field.source.fetchedAt);
  const sunset = calculateSolarEvents(target.localDate, target).sunset;
  const plan = createSunsetSamplingPlan(target, sunset);
  return field.target.locationId === target.locationId && field.target.localDate === target.localDate &&
    field.target.latitude === target.latitude && field.target.longitude === target.longitude &&
    field.modelVersion === SUNSET_MODEL_VERSION && field.source.id === SUNSET_SOURCE_ID &&
    field.source.model === ECMWF_SUNSET_SOURCE.model && field.sunsetTime === sunset &&
    ["ok", "stale"].includes(field.source.status) && age >= 0 &&
    field.points.length === plan.length && plan.length > 0 && field.points.every((point, i) =>
      point.latitude === plan[i].latitude && point.longitude === plan[i].longitude &&
      point.bearing === plan[i].bearing && point.distanceKm === plan[i].distanceKm);
}
function reuse(record: SunsetSourceRecord, target: SourceTarget, now: number): SunsetCloudField {
  const field = record.field;
  if (!field || !sameField(field, target, now)) return emptySunsetField(target, record.lastError ?? "CACHE_INVALID");
  const age = now - Date.parse(field.source.fetchedAt!);
  if (age > MAX_SOURCE_AGE_MS) return emptySunsetField(target, "CACHE_EXPIRED");
  const stale = field.source.status === "stale" || record.lastError !== null || now >= record.nextAllowedAt;
  const bounds = shanghaiDayBounds(target.localDate);
  if (stale && (field.source.validFrom === null || field.source.validTo === null ||
    Date.parse(field.source.validFrom) > bounds.start || Date.parse(field.source.validTo) < bounds.end)) return emptySunsetField(target, "CACHE_EXPIRED");
  const copy = structuredClone(field);
  copy.source.status = stale ? "stale" : "ok";
  if (stale) copy.notes.push("使用允许期限内的ECMWF空间云场旧缓存；原抓取时间未改写。", ...(record.lastError ? [record.lastError] : []));
  return copy;
}

/** Independent weather-field cache; no opportunity grades or fixture substitutions are stored. */
export function createSunsetLoader(deps: Dependencies = {}) {
  const clock = deps.clock ?? Date.now;
  return async function loadSunset(target: SourceTarget, options: { signal?: AbortSignal; enabled?: boolean } = {}): Promise<SunsetLoaded> {
    targetSchema.parse(target);
    if (options.enabled === false) return { field: emptySunsetField(target, "SOURCE_DISABLED", true), warnings: [] };
    const started = clock();
    if (!Number.isFinite(started) || started < 0) throw new Error("INVALID_SOURCE_CLOCK");
    const controller = new AbortController();
    const abort = () => controller.abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) controller.abort();
    const timer = setTimeout(abort, SOURCE_TIMEOUT_MS);
    const warnings: string[] = [];
    let store = deps.store;
    let record: SunsetSourceRecord | null = null;
    const degraded = (code: string) => warnings.push(`晚霞空间云场缓存降级：${code}；无跨实例复用/冷却保证。`);
    try {
      if (!store) degraded("CACHE_UNAVAILABLE");
      if (store && !controller.signal.aborted) {
        try {
          const raw = await abortable(store.get(sunsetCacheKey(target)), controller.signal);
          if (raw !== null) {
            const parsed = SunsetSourceRecordSchema.safeParse(raw);
            if (!parsed.success || parsed.data.checkedAt > clock() ||
              (parsed.data.field && !sameField(parsed.data.field, target, clock()))) {
              degraded("CACHE_INVALID"); store = null;
            } else record = parsed.data;
          }
        } catch { degraded("CACHE_READ_FAILED"); store = null; }
      }
      if (controller.signal.aborted) return { field: emptySunsetField(target, options.signal?.aborted ? "ABORTED" : "TIMEOUT"), warnings };
      if (record && clock() < record.nextAllowedAt) return { field: reuse(record, target, clock()), warnings };
      let result: SunsetProviderResult;
      try { result = await abortable((deps.fetcher ?? fetchSunsetField)(target, { clock, signal: controller.signal }), controller.signal); }
      catch {
        const code = controller.signal.aborted ? options.signal?.aborted ? "ABORTED" : "TIMEOUT" : "NETWORK_ERROR";
        result = { field: emptySunsetField(target, code), http: EMPTY_HTTP, code };
      }
      const now = clock();
      let error: SourceError | null = null;
      const parsed = SunsetCloudFieldSchema.safeParse(result.field);
      if (result.code !== null) error = SourceErrorSchema.safeParse(result.code).success ? result.code as SourceError : "INVALID_RESPONSE";
      else if (!parsed.success || !sameField(parsed.data, target, now) ||
        now - Date.parse(parsed.data.source.fetchedAt!) > MAX_SOURCE_AGE_MS) error = "INVALID_RESPONSE";
      const next: SunsetSourceRecord = { version: "sunset-record-2026-10", field: !error && parsed.success ? parsed.data : record?.field ?? null,
        http: result.http, checkedAt: now, nextAllowedAt: now + (error ? SUNSET_FAILURE_COOLDOWN_MS : SUNSET_REVALIDATE_MS), lastError: error };
      if (result.http.status === 429) {
        next.lastError = "RETRY_AFTER";
        next.nextAllowedAt = Math.max(next.nextAllowedAt, retryAfterTime(result.http.retryAfter, now) ?? 0);
      }
      if (!SunsetSourceRecordSchema.safeParse(next).success) {
        next.http = EMPTY_HTTP; next.lastError = "INVALID_RESPONSE";
      }
      // A cancelled request must never launch a late write after the caller's aggregate deadline.
      if (store && !controller.signal.aborted) {
        try { await abortable(store.set(sunsetCacheKey(target), next, sunsetRecordTtlSeconds(next, now)), controller.signal); }
        catch { degraded("CACHE_WRITE_FAILED"); }
      }
      return { field: reuse(next, target, clock()), warnings };
    } finally { clearTimeout(timer); options.signal?.removeEventListener("abort", abort); }
  };
}
