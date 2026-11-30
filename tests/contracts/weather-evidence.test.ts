import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { WeatherEvidenceSchema, EvidenceSeriesSchema, SamplingPlanSchema } from "../../src/domain/schemas/evidence";
import { metSnapshotEvidence } from "../../src/server/source-loader/evidence-met";
import { compareEvidenceSeries, evidenceCoverage } from "../../src/domain/normalization/evidence";
import { evidenceCacheKey, evidenceDigest, weatherEvidenceId } from "../../src/server/cache/evidence-key";
import { EvidenceRecordSchema, type WeatherEvidenceStore } from "../../src/server/cache/evidence-store";
import { INITIAL_PRESSURE_LEVELS_HPA, evidenceFields, evidenceNativeStepSeconds, type EvidenceProfile } from "../../src/server/providers/weather-evidence/fields";
import { parseWeatherEvidence } from "../../src/server/providers/weather-evidence/adapter";
import { weatherEvidenceRequest } from "../../src/server/providers/weather-evidence/request";
import { createWeatherEvidenceLoader, type WeatherEvidenceRequest } from "../../src/server/source-loader/evidence";
import { readSourceConfig } from "../../src/server/source-loader/config";
import { parseMet } from "../../src/server/providers/met-norway";
import { fetchEvidenceSource, fetchSource } from "../../src/server/providers/shared/http";
import { SOURCE_TARGET, FETCHED_AT, metFixture } from "../fixtures/weather-sources";

const start = Date.parse("2026-10-23T00:00:00+08:00");
const request: WeatherEvidenceRequest = {
  target: { ...SOURCE_TARGET, localDate: "2026-10-23" }, range: { start: new Date(start).toISOString(), end: new Date(start + 3 * 3_600_000).toISOString() },
  samplingPlan: { id: "test", version: "1", points: [{ id: "local", latitude: SOURCE_TARGET.latitude, longitude: SOURCE_TARGET.longitude }], pressureLevelsHpa: [...INITIAL_PRESSURE_LEVELS_HPA] },
  run: { kind: "latest-composite" },
};
const config = readSourceConfig({ NODE_ENV: "test", HIKARI_MET_ENABLED: "false" });
function raw(profile: EvidenceProfile = "gfs", pointIndex = 0) {
  const fields = evidenceFields(profile, request.samplingPlan.pressureLevelsHpa);
  return { latitude: request.target.latitude, longitude: request.target.longitude, utc_offset_seconds: 28800, location_id: pointIndex, elevation: 100,
    hourly_units: Object.fromEntries([["time", "unixtime"], ...fields.map((f) => [f.upstream, f.unit === "W/m2" ? "W/m²" : profile === "cams" && f.field === "aerosolOpticalDepth550" ? "" : f.unit])]),
    hourly: Object.fromEntries([["time", Array.from({ length: 4 }, (_, i) => start / 1000 + i * 3600)], ...fields.map((f) => [f.upstream, [20, 21, 22, 23]])]) as Record<string, unknown>,
  };
}
function memory() {
  const records = new Map<string, unknown>();
  const store: WeatherEvidenceStore = { get: vi.fn(async (key) => records.get(key) ?? null), set: vi.fn(async (key, record) => { records.set(key, structuredClone(record)); }) };
  return { store, records };
}
function fetcher() {
  return vi.fn<typeof fetch>(async (url) => {
    const parsed = new URL(String(url));
    const profile: EvidenceProfile = parsed.hostname.startsWith("air-") ? "cams" : parsed.searchParams.get("models") === "ecmwf_ifs" ? "ecmwf" : "gfs";
    return new Response(JSON.stringify(raw(profile)));
  });
}
afterEach(() => vi.useRealTimers());
describe("enhanced weather evidence (synthetic regression, not live coverage)", () => {
  it.each([3, 6])("preserves %ih statistics across midnight and partial requested coverage", (hours) => {
    for (const temporalSemantics of ["interval-mean", "interval-sum"] as const) {
      const original = parseWeatherEvidence(raw(), "gfs", request, FETCHED_AT).series.find((s) => s.field === "shortwaveRadiation")!;
      const range = { start: new Date(start - 3600000).toISOString(), end: new Date(start + (hours - 1) * 3600000).toISOString() };
      const series = EvidenceSeriesSchema.parse({ ...original, temporalSemantics, nativeStepSeconds: null, outputStepSeconds: 10800,
        samples: [{ ...original.samples[0], validTime: range.end, validRange: range, value: 71.25 }] });
      const before = structuredClone(series);
      expect(evidenceCoverage([series], request.range)).toEqual([{ evidenceId: series.id, ranges: [{ start: request.range.start,
        end: new Date(Math.min(Date.parse(range.end), Date.parse(request.range.end))).toISOString() }] }]);
      expect(series).toEqual(before);
      expect(series).toMatchObject({ unit: original.unit, rawUnit: original.rawUnit, sourceId: original.sourceId, samples: [{ value: 71.25, validRange: range }] });
      expect(EvidenceSeriesSchema.safeParse({ ...series, samples: [{ ...series.samples[0], validRange: null }] }).success).toBe(false);
      expect(EvidenceSeriesSchema.safeParse({ ...series, samples: [{ ...series.samples[0], validTime: range.start }] }).success).toBe(false);
    }
  });
  it("unions overlapping coverage without filling missing gaps or changing original support", () => {
    const series = parseWeatherEvidence(raw(), "gfs", request, FETCHED_AT).series[0];
    series.temporalSemantics = "interval-sum";
    series.samples = [[-1, 1], [-1, 2]].map(([a, b]) => ({ validTime: new Date(start + b * 3600000).toISOString(),
      validRange: { start: new Date(start + a * 3600000).toISOString(), end: new Date(start + b * 3600000).toISOString() }, value: 1, state: "ok", reasonCode: null }));
    expect(evidenceCoverage([series], request.range)[0].ranges).toEqual([{ start: request.range.start, end: new Date(start + 2 * 3600000).toISOString() }]);
  });
  it.each(["interval-mean", "interval-sum"] as const)("compares only matching actual %s support and leaves uncalibrated divergence unknown", (temporalSemantics) => {
    const a = parseWeatherEvidence(raw(), "gfs", request, FETCHED_AT).series.find((s) => s.field === (temporalSemantics === "interval-sum" ? "precipitation" : "shortwaveRadiation"))!;
    a.temporalSemantics = temporalSemantics;
    a.samples = [{ ...a.samples[0], value: 2, validTime: request.range.end, validRange: request.range }];
    const b = structuredClone(a); b.id += "-other"; b.sourceId = "other"; b.samples[0].value = 32;
    const comparison = compareEvidenceSeries([a, b], evidenceDigest);
    expect(comparison).toHaveLength(1);
    expect(comparison[0]).toMatchObject({ difference: 30, validRange: request.range, validTime: request.range.end, threshold: null, diverged: null });
    const e = { schemaVersion: "weather-evidence-v1" as const, target: request.target, requestedRange: request.range, samplingPlan: request.samplingPlan,
      series: [a, b], comparisons: comparison, actualCoverage: evidenceCoverage([a, b], request.range), failures: [] };
    expect(WeatherEvidenceSchema.safeParse({ ...e, id: weatherEvidenceId(e) }).success).toBe(true);
    const initialId = weatherEvidenceId(e);
    b.samples[0].validRange!.start = new Date(start + 3600000).toISOString();
    expect(compareEvidenceSeries([a, b], evidenceDigest)).toEqual([]);
    expect(weatherEvidenceId(e)).not.toBe(initialId);
    b.samples[0].validRange!.start = new Date(start - 3600000).toISOString();
    b.samples[0].validRange!.end = new Date(start + 2 * 3600000).toISOString(); b.samples[0].validTime = b.samples[0].validRange!.end;
    expect(compareEvidenceSeries([a, b], evidenceDigest)).toEqual([]);
    b.samples[0].validRange = request.range; b.samples[0].validTime = request.range.end; b.unit = "different";
    expect(compareEvidenceSeries([a, b], evidenceDigest)).toEqual([]);
  });
  it("keeps hourly comparisons compatible while matching generic one-hour statistics by support", () => {
    const original = parseWeatherEvidence(raw(), "gfs", request, FETCHED_AT).series;
    const a = original.find((s) => s.field === "precipitation")!, b = structuredClone(a);
    b.id += "-other"; b.sourceId = "other"; b.temporalSemantics = "interval-sum";
    a.samples.forEach((s) => { s.value = 0; }); b.samples.forEach((s) => { s.value = 2; });
    expect(compareEvidenceSeries([a, b], evidenceDigest).every((c) => c.diverged === true && c.threshold === 0.9)).toBe(true);
    b.temporalSemantics = "interval-mean";
    expect(compareEvidenceSeries([a, b], evidenceDigest)).toEqual([]);
    const radiation = original.find((s) => s.field === "shortwaveRadiation")!, otherRadiation = structuredClone(radiation);
    otherRadiation.id += "-other"; otherRadiation.sourceId = "other";
    expect(compareEvidenceSeries([radiation, otherRadiation], evidenceDigest)).toEqual([]);
  });
  it("loads all 12 pressure pairs, four radiations, AOD and existing weather through the normal loader", async () => {
    const { store } = memory();
    const result = await createWeatherEvidenceLoader({ store, config, fetcher: fetcher(), clock: () => FETCHED_AT })(request);
    expect(WeatherEvidenceSchema.safeParse(result).success).toBe(true);
    expect(result.series.filter((s) => s.pressureHpa !== null)).toHaveLength(24);
    expect(result.series.filter((s) => s.temporalSemantics === "preceding-hour-mean")).toHaveLength(4);
    const aod = result.series.find((s) => s.field === "aerosolOpticalDepth550")!;
    expect(aod).toMatchObject({ unit: "1", rawUnit: "", nativeStepSeconds: 10800, outputStepSeconds: 3600, issuedAt: null, runIdentity: "latest-composite" });
    expect(aod.samples[0].value).toBe(20);
    expect(result.series.find((s) => s.field === "temperature")!.samples[0].value).toBe(20);
    expect(store.set).toHaveBeenCalledTimes(3);
    expect(result.comparisons.some((c) => c.independent)).toBe(true);
  });
  it("aligns absolute times and preceding-hour intervals across Shanghai midnight", () => {
    const batch = parseWeatherEvidence(raw(), "gfs", request, FETCHED_AT);
    const radiation = batch.series.find((s) => s.field === "shortwaveRadiation")!;
    expect(radiation.samples[0]).toMatchObject({ validTime: new Date(start + 3_600_000).toISOString(), value: 21,
      validRange: { start: new Date(start).toISOString(), end: new Date(start + 3_600_000).toISOString() } });
    expect(batch.series.find((s) => s.field === "cloudCoverPressure")!.samples[0].validTime).toBe("2026-10-22T16:00:00.000Z");
  });
  it.each(["unsorted", "duplicate", "misaligned", "unit", "missing-layer", "wrong-offset"])("isolates invalid field/point evidence: %s", (problem) => {
    const body = raw();
    if (problem === "unsorted") body.hourly.time = [start / 1000 + 3600, start / 1000, start / 1000 + 7200, start / 1000 + 10800];
    if (problem === "duplicate") body.hourly.time = Array(4).fill(start / 1000);
    if (problem === "misaligned") body.hourly.cloud_cover_850hPa = [20];
    if (problem === "unit") body.hourly_units.cloud_cover_850hPa = "fraction";
    if (problem === "missing-layer") delete body.hourly.cloud_cover_850hPa;
    if (problem === "wrong-offset") body.utc_offset_seconds = 0;
    const batch = parseWeatherEvidence(body, "gfs", request, FETCHED_AT);
    expect(batch.series.find((s) => s.field === "cloudCoverPressure" && s.pressureHpa === 850)!.samples.every((s) => s.value === null)).toBe(true);
    if (["misaligned", "unit", "missing-layer"].includes(problem)) expect(batch.series.find((s) => s.field === "geopotentialHeight" && s.pressureHpa === 850)!.samples[0].value).toBe(20);
    expect(batch.failures.length).toBeGreaterThan(0);
  });
  it("retains missing native grid and response coordinates separately, and permits negative below-ground heights", () => {
    const body = raw(); body.hourly.geopotential_height_1000hPa = [-25, -20, -15, -10];
    const series = parseWeatherEvidence(body, "gfs", request, FETCHED_AT).series;
    expect(series[0].grid).toMatchObject({ nativeCell: null, nativeCellStatus: "unavailable", responseReference: { latitude: body.latitude, longitude: body.longitude } });
    expect(series.find((s) => s.field === "geopotentialHeight")!.samples[0]).toMatchObject({ value: -25, reasonCode: "BELOW_GROUND_PRESSURE_LEVEL" });
    delete (body as Partial<typeof body>).latitude;
    const missingReference = parseWeatherEvidence(body, "gfs", request, FETCHED_AT);
    expect(missingReference.series[0].grid.responseReference).toBeNull();
    expect(missingReference.series.every((s) => s.samples.every((sample) => sample.value === null && sample.reasonCode === "RESPONSE_REFERENCE_MISSING"))).toBe(true);
    expect(missingReference.failures.some((failure) => failure.code === "RESPONSE_REFERENCE_MISSING")).toBe(true);
  });
  it("rejects far-away reference coordinates while preserving them for traceability", () => {
    const body = raw(); body.latitude = 20; body.longitude = 100;
    const batch = parseWeatherEvidence(body, "gfs", request, FETCHED_AT);
    expect(batch.series.every((s) => s.samples.every((sample) => sample.value === null && sample.reasonCode === "RESPONSE_REFERENCE_OUT_OF_RANGE"))).toBe(true);
    expect(batch.series[0].grid).toMatchObject({ nativeCell: null, responseReference: { latitude: 20, longitude: 100 } });
    expect(batch.failures.some((failure) => failure.code === "RESPONSE_REFERENCE_OUT_OF_RANGE")).toBe(true);
  });
  it("rejects swapped two-point responses even when both fall within coarse-grid distance bounds", () => {
    const a = request.samplingPlan.points[0], b = { ...a, id: "east", longitude: a.longitude + 0.3 };
    const two = { ...request, samplingPlan: { ...request.samplingPlan, points: [a, b] } };
    // Plausible ordinal IDs alone cannot establish correct spatial association.
    const first = { ...raw(), latitude: b.latitude, longitude: b.longitude };
    const second = { ...raw("gfs", 1), latitude: a.latitude, longitude: a.longitude };
    const batch = parseWeatherEvidence([first, second], "gfs", two, FETCHED_AT);
    expect(batch.series.every((s) => s.samples.every((sample) => sample.value === null && sample.reasonCode === "RESPONSE_POINT_MISMATCH"))).toBe(true);
    expect(new Set(batch.failures.map((failure) => failure.pointId))).toEqual(new Set([a.id, b.id]));
  });
  it("allows shared coarse-cell references and ordinary nearest-grid offsets", () => {
    const a = request.samplingPlan.points[0], b = { ...a, id: "east", longitude: a.longitude + 0.1 };
    const two = { ...request, samplingPlan: { ...request.samplingPlan, points: [a, b] } };
    const reference = { latitude: a.latitude + 0.05, longitude: a.longitude + 0.05 };
    const batch = parseWeatherEvidence([{ ...raw(), ...reference }, { ...raw("gfs", 1), ...reference }], "gfs", two, FETCHED_AT);
    expect(batch.failures).toHaveLength(0);
    expect(batch.series.filter((s) => s.field === "temperature").every((s) => s.samples[0].value === 20)).toBe(true);
  });
  it("uses each provider's actual native-span rules and preserves seamless sub-model uncertainty", () => {
    const run = { kind: "exact-run" as const, issuedAt: "2026-10-23T00:00:00Z" };
    const range = (first: number, last: number) => ({ start: new Date(Date.parse(run.issuedAt) + first * 3_600_000).toISOString(), end: new Date(Date.parse(run.issuedAt) + last * 3_600_000).toISOString() });
    expect(evidenceNativeStepSeconds("ecmwf", range(12, 15), run)).toBe(3600);
    expect(evidenceNativeStepSeconds("ecmwf", range(96, 99), run)).toBe(10800);
    expect(evidenceNativeStepSeconds("ecmwf", range(150, 153), run)).toBe(21600);
    expect(evidenceNativeStepSeconds("ecmwf", range(89, 92), run)).toBeNull();
    expect(evidenceNativeStepSeconds("ecmwf", range(143, 146), run)).toBeNull();
    expect(evidenceNativeStepSeconds("ecmwf", range(12, 15), { kind: "latest-composite" })).toBeNull();
    expect(evidenceNativeStepSeconds("gfs", range(12, 15), run)).toBeNull();
    const gfs = parseWeatherEvidence(raw(), "gfs", { ...request, run }, FETCHED_AT).series;
    expect(gfs.every((s) => s.model === "gfs_seamless" && s.nativeStepSeconds === null)).toBe(true);
    expect(gfs[0].notes.join(" ")).toContain("地面约0.11°、压力场0.25°");
    const ifs = parseWeatherEvidence(raw("ecmwf"), "ecmwf", { ...request, run, range: range(96, 99) }, FETCHED_AT).series;
    expect(ifs.every((s) => s.nativeStepSeconds === 10800 && s.outputStepSeconds === 3600)).toBe(true);
  });
  it("compares GFS preceding-hour and MET following-hour rain by the same actual interval", () => {
    const body = raw(); body.hourly.precipitation = [5, 2, 3, 4];
    const gfs = parseWeatherEvidence(body, "gfs", request, FETCHED_AT).series.find((s) => s.field === "precipitation")!;
    const met = metSnapshotEvidence(parseMet(metFixture(), request.target, FETCHED_AT), request).series.find((s) => s.field === "precipitation")!;
    const comparisons = compareEvidenceSeries([gfs, met], evidenceDigest);
    expect(comparisons).toHaveLength(3);
    expect(comparisons[0]).toMatchObject({ evidenceIds: [gfs.id, met.id], validTime: new Date(start + 3_600_000).toISOString(),
      validRange: { start: new Date(start).toISOString(), end: new Date(start + 3_600_000).toISOString() }, difference: 2, diverged: true });
    expect(gfs.samples[0].validTime).toBe(new Date(start + 3_600_000).toISOString());
    expect(met.samples[0].validTime).toBe(new Date(start).toISOString());
    expect(gfs.temporalSemantics).toBe("preceding-hour-sum"); expect(met.temporalSemantics).toBe("following-hour-sum");
    // Same timestamp denotes different physical hours here and must not be compared.
    expect(compareEvidenceSeries([{ ...gfs, samples: [gfs.samples[0]] }, { ...met, samples: [met.samples[1]] }], evidenceDigest)).toHaveLength(0);
    const offsetMet = structuredClone(met);
    offsetMet.samples[0].validRange = { start: "2026-10-23T00:00:00+08:00", end: "2026-10-23T01:00:00+08:00" };
    expect(compareEvidenceSeries([gfs, offsetMet], evidenceDigest)[0].difference).toBe(2);
  });
  it("does not convert empty units outside AOD, and preserves partial API holes as null", () => {
    const body = raw("cams"); body.hourly_units.pm2_5 = ""; body.hourly.aerosol_optical_depth = [null, 0.5, null, 0.6];
    const series = parseWeatherEvidence(body, "cams", request, FETCHED_AT).series;
    expect(series.find((s) => s.field === "pm25")!.samples.every((s) => s.value === null)).toBe(true);
    expect(series.find((s) => s.field === "aerosolOpticalDepth550")!.samples.map((s) => s.value)).toEqual([null, 0.5, null]);
  });
  it("binds only explicit weather runs; CAMS stays a separately identified composite", () => {
    const exact: WeatherEvidenceRequest = { ...request, run: { kind: "exact-run", issuedAt: "2026-10-23T00:00:00Z" } };
    const gfs = parseWeatherEvidence(raw(), "gfs", exact, FETCHED_AT).series[0];
    expect(gfs).toMatchObject({ issuedAt: "2026-10-23T00:00:00.000Z", runIdentity: "exact-run" });
    expect(weatherEvidenceRequest("gfs", exact)).toMatchObject({ endpoint: "singleRun" });
    expect(weatherEvidenceRequest("gfs", exact).params.get("run")).toBe("2026-10-23T00:00");
    expect(parseWeatherEvidence(raw("cams"), "cams", exact, FETCHED_AT).series[0]).toMatchObject({ issuedAt: null, runIdentity: "latest-composite" });
    expect(EvidenceSeriesSchema.safeParse({ ...gfs, runIdentity: "latest-composite" }).success).toBe(false);
  });
  it("preserves requested UTC00 run coverage rather than assigning it to Shanghai 00", () => {
    const body = raw(); body.hourly.time = [start / 1000 + 8 * 3600, start / 1000 + 9 * 3600, start / 1000 + 10 * 3600, start / 1000 + 11 * 3600];
    expect(parseWeatherEvidence(body, "gfs", request, FETCHED_AT).series[0].samples.every((s) => s.value === null && s.reasonCode === "OUTSIDE_RESPONSE_COVERAGE")).toBe(true);
  });
  it("marks radiation implementation uncertainty and CAMS interpolation explicitly", () => {
    const series = parseWeatherEvidence(raw(), "gfs", request, FETCHED_AT).series;
    expect(series.find((s) => s.field === "diffuseRadiation")!.derivation).toMatchObject({ status: "unresolved" });
    expect(series.find((s) => s.field === "directRadiationHorizontal")!.derivation.references.join(" ")).toContain("6c9a1bfa");
  });
  it("cache hits preserve original fetchedAt and stable identity; only fetch/check time changes do not create a new ID", async () => {
    const { store } = memory(); let now = FETCHED_AT; const fetch = fetcher();
    const load = createWeatherEvidenceLoader({ store, config, fetcher: fetch, clock: () => now });
    const a = await load(request); now += 1000; const b = await load(request);
    expect(fetch).toHaveBeenCalledTimes(3); expect(b.id).toBe(a.id); expect(b.series[0].fetchedAt).toBe(a.series[0].fetchedAt);
    now += 16 * 60_000; const c = await load(request);
    expect(fetch).toHaveBeenCalledTimes(6); expect(c.id).toBe(a.id); expect(c.series[0].fetchedAt).not.toBe(a.series[0].fetchedAt);
  });
  it("separates old cache schemas and includes run, fields, points, version and dates in the enhanced key", async () => {
    const key = evidenceCacheKey("gfs", request);
    expect(key.startsWith("weather-evidence-v1:")).toBe(true);
    for (const changed of [
      { ...request, samplingPlan: { ...request.samplingPlan, version: "2" } },
      { ...request, run: { kind: "exact-run" as const, issuedAt: "2026-10-23T00:00:00Z" } },
      { ...request, samplingPlan: { ...request.samplingPlan, pressureLevelsHpa: [850] } },
      { ...request, samplingPlan: { ...request.samplingPlan, points: [{ ...request.samplingPlan.points[0], longitude: 110 }] } },
    ]) expect(evidenceCacheKey("gfs", changed)).not.toBe(key);
    const fetch = fetcher();
    const result = await createWeatherEvidenceLoader({ config, fetcher: fetch, clock: () => FETCHED_AT,
      store: { get: async () => ({ version: "source-record-v1" }), set: async () => undefined } })(request);
    expect(result.failures.some((f) => f.code === "CACHE_INVALID")).toBe(true);
    expect(result.series.length).toBeGreaterThan(0);
    expect(EvidenceRecordSchema.safeParse({ version: "source-record-v1" }).success).toBe(false);
  });
  it("keeps other sources on failure and retains stale state independently from comparisons", async () => {
    const { store } = memory(); let now = FETCHED_AT; const fetch = fetcher();
    const load = createWeatherEvidenceLoader({ store, config, fetcher: fetch, clock: () => now });
    await load(request); now += 16 * 60_000;
    fetch.mockImplementation(async (url) => String(url).includes("models=gfs") ? new Response("failure", { status: 503 }) : new Response(JSON.stringify(raw(String(url).includes("air-") ? "cams" : "ecmwf"))));
    const stale = await load(request);
    expect(stale.series.find((s) => s.sourceId === "open-meteo-gfs")!.samples[0].state).toBe("stale");
    expect(stale.series.find((s) => s.sourceId === "open-meteo-cams")!.samples[0].state).toBe("ok");
    expect(stale.comparisons.length).toBeGreaterThan(0);
    expect(stale.failures.some((f) => f.code === "HTTP_ERROR")).toBe(true);
    now += 3 * 60 * 60_000;
    const expired = await load(request);
    expect(expired.series.find((s) => s.sourceId === "open-meteo-gfs")!.samples.every((s) => s.value === null)).toBe(true);
  });
  it("honors Retry-After without immediate retry", async () => {
    const { store } = memory(); const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response("busy", { status: 429, headers: { "Retry-After": "7200" } }));
    const load = createWeatherEvidenceLoader({ store, config, fetcher: fetch, clock: () => FETCHED_AT });
    await load(request); const b = await load(request);
    expect(fetch).toHaveBeenCalledTimes(3); expect(b.failures.some((f) => f.code === "RETRY_AFTER")).toBe(true);
  });
  it("retains cooldown after old evidence passes its three-hour maximum age", async () => {
    const { store } = memory(); let now = FETCHED_AT; const fetch = fetcher();
    const load = createWeatherEvidenceLoader({ store, config, fetcher: fetch, clock: () => now });
    await load(request); now += 16 * 60_000;
    fetch.mockImplementation(async () => new Response("busy", { status: 429, headers: { "Retry-After": "21600" } }));
    await load(request); expect(fetch).toHaveBeenCalledTimes(6);
    now += 4 * 60 * 60_000; const expired = await load(request);
    expect(fetch).toHaveBeenCalledTimes(6);
    expect(expired.series.every((s) => s.samples.every((sample) => sample.value === null))).toBe(true);
    expect(expired.failures.some((f) => f.code === "RETRY_AFTER")).toBe(true);
  });
  it("shares lineage and cannot treat ECMWF post-processing as independent corroboration", () => {
    const a = parseWeatherEvidence(raw("ecmwf"), "ecmwf", request, FETCHED_AT).series.find((s) => s.field === "cloudTotal")!;
    const b = structuredClone(a); b.id = "met-cloud"; b.sourceId = "met-norway"; b.samples[0].value = 99;
    const comparisons = compareEvidenceSeries([a, b], evidenceDigest);
    expect(comparisons[0]).toMatchObject({ independent: false, commonUpstream: ["ecmwf-ifs"], diverged: true });
  });
  it("uses caller sampling instead of the old 16 points, isolating an invalid point", () => {
    const points = [{ ...request.samplingPlan.points[0] }, { id: "remote", latitude: 30, longitude: 110 }];
    const two = { ...request, samplingPlan: { ...request.samplingPlan, points } };
    const batch = parseWeatherEvidence([raw(), {}], "gfs", two, FETCHED_AT);
    expect(batch.series.find((s) => s.pointId === "local")!.samples[0].value).toBe(20);
    expect(batch.series.filter((s) => s.pointId === "remote").every((s) => s.samples.every((sample) => sample.value === null))).toBe(true);
    expect(weatherEvidenceRequest("gfs", two).params.get("latitude")!.split(",")).toHaveLength(2);
    expect(SamplingPlanSchema.safeParse({ ...two.samplingPlan, points: [points[0], points[0]] }).success).toBe(false);
  });
  it("returns bounded cancellation and propagates AbortSignal to every started transport", async () => {
    const controller = new AbortController(); const signals: AbortSignal[] = [];
    const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => { signals.push(init!.signal as AbortSignal); return new Promise<Response>(() => undefined); });
    const work = createWeatherEvidenceLoader({ config, fetcher: fetch, clock: () => FETCHED_AT })({ ...request, signal: controller.signal });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3)); controller.abort();
    const result = await work;
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(result.failures.filter((f) => f.code === "ABORTED")).toHaveLength(3);
  });
  it("keeps old four-second and enhanced fifteen-second budgets separate", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn<typeof globalThis.fetch>(() => new Promise<Response>(() => undefined));
    const legacy = fetchSource("weather", new URLSearchParams(), { fetcher: fetch });
    const enhanced = fetchEvidenceSource("weather", new URLSearchParams(), { fetcher: fetch });
    let completed = false; enhanced.then(() => { completed = true; });
    await vi.advanceTimersByTimeAsync(4000); expect((await legacy).kind).toBe("failure"); expect(completed).toBe(false);
    await vi.advanceTimersByTimeAsync(11000); expect(await enhanced).toMatchObject({ kind: "failure", code: "TIMEOUT" });
  });
  it("allows caller deadlines to tighten assembly, including already expired deadlines", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn<typeof globalThis.fetch>(() => new Promise<Response>(() => undefined));
    const load = createWeatherEvidenceLoader({ config, fetcher: fetch, clock: () => FETCHED_AT });
    const expired = await load({ ...request, deadline: FETCHED_AT - 1 });
    expect(fetch).not.toHaveBeenCalled(); expect(expired.failures.some((f) => f.code === "DEADLINE_EXCEEDED")).toBe(true);
    const work = load({ ...request, deadline: FETCHED_AT + 1000 }); await vi.advanceTimersByTimeAsync(1000);
    expect((await work).failures.some((f) => f.code === "DEADLINE_EXCEEDED")).toBe(true);
  });
  it("keeps MET cache/identity protection and records its common ECMWF upstream", async () => {
    const metConfig = readSourceConfig({ NODE_ENV: "test", MET_NO_USER_AGENT: "HikariDaily https://github.com/hikari-weather/project" });
    const metFetcher = vi.fn(async () => ({ kind: "snapshot" as const, snapshot: parseMet(metFixture(), request.target, FETCHED_AT), http: { status: 200, expires: null, lastModified: null, retryAfter: null } }));
    const noStore = await createWeatherEvidenceLoader({ config: metConfig, fetcher: fetcher(), metFetcher, clock: () => FETCHED_AT })(request);
    expect(metFetcher).not.toHaveBeenCalled(); expect(noStore.failures.some((f) => f.sourceId === "met-norway" && f.code === "CACHE_UNAVAILABLE")).toBe(true);
    const result = await createWeatherEvidenceLoader({ config: metConfig, fetcher: fetcher(), metFetcher, hourlyStore: { get: async () => null, set: async () => undefined }, clock: () => FETCHED_AT })(request);
    expect(metFetcher).toHaveBeenCalledOnce();
    expect(result.series.find((s) => s.sourceId === "met-norway")!).toMatchObject({ issuedAt: null, runIdentity: "unavailable", upstreamLineage: ["ecmwf-ifs"] });
    expect(result.comparisons.some((c) => c.commonUpstream.includes("ecmwf-ifs") && !c.independent)).toBe(true);
    const exact = await createWeatherEvidenceLoader({ config: metConfig, fetcher: fetcher(), metFetcher,
      hourlyStore: { get: async () => null, set: async () => undefined }, clock: () => FETCHED_AT })(
      {...request, run: {kind:"exact-run", issuedAt:"2026-10-23T00:00:00Z"}});
    expect(metFetcher).toHaveBeenCalledOnce();
    expect(exact.series.some(s => s.sourceId === "met-norway")).toBe(false);
    expect(exact.failures.some(f => f.sourceId === "met-norway")).toBe(false);
  });
  it("bounds forecast dates without inventing coverage or making doomed outside-range requests", async () => {
    const future = { ...request, target: { ...request.target, localDate: "2026-11-15" }, range: { start: "2026-11-15T00:00:00+08:00", end: "2026-11-16T00:00:00+08:00" } };
    const fetch = fetcher(); const result = await createWeatherEvidenceLoader({ config, fetcher: fetch, clock: () => FETCHED_AT })(future);
    expect(fetch).not.toHaveBeenCalled(); expect(result.failures.filter((f) => f.code === "OUTSIDE_FORECAST_COVERAGE")).toHaveLength(3);
    expect(weatherEvidenceRequest("gfs", request).params.has("start_date")).toBe(true);
    const exact = weatherEvidenceRequest("gfs", { ...request, run: { kind: "exact-run", issuedAt: "2026-10-23T00:00:00Z" } });
    expect(exact.params.has("start_date")).toBe(false); expect(exact.params.has("end_date")).toBe(false);
  });
  it("limits concurrent requests to two per provider origin across loader invocations", async () => {
    const active = new Map<string, number>(), peak = new Map<string, number>();
    const fetch = vi.fn<typeof globalThis.fetch>(async (url) => {
      const origin = new URL(String(url)).origin, count = (active.get(origin) ?? 0) + 1;
      active.set(origin, count); peak.set(origin, Math.max(peak.get(origin) ?? 0, count));
      await new Promise((resolve) => setTimeout(resolve, 2));
      active.set(origin, active.get(origin)! - 1);
      return new Response(JSON.stringify(raw(String(url).includes("air-") ? "cams" : new URL(String(url)).searchParams.get("models") === "ecmwf_ifs" ? "ecmwf" : "gfs")));
    });
    const load = createWeatherEvidenceLoader({ config, fetcher: fetch, clock: () => FETCHED_AT });
    await Promise.all([load(request), load(request), load(request)]);
    expect([...peak.values()].every((count) => count <= 2)).toBe(true); expect(fetch).toHaveBeenCalledTimes(9);
  });
  it("fixture mode never falls back to live providers", async () => {
    const fetch = fetcher(); const fixtureConfig = { ...config, mode: "fixture" as const };
    const result = await createWeatherEvidenceLoader({ config: fixtureConfig, fetcher: fetch, clock: () => FETCHED_AT })(request);
    expect(fetch).not.toHaveBeenCalled(); expect(result.failures[0].code).toBe("EVIDENCE_FIXTURE_NOT_CONFIGURED");
  });
});

describe("captured provider responses (2026-11-16, fixed historical evidence)", () => {
  it("retains real 2022 GRIB 3/6-hour means and 3/6/9/12-hour totals without scaling partial-day coverage", async () => {
    const { readFile } = await import("node:fs/promises");
    const fixture = JSON.parse(await readFile(new URL("../fixtures/weather-evidence-intervals.json", import.meta.url), "utf8"));
    expect(fixture.examples).toHaveLength(6);
    for (const example of fixture.examples) {
      const { decoded, coordinate, value } = example;
      const template = parseWeatherEvidence(raw(), "gfs", request, FETCHED_AT).series[0];
      const series = EvidenceSeriesSchema.parse({ ...template, sourceId: "noaa-gfs", provider: "NOAA", dataset: "GFS 0.25 degree GRIB2", model: "gfs-global",
        field: example.index.parameter === "DSWRF" ? "shortwaveRadiation" : "precipitation", unit: decoded.grib.units, rawUnit: decoded.grib.units,
        temporalSemantics: decoded.grib.stepType === "avg" ? "interval-mean" : "interval-sum",
        nativeStepSeconds: null, outputStepSeconds: null, issuedAt: decoded.runTime, runIdentity: "exact-run",
        fetchedAt: example.source.retrievedAt, checkedAt: example.source.retrievedAt,
        grid: { ...template.grid, requested: { latitude: coordinate[0], longitude: coordinate[1] }, responseReference: { latitude: coordinate[0], longitude: coordinate[1] },
          nativeCell: { latitude: coordinate[0], longitude: coordinate[1] }, nativeCellStatus: "verified" },
        attributionUrl: example.source.url, notes: [example.index.indexLine, example.source.sha256, example.extractedInputSha256],
        samples: [{ validTime: decoded.validTime, validRange: { start: decoded.validRange[0], end: decoded.validRange[1] }, value, state: "ok", reasonCode: null }] });
      const croppedDay = { start: "2022-04-02T13:00:00Z", end: "2022-04-02T16:00:00Z" };
      expect(evidenceCoverage([series], croppedDay)[0].ranges).toEqual([{ start: new Date(croppedDay.start).toISOString(),
        end: new Date(Math.min(Date.parse(croppedDay.end), Date.parse(decoded.validTime))).toISOString() }]);
      expect(series.samples[0]).toMatchObject({ value, validTime: decoded.validTime, validRange: { start: decoded.validRange[0], end: decoded.validRange[1] } });
      expect(series.unit).toBe(decoded.grib.units);
      expect(Date.parse(decoded.validTime) - Date.parse(decoded.runTime)).toBe(decoded.grib.endStep * 3600000);
      expect(Date.parse(decoded.validRange[0]) - Date.parse(decoded.runTime)).toBe(decoded.grib.startStep * 3600000);
    }
  });
  it("retains the real GFS/IFS/CAMS units, coverage and explicit origin timestamps", async () => {
    const { readFile } = await import("node:fs/promises");
    const captures = await Promise.all(["gfs", "ecmwf", "cams"].map(async (profile) => ({ profile: profile as EvidenceProfile,
      capture: JSON.parse(await readFile(new URL(`../fixtures/weather-evidence-live/${profile}.json`, import.meta.url), "utf8")) })));
    const liveRequest: WeatherEvidenceRequest = { target: { locationId: "geonames:1800163", localDate: "2026-11-16", latitude: 28.68, longitude: 115.86 },
      range: { start: "2026-11-16T12:00:00Z", end: "2026-11-16T15:00:00Z" }, samplingPlan: { ...request.samplingPlan, points: [{ id: "local", latitude: 28.68, longitude: 115.86 }] },
      run: { kind: "exact-run", issuedAt: "2026-11-16T00:00:00Z" } };
    for (const { profile, capture } of captures) {
      expect(capture.status).toBe(200);
      const batch = parseWeatherEvidence(capture.body, profile, liveRequest, Date.parse(capture.capturedAt));
      batch.series.forEach((s) => expect(EvidenceSeriesSchema.safeParse(s).success).toBe(true));
      if (profile === "gfs") {
        expect(batch.series.filter((s) => s.pressureHpa !== null).every((s) => s.samples.length === 3 && s.samples.every((sample) => sample.value !== null))).toBe(true);
        expect(batch.series.filter((s) => s.temporalSemantics === "preceding-hour-mean").every((s) => s.samples.every((sample) => sample.value !== null))).toBe(true);
        expect(batch.series.find((s) => s.field === "precipitationProbability")!.samples.every((s) => s.value === null)).toBe(true);
        expect(capture.body.hourly.time[0]).toBe(Date.parse("2026-11-16T00:00:00Z") / 1000);
      }
      if (profile === "cams") {
        expect(batch.series.find((s) => s.field === "aerosolOpticalDepth550")!).toMatchObject({ rawUnit: "", unit: "1", issuedAt: null });
      }
    }
  });
});
