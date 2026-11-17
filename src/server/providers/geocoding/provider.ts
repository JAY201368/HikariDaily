import "server-only";
import { TAIPEI_GEONAMES_RECORD, isTaipeiQuery } from "./taipei";
import { normalizeLocation } from "./normalization";
import type { Location } from "../../../domain/types";
import { LocationError } from "../../http/errors";
import { parseLocationId, parseLocationQuery } from "./input";
import { LOCATION_CACHE_SECONDS } from "./metadata";
import type { LocationLoader, LocationCacheEntry } from "./types";

/** Enforce the cache's 24h semantic age even when its backing store returns old data. */
export function createLocationProvider(loader: LocationLoader, now: () => number = Date.now) {
  function fresh<T>(entry: LocationCacheEntry<T>): T {
    const age = now() - entry.fetchedAt;
    if (!Number.isFinite(age) || age < 0 || age >= LOCATION_CACHE_SECONDS * 1000) throw new LocationError("LOCATION_UNAVAILABLE");
    return entry.data;
  }
  return {
    async searchLocations(query: string): Promise<Location[]> { const parsed = parseLocationQuery(query); return isTaipeiQuery(parsed) ? [normalizeLocation(TAIPEI_GEONAMES_RECORD)!] : fresh(await loader.search(parsed)); },
    async resolveLocation(id: string): Promise<Location> {
      const parsed = parseLocationId(id);
      const data = parsed === "geonames:1668341" ? normalizeLocation(TAIPEI_GEONAMES_RECORD) : fresh(await loader.resolve(parsed));
      if (!data) throw new LocationError("LOCATION_NOT_FOUND");
      return data;
    },
  };
}
