/**
 * 文件作用：集中定义增强天气证据的供应商配置、地面及气压层字段和各模型原生采样步长。
 *
 * 模块调用关系：
 * - 上游调用方：weather-evidence 的适配、分区、请求模块，source-loader 的证据加载器，以及 cache/evidence-key。
 * - 下游依赖：providers/open-meteo 与 air-quality 提供 GFS、CAMS 来源和字段，domain/schemas/evidence 提供证据类型。
 */
import "server-only";
import type { EvidenceRun, EvidenceSeries } from "../../../domain/schemas/evidence";
import { GFS_FIELDS } from "../open-meteo";
import { CAMS_FIELDS } from "../air-quality";
export const EVIDENCE_ADAPTER_VERSION = "open-meteo-evidence-v2";
export const INITIAL_PRESSURE_LEVELS_HPA = [1000, 925, 850, 700, 600, 500, 400, 300, 250, 200, 150, 100] as const;
export type EvidenceProfile = "gfs" | "cams" | "ecmwf";
export type EvidenceField = {
  field: string; upstream: string; unit: string; pressureHpa: number | null;
  temporalSemantics: EvidenceSeries["temporalSemantics"];
  derivation: EvidenceSeries["derivation"]; min?: number; max?: number;
};
const doc = "https://open-meteo.com/en/docs/gfs-api";
export const GFS_IMPLEMENTATION_REFERENCE = "https://github.com/open-meteo/open-meteo/blob/6c9a1bfae064854b1640a70be6429f81e5ef0bff/Sources/App/Gfs/GfsVariable.swift";
const native = (reference: string): EvidenceField["derivation"] => ({ status: "native", method: null, inputFields: [], references: [reference] });
function baseFields(fields: typeof GFS_FIELDS, reference: string): EvidenceField[] {
  return Object.entries(fields).map(([field, config]) => ({ field, upstream: config.field, unit: config.unit, pressureHpa: null,
    temporalSemantics: config.timing === "instant" ? "instant" : field === "precipitation" ? "preceding-hour-sum" : field === "windGust" ? "preceding-hour-maximum" : "preceding-hour-probability",
    derivation: native(reference), min: field === "temperature" ? -100 : 0,
    ...(["humidity", "cloudTotal", "cloudLow", "cloudMid", "cloudHigh", "precipitationProbability"].includes(field) ? { max: 100 } : {}),
  }));
}
export function evidenceFields(profile: EvidenceProfile, levels: number[]): EvidenceField[] {
  if (profile === "cams") return [
    ...baseFields(CAMS_FIELDS, "https://open-meteo.com/en/docs/air-quality-api").map((f) => ({ ...f,
      derivation: { status: "derived" as const, method: "CAMS原生三小时序列由API插值为小时；US AQI由污染物计算", inputFields: [f.upstream], references: ["https://open-meteo.com/en/docs/air-quality-api"] } })),
    { field: "aerosolOpticalDepth550", upstream: "aerosol_optical_depth", unit: "1", pressureHpa: null, temporalSemantics: "instant", min: 0,
      derivation: { status: "derived", method: "550nm整柱AOD，CAMS原生三小时序列由API插值为小时；原始空单位映射无量纲1", inputFields: ["aerosol_optical_depth"], references: ["https://open-meteo.com/en/docs/air-quality-api"] } },
  ];
  if (profile === "ecmwf") return baseFields(GFS_FIELDS, "https://open-meteo.com/en/docs/ecmwf-api")
    .filter((f) => ["temperature", "humidity", "cloudTotal", "cloudLow", "cloudMid", "cloudHigh", "visibility", "precipitation", "windSpeed"].includes(f.field));
  return [
    ...baseFields(GFS_FIELDS, doc),
    ...levels.flatMap((pressureHpa): EvidenceField[] => [
      { field: "cloudCoverPressure", upstream: `cloud_cover_${pressureHpa}hPa`, unit: "%", pressureHpa, temporalSemantics: "instant", min: 0, max: 100, derivation: native(doc) },
      { field: "geopotentialHeight", upstream: `geopotential_height_${pressureHpa}hPa`, unit: "m", pressureHpa, temporalSemantics: "instant", derivation: native(doc) },
    ]),
    ...["shortwave_radiation", "direct_radiation", "diffuse_radiation", "direct_normal_irradiance"].map((upstream): EvidenceField => ({
      field: ({ shortwave_radiation: "shortwaveRadiation", direct_radiation: "directRadiationHorizontal", diffuse_radiation: "diffuseRadiation", direct_normal_irradiance: "directNormalIrradiance" })[upstream]!,
      upstream, unit: "W/m2", pressureHpa: null, temporalSemantics: "preceding-hour-mean", min: 0,
      derivation: upstream === "shortwave_radiation" ? native(doc) : { status: "unresolved",
        method: "官方文档的原生/派生描述有冲突；公开GFS实现存储shortwave与diffuse，但托管服务未报告部署版本，无法绑定实现", inputFields: ["shortwave_radiation", "diffuse_radiation"], references: [doc, GFS_IMPLEMENTATION_REFERENCE] },
    })),
  ];
}
export const EVIDENCE_PROFILES = {
  gfs: { sourceId: "open-meteo-gfs", dataset: "NOAA GFS", model: "gfs_seamless", upstreamLineage: ["noaa-gfs"], nativeResolutionDegrees: null, attributionUrl: doc },
  cams: { sourceId: "open-meteo-cams", dataset: "Copernicus CAMS Global Atmospheric Composition Forecasts", model: "cams_global", upstreamLineage: ["ecmwf-ifs", "cams-global"], nativeResolutionDegrees: 0.4, attributionUrl: "https://open-meteo.com/en/docs/air-quality-api" },
  ecmwf: { sourceId: "open-meteo-ecmwf-ifs", dataset: "ECMWF IFS HRES 9km", model: "ecmwf_ifs", upstreamLineage: ["ecmwf-ifs"], nativeResolutionDegrees: null, attributionUrl: "https://open-meteo.com/en/docs/ecmwf-api" },
} as const;

/** Profile-specific native input cadence, distinct from the API's hourly output axis. */
export function evidenceNativeStepSeconds(profile: EvidenceProfile, range: { start: string; end: string }, run: EvidenceRun): number | null {
  if (profile === "cams") return 10800;
  // gfs_seamless does not expose the resolved field/point sub-model. Never identify it as gfs_global.
  if (profile === "gfs" || run.kind !== "exact-run") return null;
  // IFS HRES 9km: 1h to +90h, 3h to +144h, then 6h. A single scalar cannot encode a crossing.
  // https://open-meteo.com/en/docs/ecmwf-api#data_sources
  const first = Math.max(0, (Date.parse(range.start) - Date.parse(run.issuedAt)) / 3_600_000);
  const last = (Date.parse(range.end) - Date.parse(run.issuedAt)) / 3_600_000;
  if (last <= 0) return null;
  if (last <= 90) return 3600;
  if (first >= 90 && last <= 144) return 10800;
  if (first >= 144) return 21600;
  return null;
}
