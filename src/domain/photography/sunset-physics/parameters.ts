/**
 * 文件作用：维护物理晚霞模型的默认参数及验证版本，检查采样和物理参数约束，并按阈值把着色分值转换为一至五级。
 *
 * 模块调用关系：
 * - 上游调用方：sunset-physics/index 校验并转导出参数，time-projection 评定剩余窗口等级，server/journal/generation/persistence 和 store/reuse 引用验证版本。
 * - 下游依赖：本目录 types 提供物理模型参数及等级类型。
 */
import type { PhysicalSunsetParameters, SunsetLevel } from "./types";
export const PHYSICAL_SUNSET_PARAMETER_VALIDATION_VERSION = "physical-sunset-parameter-validation-v2" as const;

/** T09 calibration selected brightness and the first two ordinal thresholds.
 * The extent threshold also obeys the coloured-grade/extent consistency domain.
 * Physical constants and unobserved strength3/4 thresholds retain their recorded
 * engineering values; per-parameter status is in the calibration reference. */
export const DEFAULT_PHYSICAL_SUNSET_PARAMETERS: Readonly<PhysicalSunsetParameters> = Object.freeze({
  parameterVersion: "physical-sunset-parameters-t09-v4", calibration: "calibrated",
  calibrationReference: "research/interpretation/evaluation/parameter-freeze.json",
  earthRadiusM: 6371000, observerElevationM: null,
  pressureLevelsHpa: Object.freeze([1000, 925, 850, 700, 600, 500, 400, 300, 250, 200, 150, 100]) as unknown as number[],
  samplingRadiiKm: Object.freeze([75, 200, 450, 750, 1100]) as unknown as number[],
  azimuthStepDegrees: 30, elevationEdgesDegrees: Object.freeze([0, 10, 25, 50, 90]) as unknown as number[],
  maximumInterpolationKm: 650, geometryStepMinutes: 5, beforeSunsetMinutes: 65, afterSunsetMinutes: 50,
  pathStepM: 10000, verticalStepM: 250, atmosphereTopM: 80000, cloudTopM: 18000, aerosolTopM: 20000,
  rayleighScaleHeightM: 8000, rayleighSeaLevel550PerM: 0.000012,
  aerosolScaleHeightM: 2000, angstromExponent: 1.3,
  cloudConditionalExtinctionPerM: 0.001, cloudCorrelationLengthM: 1000, cloudSingleScatteringAlbedo: 0.9,
  minimumCoverage: 0.8, brightnessReference: 0.16, opportunityCellScore: 0.001,
  persistenceReferenceMinutes: 20, minimumWindowMinutes: 10,
  levelThresholds: Object.freeze([0.001, 0.004, 0.16, 0.28]) as unknown as [number, number, number, number],
});

const increasing = (xs: number[], min: number, max: number) => xs.length > 0 && xs.every((n, i) =>
  Number.isFinite(n) && n >= min && n <= max && (i === 0 || n > xs[i - 1]));
export function validatePhysicalSunsetParameters(p: PhysicalSunsetParameters) {
  const defaults = DEFAULT_PHYSICAL_SUNSET_PARAMETERS;
  if (!p || Object.keys(p).length !== Object.keys(defaults).length || Object.keys(defaults).some((k) => !Object.hasOwn(p, k)) ||
    typeof p.parameterVersion !== "string" || !p.parameterVersion.trim() ||
    !["uncalibrated", "calibrated"].includes(p.calibration) ||
    (p.calibration === "calibrated" ? typeof p.calibrationReference !== "string" || !p.calibrationReference.trim() : p.calibrationReference !== null))
    throw new RangeError("晚霞参数必须完整、版本化并记录校准状态与来源");
  for (const [key, value] of Object.entries(p)) {
    if (["parameterVersion", "calibration", "calibrationReference", "observerElevationM", "pressureLevelsHpa", "samplingRadiiKm", "elevationEdgesDegrees", "levelThresholds"].includes(key)) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new RangeError(`晚霞参数${key}必须有限且为正`);
  }
  if (p.observerElevationM !== null && (!Number.isFinite(p.observerElevationM) || p.observerElevationM < -500 || p.observerElevationM > 9000) ||
    !Array.isArray(p.pressureLevelsHpa) || p.pressureLevelsHpa.length < 2 || p.pressureLevelsHpa.length > 32 ||
    !increasing([...p.pressureLevelsHpa].reverse(), 10, 1000) || p.pressureLevelsHpa.some((n) => !Number.isInteger(n)) ||
    !Array.isArray(p.samplingRadiiKm) || !increasing(p.samplingRadiiKm, 1, 2000) ||
    !Array.isArray(p.elevationEdgesDegrees) || !increasing(p.elevationEdgesDegrees, 0, 90) || p.elevationEdgesDegrees[0] !== 0 || p.elevationEdgesDegrees.at(-1) !== 90 ||
    p.azimuthStepDegrees < 10 || p.azimuthStepDegrees > 90 || 360 % p.azimuthStepDegrees !== 0 ||
    p.samplingRadiiKm.length * 360 / p.azimuthStepDegrees + 1 > 256 || p.elevationEdgesDegrees.length > 10 ||
    p.geometryStepMinutes < 1 || p.geometryStepMinutes > 15 || p.beforeSunsetMinutes > 120 || p.afterSunsetMinutes > 120 ||
    p.pathStepM < 100 || p.pathStepM > 25000 || p.verticalStepM < 10 || p.verticalStepM > 500 ||
    p.earthRadiusM < 6300000 || p.earthRadiusM > 6400000 || p.maximumInterpolationKm > 1000 ||
    !(p.cloudTopM > 9000 && p.cloudTopM <= p.aerosolTopM && p.aerosolTopM < p.atmosphereTopM && p.atmosphereTopM <= 120000) ||
    p.rayleighScaleHeightM > 15000 || p.aerosolScaleHeightM > 10000 || p.angstromExponent > 4 ||
    p.cloudSingleScatteringAlbedo > 1 || p.minimumCoverage > 1 || p.brightnessReference > 1 || p.opportunityCellScore > 1 ||
    p.minimumWindowMinutes > p.persistenceReferenceMinutes || p.persistenceReferenceMinutes > 120 ||
    !Array.isArray(p.levelThresholds) || p.levelThresholds.length !== 4 || !increasing(p.levelThresholds, 0.000001, 0.999999) ||
    p.opportunityCellScore > p.levelThresholds[0])
    throw new RangeError("晚霞参数范围、次序或采样规模无效");
}
export function physicalSunsetLevel(score: number, p: PhysicalSunsetParameters): SunsetLevel {
  return (1 + p.levelThresholds.filter((threshold) => score >= threshold).length) as SunsetLevel;
}
