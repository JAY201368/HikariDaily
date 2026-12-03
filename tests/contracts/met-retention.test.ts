import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { HOUR_MS as H } from "../../src/domain/schemas/primitives";
import { shanghaiDate, shanghaiDayBounds } from "../../src/domain/time";
import type { WeatherEvidence } from "../../src/domain/schemas/evidence";
import { compareEvidenceSeries, evidenceCoverage, sampleExpired, seriesExpired } from "../../src/domain/normalization/evidence";
import { normalizeSources } from "../../src/domain/normalization";
import { chooseReading } from "../../src/domain/photography/evidence-sampling";
import { evidenceDigest, weatherEvidenceId } from "../../src/server/cache/evidence-key";
import { createMemoryMetForecastStore, metRequestKey } from "../../src/server/cache/met-forecast-store";
import { loadMetEvidenceRange, loadMetRetainedDay } from "../../src/server/source-loader/met-retention";
import { createWeatherValidation } from "../../src/server/source-loader/validation";
import { reconstructVerifiedWeather, validateReuseContext } from "../../src/server/journal/store/reuse";
import { journalComputationInputs } from "../../src/server/journal/generation/persistence";
import { expireJournalWeather } from "../../src/server/journal/reader/weather-age";
import { generationFixture } from "../fixtures/journal-generation/synthetic";
import { SOURCE_TARGET as target, metFixture } from "../fixtures/weather-sources";

const midnight = shanghaiDayBounds(target.localDate).start;
const iso = (t: number) => new Date(t).toISOString();
const ua = "HikariSynthetic/1.0 https://github.com/hikari-weather/project";
function response(t: number, temperature: number, count = 48) {
  const raw = metFixture(), base = Math.floor(t / H) * H;
  raw.properties.meta.updated_at = iso(t);
  raw.properties.timeseries = Array.from({ length: count }, (_, i) => {
    const row = structuredClone(raw.properties.timeseries[0]);
    row.time = iso(base + i * H);
    row.data.instant.details.air_temperature = temperature;
    row.data.next_1_hours.details.precipitation_amount = temperature / 10;
    return row;
  });
  return raw;
}
function setup() {
  let clock = midnight + 8 * H;
  const store = createMemoryMetForecastStore();
  const fetcher = vi.fn<typeof fetch>();
  const opts = { clock: () => clock, store, signal: new AbortController().signal, userAgent: ua, fetcher };
  const req = {
    target, range: { start: iso(midnight), end: iso(midnight + 24 * H) }, run: { kind: "latest-composite" as const },
    samplingPlan: { id: "observer", version: "test", points: [{ id: "observer", latitude: target.latitude, longitude: target.longitude }], pressureLevelsHpa: [] }
  };
  const day = (localDate = shanghaiDate(clock)) => loadMetRetainedDay({ ...target, localDate }, opts);
  const evidence = async (): Promise<WeatherEvidence> => {
    const { series, failures } = await loadMetEvidenceRange(req, opts);
    const body = {
      target, requestedRange: req.range, samplingPlan: req.samplingPlan, schemaVersion: "weather-evidence-v1" as const, series, failures,
      comparisons: compareEvidenceSeries(series, evidenceDigest), actualCoverage: evidenceCoverage(series, req.range)
    };
    return { ...body, id: weatherEvidenceId(body) };
  };
  return {
    store, day, evidence, fetcher, req, opts, time: (t: number) => { clock = t; },
    reply: (raw: ReturnType<typeof metFixture>, headers?: HeadersInit) => fetcher.mockResolvedValueOnce(Response.json(raw, { headers })),
    status: (code: number, headers?: HeadersInit) => fetcher.mockResolvedValueOnce(new Response(null, { status: code, headers }))
  };
}
describe("coordinate-shared MET forecast retention", () => {
  it.each(["08:00:00", "08:00:01", "08:06:01"])("leaves the December 1 07:00 hour uncaptured on a %s cold start", async time => {
    const s = setup(), date = "2026-12-01";
    const hour = Date.parse(date + "T07:00:00+08:00"), fetched = Date.parse(date + "T" + time + "+08:00");
    s.time(fetched); s.reply(response(hour, 16, 2));
    const { snapshot } = await s.day(date);
    expect(snapshot.hours[7].weather.temperature).toMatchObject({ value: null, notes: ["MET_NOT_CAPTURED"] });
    expect(snapshot.hours[8].weather.temperature.value).toBe(16);
    expect(snapshot.hours[9].weather.temperature.notes).toEqual(["OUTSIDE_RESPONSE_COVERAGE_OR_MISSING"]);
    const state = await s.store.readState(metRequestKey(target.latitude, target.longitude), [date], fetched);
    expect(state.days[date].rows[hour]).toBeUndefined();

    const request = { ...s.req, target: { ...target, localDate: date }, range: { start: iso(hour), end: iso(hour + 2 * H) } };
    const { series } = await loadMetEvidenceRange(request, s.opts);
    for (const field of ["temperature", "precipitation"]) {
      const [missing, current] = series.find(v => v.field === field)!.samples;
      expect(missing.reasonCode).toBe("MET_NOT_CAPTURED");
      // A persisted pre-fix evidence sample has a value and the late download clock.
      const legacy = { ...missing, state: current.state, reasonCode: null, value: current.value, metCapture: current.metCapture };
      expect(sampleExpired(legacy, iso(fetched), fetched + 3 * H + 1, 3 * H)).toBe(true);
      expect(sampleExpired(current, iso(fetched), fetched + 3 * H + 1, 3 * H)).toBe(false);
    }
  });
  it("preseeds tomorrow once and rolls its remaining hours at 08:00 and 14:00", async () => {
    const s = setup(), tomorrow = midnight + 24 * H;
    const key = metRequestKey(target.latitude, target.longitude);
    expect(metRequestKey(-1.12349, 2.99999)).toBe(metRequestKey(-1.12340, 2.99990));
    s.reply(response(midnight + 8 * H, 10)); await s.day();
    const seeded = await s.store.readState(key, [shanghaiDate(tomorrow)], midnight + 8 * H);
    expect(Object.values(seeded.days)[0].version).toBe("met-retained-day-v1");
    expect(Object.keys(Object.values(seeded.days)[0].rows)).toHaveLength(24);
    expect(s.fetcher).toHaveBeenCalledTimes(1);
    s.time(tomorrow + 8 * H); s.reply(response(tomorrow + 8 * H, 20)); await s.day();
    s.time(tomorrow + 14 * H); s.reply(response(tomorrow + 14 * H, 30));
    const { snapshot } = await s.day();
    expect(snapshot.hours.map(h => h.weather.temperature.value)).toEqual([...Array(8).fill(10), ...Array(6).fill(20), ...Array(10).fill(30)]);
    for (const h of snapshot.hours) expect(h.metCapture).toMatchObject({ fetchedAt: iso(h.weather.temperature.value === 10 ? midnight + 8 * H : tomorrow + (h.weather.temperature.value === 20 ? 8 : 14) * H) });
    expect(s.fetcher).toHaveBeenCalledTimes(3);
  });
  it("preserves a current-hour period and its capture, clears omitted future periods, and retains real zero", async () => {
    const s = setup(), at = midnight + 8 * H;
    s.reply(response(at, 10)); await s.day();
    const later = at + H / 2, raw = response(later, 20);
    for (const row of raw.properties.timeseries.slice(0, 2)) Reflect.deleteProperty(row.data, "next_1_hours");
    raw.properties.timeseries[2].data.next_1_hours.details.precipitation_amount = 0;
    s.time(later); s.reply(raw);
    const e = await s.evidence();
    const rain = e.series.find(v => v.field === "precipitation")!, temp = e.series.find(v => v.field === "temperature")!;
    expect(rain.samples[8]).toMatchObject({ value: 1, metCapture: { fetchedAt: iso(at), validatedAt: iso(at) } });
    expect(temp.samples[8]).toMatchObject({ value: 20, metCapture: { fetchedAt: iso(later) } });
    expect(rain.samples[9]).toMatchObject({ value: null, reasonCode: "MET_PERIOD_MISSING" });
    expect(rain.samples[10].value).toBe(0);
    expect(e.series.find(v => v.field === "weatherCode")?.samples[8].metCapture?.fetchedAt).toBe(iso(at));
  });
  it("stales absent unended rows, freezes ended rows, and expires only old future captures at three hours", async () => {
    const s = setup(), at = midnight + 8 * H;
    s.reply(response(at, 10)); await s.day();
    const later = at + 2 * H, raw = response(later, 20);
    raw.properties.timeseries.splice(1, 3);
    s.time(later); s.reply(raw, { Expires: new Date(later + 2 * H).toUTCString() });
    const { snapshot } = await s.day();
    expect(snapshot.hours[11].weather.temperature).toMatchObject({ value: 10, state: "stale" });
    expect(normalizeSources(target, [snapshot]).hours[8].weather.temperature.state).toBe("ok");
    s.time(at + 3 * H + 1);
    const e = await s.evidence(), t = e.series.find(v => v.field === "temperature")!;
    expect(t.samples[8]).toMatchObject({ value: 10, state: "ok" });
    expect(t.samples[11]).toMatchObject({ value: null, reasonCode: "CACHE_EXPIRED" });
    expect(t.samples[14].value).toBe(20);
    expect(e.actualCoverage.find(c => c.evidenceId === t.id)?.ranges).toHaveLength(2);
  });
  it("validates the stored entity across midnight without changing downloads or frozen clocks", async () => {
    const s = setup(), at = midnight + 23 * H, date = shanghaiDate(at + H);
    s.time(at); s.reply(response(at, 21), { "Last-Modified": new Date(at).toUTCString() }); await s.day();
    const next = at + 2 * H; s.time(next); s.status(304);
    const { snapshot, method } = await s.day(date);
    expect(method).toBe("not-modified");
    expect(s.fetcher.mock.calls[1][1]?.headers).toMatchObject({ "If-Modified-Since": new Date(at).toUTCString() });
    expect(snapshot.hours[0].metCapture).toMatchObject({ fetchedAt: iso(at), validatedAt: iso(at) });
    expect(snapshot.hours[1].metCapture).toMatchObject({ fetchedAt: iso(at), validatedAt: iso(next) });
  });
  it("preserves content IDs through 304 and reconstructs and validates the receipt's exact sample clocks", async () => {
    const s = setup(), at = midnight + 8 * H, later = at + H / 2;
    s.reply(response(at, 21), { "Last-Modified": new Date(at).toUTCString() });
    const original = await s.evidence(); s.time(later); s.status(304);
    const current = await s.evidence(), verification = createWeatherValidation(current, later, []);
    expect(current.id).toBe(original.id);
    expect(current.series.map(v => v.id)).toEqual(original.series.map(v => v.id));
    expect(reconstructVerifiedWeather(original, verification)).toEqual(current);
    const computationInputs = journalComputationInputs({ ...generationFixture(), evidence: current, pointId: "observer" }, []);
    expect(validateReuseContext(current, { verification, computationInputs }).verification).toEqual(verification);
    for (const mutate of ["omit", "duplicate", "shift", "late", "reversed", "extra"] as const) {
      const v = structuredClone(verification), c = v.observedSeriesClocks[0], samples = c.metSamples!;
      if (mutate === "omit") delete c.metSamples;
      if (mutate === "duplicate") samples[0] = samples[1];
      if (mutate === "shift") samples[0].validTime = iso(midnight - H);
      if (mutate === "late") samples[0].validatedAt = iso(later + 1);
      if (mutate === "reversed") samples[0].validatedAt = iso(at - 1);
      if (mutate === "extra") samples.push({ ...samples[0], validTime: iso(midnight - H) });
      expect(() => reconstructVerifiedWeather(original, v)).toThrow();
      expect(() => validateReuseContext(current, { verification: v, computationInputs })).toThrow();
    }
    const bad = structuredClone(current); bad.series[0].samples[8].metCapture!.providerUpdatedAt = null;
    expect(weatherEvidenceId(bad)).not.toBe(current.id);
  });
  it("honors Expires, the 15 minute floor and 429 Retry-After, preserving validators and committed rows on failure", async () => {
    const s = setup(), at = midnight + 8 * H, modified = new Date(at).toUTCString();
    s.status(304); expect((await s.day()).error).toBe("NOT_MODIFIED_WITHOUT_DATA");
    s.time(at + H / 4 - 1); await s.day(); expect(s.fetcher).toHaveBeenCalledTimes(1);
    s.time(at + H / 4); s.reply(response(at + H / 4, 21), { "Last-Modified": modified, Expires: new Date(at + H).toUTCString() });
    await s.day(); expect(s.fetcher.mock.calls[1][1]?.headers).not.toHaveProperty("If-Modified-Since");
    s.time(at + H - 1); await s.day(); expect(s.fetcher).toHaveBeenCalledTimes(2);
    const read = () => s.store.readState(metRequestKey(target.latitude, target.longitude), [target.localDate], at + H);
    const before = await read();
    s.time(at + H); s.status(429, { "Retry-After": "3600" });
    expect((await s.day()).error).toBe("RETRY_AFTER");
    const failed = await read();
    expect(failed.days).toEqual(before.days);
    expect(failed.http).toMatchObject({ nextAllowedAt: at + 2 * H, entity: before.http.entity, lastModified: modified, expiresAt: at + H });
    s.time(at + 2 * H - 1); await s.day(); expect(s.fetcher).toHaveBeenCalledTimes(3);
    s.time(at + 2 * H); s.reply(response(at, 65));
    expect((await s.day()).error).toBe("INVALID_RESPONSE");
    expect((await read()).days).toEqual(before.days);
  });
  it("ages journal MET samples individually and preserves ended coverage and comparisons at 12 hours", async () => {
    const s = setup(), at = midnight + 8 * H;
    s.reply(response(at, 20)); const e = await s.evidence();
    const t = e.series.find(v => v.field === "temperature")!;
    const primary = { ...structuredClone(t), id: "gfs", sourceId: "gfs", fetchedAt: iso(at + 12 * H) };
    primary.samples.forEach(v => { delete v.metCapture; if (v.value !== null) v.value = 10; });
    e.series.push(primary);
    const expired = expireJournalWeather(e, at + 12 * H + 1)!;
    const projected = expired.series.find(v => v.id === t.id)!;
    expect(projected.samples[19]).toMatchObject({ state: "ok", value: 20 });
    expect(projected.samples[20]).toMatchObject({ value: null, reasonCode: "CACHE_EXPIRED" });
    expect(expired.actualCoverage.find(c => c.evidenceId === t.id)?.ranges).toEqual([{ start: iso(at), end: iso(at + 12 * H) }]);
    expect(expired.comparisons.filter(c => c.evidenceIds.includes(t.id))).toHaveLength(12);
    expect(seriesExpired(t, midnight + 24 * H, 12 * H)).toBe(false);
    const sample = t.samples[8];
    const readings = ["met-norway", "ecmwf", "gfs"].map((sourceId, i) => ({ sample, series: { ...t, id: String(i), sourceId } }));
    expect(chooseReading(readings, "temperature", "°C")?.series.sourceId).toBe("gfs");
    readings[2].sample = { ...sample, state: "stale" };
    expect(chooseReading(readings, "temperature", "°C")?.series.sourceId).toBe("ecmwf");
  });
});
