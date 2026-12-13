/**
 * 文件作用：按服务端策略拆分增强天气请求，保留采样点与气压层，并计算各分区的缓存键和计费单位。
 *
 * 模块调用关系：
 * - 上游调用方：source-loader/evidence-service 规划请求，metadata 引用分区元数据类型。
 * - 下游依赖：fields 提供证据字段与供应商信息，cache/evidence-key 提供稳定摘要。
 */
import "server-only";
import type { EvidenceRequestIdentity } from "../../cache/evidence-key";
import { evidenceFields, EVIDENCE_ADAPTER_VERSION, type EvidenceField, type EvidenceProfile } from "./fields";
import { evidenceDigest } from "../../cache/evidence-key";

export const PRODUCTION_EVIDENCE_POLICY = "spatial-pressure-aod-observer-v1" as const;
export const METADATA_MODELS = ["ncep_gfs025", "ncep_gfs013", "ncep_gefs025", "ncep_gefs05", "cams_global", "ecmwf_ifs"] as const;
export type MetadataModel = typeof METADATA_MODELS[number];
export type EvidencePartition = { id: string; profile: EvidenceProfile; request: EvidenceRequestIdentity; fields: EvidenceField[]; metadataModels: MetadataModel[] };
/** Trusted server policy. Every spatial point and configured pressure level survives. */
export function productionEvidencePartitions(request: EvidenceRequestIdentity): EvidencePartition[] {
  const observer = request.samplingPlan.points.find((p) => p.id === "observer" && p.latitude === request.target.latitude && p.longitude === request.target.longitude);
  if (!observer || request.run.kind !== "latest-composite") throw new Error("INVALID_PRODUCTION_EVIDENCE_PLAN");
  const local = { ...request, samplingPlan: { ...request.samplingPlan, points: [observer] } };
  const make = (id: string, profile: EvidenceProfile, spatial: boolean, fields: EvidenceField[], metadataModels: MetadataModel[]): EvidencePartition =>
    ({ id, profile, request: spatial ? request : local, fields, metadataModels });
  const gfs = evidenceFields("gfs", request.samplingPlan.pressureLevelsHpa), cams = evidenceFields("cams", request.samplingPlan.pressureLevelsHpa);
  return [
    make("gfs-spatial", "gfs", true, gfs.filter((f) => f.pressureHpa !== null), ["ncep_gfs025"]),
    make("gfs-observer", "gfs", false, gfs.filter((f) => f.pressureHpa === null), ["ncep_gfs013", "ncep_gfs025", "ncep_gefs025", "ncep_gefs05"]),
    make("cams-spatial", "cams", true, cams.filter((f) => f.field === "aerosolOpticalDepth550"), ["cams_global"]),
    make("cams-observer", "cams", false, cams.filter((f) => f.field !== "aerosolOpticalDepth550"), ["cams_global"]),
    make("ecmwf-observer", "ecmwf", false, evidenceFields("ecmwf", request.samplingPlan.pressureLevelsHpa), ["ecmwf_ifs"]),
  ].filter((p) => p.fields.length > 0);
}
export function partitionCacheKey(partition: EvidencePartition, accountBucket: string): string {
  return `weather-runtime-v2:${evidenceDigest({ policy: PRODUCTION_EVIDENCE_POLICY, adapter: EVIDENCE_ADAPTER_VERSION, accountBucket, ...partition })}`;
}
/** Inclusive calendar dates are what the provider bills, including next-day boundaries. */
export function weatherRequestUnits(params: URLSearchParams): number {
  const locations = params.get("latitude")?.split(",").length ?? 0;
  const fields = params.get("hourly")?.split(",").filter(Boolean).length ?? 0;
  const days = params.has("forecast_days") ? Number(params.get("forecast_days")) :
    (Date.parse(`${params.get("end_date")}T00:00:00Z`) - Date.parse(`${params.get("start_date")}T00:00:00Z`)) / 86_400_000 + 1;
  if (!locations || !fields || !Number.isFinite(days) || days < 1) throw new Error("INVALID_WEATHER_METER_INPUT");
  return locations * Math.max(1, fields / 10 * Math.max(1, days / 14));
}
