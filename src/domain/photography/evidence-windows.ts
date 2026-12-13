/**
 * 文件作用：把有效证据读数按来源和模式送入风险规则，区分合格、阻断和缺项未知。合并相邻且条件兼容的机会、证据与风险区间，按当前时刻投影各题材窗口。
 *
 * 模块调用关系：
 * - 上游调用方：evidence-analysis 构建窗口，time-projection 更新时间状态，sunset-physics/index 复用风险资格判定，domain/photography/index 转导出。
 * - 下游依赖：domain/normalization 提供标准指标结构与缺项构造，risks 判定户外资格。
 *   evidence-sampling 与 evidence-units 匹配读数，evidence-types 定义输出，domain/time 计算时态和剩余时长。
 */
import { AIR_FIELDS, missing, WEATHER_FIELDS, type NormalizedHour } from "../normalization";
import type { Metric, SolarEvents } from "../types";
import { shanghaiIso, toEpoch, windowStatus } from "../time";
import { assessRecommendationEligibility } from "./risks";
import { chooseReading, hourlyPrecipitationReadings, stableIdentity, uniqueStrings, type EvidenceReading } from "./evidence-sampling";
import { PHOTOGRAPHY_GOAL_UNITS } from "./evidence-units";
import type { EvidenceOpportunity, EvidencePhotographyParameters, EvidenceRange, EvidenceWindow, EvidenceWindowRiskInterval, EvidenceWindowSegment } from "./evidence-types";

function metric(readings: EvidenceReading[], field: string): Metric<number> {
  const unit = PHOTOGRAPHY_GOAL_UNITS[field];
  const reading = unit ? chooseReading(field === "precipitation" ? hourlyPrecipitationReadings(readings) : readings, field, unit) : undefined;
  return reading ? { value: reading.sample.value, state: reading.sample.state, sourceIds: [reading.series.sourceId], notes: [] } : missing(`${field}预报缺失`);
}
/** Convert only for the existing pure per-source risk gate. No weather normalization,
 * interpolation or fallback occurs here; each model remains a separate risk input. */
export function qualifyEvidenceWindow(range: EvidenceRange, readings: EvidenceReading[]) {
  const groups = [...new Set(readings.map((r) => `${r.series.sourceId}/${r.series.model}`))].sort();
  const weather = (rs: EvidenceReading[]) => Object.fromEntries(WEATHER_FIELDS.map((f) => [f, metric(rs, f)])) as NormalizedHour["weather"];
  const air = (rs: EvidenceReading[]) => Object.fromEntries(AIR_FIELDS.map((f) => [f, metric(rs, f)])) as NormalizedHour["air"];
  const riskInputs: NormalizedHour["riskInputs"] = groups.map((group) => {
    const rs = readings.filter((r) => `${r.series.sourceId}/${r.series.model}` === group);
    const s = rs[0].series;
    return { source: { id: s.sourceId, provider: s.provider, dataset: s.dataset, model: s.model, kind: "forecast",
      fetchedAt: s.fetchedAt, issuedAt: s.issuedAt, validFrom: range.start, validTo: range.end,
      nativeResolution: null, attributionUrl: s.attributionUrl, status: rs.some((r) => r.sample.state === "stale") ? "stale" : "ok" },
    weather: weather(rs), air: air(rs) };
  });
  const merged = weather(readings);
  const gate = assessRecommendationEligibility({ ...range, weather: merged, primaryWeather: merged, air: air(readings), riskInputs });
  const unknowns = ["weatherCode", "precipitation", "windSpeed"].filter((f) => metric(readings, f).value === null).map((f) =>
    f === "precipitation" ? "缺少一小时降水量，小时降水风险资格未知。" : `${f}预报缺失，风险资格未知。`);
  return { ...gate, unknowns, qualification: !gate.eligible ? "blocked" as const : unknowns.length ? "unknown" as const : "eligible" as const };
}

export function astronomicalRanges(solar: SolarEvents) {
  return [
    ...(solar.occurrences ? [...solar.occurrences.morningBlue, ...solar.occurrences.eveningBlue] : [solar.morningBlue, solar.eveningBlue]).flatMap((range) => range ? [{ phase: "blue" as const, range }] : []),
    ...(solar.occurrences ? [...solar.occurrences.morningGolden, ...solar.occurrences.eveningGolden] : [solar.morningGolden, solar.eveningGolden]).flatMap((range) => range ? [{ phase: "golden" as const, range }] : []),
  ];
}
export function weatherCoverage(readings: EvidenceReading[]): EvidenceWindow["weatherCoverage"] {
  return readings.map(({ series, sample }) => ({ evidenceId: series.id, validTime: sample.validTime, validRange: sample.validRange,
    nativeStepSeconds: series.nativeStepSeconds, outputStepSeconds: series.outputStepSeconds }));
}
/** Keep original bounds/IDs as now moves; only the projection changes. Used by
 * downstream readers so textual invites and timeline markers share qualification. */
export function projectEvidenceWindows(windows: EvidenceWindow[], now: string | number, parameters: EvidencePhotographyParameters): EvidenceWindow[] {
  const epoch = toEpoch(now);
  if (!Number.isFinite(parameters.minimumMinutes) || parameters.minimumMinutes <= 0 || parameters.minimumMinutes > 1440) throw new RangeError("窗口最短时长参数无效");
  const projected = windows.map((w): EvidenceWindow => {
    const rawStatus = windowStatus(w.range.start, w.range.end, epoch);
    const status = rawStatus === "current" ? "ongoing" : rawStatus;
    const remainingRange = status === "past" ? null : { start: shanghaiIso(Math.max(Date.parse(w.range.start), epoch)), end: w.range.end };
    const remainingMinutes = remainingRange ? (Date.parse(remainingRange.end) - Date.parse(remainingRange.start)) / 60000 : 0;
    return { ...w, status, remainingRange, remainingMinutes, short: remainingMinutes > 0 && remainingMinutes < parameters.minimumMinutes,
      selection: status === "past" ? "record" : "candidate" };
  });
  const eligible = projected.filter((w) => w.qualification === "eligible" && !w.short && w.status !== "past")
    .sort((a, b) => b.level - a.level || Date.parse(a.range.start) - Date.parse(b.range.start) || a.id.localeCompare(b.id));
  for (const w of eligible) w.selection = w.status === "future" ? "waiting" : "candidate";
  for (const genre of ["landscape", "portrait", "street"] as const) {
    const best = eligible.find((w) => w.genre === genre);
    if (best) best.selection = "main";
  }
  return projected;
}
export type DraftOpportunity = { opportunity: EvidenceOpportunity; window: EvidenceWindow; signature: string };
const segmentState = (s: EvidenceWindowSegment) =>
  JSON.stringify([s.level, s.phase, s.directDiffuse, s.contrast, s.transparency, s.change, s.unknowns]);

function appendSegments(target: EvidenceWindowSegment[], incoming: EvidenceWindowSegment[]) {
  for (const segment of incoming) {
    const last = target.at(-1);
    if (last && Date.parse(last.range.end) === Date.parse(segment.range.start) && segmentState(last) === segmentState(segment)) {
      last.range.end = segment.range.end;
      last.reasons = uniqueStrings([...last.reasons, ...segment.reasons]);
    } else target.push(structuredClone(segment));
  }
}

function mergeRiskIntervals(intervals: EvidenceWindowRiskInterval[]) {
  const spans: EvidenceWindowRiskInterval[] = [];
  const lastByHazard = new Map<string, EvidenceWindowRiskInterval>();
  for (const interval of intervals.sort((a, b) => Date.parse(a.range.start) - Date.parse(b.range.start) || a.code.localeCompare(b.code))) {
    const key = JSON.stringify([interval.code, interval.blocking]);
    const last = lastByHazard.get(key);
    if (last && Date.parse(interval.range.start) <= Date.parse(last.range.end)) {
      if (Date.parse(interval.range.end) > Date.parse(last.range.end)) last.range.end = interval.range.end;
      last.messages = uniqueStrings([...last.messages, ...interval.messages]);
      last.sourceIds = uniqueStrings([...last.sourceIds, ...interval.sourceIds]);
    } else {
      const span = structuredClone(interval);
      spans.push(span);
      lastByHazard.set(key, span);
    }
  }
  return spans;
}

export function mergeEvidenceOpportunities(drafts: DraftOpportunity[], locationId: string) {
  const merged: DraftOpportunity[] = [];
  for (const draft of [...drafts].sort((a, b) => a.opportunity.goal.localeCompare(b.opportunity.goal) || Date.parse(a.window.range.start) - Date.parse(b.window.range.start))) {
    const previous = merged.at(-1);
    if (previous && previous.signature === draft.signature && previous.opportunity.goal === draft.opportunity.goal &&
        previous.window.qualification === draft.window.qualification && Date.parse(previous.window.range.end) === Date.parse(draft.window.range.start)) {
      previous.window.range = { start: previous.window.range.start, end: draft.window.range.end };
      previous.window.level = Math.max(previous.window.level, draft.window.level) as EvidenceWindow["level"];
      previous.opportunity.level = Math.max(previous.opportunity.level, draft.opportunity.level) as EvidenceOpportunity["level"];
      previous.window.blockers = uniqueStrings([...previous.window.blockers, ...draft.window.blockers]);
      previous.window.astronomicalRanges.push(...draft.window.astronomicalRanges);
      if (draft.window.segments) appendSegments(previous.window.segments ??= [], draft.window.segments);
      if (draft.window.riskIntervals) (previous.window.riskIntervals ??= []).push(...draft.window.riskIntervals);
      previous.window.weatherCoverage.push(...draft.window.weatherCoverage);
      previous.window.evidenceIds = uniqueStrings([...previous.window.evidenceIds, ...draft.window.evidenceIds]);
      previous.window.reasons = uniqueStrings([...previous.window.reasons, ...draft.window.reasons]);
      previous.opportunity.reasons = uniqueStrings([...previous.opportunity.reasons, ...draft.opportunity.reasons]);
      previous.opportunity.evidenceIds = [...previous.window.evidenceIds];
      previous.opportunity.unknowns = uniqueStrings([...previous.opportunity.unknowns, ...draft.opportunity.unknowns]);
      previous.opportunity.approximations = uniqueStrings([...previous.opportunity.approximations, ...draft.opportunity.approximations]);
    } else merged.push(structuredClone(draft));
  }
  return merged.map(({ opportunity, window }) => {
    const identity = stableIdentity([locationId, opportunity.genre, opportunity.goal, window.range]);
    opportunity.id = `opportunity:${identity}`;
    window.opportunityId = opportunity.id; window.id = `window:${identity}`; opportunity.windowIds = [window.id];
    const astronomy = new Map(window.astronomicalRanges.map(a => [JSON.stringify([a.phase, a.range.start, a.range.end]), a]));
    window.astronomicalRanges = [...astronomy.values()].sort((a, b) => Date.parse(a.range.start) - Date.parse(b.range.start));
    if (window.riskIntervals) window.riskIntervals = mergeRiskIntervals(window.riskIntervals);
    const coverage = new Map(window.weatherCoverage.map((r) => [JSON.stringify(r), r]));
    window.weatherCoverage = [...coverage.values()];
    return { opportunity, window };
  });
}
