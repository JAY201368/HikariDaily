import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createPostgresWeatherRuntimeStore, type WeatherLease } from "../../src/server/cache/weather-runtime";
import { createWeatherEvidenceService } from "../../src/server/source-loader/evidence-service";
import { readSourceConfig } from "../../src/server/source-loader/config";
import { evidenceFields, type EvidenceProfile } from "../../src/server/providers/weather-evidence/fields";
import type { WeatherEvidenceRequest } from "../../src/server/source-loader/evidence";

const testUrl = process.env.HIKARI_TEST_DATABASE_URL;
const database = testUrl ? describe : describe.skip;
const initial = Date.parse("2026-11-17T00:00:00Z"), limits = { minute: 100, hour: 100, day: 100, month: 100 };
let admin: Pool, pool: Pool, secondPool: Pool, schema: string;
let store: ReturnType<typeof createPostgresWeatherRuntimeStore>, second: typeof store;
async function lease(key: string = randomUUID(), now = initial, duration = 60_000, target = store): Promise<WeatherLease> {
  const claimed = await target.claim(key, now, duration); expect("lease" in claimed).toBe(true); return (claimed as { lease: WeatherLease }).lease;
}
const reserve = (l: WeatherLease, units = 1, now = initial, target = store, overrides = limits, requestKind: "weather" | "metadata" = "weather") => target.reserve(l, { accountBucket: "open-meteo:free", requestKind, units, limits: overrides, now });
async function usage() { return (await pool.query<{ period: string; used: string }>("SELECT period,sum(used)::text AS used FROM weather_runtime_usage GROUP BY period ORDER BY period")).rows; }
database("isolated PostgreSQL enhanced-weather runtime", () => {
  beforeAll(async () => {
    const url = new URL(testUrl!);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !/test/i.test(decodeURIComponent(url.pathname))) throw new Error("ISOLATED_TEST_DATABASE_REQUIRED");
    if (process.env.HIKARI_DATABASE_URL) {
      const main = new URL(process.env.HIKARI_DATABASE_URL);
      if (main.host === url.host || main.pathname === url.pathname) throw new Error("TEST_HOST_AND_DATABASE_MUST_DIFFER");
    }
    admin = new Pool({ connectionString: testUrl, max: 2 });
    schema = `weather_test_${randomUUID().replaceAll("-", "")}`;
    await admin.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({ connectionString: testUrl, options: `-c search_path=${schema}`, max: 12 });
    secondPool = new Pool({ connectionString: testUrl, options: `-c search_path=${schema}`, max: 12 });
    await pool.query(await readFile(new URL("../../src/server/workspace/migrations/023_weather_evidence_runtime.sql", import.meta.url), "utf8"));
    store = createPostgresWeatherRuntimeStore({ pool }); second = createPostgresWeatherRuntimeStore({ pool: secondPool });
  });
  beforeEach(async () => { await pool.query("TRUNCATE weather_runtime_requests,weather_runtime_usage,weather_runtime_accounts,weather_runtime_entries CASCADE"); });
  afterAll(async () => { await pool?.end(); await secondPool?.end(); if (admin) { if (schema) await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); } });
  it("claims once across separate connection pools and rejects old fences after expiry/recovery", async () => {
    const claims = await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? store : second).claim("shared", initial, 1000)));
    expect(claims.filter((v) => "lease" in v)).toHaveLength(1);
    const first = (claims.find((v) => "lease" in v) as { lease: WeatherLease }).lease;
    const recovered = await lease("shared", initial + 1001, 1000, second);
    expect(recovered.fence).toBe(first.fence + 1);
    expect(await store.finish(first, { late: true }, initial + 1002)).toBe(false);
    await store.release(first);
    expect("busyUntil" in await store.claim("shared", initial + 1002, 1000)).toBe(true);
    expect(await second.finish(recovered, { recovered: true }, initial + 1002)).toBe(true);
    expect(await store.get("shared")).toEqual({ recovered: true });
  });
  it.each(["minute", "hour", "day", "month"] as const)("atomically caps concurrent weighted reservations for the %s quota", async (period) => {
    const leases = await Promise.all(Array.from({ length: 20 }, (_, i) => lease(`quota-${i}`)));
    const quota = { minute: 1000, hour: 1000, day: 1000, month: 1000, [period]: 10 };
    const reservations = await Promise.all(leases.map((l, i) => reserve(l, 2.4, initial, i % 2 ? store : second, quota)));
    expect(reservations.filter((v) => "reservation" in v)).toHaveLength(4);
    expect(reservations.filter((v) => "code" in v).every((v) => "code" in v && v.code === "QUOTA_EXHAUSTED" && v.retryAt > initial)).toBe(true);
    expect((await usage()).every((v) => Number(v.used) === 9.6)).toBe(true);
  });
  it("recovers expired undispatched reservations but permanently counts dispatched failures", async () => {
    const first = await lease("recover", initial, 1000), pending = await reserve(first, 2);
    expect("reservation" in pending).toBe(true);
    const recovered = await lease("recover", initial + 1001, 60_000, second), active = await reserve(recovered, 3, initial + 1001, second);
    expect("reservation" in active).toBe(true);
    expect((await usage()).every((v) => Number(v.used) === 3)).toBe(true);
    expect(await store.dispatch(first, (pending as { reservation: { id: string; units: number; requestKind: "weather" } }).reservation, initial + 1002)).toBe(false);
    if (!("reservation" in active)) throw new Error("MISSING_RESERVATION");
    expect(await second.dispatch(recovered, active.reservation, initial + 1002)).toBe(true);
    expect(await second.dispatch(recovered, active.reservation, initial + 1003)).toBe(false);
    await second.settle(active.reservation, "TIMEOUT", initial + 1003); await second.cancel(active.reservation, initial + 1004);
    expect((await usage()).every((v) => Number(v.used) === 3)).toBe(true);
    expect((await pool.query("SELECT state,outcome FROM weather_runtime_requests WHERE id=$1", [active.reservation.id])).rows[0]).toEqual({ state: "dispatched", outcome: "TIMEOUT" });
  });
  it("cancels undispatched requests idempotently and never refunds old dispatched windows", async () => {
    const l = await lease(), pending = await reserve(l, 4);
    if (!("reservation" in pending)) throw new Error("MISSING_RESERVATION");
    await Promise.all([store.cancel(pending.reservation, initial), second.cancel(pending.reservation, initial)]);
    expect((await usage()).every((v) => Number(v.used) === 0)).toBe(true);
    expect(await store.dispatch(l, pending.reservation, initial)).toBe(false);
    const dispatched = await reserve(l, 5);
    if (!("reservation" in dispatched)) throw new Error("MISSING_RESERVATION");
    expect(await store.dispatch(l, dispatched.reservation, initial)).toBe(true);
    const next = await lease("next-minute", initial + 60_001), nextRequest = await reserve(next, 3, initial + 60_001);
    expect("reservation" in nextRequest).toBe(true);
    expect((await pool.query("SELECT period,used::text FROM weather_runtime_usage WHERE period='minute' ORDER BY window_start")).rows).toEqual([{ period: "minute", used: "5" }, { period: "minute", used: "3" }]);
  });
  it("bills metadata against minute/hour while exempting daily/monthly usage", async () => {
    const l = await lease(), metadata = await reserve(l, 1, initial, store, limits, "metadata");
    if (!("reservation" in metadata)) throw new Error("MISSING_RESERVATION");
    await store.dispatch(l, metadata.reservation, initial); await store.settle(metadata.reservation, "HTTP_ERROR", initial);
    expect(await usage()).toEqual([{ period: "day", used: "0" }, { period: "hour", used: "1" }, { period: "minute", used: "1" }, { period: "month", used: "0" }]);
    expect((await pool.query("SELECT request_kind,outcome FROM weather_runtime_requests")).rows).toEqual([{ request_kind: "metadata", outcome: "HTTP_ERROR" }]);
  });
  it("moves a delayed dispatch into its actual minute and atomically rejects excess queued work", async () => {
    const oldTime = initial + 59_900, actualTime = initial + 60_100;
    const oldLease = await lease("queued", oldTime), queued = await reserve(oldLease, 6, oldTime, store, { ...limits, minute: 10 });
    const freshLease = await lease("new-minute", actualTime), fresh = await reserve(freshLease, 5, actualTime, second, { ...limits, minute: 10 });
    if (!("reservation" in queued) || !("reservation" in fresh)) throw new Error("MISSING_RESERVATION");
    expect(await store.dispatch(oldLease, queued.reservation, actualTime)).toEqual({ code: "QUOTA_EXHAUSTED", retryAt: initial + 120_000 });
    expect(await second.dispatch(freshLease, fresh.reservation, actualTime)).toBe(true);
    expect((await pool.query("SELECT used::text FROM weather_runtime_usage WHERE period='minute' ORDER BY window_start")).rows).toEqual([{ used: "0" }, { used: "5" }]);
    expect((await pool.query("SELECT state,outcome FROM weather_runtime_requests WHERE id=$1", [queued.reservation.id])).rows[0]).toEqual({ state: "released", outcome: "QUOTA_EXHAUSTED" });
  });
  it("transfers all four windows across a month boundary and rejects dispatch if the new month is full", async () => {
    const oldTime = Date.parse("2026-11-30T23:59:59.900Z"), actualTime = oldTime + 200;
    const l = await lease("month-crossing", oldTime), queued = await reserve(l, 4, oldTime);
    if (!("reservation" in queued)) throw new Error("MISSING_RESERVATION");
    expect(await store.dispatch(l, queued.reservation, actualTime)).toBe(true);
    const rows = (await pool.query<{ period: string; window_start: Date; used: string }>("SELECT period,window_start,used::text FROM weather_runtime_usage ORDER BY period,window_start")).rows;
    for (const period of ["minute", "hour", "day", "month"]) expect(rows.filter((v) => v.period === period).map((v) => v.used)).toEqual(["0", "4"]);
    const delayed = await lease("delayed-month", oldTime), pending = await reserve(delayed, 3, oldTime, store, { ...limits, month: 5 });
    if (!("reservation" in pending)) throw new Error("MISSING_RESERVATION");
    expect(await second.dispatch(delayed, pending.reservation, actualTime)).toEqual({ code: "QUOTA_EXHAUSTED", retryAt: Date.parse("2027-01-01T00:00:00Z") });
    expect((await pool.query("SELECT used::text FROM weather_runtime_usage WHERE period='month' ORDER BY window_start")).rows).toEqual([{ used: "0" }, { used: "4" }]);
  });
  it("serializes old and new minute reservations with concurrent dispatches without exceeding the actual window", async () => {
    const oldTime = initial + 59_900, actualTime = initial + 60_100, quota = { ...limits, minute: 10 };
    const leases = await Promise.all([lease("old-a", oldTime), lease("old-b", oldTime)]);
    const pending = await Promise.all(leases.map((l) => reserve(l, 5, oldTime, store, quota)));
    const freshLease = await lease("fresh", actualTime), fresh = await reserve(freshLease, 5, actualTime, second, quota);
    if (!("reservation" in fresh)) throw new Error("MISSING_RESERVATION");
    const dispatched = await Promise.all(pending.map((r, i) => { if (!("reservation" in r)) throw new Error("MISSING_RESERVATION"); return (i ? store : second).dispatch(leases[i], r.reservation, actualTime); }));
    expect(dispatched.filter((v) => v === true)).toHaveLength(1);
    expect(dispatched.some((v) => typeof v === "object" && v.code === "QUOTA_EXHAUSTED")).toBe(true);
    expect(await second.dispatch(freshLease, fresh.reservation, actualTime)).toBe(true);
    expect((await pool.query("SELECT used::text FROM weather_runtime_usage WHERE period='minute' ORDER BY window_start")).rows).toEqual([{ used: "0" }, { used: "10" }]);
  });
  it("does not reserve under an expired lease and rolls back all quota windows on exhaustion", async () => {
    const old = await lease("expired", initial, 1000);
    expect(await reserve(old, 1, initial + 1001)).toMatchObject({ code: "LEASE_LOST" });
    expect(await usage()).toHaveLength(0);
    const fresh = await lease(), denied = await reserve(fresh, 2, initial, store, { ...limits, month: 1 });
    expect(denied).toMatchObject({ code: "QUOTA_EXHAUSTED" }); expect((await usage()).every((v) => Number(v.used) === 0)).toBe(true);
    expect((await pool.query("SELECT count(*)::int AS n FROM weather_runtime_requests")).rows[0].n).toBe(0);
  });
  it("normal service coalesces every same-target metadata and weather request across two instances", async () => {
    const req: WeatherEvidenceRequest = { target: { locationId: "geonames:1800163", localDate: "2026-11-17", latitude: 28.68, longitude: 115.86 },
      range: { start: new Date(initial).toISOString(), end: new Date(initial + 3_600_000).toISOString() }, run: { kind: "latest-composite" },
      samplingPlan: { id: "multi-instance", version: "test-v1", points: [{ id: "observer", latitude: 28.68, longitude: 115.86 }, { id: "p1", latitude: 28.7, longitude: 115.86 }], pressureLevelsHpa: [850] } };
    const calls: URL[] = [];
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input)); calls.push(url);
      await new Promise((resolve) => setTimeout(resolve, 15));
      if (url.pathname.endsWith("meta.json")) return new Response(JSON.stringify({ last_run_initialisation_time: initial / 1000 - 21600, last_run_modification_time: initial / 1000 - 1800, last_run_availability_time: initial / 1000 - 1200, update_interval_seconds: 21600 }));
      const profile: EvidenceProfile = url.hostname.includes("air-quality") ? "cams" : url.searchParams.get("models") === "ecmwf_ifs" ? "ecmwf" : "gfs";
      const fields = evidenceFields(profile, [850]).filter((f) => url.searchParams.get("hourly")!.split(",").includes(f.upstream));
      const body = url.searchParams.get("latitude")!.split(",").map((latitude, i) => ({ latitude: Number(latitude), longitude: 115.86, elevation: 0, location_id: i, utc_offset_seconds: 28800,
        hourly_units: Object.fromEntries([["time", "unixtime"], ...fields.map((f) => [f.upstream, f.unit === "W/m2" ? "W/m²" : profile === "cams" && f.field === "aerosolOpticalDepth550" ? "" : f.unit])]),
        hourly: Object.fromEntries([["time", [initial / 1000, initial / 1000 + 3600]], ...fields.map((f) => [f.upstream, [f.field === "weatherCode" ? 1 : 20, f.field === "weatherCode" ? 1 : 20]])]) }));
      return new Response(JSON.stringify(body.length === 1 ? body[0] : body));
    });
    const deps = { clock: () => initial, config: readSourceConfig({ NODE_ENV: "test", HIKARI_MET_ENABLED: "false" }), fetcher };
    const one = createWeatherEvidenceService({ ...deps, runtimeStore: store }), two = createWeatherEvidenceService({ ...deps, runtimeStore: second });
    const [a, b, c] = await Promise.all([one(req), two(req), two(req)]);
    expect(a.evidence.id).toBe(b.evidence.id); expect(c.evidence.id).toBe(a.evidence.id);
    expect(calls.filter((v) => v.pathname.endsWith("meta.json"))).toHaveLength(6); expect(calls.filter((v) => !v.pathname.endsWith("meta.json"))).toHaveLength(5);
    expect((await pool.query("SELECT state,count(*)::int AS n FROM weather_runtime_requests GROUP BY state")).rows).toEqual([{ state: "dispatched", n: 11 }]);
    const weatherUnits = a.validation.sourceValidations.reduce((sum, v) => sum + v.chargedUnits, 0) + b.validation.sourceValidations.reduce((sum, v) => sum + v.chargedUnits, 0) + c.validation.sourceValidations.reduce((sum, v) => sum + v.chargedUnits, 0);
    const rows = await usage(); expect(Number(rows.find((v) => v.period === "day")!.used)).toBeCloseTo(weatherUnits); expect(Number(rows.find((v) => v.period === "minute")!.used)).toBeCloseTo(weatherUnits + 6);
  });
  it("coalesces the normal service across actual independent Node processes", async () => {
    const run = () => new Promise<{ pid: number; evidenceId: string; calls: number }>((resolve, reject) => {
      const child = spawn(process.execPath, ["--conditions=react-server", "--import", "tsx", fileURLToPath(new URL("../fixtures/weather-runtime-process.ts", import.meta.url))],
        { env: { ...process.env, HIKARI_WEATHER_TEST_SCHEMA: schema }, stdio: ["ignore", "pipe", "pipe"] });
      let output = "";
      child.stdout.on("data", (chunk) => { output += String(chunk); });
      child.stderr.resume(); // Raw process errors/connection strings are never echoed.
      child.on("error", () => reject(new Error("WEATHER_TEST_PROCESS_START_FAILED")));
      child.on("exit", (code) => { if (code !== 0) reject(new Error("WEATHER_TEST_PROCESS_FAILED")); else { try { resolve(JSON.parse(output)); } catch { reject(new Error("INVALID_WEATHER_TEST_PROCESS_RESULT")); } } });
    });
    const [one, two] = await Promise.all([run(), run()]);
    expect(one.pid).not.toBe(two.pid); expect(one.evidenceId).toBe(two.evidenceId);
    expect(one.calls + two.calls).toBe(11);
    expect((await pool.query("SELECT request_kind,state,count(*)::int AS n FROM weather_runtime_requests GROUP BY request_kind,state ORDER BY request_kind")).rows).toEqual([{ request_kind: "metadata", state: "dispatched", n: 6 }, { request_kind: "weather", state: "dispatched", n: 5 }]);
  });
});
