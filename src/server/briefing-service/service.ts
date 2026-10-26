import "server-only";
import { BriefingSchema, LocationSchema, SCHEMA_VERSION } from "../../domain/schemas";
import { normalizeSources } from "../../domain/normalization";
import type { SourceTarget } from "../../domain/normalization";
import { SUNSET_SOURCE_ID } from "../../domain/photography/sunset-input";
import { calculateSolarEvents } from "../../domain/solar";
import { analyzePhotography } from "../../domain/photography";
import { shanghaiDate, shanghaiDayBounds, shanghaiIso, toEpoch } from "../../domain/time";
import type { Briefing, Location, Source } from "../../domain/types";
import { LocationError } from "../http/errors";
import { parseLocationId } from "../providers/geocoding/adapter";
import type { LoadedSources } from "../source-loader";

export type BriefingResult = {
  status: 200 | 400 | 404 | 503;
  data: Briefing | null;
  error: { code: string; message: string } | null;
};
type Dependencies = {
  clock: () => number;
  resolveLocation: (id: string) => Promise<Location>;
  loadSources: (target: SourceTarget) => Promise<LoadedSources>;
};
const errors = {
  INVALID_LOCATION: { status: 400, message: "地点参数无效，请使用有效地点 ID。" },
  LOCATION_NOT_FOUND: { status: 404, message: "地点不存在或不在当前服务范围内，请选择所属城市。" },
  LOCATION_UNAVAILABLE: { status: 503, message: "地点服务暂时不可用，请稍后重试。" },
  WEATHER_UNAVAILABLE: { status: 503, message: "天气与空气数据暂不可用；太阳时段仅为天文计算。" },
  BRIEFING_UNAVAILABLE: { status: 503, message: "简报暂时不可用，请稍后重试。" },
} as const;
export function briefingFailure(code: keyof typeof errors, data: Briefing | null = null): BriefingResult {
  const { status, message } = errors[code];
  return { status, data, error: { code, message } };
}
function solarSource(localDate: string): Source {
  const bounds = shanghaiDayBounds(localDate);
  return { id: "suncalc", provider: "SunCalc", dataset: "太阳位置与事件计算", model: "SunCalc 1.9.0",
    kind: "astronomical", fetchedAt: null, issuedAt: null, validFrom: shanghaiIso(bounds.start),
    validTo: shanghaiIso(bounds.end), nativeResolution: "事件计算到分钟；小时光照参考小时中点",
    attributionUrl: "https://github.com/mourner/suncalc", status: "ok" };
}
function stateOf(day: ReturnType<typeof normalizeSources>, analysis: ReturnType<typeof analyzePhotography>): Briefing["state"] {
  const metrics = day.hours.flatMap((h) => [...Object.values(h.weather), ...Object.values(h.air)]);
  if (!metrics.some((m) => m.value !== null)) return "unavailable";
  if (day.sources.some(s => s.id === SUNSET_SOURCE_ID && s.status === "stale") || metrics.some((m) => m.state === "stale") || day.hours.some((h) => h.riskInputs.some((s) =>
    s.source.status === "stale" && [...Object.values(s.weather), ...Object.values(s.air)].some((m) => m.value !== null)))) return "stale";
  const coreMissing = day.hours.some((h) => [h.weather.temperature, h.weather.weatherCode, h.weather.precipitation,
    h.weather.windSpeed, h.weather.cloudTotal, h.weather.visibility, ...Object.values(h.air)].some((m) => m.value === null));
  return day.sources.some((s) => s.status === "failed" || s.status === "disabled") || coreMissing ||
    analysis.sunsetOpportunity.status === "unknown" ? "partial" : "ready";
}
/** One request-time assembly. Source caching stays below this boundary; conclusions are never cached. */
export function createBriefingService(deps: Dependencies) {
  return async function getBriefing(place: unknown): Promise<BriefingResult> {
    let location: Location;
    let now: number;
    try {
      const id = parseLocationId(place);
      now = toEpoch(deps.clock());
      location = LocationSchema.parse(await deps.resolveLocation(id));
      if (location.id !== id) return briefingFailure("LOCATION_UNAVAILABLE");
    } catch (error) {
      return briefingFailure(error instanceof LocationError ? error.code : "LOCATION_UNAVAILABLE");
    }
    try {
      const localDate = shanghaiDate(now);
      const target = { locationId: location.id, latitude: location.latitude, longitude: location.longitude, localDate };
      const loaded = await deps.loadSources(target);
      // A cold download completes after request start; assess freshness at assembly time.
      // Crossing Shanghai midnight invalidates the requested day's data rather than relabelling it.
      now = Math.max(now, toEpoch(deps.clock()));
      if (shanghaiDate(now) !== localDate) return briefingFailure("BRIEFING_UNAVAILABLE");
      const day = normalizeSources(target, loaded.snapshots);
      const solar = calculateSolarEvents(localDate, location);
      const analysisDay = loaded.sunset ? { ...day, sources: [...day.sources, loaded.sunset.source] } : day;
      const analysis = analyzePhotography(day, solar, location, now, loaded.sunset);
      const warnings = [...loaded.warnings, ...(loaded.sunset?.notes.map(note => `${loaded.sunset!.source.id}：${note}`) ?? []), ...loaded.snapshots.flatMap((s) => [
        ...s.notes.map((note) => `${s.source.id}：${note}`),
        ...(s.grid ? [`${s.source.id}：模型格点 ${s.grid.latitude}, ${s.grid.longitude}。`] : []),
        ...Object.entries(s.semantics).flatMap(([field, semantics]) => semantics.notes.map((note) => `${s.source.id} / ${field}：${note}`)),
        ...(s.source.status === "disabled" ? [`${s.source.id} 已禁用，无法提供该来源或完成相应交叉检查。`,
          ...(s.notes.includes("MET_IDENTITY_REQUIRED") ? ["MET Norway 未配置真实可联系的项目身份，因此禁用。"] : []),
          ...(s.notes.includes("CACHE_UNAVAILABLE") ? ["MET Norway 因缺少可用共享缓存而禁用。"] : []),
        ] : []),
      ])];
      if (loaded.mode === "fixture") warnings.unshift("演示数据：人工合成，非真实预报或观测，不用于判断当前天气");
      const data = BriefingSchema.parse({ schemaVersion: SCHEMA_VERSION, generatedAt: shanghaiIso(now), localDate,
        location, state: stateOf(analysisDay, analysis), sources: [...analysisDay.sources, solarSource(localDate)],
        ...analysis, solar, warnings: [...new Set(warnings)] });
      return data.state === "unavailable" ? briefingFailure("WEATHER_UNAVAILABLE", data) : { status: 200, data, error: null };
    } catch { return briefingFailure("BRIEFING_UNAVAILABLE"); }
  };
}
