import "server-only";
import { z } from "zod";
import { EvidenceFailureSchema, EvidenceSeriesSchema, EvidenceRunSchema, SamplingPlanSchema, WeatherEvidenceSchema, WEATHER_EVIDENCE_VERSION, type EvidenceSeries, type WeatherEvidence } from "../../domain/schemas/evidence";
import { SourceTargetSchema, TimeRangeSchema } from "../../domain/schemas/primitives";
import { compareEvidenceSeries, evidenceCoverage, evidenceSampleTimes } from "../../domain/normalization/evidence";
import { shanghaiDate } from "../../domain/time";
import { evidenceDigest, weatherEvidenceId, type EvidenceRequestIdentity } from "../cache/evidence-key";
import type { WeatherLease, WeatherRuntimeStore } from "../cache/weather-runtime";
import { MAX_SOURCE_AGE_MS, type SharedSourceStore } from "../cache/source-store";
import { EVIDENCE_ADAPTER_VERSION, EVIDENCE_PROFILES } from "../providers/weather-evidence/fields";
import { parseWeatherEvidence, type EvidenceBatch } from "../providers/weather-evidence/adapter";
import { partitionCacheKey, productionEvidencePartitions, PRODUCTION_EVIDENCE_POLICY, weatherRequestUnits, type EvidencePartition } from "../providers/weather-evidence/partitions";
import { weatherEvidenceRequest } from "../providers/weather-evidence/request";
import { loadModelMetadata, METADATA_READY_DELAY_MS, METADATA_VALID_MS, meteredEvidenceFetch, waitForRuntime, cancellationCode, type MetadataResult, type RuntimeNetwork } from "./metadata";
import { MetadataIdentitySchema, MetadataValidationSchema, WeatherRuntimeErrorSchema, createWeatherValidation, type MetadataIdentity, type MetadataValidation, type SourceValidation, type WeatherRuntimeError, type WeatherValidation } from "./validation";
import { readEvidenceRuntimeConfig, readSourceConfig, type EvidenceRuntimeConfig, type SourceConfig } from "./config";
import { EVIDENCE_ASSEMBLY_TIMEOUT_MS, createWeatherEvidenceLoader, type WeatherEvidenceRequest, type WeatherEvidenceDependencies } from "./evidence";
import { loadHourlySource } from "./hourly";
import { metSnapshotEvidence } from "./evidence-met";
import type { SourceFetcher } from "./types";
import { createPostgresWeatherRuntimeStore } from "../cache/weather-runtime";
import { createPostgresSourceStore } from "../cache/postgres-source-store";

const RequestSchema = z.strictObject({ target: SourceTargetSchema, range: TimeRangeSchema, samplingPlan: SamplingPlanSchema, run: EvidenceRunSchema });
export const RuntimeEvidenceRecordSchema = z.strictObject({
  version: z.literal("weather-runtime-record-v2"), key: z.string().startsWith("weather-runtime-v2:"),
  series: z.array(EvidenceSeriesSchema), failures: z.array(EvidenceFailureSchema), checkedAt: z.number().nonnegative(),
  validUntil: z.number().nonnegative(), retryAt: z.number().nonnegative(), metadataIdentity: z.array(MetadataIdentitySchema),
  metadataValidUntil: z.number().nonnegative(), coverageUntil: z.number().nonnegative().nullable(), errorCode: WeatherRuntimeErrorSchema.nullable(),
  metadataValidations: z.array(MetadataValidationSchema),
});
type Record = z.infer<typeof RuntimeEvidenceRecordSchema>;
export type WeatherEvidenceServiceDependencies = {
  runtimeStore?: WeatherRuntimeStore | null; hourlyStore?: SharedSourceStore | null; clock?: () => number;
  fetcher?: typeof fetch; metFetcher?: SourceFetcher; config?: SourceConfig; runtimeConfig?: EvidenceRuntimeConfig;
  fixture?: WeatherEvidenceDependencies["fixture"];
};
export type ValidatedWeatherEvidence = { evidence: WeatherEvidence; validation: WeatherValidation };
/** Normal enhanced production entry: no in-memory or unmetered live fallback. */
export async function loadWeatherEvidenceWithValidation(input: WeatherEvidenceRequest): Promise<ValidatedWeatherEvidence> {
  const config = readSourceConfig();
  const persistent = config.mode === "live" && config.cache === "postgres" && !!process.env.HIKARI_DATABASE_URL;
  return createWeatherEvidenceService({ config, runtimeStore: persistent ? createPostgresWeatherRuntimeStore() : null,
    hourlyStore: persistent ? createPostgresSourceStore() : null })(input);
}
type PartitionResult = EvidenceBatch & { validation: SourceValidation; metadataValidations?: MetadataValidation[] };
const iso = (time: number) => new Date(time).toISOString();
const identity = (items: MetadataIdentity[]) => evidenceDigest(items);
const cachedMetadata = (record: Record | null) => (record?.metadataValidations ?? []).map((m) => ({ ...m, method: m.errorCode ? "failed" as const : "cache" as const, chargedUnits: 0 }));
function metadataReceipt(model: MetadataIdentity["model"], result: MetadataResult): MetadataValidation {
  return { model, method: result.method, checkedAt: iso(result.checkedAt), identity: result.identity, validUntil: result.validUntil ? iso(result.validUntil) : null,
    retryAt: result.retryAt ? iso(result.retryAt) : null, errorCode: result.errorCode, requestKind: "metadata", chargedUnits: result.chargedUnits };
}
const reuseUntil = (record: Record) => record.errorCode ? record.retryAt : Math.min(record.validUntil, record.coverageUntil ?? record.validUntil);
function fetchedAt(record: Record | null): number | null { return record?.series.length ? Math.min(...record.series.map((s) => Date.parse(s.fetchedAt))) : null; }
function coverageEnd(series: EvidenceSeries[], request: EvidenceRequestIdentity): number | null {
  const coverage = evidenceCoverage(series, request.range);
  if (!coverage.length || coverage.some((s) => s.ranges.length === 0)) return null;
  return Math.min(...coverage.map((s) => Date.parse(s.ranges.at(-1)!.end)));
}
function completeCoverage(series: EvidenceSeries[], request: EvidenceRequestIdentity): boolean {
  return series.length > 0 && evidenceCoverage(series, request.range).every((s) => s.ranges.length === 1 && Date.parse(s.ranges[0].start) === Date.parse(request.range.start) && Date.parse(s.ranges[0].end) === Date.parse(request.range.end));
}
function sourceFailure(sourceId: string, request: EvidenceRequestIdentity, code: WeatherRuntimeError) {
  return { sourceId, field: null, pointId: null, range: request.range, code, message: `天气证据：${code}` };
}
function receipt(sourceId: string, partition: string, record: Record | null, method: SourceValidation["method"], now: number, errorCode: WeatherRuntimeError | null, chargedUnits = 0): SourceValidation {
  return { sourceId, partition, method, checkedAt: iso(now), metadataIdentity: record?.metadataIdentity ?? [],
    metadataValidUntil: record?.metadataValidUntil ? iso(record.metadataValidUntil) : null,
    fetchedAt: fetchedAt(record) === null ? null : iso(fetchedAt(record)!), coverageUntil: record?.coverageUntil == null ? null : iso(record.coverageUntil),
    errorCode, retryAt: record?.retryAt ? iso(record.retryAt) : null, requestKind: partition === "met-observer" ? "met" : "weather", chargedUnits };
}
/** Healthy metadata can validate older data. Only failed validation applies the original three-hour limit. */
function reuse(record: Record, request: EvidenceRequestIdentity, now: number, failed: boolean): EvidenceBatch {
  const failures = [...record.failures];
  const series = record.series.map((s) => {
    const expired = now < Date.parse(s.fetchedAt) || now - Date.parse(s.fetchedAt) > MAX_SOURCE_AGE_MS;
    const next = { ...structuredClone(s), checkedAt: iso(now) };
    if (failed) {
      if (expired) {
        next.samples = next.samples.map((sample) => ({ ...sample, value: null, state: "missing", reasonCode: "CACHE_EXPIRED" }));
        failures.push({ ...sourceFailure(s.sourceId, request, "CACHE_EXPIRED"), field: s.field, pointId: s.pointId });
      } else next.samples = next.samples.map((sample) => sample.value === null ? sample : { ...sample, state: "stale", reasonCode: sample.reasonCode ?? "STALE_CACHE" });
      const { id: _id, fetchedAt: _f, checkedAt: _c, ...content } = next;
      next.id = `evidence:${evidenceDigest({ adapter: EVIDENCE_ADAPTER_VERSION, target: request.target, ...content })}`;
    }
    return next;
  });
  return { series, failures };
}
function validRecord(raw: unknown, key: string, p: EvidencePartition, now: number): Record | null {
  const parsed = RuntimeEvidenceRecordSchema.safeParse(raw);
  if (!parsed.success || parsed.data.key !== key || parsed.data.checkedAt > now) return null;
  const record = parsed.data;
  if (!record.series.length) return record;
  if (record.series.length !== p.fields.length * p.request.samplingPlan.points.length) return null;
  const unique = new Set<string>();
  for (const s of record.series) {
    const point = p.request.samplingPlan.points.find((v) => v.id === s.pointId), field = p.fields.find((v) => v.field === s.field && v.pressureHpa === s.pressureHpa);
    const signature = `${s.pointId}/${s.field}/${s.pressureHpa}`;
    if (unique.has(signature) || !point || !field || s.sourceId !== EVIDENCE_PROFILES[p.profile].sourceId || s.model !== EVIDENCE_PROFILES[p.profile].model || s.unit !== field.unit || s.temporalSemantics !== field.temporalSemantics ||
      s.grid.requested.latitude !== point.latitude || s.grid.requested.longitude !== point.longitude || Date.parse(s.fetchedAt) > now || s.runIdentity !== "latest-composite" || s.issuedAt !== null ||
      JSON.stringify(s.samples.map((v) => Date.parse(v.validTime))) !== JSON.stringify(evidenceSampleTimes(p.request.range, field.temporalSemantics.startsWith("preceding-hour")))) return null;
    unique.add(signature);
  }
  return record;
}
function forcedRefreshAt(record: Record): number {
  const original = fetchedAt(record) ?? 0;
  const cutoff = Math.min(...record.metadataIdentity.map((m) => Date.parse(m.availabilityTime) + m.updateIntervalSeconds * 1000 + 70 * 60_000));
  // Once a forced real fetch has happened for an overdue provider, never infer a new run.
  return original >= cutoff ? original + METADATA_VALID_MS : cutoff;
}
function endpoint(profile: EvidencePartition["profile"], config: EvidenceRuntimeConfig) {
  return config.tier === "customer" ? profile === "cams" ? "customerAir" : "customerWeather" : profile === "cams" ? "air" : "weather";
}

export function createWeatherEvidenceService(deps: WeatherEvidenceServiceDependencies = {}) {
  const clock = deps.clock ?? Date.now;
  return async function loadWeatherEvidenceWithValidation(input: WeatherEvidenceRequest): Promise<ValidatedWeatherEvidence> {
    const request = RequestSchema.parse({ target: input.target, range: input.range, samplingPlan: input.samplingPlan, run: input.run });
    request.range = { start: iso(Date.parse(request.range.start)), end: iso(Date.parse(request.range.end)) };
    const started = clock();
    if (!Number.isFinite(started) || started < 0 || input.deadline !== undefined && !Number.isFinite(input.deadline)) throw new Error("INVALID_EVIDENCE_CLOCK");
    if (Date.parse(request.range.end) - Date.parse(request.range.start) > 16 * 86_400_000) throw new Error("EVIDENCE_RANGE_TOO_LARGE");
    if (shanghaiDate(Date.parse(request.range.start)) !== request.target.localDate) throw new Error("EVIDENCE_TARGET_DATE_MISMATCH");
    const config = deps.config ?? readSourceConfig();
    if (config.mode === "fixture") {
      const evidence = await createWeatherEvidenceLoader({ config, clock, fixture: deps.fixture })(input);
      return { evidence, validation: createWeatherValidation(evidence, clock(), [{ ...receipt("fixture", "explicit-fixture", null, deps.fixture ? "fetch" : "failed", clock(), deps.fixture ? null : "EVIDENCE_FIXTURE_NOT_CONFIGURED"), fetchedAt: evidence.series[0]?.fetchedAt ?? null }]) };
    }
    const partitions = productionEvidencePartitions(request), runtimeConfig = deps.runtimeConfig ?? readEvidenceRuntimeConfig();
    const deadline = Math.min(started + EVIDENCE_ASSEMBLY_TIMEOUT_MS, input.deadline ?? Infinity), controller = new AbortController();
    const abort = () => controller.abort();
    input.signal?.addEventListener("abort", abort, { once: true });
    if (input.signal?.aborted || started >= deadline) controller.abort();
    const timer = setTimeout(abort, Math.max(0, deadline - started));
    const unavailable = (partition: string, sourceId: string, code: WeatherRuntimeError, record: Record | null = null): PartitionResult => ({
      ...(record ? reuse(record, request, clock(), true) : { series: [], failures: [] }),
      failures: [...(record ? reuse(record, request, clock(), true).failures : []), sourceFailure(sourceId, request, code)],
      validation: receipt(sourceId, partition, record, "failed", clock(), code),
      metadataValidations: cachedMetadata(record),
    });
    try {
      const runtimeStore = deps.runtimeStore;
      if (!runtimeStore) {
        const results = [...partitions.map((p) => unavailable(p.id, EVIDENCE_PROFILES[p.profile].sourceId, "PERSISTENCE_UNAVAILABLE")), unavailable("met-observer", "met-norway", "PERSISTENCE_UNAVAILABLE")];
        return assemble(request, results, clock());
      }
      const network: RuntimeNetwork = { store: runtimeStore, config: runtimeConfig, clock, signal: controller.signal, deadline, fetcher: deps.fetcher };
      const metadata = new Map<string, Promise<MetadataResult>>();
      const loadPartition = async (p: EvidencePartition): Promise<PartitionResult> => {
        const sourceId = EVIDENCE_PROFILES[p.profile].sourceId, key = partitionCacheKey(p, runtimeConfig.accountBucket);
        let lease: WeatherLease | undefined, record: Record | null = null;
        try {
          if (!(p.profile === "gfs" ? config.enabled.weather : p.profile === "cams" ? config.enabled.air : config.sunsetEnabled)) return unavailable(p.id, sourceId, "SOURCE_DISABLED");
          while (!controller.signal.aborted && clock() < deadline) {
            record = validRecord(await runtimeStore.get(key), key, p, clock());
            if (record && clock() < reuseUntil(record)) return {
              ...reuse(record, request, clock(), !!record.errorCode), failures: [...reuse(record, request, clock(), !!record.errorCode).failures, ...(record.errorCode ? [sourceFailure(sourceId, request, record.errorCode)] : [])],
              validation: receipt(sourceId, p.id, record, record.errorCode ? "failed" : "cache", clock(), record.errorCode ?? (!completeCoverage(record.series, request) ? "COVERAGE_INCOMPLETE" : null)), metadataValidations: cachedMetadata(record),
            };
            const claim = await runtimeStore.claim(key, clock(), Math.max(1, Math.min(60_000, deadline - clock())));
            if (!("lease" in claim)) { await waitForRuntime(controller.signal); continue; }
            lease = claim.lease;
            record = validRecord(claim.record, key, p, clock());
            if (record && clock() < reuseUntil(record)) { await runtimeStore.release(lease); lease = undefined; continue; }
            const metas = await Promise.all(p.metadataModels.map((model) => {
              if (!metadata.has(model)) metadata.set(model, loadModelMetadata(model, network));
              return metadata.get(model)!;
            }));
            const metadataHealthy = metas.every((m) => !m.errorCode && m.identity), currentIdentity = metas.flatMap((m) => m.identity ? [m.identity] : []);
            const metadataValidations = metas.map((m, i) => metadataReceipt(p.metadataModels[i], m));
            const metadataUntil = metadataHealthy ? Math.min(...metas.map((m) => m.validUntil)) : 0;
            const ready = metadataHealthy && currentIdentity.every((m) => clock() >= Date.parse(m.availabilityTime) + METADATA_READY_DELAY_MS);
            const same = record && identity(record.metadataIdentity) === identity(currentIdentity);
            const pending = metadataHealthy && !ready;
            const mayReuse = record && !record.errorCode && completeCoverage(record.series, request) && clock() < (record.coverageUntil ?? 0) && clock() < forcedRefreshAt(record) && (same || pending);
            let method: SourceValidation["method"] = "fetch", chargedUnits = 0, next: Record;
            if (metadataHealthy && mayReuse && record) {
              const pendingUntil = pending ? Math.min(...currentIdentity.filter((m) => clock() < Date.parse(m.availabilityTime) + METADATA_READY_DELAY_MS).map((m) => Date.parse(m.availabilityTime) + METADATA_READY_DELAY_MS)) : Infinity;
              next = { ...record, checkedAt: clock(), validUntil: Math.min(metadataUntil, forcedRefreshAt(record), record.coverageUntil!, pendingUntil), metadataValidUntil: metadataUntil, metadataValidations, errorCode: null, retryAt: 0 };
              method = "metadata";
            } else {
              const provider = weatherEvidenceRequest(p.profile, p.request, clock(), p.fields);
              let errorCode: WeatherRuntimeError | null = provider ? null : "OUTSIDE_FORECAST_COVERAGE", retryAt = 0, batch: EvidenceBatch | null = null;
              if (provider && !controller.signal.aborted && clock() < deadline) {
                const result = await meteredEvidenceFetch(network, lease, endpoint(p.profile, runtimeConfig), provider.params, "weather", weatherRequestUnits(provider.params));
                errorCode = result.errorCode; retryAt = result.retryAt; chargedUnits = result.chargedUnits;
                if (result.response?.kind === "data") {
                  batch = parseWeatherEvidence(result.response.body, p.profile, p.request, result.response.fetchedAt, p.fields);
                  if (!batch.series.some((s) => s.samples.some((v) => v.value !== null))) errorCode = "NO_VALID_SAMPLES";
                }
              } else if (controller.signal.aborted) errorCode = cancellationCode(network);
              const usable = batch !== null && !errorCode;
              const series = usable ? batch!.series : record?.series ?? batch?.series ?? [];
              const coverUntil = coverageEnd(series, request), now = clock();
              // A not-yet-ready metadata token was not consumed by this actual forecast response.
              const consumed = ready ? currentIdentity : [];
              const provisional: Record = { version: "weather-runtime-record-v2", key, series, failures: usable ? batch!.failures : [...(record?.failures ?? []), ...(batch?.failures ?? [])],
                checkedAt: now, validUntil: now + METADATA_VALID_MS, retryAt: errorCode ? Math.max(retryAt, now + 15 * 60_000) : 0,
                metadataIdentity: usable ? consumed : record?.metadataIdentity ?? [], metadataValidUntil: usable ? ready ? metadataUntil : 0 : record?.metadataValidUntil ?? 0, metadataValidations,
                coverageUntil: coverUntil, errorCode };
              if (usable) {
                const pendingUntil = pending ? Math.min(...currentIdentity.map((m) => Date.parse(m.availabilityTime) + METADATA_READY_DELAY_MS).filter((v) => v > now)) : Infinity;
                provisional.validUntil = Math.min(now + METADATA_VALID_MS, metadataUntil || now + 15 * 60_000, coverUntil ?? now + 15 * 60_000, pendingUntil, consumed.length ? forcedRefreshAt(provisional) : Infinity);
                if (!completeCoverage(series, request)) {
                  provisional.validUntil = Math.min(provisional.validUntil, now + 15 * 60_000);
                  provisional.failures.push(sourceFailure(sourceId, request, "COVERAGE_INCOMPLETE"));
                }
              }
              next = provisional;
            }
            next = RuntimeEvidenceRecordSchema.parse(next);
            if (!await runtimeStore.finish(lease, next, clock())) {
              const lost = unavailable(p.id, sourceId, controller.signal.aborted ? cancellationCode(network) : "LEASE_LOST", record);
              return { ...lost, metadataValidations, validation: { ...lost.validation, chargedUnits } };
            }
            lease = undefined;
            const batch = reuse(next, request, clock(), !!next.errorCode);
            const incomplete = !completeCoverage(next.series, request);
            return { ...batch, failures: [...batch.failures, ...(next.errorCode ? [sourceFailure(sourceId, request, next.errorCode)] : [])], metadataValidations,
              validation: receipt(sourceId, p.id, next, next.errorCode ? "failed" : method, clock(), next.errorCode ?? (incomplete ? "COVERAGE_INCOMPLETE" : null), chargedUnits) };
          }
          return unavailable(p.id, sourceId, cancellationCode(network), record);
        } catch { return unavailable(p.id, sourceId, controller.signal.aborted ? cancellationCode(network) : "PERSISTENCE_FAILED", record); }
        finally { if (lease) await runtimeStore.release(lease).catch(() => undefined); }
      };
      const loadMet = async (): Promise<PartitionResult> => {
        const key = `weather-runtime-v2:${evidenceDigest({ policy: PRODUCTION_EVIDENCE_POLICY, partition: "met-observer", target: request.target, range: request.range })}`;
        let lease: WeatherLease | undefined, record: Record | null = null;
        try {
          if (!config.enabled.crosscheck) return unavailable("met-observer", "met-norway", "SOURCE_DISABLED");
          if (!config.metUserAgent) return unavailable("met-observer", "met-norway", "MET_IDENTITY_REQUIRED");
          if (!deps.hourlyStore) return unavailable("met-observer", "met-norway", "CACHE_UNAVAILABLE");
          while (!controller.signal.aborted && clock() < deadline) {
            const parsed = RuntimeEvidenceRecordSchema.safeParse(await runtimeStore.get(key)); record = parsed.success && parsed.data.key === key ? parsed.data : null;
            if (record && clock() < reuseUntil(record)) {
              const reused = reuse(record, request, clock(), !!record.errorCode);
              return { ...reused, failures: [...reused.failures, ...(record.errorCode ? [sourceFailure("met-norway", request, record.errorCode)] : [])],
                validation: receipt("met-norway", "met-observer", record, record.errorCode ? "failed" : "cache", clock(), record.errorCode ?? (!completeCoverage(record.series, request) ? "COVERAGE_INCOMPLETE" : null)) };
            }
            const claimed = await runtimeStore.claim(key, clock(), Math.max(1, Math.min(10_000, deadline - clock())));
            if (!("lease" in claimed)) { await waitForRuntime(controller.signal); continue; }
            lease = claimed.lease;
            const loaded = await loadHourlySource("crosscheck", request.target, { config, store: deps.hourlyStore, clock, fetchers: deps.metFetcher ? { crosscheck: deps.metFetcher } : undefined }, { clock, started, signal: controller.signal, requestId: "weather-evidence-runtime" });
            const batch = metSnapshotEvidence(loaded.snapshot, request, loaded.checkedAt), now = clock();
            const sourceError = WeatherRuntimeErrorSchema.safeParse(loaded.snapshot.notes.at(-1));
            const hasValues = batch.series.some((s) => s.samples.some((v) => v.value !== null));
            const hasStale = batch.series.some((s) => s.samples.some((v) => v.state === "stale"));
            let errorCode: WeatherRuntimeError | null = null;
            if (controller.signal.aborted) errorCode = cancellationCode(network);
            else if (!hasValues || hasStale) errorCode = sourceError.success ? sourceError.data : !hasValues ? "NO_VALID_SAMPLES" : "HTTP_ERROR";
            if (!errorCode && !completeCoverage(batch.series, request)) batch.failures.push(sourceFailure("met-norway", request, "COVERAGE_INCOMPLETE"));
            const next = RuntimeEvidenceRecordSchema.parse({ version: "weather-runtime-record-v2", key, ...batch,
              series: errorCode && record ? record.series : batch.series, checkedAt: now, validUntil: now + 15 * 60_000, retryAt: errorCode ? now + 15 * 60_000 : 0,
              metadataIdentity: [], metadataValidUntil: 0, metadataValidations: [], coverageUntil: coverageEnd(batch.series, request), errorCode });
            if (!await runtimeStore.finish(lease, next, clock())) return unavailable("met-observer", "met-norway", "LEASE_LOST", record);
            lease = undefined;
            const reused = reuse(next, request, clock(), !!errorCode);
            return { ...reused, failures: [...reused.failures, ...(errorCode ? [sourceFailure("met-norway", request, errorCode)] : [])], validation: receipt("met-norway", "met-observer", next, errorCode ? "failed" : "fetch", clock(), errorCode ?? (!completeCoverage(next.series, request) ? "COVERAGE_INCOMPLETE" : null)) };
          }
          return unavailable("met-observer", "met-norway", cancellationCode(network), record);
        } catch { return unavailable("met-observer", "met-norway", controller.signal.aborted ? cancellationCode(network) : "PERSISTENCE_FAILED", record); }
        finally { if (lease) await runtimeStore.release(lease).catch(() => undefined); }
      };
      return assemble(request, await Promise.all([...partitions.map(loadPartition), loadMet()]), clock());
    } finally { clearTimeout(timer); input.signal?.removeEventListener("abort", abort); }
  };
}
function assemble(request: EvidenceRequestIdentity, results: PartitionResult[], now: number): ValidatedWeatherEvidence {
  const series = results.flatMap((b) => b.series), body = { schemaVersion: WEATHER_EVIDENCE_VERSION, target: request.target, requestedRange: request.range, samplingPlan: request.samplingPlan,
    series, actualCoverage: evidenceCoverage(series, request.range), comparisons: compareEvidenceSeries(series, evidenceDigest), failures: results.flatMap((b) => b.failures) };
  const evidence = WeatherEvidenceSchema.parse({ ...body, id: weatherEvidenceId(body) });
  const metadata = new Map<string, MetadataValidation>();
  for (const item of results.flatMap((r) => r.metadataValidations ?? [])) {
    const prior = metadata.get(item.model);
    if (!prior || Date.parse(item.checkedAt) > Date.parse(prior.checkedAt) || item.checkedAt === prior.checkedAt && item.chargedUnits > prior.chargedUnits) metadata.set(item.model, item);
  }
  return { evidence, validation: createWeatherValidation(evidence, now, results.map((p) => p.validation), [...metadata.values()]) };
}
