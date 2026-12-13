/**
 * 文件作用：加载共享的模型更新时间元数据，并在向计量端点发请求前完成配额预留，并记录已发出的请求。
 *
 * 模块调用关系：
 * - 上游调用方：source-loader/evidence-service 与 met-retention。
 * - 下游依赖：cache/weather-runtime 提供租约与配额接口，providers/shared/http 和 weather-evidence/request 发送受控请求，validation 定义元数据凭据。
 */
import "server-only";
import { z } from "zod";
import { evidenceDigest } from "../cache/evidence-key";
import type { WeatherLease, WeatherReservation, WeatherRuntimeStore } from "../cache/weather-runtime";
import { ENDPOINTS, fetchEvidenceSource, type HttpResult } from "../providers/shared/http";
import type { MetadataModel } from "../providers/weather-evidence/partitions";
import { withEvidenceOrigin } from "../providers/weather-evidence/request";
import { retryAfterTime } from "../cache/source-store";
import type { EvidenceRuntimeConfig } from "./config";
import { MetadataIdentitySchema, WeatherRuntimeErrorSchema, type MetadataIdentity, type WeatherRuntimeError } from "./validation";

export const METADATA_VALID_MS = 90 * 60_000;
export const METADATA_READY_DELAY_MS = 10 * 60_000;
const MetadataPayloadSchema = z.object({
  last_run_initialisation_time: z.number().int().nonnegative(), last_run_modification_time: z.number().int().nonnegative(),
  last_run_availability_time: z.number().int().nonnegative(), update_interval_seconds: z.number().int().positive(),
});
const MetadataRecordSchema = z.strictObject({
  version: z.literal("weather-metadata-v1"), identity: MetadataIdentitySchema.nullable(), checkedAt: z.number().nonnegative(),
  validUntil: z.number().nonnegative(), retryAt: z.number().nonnegative(), errorCode: WeatherRuntimeErrorSchema.nullable(),
});
export type MetadataResult = { identity: MetadataIdentity | null; checkedAt: number; validUntil: number; retryAt: number; errorCode: WeatherRuntimeError | null; method: "fetch" | "cache" | "failed"; chargedUnits: number };
export type RuntimeNetwork = { store: WeatherRuntimeStore; config: EvidenceRuntimeConfig; clock: () => number; signal: AbortSignal; deadline: number; fetcher?: typeof fetch };
const endpoints = { ncep_gfs025: "metadataGfs025", ncep_gfs013: "metadataGfs013", ncep_gefs025: "metadataGefs025", ncep_gefs05: "metadataGefs05", cams_global: "metadataCams", ecmwf_ifs: "metadataIfs" } as const;
const customerEndpoints = { ncep_gfs025: "customerMetadataGfs025", ncep_gfs013: "customerMetadataGfs013", ncep_gefs025: "customerMetadataGefs025", ncep_gefs05: "customerMetadataGefs05", cams_global: "customerMetadataCams", ecmwf_ifs: "customerMetadataIfs" } as const;
export const cancellationCode = (network: Pick<RuntimeNetwork, "clock" | "deadline" | "signal">): WeatherRuntimeError => network.clock() >= network.deadline ? "DEADLINE_EXCEEDED" : "ABORTED";
export async function waitForRuntime(signal: AbortSignal, delay = 25): Promise<void> {
  if (signal.aborted) return;
  await new Promise<void>((resolve) => { const done = () => { clearTimeout(timer); signal.removeEventListener("abort", done); resolve(); }; const timer = setTimeout(done, delay); signal.addEventListener("abort", done, { once: true }); });
}
/** Reserve before transport, mark once immediately before fetch, permanently count failed transport. */
export async function meteredEvidenceFetch(network: RuntimeNetwork, lease: WeatherLease, endpoint: keyof typeof ENDPOINTS, params: URLSearchParams, requestKind: "weather" | "metadata", units: number): Promise<{ response?: HttpResult; errorCode: WeatherRuntimeError | null; retryAt: number; chargedUnits: number }> {
  let reservation: WeatherReservation | undefined, dispatched = false;
  try {
    if (network.signal.aborted || network.clock() >= network.deadline) return { errorCode: cancellationCode(network), retryAt: 0, chargedUnits: 0 };
    const reserved = await network.store.reserve(lease, { accountBucket: network.config.accountBucket, requestKind, units, limits: network.config.limits, now: network.clock() });
    if (!("reservation" in reserved)) return { errorCode: reserved.code, retryAt: reserved.retryAt, chargedUnits: 0 };
    reservation = reserved.reservation;
    const safeParams = new URLSearchParams(params);
    if (network.config.tier === "customer") safeParams.set("apikey", network.config.apiKey!);
    let dispatchError: WeatherRuntimeError | null = null, dispatchRetryAt = 0;
    const response = await withEvidenceOrigin(new URL(ENDPOINTS[endpoint]).origin, network.signal, () => fetchEvidenceSource(endpoint, safeParams, {
      clock: network.clock, signal: network.signal, timeoutMs: Math.max(1, Math.min(15_000, network.deadline - network.clock())),
      fetcher: async (...args) => {
        if (network.signal.aborted || network.clock() >= network.deadline) { dispatchError = cancellationCode(network); throw new Error(dispatchError); }
        const dispatch = await network.store.dispatch(lease, reservation!, network.clock());
        if (dispatch !== true) { dispatchError = typeof dispatch === "boolean" ? "LEASE_LOST" : dispatch.code; dispatchRetryAt = typeof dispatch === "boolean" ? 0 : dispatch.retryAt; throw new Error(dispatchError); }
        // No asynchronous work separates the durable dispatch marker and handing to transport.
        dispatched = true;
        return (network.fetcher ?? fetch)(...args);
      },
    }));
    const errorCode = dispatchError ?? (response.kind === "failure" ? response.http.status === 429 ? "RETRY_AFTER" : response.code : response.kind === "not-modified" ? "NOT_MODIFIED_WITHOUT_DATA" : null);
    await network.store.settle(reservation, errorCode ?? "OK", network.clock());
    return { response, errorCode, retryAt: Math.max(dispatchRetryAt, retryAfterTime(response.http.retryAfter, network.clock()) ?? 0), chargedUnits: dispatched ? units : 0 };
  } catch {
    if (reservation && dispatched) await network.store.settle(reservation, network.signal.aborted ? cancellationCode(network) : "PERSISTENCE_FAILED", network.clock()).catch(() => undefined);
    return { errorCode: network.signal.aborted ? cancellationCode(network) : "PERSISTENCE_FAILED", retryAt: 0, chargedUnits: dispatched ? units : 0 };
  } finally { if (reservation && !dispatched) await network.store.cancel(reservation, network.clock()).catch(() => undefined); }
}
/** Shared across partitions, places and processes; metadata never changes series run provenance. */
export async function loadModelMetadata(model: MetadataModel, network: RuntimeNetwork): Promise<MetadataResult> {
  const key = `weather-metadata-v1:${evidenceDigest({ model, accountBucket: network.config.accountBucket })}`;
  const failed = (errorCode: WeatherRuntimeError, chargedUnits = 0): MetadataResult => ({ identity: null, checkedAt: network.clock(), validUntil: 0, retryAt: 0, errorCode, method: "failed", chargedUnits });
  let lease: WeatherLease | undefined;
  try {
    while (!network.signal.aborted && network.clock() < network.deadline) {
      const parsed = MetadataRecordSchema.safeParse(await network.store.get(key));
      if (parsed.success && network.clock() < (parsed.data.errorCode ? parsed.data.retryAt : parsed.data.validUntil)) return { ...parsed.data, method: parsed.data.errorCode ? "failed" : "cache", chargedUnits: 0 };
      const claim = await network.store.claim(key, network.clock(), Math.max(1, Math.min(60_000, network.deadline - network.clock())));
      if (!("lease" in claim)) { await waitForRuntime(network.signal); continue; }
      lease = claim.lease;
      const current = MetadataRecordSchema.safeParse(claim.record);
      if (current.success && network.clock() < (current.data.errorCode ? current.data.retryAt : current.data.validUntil)) { await network.store.release(lease); lease = undefined; return { ...current.data, method: current.data.errorCode ? "failed" : "cache", chargedUnits: 0 }; }
      const endpoint = (network.config.tier === "customer" ? customerEndpoints : endpoints)[model];
      const result = await meteredEvidenceFetch(network, lease, endpoint, new URLSearchParams(), "metadata", 1);
      let identity: MetadataIdentity | null = null, errorCode = result.errorCode;
      if (result.response?.kind === "data") {
        const raw = MetadataPayloadSchema.safeParse(result.response.body);
        if (raw.success && raw.data.last_run_initialisation_time * 1000 <= network.clock() && raw.data.last_run_modification_time * 1000 <= network.clock() && raw.data.last_run_availability_time * 1000 <= network.clock()) {
          identity = MetadataIdentitySchema.parse({ model, initialisationTime: new Date(raw.data.last_run_initialisation_time * 1000).toISOString(), modificationTime: new Date(raw.data.last_run_modification_time * 1000).toISOString(), availabilityTime: new Date(raw.data.last_run_availability_time * 1000).toISOString(), updateIntervalSeconds: raw.data.update_interval_seconds });
        } else errorCode = "INVALID_METADATA";
      }
      const now = network.clock();
      const record = MetadataRecordSchema.parse({ version: "weather-metadata-v1", identity: identity ?? (current.success ? current.data.identity : null), checkedAt: now,
        validUntil: errorCode ? 0 : now + METADATA_VALID_MS, retryAt: errorCode ? Math.max(result.retryAt, now + 15 * 60_000) : 0, errorCode });
      if (!await network.store.finish(lease, record, now)) return failed(network.signal.aborted ? cancellationCode(network) : "LEASE_LOST", result.chargedUnits);
      lease = undefined;
      return { ...record, method: errorCode ? "failed" : "fetch", chargedUnits: result.chargedUnits };
    }
    return failed(cancellationCode(network));
  } catch { return failed("PERSISTENCE_FAILED"); }
  finally { if (lease) await network.store.release(lease).catch(() => undefined); }
}
