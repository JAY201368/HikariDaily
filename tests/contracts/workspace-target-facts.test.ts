import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { SourceTargetSchema, SourceSnapshotSchema, normalizeSources } from "../../src/domain/normalization";
import type { SourceSnapshot, SourceTarget } from "../../src/domain/normalization";
import { LocationSchema, DAY_MS } from "../../src/domain/schemas";
import { SunsetCloudFieldSchema } from "../../src/domain/photography/sunset-input";
import { shanghaiDayBounds, shanghaiDate } from "../../src/domain/time";
import { targetFactsInputSchema, MAX_TARGET_FACT_DAYS } from "../../src/domain/workspace/target-facts";
import { coordinateTargetId, getTargetFacts } from "../../src/server/workspace/target-facts";
import { fetchGfs, parseGfs } from "../../src/server/providers/open-meteo";
import { fetchCams, parseCams } from "../../src/server/providers/air-quality";
import { parseMet } from "../../src/server/providers/met-norway";
import { emptySunsetField } from "../../src/server/providers/sunset-ecmwf";
import { sourceCacheKey } from "../../src/server/cache/source-key";
import { FETCHED_AT, SOURCE_TARGET, openMeteoFixture, metFixture } from "../fixtures/weather-sources";

const now = () => FETCHED_AT;
const request = (shootStart = "2026-10-24T23:20:00+08:00", shootEnd = "2026-10-25T01:15:00+08:00") => targetFactsInputSchema.parse({
  location: { name: "私人机位名称", latitude: 28.68001, longitude: 115.85002 }, shootStart, shootEnd,
});
function rawFor(target: SourceTarget, count = 48) {
  const raw = openMeteoFixture(count);
  const shift = (shanghaiDayBounds(target.localDate).start - shanghaiDayBounds(SOURCE_TARGET.localDate).start) / 1000;
  raw.hourly.time = raw.hourly.time.map(t => t + shift);
  raw.hourly.precipitation = Array(count).fill(2);
  return raw;
}
function snapshots(target: SourceTarget): SourceSnapshot[] {
  return [parseGfs(rawFor(target), target, FETCHED_AT), parseCams(rawFor(target), target, FETCHED_AT)];
}
const loaded = (data: SourceSnapshot[]) => ({ snapshots: data, mode: "live" as const, cacheStatus: "degraded" as const, warnings: ["Synthetic source cache warning"] });

describe("actual target plan facts (synthetic provider evidence)", () => {
  it("requests real private coordinates and each actual Shanghai date, retaining exact original hourly values and overlap", async () => {
    const load = vi.fn(async (target: SourceTarget) => loaded(snapshots(target)));
    const facts = await getTargetFacts(request(), { now, load });
    expect(load.mock.calls.map(([t]) => t.localDate)).toEqual(["2026-10-24", "2026-10-25"]);
    for (const [target] of load.mock.calls) expect(target).toMatchObject({ latitude: 28.68001, longitude: 115.85002, locationId: coordinateTargetId(28.68001, 115.85002) });
    expect(facts.status).toBe("available");
    expect(facts.priority).toBe("clear");
    expect(facts.hours).toHaveLength(3);
    expect(facts.hours[0]).toMatchObject({ start: "2026-10-24T23:00:00.000+08:00", end: "2026-10-25T00:00:00.000+08:00",
      overlap: { start: "2026-10-24T23:20:00.000+08:00", end: "2026-10-25T00:00:00.000+08:00" } });
    expect(facts.hours[2].overlap.end).toBe("2026-10-25T01:15:00.000+08:00");
    const original = snapshots(load.mock.calls[0][0]);
    expect(facts.hours[0].weather.precipitation.value).toBe(2); // Full original hour, not prorated to 40 minutes.
    expect(facts.hours[0].weather).toEqual(normalizeSources(load.mock.calls[0][0], original).hours[23].weather);
    expect(facts.days[0].snapshots).toEqual(original);
    expect(facts.days[0].snapshots[0].source.fetchedAt).toBe(new Date(FETCHED_AT).toISOString());
    expect(facts.days[0].snapshots[0].grid).toEqual({ latitude: 39.9, longitude: 116.4 });
    expect(facts.days[0].snapshots[0].semantics.precipitation.timing).toBe("preceding-hour");
    expect(facts.days[0].solar.sunset).toContain("2026-10-24");
    expect(facts.days[1].solar.sunset).toContain("2026-10-25");
    expect(facts.hours.every(h => h.light.altitude !== null)).toBe(true);
    expect(facts.days[0].warnings).toEqual(["Synthetic source cache warning"]);
    expect(JSON.stringify(facts.days)).not.toContain("私人机位名称");
  });
  it("uses half-open Shanghai days even for Z inputs and an end exactly at midnight", async () => {
    const load = vi.fn(async (target: SourceTarget) => loaded(snapshots(target)));
    const facts = await getTargetFacts(request("2026-10-24T15:30:00Z", "2026-10-24T16:00:00Z"), { now, load });
    expect(load).toHaveBeenCalledTimes(1);
    expect(facts.days[0].target.localDate).toBe("2026-10-24");
    expect(facts.hours).toHaveLength(1);
    expect(facts.hours[0].overlap.start).toContain("23:30:00");
  });
  it("never invents coordinates or times for drafts and never silently truncates a long interval", async () => {
    const load = vi.fn();
    for (const location of [null, { name: "只有名字", latitude: null, longitude: null }, { name: "半个坐标", latitude: 28, longitude: null }]) {
      const facts = await getTargetFacts(targetFactsInputSchema.parse({ location }), { now, load });
      expect(facts).toMatchObject({ status: "unresolved", reasons: ["LOCATION_UNRESOLVED", "TIME_UNRESOLVED"], hours: [] });
    }
    expect((await getTargetFacts(request("2026-10-24T10:00:00+08:00", "2026-10-24T10:00:00+08:00"), { now, load })).reasons).toEqual(["INVALID_INTERVAL"]);
    expect((await getTargetFacts(request("2026-10-25T10:00:00+08:00", "2026-10-24T10:00:00+08:00"), { now, load })).status).toBe("unresolved");
    const tooLarge = await getTargetFacts(request("2026-10-24T23:59:00+08:00", "2026-10-31T00:01:00+08:00"), { now, load });
    expect(MAX_TARGET_FACT_DAYS).toBe(7);
    expect(tooLarge).toMatchObject({ status: "too-large", reasons: ["SPAN_TOO_LARGE"], days: [] });
    expect(load).not.toHaveBeenCalled();
  });
  it("accepts the full seven-day budget without requesting the eighth midnight date", async () => {
    const load = vi.fn(async (target: SourceTarget) => loaded(snapshots(target)));
    const facts = await getTargetFacts(request("2026-10-24T00:00:00+08:00", "2026-10-31T00:00:00+08:00"), { now, load });
    expect(facts.days).toHaveLength(7); expect(facts.hours).toHaveLength(168);
    expect(load.mock.calls.at(-1)?.[0].localDate).toBe("2026-10-30");
  });
  it("keeps future outside-horizon weather null while still calculating actual-date sun and light phase", async () => {
    const load = vi.fn();
    const facts = await getTargetFacts(request("2026-11-15T15:00:00+08:00", "2026-11-15T16:00:00+08:00"), { now, load });
    expect(load).not.toHaveBeenCalled();
    expect(facts.status).toBe("known-not-covered");
    expect(facts.reasons).toContain("OUTSIDE_FORECAST_COVERAGE");
    expect(facts.days[0].solar.sunset).toContain("2026-11-15");
    expect(facts.hours[0].weather.temperature.value).toBeNull();
    expect(facts.hours[0].light).toMatchObject({ phase: "day", character: "unknown" });
    expect(facts.priority).toBe("unknown");
  });
  it("distinguishes successful unknown fields, disabled sources, all temporary failures and rejected loading", async () => {
    const input = request("2026-10-24T10:00:00+08:00", "2026-10-24T11:00:00+08:00");
    for (const status of ["ok", "failed", "disabled"] as const) {
      const load = async (target: SourceTarget) => {
        const s = parseGfs(openMeteoFixture(24), target, FETCHED_AT); // The upstream contains a different real date.
        s.source.status = status; if (status === "failed") s.notes.push("NETWORK_ERROR");
        return loaded([s]);
      };
      const facts = await getTargetFacts(input, { now, load });
      expect(facts.status).toBe(status === "ok" ? "known-not-covered" : "execution-unavailable");
      expect(facts.hours[0].weather.temperature.value).toBeNull();
    }
    const rejected = await getTargetFacts(input, { now, load: async () => { throw Error("private upstream detail"); } });
    expect(rejected.status).toBe("execution-unavailable");
    expect(rejected.days[0].mode).toBe("unavailable");
    expect(JSON.stringify(rejected)).not.toContain("private upstream detail");
    expect((await getTargetFacts(input, { now, load: async () => loaded([]) })).status).toBe("execution-unavailable");
  });
  it("does not let air-only values hide total weather execution failure, and retains a known air hazard", async () => {
    for (const aqi of [40, 180]) {
      const facts = await getTargetFacts(request("2026-10-24T10:00:00+08:00", "2026-10-25T11:00:00+08:00"), { now,
        load: async target => {
          const data = snapshots(target);
          data[0].source.status = "failed";
          data[0].notes.push("NETWORK_ERROR");
          data[1].hours.forEach(h => { h.air.referenceAqi.value = aqi; });
          return loaded(data);
        },
      });
      expect(facts.status).toBe("execution-unavailable");
      expect(facts.days.every(d => d.coverage === "execution-unavailable")).toBe(true);
      expect(facts.hours[0].weather.temperature.value).toBeNull();
      expect(facts.hours[0].air.pm25.value).toBe(12);
      expect(facts.priority).toBe(aqi >= 151 ? "risk" : "unknown");
      if (aqi >= 151) expect(facts.hours[0].risks[0].code).toBe("air-quality");
      expect(facts.reasons).toContain("SOURCE_EXECUTION_UNAVAILABLE");
    }
  });
  it("preserves a backup hazard, source disagreement, stale timestamps and missing fields with risk priority", async () => {
    const load = async (target: SourceTarget) => {
      const primary = parseGfs(rawFor(target), target, FETCHED_AT);
      primary.source.status = "stale";
      const metRaw = metFixture();
      const delta = shanghaiDayBounds(target.localDate).start - shanghaiDayBounds(SOURCE_TARGET.localDate).start;
      metRaw.properties.timeseries.forEach(r => { r.time = new Date(Date.parse(r.time) + delta).toISOString(); r.data.instant.details.wind_speed = 20; });
      return loaded([primary, parseMet(metRaw, target, FETCHED_AT)]);
    };
    const facts = await getTargetFacts(request("2026-10-24T10:10:00+08:00", "2026-10-24T10:20:00+08:00"), { now, load });
    expect(facts).toMatchObject({ status: "partial", priority: "risk" });
    expect(facts.reasons).toEqual(expect.arrayContaining(["MISSING_FIELDS", "STALE_VALUES", "SOURCE_CONFLICT"]));
    expect(facts.hours[0].risks).toEqual(expect.arrayContaining([expect.objectContaining({ code: "strong-wind", sourceIds: ["met-norway"], start: "2026-10-24T10:00:00.000+08:00", end: "2026-10-24T11:00:00.000+08:00" })]));
    expect(facts.hours[0].weather.windSpeed.value).toBe(2);
    expect(facts.hours[0].weather.windSpeed.alternatives).toEqual([{ sourceId: "met-norway", value: 20 }]);
    expect(facts.days[0].snapshots[0].source.fetchedAt).toBe(new Date(FETCHED_AT).toISOString());
  });
  it("retains an execution failure across a multi-day otherwise uncovered request", async () => {
    const facts = await getTargetFacts(request("2026-11-07T23:00:00+08:00", "2026-11-08T01:00:00+08:00"), {
      now, load: async () => { throw Error("timeout"); },
    });
    expect(facts.days.map(d => d.coverage)).toEqual(["execution-unavailable", "known-not-covered"]);
    expect(facts.status).toBe("execution-unavailable");
  });
});

describe("internal coordinate targets preserve public GeoNames boundary", () => {
  it("hashes exact normalized coordinates deterministically, without putting private names in source keys", () => {
    const id = coordinateTargetId(28.68001, 115.85002);
    expect(id).toMatch(/^coords:[a-f0-9]{64}$/);
    expect(coordinateTargetId(28.68001, 115.85002)).toBe(id);
    expect(coordinateTargetId(28.68002, 115.85002)).not.toBe(id);
    expect(coordinateTargetId(-0, 0)).toBe(coordinateTargetId(0, 0));
    const target = { ...SOURCE_TARGET, locationId: id };
    expect(SourceTargetSchema.safeParse(target).success).toBe(true);
    expect(SourceSnapshotSchema.safeParse(snapshots(target)[0]).success).toBe(true);
    expect(SunsetCloudFieldSchema.safeParse(emptySunsetField(target, "SOURCE_DISABLED", true)).success).toBe(true);
    expect(sourceCacheKey("weather", target)).toMatch(/^source-v1:[a-f0-9]{64}$/);
    expect(LocationSchema.shape.id.safeParse(id).success).toBe(false);
    for (const bad of ["coords:1", "geonames:0", "private:12", "geonames:NaN"]) expect(SourceTargetSchema.safeParse({ ...target, locationId: bad }).success).toBe(false);
    expect(() => coordinateTargetId(91, 0)).toThrow();
  });
});

describe("fixed target-date requests and last accepted API boundary", () => {
  it("requests actual future GFS dates plus next midnight and CAMS instant fields only through 23:00", async () => {
    const target = { ...SOURCE_TARGET, localDate: "2026-10-25" };
    for (const [fetchProvider, expectedEnd] of [[fetchGfs, "2026-10-26T00:00"], [fetchCams, "2026-10-25T23:00"]] as const) {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(rawFor(target)));
      const result = await fetchProvider(target, { clock: now, fetcher });
      expect(result.kind).toBe("snapshot");
      const params = new URL(String(fetcher.mock.calls[0][0])).searchParams;
      expect(params.get("start_date")).toBe("2026-10-25");
      expect(params.get("start_hour")).toBe("2026-10-25T00:00");
      expect(params.get("end_hour")).toBe(expectedEnd);
      expect(params.has("forecast_days")).toBe(false);
    }
  });
  it("keeps the last permitted GFS day with missing last cumulative values; never requests an illegal next day", async () => {
    const last = shanghaiDate(shanghaiDayBounds(SOURCE_TARGET.localDate).start + 15 * DAY_MS);
    const target = { ...SOURCE_TARGET, localDate: last };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(rawFor(target, 24)));
    const result = await fetchGfs(target, { clock: now, fetcher });
    expect(new URL(String(fetcher.mock.calls[0][0])).searchParams.get("end_hour")).toBe(`${last}T23:00`);
    expect(result.kind).toBe("snapshot");
    if (result.kind !== "snapshot") throw Error("expected snapshot");
    expect(result.snapshot.hours[22].weather.precipitation.value).toBe(2);
    expect(result.snapshot.hours[23].weather.precipitation.value).toBeNull();
    expect(result.snapshot.hours[23].weather.windGust.value).toBeNull();
    expect(result.snapshot.hours[23].weather.temperature.value).toBe(20);
    expect(result.snapshot.source.validTo).toContain("2026-11-08T00:00");
    const facts = await getTargetFacts(request(`${last}T22:30:00+08:00`, `${last}T23:45:00+08:00`), { now,
      load: async target => loaded([{ ...result.snapshot, target }]),
    });
    expect(facts.status).toBe("partial");
    expect(facts.hours[1].weather.temperature.value).toBe(20);
  });
  it("does not issue GFS/CAMS requests beyond their query horizon, and does not equate CAMS seven query days with forecast availability", async () => {
    const fetcher = vi.fn<typeof fetch>();
    for (const [fetchProvider, offset] of [[fetchGfs, 16], [fetchCams, 7]] as const) {
      const target = { ...SOURCE_TARGET, localDate: shanghaiDate(shanghaiDayBounds(SOURCE_TARGET.localDate).start + offset * DAY_MS) };
      const result = await fetchProvider(target, { clock: now, fetcher });
      expect(result).toMatchObject({ kind: "unavailable", code: "OUTSIDE_FORECAST_COVERAGE" });
    }
    expect(fetcher).not.toHaveBeenCalled();
    const target = { ...SOURCE_TARGET, localDate: "2026-10-29" }; // API accepts day 7; CAMS model may not supply it.
    const camsFetch = vi.fn<typeof fetch>().mockResolvedValue(Response.json(openMeteoFixture()));
    const result = await fetchCams(target, { clock: now, fetcher: camsFetch });
    expect(result.kind).toBe("snapshot");
    if (result.kind === "snapshot") expect(result.snapshot.hours.every(h => h.air.pm25.value === null)).toBe(true);
    expect(new URL(String(camsFetch.mock.calls[0][0])).searchParams.get("end_hour")).toBe("2026-10-29T23:00");
  });
});
