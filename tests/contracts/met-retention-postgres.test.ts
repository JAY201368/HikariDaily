import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { createPostgresMetForecastStore, metRequestKey, type MetForecastStore } from "../../src/server/cache/met-forecast-store";
import { DAY_MS, HOUR_MS } from "../../src/domain/schemas/primitives";
import { shanghaiDayBounds } from "../../src/domain/time";
import { loadMetRetainedDay } from "../../src/server/source-loader/met-retention";
import { SOURCE_TARGET, metFixture } from "../fixtures/weather-sources";

const testUrl = process.env.HIKARI_TEST_DATABASE_URL;
const database = testUrl ? describe : describe.skip;
database("isolated PostgreSQL MET HTTP and retained days", () => {
  let admin: Pool, first: Pool, second: Pool, schema: string;
  let a: MetForecastStore, b: MetForecastStore;
  const date = SOURCE_TARGET.localDate, start = shanghaiDayBounds(date).start;
  beforeAll(async () => {
    const url = new URL(testUrl!);
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !/test/i.test(decodeURIComponent(url.pathname))) throw new Error("ISOLATED_TEST_DATABASE_REQUIRED");
    admin = new Pool({ connectionString: testUrl, max: 2 });
    schema = `met_test_${randomUUID().replaceAll("-", "")}`;
    await admin.query(`CREATE SCHEMA ${schema}`);
    first = new Pool({ connectionString: testUrl, options: `-c search_path=${schema}` });
    second = new Pool({ connectionString: testUrl, options: `-c search_path=${schema}` });
    await first.query(await readFile(new URL("../../src/server/workspace/migrations/033_met_forecast_retention.sql", import.meta.url), "utf8"));
    a = createPostgresMetForecastStore({ pool: first }); b = createPostgresMetForecastStore({ pool: second });
  });
  afterAll(async () => {
    await first?.end(); await second?.end();
    if (admin) { if (schema) await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end(); }
  });
  it("fences late commits and releases across pools, rolls back failed merges, and respects both purge bounds", async () => {
    const key = randomUUID(), claims = await Promise.all([a.claim(key, start, 1000), b.claim(key, start, 1000)]);
    const old = claims.find(c => "lease" in c);
    if (!old || !("lease" in old)) throw Error("NO_CLAIM");
    expect(claims.filter(c => "busyUntil" in c)).toHaveLength(1);
    const recovered = await b.claim(key, start + 1000, 1000);
    if (!("lease" in recovered)) throw Error("NO_RECOVERY");
    expect(recovered.lease.fence).toBe(old.lease.fence + 1);
    const update = { http: { ...recovered.http, nextAllowedAt: start + 10 * DAY_MS }, localDates: [date], merge: () => ({ version: "met-retained-day-v1" as const, rows: {} }) };
    expect(await a.finish(old.lease, update, start + 1000)).toBeNull();
    await a.release(old.lease); expect(await a.claim(key, start + 1000, 1000)).toHaveProperty("busyUntil");
    await expect(b.finish(recovered.lease, {
      ...update, localDates: [date, "2026-10-24"], merge: d => {
        if (d !== date) throw Error("ROLLBACK");
        return update.merge();
      }
    }, start + 1000)).rejects.toThrow("ROLLBACK");
    expect((await a.readState(key, [date], start + 1000)).days).toEqual({});
    await b.finish(recovered.lease, update, start + 1000);
    expect((await a.readState(key, [date], start + 1000)).days[date]).toEqual(update.merge());
    expect((await a.readState(key, [date], start + 4 * DAY_MS)).days).toEqual({});
    expect((await first.query("SELECT purge_at FROM met_forecast_http WHERE request_key=$1", [key])).rows[0].purge_at.getTime()).toBe(update.http.nextAllowedAt);
  });
  it("coalesces same-coordinate targets across pools and commits tomorrow with the HTTP validator", async () => {
    const raw = metFixture(), day = raw.properties.timeseries;
    raw.properties.timeseries = [...day, ...day.map(row => ({ ...row, time: new Date(Date.parse(row.time) + DAY_MS).toISOString() }))];
    const download = vi.fn<typeof fetch>(async () => {
      await new Promise(resolve => setTimeout(resolve, 30));
      return Response.json(raw, { headers: { "Last-Modified": new Date(start).toUTCString() } });
    });
    const opts = { clock: () => start + 8 * HOUR_MS, fetcher: download, userAgent: "HikariSynthetic/1.0 https://github.com/hikari-weather/project", signal: new AbortController().signal };
    const [today, tomorrow] = await Promise.all([loadMetRetainedDay(SOURCE_TARGET, { ...opts, store: a }),
    loadMetRetainedDay({ ...SOURCE_TARGET, localDate: "2026-10-24", latitude: SOURCE_TARGET.latitude + 0.000001, locationId: "geonames:1800163" }, { ...opts, store: b })]);
    expect(today.snapshot.hours[0].weather.temperature.notes).toEqual(["MET_NOT_CAPTURED"]);
    expect(today.snapshot.hours[8].weather.temperature.value).toBe(21);
    expect(tomorrow.snapshot.hours[23].weather.temperature.value).toBe(21);
    expect(download).toHaveBeenCalledTimes(1);
    const key = metRequestKey(SOURCE_TARGET.latitude, SOURCE_TARGET.longitude);
    const state = await b.readState(key, [date, "2026-10-24"], opts.clock());
    expect(Object.keys(state.days)).toHaveLength(2);
    expect(state.http.entity?.entitySeq).toBe(1);
    expect(state.http.lastModified).toBe(new Date(start).toUTCString());
  });
  it("keeps a December 1 08:06:01 download out of the 07:00 retained hour across pools", async () => {
    const target = { ...SOURCE_TARGET, localDate: "2026-12-01", latitude: 31.23 };
    const hour = Date.parse("2026-12-01T07:00:00+08:00"), fetched = hour + HOUR_MS + 361_000;
    const raw = metFixture();
    raw.properties.timeseries.forEach((r, i) => { r.time = new Date(hour + i * HOUR_MS).toISOString(); });
    const opts = { clock: () => fetched, fetcher: async () => Response.json(raw), signal: new AbortController().signal,
      userAgent: "HikariSynthetic/1.0 https://github.com/hikari-weather/project" };
    await loadMetRetainedDay(target, { ...opts, store: a });
    const key = metRequestKey(target.latitude, target.longitude);
    const { days } = await b.readState(key, [target.localDate], fetched);
    expect(days[target.localDate].rows[hour]).toBeUndefined();
    expect(days[target.localDate].rows[hour + HOUR_MS].capture.fetchedAt).toBe(new Date(fetched).toISOString());
    expect((await loadMetRetainedDay(target, { ...opts, store: b })).snapshot.hours[7].weather.temperature.notes).toEqual(["MET_NOT_CAPTURED"]);
    // A retained day written by the previous adapter can already contain this late row.
    const legacy = { ...days[target.localDate].rows[hour + HOUR_MS], validTime: new Date(hour).toISOString() };
    await first.query(`UPDATE met_forecast_days SET record=jsonb_set(record,$3::text[],$4::jsonb)
      WHERE request_key=$1 AND local_date=$2`, [key, target.localDate, ["rows", String(hour)], legacy]);
    const { snapshot } = await loadMetRetainedDay(target, { ...opts, store: b });
    expect(snapshot.hours[7].metCapture).toBeUndefined();
    expect(snapshot.hours[7].weather.temperature).toMatchObject({ value: null, notes: ["MET_NOT_CAPTURED"] });
  });
  it("sweeps bounded batches without deleting actively leased HTTP or day rows", async () => {
    await first.query(`INSERT INTO met_forecast_http(request_key,purge_at)
      SELECT 'sweep-'||n,$1 FROM generate_series(1,130) n`, [new Date(start - 1)]);
    const key = "sweep-active";
    await first.query("INSERT INTO met_forecast_http(request_key,purge_at,lease_owner,lease_until) VALUES($1,$2,$3,$4)", [key, new Date(start - 1), randomUUID(), new Date(start + 1000)]);
    await first.query("INSERT INTO met_forecast_days(request_key,local_date,record,purge_at) VALUES($1,$2,'{}',$3)", [key, date, new Date(start - 1)]);
    await a.claim("sweeper", start, 1000);
    const count = await first.query("SELECT count(*)::int AS count FROM met_forecast_http WHERE request_key LIKE 'sweep-%'");
    expect(count.rows[0].count).toBe(31);
    expect((await first.query("SELECT 1 FROM met_forecast_days WHERE request_key=$1", [key])).rowCount).toBe(1);
  });
});
