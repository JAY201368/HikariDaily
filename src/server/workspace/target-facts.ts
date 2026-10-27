import "server-only";
import { createHash } from "node:crypto";
import { normalizeSources, SOURCE_IDS } from "../../domain/normalization";
import type { SourceTarget } from "../../domain/normalization";
import { RULES_VERSION, DAY_MS, CoordinatesSchema } from "../../domain/schemas";
import { analyzeHourlyLight } from "../../domain/photography/hour-light";
import { analyzeHourlyRisks } from "../../domain/photography/hour-risks";
import { calculateSolarEvents } from "../../domain/solar";
import { shanghaiDate, shanghaiDayBounds, shanghaiIso } from "../../domain/time";
import type { Location } from "../../domain/types";
import { MAX_TARGET_FACT_DAYS, TARGET_FACTS_VERSION, targetFactsInputSchema } from "../../domain/workspace/target-facts";
import type { FactsCoverage, FactsReason, TargetFacts, TargetFactsDay, TargetFactsInput } from "../../domain/workspace/target-facts";
import { loadSources } from "../source-loader";
import type { LoadedSources } from "../source-loader";

export interface TargetFactsDependencies {
  now?: () => number;
  load?: (target: SourceTarget) => Promise<LoadedSources>;
}
/** Exact normalized numbers (including -0 -> 0) identify private targets, never a private name. */
export function coordinateTargetId(latitude: number, longitude: number): string {
  CoordinatesSchema.parse({ latitude, longitude });
  return `coords:${createHash("sha256").update(JSON.stringify([latitude === 0 ? 0 : latitude, longitude === 0 ? 0 : longitude])).digest("hex")}`;
}
const unique = <T,>(values: T[]) => [...new Set(values)];
const metrics = (hour: TargetFactsDay["hours"][number]) => [...Object.values(hour.weather), ...Object.values(hour.air)];
function coverage(days: TargetFactsDay[]): FactsCoverage {
  if (days.every(d => d.coverage === "available")) return "available";
  if (days.every(d => d.coverage === "known-not-covered")) return "known-not-covered";
  // Air-only facts cannot turn a total weather execution failure into successful insufficient coverage.
  if (!days.some(d => d.hours.some(h => Object.values(h.weather).some(m => m.value !== null))) && days.some(d => d.coverage === "execution-unavailable")) return "execution-unavailable";
  return "partial";
}

/** Server-only fixed-provider facts for the actual plan interval. No Briefing, geocoding or model call. */
export async function getTargetFacts(input: TargetFactsInput, deps: TargetFactsDependencies = {}): Promise<TargetFacts> {
  const request = targetFactsInputSchema.parse(input);
  const now = (deps.now ?? Date.now)();
  const base: TargetFacts = { version: TARGET_FACTS_VERSION, rulesVersion: RULES_VERSION, generatedAt: shanghaiIso(now),
    timezone: "Asia/Shanghai", request, status: "unresolved", reasons: [], priority: "unknown", days: [], hours: [] };
  if (request.location?.latitude == null || request.location.longitude == null) base.reasons.push("LOCATION_UNRESOLVED");
  if (!request.shootStart || !request.shootEnd) base.reasons.push("TIME_UNRESOLVED");
  if (base.reasons.length) return base;
  const start = Date.parse(request.shootStart!);
  const end = Date.parse(request.shootEnd!);
  if (end <= start) return { ...base, reasons: ["INVALID_INTERVAL"] };
  const firstDay = shanghaiDayBounds(shanghaiDate(start)).start;
  // Half-open interval: exactly midnight does not add a new request day.
  const dayCount = Math.ceil((end - firstDay) / DAY_MS);
  if (dayCount > MAX_TARGET_FACT_DAYS) return { ...base, status: "too-large", reasons: ["SPAN_TOO_LARGE"] };
  const latitude = request.location!.latitude!;
  const longitude = request.location!.longitude!;
  const locationId = coordinateTargetId(latitude, longitude);
  // Pure analysis accepts the internal target; never parse this through public Location/Briefing schemas.
  const location: Location = { id: locationId, name: "目标坐标", administrativePath: ["目标坐标"], granularity: "district", latitude, longitude, timezone: "Asia/Shanghai" };
  const days: TargetFactsDay[] = [];
  const readDay = async (index: number): Promise<TargetFactsDay> => {
    const date = shanghaiDate(firstDay + index * DAY_MS);
    const target: SourceTarget = { locationId, localDate: date, latitude, longitude };
    // The fixed APIs accept at most 16 forecast days. Astronomy remains independently computable.
    const outside = firstDay + index * DAY_MS >= shanghaiDayBounds(shanghaiDate(now)).start + 16 * DAY_MS;
    let loaded: LoadedSources = { snapshots: [], mode: "live", cacheStatus: "unused", warnings: [] };
    let executionFailure = false;
    if (!outside) {
      try { loaded = await (deps.load ?? loadSources)(target); executionFailure = loaded.snapshots.length === 0; }
      catch { executionFailure = true; }
    }
    const normalized = normalizeSources(target, loaded.snapshots);
    const solar = calculateSolarEvents(date, target);
    const lights = analyzeHourlyLight(normalized, solar, location);
    const risks = analyzeHourlyRisks(normalized);
    const hours = normalized.hours.flatMap((hour, hourIndex) => {
      const from = Math.max(start, Date.parse(hour.start));
      const to = Math.min(end, Date.parse(hour.end));
      return from < to ? [{ ...hour, overlap: { start: shanghaiIso(from), end: shanghaiIso(to) }, light: lights[hourIndex], risks: risks[hourIndex] }] : [];
    });
    const allMetrics = hours.flatMap(metrics);
    const hasValues = allMetrics.some(m => m.value !== null);
    const hasWeather = hours.some(h => Object.values(h.weather).some(m => m.value !== null));
    const weatherSources = loaded.snapshots.filter(s => s.source.id === SOURCE_IDS.weather || s.source.id === SOURCE_IDS.crosscheck);
    const weatherReadSucceeded = weatherSources.some(s => s.source.status === "ok" || s.source.status === "stale" || s.notes.includes("OUTSIDE_FORECAST_COVERAGE"));
    const weatherExecutionUnavailable = !outside && !hasWeather && !weatherReadSucceeded;
    const reasons: FactsReason[] = [];
    if (outside || loaded.snapshots.some(s => s.notes.includes("OUTSIDE_FORECAST_COVERAGE"))) reasons.push("OUTSIDE_FORECAST_COVERAGE");
    if (executionFailure || weatherExecutionUnavailable || loaded.snapshots.some(s => s.source.status === "failed" && !s.notes.includes("OUTSIDE_FORECAST_COVERAGE"))) reasons.push("SOURCE_EXECUTION_UNAVAILABLE");
    if (loaded.snapshots.some(s => s.source.status === "disabled")) reasons.push("SOURCE_DISABLED");
    if (allMetrics.some(m => m.value === null)) reasons.push("MISSING_FIELDS");
    if (allMetrics.some(m => m.state === "stale")) reasons.push("STALE_VALUES");
    if (allMetrics.some(m => m.state === "conflict" || m.alternatives?.length)) reasons.push("SOURCE_CONFLICT");
    const state: FactsCoverage = weatherExecutionUnavailable ? "execution-unavailable" : !hasValues
      ? reasons.includes("SOURCE_EXECUTION_UNAVAILABLE") || reasons.includes("SOURCE_DISABLED") ? "execution-unavailable" : "known-not-covered"
      : reasons.length ? "partial" : "available";
    return { target, coverage: state, reasons: unique(reasons), solar, hours, snapshots: loaded.snapshots,
      sunset: loaded.sunset ?? null, mode: outside ? "not-requested" : executionFailure ? "unavailable" : loaded.mode,
      cacheStatus: loaded.cacheStatus, warnings: loaded.warnings };
  };
  // At most two daily source graphs in flight: seven days need at most four 6s source-budget waves.
  for (let index = 0; index < dayCount; index += 2) {
    days.push(...await Promise.all(Array.from({ length: Math.min(2, dayCount - index) }, (_, offset) => readDay(index + offset))));
  }
  const hours = days.flatMap(d => d.hours);
  const status = coverage(days);
  return { ...base, status, days, hours, reasons: unique(days.flatMap(d => d.reasons)),
    priority: hours.some(h => h.risks.length) ? "risk" : status === "available" ? "clear" : "unknown" };
}
