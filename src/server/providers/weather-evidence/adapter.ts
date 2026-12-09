/**
 * 文件作用：把供应商响应批次转换成标准天气证据序列，核对时轴、字段、采样点及返回坐标。
 *
 * 模块调用关系：
 * - 上游调用方：source-loader/evidence 和 evidence-service 解析天气响应。
 * - 下游依赖：fields 提供映射与时间语义，position 校验坐标，domain/normalization/evidence 对齐采样时刻，cache/evidence-key 生成内容摘要。
 */
import "server-only";
import { z } from "zod";
import { WeatherCodeSchema } from "../../../domain/schemas";
import type { EvidenceFailure, EvidenceSeries } from "../../../domain/schemas/evidence";
import { evidenceSampleTimes } from "../../../domain/normalization/evidence";
import { evidenceDigest, type EvidenceRequestIdentity } from "../../cache/evidence-key";
import { EVIDENCE_ADAPTER_VERSION, EVIDENCE_PROFILES, evidenceFields, evidenceNativeStepSeconds, type EvidenceField, type EvidenceProfile } from "./fields";

import { REFERENCE_DISTANCE_LIMIT_KM, referencePositionFailure } from "./position";

const RawSchema = z.object({
  latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional(),
  elevation: z.number().finite().optional(), location_id: z.number().int().optional(),
  utc_offset_seconds: z.literal(28800), hourly_units: z.record(z.string(), z.unknown()),
  hourly: z.record(z.string(), z.unknown()),
});
export type EvidenceBatch = { series: EvidenceSeries[]; failures: EvidenceFailure[] };
export function parseWeatherEvidence(body: unknown, profile: EvidenceProfile, request: EvidenceRequestIdentity, fetchedAt: number, selectedFields?: EvidenceField[]): EvidenceBatch {
  const definition = EVIDENCE_PROFILES[profile];
  const fields = selectedFields ?? evidenceFields(profile, request.samplingPlan.pressureLevelsHpa);
  const bodies = Array.isArray(body) ? body : [body];
  const result: EvidenceBatch = { series: [], failures: [] };
  const parsedBodies = bodies.map((body) => RawSchema.safeParse(body));
  const references = parsedBodies.map((parsed) => parsed.success && parsed.data.latitude !== undefined && parsed.data.longitude !== undefined
    ? { latitude: parsed.data.latitude, longitude: parsed.data.longitude } : null);
  request.samplingPlan.points.forEach((point, pointIndex) => {
    const parsed = parsedBodies[pointIndex];
    const raw = parsed?.success ? parsed.data : null;
    const reference = references[pointIndex] ?? null;
    const positionFailure = raw?.location_id !== undefined && raw.location_id !== pointIndex ? "RESPONSE_POINT_MISMATCH" :
      referencePositionFailure(profile, point, reference, references.filter((r): r is NonNullable<typeof r> => r !== null));
    const times = raw?.hourly.time;
    const validTimes = Array.isArray(times) && times.length <= 4096 && times.every((t, i) => typeof t === "number" && Number.isFinite(t) && t % 3600 === 0 && (!i || t > times[i - 1]));
    const validPoint = !!raw && raw.hourly_units.time === "unixtime";
    const timeMap = new Map<number, number>(validTimes ? (times as number[]).map((t, i) => [t * 1000, i]) : []);
    const exact = profile !== "cams" && request.run.kind === "exact-run";
    for (const field of fields) {
      const values = raw?.hourly[field.upstream], rawUnit = typeof raw?.hourly_units[field.upstream] === "string" ? raw.hourly_units[field.upstream] as string : null;
      const unitOk = rawUnit === field.unit || field.unit === "W/m2" && rawUnit === "W/m²" || profile === "cams" && field.field === "aerosolOpticalDepth550" && rawUnit === "";
      const arrayOk = Array.isArray(values) && validTimes && values.length === (times as number[]).length;
      const structuralCode = !raw || !validPoint ? "INVALID_RESPONSE" : positionFailure ?? (!validTimes ? "INVALID_TIME_AXIS" : !unitOk ? "UNIT_MISMATCH" : !arrayOk ? "FIELD_MISSING_OR_MISALIGNED" : null);
      const preceding = field.temporalSemantics.startsWith("preceding-hour");
      const samples: EvidenceSeries["samples"] = evidenceSampleTimes(request.range, preceding).map((time) => {
        const index = timeMap.get(time), value = index === undefined || !arrayOk ? undefined : (values as unknown[])[index];
        const numberOk = typeof value === "number" && Number.isFinite(value) && (field.min === undefined || value >= field.min) && (field.max === undefined || value <= field.max) && (field.field !== "weatherCode" || WeatherCodeSchema.safeParse(value).success);
        const missingReason = structuralCode ?? (index === undefined ? "OUTSIDE_RESPONSE_COVERAGE" : value == null ? "UPSTREAM_MISSING" : !numberOk ? "INVALID_VALUE" : null);
        const heights = field.pressureHpa === null ? null : raw?.hourly[`geopotential_height_${field.pressureHpa}hPa`];
        const height = index !== undefined && Array.isArray(heights) && heights.length === (times as number[] | undefined)?.length ? heights[index] : null;
        const heightUnitOk = field.pressureHpa !== null && raw?.hourly_units[`geopotential_height_${field.pressureHpa}hPa`] === "m";
        const belowGround = heightUnitOk && typeof height === "number" && raw?.elevation !== undefined && height < raw.elevation;
        const reasonCode = missingReason ?? (belowGround ? "BELOW_GROUND_PRESSURE_LEVEL" : null);
        return { validTime: new Date(time).toISOString(), validRange: preceding ? { start: new Date(time - 3_600_000).toISOString(), end: new Date(time).toISOString() } : null,
          value: missingReason ? null : value as number, state: missingReason ? "missing" as const : "ok" as const, reasonCode };
      });
      if (structuralCode) result.failures.push({ sourceId: definition.sourceId, field: field.field, pointId: point.id, range: request.range,
        code: structuralCode, message: `${field.upstream}: ${structuralCode}` });
      const series: EvidenceSeries = {
        id: "pending", sourceId: definition.sourceId, provider: "Open-Meteo", dataset: definition.dataset, model: definition.model,
        upstreamLineage: [...definition.upstreamLineage], field: field.field, pressureHpa: field.pressureHpa, unit: field.unit, rawUnit, pointId: point.id,
        grid: { requested: { latitude: point.latitude, longitude: point.longitude }, responseReference: reference,
          nativeResolutionDegrees: field.pressureHpa !== null ? 0.25 : definition.nativeResolutionDegrees,
          nativeCell: null, selection: "nearest", nativeCellStatus: "unavailable", elevationM: raw?.elevation ?? null },
        issuedAt: exact && request.run.kind === "exact-run" ? new Date(request.run.issuedAt).toISOString() : null,
        runIdentity: exact ? "exact-run" : "latest-composite", fetchedAt: new Date(fetchedAt).toISOString(), checkedAt: new Date(fetchedAt).toISOString(),
        nativeStepSeconds: evidenceNativeStepSeconds(profile, request.range, request.run),
        outputStepSeconds: 3600, temporalSemantics: field.temporalSemantics, derivation: field.derivation,
        attributionUrl: definition.attributionUrl,
        notes: [`响应参考坐标按${definition.model}邻近格距校验，距离上限${REFERENCE_DISTANCE_LIMIT_KM[profile]}km；原生格点未核实`,
          ...(profile === "gfs" ? ["实际请求gfs_seamless，区别于gfs_global；地面与压力场可来自不同子模型/分辨率，响应未报告逐字段子模型", "全球GFS地面约0.11°、压力场0.25°；全球分量原生1小时，提前量120小时后为3小时；seamless具体子模型未绑定，nativeStepSeconds保留null"] : []),
          ...(profile === "ecmwf" ? ["IFS HRES 9km原生1小时，提前量90小时后3小时、144小时后6小时；跨步长或未绑定起报时nativeStepSeconds为null"] : []),
          ...(field.field === "geopotentialHeight" ? ["海平面基准位势高度；地下压力层保持原始值，结合地面高度判定"] : []),
          ...(profile === "cams" && request.run.kind === "exact-run" ? ["CAMS接口不支持本次天气指定起报，独立保留latest-composite"] : []),
          ...(profile !== "cams" && !exact ? ["组合预报未提供逐样本起报；原生步长随模型与预报提前量变化，未核定为null"] : [])],
        samples,
      };
      const { fetchedAt: _f, checkedAt: _c, id: _id, ...identity } = series;
      series.id = `evidence:${evidenceDigest({ adapter: EVIDENCE_ADAPTER_VERSION, target: request.target, ...identity })}`;
      result.series.push(series);
    }
  });
  if (bodies.length !== request.samplingPlan.points.length) result.failures.push({ sourceId: definition.sourceId, field: null, pointId: null, range: request.range, code: "POINT_COUNT_MISMATCH", message: "响应地点数与采样计划不一致" });
  return result;
}
