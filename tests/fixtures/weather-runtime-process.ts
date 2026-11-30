/** Explicit offline child-process fixture. Fixed provider URLs still pass through the real service. */
import { Pool } from "pg";
import { createWeatherEvidenceService } from "../../src/server/source-loader/evidence-service";
import { createPostgresWeatherRuntimeStore } from "../../src/server/cache/weather-runtime";
import { evidenceFields, type EvidenceProfile } from "../../src/server/providers/weather-evidence/fields";
import { readSourceConfig } from "../../src/server/source-loader/config";

const schema = process.env.HIKARI_WEATHER_TEST_SCHEMA;
if (!schema || !/^weather_test_[a-f0-9]+$/.test(schema)) throw new Error("INVALID_TEST_SCHEMA");
const url = new URL(process.env.HIKARI_TEST_DATABASE_URL ?? "");
if (!/test/i.test(url.pathname)) throw new Error("ISOLATED_TEST_DATABASE_REQUIRED");
const pool = new Pool({ connectionString: url.toString(), options: `-c search_path=${schema}`, max: 8 });
const initial = Date.parse("2026-11-17T00:00:00Z");
let calls = 0;
const fetcher: typeof fetch = async (input) => {
  calls++; const url = new URL(String(input));
  await new Promise((resolve) => setTimeout(resolve, 40));
  if (url.pathname.endsWith("meta.json")) return new Response(JSON.stringify({ last_run_initialisation_time: initial / 1000 - 21600, last_run_modification_time: initial / 1000 - 1800, last_run_availability_time: initial / 1000 - 1200, update_interval_seconds: 21600 }));
  const profile: EvidenceProfile = url.hostname.includes("air-quality") ? "cams" : url.searchParams.get("models") === "ecmwf_ifs" ? "ecmwf" : "gfs";
  const fields = evidenceFields(profile, [850]).filter((f) => url.searchParams.get("hourly")!.split(",").includes(f.upstream));
  return new Response(JSON.stringify({ latitude: 28.68, longitude: 115.86, elevation: 0, utc_offset_seconds: 28800,
    hourly_units: Object.fromEntries([["time", "unixtime"], ...fields.map((f) => [f.upstream, f.unit === "W/m2" ? "W/m²" : profile === "cams" && f.field === "aerosolOpticalDepth550" ? "" : f.unit])]),
    hourly: Object.fromEntries([["time", [initial / 1000, initial / 1000 + 3600]], ...fields.map((f) => [f.upstream, [f.field === "weatherCode" ? 1 : 20, f.field === "weatherCode" ? 1 : 20]])]) }));
};
try {
  const service = createWeatherEvidenceService({ clock: () => initial, config: readSourceConfig({ NODE_ENV: "test", HIKARI_MET_ENABLED: "false" }), runtimeStore: createPostgresWeatherRuntimeStore({ pool }), fetcher });
  const { evidence } = await service({ target: { locationId: "geonames:1800163", localDate: "2026-11-17", latitude: 28.68, longitude: 115.86 },
    range: { start: new Date(initial).toISOString(), end: new Date(initial + 3_600_000).toISOString() }, run: { kind: "latest-composite" },
    samplingPlan: { id: "cross-process", version: "fixture-v1", points: [{ id: "observer", latitude: 28.68, longitude: 115.86 }], pressureLevelsHpa: [850] } });
  process.stdout.write(JSON.stringify({ pid: process.pid, evidenceId: evidence.id, calls }));
} finally { await pool.end(); }
