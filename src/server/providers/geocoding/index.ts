/**
 * 文件作用：地理编码运行入口，按环境选择缓存后端，组装固定上游并暴露地点搜索与解析。
 *
 * 模块调用关系：
 * - 上游调用方：简报、摄影能力、日刊地点维护与 location-service。
 * - 下游依赖：source-loader/config 读取后端配置，cache/postgres-source-store 与 cache/vercel-source-store 提供共享缓存，geocoding/cache、upstream、provider 负责加载与领域转换。
 */
import "server-only";
import { createPostgresLocationStore } from "../../cache/postgres-source-store";
import { createVercelLocationStore } from "../../cache/vercel-source-store";
import { readSourceConfig } from "../../source-loader/config";
import { createCachedLocationLoader, createMemoryLocationStore } from "./cache";
import { createLocationProvider } from "./provider";
import type { LocationLoader } from "./types";
import { createLocationUpstream } from "./upstream";

const now = () => Date.now();
let runtime: { backend: string; loader: LocationLoader } | undefined;

function selectBackend(): string {
  try {
    const config = readSourceConfig();
    if (config.cache === "vercel" && config.cacheNamespace) return config.cacheNamespace;
    if (config.cache === "postgres" && process.env.HIKARI_DATABASE_URL) return "postgres";
  } catch {
    // Invalid weather-source configuration must not prevent location search.
  }
  return "memory";
}

function runtimeLoader(): LocationLoader {
  const backend = selectBackend();
  if (runtime?.backend === backend) return runtime.loader;
  const store = backend === "memory" ? createMemoryLocationStore({ now })
    : backend === "postgres" ? createPostgresLocationStore() : createVercelLocationStore(backend);
  runtime = { backend, loader: createCachedLocationLoader(createLocationUpstream(undefined, now), store, { now }) };
  return runtime.loader;
}

export const { searchLocations, resolveLocation } = createLocationProvider({
  search: (query) => runtimeLoader().search(query),
  resolve: (id) => runtimeLoader().resolve(id),
}, now);

/** Reset process state between contract tests. Shared records follow their own TTL. */
export function resetLocationCacheForTests(): void {
  runtime = undefined;
}

export { LOCATION_ATTRIBUTION, LOCATION_FALLBACK_NOTE } from "./metadata";
