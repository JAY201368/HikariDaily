import "server-only";
import { getCache } from "@vercel/functions";
import type { LocationCacheStore } from "../providers/geocoding/cache";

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
