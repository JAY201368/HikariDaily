/**
 * 文件作用：按天气证据序列计算实际覆盖、兼容样本的跨源差值及预报时效，保留覆盖空洞、共同上游和已留存的历史 MET 预报。
 *
 * 模块调用关系：
 * - 上游调用方：server/source-loader 的证据加载模块和 server/providers/weather-evidence/adapter 构建证据，server/briefing-service/weather-view 及 server/journal 的 reader、runtime、scheduler 读取覆盖或时效。
 * - 下游依赖：domain/schemas/evidence 定义序列和样本类型，domain/schemas 提供标准单位，domain/schemas/primitives 提供小时长度。
 */
import type { EvidenceSample, EvidenceSeries, WeatherEvidence } from "../schemas/evidence";
import { AIR_UNITS, WEATHER_UNITS } from "../schemas";
import { HOUR_MS } from "../schemas/primitives";

/** Actual non-null coverage is per series, preserving interior holes. */
export function evidenceCoverage(series: EvidenceSeries[], requested: WeatherEvidence["requestedRange"]): WeatherEvidence["actualCoverage"] {
  return series.map((s) => {
    const ranges: { start: string; end: string }[] = [];
    const clipped = s.samples.flatMap((sample) => {
      if (sample.value === null || (!sample.validRange && s.outputStepSeconds === null)) return [];
      const start = Math.max(Date.parse(sample.validRange?.start ?? sample.validTime), Date.parse(requested.start));
      const end = Math.min(sample.validRange ? Date.parse(sample.validRange.end) : Date.parse(sample.validTime) + s.outputStepSeconds! * 1000, Date.parse(requested.end));
      return start < end ? [{ start, end }] : [];
    }).sort((a, b) => a.start - b.start || a.end - b.end);
    for (const { start, end } of clipped) {
      const last = ranges.at(-1);
      if (last && Date.parse(last.end) >= start) last.end = new Date(Math.max(Date.parse(last.end), end)).toISOString();
      else ranges.push({ start: new Date(start).toISOString(), end: new Date(end).toISOString() });
    }
    return { evidenceId: s.id, ranges };
  });
}
const thresholds: Record<string, number> = { temperature: 5, windSpeed: 4, cloudTotal: 30, precipitation: 0.9 };
const thresholdUnits: Record<string, string> = { temperature: "°C", windSpeed: "m/s", cloudTotal: "%", precipitation: "mm" };
function statistic(series: EvidenceSeries): string {
  if (["preceding-hour-sum", "following-hour-sum", "interval-sum"].includes(series.temporalSemantics)) return "sum";
  if (["preceding-hour-mean", "interval-mean"].includes(series.temporalSemantics)) return "mean";
  return series.temporalSemantics;
}
function comparisonKey(series: EvidenceSeries, sample: EvidenceSample): string | null {
  const kind = statistic(series);
  if (kind === "sum" || kind === "mean") {
    if (!sample.validRange) return null;
    const start = Date.parse(sample.validRange.start), end = Date.parse(sample.validRange.end);
    const boundary = series.temporalSemantics === "following-hour-sum" ? start : end;
    if (Date.parse(sample.validTime) !== boundary || end <= start) return null;
    if ((series.temporalSemantics.startsWith("preceding-hour") || series.temporalSemantics === "following-hour-sum") && end - start !== HOUR_MS) return null;
    return `${start}/${end}`;
  }
  return `${Date.parse(sample.validTime)}:${sample.validRange ? `${Date.parse(sample.validRange.start)}/${Date.parse(sample.validRange.end)}` : "instant"}`;
}
export function compareEvidenceSeries(series: EvidenceSeries[], digest: (value: unknown) => string): WeatherEvidence["comparisons"] {
  const comparisons: WeatherEvidence["comparisons"] = [];
  for (let i = 0; i < series.length; i++) for (let j = i + 1; j < series.length; j++) {
    const a = series[i], b = series[j];
    if (a.sourceId === b.sourceId || a.field !== b.field || a.pointId !== b.pointId || a.unit !== b.unit || a.pressureHpa !== b.pressureHpa || statistic(a) !== statistic(b)) continue;
    // Keep existing instant/hourly thresholds; generic interval statistics can be
    // compared numerically even when their divergence threshold is uncalibrated.
    if (thresholds[a.field] === undefined && ![a, b].some((s) => s.temporalSemantics.startsWith("interval-"))) continue;
    const commonUpstream = a.upstreamLineage.filter((upstream) => b.upstreamLineage.includes(upstream));
    const other = new Map(b.samples.flatMap((sample) => {
      const key = comparisonKey(b, sample);
      return key === null ? [] : [[key, sample] as const];
    }));
    for (const sample of a.samples) {
      const key = comparisonKey(a, sample);
      const alternative = key === null ? undefined : other.get(key);
      if (sample.value === null || !alternative || alternative.value === null) continue;
      const difference = Math.abs(sample.value - alternative.value);
      const hourly = sample.validRange !== null && Date.parse(sample.validRange.end) - Date.parse(sample.validRange.start) === HOUR_MS;
      const threshold = (["mean", "sum"].includes(statistic(a)) && !hourly) || a.unit !== thresholdUnits[a.field] ? null : thresholds[a.field] ?? null;
      const diverged = threshold === null ? null : a.field === "precipitation"
        ? Math.max(sample.value, alternative.value) >= 1 && Math.min(sample.value, alternative.value) <= 0.1 : difference >= threshold;
      const result = { evidenceIds: [a.id, b.id] as [string, string], field: a.field, pointId: a.pointId,
        // Statistics use their actual interval's right boundary, independent of provider timestamp convention.
        validTime: ["mean", "sum"].includes(statistic(a)) ? new Date(sample.validRange!.end).toISOString() : sample.validTime,
        validRange: sample.validRange ? { start: new Date(sample.validRange.start).toISOString(), end: new Date(sample.validRange.end).toISOString() } : null,
        difference, independent: commonUpstream.length === 0, commonUpstream, diverged, threshold };
      comparisons.push({ id: `comparison:${digest(result)}`, ...result });
    }
  }
  return comparisons;
}
export function evidenceSampleTimes(range: WeatherEvidence["requestedRange"], preceding: boolean): number[] {
  const start = Date.parse(range.start), end = Date.parse(range.end);
  const first = preceding ? Math.floor(start / HOUR_MS) * HOUR_MS + HOUR_MS : Math.ceil(start / HOUR_MS) * HOUR_MS;
  const last = preceding ? Math.ceil(end / HOUR_MS) * HOUR_MS : end - 1;
  return Array.from({ length: Math.max(0, Math.floor((last - first) / HOUR_MS) + 1) }, (_, i) => first + i * HOUR_MS);
}

/** Frozen, previously captured MET hours remain forecast evidence after their hour ends. */
export function sampleExpired(sample: EvidenceSample, seriesFetchedAt: string, now: number, limit: number) {
  if (sample.metCapture) {
    const end = sample.validRange ? Date.parse(sample.validRange.end) : Date.parse(sample.validTime) + HOUR_MS;
    const capturedAt = Date.parse(sample.metCapture.fetchedAt);
    if (Number.isFinite(capturedAt) && capturedAt < end && end <= now) return false;
  } else if (sample.reasonCode === "MET_NOT_CAPTURED") return false;
  const age = now - Date.parse(sample.metCapture?.validatedAt ?? seriesFetchedAt);
  return age < 0 || age > limit;
}
export function seriesExpired(series: EvidenceSeries, now: number, limit: number) {
  if (!series.samples.length) {
    const age = now - Date.parse(series.fetchedAt);
    return age < 0 || age > limit;
  }
  return series.samples.some(sample => sampleExpired(sample,series.fetchedAt,now,limit));
}

export const coreWeatherFields = ["temperature","weatherCode","precipitation","windSpeed","cloudTotal","visibility"] as const;
export const uncapturedMetPast = (failure: WeatherEvidence["failures"][number]) =>
  failure.sourceId === "met-norway" && failure.code === "MET_NOT_CAPTURED";

export const observerEvidenceUnits = { ...WEATHER_UNITS, ...AIR_UNITS, weatherCode: "wmo code", referenceAqi: "USAQI", windFrom: "°" } as const;
