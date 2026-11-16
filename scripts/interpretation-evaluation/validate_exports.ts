import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { WeatherEvidenceSchema } from "../../src/domain/schemas/evidence";

const research = resolve("research/interpretation");
const cache = process.env.HIKARI_EVALUATION_CACHE ?? resolve(homedir(), "Library/Caches/HikariDaily/interpretation-evaluation");
const exportDir = process.argv.includes("--spatial") ? "exports-spatial" : "exports";
let files = 0, series = 0, intervalSamples = 0;
for (const name of readdirSync(resolve(research, exportDir)).filter((n) => n.endsWith(".json"))) {
  const manifest = JSON.parse(readFileSync(resolve(research, exportDir, name), "utf8"));
  const bytes = readFileSync(resolve(cache, manifest.asset.cachePath));
  if (createHash("sha256").update(bytes).digest("hex") !== manifest.asset.sha256) throw new Error("Export hash mismatch: " + name);
  const evidence = WeatherEvidenceSchema.parse(JSON.parse(gunzipSync(bytes).toString("utf8")));
  if (exportDir === "exports-spatial") {
    if (evidence.samplingPlan.points.length !== 209) throw new Error("Spatial plan does not have 208 native-grid points plus observer");
    const observer = evidence.samplingPlan.points.find((point) => point.id === "observer");
    if (!observer || observer.latitude !== evidence.target.latitude || observer.longitude !== evidence.target.longitude) throw new Error("Exact observer point missing");
    const aod = evidence.series.filter((entry) => entry.field === "aerosolOpticalDepth550");
    if (new Set(aod.map((entry) => JSON.stringify(entry.grid.nativeCell))).size < 208) throw new Error("Spatial AOD support was replicated or collapsed");
    if (new Set(aod.map((entry) => entry.samples[0]?.value)).size < 10) throw new Error("Spatial AOD values were replicated");
  }
  files++;
  series += evidence.series.length;
  intervalSamples += evidence.series.flatMap((s) => s.samples.filter((sample) => sample.validRange !== null)).length;
  for (const point of evidence.samplingPlan.points) {
    for (const field of ["aerosolOpticalDepth550", "cloudCoverPressure", "geopotentialHeight", "visibility", "shortwaveRadiation", "directRadiationHorizontal", "diffuseRadiation"]) {
      if (!evidence.series.some((s) => s.pointId === point.id && s.field === field && s.samples.some((sample) => sample.value !== null))) throw new Error("Required historical input missing: " + field);
    }
  }
  if (evidence.failures.length) throw new Error("Historical source failures remain: " + name);
  for (const s of evidence.series) {
    if (Date.parse(s.issuedAt) >= Date.parse(evidence.requestedRange.start)) throw new Error("Forecast run is not before observation");
    if (s.runIdentity !== "exact-run") throw new Error("Historical run was not bound");
    if (Date.parse(s.issuedAt!) >= Date.parse(evidence.requestedRange.start)) throw new Error("Historical run after observation");
    if (s.nativeStepSeconds !== null) throw new Error("Research sampling was substituted for native cadence");
    if (s.temporalSemantics.startsWith("interval-") && s.samples.some((sample) => !sample.validRange)) throw new Error("Interval support lost");
  }
}
if (!files) throw new Error("No actual historical exports found");
console.log(JSON.stringify({ files, series, intervalSamples, result: "WeatherEvidenceSchema accepted actual historical exports" }));
