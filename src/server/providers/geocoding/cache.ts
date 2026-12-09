/**
 * 文件作用：为地点搜索与 ID 解析提供贯穿式缓存、进程内并发合并和限流冷却记录。
 *
 * 模块调用关系：
 * - 上游调用方：geocoding/index 创建缓存加载器，adapter 转出接口，PostgreSQL 与 Vercel 缓存模块实现其存储类型。
 * - 下游依赖：input 校验键参数，metadata 定义过期阈值，upstream 提供限流信息，diagnostics 解析重试时间并记录事件。
 */
import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { LocationSchema } from "../../../domain/schemas";
import { LocationError } from "../../http/errors";
import { locationRetryAfterMs, logGeocodingDiagnostic } from "./diagnostics";
import type { GeocodingDiagnosticEvent, GeocodingLogger } from "./diagnostics";
import { parseLocationId, parseLocationQuery } from "./input";
import { GEOCODING_VERSION, LOCATION_CACHE_SECONDS } from "./metadata";
import type { LocationCacheEntry, LocationLoader } from "./types";
import { getLocationRateLimit } from "./upstream";
import type { LocationUpstream } from "./upstream";

export interface LocationCacheStore {
  get(key: string): Promise<unknown | null>;
  set(key: string, record: unknown, ttlSeconds: number): Promise<void>;
}

const timestamp = z.number().finite().nonnegative();
const LocationSearchRecordSchema = z.strictObject({
  version: z.literal("location-search-v1"), fetchedAt: timestamp, data: LocationSchema.array().max(10),
});
const LocationResolveRecordSchema = z.strictObject({
  version: z.literal("location-resolve-v1"), fetchedAt: timestamp, data: LocationSchema.nullable(),
});
const LocationCooldownRecordSchema = z.strictObject({
  version: z.literal("location-cooldown-v1"), retryAt: timestamp, updatedAt: timestamp,
});

const cooldownKey = `${GEOCODING_VERSION}:cooldown:open-meteo`;
const searchKey = (query: string) =>
  `${GEOCODING_VERSION}:search:zh:CN:10:${createHash("sha256").update(query).digest("hex")}`;
const resolveKey = (id: string) => `${GEOCODING_VERSION}:resolve:zh:CN:${id}`;
const freshnessMs = LOCATION_CACHE_SECONDS * 1_000;

export function createMemoryLocationStore(
  { now = Date.now, maxEntries = 500 }: { now?: () => number; maxEntries?: number } = {},
): LocationCacheStore {
  const entries = new Map<string, { record: unknown; expiresAt: number }>();
  return {
    async get(key) {
      const entry = entries.get(key);
      if (!entry) return null;
      if (entry.expiresAt > now()) return entry.record;
      entries.delete(key);
      return null;
    },
    async set(key, record, ttlSeconds) {
      entries.delete(key);
      entries.set(key, { record, expiresAt: now() + ttlSeconds * 1_000 });
      if (entries.size > maxEntries) {
        const oldest = entries.keys().next();
        if (!oldest.done) entries.delete(oldest.value);
      }
    },
  };
}

type CacheOptions = { now?: () => number; logger?: GeocodingLogger };
type Operation = GeocodingDiagnosticEvent["operation"];
type CacheState = GeocodingDiagnosticEvent["cacheState"];

export function createCachedLocationLoader(
  upstream: LocationUpstream,
  store: LocationCacheStore,
  { now = Date.now, logger = logGeocodingDiagnostic }: CacheOptions = {},
): LocationLoader {
  let localCooldownUntil = 0;
  let cooldownWrite = Promise.resolve();

  function logCache(
    operation: Operation,
    phase: "cache_read" | "cache_write" | "cooldown",
    outcome: "CACHE_READ_FAILED" | "CACHE_WRITE_FAILED" | "COOLDOWN_ACTIVE",
    startedAt: number,
    retryAfterMs: number | null = null,
  ) {
    const cacheState = phase === "cooldown" ? "cooldown" : "error";
    logger({ scope: "geocoding", operation, phase, outcome, cacheState,
      elapsedMs: performance.now() - startedAt, httpStatus: null, retryAfterMs, causeCode: null });
  }

  async function read(key: string, operation: Operation) {
    const startedAt = performance.now();
    try {
      return { raw: await store.get(key), failed: false };
    } catch {
      logCache(operation, "cache_read", "CACHE_READ_FAILED", startedAt);
      return { raw: null, failed: true };
    }
  }

  async function write(key: string, record: unknown, ttlSeconds: number, operation: Operation) {
    const startedAt = performance.now();
    try {
      await store.set(key, record, ttlSeconds);
    } catch {
      logCache(operation, "cache_write", "CACHE_WRITE_FAILED", startedAt);
    }
  }

  async function checkCooldown(operation: Operation) {
    const startedAt = performance.now();
    const { raw } = await read(cooldownKey, operation);
    const shared = LocationCooldownRecordSchema.safeParse(raw);
    if (shared.success) localCooldownUntil = Math.max(localCooldownUntil, shared.data.retryAt);
    const remaining = localCooldownUntil - now();
    if (remaining > 0) {
      logCache(operation, "cooldown", "COOLDOWN_ACTIVE", startedAt, remaining);
      throw new LocationError("LOCATION_UNAVAILABLE");
    }
  }

  function recordCooldown(retryAfter: string | null, operation: Operation) {
    const current = now();
    localCooldownUntil = Math.max(localCooldownUntil, current + locationRetryAfterMs(retryAfter, current));
    // Serialize this process's writes so a slower 429 handler cannot overwrite a longer deadline.
    cooldownWrite = cooldownWrite.then(async () => {
      const updatedAt = now();
      const retryAt = localCooldownUntil;
      if (retryAt <= updatedAt) return;
      await write(cooldownKey, { version: "location-cooldown-v1", updatedAt, retryAt },
        Math.ceil((retryAt - updatedAt) / 1_000), operation);
    });
    return cooldownWrite;
  }

  function readThrough<T>(
    operation: Operation,
    schema: z.ZodType<LocationCacheEntry<T> & { version: string }>,
    version: string,
    load: (input: string, cacheState?: CacheState) => Promise<LocationCacheEntry<T>>,
  ) {
    const inFlight = new Map<string, Promise<LocationCacheEntry<T>>>();

    async function refresh(input: string, key: string): Promise<LocationCacheEntry<T>> {
      const { raw, failed } = await read(key, operation);
      let cacheState: CacheState = failed ? "error" : "miss";
      if (!failed && raw !== null) {
        const stored = schema.safeParse(raw);
        if (stored.success) {
          const { fetchedAt, data } = stored.data;
          const age = now() - fetchedAt;
          if (Number.isFinite(age) && age >= 0 && age < freshnessMs) return { fetchedAt, data };
          cacheState = "expired";
        } else {
          cacheState = "invalid";
        }
      }

      await checkCooldown(operation);
      let entry: LocationCacheEntry<T>;
      try {
        entry = await load(input, cacheState);
      } catch (error) {
        const rateLimit = getLocationRateLimit(error);
        if (rateLimit) await recordCooldown(rateLimit.retryAfter, operation);
        throw new LocationError("LOCATION_UNAVAILABLE");
      }

      const record = schema.safeParse({ version, fetchedAt: entry.fetchedAt, data: entry.data });
      if (!record.success) throw new LocationError("LOCATION_UNAVAILABLE");
      const ttlSeconds = Math.min(LOCATION_CACHE_SECONDS,
        Math.max(1, Math.ceil((entry.fetchedAt + freshnessMs - now()) / 1_000)));
      await write(key, record.data, ttlSeconds, operation);
      return entry;
    }

    return (input: string, key: string) => {
      const existing = inFlight.get(key);
      if (existing) return existing;
      // Share the read as well so a slow cache miss cannot race a completed refresh.
      const pending = refresh(input, key).finally(() => inFlight.delete(key));
      inFlight.set(key, pending);
      return pending;
    };
  }

  const search = readThrough("search", LocationSearchRecordSchema, LocationSearchRecordSchema.shape.version.value, upstream.search);
  const resolve = readThrough("resolve", LocationResolveRecordSchema, LocationResolveRecordSchema.shape.version.value, upstream.resolve);
  return {
    async search(query) {
      const input = parseLocationQuery(query);
      return search(input, searchKey(input));
    },
    async resolve(id) {
      const input = parseLocationId(id);
      return resolve(input, resolveKey(input));
    },
  };
}
