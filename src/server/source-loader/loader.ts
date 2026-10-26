import "server-only";
import { randomUUID } from "node:crypto";
import { SourceSnapshotSchema, ADAPTER_VERSIONS, createSnapshot } from "../../domain/normalization/snapshot";
import type { SourceSnapshot, SourceTarget } from "../../domain/normalization/snapshot";
import type { Source } from "../../domain/types";
import { shanghaiDayBounds } from "../../domain/time";
import { GFS_SOURCE, fetchGfs } from "../providers/open-meteo";
import { MET_SOURCE, fetchMet } from "../providers/met-norway";
import { CAMS_SOURCE, fetchCams } from "../providers/air-quality";
import { coordinate, targetSchema } from "../providers/shared/values";
import type { ProviderOptions, ProviderResult } from "../providers/shared/values";
import { EMPTY_HTTP, SOURCE_TIMEOUT_MS } from "../providers/shared/http";
import { sourceCacheKey } from "../cache/source-key";
import type { SourceName } from "../cache/source-key";
import { MAX_SOURCE_AGE_MS, REVALIDATE_MS, SourceRecordSchema, SourceErrorSchema, expiresTime, recordTtlSeconds, retryAfterTime } from "../cache/source-store";
import type { SharedSourceStore, SourceError, SourceRecord } from "../cache/source-store";
import type { SourceConfig } from "./config";
import type { SunsetCloudField } from "../../domain/photography/sunset-input";
import { SunsetCloudFieldSchema } from "../../domain/photography/sunset-input";
import { createSunsetLoader } from "./sunset";
import type { SunsetLoaded } from "./sunset";
import { emptySunsetField } from "../providers/sunset-ecmwf";

export const AGGREGATE_TIMEOUT_MS = 6_000;
const names = ["weather", "crosscheck", "air"] as const;
const bases: Record<SourceName, Source> = { weather: GFS_SOURCE, crosscheck: MET_SOURCE, air: CAMS_SOURCE };
export type SourceFetcher = (target: SourceTarget, options: ProviderOptions & { userAgent?: string; ifModifiedSince?: string }) => Promise<ProviderResult>;
const providers: Record<SourceName, SourceFetcher> = { weather: fetchGfs, crosscheck: fetchMet, air: fetchCams };
export type SourceLog = { requestId: string; duration: number; sourceStatus: string; errorCode: SourceError | null };
export type LoadedSources = {
  snapshots: SourceSnapshot[]; mode: "live" | "fixture";
  cacheStatus: "shared-configured" | "degraded" | "unused"; warnings: string[];
  sunset?: SunsetCloudField;
};
type Dependencies = {
  config: SourceConfig; store?: SharedSourceStore | null; clock?: () => number;
  fetchers?: Partial<Record<SourceName, SourceFetcher>>; logger?: (event: SourceLog) => void;
  fixture?: (target: SourceTarget, now: number) => SourceSnapshot[];
  sunsetFixture?: (target: SourceTarget, now: number) => SunsetCloudField;
  sunsetLoader?: (target: SourceTarget, options: { signal: AbortSignal; enabled: boolean }) => Promise<SunsetLoaded>;
};
class Cancelled extends Error {}
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Cancelled());
  return new Promise((resolve, reject) => {
    const abort = () => { cleanup(); reject(new Cancelled()); };
    const cleanup = () => signal.removeEventListener("abort", abort);
    signal.addEventListener("abort", abort, { once: true });
    work.then((value) => { cleanup(); resolve(value); }, (error: unknown) => { cleanup(); reject(error); });
  });
}
function empty(name: SourceName, target: SourceTarget, code: SourceError, disabled = false): SourceSnapshot {
  const snapshot = createSnapshot({ ...bases[name], status: disabled ? "disabled" : "failed" }, ADAPTER_VERSIONS[name], target, code);
  snapshot.notes.push(code);
  return snapshot;
}
function sameTarget(snapshot: SourceSnapshot, target: SourceTarget) {
  return snapshot.target.locationId === target.locationId && snapshot.target.localDate === target.localDate &&
    coordinate(snapshot.target.latitude) === coordinate(target.latitude) && coordinate(snapshot.target.longitude) === coordinate(target.longitude);
}
function age(snapshot: SourceSnapshot, now: number): number {
  const fetched = snapshot.source.fetchedAt === null ? NaN : Date.parse(snapshot.source.fetchedAt);
  return now >= fetched ? now - fetched : Infinity;
}
function covers(snapshot: SourceSnapshot, target: SourceTarget) {
  const bounds = shanghaiDayBounds(target.localDate);
  return snapshot.source.validFrom !== null && snapshot.source.validTo !== null &&
    Date.parse(snapshot.source.validFrom) <= bounds.start && Date.parse(snapshot.source.validTo) >= bounds.end;
}
function reuse(name: SourceName, target: SourceTarget, record: SourceRecord, now: number): SourceSnapshot {
  const s = record.snapshot;
  if (!s) return empty(name, target, record.lastError ?? "CACHE_EXPIRED");
  if (!sameTarget(s, target)) return empty(name, target, "CACHE_TARGET_MISMATCH");
  if (age(s, now) > MAX_SOURCE_AGE_MS) return empty(name, target, "CACHE_EXPIRED");
  const stale = record.lastError !== null || now >= record.nextAllowedAt;
  if (stale && !covers(s, target)) return empty(name, target, "CACHE_EXPIRED");
  const copy = structuredClone(s);
  // Cache coordinates are truncated; each caller still receives its exact resolved target.
  copy.target = { ...target };
  copy.source.status = stale ? "stale" : "ok";
  if (stale) {
    copy.notes.push("允许使用的旧缓存；原抓取时间未改写", ...(record.lastError ? [record.lastError] : []));
    for (const hour of copy.hours) for (const group of [hour.weather, hour.air]) for (const metric of Object.values(group)) {
      if (metric.value !== null) { metric.state = "stale"; metric.notes.push("来源为允许使用的旧缓存"); }
    }
  }
  return copy;
}

/** No rule results or Briefing are cached here. All time decisions use the injected clock. */
export function createSourceLoader(deps: Dependencies) {
  const clock = deps.clock ?? Date.now;
  return async function loadSources(target: SourceTarget): Promise<LoadedSources> {
    targetSchema.parse(target);
    const started = clock();
    if (!Number.isFinite(started) || started < 0) throw new Error("INVALID_SOURCE_CLOCK");
    if (deps.config.mode === "fixture") {
      if (deps.config.production) throw new Error("PRODUCTION_FIXTURE_FORBIDDEN");
      if (!deps.fixture) throw new Error("FIXTURE_NOT_CONFIGURED");
      const snapshots = deps.fixture(target, started).map((s) => SourceSnapshotSchema.parse(s));
      const sunset = deps.sunsetFixture ? SunsetCloudFieldSchema.parse(deps.sunsetFixture(target, started))
        : emptySunsetField(target, "FIXTURE_NOT_CONFIGURED", true);
      return { snapshots, sunset, mode: "fixture", cacheStatus: "unused", warnings: ["演示数据：人工合成，非真实预报或观测"] };
    }
    const requestId = randomUUID();
    const controller = new AbortController();
    const aggregateTimer = setTimeout(() => controller.abort(), AGGREGATE_TIMEOUT_MS);
    const warnings = new Set<string>();
    let degraded = !deps.store;
    const degrade = (code: SourceError) => {
      degraded = true;
      warnings.add(`共享源缓存降级：${code}；无跨实例缓存/冷却保证`);
    };
    if (!deps.store) degrade("CACHE_UNAVAILABLE");
    const log = (name: SourceName, source: SourceSnapshot, errorCode: SourceError | null) => {
      // Fixed field allowlist: never pass targets, contacts, exceptions or upstream messages.
      deps.logger?.({ requestId, duration: Math.max(0, clock() - started), sourceStatus: `${name}:${source.source.status}`, errorCode });
    };
    async function one(name: SourceName): Promise<SourceSnapshot> {
      let record: SourceRecord | null = null;
      let store = deps.store;
      let error: SourceError | null = store ? null : "CACHE_UNAVAILABLE";
      const finish = (s: SourceSnapshot, code: SourceError | null = error) => {
        const reason = SourceErrorSchema.safeParse(s.notes.at(-1));
        log(name, s, code ?? (reason.success ? reason.data : null));
        return s;
      };
      if (!deps.config.enabled[name]) return finish(empty(name, target, "SOURCE_DISABLED", true), "SOURCE_DISABLED");
      if (name === "crosscheck" && !deps.config.metUserAgent) return finish(empty(name, target, "MET_IDENTITY_REQUIRED", true), "MET_IDENTITY_REQUIRED");
      const key = sourceCacheKey(name, target);
      if (store) {
        try {
          const raw = await abortable(store.get(key), controller.signal);
          if (raw !== null) {
            const parsed = SourceRecordSchema.safeParse(raw);
            if (!parsed.success || parsed.data.checkedAt > clock() || (parsed.data.snapshot &&
              (!sameTarget(parsed.data.snapshot, target) || parsed.data.snapshot.source.id !== bases[name].id || parsed.data.snapshot.adapterVersion !== ADAPTER_VERSIONS[name]))) {
              error = "CACHE_INVALID"; store = null; degrade(error);
            } else record = parsed.data;
          }
        } catch {
          if (controller.signal.aborted) return finish(empty(name, target, "AGGREGATE_TIMEOUT"), "AGGREGATE_TIMEOUT");
          error = "CACHE_READ_FAILED"; store = null; degrade(error);
        }
      }
      if (name === "crosscheck" && !store) return finish(empty(name, target, "CACHE_UNAVAILABLE", true), error ?? "CACHE_UNAVAILABLE");
      let now = clock();
      if (record && now < record.nextAllowedAt) return finish(reuse(name, target, record, now), record.lastError);
      if (controller.signal.aborted) return finish(empty(name, target, "AGGREGATE_TIMEOUT"), "AGGREGATE_TIMEOUT");
      const upstreamController = new AbortController();
      const abort = () => upstreamController.abort();
      controller.signal.addEventListener("abort", abort, { once: true });
      const sourceTimer = setTimeout(abort, SOURCE_TIMEOUT_MS);
      let result: ProviderResult;
      try {
        result = await abortable((deps.fetchers?.[name] ?? providers[name])(target, {
          clock, signal: upstreamController.signal, userAgent: deps.config.metUserAgent,
          ifModifiedSince: name === "crosscheck" ? record?.http.lastModified ?? undefined : undefined,
        }), upstreamController.signal);
      } catch {
        const code = controller.signal.aborted ? "AGGREGATE_TIMEOUT" : upstreamController.signal.aborted ? "TIMEOUT" : "NETWORK_ERROR";
        result = { kind: "unavailable", snapshot: empty(name, target, code), http: EMPTY_HTTP, code };
      } finally {
        clearTimeout(sourceTimer); controller.signal.removeEventListener("abort", abort);
      }
      now = clock();
      if (controller.signal.aborted) return finish(record ? reuse(name, target, { ...record, lastError: "AGGREGATE_TIMEOUT" }, now) : empty(name, target, "AGGREGATE_TIMEOUT"), "AGGREGATE_TIMEOUT");
      let next: SourceRecord = {
        version: "source-record-v1", snapshot: record?.snapshot ?? null,
        http: result.http, checkedAt: now, nextAllowedAt: now + REVALIDATE_MS, lastError: null,
      };
      if (result.kind === "snapshot") {
        const parsed = SourceSnapshotSchema.safeParse(result.snapshot);
        if (parsed.success && sameTarget(parsed.data, target) && parsed.data.source.id === bases[name].id &&
          parsed.data.adapterVersion === ADAPTER_VERSIONS[name] && age(parsed.data, now) <= MAX_SOURCE_AGE_MS) next.snapshot = parsed.data;
        else next.lastError = "INVALID_RESPONSE";
      } else if (result.kind === "not-modified") {
        if (name !== "crosscheck" || !record?.snapshot || !record.http.lastModified) next.lastError = "NOT_MODIFIED_WITHOUT_DATA";
        // 304 validates the same entity, never a new download/fetchedAt.
        next.http = { ...result.http, lastModified: result.http.lastModified ?? record?.http.lastModified ?? null };
      } else next.lastError = SourceErrorSchema.safeParse(result.code).success ? result.code as SourceError : "INVALID_RESPONSE";
      if (next.lastError && record) {
        // A failed HTTP reply does not discard the last good entity's validator/expiry.
        next.http.lastModified = record.http.lastModified;
        next.http.expires = record.http.expires;
      }
      if (name === "crosscheck") next.nextAllowedAt = Math.max(next.nextAllowedAt, expiresTime(next.http.expires) ?? 0);
      if (result.http.status === 429) {
        next.lastError = "RETRY_AFTER";
        next.nextAllowedAt = Math.max(next.nextAllowedAt, retryAfterTime(result.http.retryAfter, now) ?? 0);
      }
      // Validate metadata before it becomes a shared value; never store raw exceptions.
      const parsedRecord = SourceRecordSchema.safeParse(next);
      if (!parsedRecord.success) next = { ...next, http: EMPTY_HTTP, lastError: "INVALID_RESPONSE" };
      if (store) {
        try { await abortable(store.set(key, next, recordTtlSeconds(next, now)), controller.signal); }
        catch { error = "CACHE_WRITE_FAILED"; degrade(error); }
      }
      const snapshot = reuse(name, target, next, clock());
      if (!store || error === "CACHE_WRITE_FAILED") snapshot.notes.push("共享缓存降级；本次数据未获得后续跨实例复用/冷却保证");
      return finish(snapshot, error ?? next.lastError);
    }
    try {
      const sunsetWork = async (): Promise<SunsetLoaded> => {
        try {
          return await abortable((deps.sunsetLoader ?? createSunsetLoader({ clock }))(target,
            { signal: controller.signal, enabled: deps.config.sunsetEnabled }), controller.signal);
        } catch {
          return { field: emptySunsetField(target, controller.signal.aborted ? "AGGREGATE_TIMEOUT" : "NETWORK_ERROR"), warnings: [] };
        }
      };
      const [snapshots, sunset] = await Promise.all([Promise.all(names.map(one)), sunsetWork()]);
      sunset.warnings.forEach(warning => warnings.add(warning));
      return { snapshots, sunset: sunset.field, mode: "live", cacheStatus: degraded || sunset.warnings.length > 0 ? "degraded" : "shared-configured", warnings: [...warnings] };
    } finally { clearTimeout(aggregateTimer); }
  };
}
