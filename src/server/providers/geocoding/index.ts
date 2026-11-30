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
