/**
 * 文件作用：物理晚霞模型入口，创建全方位云场采样计划，并用球形大气单次散射逐帧评估云色与覆盖范围。汇总峰值、整体等级、风险资格、等待窗口及证据链。
 *
 * 模块调用关系：
 * - 上游调用方：server/source-loader/place-evidence 生成采样计划，server/journal/generation/service 执行评估。
 *   domain/photography/index 转导出接口，content/interpret/sunset-words 引用结果类型。
 * - 下游依赖：evidence 和 geometry 组织空间天气证据，sky 计算天空分区，parameters、methods 和 types 提供参数、依据与契约。
 *   time-projection 生成窗口，../evidence-windows 判定风险资格，domain/solar 与 domain/schemas/evidence 提供太阳事件和输入校验。
 */
import { projectPhysicalSunsetWindows, physicalSunsetTimeSelection, unionExtent } from "./time-projection";
import { SamplingPlanSchema, WeatherEvidenceSchema } from "../../schemas/evidence";
import { CoordinatesSchema } from "../../schemas/primitives";
import { calculateSolarEvents, calculateSolarPosition } from "../../solar";
import { shanghaiIso, toEpoch } from "../../time";
import type { SolarEvents } from "../../types";
import { readingsAt, readingRange, stableIdentity, uniqueStrings } from "../evidence-sampling";
import { qualifyEvidenceWindow } from "../evidence-windows";
import type { EvidenceRange } from "../evidence-types";
import { createFieldContext, createRegistry, rememberReading } from "./evidence";
import { destination } from "./geometry";
import { PHYSICAL_SUNSET_APPROXIMATIONS, PHYSICAL_SUNSET_REFERENCES } from "./methods";
import { DEFAULT_PHYSICAL_SUNSET_PARAMETERS, physicalSunsetLevel, validatePhysicalSunsetParameters } from "./parameters";
import { assessSky } from "./sky";
import { PHYSICAL_SUNSET_METHOD_VERSION, PHYSICAL_SUNSET_MODEL_VERSION, PHYSICAL_SUNSET_SCHEMA_VERSION,
  type PhysicalFrame, type PhysicalSkyCell, type PhysicalSunsetAssessment, type PhysicalSunsetInput,
  type PhysicalSunsetSamplingInput, type SunsetExtent } from "./types";

export * from "./types";
export { DEFAULT_PHYSICAL_SUNSET_PARAMETERS, physicalSunsetLevel, validatePhysicalSunsetParameters } from "./parameters";

/** Full azimuth sampling covers both sunward illumination and visible cloud
 * directions. Historical adapters may supply a different truthful grid instead. */
export function createPhysicalSunsetSamplingPlan(input: PhysicalSunsetSamplingInput) {
  const target = CoordinatesSchema.parse(input.target), p = input.parameters ?? DEFAULT_PHYSICAL_SUNSET_PARAMETERS;
  validatePhysicalSunsetParameters(p);
  const pointId = input.pointId ?? "observer";
  const points = [{ id: pointId, ...target }];
  for (const distance of p.samplingRadiiKm) for (let bearing = 0; bearing < 360; bearing += p.azimuthStepDegrees) {
    points.push({ id: `${pointId}/r${distance}/a${bearing}`, ...destination(target, bearing, distance, p.earthRadiusM) });
  }
  return SamplingPlanSchema.parse({ id: `physical-sunset:${stableIdentity([target, pointId, p.parameterVersion, p.samplingRadiiKm, p.azimuthStepDegrees, p.pressureLevelsHpa, p.earthRadiusM])}`,
    version: `${PHYSICAL_SUNSET_MODEL_VERSION}/${p.parameterVersion}`, points, pressureLevelsHpa: p.pressureLevelsHpa });
}

const timeKeys = ["sunrise", "sunset", "morningBlue", "morningGolden", "eveningGolden", "eveningBlue"] as const;
const normalized = (v: string | EvidenceRange | null) => typeof v === "string" ? Date.parse(v)
  : v === null ? null : [Date.parse(v.start), Date.parse(v.end)];
function validateSolar(solar: SolarEvents, expected: SolarEvents) {
  for (const key of timeKeys) {
    if (JSON.stringify(normalized(solar[key])) !== JSON.stringify(normalized(expected[key]))) throw new RangeError("晚霞太阳事件与目标地点或日期不匹配");
    if (solar.occurrences && JSON.stringify(solar.occurrences[key].map(normalized)) !== JSON.stringify(expected.occurrences![key].map(normalized)))
      throw new RangeError("晚霞太阳事件完整序列与目标地点或日期不匹配");
  }
}
const rangeKey = (r: EvidenceRange) => `${Date.parse(r.start)}/${Date.parse(r.end)}`;
const intersection = (a: EvidenceRange, b: EvidenceRange) => Date.parse(a.start) < Date.parse(b.end) && Date.parse(a.end) > Date.parse(b.start);
const emptyExtent = (): SunsetExtent => ({ solidAngleSr: 0, skyFraction: 0, sectors: [] });
function extent(cells: PhysicalSkyCell[], threshold: number): SunsetExtent {
  const coloured = cells.filter((c) => c.score !== null && c.score >= threshold);
  const solidAngleSr = coloured.reduce((sum, c) => sum + c.solidAngleSr, 0);
  return { solidAngleSr, skyFraction: solidAngleSr / (2 * Math.PI),
    sectors: coloured.map((c) => ({ azimuthRange: c.azimuthRange, elevationRange: c.elevationRange })) };
}
/** Pure inference; input hashes include actual samples, not only a caller's ID.
 * `now` only projects stable windows; the entire forecast sequence is retained. */
export function assessPhysicalSunset(input: PhysicalSunsetInput): PhysicalSunsetAssessment {
  const e = WeatherEvidenceSchema.parse(input.evidence), now = toEpoch(input.now);
  const p = structuredClone(input.parameters ?? DEFAULT_PHYSICAL_SUNSET_PARAMETERS);
  validatePhysicalSunsetParameters(p);
  const observer = e.samplingPlan.points.find((pt) => pt.id === input.pointId);
  if (!observer || observer.latitude !== e.target.latitude || observer.longitude !== e.target.longitude) throw new RangeError("晚霞必须指定目标地点的观察者采样点");
  const dayStart = Date.parse(`${e.target.localDate}T00:00:00+08:00`);
  if (Date.parse(e.requestedRange.end) <= dayStart || Date.parse(e.requestedRange.start) >= dayStart + 86400000)
    throw new RangeError("晚霞证据请求区间必须与目标北京时间日期相交");
  const expected = calculateSolarEvents(e.target.localDate, e.target);
  validateSolar(input.solar, expected);
  const astronomicalRanges = [...new Map((input.solar.occurrences ? [...input.solar.occurrences.eveningGolden, ...input.solar.occurrences.eveningBlue]
    : [input.solar.eveningGolden, input.solar.eveningBlue].filter((r): r is EvidenceRange => r !== null)).map((r) => [rangeKey(r), r])).values()]
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const sunsets = new Set(input.solar.occurrences?.sunset ?? (input.solar.sunset ? [input.solar.sunset] : []));
  // A twilight range can intersect Shanghai midnight while its actual sunset
  // belongs to the adjacent day. Preserve the complete cycle, not a clipped fake.
  for (const offset of [-1, 1]) {
    const date = shanghaiIso(Date.parse(`${e.target.localDate}T12:00:00+08:00`) + offset * 86400000).slice(0, 10);
    const adjacent = calculateSolarEvents(date, e.target);
    for (const sunset of adjacent.occurrences?.sunset ?? []) {
      const adjacentRanges = [...(adjacent.occurrences?.eveningGolden ?? []), ...(adjacent.occurrences?.eveningBlue ?? [])];
      if (astronomicalRanges.some((r) => adjacentRanges.some((a) => rangeKey(a) === rangeKey(r) &&
        Math.abs((Date.parse(a.start) + Date.parse(a.end)) / 2 - Date.parse(sunset)) < 12 * 3600000))) sunsets.add(sunset);
    }
  }
  const cycles = [...sunsets].sort((a, b) => Date.parse(a) - Date.parse(b)).map((sunsetTime) => ({ sunsetTime,
    range: { start: shanghaiIso(Date.parse(sunsetTime) - p.beforeSunsetMinutes * 60000), end: shanghaiIso(Date.parse(sunsetTime) + p.afterSunsetMinutes * 60000) } }))
    .filter((c) => intersection(c.range, e.requestedRange));
  const evidenceHash = stableIdentity(e), solarHash = stableIdentity(input.solar), parameterHash = stableIdentity(p);
  const registry = createRegistry(), sequence: PhysicalFrame[] = [], risks: PhysicalSunsetAssessment["risks"] = [];
  const unknowns: string[] = [], requestedLayers = e.samplingPlan.pressureLevelsHpa;
  if (requestedLayers.length < 2) unknowns.push("没有至少两个请求压力层，无法计算多层云体积。");
  if (!cycles.length) unknowns.push(sunsets.size ? "天气请求区间没有与日落评价窗口相交。" : "目标日期没有有效日落几何。");
  for (const cycle of cycles) {
    const start = Date.parse(cycle.range.start), end = Date.parse(cycle.range.end);
    const boundaries = new Set<number>([start, end]);
    for (let t = start + p.geometryStepMinutes * 60000; t < end; t += p.geometryStepMinutes * 60000) boundaries.add(t);
    for (const series of e.series) for (const sample of series.samples) {
      const r = readingRange(series, sample);
      if (r) for (const t of [Date.parse(r.start), Date.parse(r.end)]) if (t > start && t < end) boundaries.add(t);
    }
    const edges = [...boundaries].sort((a, b) => a - b);
    for (let i = 0; i < edges.length - 1; i++) {
      const from = edges[i], to = edges[i + 1], epoch = (from + to) / 2;
      const range = { start: shanghaiIso(from), end: shanghaiIso(to) }, at = shanghaiIso(epoch);
      const ctx = createFieldContext(e, epoch, observer, p, registry), local = ctx.at(observer);
      const elevationM = p.observerElevationM ?? local?.terrainM ?? null;
      const directions = assessSky(ctx, observer, elevationM, epoch, p), cells = directions.flatMap((d) => d.cells);
      const knownArea = cells.filter((c) => c.score !== null).reduce((sum, c) => sum + c.solidAngleSr, 0);
      const coverageFraction = Math.min(1, knownArea / (2 * Math.PI));
      const knownScoreLowerBound = cells.reduce((sum, c) => sum + c.knownScoreLowerBound * c.solidAngleSr, 0) / (2 * Math.PI);
      const score = coverageFraction + 1e-10 >= p.minimumCoverage ? knownScoreLowerBound : null;
      const peaks = cells.flatMap((c) => c.layers.filter((l) => l.score !== null && l.score > 0).map((l) => ({ score: l.score!, pressureHpa: l.pressureHpa,
        azimuthRange: c.azimuthRange, elevationRange: c.elevationRange }))).sort((a, b) => b.score - a.score || a.azimuthRange[0] - b.azimuthRange[0] || b.pressureHpa - a.pressureHpa);
      const readings = readingsAt(e, observer.id, epoch), gate = qualifyEvidenceWindow(range, readings);
      risks.push(...gate.risks);
      const frameUnknowns = uniqueStrings([...cells.flatMap((c) => c.layers.flatMap((l) => l.unknowns)), ...gate.unknowns]);
      const riskReadings = readings.filter((r) => ["weatherCode", "precipitation", "windSpeed", "windGust", "referenceAqi"].includes(r.series.field));
      const frameLayers = cells.flatMap((c) => c.layers), paths = frameLayers.flatMap((l) => [l.sunPath, l.viewPath]).filter((path) => path !== null);
      const reasons = [
        `具备完整光路的天空面积占${Math.round(coverageFraction * 100)}%。`,
        ...(frameLayers.some((l) => l.cloudFraction !== null && l.cloudFraction > 0) ? ["可见方向存在云层。"] : frameLayers.every((l) => l.cloudFraction === 0 || l.state === "underground") ? ["可见方向缺少可着色云层。"] : []),
        ...(paths.some((path) => path.geometricBlocked) ? ["部分太阳或观察光路被地影或地面遮挡。"] : []),
        ...(paths.some((path) => path.cloudOpticalDepth !== null && path.cloudOpticalDepth > 1) ? ["部分光路的其它云层产生较强遮挡。"] : []),
        ...(paths.some((path) => path.aerosolOpticalDepth !== null && path.aerosolOpticalDepth[1] > 1) ? ["部分光路的气溶胶消光明显削弱可见亮度。"] : []),
      ];
      const observerSolar = calculateSolarPosition(epoch, observer);
      const frame: PhysicalFrame = { id: `sunset-frame:${stableIdentity([evidenceHash, p, cycle.sunsetTime, range])}`, range, at, sunsetTime: cycle.sunsetTime,
        observerSolar: { altitudeDegrees: observerSolar.altitude, azimuthDegrees: observerSolar.azimuth },
        directions, state: score === null ? knownArea || cells.some((c) => c.state === "partial") ? "partial" : "unknown" : coverageFraction < 1 - 1e-9 ? "partial" : "assessed",
        score, knownScoreLowerBound, level: score === null ? null : physicalSunsetLevel(score, p), coverageFraction,
        extent: extent(cells, p.opportunityCellScore), peak: peaks[0] ?? null,
        qualification: gate.qualification, blockers: gate.blockers, unknowns: frameUnknowns,
        riskEvidenceIds: uniqueStrings(riskReadings.map((r) => r.series.id)), riskWeatherSupportIds: riskReadings.map((r) => rememberReading(r, registry)), reasons };
      sequence.push(frame); unknowns.push(...frameUnknowns);
    }
  }
  const totalMinutes = sequence.reduce((sum, f) => sum + (Date.parse(f.range.end) - Date.parse(f.range.start)) / 60000, 0);
  const weighted = (value: (frame: PhysicalFrame) => number) => totalMinutes ? sequence.reduce((sum, f) => sum + value(f) *
    (Date.parse(f.range.end) - Date.parse(f.range.start)) / 60000, 0) / totalMinutes : 0;
  const coverageFraction = weighted((f) => f.coverageFraction), meanScoreLowerBound = weighted((f) => f.knownScoreLowerBound);
  const activeMinutes = sequence.filter((f) => f.extent.sectors.length).reduce((sum, f) => sum + (Date.parse(f.range.end) - Date.parse(f.range.start)) / 60000, 0);
  const colouredAreaMinutes = weighted((f) => f.extent.skyFraction) * totalMinutes;
  const persistenceFactor = Math.min(1, activeMinutes / p.persistenceReferenceMinutes);
  const score = totalMinutes > 0 && coverageFraction + 1e-10 >= p.minimumCoverage ? meanScoreLowerBound * (0.5 + 0.5 * persistenceFactor) : null;
  const peakFrame = [...sequence].filter((f) => f.peak).sort((a, b) => b.peak!.score - a.peak!.score || Date.parse(a.at) - Date.parse(b.at))[0];
  const peak = peakFrame ? { ...peakFrame.peak!, frameId: peakFrame.id, at: peakFrame.at, frameScore: peakFrame.score, level: physicalSunsetLevel(peakFrame.peak!.score, p) } : null;
  const windows = projectPhysicalSunsetWindows(sequence, now, evidenceHash, p);
  const usedColumns = new Set(sequence.flatMap((f) => f.directions.flatMap((d) => d.cells.flatMap((c) => c.layers.flatMap((l) => l.columnSupportIds)))));
  const columnSupport = [...registry.columns.values()].filter((c) => usedColumns.has(c.id)).sort((a, b) => a.id.localeCompare(b.id));
  const usedWeather = new Set([...columnSupport.flatMap((c) => c.weatherSupportIds), ...sequence.flatMap((f) => f.riskWeatherSupportIds)]);
  const weatherSupport = [...registry.weather.values()].filter((w) => usedWeather.has(w.id)).sort((a, b) => a.id.localeCompare(b.id));
  const evidenceIds = uniqueStrings([...weatherSupport.map((w) => w.evidenceId), ...sequence.flatMap((f) => f.riskEvidenceIds)]);
  return { schemaVersion: PHYSICAL_SUNSET_SCHEMA_VERSION, modelVersion: PHYSICAL_SUNSET_MODEL_VERSION, methodVersion: PHYSICAL_SUNSET_METHOD_VERSION,
    parameterVersion: p.parameterVersion, parameters: p,
    input: { evidenceId: e.id, evidenceSchemaVersion: e.schemaVersion, samplingPlanId: e.samplingPlan.id, samplingPlanVersion: e.samplingPlan.version,
      pointId: observer.id, evidenceHash, solarHash, parameterHash, hash: stableIdentity([evidenceHash, solarHash, parameterHash, observer.id, now]) },
    assessedAt: shanghaiIso(now), evaluationRanges: cycles.map((c) => c.range), astronomicalRanges, sunsetTimes: cycles.map((c) => c.sunsetTime),
    state: score === null ? "unknown" : coverageFraction < 1 - 1e-9 || unknowns.length ? "partial" : "assessed",
    overall: { score, level: score === null ? null : physicalSunsetLevel(score, p), coverageFraction, meanScoreLowerBound, colouredAreaMinutes,
      activeMinutes, persistenceFactor, extent: sequence.length ? unionExtent(sequence.map((f) => f.extent)) : emptyExtent(),
      peakRelation: score === null ? "unknown" : !peak ? "no-colour" : score >= peak.score * 0.5 && persistenceFactor === 1 ? "sustained" : "local-or-brief" },
    peak, sequence, windows,
    selection: physicalSunsetTimeSelection(sequence, windows, score, now),
    weatherSupport, columnSupport, evidenceIds, coverage: e.actualCoverage.filter((c) => evidenceIds.includes(c.evidenceId)),
    dataStates: { failures: e.failures, comparisons: e.comparisons,
      staleEvidenceIds: e.series.filter((s) => s.samples.some((sample) => sample.state === "stale")).map((s) => s.id),
      unresolvedEvidenceIds: e.series.filter((s) => s.derivation.status === "unresolved" || s.runIdentity === "unavailable").map((s) => s.id),
      missingSamples: e.series.flatMap((s) => s.samples.filter((sample) => sample.state === "missing").map((sample) => ({
        evidenceId: s.id, pointId: s.pointId, field: s.field, pressureHpa: s.pressureHpa, validTime: sample.validTime,
        validRange: sample.validRange, reasonCode: sample.reasonCode }))) },
    risks: [...new Map(risks.map((r) => [JSON.stringify(r), r])).values()], unknowns: uniqueStrings([...unknowns, ...e.failures.map((f) => f.message)]),
    reasons: ["按太阳至云层、云层至观察者两条球面光路计算霞色。", "整体条件按完整评价时段与全天空面积积分，局部峰值单列。",
      `参数要求${p.pressureLevelsHpa.length}个压力层，实际请求${requestedLayers.length}个；原始有效区间保存在支持记录中。`],
    approximations: structuredClone(PHYSICAL_SUNSET_APPROXIMATIONS), references: structuredClone(PHYSICAL_SUNSET_REFERENCES) };
}
