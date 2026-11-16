import { WeatherEvidenceSchema } from "../schemas/evidence";
import { calculateSolarEvents, calculateSolarPosition } from "../solar";
import { shanghaiIso, toEpoch } from "../time";
import type { Genre } from "../types";
import { assessEvidenceLight } from "./evidence-light";
import { matchPhotographyGoals, PHOTOGRAPHY_GOALS } from "./evidence-opportunities";
import { readingsAt, readingRange, stableIdentity, uniqueStrings } from "./evidence-sampling";
import { astronomicalRanges, mergeEvidenceOpportunities, projectEvidenceWindows, qualifyEvidenceWindow, weatherCoverage, type DraftOpportunity } from "./evidence-windows";
import { DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS, EVIDENCE_PHOTOGRAPHY_MODEL_VERSION,
  EVIDENCE_PHOTOGRAPHY_SCHEMA_VERSION, type EvidencePhotographyInput, type EvidencePhotographyAnalysis,
  type EvidencePhotographyParameters, type PhotographyGoal } from "./evidence-types";

export function validateEvidencePhotographyParameters(p: EvidencePhotographyParameters) {
  if (!p || typeof p.parameterVersion !== "string" || !p.parameterVersion.trim() ||
    Object.keys(p).some((key) => !Object.hasOwn(DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS, key)) ||
    Object.keys(DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS).some((key) => key !== "parameterVersion" &&
      (typeof p[key as keyof typeof p] !== "number" || !Number.isFinite(p[key as keyof typeof p]) || (p[key as keyof typeof p] as number) < 0))) throw new RangeError("摄影参数必须完整、有限且非负，并提供版本");
  if (!(p.diffuseFraction < p.directFraction && p.directFraction <= 1 && p.fractionChange > 0 && p.fractionChange <= 1 &&
    p.clearCloudPercent < p.thickCloudPercent && p.thickCloudPercent <= 100 && p.cloudChangePercent > 0 && p.cloudChangePercent <= 100 &&
    p.lowLayerHeightM > 0 && p.fogVisibilityM < p.distantVisibilityM && p.distantVisibilityM <= p.clearVisibilityM &&
    p.fogHumidityPercent <= 100 && p.clearAod < p.hazyAod && p.lowSunDegrees > 0 && p.lowSunDegrees <= 90 &&
    p.hardSunDegrees > 0 && p.hardSunDegrees <= 90 && p.minimumMinutes > 0 && p.minimumMinutes <= 1440)) throw new RangeError("摄影参数次序或范围无效");
}

/** Pure single-Shanghai-day entry. Cross-midnight analysis is composed by calling
 * each day independently; an exclusive next-midnight end belongs to this day. */
export function analyzeEvidencePhotography(input: EvidencePhotographyInput): EvidencePhotographyAnalysis {
  const evidence = WeatherEvidenceSchema.parse(input.evidence);
  const now = toEpoch(input.now), p = input.parameters ?? DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS;
  validateEvidencePhotographyParameters(p);
  const point = evidence.samplingPlan.points.find((pt) => pt.id === input.pointId);
  if (!point || point.latitude !== evidence.target.latitude || point.longitude !== evidence.target.longitude) throw new RangeError("摄影光线分析必须指定目标坐标的采样点");
  const dayStart = Date.parse(`${evidence.target.localDate}T00:00:00+08:00`), dayEnd = dayStart + 86400000;
  const start = Date.parse(evidence.requestedRange.start), end = Date.parse(evidence.requestedRange.end);
  if (start < dayStart || end > dayEnd) throw new RangeError("摄影分析范围必须在目标北京时间单日内");
  const expectedSolar = calculateSolarEvents(evidence.target.localDate, evidence.target);
  for (const key of ["sunrise", "sunset", "morningBlue", "morningGolden", "eveningGolden", "eveningBlue"] as const) {
    const a = input.solar[key], b = expectedSolar[key];
    const same = typeof a === "string" && typeof b === "string" ? Date.parse(a) === Date.parse(b)
      : a === null || b === null ? a === b : typeof a === "object" && typeof b === "object" &&
        Date.parse(a.start) === Date.parse(b.start) && Date.parse(a.end) === Date.parse(b.end);
    if (!same) throw new RangeError("太阳事件与目标地点或日期不匹配");
  }
  if (input.solar.occurrences) {
    for (const key of ["sunrise", "sunset", "morningBlue", "morningGolden", "eveningGolden", "eveningBlue"] as const) {
      const normalize = (value: string | { start: string; end: string }) => typeof value === "string"
        ? Date.parse(value) : [Date.parse(value.start), Date.parse(value.end)];
      if (JSON.stringify(input.solar.occurrences[key].map(normalize)) !== JSON.stringify(expectedSolar.occurrences![key].map(normalize))) {
        throw new RangeError("太阳事件完整序列与目标地点或日期不匹配");
      }
    }
  }
  const goals = [...new Set(input.goals ?? Object.keys(PHOTOGRAPHY_GOALS) as PhotographyGoal[])].sort();
  if (goals.some((goal) => !Object.hasOwn(PHOTOGRAPHY_GOALS, goal))) throw new RangeError("未知摄影目标");
  const astro = astronomicalRanges(input.solar);
  const localSeries = evidence.series.filter((s) => s.pointId === point.id);
  const boundaries = [...new Set([start, end, ...astro.flatMap((r) => [Date.parse(r.range.start), Date.parse(r.range.end)]),
    ...localSeries.flatMap((series) => series.samples.flatMap((sample) => {
      const r = readingRange(series, sample); return r ? [Date.parse(r.start), Date.parse(r.end)] : [];
    }))])].filter((t) => t >= start && t <= end).sort((a, b) => a - b);
  // Split at the geometric horizon as well as named solar events, so a midpoint
  // never promotes a below-horizon segment into a direct-light opportunity.
  for (let i = 0; i < boundaries.length - 1; i++) {
    const from = boundaries[i], to = boundaries[i + 1];
    const a = calculateSolarPosition(from, point).altitude, b = calculateSolarPosition(to, point).altitude;
    if (a !== null && b !== null && a * b < 0) {
      let low = from, high = to;
      while (high - low > 1000) {
        const mid = (low + high) / 2, altitude = calculateSolarPosition(mid, point).altitude!;
        if ((altitude >= 0) === (a >= 0)) low = mid; else high = mid;
      }
      boundaries.splice(i + 1, 0, Math.round((low + high) / 2)); i++;
    }
  }
  const drafts: DraftOpportunity[] = [], components: EvidencePhotographyAnalysis["components"] = [], risks: EvidencePhotographyAnalysis["risks"] = [];
  const eligibility: EvidencePhotographyAnalysis["eligibility"] = [];
  const unknowns: string[] = [], approximations = ["瞬时天气值按已声明的API输出步长保持，区间量严格使用原始有效区间。", "太阳高度和方位按片段中点计算，目标角度阈值按片段评估。",
    p.parameterVersion === DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS.parameterVersion ? "机会等级采用待案例校准的目标规则。" : "机会等级采用调用者指定的版本化目标参数。"];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const from = boundaries[i], to = boundaries[i + 1];
    const range = { start: shanghaiIso(from), end: shanghaiIso(to) };
    const readings = readingsAt(evidence, point.id, (from + to) / 2);
    const nextStep = Math.min(...readings.flatMap((r) => {
      const nativeRange = readingRange(r.series, r.sample); return nativeRange ? [Date.parse(nativeRange.end)] : [];
    }));
    const next = nextStep < end ? readingsAt(evidence, point.id, nextStep + 1) : [];
    const light = assessEvidenceLight(range, readings, next, input.solar, point, p);
    components.push(light);
    const gate = qualifyEvidenceWindow(range, readings);
    eligibility.push({ range, qualification: gate.qualification, blockers: gate.blockers, unknowns: gate.unknowns,
      evidenceIds: uniqueStrings(readings.filter((r) => ["weatherCode", "precipitation", "windSpeed", "windGust", "referenceAqi"].includes(r.series.field)).map((r) => r.series.id)) });
    risks.push(...gate.risks); unknowns.push(...light.unknowns, ...gate.unknowns); approximations.push(...light.approximations);
    const expectedLayers = evidence.samplingPlan.pressureLevelsHpa;
    if (expectedLayers.some((level) => !readings.some((r) => r.series.field === "cloudCoverPressure" && r.series.pressureHpa === level) ||
      !readings.some((r) => r.series.field === "geopotentialHeight" && r.series.pressureHpa === level))) unknowns.push("部分请求压力层的云量或位势高度缺失。");
    const comparisons = evidence.comparisons.filter((c) => c.pointId === point.id &&
      (c.validRange ? Date.parse(c.validRange.start) < to && Date.parse(c.validRange.end) > from
        : readings.some((r) => c.evidenceIds.includes(r.series.id) && Date.parse(r.sample.validTime) === Date.parse(c.validTime))));
    const diverged = comparisons.filter((c) => c.diverged === true);
    const uncalibrated = comparisons.filter((c) => c.diverged === null).map((c) => {
      const field = c.field === "precipitation" ? "降水量" : c.field.includes("Radiation") ? "辐射" : "天气量";
      const unit = evidence.series.find((s) => s.id === c.evidenceIds[0])!.unit;
      return `${field}同区间来源差值为${c.difference} ${unit}，分歧阈值未标定。`;
    });
    unknowns.push(...uncalibrated);
    if (diverged.length) unknowns.push("部分天气来源在本时段达到显著分歧阈值。");
    for (const match of matchPhotographyGoals(light, readings, goals, p)) {
      const info = PHOTOGRAPHY_GOALS[match.goal];
      const evidenceIds = uniqueStrings([...match.evidenceIds, ...readings.filter((r) => ["weatherCode", "precipitation", "windSpeed", "windGust", "referenceAqi"].includes(r.series.field)).map((r) => r.series.id)]);
      const partUnknowns = uniqueStrings([...light.unknowns, ...gate.unknowns, ...uncalibrated, ...(diverged.length ? ["本时段存在来源分歧。"] : [])]);
      const level = diverged.length || partUnknowns.some((s) => /旧预报/.test(s)) ? Math.min(match.level, 3) as 1 | 2 | 3
        : partUnknowns.length ? Math.min(match.level, 4) as 1 | 2 | 3 | 4 : match.level;
      const reasons = uniqueStrings([...match.reasons, ...gate.risks.map((r) => r.message)]);
      drafts.push({ opportunity: { id: "pending", ...info, genre: info.genre, goal: match.goal, kind: "inference", level,
        windowIds: [], reasons, evidenceIds, unknowns: partUnknowns, approximations: uniqueStrings([...light.approximations, ...match.approximations]) },
      window: { id: "pending", opportunityId: "pending", genre: info.genre, range, status: "future", remainingRange: range, remainingMinutes: (to - from) / 60000,
        qualification: gate.qualification, selection: "candidate", short: false, level, reasons, blockers: gate.blockers,
        evidenceIds, weatherCoverage: weatherCoverage(readings), astronomicalRanges: astro.filter((a) => Date.parse(a.range.start) < to && Date.parse(a.range.end) > from) },
      signature: JSON.stringify([match.goal, level, gate.qualification, gate.blockers, light.phase, light.directDiffuse.value, light.transparency.value, light.change.value]) });
    }
  }
  const merged = mergeEvidenceOpportunities(drafts, evidence.target.locationId);
  const windows = projectEvidenceWindows(merged.map((m) => m.window), now, p);
  const opportunities = merged.map((m) => m.opportunity);
  const available = windows.filter((w) => w.qualification === "eligible" && !w.short && w.status !== "past");
  const future = available.filter((w) => w.status === "future");
  const genreEntries = (["landscape", "portrait", "street"] as Genre[]).map((genre) => {
    const ws = available.filter((w) => w.genre === genre).sort((a, b) => Date.parse(a.remainingRange!.start) - Date.parse(b.remainingRange!.start) || b.level - a.level);
    const all = windows.filter((w) => w.genre === genre && w.status !== "past");
    const state = ws.length ? "available" : all.some((w) => w.qualification === "eligible" && w.short) ? "short-only"
      : all.some((w) => w.qualification === "blocked") ? "blocked" : all.some((w) => w.qualification === "unknown") ? "unknown"
        : components.every((c) => c.phase === "night") ? "no-opportunity" : unknowns.length && !opportunities.some((o) => o.genre === genre) ? "unknown" : "no-opportunity";
    return [genre, { state,
      opportunityIds: opportunities.filter((o) => o.genre === genre).map((o) => o.id), mainWindowIds: ws.filter((w) => w.selection === "main").map((w) => w.id),
      waitingWindowIds: ws.filter((w) => w.status === "future").map((w) => w.id), nextWindowId: ws[0]?.id ?? null }];
  });
  const anyKnown = components.some((c) => [c.directDiffuse, c.transparency].some((part) => part.state === "assessed"));
  const selectionState = available.length ? "available" : windows.some((w) => w.status !== "past" && w.qualification === "eligible" && w.short) ? "short-only"
    : windows.some((w) => w.status !== "past" && w.qualification === "blocked") ? "blocked" : !anyKnown || windows.some((w) => w.qualification === "unknown") ? "unknown" : "no-opportunity";
  return { schemaVersion: EVIDENCE_PHOTOGRAPHY_SCHEMA_VERSION, modelVersion: EVIDENCE_PHOTOGRAPHY_MODEL_VERSION,
    parameterVersion: p.parameterVersion, inputHash: stableIdentity([evidence.id, evidence.schemaVersion, EVIDENCE_PHOTOGRAPHY_MODEL_VERSION, input.solar, point, goals, p, now]),
    assessedAt: shanghaiIso(now), assessedRange: evidence.requestedRange, state: !anyKnown ? "unknown" : unknowns.length ? "partial" : "assessed",
    coverage: evidence.actualCoverage.filter((c) => localSeries.some((s) => s.id === c.evidenceId)), components,
    reasons: uniqueStrings(opportunities.flatMap((o) => o.reasons)), evidenceIds: uniqueStrings([...components.flatMap((c) => c.evidenceIds), ...opportunities.flatMap((o) => o.evidenceIds)]),
    opportunities, windows, risks, eligibility, unknowns: uniqueStrings([...unknowns, ...evidence.failures.filter((f) => f.pointId === point.id || f.pointId === null).map((f) => f.message)]),
    approximations: uniqueStrings(approximations), astronomicalRanges: astro,
    selection: { main: windows.filter((w) => w.selection === "main").map((w) => w.id), next: genreEntries.flatMap(([, g]) => typeof g === "object" && g.nextWindowId ? [g.nextWindowId] : []),
      waiting: future.map((w) => w.id), records: windows.filter((w) => w.status === "past").map((w) => w.id), state: selectionState },
    genres: Object.fromEntries(genreEntries) as EvidencePhotographyAnalysis["genres"] };
}
