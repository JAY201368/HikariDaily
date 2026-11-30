import "server-only";
import { retryAfterTime } from "../../cache/source-store";

export type GeocodingDiagnosticEvent = {
  scope: "geocoding";
  operation: "search" | "resolve";
  phase: "cache_read" | "cache_write" | "cooldown" | "fetch" | "json" | "schema";
  outcome:
    | "CACHE_READ_FAILED" | "CACHE_WRITE_FAILED" | "COOLDOWN_ACTIVE"
    | "TIMEOUT" | "ABORTED" | "NETWORK_ERROR" | "RATE_LIMITED" | "HTTP_ERROR"
    | "INVALID_JSON" | "INVALID_PAYLOAD";
  cacheState: "hit" | "miss" | "expired" | "invalid" | "cooldown" | "error";
  elapsedMs: number;
  httpStatus: number | null;
  retryAfterMs: number | null;
  causeCode: string | null;
};

export type GeocodingLogger = (event: GeocodingDiagnosticEvent) => void;

export const logGeocodingDiagnostic: GeocodingLogger = (event) => {
  if (process.env.NODE_ENV !== "test") console.warn(JSON.stringify(event));
};

// Restrict Date.parse to HTTP-date syntax, including the two obsolete forms.
const delayOrHttpDate = /^(?:\d+|(?:[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4}|[A-Z][a-z]+, \d{2}-[A-Z][a-z]{2}-\d{2}) \d{2}:\d{2}:\d{2} GMT)$/;
const asctimeDate = /^[A-Z][a-z]{2} [A-Z][a-z]{2} (?: \d|\d{2}) \d{2}:\d{2}:\d{2} \d{4}$/;

export function locationRetryAfterMs(header: string | null, now: number): number {
  const value = header?.trim() ?? "";
  const retryAt = delayOrHttpDate.test(value) ? retryAfterTime(value, now)
    : asctimeDate.test(value) ? retryAfterTime(`${value} GMT`, now) : null;
  return retryAt === null ? 60_000 : Math.min(3_600_000, Math.max(1_000, retryAt - now));
}
