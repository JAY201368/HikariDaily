import "server-only";
import type { SourceTarget } from "../../domain/normalization/snapshot";
import type { WeatherEvidence } from "../../domain/schemas/evidence";
import { createPhysicalSunsetSamplingPlan } from "../../domain/photography/sunset-physics";
import { loadWeatherEvidenceWithValidation, type ValidatedWeatherEvidence } from "./evidence-service";

export type PlaceWeatherEvidenceRequest = { location: SourceTarget; range: WeatherEvidence["requestedRange"]; signal?: AbortSignal; deadline?: number };
export type WeatherAvailability = {
  status: "available" | "partial" | "unavailable";
  requestedRange: WeatherEvidence["requestedRange"];
  actualCoverage: WeatherEvidence["actualCoverage"];
  failures: WeatherEvidence["failures"];
};
export function weatherAvailability(evidence: WeatherEvidence): WeatherAvailability {
  const any = evidence.actualCoverage.some((s) => s.ranges.length > 0);
  const complete = evidence.series.length > 0 && evidence.actualCoverage.length === evidence.series.length && evidence.actualCoverage.every((s) => s.ranges.length === 1 && Date.parse(s.ranges[0].start) === Date.parse(evidence.requestedRange.start) && Date.parse(s.ranges[0].end) === Date.parse(evidence.requestedRange.end));
  return { status: !any ? "unavailable" : complete && evidence.failures.length === 0 ? "available" : "partial",
    requestedRange: evidence.requestedRange, actualCoverage: evidence.actualCoverage, failures: evidence.failures };
}
/** Resolved place only. Sampling always imports the current versioned physical defaults. */
export function createPlaceWeatherEvidenceLoader(load: (input: Parameters<typeof loadWeatherEvidenceWithValidation>[0]) => Promise<ValidatedWeatherEvidence> = loadWeatherEvidenceWithValidation) {
  return async (input: PlaceWeatherEvidenceRequest) => {
    const samplingPlan = createPhysicalSunsetSamplingPlan({ target: input.location, pointId: "observer" });
    const { evidence, validation } = await load({ target: input.location, range: input.range, samplingPlan, run: { kind: "latest-composite" }, signal: input.signal, deadline: input.deadline });
    return { evidence, checkedAt: validation.checkedAt, availability: weatherAvailability(evidence), validation };
  };
}
export const loadPlaceWeatherEvidence = createPlaceWeatherEvidenceLoader();
