import "server-only";
import { getCache } from "@vercel/functions";
import type { LocationCacheStore } from "../providers/geocoding/cache";
import type { SharedSourceStore } from "./source-store";
import type { SunsetSourceStore } from "./sunset-store";

/** Construct only after the external runtime verification gate. SDK backend fallback is not publicly detectable. */
export function createVercelSourceStore(namespace: string): SharedSourceStore {
  const cache = getCache({ namespace, keyHashFunction: (key) => key });
  return {
    get: (key) => cache.get(key),
    set: (key, record, ttlSeconds) => cache.set(key, record, { ttl: ttlSeconds, name: "", tags: ["hikari-sources-v1"] }),
  };
}

/** Separate record/key contract, subject to the same verified runtime gate. */
export function createVercelSunsetStore(namespace: string): SunsetSourceStore {
  const cache = getCache({ namespace, keyHashFunction: (key) => key });
  return {
    get: (key) => cache.get(key),
    set: (key, record, ttlSeconds) => cache.set(key, record, { ttl: ttlSeconds, name: "", tags: ["hikari-sunset-2026-10"] }),
  };
}

export function createVercelEvidenceStore(namespace: string): import("./evidence-store").WeatherEvidenceStore {
  const cache = getCache({ namespace, keyHashFunction: (key) => key });
  return { get: (key) => cache.get(key), set: (key, record, ttlSeconds) => cache.set(key, record, { ttl: ttlSeconds, name: "", tags: ["hikari-weather-evidence-v1"] }) };
}

export function createVercelLocationStore(namespace: string): LocationCacheStore {
  const cache = getCache({ namespace, keyHashFunction: (key) => key });
  return {
    get: (key) => cache.get(key),
    set: (key, record, ttlSeconds) => cache.set(key, record, { ttl: ttlSeconds, name: "", tags: ["hikari-geocoding-v1"] }),
  };
}
