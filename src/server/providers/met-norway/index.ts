/**
 * 文件作用：获取和解析 MET Norway 预报实体，将符号与时间序列投影到逐日气象快照并保留采集信息。
 *
 * 模块调用关系：
 * - 上游调用方：source-loader/met-retention 请求与解析预报，config 校验请求标识，met-forecast-store 引用实体类型。
 * - 下游依赖：providers/shared/http 访问固定端点，shared/values 与 domain/normalization/snapshot 校验目标和生成快照。
 */
import "server-only";
import { z } from "zod";
import type { MetCapture } from "../../../domain/schemas/primitives";
import { InstantSchema } from "../../../domain/schemas";
import { ADAPTER_VERSIONS, SOURCE_IDS, createSnapshot, finishSnapshot, missing } from "../../../domain/normalization/snapshot";
import type { SourceTarget, FieldSemantics } from "../../../domain/normalization/snapshot";
import { fetchSource, EMPTY_HTTP, type HttpMetadata } from "../shared/http";
import { coordinate, sourceBase, targetSchema, unavailable, validNumber } from "../shared/values";
import type { ProviderOptions, ProviderResult } from "../shared/values";
export const MET_SOURCE = sourceBase(SOURCE_IDS.crosscheck, "MET Norway", "Locationforecast 2.0 complete / ECMWF global", "ECMWF global (MET post-processing)", "全球约9km，部分时段6小时；不拆分累计量", "https://api.met.no/doc/License");
const details = z.record(z.string(), z.unknown());
const period = z.object({ details: details.optional(), summary: z.object({ symbol_code: z.unknown().optional() }).optional() });
export const MetResponseSchema = z.object({
  type: z.literal("Feature"), geometry: z.object({ type: z.literal("Point"), coordinates: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]).rest(z.number()) }),
  properties: z.object({ meta: z.object({ updated_at: InstantSchema.optional(), units: details }),
    timeseries: z.array(z.object({ time: InstantSchema, data: z.object({ instant: z.object({ details }), next_1_hours: period.optional() }) })).max(1000) }),
}).superRefine((raw, ctx) => {
  raw.properties.timeseries.forEach((row, i, rows) => {
    const epoch = Date.parse(row.time);
    if (epoch % 3_600_000 !== 0 || (i && epoch <= Date.parse(rows[i - 1].time))) ctx.addIssue({ code: "custom", message: "MET时间轴须整点严格递增", path: ["properties", "timeseries", i] });
  });
});
/** Explicit MET symbol families; unknown codes never become clear weather. */
export const MET_SYMBOLS: Readonly<Record<string, number>> = {
  clearsky: 0, fair: 1, partlycloudy: 2, cloudy: 3, fog: 45,
  lightrain: 61, rain: 63, heavyrain: 65,
  lightsnow: 71, snow: 73, heavysnow: 75,
  lightrainshowers: 80, rainshowers: 81, heavyrainshowers: 82,
  lightsnowshowers: 85, snowshowers: 85, heavysnowshowers: 86,
  lightrainandthunder: 95, rainandthunder: 95, heavyrainandthunder: 95,
  lightsleetandthunder: 95, sleetandthunder: 95, heavysleetandthunder: 95,
  lightsnowandthunder: 95, snowandthunder: 95, heavysnowandthunder: 95,
  lightrainshowersandthunder: 95, rainshowersandthunder: 95, heavyrainshowersandthunder: 95,
  lightssleetshowersandthunder: 95, sleetshowersandthunder: 95, heavysleetshowersandthunder: 95,
  lightssnowshowersandthunder: 95, snowshowersandthunder: 95, heavysnowshowersandthunder: 95,
};
export const MET_UNREPRESENTABLE_SYMBOLS = ["lightsleet", "sleet", "heavysleet", "lightsleetshowers", "sleetshowers", "heavysleetshowers"] as const;
export function metWeatherCode(symbol: unknown): number | null {
  if (typeof symbol !== "string") return null;
  const key = symbol.replace(/_(day|night|polartwilight)$/, "");
  return Object.hasOwn(MET_SYMBOLS, key) ? MET_SYMBOLS[key] : null;
}
const MET_FIELDS: Record<string, { field: string; unit: string; timing: FieldSemantics["timing"] }> = {
  temperature: { field: "air_temperature", unit: "celsius", timing: "instant" }, humidity: { field: "relative_humidity", unit: "%", timing: "instant" },
  windSpeed: { field: "wind_speed", unit: "m/s", timing: "instant" }, windFrom: { field: "wind_from_direction", unit: "degrees", timing: "instant" },
  cloudTotal: { field: "cloud_area_fraction", unit: "%", timing: "instant" }, cloudLow: { field: "cloud_area_fraction_low", unit: "%", timing: "instant" },
  cloudMid: { field: "cloud_area_fraction_medium", unit: "%", timing: "instant" }, cloudHigh: { field: "cloud_area_fraction_high", unit: "%", timing: "instant" },
  precipitation: { field: "precipitation_amount", unit: "mm", timing: "following-hour" },
};
export type MetRow = {
  validTime: string; hasPeriod: boolean;
  values: Record<string, number | null>; missingReasons: Record<string, string>;
};
export type MetEntity = {
  rows: Record<string, MetRow>; responseReference: MetCapture["responseReference"];
  providerUpdatedAt: string | null; fetchedAt: number;
};
export function parseMetEntity(body: unknown, fetchedAt: number): MetEntity {
  const raw = MetResponseSchema.parse(body);
  const rows: MetEntity["rows"] = {};
  for (const item of raw.properties.timeseries) {
    const validTime = new Date(item.time).toISOString();
    const period = item.data.next_1_hours;
    const row: MetRow = { validTime, hasPeriod: !!period, values: {}, missingReasons: {} };
    for (const [name, config] of Object.entries(MET_FIELDS)) {
      const value = (config.timing === "following-hour" ? period?.details : item.data.instant.details)?.[config.field];
      const metric = validNumber(name, value, MET_SOURCE.id);
      const reason = config.timing === "following-hour" && !period ? "MET_PERIOD_MISSING"
        : raw.properties.meta.units[config.field] !== config.unit ? "UNIT_MISMATCH"
        : metric.value === null ? "INVALID_OR_MISSING_VALUE" : null;
      row.values[name] = reason ? null : metric.value;
      if (reason) row.missingReasons[name] = reason;
    }
    const symbol = period?.summary?.symbol_code;
    row.values.weatherCode = metWeatherCode(symbol);
    if (row.values.weatherCode === null) {
      const sleet = MET_UNREPRESENTABLE_SYMBOLS.some(key => typeof symbol === "string" && key === symbol.replace(/_(day|night|polartwilight)$/, ""));
      row.missingReasons.weatherCode = !period ? "MET_PERIOD_MISSING" : sleet ? "MET_SLEET_UNREPRESENTABLE" : "UNKNOWN_SYMBOL";
    }
    rows[Date.parse(validTime)] = row;
  }
  return { rows, fetchedAt, providerUpdatedAt: raw.properties.meta.updated_at ?? null,
    responseReference: { latitude: raw.geometry.coordinates[1], longitude: raw.geometry.coordinates[0] } };
}
export function metDayTemplate(target: SourceTarget, entity: Pick<MetEntity,"providerUpdatedAt" | "responseReference">) {
  const snapshot = createSnapshot({ ...MET_SOURCE }, ADAPTER_VERSIONS.crosscheck, target);
  snapshot.source.issuedAt = entity.providerUpdatedAt;
  snapshot.grid = entity.responseReference;
  snapshot.notes.push("MET分层云采用独立定义；缺少小时累计时保留缺失", "天气符号近似映射为WMO分类");
  for (const [name, config] of Object.entries(MET_FIELDS)) {
    snapshot.semantics[name] = { upstreamField: config.field, unit: config.unit, timing: config.timing, notes: [] };
  }
  snapshot.semantics.weatherCode = { upstreamField: "next_1_hours.summary.symbol_code", unit: "WMO approximation", timing: "following-hour", notes: ["MET天气类型近似映射"] };
  return snapshot;
}
export function metMetric(row: MetRow | undefined, field: string) {
  const value = row?.values[field];
  if (value == null) {
    const reason = row?.missingReasons[field] ?? "MET_NOT_CAPTURED";
    const metric = missing(reason);
    if (reason === "MET_SLEET_UNREPRESENTABLE") metric.notes.push("MET雨夹雪在公开WMO集合中无等价类型");
    return metric;
  }
  return validNumber(field, value, MET_SOURCE.id, field === "weatherCode" ? ["由MET下一小时symbol近似映射"] : []);
}
export function entityCapture(entity: MetEntity, validatedAt = entity.fetchedAt): MetCapture {
  return { fetchedAt: new Date(entity.fetchedAt).toISOString(), validatedAt: new Date(validatedAt).toISOString(),
    providerUpdatedAt: entity.providerUpdatedAt, responseReference: entity.responseReference };
}
function projectEntity(entity: MetEntity, target: SourceTarget) {
  const snapshot = metDayTemplate(target, entity);
  for (const hour of snapshot.hours) {
    const row = entity.rows[Date.parse(hour.start)];
    if (row) hour.metCapture = entityCapture(entity);
    for (const field of Object.keys(snapshot.semantics)) Object.assign(hour.weather, { [field]: metMetric(row, field) });
  }
  return finishSnapshot(snapshot, entity.fetchedAt);
}
export function parseMet(body: unknown, target: SourceTarget, fetchedAt: number) {
  targetSchema.parse(target);
  return projectEntity(parseMetEntity(body, fetchedAt), target);
}
/** Caller must supply a real, verified project identity; syntax cannot prove ownership. */
export function validMetUserAgent(ua: string | undefined): ua is string {
  return !!ua && ua.length >= 12 && ua.length <= 512 && !/[\r\n]/.test(ua) &&
    !/example\.(com|org|net)|localhost|your[-_ ]|placeholder|test@/i.test(ua) &&
    /\S+\s+.*(?:https:\/\/[^\s)]+|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i.test(ua);
}
type MetOptions = ProviderOptions & { userAgent?: string; ifModifiedSince?: string };
export type MetEntityResult = {kind: "entity"; entity: MetEntity; http: HttpMetadata}
  | {kind: "failure"; code: string; http: HttpMetadata} | {kind: "not-modified"; http: HttpMetadata};
export async function fetchMetEntity(target: SourceTarget, options: MetOptions = {}): Promise<MetEntityResult> {
  targetSchema.parse(target);
  if (!validMetUserAgent(options.userAgent)) return {kind: "failure", code: "MET_IDENTITY_REQUIRED", http: EMPTY_HTTP};
  const params = new URLSearchParams({ lat: coordinate(target.latitude), lon: coordinate(target.longitude) });
  const headers: Record<string, string> = { "User-Agent": options.userAgent };
  if (options.ifModifiedSince && Number.isFinite(Date.parse(options.ifModifiedSince)) && !/[\r\n]/.test(options.ifModifiedSince)) headers["If-Modified-Since"] = options.ifModifiedSince;
  const result = await fetchSource("met", params, { ...options, headers });
  if (result.kind === "not-modified") return result;
  if (result.kind === "failure") return result;
  if (result.http.status !== 200) return {kind: "failure", code: "INVALID_RESPONSE", http: result.http};
  try { return { kind: "entity", entity: parseMetEntity(result.body, result.fetchedAt), http: result.http }; }
  catch { return {kind: "failure", code: "INVALID_RESPONSE", http: result.http}; }
}
export async function fetchMet(target: SourceTarget, options: MetOptions = {}): Promise<ProviderResult> {
  const result = await fetchMetEntity(target, options);
  if (result.kind === "not-modified") return result;
  if (result.kind === "failure") return unavailable(MET_SOURCE, ADAPTER_VERSIONS.crosscheck, target, result.code, result.http, result.code === "MET_IDENTITY_REQUIRED");
  return { kind: "snapshot", snapshot: projectEntity(result.entity, target), http: result.http };
}
