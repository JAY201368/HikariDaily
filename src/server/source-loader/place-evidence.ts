/**
 * 文件作用：为已解析地点生成摄影所需的气象采样计划，加载天气证据并判断核心天气字段可用性。
 *
 * 模块调用关系：
 * - 上游调用方：摄影 capability 服务和日刊调度器；source-loader/index 转出入口。
 * - 下游依赖：domain/photography/sunset-physics 生成采样计划，evidence-service 读取已验证证据，domain/photography/evidence-sampling 读取覆盖与观测值。
 */
import "server-only";
import type { SourceTarget } from "../../domain/normalization/snapshot";
import type { WeatherEvidence } from "../../domain/schemas/evidence";
import { coreWeatherFields, observerEvidenceUnits, uncapturedMetPast } from "../../domain/normalization/evidence";
import { AIR_FIELDS } from "../../domain/normalization/snapshot";
import { chooseReading, readingRange, readingsAt } from "../../domain/photography/evidence-sampling";
import { HOUR_MS } from "../../domain/schemas/primitives";
import { createPhysicalSunsetSamplingPlan } from "../../domain/photography/sunset-physics";
import { loadWeatherEvidenceWithValidation, type ValidatedWeatherEvidence } from "./evidence-service";

export type PlaceWeatherEvidenceRequest = { location: SourceTarget; range: WeatherEvidence["requestedRange"]; signal?: AbortSignal; deadline?: number };
export type WeatherAvailability = {
  status: "available" | "stale" | "partial" | "unavailable";
  requestedRange: WeatherEvidence["requestedRange"];
  actualCoverage: WeatherEvidence["actualCoverage"];
  failures: WeatherEvidence["failures"];
};
const coreFields = new Set<string>([...coreWeatherFields, ...AIR_FIELDS]);
export function weatherAvailability(evidence: WeatherEvidence, checkedAt?: string): WeatherAvailability {
  const any = evidence.actualCoverage.some((s) => s.ranges.length > 0);
  const start = Date.parse(evidence.requestedRange.start), end = Date.parse(evidence.requestedRange.end);
  const now = checkedAt ? Date.parse(checkedAt) : evidence.series.reduce((latest,s) => Math.max(latest,Date.parse(s.checkedAt)),0);
  const observer = evidence.samplingPlan.points.find(p => p.latitude === evidence.target.latitude && p.longitude === evidence.target.longitude);
  const local = {...evidence,series:evidence.series.filter(s => s.pointId === observer?.id && s.pressureHpa === null)};
  let stale = false, coreMissing = false;
  for (let t = start; t < end; t = (Math.floor(t / HOUR_MS) + 1) * HOUR_MS) {
    const hourStart = Math.floor(t / HOUR_MS) * HOUR_MS, hourEnd = hourStart + HOUR_MS;
    const readings = readingsAt(local, observer?.id ?? "", t).filter(({ series, sample }) => {
      const range = readingRange(series,sample);
      if (!range || Date.parse(range.end) < Math.min(end,hourEnd)) return false;
      return series.temporalSemantics === "instant" || Date.parse(range.start) === hourStart && Date.parse(range.end) === hourEnd;
    });
    for (const [field, unit] of Object.entries(observerEvidenceUnits)) {
      const chosen = chooseReading(readings, field, unit);
      if (!chosen && coreFields.has(field)) coreMissing = true;
      if (chosen?.sample.state === "stale" && hourEnd > now) stale = true;
    }
  }
  const met = new Map(local.series.filter(s => s.sourceId === "met-norway").map(s => [s.id,s]));
  const complete = evidence.actualCoverage.length === evidence.series.length && evidence.actualCoverage.every(c =>
    c.ranges.length === 1 && Date.parse(c.ranges[0].start) === start && Date.parse(c.ranges[0].end) === end ||
    met.get(c.evidenceId)?.samples.every(s => s.value !== null || s.reasonCode === "MET_NOT_CAPTURED"));
  return { status: !any ? "unavailable" : stale ? "stale" : complete && !coreMissing && evidence.failures.every(uncapturedMetPast) ? "available" : "partial",
    requestedRange: evidence.requestedRange, actualCoverage: evidence.actualCoverage, failures: evidence.failures };
}
/** Resolved place only. Sampling always imports the current versioned physical defaults. */
export function createPlaceWeatherEvidenceLoader(load: (input: Parameters<typeof loadWeatherEvidenceWithValidation>[0]) => Promise<ValidatedWeatherEvidence> = loadWeatherEvidenceWithValidation) {
  return async (input: PlaceWeatherEvidenceRequest) => {
    const samplingPlan = createPhysicalSunsetSamplingPlan({ target: input.location, pointId: "observer" });
    const { evidence, validation } = await load({ target: input.location, range: input.range, samplingPlan, run: { kind: "latest-composite" }, signal: input.signal, deadline: input.deadline });
    return { evidence, checkedAt: validation.checkedAt, availability: weatherAvailability(evidence, validation.checkedAt), validation };
  };
}
export const loadPlaceWeatherEvidence = createPlaceWeatherEvidenceLoader();
