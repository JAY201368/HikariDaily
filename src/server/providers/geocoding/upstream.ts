import "server-only";
import { z } from "zod";
import type { Location } from "../../../domain/types";
import { LocationError } from "../../http/errors";
import { locationRetryAfterMs, logGeocodingDiagnostic } from "./diagnostics";
import type { GeocodingDiagnosticEvent, GeocodingLogger } from "./diagnostics";
import { parseLocationId, parseLocationQuery } from "./input";
import { normalizeLocation, GeocodingRecordSchema } from "./normalization";
import { createLocationRequest } from "./transport";
import type { LocationCacheEntry, LocationLoader } from "./types";

type CacheState = GeocodingDiagnosticEvent["cacheState"];
export type LocationUpstream = {
  [K in keyof LocationLoader]: (input: string, cacheState?: CacheState) => ReturnType<LocationLoader[K]>;
};

// Keep the raw Retry-After header out of LocationError properties and serialization.
const rateLimits = new WeakMap<LocationError, { retryAfter: string | null }>();
export function getLocationRateLimit(error: unknown) {
  return error instanceof LocationError ? rateLimits.get(error) : undefined;
}

const ErrorField = z.never().optional();
const SearchPayloadSchema = z.object({ results: z.array(z.unknown()).optional(), error: ErrorField });
const ResolvePayloadSchema = GeocodingRecordSchema.extend({ error: ErrorField });
const EmptyPayloadSchema = z.strictObject({});

/** Normalize fixed-provider responses; records carry their original download time. */
export function createLocationUpstream(
  fetcher: typeof fetch = (...args) => fetch(...args),
  now: () => number = Date.now,
  logger: GeocodingLogger = logGeocodingDiagnostic,
): LocationUpstream {
  const request = createLocationRequest(fetcher);

  async function load<T>(
    operation: GeocodingDiagnosticEvent["operation"],
    params: Record<string, string>,
    cacheState: CacheState,
    decode: (body: unknown) => T | undefined,
  ): Promise<LocationCacheEntry<T>> {
    const result = await request(operation === "search" ? "search" : "get", params);
    const base = {
      scope: "geocoding", operation, cacheState, elapsedMs: result.elapsedMs, httpStatus: result.httpStatus,
    } as const;
    if (result.kind === "ok" || result.kind === "not_found") {
      const data = decode(result.kind === "ok" ? result.body : null);
      if (data !== undefined) return { fetchedAt: now(), data };
      logger({ ...base, phase: "schema", outcome: "INVALID_PAYLOAD", retryAfterMs: null, causeCode: null });
      throw new LocationError("LOCATION_UNAVAILABLE");
    }

    const error = new LocationError("LOCATION_UNAVAILABLE");
    const retryAfterMs = result.kind === "RATE_LIMITED" ? locationRetryAfterMs(result.retryAfter, now()) : null;
    if (result.kind === "RATE_LIMITED") rateLimits.set(error, { retryAfter: result.retryAfter });
    logger({ ...base, phase: result.phase, outcome: result.kind, retryAfterMs, causeCode: result.causeCode });
    throw error;
  }

  return {
    async search(query, cacheState = "miss") {
      return load("search", { name: parseLocationQuery(query), countryCode: "CN", count: "10" }, cacheState, (body) => {
        const parsed = SearchPayloadSchema.safeParse(body);
        if (!parsed.success) return undefined;
        const unique = new Map<string, Location>();
        for (const value of parsed.data.results ?? []) {
          const location = normalizeLocation(value);
          if (location) unique.set(location.id, location);
        }
        return [...unique.values()].slice(0, 10);
      });
    },
    async resolve(id, cacheState = "miss") {
      const validId = parseLocationId(id);
      return load("resolve", { id: validId.slice(9) }, cacheState, (body) => {
        if (body === null || EmptyPayloadSchema.safeParse(body).success) return null;
        const parsed = ResolvePayloadSchema.safeParse(body);
        if (!parsed.success || `geonames:${parsed.data.id}` !== validId) return undefined;
        return normalizeLocation(parsed.data);
      });
    },
  };
}
