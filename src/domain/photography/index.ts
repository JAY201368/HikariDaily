import type { NormalizedDay } from "../normalization";
import type { GenreAdvice, Hour, Location, SolarEvents } from "../types";
import { RULES_VERSION } from "../schemas";
import { toEpoch } from "../time";
import { createGenreAdvice } from "../../content/advice";
import { createSummary } from "../../content/summary";
import { createInterpretation } from "../../content/interpret";
import { assessLight } from "./light";
import { assessHourRisks } from "./risks";
import { assessSunsetOpportunity } from "./sunset";
import { GENRES } from "./windows";
import type { SunsetCloudField } from "./sunset-input";

export { assessLight, assessLightAtPosition } from "./light";
export { assessHourRisks, assessSourceRisks, excludesOutdoor } from "./risks";
export { assessSunsetOpportunity } from "./sunset";

/** T07 entry: no IO/implicit clock; returns existing Briefing fields, no internal scores. */
export function analyzePhotography(day: NormalizedDay, solar: SolarEvents, location: Location, now: string | number, sunset?: SunsetCloudField) {
  toEpoch(now);
  if (day.target.locationId !== location.id || day.target.latitude !== location.latitude || day.target.longitude !== location.longitude) {
    throw new RangeError("摄影规则地点与归一化目标不匹配");
  }
  const hours: Hour[] = day.hours.map((hour) => ({ start: hour.start, end: hour.end, weather: hour.weather, air: hour.air,
    light: assessLight((Date.parse(hour.start) + Date.parse(hour.end)) / 2, location, hour.weather.cloudTotal, solar),
    risks: assessHourRisks(hour) }));
  const sunsetOpportunity = assessSunsetOpportunity(day, solar, now, sunset);
  const advice = Object.fromEntries(GENRES.map((genre) => [genre,
    createGenreAdvice(day, solar, location, genre, now, sunsetOpportunity)])) as Record<typeof GENRES[number], GenreAdvice>;
  const sources = sunset ? [...day.sources, sunset.source] : day.sources;
  const interpretation = createInterpretation({ hours, solar, advice, sunsetOpportunity, sources, now, location });
  return { rulesVersion: RULES_VERSION, hours, sunsetOpportunity, advice,
    summary: createSummary(hours, advice, interpretation), interpretation };
}
