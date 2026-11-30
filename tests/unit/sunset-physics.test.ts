import { describe, expect, it } from "vitest";
import { assessPhysicalSunset, createPhysicalSunsetSamplingPlan, DEFAULT_PHYSICAL_SUNSET_PARAMETERS,
  physicalSunsetLevel, validatePhysicalSunsetParameters, type PhysicalSunsetParameters } from "../../src/domain/photography";
import { createPhysicalSunsetInterpretation } from "../../src/content/interpret/sunset-words";
import { calculateSolarEvents } from "../../src/domain/solar";
import { shanghaiIso } from "../../src/domain/time";
import { evidenceCoverage } from "../../src/domain/normalization/evidence";
import type { EvidenceSeries, WeatherEvidence } from "../../src/domain/schemas/evidence";
import { createFieldContext, createRegistry, cloudExtinction, layerBounds } from "../../src/domain/photography/sunset-physics/evidence";
import { createSpatialInterpolator, createSpatialLocator, destination, direction, geometricHeight, position, sphereExit } from "../../src/domain/photography/sunset-physics/geometry";
import { traceAtmosphericPath } from "../../src/domain/photography/sunset-physics/optics";
import { assessSky } from "../../src/domain/photography/sunset-physics/sky";
import { PhysicalSunsetSchema } from "../../src/server/journal/generation/model-schemas";

const defaults = DEFAULT_PHYSICAL_SUNSET_PARAMETERS;
const target = { locationId: "geonames:1", localDate: "2022-04-03", latitude: 53.14, longitude: 8.22 };
const solar = calculateSolarEvents(target.localDate, target), sunset = Date.parse(solar.sunset!);
const iso = (offsetMinutes: number) => shanghaiIso(sunset + offsetMinutes * 60000);
const fast: PhysicalSunsetParameters = { ...structuredClone(defaults), parameterVersion: "synthetic-physics-v1-uncalibrated",
  calibration: "uncalibrated", calibrationReference: null,
  pressureLevelsHpa: [850, 500, 200], azimuthStepDegrees: 90, elevationEdgesDegrees: [0, 30, 90],
  cloudCorrelationLengthM: 50000,
  geometryStepMinutes: 15, beforeSunsetMinutes: 15, afterSunsetMinutes: 15 };

/** Entirely synthetic regular spatial field. Real provider metadata/GRIB and
 * quantitative evaluation remain T02/T03/T09 evidence, not these regressions. */
function fixture(parameters = fast, fullDay = false, site = target, plan?: WeatherEvidence["samplingPlan"]): WeatherEvidence {
  const points = plan?.points ?? [];
  if (!plan) {
    // ~220 x 200 km grid, including an exact observer. Covers both optical paths.
    for (let lat = -12; lat <= 12; lat += 2) for (let lon = -21; lon <= 21; lon += 3)
      points.push({ id: lat === 0 && lon === 0 ? "observer" : `p${lat}/${lon}`, latitude: site.latitude + lat, longitude: site.longitude + lon });
  }
  const siteSunset = Date.parse(calculateSolarEvents(site.localDate, site).sunset!);
  const dayStart = Date.parse(`${site.localDate}T00:00:00+08:00`);
  const start = fullDay ? dayStart : Math.floor((siteSunset - Math.max(60, parameters.beforeSunsetMinutes) * 60000) / 3600000) * 3600000;
  const end = fullDay ? dayStart + 86400000 : Math.ceil((siteSunset + Math.max(60, parameters.afterSunsetMinutes) * 60000) / 3600000) * 3600000;
  const heights = new Map(defaults.pressureLevelsHpa.map((pressure, i) => [pressure, [100, 750, 1500, 3000, 4200, 5500, 7200, 9200, 10400, 12000, 14000, 16200][i]]));
  const series: EvidenceSeries[] = [];
  for (const point of points) {
    const fields: [string, string, number, number | null][] = [
      ...parameters.pressureLevelsHpa.flatMap((pressure): [string, string, number, number][] => [
        ["cloudCoverPressure", "%", pressure === 500 ? 40 : 0, pressure], ["geopotentialHeight", "m", heights.get(pressure)!, pressure]]),
      ["aerosolOpticalDepth550", "1", 0.03, null],
      ...(point.id === "observer" ? [["weatherCode", "wmo code", 1, null], ["windSpeed", "m/s", 2, null], ["precipitation", "mm", 0, null]] as [string, string, number, null][] : []),
    ];
    for (const [field, unit, value, pressureHpa] of fields) {
      const rain = field === "precipitation";
      series.push({ id: `${point.id}/${field}/${pressureHpa ?? "surface"}`, sourceId: field === "aerosolOpticalDepth550" ? "synthetic-cams" : "synthetic-gfs",
        provider: "synthetic", dataset: "synthetic only", model: field === "aerosolOpticalDepth550" ? "cams" : "gfs", upstreamLineage: ["synthetic"],
        field, unit, rawUnit: unit, pressureHpa, pointId: point.id,
        grid: { requested: point, nativeCell: point, nativeCellStatus: "verified", responseReference: point, nativeResolutionDegrees: 2, selection: "nearest", elevationM: 0 },
        issuedAt: "2022-04-02T12:00:00Z", runIdentity: "exact-run", fetchedAt: "2026-11-16T12:00:00Z", checkedAt: "2026-11-16T12:00:00Z",
        nativeStepSeconds: 3600, outputStepSeconds: 3600, temporalSemantics: rain ? "preceding-hour-sum" : "instant",
        derivation: { status: "native", method: null, inputFields: [], references: ["https://example.com/synthetic"] },
        attributionUrl: "https://example.com/synthetic", notes: ["Synthetic physics regression only."],
        samples: Array.from({ length: (end - start) / 3600000 }, (_, i) => ({ validTime: shanghaiIso(start + (i + Number(rain)) * 3600000),
          validRange: rain ? { start: shanghaiIso(start + i * 3600000), end: shanghaiIso(start + (i + 1) * 3600000) } : null,
          value, state: "ok", reasonCode: null })),
      });
    }
  }
  const requestedRange = { start: shanghaiIso(start), end: shanghaiIso(end) };
  return { schemaVersion: "weather-evidence-v1", id: "synthetic-spatial-physics-v1", target: site, requestedRange,
    samplingPlan: plan ?? { id: "synthetic-regular-grid", version: "1", points, pressureLevelsHpa: parameters.pressureLevelsHpa },
    series, actualCoverage: evidenceCoverage(series, requestedRange), comparisons: [], failures: [] };
}
function set(e: WeatherEvidence, field: string, value: number | null, pressure?: number) {
  for (const s of e.series.filter((s) => s.field === field && (pressure === undefined || s.pressureHpa === pressure))) {
    for (const sample of s.samples) { sample.value = value; sample.state = value === null ? "missing" : "ok"; }
  }
}
const assess = (e = fixture(), now: string | number = iso(-30), parameters = fast) =>
  assessPhysicalSunset({ evidence: e, solar: calculateSolarEvents(e.target.localDate, e.target), now, pointId: "observer", parameters });
const layers = (a: ReturnType<typeof assess>) => a.sequence.flatMap((f) => f.directions.flatMap((d) => d.cells.flatMap((c) => c.layers)));

describe("physical sunset optics, geometry and input support", () => {
  it("provides a versioned 61-point/12-layer plan and complete, validated calibration parameters", () => {
    const plan = createPhysicalSunsetSamplingPlan({ target });
    expect(plan.points).toHaveLength(61); expect(plan.pressureLevelsHpa).toHaveLength(12);
    expect(plan.points[0]).toMatchObject({ id: "observer", latitude: target.latitude, longitude: target.longitude });
    expect(createPhysicalSunsetSamplingPlan({ target })).toEqual(plan);
    expect(defaults).toMatchObject({ maximumInterpolationKm: 650, parameterVersion: "physical-sunset-parameters-t09-v4" });
    for (const maximumInterpolationKm of [350, 500, 650, 1000])
      expect(() => validatePhysicalSunsetParameters({ ...defaults, maximumInterpolationKm })).not.toThrow();
    expect([0, 0.001, 0.004, 0.16, 0.28].map((s) => physicalSunsetLevel(s, defaults))).toEqual([1, 2, 3, 4, 5]);
    for (const patch of [{ minimumCoverage: NaN }, { cloudSingleScatteringAlbedo: 2 }, { levelThresholds: [0.2, 0.1, 0.4, 0.5] },
      { observerElevationM: Infinity }, { calibration: "calibrated", calibrationReference: null }, { maximumInterpolationKm: 0 }, { maximumInterpolationKm: 1001 }])
      expect(() => validatePhysicalSunsetParameters({ ...structuredClone(defaults), ...patch } as PhysicalSunsetParameters)).toThrow(/晚霞参数/);
  });
  it("decodes both new method records and archived v1 records with the old distance cap", () => {
    const evidence = fixture();
    evidence.series = [];
    evidence.actualCoverage = [];
    const assessment = assess(evidence);
    expect(PhysicalSunsetSchema.parse(assessment).methodVersion).toBe("sunset-physics-methods-v2");
    const archived = { ...assessment, methodVersion: "sunset-physics-methods-v1", parameterVersion: "physical-sunset-parameters-t09-v3",
      parameters: { ...assessment.parameters, parameterVersion: "physical-sunset-parameters-t09-v3", maximumInterpolationKm: 350 } };
    expect(PhysicalSunsetSchema.parse(archived)).toEqual(archived);
  });
  it("covers the production 61-point hull across all rings, edges and bearings", () => {
    const { points } = createPhysicalSunsetSamplingPlan({ target });
    const { maximumInterpolationKm, earthRadiusM } = defaults;
    const locate = createSpatialLocator(points, target, maximumInterpolationKm, earthRadiusM);
    const interpolate = createSpatialInterpolator(points, target, maximumInterpolationKm, earthRadiusM);
    // The exact outer edge midpoint is on the projected chord between two samples.
    const edgeMidpoint = Math.atan(Math.tan(1100 * 1000 / earthRadiusM) * Math.cos(Math.PI / 12)) * earthRadiusM / 1000;
    for (let az = 0; az < 360; az += 15) {
      const outerEdge = az % 30 === 0 ? 1100 : edgeMidpoint;
      for (const km of [0, 25, 75, 80, 150, 200, 225, 250, 450, 750, 900, 1025, 1050, outerEdge]) {
        const query = destination(target, az, km, earthRadiusM);
        const result = locate(query), label = `${km} km at ${az}°`;
        expect(result.reason, label).toBe("ok");
        expect(result.stencil, label).toEqual(interpolate(query));
        expect(result.stencil!.every(({ weight }) => weight > 0), label).toBe(true);
        expect(result.stencil!.reduce((sum, { weight }) => sum + weight, 0), label).toBeCloseTo(1, 12);
      }
      expect(locate(destination(target, az, 1150, earthRadiusM))).toEqual({ stencil: null, reason: "outside-hull" });
    }
  });
  it("covers a co-circular 2° by 3° rectangle without interpolation gaps", () => {
    const center = { latitude: 0, longitude: 0 };
    const points = [-1, 1].flatMap(latitude => [-1.5, 1.5].map(longitude => ({ latitude, longitude })));
    const locate = createSpatialLocator(points, center, 650, defaults.earthRadiusM);
    for (let i = -9; i <= 9; i++) for (let j = -14; j <= 14; j++) {
      const result = locate({ latitude: i / 10, longitude: j / 10 });
      expect(result.reason, `${i}/${j}`).toBe("ok");
      expect(result.stencil!.reduce((sum, { weight }) => sum + weight, 0)).toBeCloseTo(1, 12);
    }
    expect(locate({ latitude: 1.1, longitude: 0 }).reason).toBe("outside-hull");
  });
  it("resolves coincident samples by original index and diagnoses degenerate or unsupported lookups", () => {
    const center = { latitude: 0, longitude: 0 }, radius = defaults.earthRadiusM;
    const duplicate = destination(center, 0, 0.00005, radius);
    const east = destination(center, 90, 50, radius), north = destination(center, 0, 150, radius);
    const sparse = createSpatialLocator([center, duplicate, east], center, 30, radius);
    expect(sparse(duplicate)).toEqual({ stencil: [{ index: 0, weight: 1 }], reason: "ok" });
    expect(sparse(north).reason).toBe("insufficient-points");
    expect(sparse({ latitude: 0, longitude: 180 }).reason).toBe("antipode");
    const locate = createSpatialLocator([center, east, north], center, 30, radius);
    const edge = locate(destination(center, 90, 25, radius));
    expect(edge.reason).toBe("ok");
    expect(edge.stencil!.map(({ index }) => index).sort()).toEqual([0, 1]);
    expect(locate(destination(center, 45, 20, radius))).toEqual({ stencil: null, reason: "vertex-distance-exceeded" });
    expect(locate(destination(center, 270, 20, radius))).toEqual({ stencil: null, reason: "outside-hull" });
  });
  it("assesses multi-layer clouds with separately snapped production GFS and CAMS grids", () => {
    const site = { ...target, latitude: 31.23, longitude: 121.47 };
    const plan = createPhysicalSunsetSamplingPlan({ target: site });
    const evidence = fixture(defaults, false, site, plan);
    const points = new Map(plan.points.map(point => [point.id, point]));
    for (const s of evidence.series) {
      const point = points.get(s.pointId)!;
      const step = s.field === "aerosolOpticalDepth550" ? 0.4 : 0.25;
      const snap = (value: number) => Math.round(value / step) * step;
      s.grid = { ...s.grid, nativeCell: null, nativeCellStatus: "unavailable",
        responseReference: { latitude: snap(point.latitude), longitude: snap(point.longitude) }, nativeResolutionDegrees: step };
      if (s.field === "cloudCoverPressure" && [400, 500, 600].includes(s.pressureHpa!)) {
        // Keep a sunward edge to the cloud bank and exercise all three layers.
        const fraction = point.longitude <= site.longitude + 0.3 ? 35 : 0;
        for (const sample of s.samples) sample.value = fraction;
      }
    }
    const siteSolar = calculateSolarEvents(site.localDate, site);
    const result = assessPhysicalSunset({ evidence, solar: siteSolar, now: Date.parse(siteSolar.sunset!) - 3600000, pointId: "observer" });
    expect(result.overall.coverageFraction).toBeGreaterThanOrEqual(0.99);
    expect(result.overall.level).not.toBeNull();
    expect(result.windows.length).toBeGreaterThan(0);
    const allLayers = layers(result);
    for (const pressure of [400, 500, 600])
      expect(allLayers.some(l => l.pressureHpa === pressure && l.cloudFraction! > 0 && l.state === "assessed")).toBe(true);
    expect([...new Set([...result.unknowns, ...allLayers.flatMap(l => l.unknowns)])].filter(note =>
      /未收敛|空间支持|采样支持|真实网格支持|插值上限/.test(note))).toEqual([]);
  }, 30_000);
  it("distinguishes receiver and ray gaps from missing heights within the hull", () => {
    const points = [{ id: "observer", latitude: target.latitude, longitude: target.longitude },
      ...[0, 90].map(az => ({ id: `p${az}`, ...destination(target, az, 150, fast.earthRadiusM) }))];
    const p = { ...fast, maximumInterpolationKm: 30 };
    const plan = { id: "sparse-triangle", version: "1", points, pressureLevelsHpa: p.pressureLevelsHpa };
    const evidence = fixture(p, false, target, plan);
    const ctx = createFieldContext(evidence, sunset, target, p, createRegistry());
    const rayAt = (bearing: number, field: typeof ctx) => {
      const q = destination(target, bearing, 20, p.earthRadiusM);
      return traceAtmosphericPath(position(q, 5500, p.earthRadiusM), direction(q, 0, 90), 1000, field, p, 500);
    };
    expect(rayAt(45, ctx).unknowns).toEqual(["部分光路所经空间网格间距超出插值上限。"]);
    expect(rayAt(315, ctx).unknowns).toEqual(["部分光路超出真实空间采样支持。"]);
    const skies = assessSky(ctx, target, 0, sunset, p);
    const unknowns = (azIndex: number) => skies[azIndex].cells[0].layers.find(l => l.pressureHpa === 500)!.unknowns;
    expect(unknowns(0)).toEqual(["受光云位置所在高空网格间距超出插值上限。"]);
    expect(unknowns(3)).toEqual(["受光云位置超出高度场空间支持。"]);

    const wide = { ...p, maximumInterpolationKm: 300 };
    evidence.series = evidence.series.filter(s => s.field !== "geopotentialHeight" || s.pressureHpa !== 500 || s.pointId === "observer");
    const missing = createFieldContext(evidence, sunset, target, wide, createRegistry());
    expect(assessSky(missing, target, 0, sunset, wide)[0].cells[0].layers.find(l => l.pressureHpa === 500)!.unknowns)
      .toEqual(expect.arrayContaining(["参数要求的压力层缺少位势高度。", "受光云位置缺少该压力层位势高度。"]));

    for (const s of evidence.series.filter(s => s.field === "aerosolOpticalDepth550")) {
      if (s.pointId === "observer") s.grid.nativeCell = destination(target, 225, 50, p.earthRadiusM);
    }
    const aerosol = createFieldContext(evidence, sunset, target, p, createRegistry()).locateAt(target);
    expect(aerosol.cloudReason).toBe("ok");
    expect(aerosol.column?.unknowns).toContain("气溶胶光路所经网格间距超出插值上限。");
  });
  it("uses spherical rays, a geometric horizon and MSL geopotential conversion", () => {
    const height = geometricHeight(12000, defaults.earthRadiusM);
    expect(height).toBeGreaterThan(12000); expect(height).toBeLessThan(12030);
    const origin = position(target, height, defaults.earthRadiusM);
    expect(sphereExit(origin, direction(target, 270, 90), defaults.earthRadiusM + 80000)).toBeCloseTo(80000 - height, 5);
    const ctx = createFieldContext(fixture(), sunset, target, fast, createRegistry());
    const ray = direction(target, 270, -10), length = sphereExit(origin, ray, defaults.earthRadiusM + 80000)!;
    const path = traceAtmosphericPath(origin, ray, length, ctx, fast, 200);
    expect(path.geometricBlocked).toBe(true); expect(path.transmission).toEqual([0, 0, 0]);
  });
  it("integrates dimensionless molecular and aerosol optical depth along a vertical path", () => {
    const e = fixture(); set(e, "cloudCoverPressure", 0);
    const ctx = createFieldContext(e, sunset, target, fast, createRegistry());
    const ray = direction(target, 0, 90), origin = position(target, 0, fast.earthRadiusM);
    const path = traceAtmosphericPath(origin, ray, fast.atmosphereTopM, ctx, fast, 850);
    expect(path.state).toBe("assessed");
    expect(path.aerosolOpticalDepth![1]).toBeCloseTo(0.03, 4);
    expect(path.rayleighOpticalDepth![1]).toBeCloseTo(fast.rayleighSeaLevel550PerM * fast.rayleighScaleHeightM * (1 - Math.exp(-10)), 4);
    expect(path.rayleighOpticalDepth![0] / path.rayleighOpticalDepth![2]).toBeCloseTo((650 / 450) ** 4, 8);
    expect(path.transmission![1]).toBeCloseTo(Math.exp(-path.rayleighOpticalDepth![1] - 0.03), 4);
    expect(cloudExtinction(0, fast)).toBe(0); expect(cloudExtinction(1, fast)).toBeCloseTo(fast.cloudConditionalExtinctionPerM, 10);
  });
  it("does not extrapolate spatial support and keeps Rayleigh when other path components are missing", () => {
    const locate = createSpatialInterpolator([{ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 1 }, { latitude: 1, longitude: 0 }],
      { latitude: 0, longitude: 0 }, 350, fast.earthRadiusM);
    expect(locate({ latitude: 0.2, longitude: 0.2 })?.reduce((s, v) => s + v.weight, 0)).toBeCloseTo(1);
    expect(locate({ latitude: -0.2, longitude: 0.2 })).toBeNull();
    const e = fixture(); set(e, "aerosolOpticalDepth550", null);
    const ctx = createFieldContext(e, sunset, target, fast, createRegistry());
    const path = traceAtmosphericPath(position(target, 5500, fast.earthRadiusM), direction(target, 0, 90), 74500, ctx, fast, 500);
    expect(path.transmission).toBeNull(); expect(path.aerosolOpticalDepth).toBeNull();
    expect(path.rayleighTransmission![0]).toBeLessThan(1); expect(path.cloudOpticalDepth).not.toBeNull();
    const displaced = fixture();
    for (const s of displaced.series.filter((s) => s.field === "aerosolOpticalDepth550"))
      s.grid.nativeCell = { latitude: s.grid.nativeCell!.latitude, longitude: s.grid.nativeCell!.longitude + 90 };
    const native = createFieldContext(displaced, sunset, target, fast, createRegistry()).at(target)!;
    expect(native.aerosol).toBeNull();
    expect(native.unknowns).toContain("气溶胶光路超出其真实网格支持。");
    expect(native.layers.find((l) => l.pressureHpa === 500)!.fraction).toBe(0.4);
  });
  it("keeps cloud-height source/run/time/grid pairing strict and handles below-ground levels", () => {
    const e = fixture();
    for (const s of e.series.filter((s) => s.field === "geopotentialHeight" && s.pressureHpa === 500)) s.model = "wrong-model";
    const ctx = createFieldContext(e, sunset, target, fast, createRegistry());
    expect(ctx.at(target)!.layers.find((l) => l.pressureHpa === 500)!.fraction).toBeNull();
    const underground = fixture(); underground.series.forEach((s) => { s.grid.elevationM = 2000; });
    const c = createFieldContext(underground, sunset, target, fast, createRegistry()).at(target)!;
    expect(layerBounds(c, 0, fast)).toBeNull();
    expect(layerBounds(c, 1, fast)![0]).toBe(2000);
    expect(layers(assess(underground)).filter((l) => l.pressureHpa === 850).every((l) => l.state === "underground")).toBe(true);
  });
});

describe("physical sunset complete sequence and deterministic expression", () => {
  it("propagates parameter-required layers missing from a smaller input plan", () => {
    const parameters = { ...fast, parameterVersion: "synthetic-missing-requested-layers", pressureLevelsHpa: [...defaults.pressureLevelsHpa] };
    const a = assess(fixture(), iso(-30), parameters);
    expect(a.overall.level).toBeNull(); expect(a.overall.coverageFraction).toBe(0);
    expect(a.sequence[0].directions[0].cells[0].layers.map((l) => l.pressureHpa)).toEqual(defaults.pressureLevelsHpa);
    expect(a.unknowns.join(" ")).toContain("参数要求的压力层");
  });
  it("preserves two optical paths, every direction/layer, source supports and reproducible identities without mutation", () => {
    const e = fixture(), original = structuredClone(e), a = assess(e);
    expect(assess(e)).toEqual(a); expect(e).toEqual(original);
    expect(a.overall.level).not.toBeNull(); expect(a.overall.coverageFraction).toBeGreaterThan(0.99);
    expect(a.sequence.length).toBeGreaterThanOrEqual(2); expect(a.sequence.every((f) => f.directions.length === 4)).toBe(true);
    expect(a.sequence[0].directions.flatMap((d) => d.cells).reduce((sum, c) => sum + c.solidAngleSr, 0)).toBeCloseTo(2 * Math.PI);
    expect(layers(a).some((l) => l.sunPath?.transmission !== null && l.viewPath?.transmission !== null && l.score! > 0)).toBe(true);
    expect(a.weatherSupport.every((s) => s.supportRange && s.grid.nativeCellStatus === "verified")).toBe(true);
    expect(a.approximations.map((s) => s.id)).toContain("A05"); expect(a.parameters.calibration).toBe("uncalibrated");
    expect(a.overall.score!).toBeLessThan(a.peak!.score);
    const changed = structuredClone(e); set(changed, "aerosolOpticalDepth550", 0.8);
    const hazy = assess(changed);
    expect(hazy.input.evidenceHash).not.toBe(a.input.evidenceHash);
    expect(hazy.overall.score!).toBeLessThan(a.overall.score!);
  }, 20000);
  it("uses multi-layer obstruction on both paths, not cloud amount as optical depth", () => {
    const clear = fixture(), a = assess(clear);
    const blocked = fixture(); set(blocked, "cloudCoverPressure", 100, 850);
    const b = assess(blocked);
    const highA = layers(a).filter((l) => l.pressureHpa === 500 && l.viewPath?.transmission);
    const highB = layers(b).filter((l) => l.pressureHpa === 500 && l.viewPath?.transmission);
    expect(highB[0].viewPath!.cloudOpticalDepth!).toBeGreaterThan(highA[0].viewPath!.cloudOpticalDepth!);
    expect(highB[0].score!).toBeLessThan(highA[0].score!);
    const cloudierSun = layers(b).filter((l) => l.sunPath?.cloudOpticalDepth && l.sunPath.cloudOpticalDepth > 0);
    expect(cloudierSun.length).toBeGreaterThan(0);
    const differentOptics = assess(clear, iso(-30), { ...fast, parameterVersion: "synthetic-cloud-optics", cloudConditionalExtinctionPerM: 0.0001 });
    expect(differentOptics.input.parameterHash).not.toBe(a.input.parameterHash);
    expect(differentOptics.overall.score).not.toBe(a.overall.score);
  }, 20000);
  it("keeps unknown distinct from a known cloud-free lowest grade and retains partial geometry", () => {
    const clear = fixture(); set(clear, "cloudCoverPressure", 0);
    expect(assess(clear).overall).toMatchObject({ score: 0, level: 1, coverageFraction: 1 });
    const missing = fixture(); set(missing, "aerosolOpticalDepth550", null);
    const a = assess(missing);
    expect(a.overall.level).toBeNull(); expect(a.selection.state).toBe("unknown");
    expect(a.sequence.every((f) => f.observerSolar.altitudeDegrees !== null)).toBe(true);
    expect(layers(a).some((l) => l.sunPath?.rayleighTransmission && l.sunPath.rayleighTransmission[0] < 1)).toBe(true);
    const gap = fixture(); set(gap, "cloudCoverPressure", null, 500);
    expect(assess(gap).overall.level).toBeNull();
  }, 20000);
  it("propagates stale, conflicting and misaligned inputs rather than borrowing another source", () => {
    for (const mode of ["stale", "conflict", "range", "grid", "issuedAt"] as const) {
      const e = fixture();
      for (const s of e.series.filter((s) => s.field === "cloudCoverPressure" && s.pressureHpa === 500)) {
        if (mode === "stale") s.samples.forEach((sample) => { sample.state = "stale"; });
        if (mode === "range") s.samples.forEach((sample) => { sample.validTime = shanghaiIso(Date.parse(sample.validTime) + 60000); });
        if (mode === "grid") s.grid.nativeCell = { latitude: s.grid.nativeCell!.latitude + 0.1, longitude: s.grid.nativeCell!.longitude };
        if (mode === "issuedAt") s.issuedAt = "2022-04-03T00:00:00Z";
        if (mode === "conflict") e.comparisons.push({ id: s.id, evidenceIds: [s.id, s.id], field: s.field, pointId: s.pointId,
          validTime: s.samples[0].validTime, validRange: e.requestedRange, difference: 60, independent: false, commonUpstream: ["synthetic"], diverged: true, threshold: 30 });
      }
      expect(assess(e).overall.level, mode).toBeNull();
    }
  }, 30000);
  it("keeps the entire evaluation range and weather support, including gaps and 3/6-hour intervals", () => {
    const e = fixture();
    for (const s of e.series.filter((s) => s.field === "precipitation")) {
      s.temporalSemantics = "interval-sum"; s.outputStepSeconds = 10800;
      s.samples = [{ ...s.samples[0], validTime: e.requestedRange.end, validRange: { start: shanghaiIso(Date.parse(e.requestedRange.end) - 21600000), end: e.requestedRange.end }, value: 12 }];
    }
    const a = assess(e);
    expect(a.sequence.every((f) => f.qualification === "unknown")).toBe(true);
    expect(a.sequence.flatMap((f) => f.unknowns).join(" ")).toMatch(/一小时降水/);
    expect(a.selection.windowIds).toEqual([]);
    const rainSupport = a.weatherSupport.find((s) => s.field === "precipitation")!;
    expect(Date.parse(rainSupport.validRange!.end) - Date.parse(rainSupport.validRange!.start)).toBe(21600000);
    expect(rainSupport.value).toBe(12);
    const gap = fixture(); gap.series.forEach((s) => { s.samples = s.samples.slice(0, 1); });
    const incomplete = assess(gap);
    expect(incomplete.evaluationRanges).toEqual(a.evaluationRanges);
    expect(incomplete.overall.level).toBeNull();
    expect(incomplete.peak).not.toBeNull();
    expect(incomplete.sequence.length).toBeGreaterThan(0);
  }, 20000);
  it("preserves window IDs and continues after sunset, while risk gates and expiry govern invitations", () => {
    // A bounded cloud patch leaves a clear sunward edge after sunset.
    const p = { ...fast, geometryStepMinutes: 5 }, e = fixture(p);
    for (const s of e.series.filter((s) => s.field === "cloudCoverPressure" && s.pressureHpa === 500 && s.pointId !== "observer"))
      s.samples.forEach((sample) => { sample.value = 0; });
    const before = assess(e, iso(-30), p), during = assess(e, iso(1), p), after = assess(e, iso(60), p);
    expect(before.windows.length).toBeGreaterThan(0);
    expect(during.windows.map((w) => w.id)).toEqual(before.windows.map((w) => w.id));
    expect(during.windows.some((w) => w.status === "ongoing" && w.remainingMinutes > 0)).toBe(true);
    expect(during.selection.activeWindowIds.length).toBeGreaterThan(0);
    expect(during.windows.filter((w) => w.waitingValue === "worthwhile").every((w) => w.remainingLevel! >= 3 && w.remainingMinutes >= p.minimumWindowMinutes)).toBe(true);
    expect(after.selection.state).toBe("past"); expect(after.selection.windowIds).toEqual([]);
    const copy = createPhysicalSunsetInterpretation(after);
    expect(JSON.stringify(copy)).not.toMatch(/值得等待|经过附近时留意|正在进行/);
    const storm = structuredClone(e); set(storm, "weatherCode", 95);
    const stopped = assess(storm, iso(-30), p);
    expect(stopped.overall.level).not.toBeNull(); expect(stopped.selection.state).toBe("blocked"); expect(stopped.selection.windowIds).toEqual([]);
    const text = JSON.stringify([createPhysicalSunsetInterpretation(before), createPhysicalSunsetInterpretation(during), copy, createPhysicalSunsetInterpretation(stopped)]);
    expect(text).not.toMatch(/以现场为准|实际效果仍|不保证|到现场再判断|别抱太大期望|参考价值打折/);
  }, 20000);
  it("uses all sunset occurrences, preserves midnight ranges, rejects mismatched solar and handles polar geometry", () => {
    const empty = fixture(); empty.series = []; empty.actualCoverage = [];
    const a = assess(empty);
    expect(a.sunsetTimes).toContain("2022-04-03T02:03:38.152+08:00");
    const legacy = structuredClone(solar); delete legacy.occurrences;
    expect(assessPhysicalSunset({ evidence: empty, solar: legacy, now: iso(-30), pointId: "observer", parameters: fast }).evaluationRanges).toEqual(a.evaluationRanges);
    expect(() => assessPhysicalSunset({ evidence: empty, solar: calculateSolarEvents("2022-04-04", target), now: iso(-30), pointId: "observer", parameters: fast })).toThrow(/太阳事件/);
    // Two complete evening cycles touch this Shanghai day, including a blue-only
    // carry-over whose sunset is outside both of the target day's named ranges.
    empty.target = { ...target, localDate: "2026-10-23", longitude: 20 };
    empty.samplingPlan.points = [{ id: "observer", latitude: target.latitude, longitude: 20 }];
    empty.requestedRange = { start: "2026-10-23T00:00:00+08:00", end: "2026-10-24T00:00:00+08:00" };
    const midnight = assessPhysicalSunset({ evidence: empty, solar: calculateSolarEvents(empty.target.localDate, empty.target), now: "2026-10-23T00:00:00+08:00", pointId: "observer", parameters: { ...fast, beforeSunsetMinutes: 45, afterSunsetMinutes: 45 } });
    expect(midnight.sunsetTimes).toHaveLength(2);
    expect(midnight.evaluationRanges[0].start.slice(0, 10)).toBe("2026-10-22");
    expect(midnight.evaluationRanges[1].end.slice(0, 10)).toBe("2026-10-24");
    expect(midnight.astronomicalRanges.filter((r) => r.start.slice(0, 10) === "2026-10-22")).toHaveLength(1);
    empty.target = { ...target, latitude: 90, longitude: 0 }; empty.samplingPlan.points = [{ id: "observer", latitude: 90, longitude: 0 }];
    empty.requestedRange = { start: `${target.localDate}T00:00:00+08:00`, end: "2022-04-04T00:00:00+08:00" };
    expect(assess(empty).overall.level).toBeNull();
  });
});
