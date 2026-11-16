import type { EvidenceSample, EvidenceSeries, WeatherEvidence } from "../schemas/evidence";
import { HOUR_MS } from "../schemas/primitives";

/** Actual non-null coverage is per series, preserving interior holes. */
export function evidenceCoverage(series: EvidenceSeries[], requested: WeatherEvidence["requestedRange"]): WeatherEvidence["actualCoverage"] {
  return series.map((s) => {
    const ranges: { start: string; end: string }[] = [];
    for (const sample of s.samples) {
      if (sample.value === null) continue;
      const start = Math.max(Date.parse(sample.validRange?.start ?? sample.validTime), Date.parse(requested.start));
      const end = Math.min(sample.validRange ? Date.parse(sample.validRange.end) : Date.parse(sample.validTime) + (s.outputStepSeconds ?? 3600) * 1000, Date.parse(requested.end));
      if (start >= end) continue;
      const last = ranges.at(-1);
      if (last && Date.parse(last.end) === start) last.end = new Date(end).toISOString();
      else ranges.push({ start: new Date(start).toISOString(), end: new Date(end).toISOString() });
    }
    return { evidenceId: s.id, ranges };
  });
}
const thresholds: Record<string, number> = { temperature: 5, windSpeed: 4, cloudTotal: 30, precipitation: 0.9 };
function comparisonKey(series: EvidenceSeries, sample: EvidenceSample, accumulation: boolean): string | null {
  if (!accumulation) return `${Date.parse(sample.validTime)}:${sample.validRange ? `${Date.parse(sample.validRange.start)}/${Date.parse(sample.validRange.end)}` : "instant"}`;
  if (!sample.validRange) return null;
  const start = Date.parse(sample.validRange.start), end = Date.parse(sample.validRange.end);
  const boundary = series.temporalSemantics === "preceding-hour-sum" ? end : start;
  if (end - start !== HOUR_MS || Date.parse(sample.validTime) !== boundary) return null;
  return `${start}/${end}`;
}
export function compareEvidenceSeries(series: EvidenceSeries[], digest: (value: unknown) => string): WeatherEvidence["comparisons"] {
  const comparisons: WeatherEvidence["comparisons"] = [];
  for (let i = 0; i < series.length; i++) for (let j = i + 1; j < series.length; j++) {
    const a = series[i], b = series[j], threshold = thresholds[a.field];
    if (threshold === undefined || a.sourceId === b.sourceId || a.field !== b.field || a.pointId !== b.pointId || a.unit !== b.unit || a.pressureHpa !== b.pressureHpa) continue;
    const sumSemantics = ["preceding-hour-sum", "following-hour-sum"];
    const accumulation = a.field === "precipitation" && sumSemantics.includes(a.temporalSemantics) && sumSemantics.includes(b.temporalSemantics);
    if (!accumulation && a.temporalSemantics !== b.temporalSemantics) continue;
    const commonUpstream = a.upstreamLineage.filter((upstream) => b.upstreamLineage.includes(upstream));
    const other = new Map(b.samples.flatMap((sample) => {
      const key = comparisonKey(b, sample, accumulation);
      return key === null ? [] : [[key, sample] as const];
    }));
    for (const sample of a.samples) {
      const key = comparisonKey(a, sample, accumulation);
      const alternative = key === null ? undefined : other.get(key);
      if (sample.value === null || !alternative || alternative.value === null) continue;
      const difference = Math.abs(sample.value - alternative.value);
      const diverged = a.field === "precipitation" ? Math.max(sample.value, alternative.value) >= 1 && Math.min(sample.value, alternative.value) <= 0.1 : difference >= threshold;
      const result = { evidenceIds: [a.id, b.id] as [string, string], field: a.field, pointId: a.pointId,
        // Accumulations use their actual interval's right boundary, regardless of provider timestamp convention.
        validTime: accumulation ? new Date(sample.validRange!.end).toISOString() : sample.validTime,
        validRange: sample.validRange ? { start: new Date(sample.validRange.start).toISOString(), end: new Date(sample.validRange.end).toISOString() } : null, difference, independent: commonUpstream.length === 0, commonUpstream, diverged, threshold };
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
