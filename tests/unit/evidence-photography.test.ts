import { describe, expect, it } from "vitest";
import { analyzeEvidencePhotography, DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS as defaults, analyzePhotography } from "../../src/domain/photography";
import { createEvidenceInterpretation } from "../../src/content/interpret";
import { calculateSolarEvents } from "../../src/domain/solar";
import { createScoredSlices } from "../../src/domain/photography/windows";
import { shanghaiIso } from "../../src/domain/time";
import { evidenceCoverage, compareEvidenceSeries } from "../../src/domain/normalization/evidence";
import { readingsAt, stableIdentity } from "../../src/domain/photography/evidence-sampling";
import type { EvidenceSeries, WeatherEvidence } from "../../src/domain/schemas/evidence";
import { PHOTO_DATE, PHOTO_NOW, photoDay, photoLocation, photoSolar } from "../fixtures/photography-synthetic";

// Synthetic model regressions; provider access/real field definitions reuse T02.
function evidence(from = 10, to = 14): WeatherEvidence {
  const target = photoDay().target;
  const at = (hour: number) => shanghaiIso(Date.parse(`${PHOTO_DATE}T00:00:00+08:00`) + hour * 3600000);
  const fields: [string, string, number, number | null][] = [
    ["cloudTotal", "%", 20, null], ["visibility", "m", 25000, null], ["humidity", "%", 60, null],
    ["weatherCode", "wmo code", 1, null], ["windSpeed", "m/s", 2, null], ["windGust", "m/s", 3, null],
    ["precipitation", "mm", 0, null], ["aerosolOpticalDepth550", "1", 0.1, null],
    ["shortwaveRadiation", "W/m2", 500, null], ["directRadiationHorizontal", "W/m2", 400, null], ["diffuseRadiation", "W/m2", 100, null],
    ["cloudCoverPressure", "%", 20, 850], ["geopotentialHeight", "m", 1500, 850],
    ["cloudCoverPressure", "%", 15, 500], ["geopotentialHeight", "m", 5500, 500],
  ];
  const series: EvidenceSeries[] = fields.map(([field, unit, value, pressureHpa]) => {
    const interval = unit === "W/m2" || field === "precipitation";
    const id = `${field}-${pressureHpa ?? "surface"}`;
    return { id, sourceId: field === "aerosolOpticalDepth550" ? "cams" : "gfs", provider: "synthetic", dataset: "synthetic only", model: field === "aerosolOpticalDepth550" ? "cams" : "gfs",
      upstreamLineage: [field === "aerosolOpticalDepth550" ? "cams" : "gfs"], field, pressureHpa, unit, rawUnit: unit, pointId: "local",
      grid: { requested: target, responseReference: target, nativeResolutionDegrees: 0.25, nativeCell: null, nativeCellStatus: "unavailable", selection: "nearest", elevationM: 100 },
      issuedAt: null, runIdentity: "latest-composite", fetchedAt: PHOTO_NOW, checkedAt: PHOTO_NOW,
      nativeStepSeconds: field === "aerosolOpticalDepth550" ? 10800 : 3600, outputStepSeconds: 3600,
      temporalSemantics: unit === "W/m2" ? "preceding-hour-mean" : field === "precipitation" ? "preceding-hour-sum" : "instant",
      derivation: { status: "native", method: null, inputFields: [], references: ["https://open-meteo.com/en/docs/gfs-api"] },
      attributionUrl: "https://open-meteo.com/", notes: [],
      samples: Array.from({ length: to - from }, (_, i) => ({ validTime: at(from + i + (interval ? 1 : 0)),
        validRange: interval ? { start: at(from + i), end: at(from + i + 1) } : null, value, state: "ok", reasonCode: null })),
    };
  });
  return { schemaVersion: "weather-evidence-v1", id: "synthetic-evidence-v1", target,
    requestedRange: { start: at(from), end: at(to) }, samplingPlan: { id: "local", version: "1", points: [{ id: "local", latitude: target.latitude, longitude: target.longitude }], pressureLevelsHpa: [850, 500] },
    series, actualCoverage: series.map((s) => ({ evidenceId: s.id, ranges: [{ start: at(from), end: at(to) }] })), comparisons: [], failures: [] };
}
function set(e: WeatherEvidence, field: string, value: number | null, pressure?: number) {
  for (const s of e.series.filter((s) => s.field === field && (pressure === undefined || s.pressureHpa === pressure)))
    for (const sample of s.samples) { sample.value = value; sample.state = value === null ? "missing" : "ok"; }
  e.id += `/${field}=${value}/${pressure}`;
}
function analyze(e = evidence(), now: string | number = PHOTO_NOW, extra: Partial<Parameters<typeof analyzeEvidencePhotography>[0]> = {}) {
  return analyzeEvidencePhotography({ evidence: e, now, pointId: "local", solar: calculateSolarEvents(e.target.localDate, e.target), ...extra });
}
function backup(e: WeatherEvidence, field: string, value: number) {
  const s = structuredClone(e.series.find((s) => s.field === field)!);
  s.id += "-backup"; s.sourceId = "backup"; s.model = "backup"; s.upstreamLineage = ["backup"];
  s.samples.forEach((sample) => { sample.value = value; }); e.series.push(s);
}

describe("evidence photography goals, light and shared window semantics", () => {
  it.each([3, 6])("uses matched %ih radiation means with original support in readings and windows", (hours) => {
    const e = evidence(10, 12);
    const range = { start: shanghaiIso(Date.parse(e.requestedRange.end) - hours * 3600000), end: e.requestedRange.end };
    for (const s of e.series.filter((s) => s.unit === "W/m2")) {
      s.temporalSemantics = "interval-mean"; s.nativeStepSeconds = null; s.outputStepSeconds = 10800;
      s.samples = [{ ...s.samples[0], validTime: range.end, validRange: range }];
    }
    e.actualCoverage = evidenceCoverage(e.series, e.requestedRange);
    const before = structuredClone(e), a = analyze(e);
    expect(a.components.every((c) => c.directDiffuse.value === "direct")).toBe(true);
    expect(a.components.every((c) => !c.unknowns.some((u) => u.includes("辐射配对")))).toBe(true);
    expect(a.opportunities.some((o) => o.goal === "hard-light-portrait")).toBe(true);
    expect(readingsAt(e, "local", Date.parse(e.requestedRange.start)).find((r) => r.series.field === "directRadiationHorizontal")!.sample.validRange).toEqual(range);
    const coverage = a.windows.flatMap((w) => w.weatherCoverage).filter((r) => r.evidenceId === "directRadiationHorizontal-surface");
    expect(coverage.length).toBeGreaterThan(0);
    expect(coverage.every((r) => r.validTime === range.end && JSON.stringify(r.validRange) === JSON.stringify(range) && r.outputStepSeconds === 10800 && r.nativeStepSeconds === null)).toBe(true);
    expect(e).toEqual(before);
  });
  it.each(["length", "boundary", "source", "run"])("does not pair radiation with a different %s", (difference) => {
    const e = evidence(10, 12);
    for (const s of e.series.filter((s) => s.unit === "W/m2")) {
      s.temporalSemantics = "interval-mean";
      s.samples = [{ ...s.samples[0], validTime: e.requestedRange.end, validRange: { ...e.requestedRange } }];
    }
    const diffuse = e.series.find((s) => s.field === "diffuseRadiation")!;
    if (difference === "length") diffuse.samples[0].validRange!.start = shanghaiIso(Date.parse(e.requestedRange.start) - 3600000);
    if (difference === "boundary") {
      diffuse.samples[0].validRange = { start: shanghaiIso(Date.parse(e.requestedRange.start) - 1800000), end: shanghaiIso(Date.parse(e.requestedRange.end) - 1800000) };
      diffuse.samples[0].validTime = diffuse.samples[0].validRange.end;
    }
    if (difference === "source") diffuse.sourceId = "different";
    if (difference === "run") { diffuse.issuedAt = `${PHOTO_DATE}T00:00:00Z`; diffuse.runIdentity = "exact-run"; }
    for (const field of ["cloudTotal", "cloudCoverPressure"]) set(e, field, null);
    const a = analyze(e);
    expect(a.components.every((c) => c.directDiffuse.value === null)).toBe(true);
    expect(a.components.every((c) => c.unknowns.some((u) => u.includes("辐射配对")))).toBe(true);
  });
  it.each([0, 2, 6, 30])("keeps a long rain total of %imm out of hourly risk and rain-intensity predicates", (value) => {
    const e = evidence(10, 12); set(e, "weatherCode", 61);
    const rain = e.series.find((s) => s.field === "precipitation")!;
    rain.temporalSemantics = "interval-sum"; rain.outputStepSeconds = 10800;
    rain.samples = [{ ...rain.samples[0], validTime: e.requestedRange.end,
      validRange: { start: shanghaiIso(Date.parse(e.requestedRange.start) - 4 * 3600000), end: e.requestedRange.end }, value }];
    const a = analyze(e);
    expect(a.risks.some((r) => r.code === "heavy-rain")).toBe(false);
    expect(a.eligibility.every((r) => r.qualification === "unknown")).toBe(true);
    expect(a.opportunities.some((o) => o.goal === "rain-reflections")).toBe(false);
    expect(a.selection.main).toEqual([]);
    for (const [field, hazard, expected] of [["windSpeed", 18, "strong-wind"], ["weatherCode", 95, "thunderstorm"]] as const) {
      const dangerous = structuredClone(e); backup(dangerous, field, hazard);
      const blocked = analyze(dangerous);
      expect(blocked.risks.some((r) => r.code === expected)).toBe(true);
      expect(blocked.eligibility.every((r) => r.qualification === "blocked")).toBe(true);
    }
    const hourly = structuredClone(e); backup(hourly, "precipitation", 1);
    const hourlyRain = hourly.series.at(-1)!; hourlyRain.temporalSemantics = "interval-sum";
    hourlyRain.samples = evidence(10, 12).series.find((s) => s.field === "precipitation")!.samples.map((s) => ({ ...s, value: 1 }));
    expect(analyze(hourly).opportunities.some((o) => o.goal === "rain-reflections")).toBe(true);
    expect(analyze(hourly).eligibility.every((r) => r.qualification === "eligible")).toBe(true);
  });
  it("preserves actual long-total difference and uncalibrated state in model unknowns", () => {
    const e = evidence(10, 12), rain = e.series.find((s) => s.field === "precipitation")!;
    rain.temporalSemantics = "interval-sum";
    rain.samples = [{ ...rain.samples[0], validTime: e.requestedRange.end, validRange: e.requestedRange, value: 0 }];
    backup(e, "precipitation", 9);
    e.comparisons = compareEvidenceSeries(e.series, stableIdentity);
    const a = analyze(e);
    expect(e.comparisons[0]).toMatchObject({ difference: 9, threshold: null, diverged: null });
    expect(a.unknowns.join(" ")).toContain("降水量同区间来源差值为9 mm，分歧阈值未标定");
    expect(a.opportunities.every((o) => o.unknowns.some((u) => u.includes("分歧阈值未标定")))).toBe(true);
    expect(a.unknowns.join(" ")).not.toContain("达到显著分歧阈值");
  });
  it("keeps diffuse light and soft portraits when low cloud is clear and upper cloud is thick", () => {
    const e = evidence(); set(e, "directRadiationHorizontal", 50); set(e, "diffuseRadiation", 450);
    set(e, "cloudCoverPressure", 10, 850); set(e, "cloudCoverPressure", 95, 500);
    const a = analyze(e);
    expect(a.components[0]).toMatchObject({ directDiffuse: { value: "diffuse" }, contrast: { value: "soft" } });
    expect(a.components[0].directDiffuse.evidenceIds).toContain("cloudCoverPressure-500");
    expect(a.opportunities.some((o) => o.goal === "soft-portrait")).toBe(true);
    expect(a.components[0].reasons.join(" ")).not.toContain("指向不同的遮挡条件");
  });
  it("does not let unrelated zero total radiation override a valid direct/diffuse pair", () => {
    for (const keepMatchingTotal of [true, false]) {
      const e = evidence();
      const alien = structuredClone(e.series.find((s) => s.field === "shortwaveRadiation")!);
      alien.id = "000-other-total"; alien.sourceId = "other"; alien.model = "other";
      alien.samples.forEach((sample) => { sample.value = 0; });
      if (!keepMatchingTotal) e.series = e.series.filter((s) => s.field !== "shortwaveRadiation");
      e.actualCoverage = e.actualCoverage.filter((c) => e.series.some((s) => s.id === c.evidenceId));
      e.series.push(alien);
      const a = analyze(e);
      expect(a.components[0].directDiffuse.value).toBe("direct");
      expect(a.opportunities.some((o) => o.goal === "hard-light-portrait")).toBe(true);
      expect(a.components[0].unknowns.join(" ")).toContain("当前辐射配对有分歧");
    }
    const matchedZero = evidence(); set(matchedZero, "shortwaveRadiation", 0);
    expect(analyze(matchedZero).components[0].directDiffuse.value).toBeNull();
  });
  it("labels the known twilight gap explicitly, preserves window time and keeps blue-city inside blue ranges", () => {
    const e = evidence(7, 9), date = "2026-06-21";
    const delta = Date.parse(`${date}T00:00:00+08:00`) - Date.parse(`${PHOTO_DATE}T00:00:00+08:00`);
    const shift = (t: string) => shanghaiIso(Date.parse(t) + delta);
    e.target = { ...e.target, localDate: date, latitude: 65, longitude: 0 };
    e.samplingPlan.points = [{ id: "local", latitude: 65, longitude: 0 }];
    e.requestedRange = { start: shift(e.requestedRange.start), end: shift(e.requestedRange.end) };
    e.series.forEach((s) => s.samples.forEach((sample) => {
      sample.validTime = shift(sample.validTime);
      if (sample.validRange) sample.validRange = { start: shift(sample.validRange.start), end: shift(sample.validRange.end) };
    }));
    set(e, "precipitation", 1); set(e, "weatherCode", 61);
    const before = analyze(e, `${date}T06:00:00+08:00`), during = analyze(e, `${date}T08:15:00+08:00`), after = analyze(e, `${date}T10:00:00+08:00`);
    expect(before.components.every((c) => c.altitude! > -4 && c.altitude! < 0 && c.phase === "twilight")).toBe(true);
    expect(before.components.every((c) => c.directDiffuse.value === "twilight")).toBe(true);
    expect(before.opportunities.some((o) => o.goal === "rain-reflections")).toBe(true);
    expect(before.opportunities.some((o) => o.goal === "blue-city")).toBe(false);
    expect(before.astronomicalRanges).toEqual([]);
    expect(before.windows.every((w) => w.status === "future")).toBe(true);
    expect(during.windows.some((w) => w.status === "ongoing" && w.remainingMinutes === 45)).toBe(true);
    expect(after.windows.every((w) => w.status === "past")).toBe(true);
    expect(before.windows.map((w) => w.id)).toEqual(during.windows.map((w) => w.id));
  });
  it("describes unresolved derivations readably while preserving structured evidence state", () => {
    const e = evidence(); e.series.find((s) => s.field === "directRadiationHorizontal")!.derivation.status = "unresolved";
    const a = analyze(e), copy = createEvidenceInterpretation(a);
    expect(a.approximations.join(" ")).toContain("推导方式未核定");
    expect(JSON.stringify(copy)).not.toContain("unresolved");
    expect(e.series.find((s) => s.field === "directRadiationHorizontal")!.derivation.status).toBe("unresolved");
  });
  it("uses radiation, paired vertical cloud, AOD and adjacent changes, reproducibly without mutation", () => {
    const e = evidence();
    e.series.find((s) => s.field === "cloudTotal")!.samples[1].value = 80;
    const before = structuredClone(e), a = analyze(e);
    expect(analyze(e)).toEqual(a); expect(e).toEqual(before);
    expect(a.components[0]).toMatchObject({ kind: "inference", directDiffuse: { value: "direct" }, contrast: { value: "strong" }, transparency: { value: "clear" }, change: { value: "changing" } });
    expect(a.components[0].evidenceIds).toEqual(expect.arrayContaining(["directRadiationHorizontal-surface", "cloudCoverPressure-850", "geopotentialHeight-850", "aerosolOpticalDepth550-surface"]));
    expect(a.components[0].directDiffuse.evidenceIds).toContain("directRadiationHorizontal-surface");
    expect(a.opportunities.map((o) => o.goal)).toEqual(expect.arrayContaining(["distant-layers", "hard-light-portrait", "street-shadows"]));
    expect(new Set(a.opportunities.map((o) => o.genre)).size).toBe(3);
    expect(a.approximations.join(" ")).toMatch(/整柱/);
    const opaque = structuredClone(e); set(opaque, "cloudCoverPressure", 90, 850);
    expect(analyze(opaque).components[0].directDiffuse.value).toBe("mixed");
    const aerosol = structuredClone(e); set(aerosol, "aerosolOpticalDepth550", 0.9);
    expect(analyze(aerosol).components[0].transparency.value).toBe("hazy");
  });
  it("finds soft portraits and rainy street opportunities without a fair-weather cutoff", () => {
    const e = evidence(); set(e, "directRadiationHorizontal", 50); set(e, "diffuseRadiation", 450);
    set(e, "cloudCoverPressure", 90, 850); set(e, "cloudTotal", 95); set(e, "precipitation", 2); set(e, "weatherCode", 61);
    const a = analyze(e);
    expect(a.opportunities.map((o) => o.goal)).toEqual(expect.arrayContaining(["soft-portrait", "rain-reflections", "street-colour"]));
    const rain = a.opportunities.find((o) => o.goal === "rain-reflections")!;
    expect(a.windows.find((w) => w.opportunityId === rain.id)).toMatchObject({ qualification: "eligible" });
    expect(rain.approximations.join(" ")).toMatch(/地面积水/);
    set(e, "weatherCode", 73);
    expect(analyze(e).opportunities.some((o) => o.goal === "rain-reflections")).toBe(false);
  });
  it("requires a fog forecast, humidity and visibility for fog layers, not low visibility alone", () => {
    const e = evidence(); set(e, "visibility", 1500);
    expect(analyze(e).opportunities.some((o) => o.goal === "fog-layers")).toBe(false);
    set(e, "weatherCode", 45); set(e, "humidity", 95);
    expect(analyze(e).opportunities.some((o) => o.goal === "fog-layers")).toBe(true);
    set(e, "humidity", null);
    expect(analyze(e).opportunities.some((o) => o.goal === "fog-layers")).toBe(false);
  });
  it("preserves identities and original bounds while projecting future, ongoing and past", () => {
    const e = evidence();
    const a = analyze(e, `${PHOTO_DATE}T09:00:00+08:00`), b = analyze(e, `${PHOTO_DATE}T12:15:00+08:00`), c = analyze(e, `${PHOTO_DATE}T15:00:00+08:00`);
    expect(a.opportunities.map((o) => o.id)).toEqual(b.opportunities.map((o) => o.id));
    expect(b.opportunities.map((o) => o.id)).toEqual(c.opportunities.map((o) => o.id));
    expect(a.windows.map((w) => w.range)).toEqual(b.windows.map((w) => w.range));
    expect(a.windows.every((w) => w.status === "future")).toBe(true);
    expect(b.windows.some((w) => w.status === "ongoing" && w.remainingRange!.start === `${PHOTO_DATE}T12:15:00.000+08:00`)).toBe(true);
    expect(c.windows.every((w) => w.status === "past" && w.remainingMinutes === 0 && w.selection === "record")).toBe(true);
    expect(c.selection.main).toEqual([]); expect(a.selection.waiting.length).toBeGreaterThan(0);
    expect(a.inputHash).not.toBe(b.inputHash);
    const marks = createEvidenceInterpretation(b).marks;
    expect(marks.filter((m) => Date.parse(m.range.end) <= Date.parse(b.assessedAt)).every((m) => m.opportunityIds.length === 0)).toBe(true);
  });
  it("keeps continuous shooting time across level and light changes, splitting distant views only at transparency changes", () => {
    const day = evidence(0, 24);
    const now = day.requestedRange.start;
    const shadows = analyze(day, now, { goals: ["street-shadows"] });
    expect(shadows.modelVersion).toBe("evidence-photography-v2");
    expect(shadows.windows).toHaveLength(1);
    expect(shadows.windows[0]).toMatchObject({ level: 5, short: false });
    expect(shadows.windows[0].segments!.map(s => s.level)).toEqual([5, 4, 5]);

    day.series.find(s => s.field === "visibility")!.samples.forEach((s, hour) => {
      s.value = hour >= 10 && hour < 14 ? 25000 : 16000;
    });
    day.series.find(s => s.field === "directRadiationHorizontal")!.samples[8].value = 100;
    const distant = analyze(day, now, { goals: ["distant-layers"] });
    expect(distant.windows.map(w => [...new Set(w.segments!.map(s => s.transparency))])).toEqual([["mixed"], ["clear"], ["mixed"]]);
    const morning = distant.windows[0];
    expect(new Set(morning.segments!.map(s => s.phase))).toEqual(new Set(["blue", "golden", "day"]));
    expect(new Set(morning.segments!.map(s => s.directDiffuse))).toEqual(new Set(["twilight", "direct", "mixed"]));
    expect(new Set(morning.segments!.map(s => s.change))).toEqual(new Set(["changing", "steady"]));
    expect(morning.astronomicalRanges.map(r => r.phase)).toEqual(["blue", "golden"]);
    expect(distant.windows.every(w => !w.short)).toBe(true);
    for (const w of distant.windows) {
      const segments = w.segments!;
      expect(segments[0].range.start).toBe(w.range.start);
      expect(segments.at(-1)!.range.end).toBe(w.range.end);
      expect(segments.slice(1).every((s, i) => s.range.start === segments[i].range.end)).toBe(true);
    }
  });

  it("coalesces variable rain rates while preserving interrupted AQI advisories and new blocking combinations", () => {
    const day = evidence(10, 15);
    const rain = day.series.find(s => s.field === "precipitation")!;
    rain.samples.forEach((s, i) => { s.value = [5.5, 7.2, 7.8, 6, 8][i]; });
    day.series.find(s => s.field === "weatherCode")!.samples[4].value = 95;
    const air = structuredClone(day.series.find(s => s.field === "visibility")!);
    Object.assign(air, { id: "synthetic-aqi", field: "referenceAqi", unit: "USAQI" });
    air.samples.forEach((s, i) => { s.value = [151, 158, 100, 155, 120][i]; });
    day.series.push(air);
    const result = analyze(day, day.requestedRange.start, { goals: ["distant-layers"] });
    expect(result.windows).toHaveLength(2);
    const [rainy, storm] = result.windows;
    expect(rainy.qualification).toBe("blocked");
    expect(rainy.riskIntervals!.map(r => [r.code, r.blocking, r.range.start.slice(11, 16), r.range.end.slice(11, 16)]))
      .toEqual([["air-quality", false, "10:00", "12:00"], ["heavy-rain", true, "10:00", "14:00"], ["air-quality", false, "13:00", "14:00"]]);
    expect(rainy.riskIntervals![1].messages).toEqual(rainy.blockers);
    expect(rainy.riskIntervals![0].messages).toHaveLength(2);
    expect(storm.riskIntervals!.map(r => r.code)).toEqual(["heavy-rain", "thunderstorm"]);
  });

  it("retains short windows and exact astronomical ranges without promoting them", () => {
    const e = evidence(15, 19), a = analyze(e, `${PHOTO_DATE}T15:00:00+08:00`);
    expect(a.astronomicalRanges).toContainEqual({ phase: "golden", range: photoSolar.eveningGolden });
    expect(a.windows.some((w) => w.astronomicalRanges.some((r) => r.phase === "golden"))).toBe(true);
    const noon = evidence(12, 13), short = analyze(noon, `${PHOTO_DATE}T12:55:00+08:00`);
    expect(short.selection.state).toBe("short-only"); expect(short.selection.main).toEqual([]);
    expect(short.windows.every((w) => w.short && w.remainingMinutes === 5)).toBe(true);
  });
  it.each([["weatherCode", 95], ["precipitation", 5], ["windSpeed", 17.2], ["windGust", 17.2], ["weatherCode", 66], ["windGust", 10.700001]] as const)("blocks main qualification from each source: %s=%s", (field, value) => {
    const e = evidence(); backup(e, field, value);
    const a = analyze(e);
    expect(a.windows.length).toBeGreaterThan(0); expect(a.windows.every((w) => w.qualification === "blocked")).toBe(true);
    for (const window of a.windows) {
      const code = field === "weatherCode" ? value === 95 ? "thunderstorm" : "heavy-rain" :
        field === "precipitation" ? "heavy-rain" : "strong-wind";
      expect(window.riskIntervals).toContainEqual(expect.objectContaining({ code, blocking: true, range: window.range, sourceIds: ["backup"] }));
      expect(window.riskIntervals!.filter(interval => interval.blocking).flatMap(interval => interval.messages).sort())
        .toEqual([...window.blockers].sort());
    }
    expect(a.selection.main).toEqual([]); expect(a.selection.waiting).toEqual([]);
    expect(createEvidenceInterpretation(a).marks.every((mark) => mark.opportunityIds.length === 0)).toBe(true);
  });
  it("splits when blocking hazards change and keeps interrupted health alerts inside a single eligible window", () => {
    const day = evidence(8, 15);
    backup(day, "windGust", 3);
    const gust = day.series.find(s => s.id === "windGust-surface-backup")!;
    gust.samples[0].value = 10.8;
    gust.samples[1].value = 13.9;
    day.series.find(s => s.field === "weatherCode")!.samples[2].value = 66;
    const air = structuredClone(day.series.find(s => s.field === "visibility")!);
    Object.assign(air, { id: "slot-aqi", field: "referenceAqi", unit: "USAQI" });
    air.samples.forEach((sample, i) => { sample.value = [160, 120, 120, 151, 199, 150, 155][i]; });
    day.series.push(air);
    const { windows } = analyze(day, day.requestedRange.start, { goals: ["distant-layers"] });
    const span = ({ start, end }: typeof windows[number]["range"]) => [start.slice(11, 16), end.slice(11, 16)];
    const intervals = (window: typeof windows[number]) => window.riskIntervals!.map(risk =>
      [risk.code, risk.blocking, ...span(risk.range), risk.sourceIds]);
    expect(windows.map(window => [window.qualification, ...span(window.range)])).toEqual([
      ["blocked", "08:00", "10:00"], ["blocked", "10:00", "11:00"], ["eligible", "11:00", "15:00"],
    ]);
    expect(intervals(windows[0])).toEqual([
      ["air-quality", false, "08:00", "09:00", ["gfs"]], ["strong-wind", true, "08:00", "10:00", ["backup"]],
    ]);
    expect(intervals(windows[1])).toEqual([["heavy-rain", true, "10:00", "11:00", ["gfs"]]]);
    expect(intervals(windows[2])).toEqual([
      ["air-quality", false, "11:00", "13:00", ["gfs"]], ["air-quality", false, "14:00", "15:00", ["gfs"]],
    ]);
  });
  it("keeps the exact gust boundary, AQI impact, and unknown risk fields distinct", () => {
    const e = evidence(); backup(e, "windGust", 10.7);
    expect(analyze(e).windows.some((w) => w.qualification === "eligible")).toBe(true);
    const air = structuredClone(e.series.find((s) => s.field === "aerosolOpticalDepth550")!);
    air.id = "aqi"; air.field = "referenceAqi"; air.unit = "USAQI"; air.samples.forEach((s) => { s.value = 151; }); e.series.push(air);
    expect(analyze(e).risks.some((r) => r.code === "air-quality")).toBe(true);
    set(e, "windSpeed", null);
    expect(analyze(e).windows.every((w) => w.qualification === "unknown")).toBe(true);
    expect(analyze(e).genres.street.state).toBe("unknown");
  });
  it("preserves accumulation intervals and native cadence, and rejects invalid radiation timing from pairing", () => {
    const e = evidence(), a = analyze(e, `${PHOTO_DATE}T10:30:00+08:00`);
    const coverage = a.windows.flatMap((w) => w.weatherCoverage);
    expect(coverage.find((r) => r.evidenceId === "directRadiationHorizontal-surface")).toMatchObject({
      validTime: `${PHOTO_DATE}T11:00:00.000+08:00`, validRange: { start: `${PHOTO_DATE}T10:00:00.000+08:00`, end: `${PHOTO_DATE}T11:00:00.000+08:00` } });
    expect(coverage.find((r) => r.evidenceId === "aerosolOpticalDepth550-surface")).toMatchObject({ nativeStepSeconds: 10800, outputStepSeconds: 3600 });
    for (const s of e.series.filter((s) => s.unit === "W/m2")) { s.temporalSemantics = "instant"; s.samples.forEach((s) => { s.validRange = null; }); }
    expect(analyze(e).components[0].unknowns.join(" ")).toMatch(/辐射配对/);
  });
  it("exposes strict eligibility even when the requested goal list is empty", () => {
    const e = evidence(); backup(e, "weatherCode", 56);
    const a = analyze(e, PHOTO_NOW, { goals: [] });
    expect(a.opportunities).toEqual([]); expect(a.eligibility.every((p) => p.qualification === "blocked")).toBe(true);
    expect(a.eligibility[0].blockers.join(" ")).toMatch(/冻雨/);
  });
  it("keeps missing light unknown while retaining available transparency and recording disagreement/staleness", () => {
    const e = evidence();
    for (const field of ["shortwaveRadiation", "directRadiationHorizontal", "diffuseRadiation", "cloudTotal", "cloudCoverPressure"]) set(e, field, null);
    const a = analyze(e);
    expect(a.components[0].directDiffuse).toMatchObject({ value: null, state: "unknown" });
    expect(a.components[0].transparency.value).toBe("clear");
    expect(a.opportunities.every((o) => o.level < 5)).toBe(true);
    expect(a.opportunities.some((o) => o.goal === "hard-light-portrait")).toBe(false);
    const missing = evidence(); missing.series.forEach((s) => set(missing, s.field, null));
    expect(analyze(missing)).toMatchObject({ state: "unknown", opportunities: [], selection: { state: "unknown" } });
    const split = evidence(); backup(split, "cloudTotal", 90);
    split.comparisons.push({ id: "split", evidenceIds: ["cloudTotal-surface", "cloudTotal-surface-backup"], field: "cloudTotal", pointId: "local", validTime: split.requestedRange.start, validRange: split.requestedRange, difference: 70, independent: true, commonUpstream: [], diverged: true, threshold: 30 });
    expect(analyze(split).opportunities.every((o) => o.level <= 3)).toBe(true);
    split.series[0].samples.forEach((s) => { s.state = "stale"; });
    expect(analyze(split).unknowns.join(" ")).toMatch(/旧预报|分歧/);
  });
  it("uses German and multiple cross-midnight solar occurrences through the normal entry", () => {
    // Explicit synthetic empty weather: this tests the astronomy adapter, not weather quality.
    const make = (longitude: number) => {
      const e = evidence();
      e.target = { ...e.target, localDate: "2022-04-03", latitude: 53.14, longitude };
      e.samplingPlan.points = [{ id: "local", latitude: 53.14, longitude }];
      e.requestedRange = { start: "2022-04-03T00:00:00+08:00", end: "2022-04-04T00:00:00+08:00" };
      e.series = []; e.actualCoverage = []; e.comparisons = []; e.failures = [];
      return e;
    };
    const germany = make(8.22), solar = calculateSolarEvents(germany.target.localDate, germany.target);
    const a = analyze(germany, "2022-04-03T02:00:00+08:00", { solar });
    expect(solar.sunset).toBe("2022-04-03T02:03:38.152+08:00");
    expect(a.astronomicalRanges).toContainEqual({ phase: "blue", range: solar.eveningBlue });
    const legacy = structuredClone(solar); delete legacy.occurrences;
    expect(analyze(germany, "2022-04-03T02:00:00+08:00", { solar: legacy }).astronomicalRanges).toEqual(a.astronomicalRanges);
    const boundary = make(-166), full = calculateSolarEvents(boundary.target.localDate, boundary.target);
    const output = analyze(boundary, "2022-04-03T12:00:00+08:00", { solar: full });
    expect(full.occurrences!.morningBlue).toHaveLength(2);
    for (const range of full.occurrences!.morningBlue) {
      expect(output.astronomicalRanges).toContainEqual({ phase: "blue", range });
      expect(output.components.some((c) => c.phase === "blue" && Date.parse(c.range.start) < Date.parse(range.end) && Date.parse(c.range.end) > Date.parse(range.start))).toBe(true);
    }
    full.occurrences!.morningBlue.pop();
    expect(() => analyze(boundary, "2022-04-03T12:00:00+08:00", { solar: full })).toThrow(/太阳事件完整序列/);
  });
  it("accepts a midnight-exclusive day, rejects cross-day/mismatched solar, and handles polar day/night", () => {
    expect(() => analyze(evidence(23, 24))).not.toThrow();
    expect(() => analyze(evidence(23, 25))).toThrow(/单日/);
    expect(() => analyze(evidence(), PHOTO_NOW, { solar: calculateSolarEvents("2026-10-24", photoLocation) })).toThrow(/太阳事件/);
    for (const [date, hasDaylight] of [["2026-06-21", true], ["2026-12-21", false]] as const) {
      const e = evidence(0, 24); e.target = { ...e.target, localDate: date, latitude: 90, longitude: 0 };
      e.samplingPlan.points = [{ id: "local", latitude: 90, longitude: 0 }];
      const delta = Date.parse(`${date}T00:00:00+08:00`) - Date.parse(`${PHOTO_DATE}T00:00:00+08:00`);
      const shift = (t: string) => shanghaiIso(Date.parse(t) + delta);
      e.requestedRange = { start: shift(e.requestedRange.start), end: shift(e.requestedRange.end) };
      e.series.forEach((s) => { s.samples.forEach((sample) => { sample.validTime = shift(sample.validTime); if (sample.validRange) sample.validRange = { start: shift(sample.validRange.start), end: shift(sample.validRange.end) }; }); });
      const a = analyze(e, `${date}T12:00:00+08:00`);
      expect(a.opportunities.length > 0).toBe(hasDaylight); expect(a.astronomicalRanges).toEqual([]);
    }
  });
  it("applies explicit calibration parameters, validates them, and keeps stable IDs independent of now", () => {
    const e = evidence(); const parameters = { ...defaults, parameterVersion: "test-calibration", directFraction: 0.95 };
    expect(analyze(e, PHOTO_NOW, { parameters }).opportunities.some((o) => o.goal === "hard-light-portrait")).toBe(false);
    expect(analyze(e, PHOTO_NOW, { parameters }).inputHash).not.toBe(analyze(e).inputHash);
    for (const patch of [{ minimumMinutes: NaN }, { directFraction: Infinity }, { diffuseFraction: 0.9 }, { fogVisibilityM: 30000 }, { parameterVersion: "" }])
      expect(() => analyze(e, PHOTO_NOW, { parameters: { ...defaults, ...patch } })).toThrow(/参数/);
  });
  it("uses the same window decisions for text and marks, with no expired invitations or defensive copy", () => {
    const a = analyze(evidence()), copy = createEvidenceInterpretation(a);
    expect(copy.windows.map((w) => w.id)).toEqual(a.windows.map((w) => w.id));
    const expired = createEvidenceInterpretation(analyze(evidence(), `${PHOTO_DATE}T15:00:00+08:00`));
    expect(expired.windows.every((w) => w.line.includes("已结束"))).toBe(true);
    const text = JSON.stringify([copy, expired]);
    expect(text).not.toMatch(/以现场为准|实际效果仍|不保证|到现场再判断|别抱太大期望|参考价值打折/);
    expect(JSON.stringify(expired)).not.toMatch(/值得等待|正在进行|为主推时段/);
  });
  it("prevents backup freezing rain/gust from bypassing legacy main selection", () => {
    for (const [field, value] of [["weatherCode", 66], ["windGust", 11]] as const) {
      const day = photoDay();
      day.hours.forEach((h) => { const b = structuredClone(h.riskInputs[0]); b.source.id = "backup"; b.weather[field].value = value; h.riskInputs.push(b); });
      expect(createScoredSlices(day, photoSolar, photoLocation, "street", PHOTO_NOW).every((w) => !w.eligible)).toBe(true);
      expect(analyzePhotography(day, photoSolar, photoLocation, PHOTO_NOW).advice.street.recommendedWindows).toEqual([]);
    }
  });
});
