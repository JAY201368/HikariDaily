/**
 * 文件作用：负责固定 Open-Meteo 地理编码端点的 HTTP 传输，统一超时、取消与请求故障。
 *
 * 模块调用关系：
 * - 上游调用方：geocoding/upstream。
 * - 下游依赖：providers/shared/http 提供受控端点，geocoding/diagnostics 定义诊断事件类型。
 */
import "server-only";
import { z } from "zod";
import { SOURCE_TIMEOUT_MS } from "../shared/http";
import type { GeocodingDiagnosticEvent } from "./diagnostics";

const MissingLocationSchema = z.object({ error: z.literal(true), reason: z.literal("Location ID not found.") });
const knownCauseCodes = new Set([
  "EAI_AGAIN", "ECONNABORTED", "ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND",
  "EPIPE", "ETIMEDOUT", "UND_ERR_ABORTED", "UND_ERR_BODY_TIMEOUT", "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_SOCKET",
]);

function safeCauseCode(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  if (error.name === "AbortError") return "AbortError";
  // Arbitrary error codes can contain credentials, even when they look like identifiers.
  const cause: unknown = error.cause ?? error;
  const code = typeof cause === "object" && cause !== null && "code" in cause ? cause.code : null;
  return typeof code === "string" && knownCauseCodes.has(code) ? code : null;
}

type FailureKind = "TIMEOUT" | "ABORTED" | "NETWORK_ERROR" | "RATE_LIMITED" | "HTTP_ERROR" | "INVALID_JSON";
type RequestMetadata = { httpStatus: number | null; retryAfter: string | null; elapsedMs: number };
type LocationRequestFailure = RequestMetadata & {
  kind: FailureKind;
  phase: Extract<GeocodingDiagnosticEvent["phase"], "fetch" | "json">;
  causeCode: string | null;
};
type LocationRequestResult =
  | (RequestMetadata & { kind: "ok"; body: unknown })
  | (RequestMetadata & { kind: "not_found" })
  | LocationRequestFailure;

/** Only fixed Open-Meteo paths and controlled parameters reach the network. */
export function createLocationRequest(fetcher: typeof fetch = (...args) => fetch(...args)) {
  return async function request(path: "search" | "get", params: Record<string, string>): Promise<LocationRequestResult> {
    const url = new URL(`https://geocoding-api.open-meteo.com/v1/${path}`);
    url.search = new URLSearchParams({ ...params, language: "zh", format: "json" }).toString();
    const startedAt = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SOURCE_TIMEOUT_MS);
    let phase: LocationRequestFailure["phase"] = "fetch";
    let httpStatus: number | null = null;
    let retryAfter: string | null = null;
    const metadata = () => ({ httpStatus, retryAfter, elapsedMs: performance.now() - startedAt });
    const failure = (kind: FailureKind, causeCode: string | null = null): LocationRequestFailure =>
      ({ kind, phase, causeCode, ...metadata() });
    const timedOut = () => {
      // A synchronously parsed body can run past the deadline before the timer callback runs.
      if (performance.now() - startedAt >= SOURCE_TIMEOUT_MS) controller.abort();
      return controller.signal.aborted;
    };
    try {
      const response = await untilAborted(
        fetcher(url, { signal: controller.signal, cache: "no-store", redirect: "error" }), controller.signal,
      );
      httpStatus = response.status;
      retryAfter = response.headers.get("retry-after");
      if (timedOut()) return failure("TIMEOUT");
      if (path === "get" && httpStatus === 404) return { kind: "not_found", ...metadata() };
      if (httpStatus === 429) return failure("RATE_LIMITED");
      const maybeMissing = path === "get" && httpStatus === 400;
      if (!response.ok && !maybeMissing) return failure("HTTP_ERROR");

      phase = "json";
      const body: unknown = await untilAborted(response.json(), controller.signal);
      if (timedOut()) return failure("TIMEOUT");
      if (maybeMissing) {
        return MissingLocationSchema.safeParse(body).success ? { kind: "not_found", ...metadata() } : failure("HTTP_ERROR");
      }
      return { kind: "ok", body, ...metadata() };
    } catch (error) {
      const causeCode = safeCauseCode(error);
      if (timedOut()) return failure("TIMEOUT", causeCode);
      if (causeCode === "AbortError" || causeCode === "UND_ERR_ABORTED") return failure("ABORTED", causeCode);
      return failure(phase === "json" ? "INVALID_JSON" : "NETWORK_ERROR", causeCode);
    } finally {
      clearTimeout(timer);
    }
  };
}

function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => { signal.removeEventListener("abort", abort); reject(signal.reason); };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    // Observe even a late rejection from a fetcher or body reader that ignored the signal.
    void work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
