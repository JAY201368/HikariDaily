import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { Pool } from "pg";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { shanghaiDate } from "../../src/domain/time";
import { closeDatabase } from "../../src/server/workspace/db";
import { loadWeatherEvidenceWithValidation } from "../../src/server/source-loader/evidence-service";

/** Explicitly opt-in, small free-only probe. Never loads .env or touches the app database. */
const probe = process.env.HIKARI_WEATHER_LIVE_PROBE === "1" ? it : it.skip;
probe("normal entry performs a minimal free GFS/CAMS partition and metadata probe", async () => {
  const testUrl = new URL(process.env.HIKARI_TEST_DATABASE_URL ?? "");
  if (!["postgres:", "postgresql:"].includes(testUrl.protocol) || !/test/i.test(testUrl.pathname)) throw new Error("ISOLATED_TEST_DATABASE_REQUIRED");
  if (process.env.HIKARI_DATABASE_URL) {
    const main = new URL(process.env.HIKARI_DATABASE_URL);
    if (main.host === testUrl.host || main.pathname === testUrl.pathname) throw new Error("TEST_HOST_AND_DATABASE_MUST_DIFFER");
  }
  const pool = new Pool({ connectionString: testUrl.toString(), max: 2 }), schema = `weather_live_test_${randomUUID().replaceAll("-", "")}`;
  const keys = ["HIKARI_DATABASE_URL", "HIKARI_SOURCE_MODE", "HIKARI_SOURCE_CACHE", "HIKARI_GFS_ENABLED", "HIKARI_CAMS_ENABLED", "HIKARI_SUNSET_ENABLED", "HIKARI_MET_ENABLED", "HIKARI_OPEN_METEO_TIER", "HIKARI_OPEN_METEO_API_KEY"];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    await pool.query(`CREATE SCHEMA ${schema}`); await pool.query(`SET search_path=${schema}`);
    await pool.query(await readFile(new URL("../../src/server/workspace/migrations/023_weather_evidence_runtime.sql", import.meta.url), "utf8"));
    await closeDatabase();
    testUrl.searchParams.set("options", `-c search_path=${schema}`);
    Object.assign(process.env, { HIKARI_DATABASE_URL: testUrl.toString(), HIKARI_SOURCE_MODE: "live", HIKARI_SOURCE_CACHE: "postgres", HIKARI_GFS_ENABLED: "true", HIKARI_CAMS_ENABLED: "true", HIKARI_SUNSET_ENABLED: "false", HIKARI_MET_ENABLED: "false", HIKARI_OPEN_METEO_TIER: "free" });
    delete process.env.HIKARI_OPEN_METEO_API_KEY;
    const start = Math.ceil(Date.now() / 3_600_000) * 3_600_000;
    const request = { target: { locationId: "geonames:1800163", localDate: shanghaiDate(start), latitude: 28.68, longitude: 115.86 },
      range: { start: new Date(start).toISOString(), end: new Date(start + 3_600_000).toISOString() }, run: { kind: "latest-composite" as const },
      samplingPlan: { id: "explicit-minimal-free-runtime-probe", version: "probe-v1", points: [{ id: "observer", latitude: 28.68, longitude: 115.86 }], pressureLevelsHpa: [850] } };
    const result = await loadWeatherEvidenceWithValidation(request);
    const selected = result.validation.sourceValidations.filter((v) => ["gfs-spatial", "gfs-observer", "cams-spatial", "cams-observer"].includes(v.partition));
    expect(selected.map((v) => [v.partition, v.method, v.errorCode])).toEqual([["gfs-spatial", "fetch", null], ["gfs-observer", "fetch", null], ["cams-spatial", "fetch", null], ["cams-observer", "fetch", null]]);
    expect(result.validation.metadataValidations).toHaveLength(5);
    expect(result.validation.metadataValidations.every((v) => v.errorCode === null && v.method === "fetch")).toBe(true);
    expect(result.evidence.series.some((s) => s.field === "aerosolOpticalDepth550" && s.samples.some((p) => p.value !== null))).toBe(true);
    expect(result.evidence.series.filter((s) => s.pressureHpa !== null)).toHaveLength(2);
    expect(result.evidence.series.every((s) => s.issuedAt === null && s.runIdentity === "latest-composite")).toBe(true);
    const repeat = await loadWeatherEvidenceWithValidation(request);
    expect(repeat.evidence.id).toBe(result.evidence.id);
    expect(repeat.validation.sourceValidations.filter((v) => selected.some((s) => s.partition === v.partition)).every((v) => v.method === "cache" && v.chargedUnits === 0)).toBe(true);
    const ledger = await pool.query("SELECT request_kind,state,outcome,count(*)::int AS requests,sum(units)::text AS units FROM weather_runtime_requests GROUP BY request_kind,state,outcome ORDER BY request_kind");
    console.info(JSON.stringify({ probe: "free-runtime-v1", checkedAt: result.validation.checkedAt, points: 1, pressureLevels: 1,
      sourceValidations: selected, metadataValidations: result.validation.metadataValidations, seriesCount: result.evidence.series.length, ledger: ledger.rows }));
  } finally {
    await closeDatabase(); for (const key of keys) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
    await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await pool.end();
  }
}, 90_000);
