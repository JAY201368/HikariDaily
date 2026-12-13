/**
 * 文件作用：按采样点和时间提取天气证据，按字段、单位及时间语义筛选有效读数，并提供确定性选择、标识和去重。
 *
 * 模块调用关系：
 * - 上游调用方：evidence-analysis、evidence-light、evidence-opportunities、evidence-windows 与 sunset-physics 下的证据、光路和投影模块复用。
 *   server/briefing-service/weather-view、server/journal/generation/knowledge 和 server/source-loader/place-evidence 也直接取样或生成标识。
 * - 下游依赖：domain/schemas/evidence 定义天气序列和样本类型，domain/time 格式化北京时间，evidence-types 定义证据时间区间。
 */
import type { EvidenceSample, EvidenceSeries, WeatherEvidence } from "../schemas/evidence";
import { shanghaiIso } from "../time";
import type { EvidenceRange } from "./evidence-types";

export type EvidenceReading = { series: EvidenceSeries; sample: EvidenceSample };
export const uniqueStrings = (values: string[]) => [...new Set(values)].sort();
export function readingRange(series: EvidenceSeries, sample: EvidenceSample): EvidenceRange | null {
  if (sample.validRange) return sample.validRange;
  // Hold instantaneous forecast values only across their declared OUTPUT step.
  // Native cadence (including CAMS interpolation) remains separate metadata.
  if (series.temporalSemantics !== "instant" || series.outputStepSeconds === null) return null;
  const index = series.samples.indexOf(sample);
  const end = Math.min(Date.parse(sample.validTime) + series.outputStepSeconds * 1000,
    index + 1 < series.samples.length ? Date.parse(series.samples[index + 1].validTime) : Infinity);
  return { start: sample.validTime, end: shanghaiIso(end) };
}
export function readingsAt(evidence: WeatherEvidence, pointId: string, epoch: number): EvidenceReading[] {
  return evidence.series.filter((s) => s.pointId === pointId).flatMap((series) => {
    const sample = series.samples.find((s) => {
      const range = readingRange(series, s);
      return range !== null && Date.parse(range.start) <= epoch && epoch < Date.parse(range.end);
    });
    return sample?.value !== null && sample?.value !== undefined && sample.state !== "missing"
      ? [{ series, sample }] : [];
  });
}
export function fieldReadings(readings: EvidenceReading[], field: string, unit: string) {
  return readings.filter((r) => r.series.field === field && r.series.unit === unit && Number.isFinite(r.sample.value));
}
const sourcePriority: Readonly<Record<string,number>> = {
  "open-meteo-gfs": 0, gfs: 0, "open-meteo-ecmwf-ifs": 1, "open-meteo-ecmwf": 1, ecmwf: 1, "met-norway": 2,
};
/** Deterministic preference, with all alternatives retained in the evidence. */
export function chooseReading(readings: EvidenceReading[], field: string, unit: string) {
  return fieldReadings(readings, field, unit).sort((a, b) =>
    Number(a.sample.state === "stale") - Number(b.sample.state === "stale") ||
    Number(a.series.derivation.status === "unresolved") - Number(b.series.derivation.status === "unresolved") ||
    (sourcePriority[a.series.sourceId] ?? 3) - (sourcePriority[b.series.sourceId] ?? 3) ||
    a.series.sourceId.localeCompare(b.series.sourceId) || a.series.id.localeCompare(b.series.id))[0];
}
/** Only an explicitly supported one-hour accumulation is an hourly rain amount.
 * Never divide a longer total or reinterpret an instantaneous value as a rate. */
export function hourlyPrecipitationReadings(readings: EvidenceReading[]): EvidenceReading[] {
  return fieldReadings(readings, "precipitation", "mm").filter(({ series, sample }) =>
    ["preceding-hour-sum", "following-hour-sum", "interval-sum"].includes(series.temporalSemantics) &&
    sample.validRange !== null && Date.parse(sample.validRange.end) - Date.parse(sample.validRange.start) === 3_600_000);
}
export function stableIdentity(value: unknown): string {
  const canonical = (item: unknown): string => item === null || typeof item !== "object" ? JSON.stringify(item)
    : Array.isArray(item) ? `[${item.map(canonical).join(",")}]`
      : `{${Object.keys(item).sort().map((key) => `${JSON.stringify(key)}:${canonical((item as Record<string, unknown>)[key])}`).join(",")}}`;
  // Pure non-cryptographic identity; authorization/content integrity use the caller's
  // validated WeatherEvidence ID. Two independent 32-bit accumulators avoid IO/crypto.
  let a = 2166136261, b = 0x9e3779b9;
  for (const char of canonical(value)) {
    a = Math.imul(a ^ char.charCodeAt(0), 16777619);
    b = Math.imul(b ^ char.charCodeAt(0), 2246822507);
  }
  return `fnv64:${(a >>> 0).toString(16).padStart(8, "0")}${(b >>> 0).toString(16).padStart(8, "0")}`;
}
