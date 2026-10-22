import "server-only";
import { z } from "zod";
import { LocationSchema } from "../../../domain/schemas";
import type { Location } from "../../../domain/types";
import { LocationError } from "../../http/errors";

export const GEOCODING_VERSION = "geocoding-v1";
export const LOCATION_CACHE_SECONDS = 86_400;
export const LOCATION_FALLBACK_NOTE = "区县无结果时，请搜索并选择所属城市；城市级地点不代表区县精确天气。";
export const LOCATION_ATTRIBUTION = {
  provider: "Open-Meteo Geocoding", dataset: "GeoNames",
  url: "https://www.geonames.org/", licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
} as const;
const text = z.string().trim().min(1).max(200).refine((v) => !/[\u0000-\u001f\u007f<>]/u.test(v));
const recordSchema = z.object({
  id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), name: text,
  latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180),
  country_code: z.string(), feature_code: z.string(), timezone: z.string(),
  admin1: text.optional(), admin2: text.optional(), admin3: text.optional(),
  admin1_id: z.number().int().positive().optional(),
});
// Mainland provincial GeoNames IDs. CN alone is insufficient for the service boundary.
const mainlandProvinces = new Set([
  1279685,1280239,1529047,1784764,1785694,1792943,1794299,1795912,
  1796231,1796328,1796480,1799355,1806222,1806260,1806691,1806949,
  1808520,1808773,1809054,1809445,1809867,1809935,1810676,1811017,
  1814905,1818058,2035607,2036115,2036500,2036965,2038349,
]);
// First-order administrative centres are cities; second-order cities; third-order districts/counties.
const classifications: Record<string, Location["granularity"]> = {
  PPLC: "city", PPLA: "city", PPLA2: "city", ADM2: "city",
  PPLA3: "district", ADM3: "district",
};
export function normalizeLocation(value: unknown): Location | null {
  const parsed = recordSchema.safeParse(value);
  if (!parsed.success) return null;
  const r = parsed.data;
  const granularity = Object.hasOwn(classifications, r.feature_code) ? classifications[r.feature_code] : undefined;
  if (r.country_code !== "CN" || !r.admin1 || !r.admin1_id || !mainlandProvinces.has(r.admin1_id) ||
      !["Asia/Shanghai", "Asia/Urumqi"].includes(r.timezone) || !granularity) return null;
  if (granularity === "district" && !r.admin2) return null;
  const administrativePath = [...new Set([r.admin1, r.admin2, r.admin3, r.name].filter((s): s is string => !!s))];
  return LocationSchema.parse({
    id: `geonames:${r.id}`, name: r.name, administrativePath, granularity,
    latitude: r.latitude, longitude: r.longitude, timezone: "Asia/Shanghai",
  });
}
export function parseLocationQuery(value: unknown): string {
  if (typeof value !== "string") throw new LocationError("INVALID_LOCATION");
  const query = value.trim();
  if ([...query].length < 2 || [...query].length > 40 || /[\u0000-\u001f\u007f<>]/u.test(query)) {
    throw new LocationError("INVALID_LOCATION");
  }
  return query;
}
export function parseLocationId(value: unknown): string {
  if (typeof value !== "string" || !/^geonames:[1-9]\d{0,15}$/.test(value) ||
      !Number.isSafeInteger(Number(value.slice(9)))) throw new LocationError("INVALID_LOCATION");
  return value;
}
export type LocationCacheEntry<T> = { fetchedAt: number; data: T };
export type LocationLoader = {
  search(query: string): Promise<LocationCacheEntry<Location[]>>;
  resolve(id: string): Promise<LocationCacheEntry<Location | null>>;
};
export function createLocationUpstream(fetcher: typeof fetch = (...args) => fetch(...args), now: () => number = Date.now): LocationLoader {
  async function request(path: "search" | "get", params: Record<string, string>): Promise<unknown> {
    const url = new URL(`https://geocoding-api.open-meteo.com/v1/${path}`);
    url.search = new URLSearchParams({ ...params, language: "zh", format: "json" }).toString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4_000);
    try {
      const response = await fetcher(url, { signal: controller.signal, cache: "no-store", redirect: "error" });
      if (path === "get" && response.status === 404) return null;
      if (path === "get" && response.status === 400) {
        const error = z.object({ error: z.literal(true), reason: z.literal("Location ID not found.") }).safeParse(await response.json());
        if (error.success) return null;
        throw new LocationError("LOCATION_UNAVAILABLE");
      }
      if (!response.ok) throw new LocationError("LOCATION_UNAVAILABLE");
      return await response.json();
    } catch { throw new LocationError("LOCATION_UNAVAILABLE"); }
    finally { clearTimeout(timer); }
  }
  return {
    async search(query) {
      const raw = await request("search", { name: parseLocationQuery(query), countryCode: "CN", count: "10" });
      const parsed = z.object({ results: z.array(z.unknown()).optional() }).safeParse(raw);
      if (!parsed.success || (typeof raw === "object" && raw !== null && "error" in raw)) throw new LocationError("LOCATION_UNAVAILABLE");
      const unique = new Map<string, Location>();
      for (const value of parsed.data.results ?? []) {
        const location = normalizeLocation(value);
        if (location) unique.set(location.id, location);
      }
      return { fetchedAt: now(), data: [...unique.values()].slice(0, 10) };
    },
    async resolve(id) {
      const validId = parseLocationId(id);
      const raw = await request("get", { id: validId.slice(9) });
      if (raw === null || (typeof raw === "object" && raw !== null && Object.keys(raw).length === 0)) return { fetchedAt: now(), data: null };
      if (!recordSchema.safeParse(raw).success) throw new LocationError("LOCATION_UNAVAILABLE");
      const data = normalizeLocation(raw);
      if (`geonames:${recordSchema.parse(raw).id}` !== validId) throw new LocationError("LOCATION_UNAVAILABLE");
      return { fetchedAt: now(), data };
    },
  };
}
export function createLocationProvider(loader: LocationLoader, now: () => number = Date.now) {
  function fresh<T>(entry: LocationCacheEntry<T>): T {
    const age = now() - entry.fetchedAt;
    if (!Number.isFinite(age) || age < 0 || age >= LOCATION_CACHE_SECONDS * 1000) throw new LocationError("LOCATION_UNAVAILABLE");
    return entry.data;
  }
  return {
    async searchLocations(query: string): Promise<Location[]> { return fresh(await loader.search(parseLocationQuery(query))); },
    async resolveLocation(id: string): Promise<Location> {
      const data = fresh(await loader.resolve(parseLocationId(id)));
      if (!data) throw new LocationError("LOCATION_NOT_FOUND");
      return data;
    },
  };
}
