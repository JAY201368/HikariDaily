/**
 * 文件作用：定义天气校验凭据、来源验证方法和运行错误，生成与天气内容及采集时间绑定的凭据。
 *
 * 模块调用关系：
 * - 上游调用方：evidence-service、metadata、store/reuse 与 capabilities/contracts，source-loader/index 转出模式。
 * - 下游依赖：cache/evidence-key 计算证据标识与摘要，domain/schemas 提供模式和类型。
 */
import "server-only";
import { z } from "zod";
import { InstantSchema, TimeRangeSchema } from "../../domain/schemas/primitives";
import type { WeatherEvidence } from "../../domain/schemas/evidence";
import { weatherEvidenceId } from "../cache/evidence-key";

export const WeatherValidationMethodSchema = z.enum(["metadata", "fetch", "cache", "not-modified", "failed"]);
export const WeatherRuntimeErrorSchema = z.enum([
  "PERSISTENCE_UNAVAILABLE", "PERSISTENCE_FAILED", "QUOTA_EXHAUSTED", "LEASE_LOST", "ABORTED", "DEADLINE_EXCEEDED",
  "HTTP_ERROR", "INVALID_JSON", "TIMEOUT", "NETWORK_ERROR", "RETRY_AFTER", "INVALID_METADATA", "NO_VALID_SAMPLES",
  "INVALID_RESPONSE", "CACHE_INVALID", "SOURCE_DISABLED", "OUTSIDE_FORECAST_COVERAGE", "COVERAGE_INCOMPLETE", "CACHE_EXPIRED",
  "NOT_MODIFIED_WITHOUT_DATA", "METADATA_NOT_READY", "EVIDENCE_FIXTURE_NOT_CONFIGURED",
  "MET_NOT_CAPTURED", "MET_IDENTITY_REQUIRED", "CACHE_UNAVAILABLE",
]);
export type WeatherRuntimeError = z.infer<typeof WeatherRuntimeErrorSchema>;
export const MetadataIdentitySchema = z.strictObject({
  model: z.enum(["ncep_gfs025", "ncep_gfs013", "ncep_gefs025", "ncep_gefs05", "cams_global", "ecmwf_ifs"]),
  initialisationTime: InstantSchema, modificationTime: InstantSchema, availabilityTime: InstantSchema,
  updateIntervalSeconds: z.number().int().positive(),
});
export type MetadataIdentity = z.infer<typeof MetadataIdentitySchema>;
export const MetadataValidationSchema = z.strictObject({
  model: MetadataIdentitySchema.shape.model, method: z.enum(["fetch", "cache", "failed"]), checkedAt: InstantSchema,
  identity: MetadataIdentitySchema.nullable(), validUntil: InstantSchema.nullable(), retryAt: InstantSchema.nullable(),
  errorCode: WeatherRuntimeErrorSchema.nullable(), requestKind: z.literal("metadata"), chargedUnits: z.number().nonnegative(),
});
export type MetadataValidation = z.infer<typeof MetadataValidationSchema>;
export const SourceValidationSchema = z.strictObject({
  missingRanges: z.array(z.strictObject({field: z.string(),range: TimeRangeSchema,code: z.string()})).optional(),
  sourceId: z.string().min(1), partition: z.string().min(1), method: WeatherValidationMethodSchema,
  checkedAt: InstantSchema, metadataIdentity: z.array(MetadataIdentitySchema), metadataValidUntil: InstantSchema.nullable(),
  fetchedAt: InstantSchema.nullable(), coverageUntil: InstantSchema.nullable(), errorCode: WeatherRuntimeErrorSchema.nullable(),
  retryAt: InstantSchema.nullable(), requestKind: z.enum(["weather", "met"]), chargedUnits: z.number().nonnegative(),
});
export type SourceValidation = z.infer<typeof SourceValidationSchema>;
export const WeatherValidationSchema = z.strictObject({
  checkedAt: InstantSchema, method: WeatherValidationMethodSchema, weatherContentIdentity: z.string().startsWith("weather:"),
  sourceValidations: z.array(SourceValidationSchema),
  metadataValidations: z.array(MetadataValidationSchema),
  observedSeriesClocks: z.array(z.strictObject({ metSamples: z.array(z.strictObject({validTime: InstantSchema, fetchedAt: InstantSchema, validatedAt: InstantSchema})).optional(), seriesId: z.string().min(1), fetchedAt: InstantSchema, checkedAt: InstantSchema })),
});
export type WeatherValidation = z.infer<typeof WeatherValidationSchema>;
export function createWeatherValidation(evidence: WeatherEvidence, checkedAt: number, sources: SourceValidation[], metadataValidations: MetadataValidation[] = []): WeatherValidation {
  const methods = sources.map((s) => s.method);
  const observedSeriesClocks = evidence.series.map(series => {
    const clock = { seriesId: series.id, fetchedAt: series.fetchedAt, checkedAt: series.checkedAt };
    if (series.sourceId !== "met-norway") return clock;
    const metSamples = series.samples.flatMap(({validTime, metCapture}) => metCapture
      ? [{ validTime, fetchedAt: metCapture.fetchedAt, validatedAt: metCapture.validatedAt }]
      : []);
    return metSamples.length ? { ...clock, metSamples } : clock;
  });
  return WeatherValidationSchema.parse({ checkedAt: new Date(checkedAt).toISOString(),
    method: methods.includes("failed") ? "failed" : methods.includes("fetch") ? "fetch" : methods.includes("not-modified") ? "not-modified" : methods.includes("metadata") ? "metadata" : "cache",
    weatherContentIdentity: weatherEvidenceId(evidence), sourceValidations: sources, metadataValidations,
    observedSeriesClocks });
}
