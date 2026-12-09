/**
 * 文件作用：按采样计划和所需字段读取或加载天气证据，组合各供应商批次与可用的 MET 快照。
 *
 * 模块调用关系：
 * - 上游调用方：source-loader/index 组装独立加载器，evidence-service 复用加载器工厂。
 * - 下游依赖：cache/evidence-store 和 evidence-key 提供缓存契约与标识，weather-evidence 的 fields、request、adapter 负责请求与解析，met-retention 读取逐日 MET 证据。
 */
import "server-only";
import { z } from "zod";
import { EvidenceRunSchema, SamplingPlanSchema, WeatherEvidenceSchema, WEATHER_EVIDENCE_VERSION } from "../../domain/schemas/evidence";
import type { EvidenceFailure, EvidenceSeries, WeatherEvidence } from "../../domain/schemas/evidence";
import { SourceTargetSchema, TimeRangeSchema } from "../../domain/schemas/primitives";
import { compareEvidenceSeries, evidenceCoverage, evidenceSampleTimes } from "../../domain/normalization/evidence";
import { shanghaiDate } from "../../domain/time";
import { evidenceCacheKey, evidenceDigest, weatherEvidenceId, type EvidenceRequestIdentity } from "../cache/evidence-key";
import { EvidenceRecordSchema, type EvidenceRecord, type WeatherEvidenceStore } from "../cache/evidence-store";
import { MAX_SOURCE_AGE_MS, REVALIDATE_MS, retryAfterTime } from "../cache/source-store";
import { EMPTY_HTTP, ENDPOINTS, fetchEvidenceSource } from "../providers/shared/http";
import { EVIDENCE_ADAPTER_VERSION, EVIDENCE_PROFILES, evidenceFields, type EvidenceProfile } from "../providers/weather-evidence/fields";
import { parseWeatherEvidence, type EvidenceBatch } from "../providers/weather-evidence/adapter";
import { weatherEvidenceRequest, withEvidenceOrigin } from "../providers/weather-evidence/request";
import { abortable } from "./abortable";
import { readSourceConfig, type SourceConfig } from "./config";
import { loadMetEvidenceRange } from "./met-retention";
import type { MetForecastStore } from "../cache/met-forecast-store";

export const EVIDENCE_REQUEST_TIMEOUT_MS = 15_000;
export const EVIDENCE_ASSEMBLY_TIMEOUT_MS = 60_000;
const RequestSchema = z.strictObject({ target: SourceTargetSchema, range: TimeRangeSchema, samplingPlan: SamplingPlanSchema, run: EvidenceRunSchema });
export type WeatherEvidenceRequest = EvidenceRequestIdentity & { signal?: AbortSignal; /** Absolute epoch milliseconds. */ deadline?: number };
export type WeatherEvidenceDependencies = {
  metStore?: MetForecastStore | null; store?: WeatherEvidenceStore | null;
  clock?: () => number; fetcher?: typeof fetch; config?: SourceConfig;
  /** Explicit fixtures only: live failures never activate this path. */
  fixture?: (request: EvidenceRequestIdentity, now: number) => EvidenceBatch;
};
function failure(profile: EvidenceProfile, request: EvidenceRequestIdentity, code: string): EvidenceFailure {
  return { sourceId: EVIDENCE_PROFILES[profile].sourceId, field: null, pointId: null, range: request.range, code, message: `天气证据来源${profile}: ${code}` };
}
function identifySeries(s: EvidenceSeries, request: EvidenceRequestIdentity): EvidenceSeries {
  const { id: _id, fetchedAt: _f, checkedAt: _c, ...content } = s;
  return { ...s, id: `evidence:${evidenceDigest({ adapter: EVIDENCE_ADAPTER_VERSION, target: request.target, ...content })}` };
}
function reuseRecord(record: EvidenceRecord, request: EvidenceRequestIdentity, now: number): EvidenceBatch {
  const failures = [...record.failures];
  const series = record.series.map((original) => {
    const s = structuredClone(original), age = now - Date.parse(s.fetchedAt);
    s.checkedAt = new Date(record.checkedAt).toISOString();
    if (age < 0 || age > MAX_SOURCE_AGE_MS) {
      s.samples = s.samples.map((sample) => ({ ...sample, value: null, state: "missing", reasonCode: "CACHE_EXPIRED" }));
      failures.push({ sourceId: s.sourceId, field: s.field, pointId: s.pointId, range: request.range, code: "CACHE_EXPIRED", message: "缓存证据已超过原始获取时间三小时" });
    } else if (record.lastError || now >= record.nextAllowedAt) {
      s.samples = s.samples.map((sample) => sample.value === null ? sample : { ...sample, state: "stale", reasonCode: sample.reasonCode ?? "STALE_CACHE" });
    }
    return identifySeries(s, request);
  });
  return { series, failures };
}
/** Independent server evidence loader; it never reinterprets a v2 hourly cache as enhanced data. */
export function createWeatherEvidenceLoader(deps: WeatherEvidenceDependencies = {}) {
  const clock = deps.clock ?? Date.now;
  return async function loadWeatherEvidence(input: WeatherEvidenceRequest): Promise<WeatherEvidence> {
    const request = RequestSchema.parse({ target: input.target, range: input.range, samplingPlan: input.samplingPlan, run: input.run });
    request.range = { start: new Date(request.range.start).toISOString(), end: new Date(request.range.end).toISOString() };
    if (request.run.kind === "exact-run") request.run.issuedAt = new Date(request.run.issuedAt).toISOString();
    const started = clock();
    if (!Number.isFinite(started) || started < 0 || input.deadline !== undefined && !Number.isFinite(input.deadline)) throw new Error("INVALID_EVIDENCE_CLOCK");
    if (Date.parse(request.range.end) - Date.parse(request.range.start) > 16 * 86_400_000) throw new Error("EVIDENCE_RANGE_TOO_LARGE");
    if (shanghaiDate(Date.parse(request.range.start)) !== request.target.localDate) throw new Error("EVIDENCE_TARGET_DATE_MISMATCH");
    const config = deps.config ?? readSourceConfig();
    const deadline = Math.min(started + EVIDENCE_ASSEMBLY_TIMEOUT_MS, input.deadline ?? Infinity);
    const controller = new AbortController();
    let deadlineExpired = deadline <= started;
    const abort = () => controller.abort();
    input.signal?.addEventListener("abort", abort, { once: true });
    if (input.signal?.aborted || deadlineExpired) controller.abort();
    const timer = setTimeout(() => { deadlineExpired = true; controller.abort(); }, Math.max(0, deadline - started));
    const cancellation = () => input.signal?.aborted ? "ABORTED" : deadlineExpired || clock() >= deadline ? "DEADLINE_EXCEEDED" : "ABORTED";
    try {
      const loadProfile = async (profile: EvidenceProfile): Promise<EvidenceBatch> => {
        const extraFailures: EvidenceFailure[] = [];
        const enabled = profile === "gfs" ? config.enabled.weather : profile === "cams" ? config.enabled.air : config.sunsetEnabled;
        if (!enabled) return { series: [], failures: [failure(profile, request, "SOURCE_DISABLED")] };
        if (controller.signal.aborted) return { series: [], failures: [failure(profile, request, cancellation())] };
        const key = evidenceCacheKey(profile, request);
        let record: EvidenceRecord | null = null;
        if (deps.store) {
          try {
            const raw = await abortable(deps.store.get(key), controller.signal);
            if (raw !== null) {
              const parsed = EvidenceRecordSchema.safeParse(raw);
              if (parsed.success && parsed.data.key === key && parsed.data.checkedAt <= clock() && (parsed.data.series.length === 0 || parsed.data.series.length === evidenceFields(profile, request.samplingPlan.pressureLevelsHpa).length * request.samplingPlan.points.length) && parsed.data.series.every((s) => {
                const point = request.samplingPlan.points.find((p) => p.id === s.pointId);
                const field = evidenceFields(profile, request.samplingPlan.pressureLevelsHpa).find((f) => f.field === s.field && f.pressureHpa === s.pressureHpa);
                return Date.parse(s.fetchedAt) <= clock() && !!point && !!field &&
                  s.sourceId === EVIDENCE_PROFILES[profile].sourceId && s.model === EVIDENCE_PROFILES[profile].model && s.unit === field.unit &&
                  s.grid.requested.latitude === point.latitude && s.grid.requested.longitude === point.longitude &&
                  s.temporalSemantics === field.temporalSemantics &&
                  JSON.stringify(s.samples.map((sample) => Date.parse(sample.validTime))) === JSON.stringify(evidenceSampleTimes(request.range, field.temporalSemantics.startsWith("preceding-hour"))) &&
                  (profile === "cams" || request.run.kind === "latest-composite" ? s.runIdentity === "latest-composite" && s.issuedAt === null :
                    s.runIdentity === "exact-run" && Date.parse(s.issuedAt ?? "") === Date.parse(request.run.issuedAt));
              })) record = parsed.data;
              else extraFailures.push(failure(profile, request, "CACHE_INVALID"));
            }
          } catch { extraFailures.push(failure(profile, request, controller.signal.aborted ? cancellation() : "CACHE_READ_FAILED")); }
        } else extraFailures.push(failure(profile, request, "CACHE_UNAVAILABLE"));
        if (record && clock() < record.nextAllowedAt) {
          const reused = reuseRecord(record, request, clock());
          return { series: reused.series, failures: [...reused.failures, ...extraFailures, ...(record.lastError ? [failure(profile, request, record.lastError)] : [])] };
        }
        if (controller.signal.aborted) return { series: record ? reuseRecord({ ...record, lastError: cancellation() }, request, clock()).series : [], failures: [...extraFailures, failure(profile, request, cancellation())] };
        const providerRequest = weatherEvidenceRequest(profile, request, clock());
        if (!providerRequest) return { series: [], failures: [...extraFailures, failure(profile, request, "OUTSIDE_FORECAST_COVERAGE")] };
        const { endpoint, params } = providerRequest;
        let next: EvidenceRecord;
        try {
          const response = await withEvidenceOrigin(new URL(ENDPOINTS[endpoint]).origin, controller.signal, () =>
            abortable(fetchEvidenceSource(endpoint, params, { fetcher: deps.fetcher, clock, signal: controller.signal,
              timeoutMs: Math.max(1, Math.min(EVIDENCE_REQUEST_TIMEOUT_MS, deadline - clock())) }), controller.signal));
          const now = clock();
          if (response.kind === "data") {
            const batch = parseWeatherEvidence(response.body, profile, request, response.fetchedAt);
            // A failed complete response may reuse older valid data; individual missing fields remain missing.
            const invalid = batch.series.length === 0 || batch.series.every((s) => s.samples.every((sample) => sample.value === null));
            next = { version: "weather-evidence-record-v1", key,
              series: invalid && record ? record.series : batch.series, failures: batch.failures,
              http: response.http, checkedAt: now, nextAllowedAt: now + REVALIDATE_MS, lastError: invalid ? "NO_VALID_SAMPLES" : null };
          } else {
            const code = response.kind === "not-modified" ? "NOT_MODIFIED_WITHOUT_DATA" : response.http.status === 429 ? "RETRY_AFTER" : response.code;
            next = { version: "weather-evidence-record-v1", key, series: record?.series ?? [], failures: record?.failures ?? [],
              http: response.http, checkedAt: now, nextAllowedAt: Math.max(now + REVALIDATE_MS, retryAfterTime(response.http.retryAfter, now) ?? 0), lastError: code };
          }
        } catch {
          next = { version: "weather-evidence-record-v1", key, series: record?.series ?? [], failures: record?.failures ?? [], http: EMPTY_HTTP,
            checkedAt: clock(), nextAllowedAt: clock() + REVALIDATE_MS, lastError: controller.signal.aborted ? cancellation() : "NETWORK_ERROR" };
        }
        next = EvidenceRecordSchema.parse(next);
        if (deps.store && !controller.signal.aborted) {
          try { await abortable(deps.store.set(key, next, Math.max(1, Math.ceil((Math.max(clock() + MAX_SOURCE_AGE_MS, next.nextAllowedAt) - clock()) / 1000))), controller.signal); }
          catch { extraFailures.push(failure(profile, request, controller.signal.aborted ? cancellation() : "CACHE_WRITE_FAILED")); }
        }
        const reused = reuseRecord(next, request, clock());
        return { series: reused.series, failures: [...extraFailures, ...reused.failures, ...(next.lastError ? [failure(profile, request, next.lastError)] : [])] };
      };
      let batches: EvidenceBatch[];
      if (config.mode === "fixture") {
        batches = deps.fixture ? [deps.fixture(request, started)] : [{ series: [], failures: [failure("gfs", request, "EVIDENCE_FIXTURE_NOT_CONFIGURED")] }];
      } else {
        const metWork = async (): Promise<EvidenceBatch> => {
          if (request.run.kind === "exact-run" || !request.samplingPlan.points.some((p) => p.latitude === request.target.latitude && p.longitude === request.target.longitude)) return { series: [], failures: [] };
          try {
            const store = deps.metStore;
            const code = !config.enabled.crosscheck ? "SOURCE_DISABLED" : !config.metUserAgent ? "MET_IDENTITY_REQUIRED" : !store ? "CACHE_UNAVAILABLE" : null;
            if (code) return {series:[],failures:[{sourceId:"met-norway",field:null,pointId:null,range:request.range,code,message:`MET 天气来源：${code}`}]};
            return await withEvidenceOrigin(new URL(ENDPOINTS.met).origin, controller.signal, () => loadMetEvidenceRange(request,
              {store:store!,clock,signal:controller.signal,userAgent:config.metUserAgent!,fetcher:deps.fetcher}));
          } catch {
            const code = controller.signal.aborted ? cancellation() : "PERSISTENCE_FAILED";
            return {series:[],failures:[{sourceId:"met-norway",field:null,pointId:null,range:request.range,code,message:`MET 天气来源：${code}`}]};
          }
        };
        batches = await Promise.all([loadProfile("gfs"), loadProfile("cams"), loadProfile("ecmwf"), metWork()]);
      }
      const series = batches.flatMap((b) => b.series);
      const result = { schemaVersion: WEATHER_EVIDENCE_VERSION, target: request.target, requestedRange: request.range,
        samplingPlan: request.samplingPlan, series, actualCoverage: evidenceCoverage(series, request.range),
        comparisons: compareEvidenceSeries(series, evidenceDigest), failures: batches.flatMap((b) => b.failures) };
      return WeatherEvidenceSchema.parse({ id: weatherEvidenceId(result), ...result });
    } finally { clearTimeout(timer); input.signal?.removeEventListener("abort", abort); }
  };
}
