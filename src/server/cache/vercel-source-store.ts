/**
 * 文件作用：用 Vercel Runtime Cache 提供天气证据与地点缓存的读写适配器。
 *
 * 模块调用关系：
 * - 上游调用方：source-loader/index 和 providers/geocoding/index 按配置创建对应缓存。
 * - 下游依赖：geocoding/cache 与 evidence-store 定义地点和天气证据缓存接口，实际存储由 @vercel/functions 提供。
 */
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
