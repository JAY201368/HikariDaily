import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { createWeatherEvidenceService, RuntimeEvidenceRecordSchema } from "../../src/server/source-loader/evidence-service";
import { createPlaceWeatherEvidenceLoader, weatherAvailability } from "../../src/server/source-loader/place-evidence";
import { WeatherValidationSchema } from "../../src/server/source-loader/validation";
import { readEvidenceRuntimeConfig, readSourceConfig } from "../../src/server/source-loader/config";
import { productionEvidencePartitions, weatherRequestUnits } from "../../src/server/providers/weather-evidence/partitions";
import { evidenceFields, type EvidenceProfile } from "../../src/server/providers/weather-evidence/fields";
import { weatherEvidenceId } from "../../src/server/cache/evidence-key";
import type { ClaimResult, WeatherRuntimeStore } from "../../src/server/cache/weather-runtime";
import type { WeatherEvidenceRequest } from "../../src/server/source-loader/evidence";
import { createPhysicalSunsetSamplingPlan } from "../../src/domain/photography/sunset-physics";
import { createMemoryMetForecastStore } from "../../src/server/cache/met-forecast-store";
import { sharedJournalFixture } from "../fixtures/shared-journal";
import { projectSharedBriefing } from "../../src/server/briefing-service/shared-projection";
import { parseMet } from "../../src/server/providers/met-norway";
import { metFixture } from "../fixtures/weather-sources";
import type { SourceRecord } from "../../src/server/cache/source-store";

const initial = Date.parse("2026-11-17T00:00:00Z");
const config = readSourceConfig({ NODE_ENV: "test", HIKARI_MET_ENABLED: "false" });
function request(points = 2, levels = [1000, 850, 500]): WeatherEvidenceRequest {
  return { target: { locationId: "geonames:1800163", localDate: "2026-11-17", latitude: 28.68, longitude: 115.86 },
    range: { start: new Date(initial).toISOString(), end: new Date(initial + 12 * 3_600_000).toISOString() }, run: { kind: "latest-composite" },
    samplingPlan: { id: `test-${points}`, version: "runtime-test-v1", points: Array.from({ length: points }, (_, i) => ({ id: i ? `p${i}` : "observer", latitude: 28.68 + i * .001, longitude: 115.86 })), pressureLevelsHpa: levels } };
}
function memory() {
  const entries = new Map<string, { record: unknown; fence: number; owner?: string; until: number }>();
  const requests = new Map<string, { state: string; units: number }>();
  let serial = 0;
  const store: WeatherRuntimeStore = {
    async get(key) { return structuredClone(entries.get(key)?.record ?? null); },
    async claim(key, now, leaseMs): Promise<ClaimResult> {
      let row = entries.get(key); if (!row) { row = { record: null, fence: 0, until: 0 }; entries.set(key, row); }
      if (row.owner && row.until > now) return { busyUntil: row.until, record: structuredClone(row.record) };
      row.owner = `owner-${++serial}`; row.fence++; row.until = now + leaseMs;
      return { lease: { key, owner: row.owner, fence: row.fence, until: row.until }, record: structuredClone(row.record) };
    },
    async finish(lease, record, now) { const row = entries.get(lease.key); if (!row || row.owner !== lease.owner || row.fence !== lease.fence || row.until <= now) return false; row.record = structuredClone(record); row.owner = undefined; return true; },
    async release(lease) { const row = entries.get(lease.key); if (row?.owner === lease.owner && row.fence === lease.fence) row.owner = undefined; },
    async reserve(_lease, input) { const id = `reservation-${++serial}`; requests.set(id, { state: "reserved", units: input.units }); return { reservation: { id, units: input.units, requestKind: input.requestKind } }; },
    async dispatch(lease, reservation, now) { const row = entries.get(lease.key), r = requests.get(reservation.id); if (!r || r.state !== "reserved" || row?.owner !== lease.owner || row.fence !== lease.fence || row.until <= now) return false; r.state = "dispatched"; return true; },
    async settle() {}, async cancel(r) { const row = requests.get(r.id); if (row?.state === "reserved") row.state = "released"; },
  };
  return { store, entries, requests };
}
function upstream(req: WeatherEvidenceRequest, clock: () => number) {
  const calls: URL[] = [];
  const tokens = new Map<string, number>();
  let weatherStatus = 200, metadataStatus = 200, missing = "", coverageHours = 13;
  const fetcher = vi.fn<typeof fetch>(async (input) => {
    const url = new URL(String(input)); calls.push(url);
    if (url.pathname.endsWith("meta.json")) {
      if (metadataStatus !== 200) return new Response("private upstream error", { status: metadataStatus, headers: { "Retry-After": "1200" } });
      const model = url.pathname.split("/")[2], token = tokens.get(model) ?? initial - 40 * 60_000;
      return new Response(JSON.stringify({ last_run_initialisation_time: Math.floor((token - 3_600_000) / 1000), last_run_modification_time: token / 1000 - 60, last_run_availability_time: token / 1000, update_interval_seconds: model === "cams_global" ? 43200 : 21600 }));
    }
    if (weatherStatus !== 200) return new Response("https://secret.invalid/?apikey=never-render", { status: weatherStatus, headers: { "Retry-After": "3600" } });
    const profile: EvidenceProfile = url.hostname.includes("air-quality") ? "cams" : url.searchParams.get("models") === "ecmwf_ifs" ? "ecmwf" : "gfs";
    const fields = evidenceFields(profile, req.samplingPlan.pressureLevelsHpa).filter((f) => url.searchParams.get("hourly")!.split(",").includes(f.upstream));
    const latitudes = url.searchParams.get("latitude")!.split(",").map(Number), longitudes = url.searchParams.get("longitude")!.split(",").map(Number);
    const body = latitudes.map((latitude, i) => ({ latitude, longitude: longitudes[i], elevation: 0, location_id: i, utc_offset_seconds: 28800,
      hourly_units: Object.fromEntries([["time", "unixtime"], ...fields.map((f) => [f.upstream, f.unit === "W/m2" ? "W/m²" : profile === "cams" && f.field === "aerosolOpticalDepth550" ? "" : f.unit])]),
      hourly: Object.fromEntries([["time", Array.from({ length: coverageHours }, (_, h) => Date.parse(req.range.start) / 1000 + h * 3600)], ...fields.filter((f) => f.upstream !== missing).map((f) => [f.upstream, Array.from({ length: coverageHours }, () => f.field === "weatherCode" ? 1 : f.field === "geopotentialHeight" ? 3000 : 20)])]) }));
    expect(clock()).toBeGreaterThanOrEqual(initial);
    return new Response(JSON.stringify(body.length === 1 ? body[0] : body));
  });
  return { fetcher, calls, tokens, setWeatherStatus: (s: number) => { weatherStatus = s; }, setMetadataStatus: (s: number) => { metadataStatus = s; }, setMissing: (f: string) => { missing = f; }, setCoverage: (h: number) => { coverageHours = h; }, weatherCalls: () => calls.filter((c) => !c.pathname.endsWith("meta.json")) };
}
function setup(req = request()) {
  let now = initial;
  const clock = () => now, cache = memory(), provider = upstream(req, clock);
  const service = createWeatherEvidenceService({ clock, config, runtimeStore: cache.store, fetcher: provider.fetcher });
  return { req, clock, setNow: (t: number) => { now = t; }, service, ...cache, ...provider };
}

describe("production weather evidence runtime", () => {
  it.each([[61, [1000, 850, 500]], [209, [1000, 925, 850, 700, 600, 500, 400, 300, 250, 200, 150, 100]]])("partitions all %i points and variable pressure levels with exact actual-request weights", async (count, levels) => {
    const s = setup(request(count, levels));
    const { evidence, validation } = await s.service(s.req), partitions = productionEvidencePartitions(s.req);
    expect(s.weatherCalls()).toHaveLength(5);
    expect(s.calls.filter((c) => c.pathname.endsWith("meta.json"))).toHaveLength(6);
    expect(evidence.series.filter((v) => v.pressureHpa !== null)).toHaveLength(count * levels.length * 2);
    expect(evidence.series.filter((v) => v.field === "aerosolOpticalDepth550")).toHaveLength(count);
    expect(evidence.series.filter((v) => v.pressureHpa === null && v.field !== "aerosolOpticalDepth550").every((v) => v.pointId === "observer")).toBe(true);
    expect(evidence.series.every((v) => v.issuedAt === null && v.runIdentity === "latest-composite")).toBe(true);
    expect(validation.sourceValidations.slice(0, 5).map((v) => v.chargedUnits)).toEqual(partitions.map((p) => p.request.samplingPlan.points.length * Math.max(1, p.fields.length / 10)));
    expect(WeatherValidationSchema.safeParse(validation).success).toBe(true);
    expect(validation.weatherContentIdentity).toBe(evidence.id);
    expect(validation.observedSeriesClocks).toHaveLength(evidence.series.length);
  });
  it("uses actual inclusive dates and fields rather than HTTP batch count", () => {
    const p = new URLSearchParams({ latitude: "1,2", hourly: Array.from({ length: 24 }, (_, i) => `f${i}`).join(","), start_date: "2026-11-01", end_date: "2026-11-15" });
    expect(weatherRequestUnits(p)).toBeCloseTo(2 * 2.4 * 15 / 14);
    p.set("end_date", "2026-11-01"); expect(weatherRequestUnits(p)).toBe(4.8);
  });
  it("reuses cache, then unchanged metadata without changing fetching/run/content identity", async () => {
    const s = setup(); const first = await s.service(s.req);
    s.setNow(initial + 60_000); const cached = await s.service(s.req);
    expect(cached.validation.sourceValidations[0].method).toBe("cache"); expect(s.weatherCalls()).toHaveLength(5);
    s.setNow(initial + 91 * 60_000); const checked = await s.service(s.req);
    expect(checked.validation.sourceValidations.slice(0, 5).every((v) => v.method === "metadata")).toBe(true);
    expect(s.weatherCalls()).toHaveLength(5); expect(checked.evidence.id).toBe(first.evidence.id);
    expect(checked.evidence.series.map((v) => v.fetchedAt)).toEqual(first.evidence.series.map((v) => v.fetchedAt));
    expect(checked.evidence.series[0].checkedAt).toBe(new Date(s.clock()).toISOString());
  });
  it("refreshes exactly GFS pressure and observer groups on a gfs025 revision, after its ten-minute availability delay", async () => {
    const s = setup(); const first = await s.service(s.req);
    s.setNow(initial + 91 * 60_000); s.tokens.set("ncep_gfs025", s.clock() - 5 * 60_000);
    const pending = await s.service(s.req); expect(s.weatherCalls()).toHaveLength(5); expect(pending.evidence.id).toBe(first.evidence.id);
    s.setNow(initial + 97 * 60_000); const next = await s.service(s.req);
    expect(s.weatherCalls()).toHaveLength(7);
    expect(next.validation.sourceValidations.filter((v) => v.method === "fetch").map((v) => v.partition)).toEqual(["gfs-spatial", "gfs-observer"]);
    expect(next.evidence.id).toBe(first.evidence.id); // Actual response unchanged, two clocks excluded.
    expect(next.evidence.series.filter((v) => v.sourceId === "open-meteo-gfs").every((v) => v.fetchedAt === new Date(s.clock()).toISOString())).toBe(true);
  });
  it("forces actual fetch by availability + interval + 70 minutes even if metadata identity stays unchanged", async () => {
    const s = setup(); await s.service(s.req);
    // Old metadata's GFS deadline is initial + 390 minutes; CAMS remains valid longer.
    for (const minutes of [91, 182, 273, 364]) { s.setNow(initial + minutes * 60_000); await s.service(s.req); }
    expect(s.weatherCalls()).toHaveLength(5);
    s.setNow(initial + 391 * 60_000); const forced = await s.service(s.req);
    expect(s.weatherCalls()).toHaveLength(8);
    expect(forced.validation.sourceValidations.filter((v) => v.method === "fetch").map((v) => v.partition)).toEqual(["gfs-spatial", "gfs-observer", "ecmwf-observer"]);
  });
  it("preserves original fetch time on failed weather/metadata, honors Retry-After, expires failed old values after three hours", async () => {
    const s = setup(); const original = await s.service(s.req);
    s.setNow(initial + 91 * 60_000); s.setWeatherStatus(429); s.setMetadataStatus(503);
    const failed = await s.service(s.req);
    expect(failed.validation.sourceValidations[0]).toMatchObject({ method: "failed", errorCode: "RETRY_AFTER", fetchedAt: original.evidence.series[0].fetchedAt, retryAt: new Date(s.clock() + 3_600_000).toISOString() });
    expect(failed.evidence.series.flatMap((v) => v.samples).every((v) => v.value === null || v.state === "stale")).toBe(true);
    const calls = s.calls.length; s.setNow(initial + 100 * 60_000); await s.service(s.req); expect(s.calls).toHaveLength(calls);
    s.setNow(initial + 180 * 60_000); const boundary = await s.service(s.req);
    expect(boundary.evidence.series.some((v) => v.samples.some((sample) => sample.value !== null && sample.state === "stale"))).toBe(true);
    s.setNow(initial + 181 * 60_000); const expired = await s.service(s.req);
    expect(expired.evidence.series.flatMap((v) => v.samples).every((v) => v.value === null)).toBe(true);
    expect(expired.evidence.series[0].fetchedAt).toBe(original.evidence.series[0].fetchedAt);
    expect(JSON.stringify(expired)).not.toContain("secret.invalid"); expect(JSON.stringify(expired)).not.toContain("private upstream error");
  });
  it("keeps partial missing fields and incomplete coverage, with honest availability and a bounded retry", async () => {
    const s = setup(); s.setMissing("cloud_cover_850hPa"); s.setCoverage(3);
    const result = await s.service(s.req);
    expect(result.evidence.series.filter((v) => v.field === "cloudCoverPressure" && v.pressureHpa === 850).every((v) => v.samples.every((x) => x.value === null))).toBe(true);
    expect(result.validation.sourceValidations[0].errorCode).toBe("COVERAGE_INCOMPLETE");
    expect(weatherAvailability(result.evidence).status).toBe("partial");
    s.setNow(initial + 60_000); const cached = await s.service(s.req);
    expect(cached.evidence.id).toBe(result.evidence.id); expect(cached.evidence.failures).toEqual(result.evidence.failures);
    expect(cached.validation.sourceValidations[0]).toMatchObject({ method: "cache", errorCode: "COVERAGE_INCOMPLETE" });
    s.setNow(initial + 16 * 60_000); await s.service(s.req); expect(s.weatherCalls()).toHaveLength(10);
  });
  it("does not send live requests without persistence, or after a pre-dispatch cancellation", async () => {
    const s = setup(), signal = AbortSignal.abort();
    const cancelled = await s.service({ ...s.req, signal });
    expect(s.calls).toHaveLength(0); expect(cancelled.evidence.failures.some((f) => f.code === "ABORTED")).toBe(true);
    const result = await createWeatherEvidenceService({ config, clock: s.clock, fetcher: s.fetcher })(s.req);
    expect(s.calls).toHaveLength(0); expect(result.evidence.failures.every((v) => v.code === "PERSISTENCE_UNAVAILABLE")).toBe(true);
    const deadline = await s.service({ ...s.req, deadline: initial });
    expect(s.calls).toHaveLength(0); expect(deadline.evidence.failures.every((v) => ["DEADLINE_EXCEEDED", "SOURCE_DISABLED"].includes(v.code))).toBe(true);
  });
  it("releases an undispatched reservation when cancellation occurs while reserving", async () => {
    const s = setup(), controller = new AbortController(), original = s.store.reserve;
    s.store.reserve = async (...args) => { const value = await original(...args); controller.abort(); return value; };
    await s.service({ ...s.req, signal: controller.signal });
    expect(s.calls).toHaveLength(0); expect([...s.requests.values()].every((v) => v.state === "released")).toBe(true);
  });
  it("keeps strict receipt identity sensitive to all content except top id and series clocks", async () => {
    const s = setup(), result = await s.service(s.req), changed = structuredClone(result.evidence);
    changed.id = "arbitrary"; changed.series[0].fetchedAt = new Date(initial + 1000).toISOString(); changed.series[0].checkedAt = new Date(initial + 2000).toISOString();
    expect(weatherEvidenceId(changed)).toBe(result.validation.weatherContentIdentity);
    changed.series[0].samples[0].value = 99; expect(weatherEvidenceId(changed)).not.toBe(result.validation.weatherContentIdentity);
    const failureChanged = structuredClone(result.evidence); failureChanged.failures.push({ ...failureChanged.failures[0], code: "CHANGED_FAILURE" });
    expect(weatherEvidenceId(failureChanged)).not.toBe(result.validation.weatherContentIdentity);
    expect(WeatherValidationSchema.safeParse({ ...result.validation, url: "https://secret.invalid" }).success).toBe(false);
  });
  it("retains independent metadata failures and their real charges when weather fetch succeeds", async () => {
    const s = setup(); s.setMetadataStatus(503);
    const result = await s.service(s.req);
    expect(result.validation.sourceValidations.slice(0, 5).every((v) => v.method === "fetch" && v.errorCode === null)).toBe(true);
    expect(result.evidence.series.every((v) => v.samples.every((sample) => sample.state === "ok"))).toBe(true);
    expect(result.validation.metadataValidations).toHaveLength(6);
    expect(result.validation.metadataValidations.every((v) => v.method === "failed" && v.errorCode === "HTTP_ERROR" && v.chargedUnits === 1)).toBe(true);
    s.setNow(initial + 60_000); const cached = await s.service(s.req);
    expect(cached.evidence.id).toBe(result.evidence.id);
    expect(cached.validation.metadataValidations.every((v) => v.method === "failed" && v.errorCode === "HTTP_ERROR" && v.chargedUnits === 0)).toBe(true);
  });
  it("holds metadata leases through slow same-origin queues while preserving the fifteen-second transport limit", async () => {
    vi.useFakeTimers(); vi.setSystemTime(initial);
    try {
      const req = request(), cache = memory(), provider = upstream(req, Date.now);
      const fetcher: typeof fetch = async (...args) => { await new Promise((resolve) => setTimeout(resolve, 11_000)); return provider.fetcher(...args); };
      const work = createWeatherEvidenceService({ clock: Date.now, config, runtimeStore: cache.store, fetcher })(req);
      await vi.runAllTimersAsync(); const result = await work;
      expect(provider.weatherCalls()).toHaveLength(5);
      expect(result.validation.metadataValidations.every((v) => v.errorCode === null)).toBe(true);
      expect(result.validation.sourceValidations.slice(0, 5).every((v) => v.method === "fetch" && v.errorCode === null)).toBe(true);
    } finally { vi.useRealTimers(); }
  });
  it("cancels in-flight transport with a stable receipt and accounts requests already handed to transport", async () => {
    const s = setup(), controller = new AbortController();
    const fetcher: typeof fetch = async (_url, options) => {
      controller.abort();
      return new Promise((_resolve, reject) => { if (options?.signal?.aborted) reject(new Error("private cancelled transport")); else options?.signal?.addEventListener("abort", () => reject(new Error("private cancelled transport")), { once: true }); });
    };
    const result = await createWeatherEvidenceService({ config, clock: s.clock, runtimeStore: s.store, fetcher })({ ...s.req, signal: controller.signal });
    expect([...s.requests.values()].some((r) => r.state === "dispatched")).toBe(true);
    expect(result.validation.metadataValidations.some((v) => v.errorCode === "ABORTED" && v.chargedUnits === 1)).toBe(true);
    expect(result.evidence.failures.some((v) => v.code === "ABORTED")).toBe(true);
    expect(JSON.stringify(result)).not.toContain("private cancelled transport");
  });
  it("bounds real transport stalls at fifteen seconds and the assembly at sixty seconds", async () => {
    vi.useFakeTimers(); vi.setSystemTime(initial);
    try {
      const cache = memory(), startedAt: number[] = [], finishedAt: number[] = [];
      const fetcher: typeof fetch = async (_url, options) => {
        startedAt.push(Date.now());
        return new Promise((_resolve, reject) => { options?.signal?.addEventListener("abort", () => { finishedAt.push(Date.now()); reject(new Error("private stalled transport")); }, { once: true }); });
      };
      const work = createWeatherEvidenceService({ config, clock: Date.now, runtimeStore: cache.store, fetcher })(request());
      await vi.runAllTimersAsync(); const result = await work;
      expect(Date.parse(result.validation.checkedAt) - initial).toBeLessThanOrEqual(60_000);
      expect(result.validation.metadataValidations.some((v) => v.errorCode === "TIMEOUT" && v.chargedUnits === 1)).toBe(true);
      expect(finishedAt.every((t) => startedAt.some((s) => t - s <= 15_000 && t >= s))).toBe(true);
      expect([...cache.requests.values()].filter((v) => v.state === "dispatched").length).toBeGreaterThan(0);
      expect(JSON.stringify(result)).not.toContain("private stalled transport");
    } finally { vi.useRealTimers(); }
  });
  it("uses fixed customer endpoints server-side, with shared tier bucket and offline limits", async () => {
    const s = setup(), runtimeConfig = readEvidenceRuntimeConfig({ HIKARI_OPEN_METEO_TIER: "customer", HIKARI_OPEN_METEO_API_KEY: "offline-secret" });
    const result = await createWeatherEvidenceService({ config, clock: s.clock, runtimeConfig, runtimeStore: s.store, fetcher: s.fetcher })(s.req);
    expect(s.calls.every((u) => u.hostname.startsWith("customer-") && u.searchParams.get("apikey") === "offline-secret")).toBe(true);
    expect(JSON.stringify(result)).not.toContain("offline-secret");
    expect(readEvidenceRuntimeConfig({}).limits).toEqual({ minute: 600, hour: 5000, day: 10000, month: 300000 });
    expect(() => readEvidenceRuntimeConfig({ HIKARI_OPEN_METEO_TIER: "customer" })).toThrow("INVALID_EVIDENCE_RUNTIME_CONFIG");
  });
  it("accepts the sample's empty key for free mode and rejects it for customer mode", () => {
    expect(readEvidenceRuntimeConfig({ HIKARI_OPEN_METEO_API_KEY: "" })).toEqual(readEvidenceRuntimeConfig({}));
    expect(readEvidenceRuntimeConfig({ HIKARI_OPEN_METEO_TIER: "free", HIKARI_OPEN_METEO_API_KEY: "" })).toEqual(readEvidenceRuntimeConfig({}));
    expect(() => readEvidenceRuntimeConfig({ HIKARI_OPEN_METEO_TIER: "customer", HIKARI_OPEN_METEO_API_KEY: "" })).toThrow("INVALID_EVIDENCE_RUNTIME_CONFIG");
  });
  it("keeps explicit fixtures separate and rejects corrupted runtime records", async () => {
    const s = setup(); await s.service(s.req);
    for (const row of s.entries.values()) if (RuntimeEvidenceRecordSchema.safeParse(row.record).success) (row.record as { series: unknown[] }).series = [];
    s.setNow(initial + 91 * 60_000); await s.service(s.req); expect(s.weatherCalls()).toHaveLength(10);
    const result = await createWeatherEvidenceService({ config: { ...config, mode: "fixture" }, clock: s.clock })(s.req);
    expect(result.evidence.failures[0].code).toBe("EVIDENCE_FIXTURE_NOT_CONFIGURED");
  });
  it("place helper imports current defaults and propagates actual validation/availability", async () => {
    const s = setup(), load = vi.fn(async (input: WeatherEvidenceRequest) => s.service(input));
    const result = await createPlaceWeatherEvidenceLoader(load)({ location: s.req.target, range: s.req.range });
    expect(load.mock.calls[0][0].samplingPlan).toEqual(createPhysicalSunsetSamplingPlan({ target: s.req.target, pointId: "observer" }));
    expect(load.mock.calls[0][0].run).toEqual({ kind: "latest-composite" });
    expect(result.checkedAt).toBe(result.validation.checkedAt); expect(result.availability.actualCoverage).toEqual(result.evidence.actualCoverage);
  });
  it.each([10,15])("keeps the %i:00 cold-start briefing ready with honest MET coverage and aligned rain alternatives", async hour => {
    const req = request(), start = initial - 8 * 3_600_000, now = start + hour * 3_600_000;
    req.range = {start:new Date(start).toISOString(),end:new Date(start + 24 * 3_600_000).toISOString()};
    const s = setup(req); s.setNow(now); s.setCoverage(25);
    const config = readSourceConfig({NODE_ENV:"test",MET_NO_USER_AGENT:"HikariDaily https://github.com/hikari-weather/project"});
    const raw = metFixture();
    raw.properties.timeseries = raw.properties.timeseries.slice(hour);
    raw.properties.timeseries.forEach((row,i) => {
      row.time = new Date(now + i * 3_600_000).toISOString();
      row.data.next_1_hours.details.precipitation_amount = i === 0 ? 0 : 7;
    });
    const metStore = createMemoryMetForecastStore();
    const fetcher = vi.fn<typeof fetch>((input,options) => new URL(String(input)).hostname === "api.met.no"
      ? Promise.resolve(Response.json(raw)) : s.fetcher(input,options));
    const service = createWeatherEvidenceService({clock:s.clock,config,runtimeStore:s.store,metStore,fetcher});
    const {evidence,validation} = await service(req);
    const receipt = validation.sourceValidations.at(-1)!;
    expect(receipt).toMatchObject({method:"fetch",errorCode:"MET_NOT_CAPTURED"});
    expect(receipt.missingRanges).toContainEqual({field:"temperature",range:{start:req.range.start,end:new Date(now).toISOString()},code:"MET_NOT_CAPTURED"});
    expect(weatherAvailability(evidence).status).toBe("available");
    const f = sharedJournalFixture({now:new Date(now).toISOString()}), shared = await f.service(f.location.id);
    f.models.sunset.input.pointId = "observer";
    const briefing = () => projectSharedBriefing(f.location,{...f.models,evidence},shared.journal!);
    const data = briefing();
    expect(data.state).toBe("ready");
    expect(data.hours[hour].weather.precipitation).toMatchObject({value:20,state:"conflict",sourceIds:["open-meteo-gfs"],alternatives:[{sourceId:"met-norway",value:0}]});
    expect(data.hours[0].weather.temperature.notes).toContain("该小时未留存 MET 预报");
    expect([...s.entries.values()].filter(v => RuntimeEvidenceRecordSchema.safeParse(v.record).success)).toHaveLength(5);
    evidence.failures.push({sourceId:"met-norway",field:null,pointId:"observer",range:req.range,code:"HTTP_ERROR",message:"MET 请求失败"});
    expect(briefing().state).toBe("partial");
    expect(weatherAvailability(evidence).status).toBe("partial");
    evidence.failures.pop();
    evidence.series = evidence.series.filter(v => v.field !== "pm10");
    expect(briefing().state).toBe("partial");
    expect(weatherAvailability(evidence).status).toBe("partial");
  });
  it("keeps MET observer fields, lineage and clocks through durable cache reuse and failed refresh", async () => {
    const s = setup(), raw = metFixture();
    raw.geometry.coordinates = [s.req.target.longitude, s.req.target.latitude, 40];
    raw.properties.meta.updated_at = new Date(initial - 3_600_000).toISOString();
    raw.properties.timeseries.forEach((t, i) => { t.time = new Date(initial - 8 * 3_600_000 + i * 3_600_000).toISOString(); });
    const metFetcher = vi.fn(async () => ({ kind: "snapshot" as const, snapshot: parseMet(raw, s.req.target, s.clock()), http: { status: 200, expires: null, lastModified: null, retryAfter: null } }));
    const hourly = new Map<string, SourceRecord>();
    const metConfig = readSourceConfig({ NODE_ENV: "test", MET_NO_USER_AGENT: "HikariDaily https://github.com/hikari-weather/project" });
    const load = createWeatherEvidenceService({ config: metConfig, clock: s.clock, runtimeStore: s.store, fetcher: s.fetcher, metFetcher,
      hourlyStore: { get: async (key) => hourly.get(key) ?? null, set: async (key, value) => { hourly.set(key, structuredClone(value)); } } });
    const original = await load(s.req), series = original.evidence.series.filter((v) => v.sourceId === "met-norway");
    expect(series.length).toBeGreaterThan(0); expect(series.every((v) => v.pointId === "observer" && v.issuedAt === null && v.runIdentity === "unavailable" && v.upstreamLineage.includes("ecmwf-ifs"))).toBe(true);
    s.setNow(initial + 60_000); const cached = await load(s.req);
    expect(metFetcher).toHaveBeenCalledOnce(); expect(cached.evidence.id).toBe(original.evidence.id);
    metFetcher.mockRejectedValue(new Error("private MET exception")); s.setNow(initial + 16 * 60_000);
    const failed = await load(s.req); expect(failed.validation.sourceValidations.at(-1)).toMatchObject({ method: "failed", errorCode: "NETWORK_ERROR", fetchedAt: new Date(initial).toISOString() });
    s.setNow(initial + 17 * 60_000); const retained = await load(s.req);
    expect(retained.evidence.id).toBe(failed.evidence.id); expect(retained.evidence.failures).toEqual(failed.evidence.failures);
    expect(JSON.stringify(retained)).not.toContain("private MET exception");
  });
});
