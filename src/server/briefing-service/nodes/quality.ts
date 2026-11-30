import "server-only";
import { coreWeatherFields } from "../../../domain/normalization/evidence";
import { SourceErrorSchema } from "../../cache/source-store";
import { SUNSET_SOURCE_ID } from "../../../domain/photography/sunset-input";
import type { Briefing } from "../../../domain/types";
import type { BriefingGraphState } from "../state";

export function classifyQuality({ day, loaded, sunsetOpportunity, now }: BriefingGraphState): { quality: Briefing["state"] } {
  const metrics = day.hours.flatMap((h) => [...Object.values(h.weather), ...Object.values(h.air)]);
  if (!metrics.some((m) => m.value !== null)) return { quality: "unavailable" };
  const sources = loaded.sunset ? [...day.sources, loaded.sunset.source] : day.sources;
  const remaining = day.hours.filter(h => Date.parse(h.end) > now);
  const retainedMet = loaded.snapshots.find(s => s.source.id === "met-norway" && s.hours.some(h => h.metCapture));
  const stale = remaining.some(h => [...Object.values(h.weather), ...Object.values(h.air)].some(m => m.state === "stale") ||
    h.riskInputs.some(s => s.source.id !== retainedMet?.source.id && s.source.status === "stale" &&
      [...Object.values(s.weather), ...Object.values(s.air)].some(m => m.value !== null)));
  if (stale || sources.some(s => s.id === SUNSET_SOURCE_ID && s.status === "stale")) return { quality: "stale" };
  const metFailure = retainedMet && (SourceErrorSchema.safeParse(retainedMet.notes.at(-1)).success ||
    retainedMet.hours.some(h => Object.values(h.weather).some(m => m.notes.includes("CACHE_EXPIRED"))));
  const coreMissing = day.hours.some(h => coreWeatherFields.some(field => h.weather[field].value === null) || Object.values(h.air).some(m => m.value === null));
  return { quality: sources.some((s) => s.status === "failed" || s.status === "disabled") || coreMissing || metFailure ||
    sunsetOpportunity.status === "unknown" ? "partial" : "ready" };
}
