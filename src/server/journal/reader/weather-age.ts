import type { WeatherEvidence } from "../../../domain/schemas/evidence";
import { compareEvidenceSeries, evidenceCoverage, sampleExpired, seriesExpired } from "../../../domain/normalization/evidence";
import { JOURNAL_WEATHER_MAX_AGE_MS } from "../../../shared/journal-schedule";
import { evidenceDigest, weatherEvidenceId } from "../../cache/evidence-key";

export function expireJournalWeather(original: WeatherEvidence, now: number): WeatherEvidence | null {
  const expired = original.series.filter(s => seriesExpired(s, now, JOURNAL_WEATHER_MAX_AGE_MS));
  if (!expired.length) return null;
  const ids = new Set(expired.map(s => s.id)), evidence = structuredClone(original);
  const partialIds = new Set(expired.filter(s => s.samples.some(v => v.metCapture)).map(s => s.id));
  for (const series of evidence.series) {
    if (!ids.has(series.id)) continue;
    const ranges: WeatherEvidence["requestedRange"][] = [];
    for (const sample of series.samples) {
      if (!sampleExpired(sample, series.fetchedAt, now, JOURNAL_WEATHER_MAX_AGE_MS)) continue;
      Object.assign(sample, { value: null, state: "missing", reasonCode: "CACHE_EXPIRED" });
      if (partialIds.has(series.id)) {
        const start = sample.validRange?.start ?? sample.validTime;
        const end = sample.validRange?.end ?? new Date(Date.parse(sample.validTime) + 3_600_000).toISOString();
        const prior = ranges.at(-1);
        if (prior && Date.parse(prior.end) === Date.parse(start)) prior.end = end;
        else ranges.push({ start, end });
      }
    }
    if (!partialIds.has(series.id)) ranges.push(evidence.requestedRange);
    for (const range of ranges) evidence.failures.push({
      sourceId: series.sourceId, field: series.field, pointId: series.pointId,
      range, code: "CACHE_EXPIRED", message: `${series.provider}的${series.field}来源已超过可用时限。`
    });
  }
  const coverage = partialIds.size ? evidenceCoverage(evidence.series, evidence.requestedRange) : evidence.actualCoverage;
  evidence.actualCoverage = coverage.filter(c => !ids.has(c.evidenceId) || partialIds.has(c.evidenceId));
  evidence.comparisons = partialIds.size ? compareEvidenceSeries(evidence.series, evidenceDigest)
    : evidence.comparisons.filter(c => !c.evidenceIds.some(id => ids.has(id)));
  evidence.id = weatherEvidenceId(evidence);
  return evidence;
}
