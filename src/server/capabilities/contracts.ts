/**
 * 文件作用：定义天气和摄影分析能力接口的输入、可用性、成功数据与错误结构，限定公开字段。
 *
 * 模块调用关系：
 * - 上游调用方：capabilities/service 校验输入和输出。
 * - 下游依赖：domain/schemas 提供基础天气约束，journal/generation/contracts 定义分析数据，source-loader/validation 定义天气校验凭据。
 */
import { z } from 'zod';
import { InstantSchema, LocalDateSchema, TimeRangeSchema, PRODUCT_TIMEZONE } from '../../domain/schemas/primitives';
import { WeatherEvidenceSchema } from '../../domain/schemas/evidence';
import { ModelArtifactSchema } from '../journal/generation/contracts';
import { WeatherValidationSchema } from '../source-loader/validation';

export const PhotographyCapabilityInputSchema = z.strictObject({
  placeId: z.string().regex(/^geonames:[1-9]\d{0,15}$/).refine(id => Number.isSafeInteger(Number(id.slice(9)))),
  localDate: LocalDateSchema,
  range: TimeRangeSchema.optional(),
});
export type PhotographyCapabilityInput = z.infer<typeof PhotographyCapabilityInputSchema>;
export const CapabilityErrorCodeSchema = z.enum(['INVALID_INPUT', 'RANGE_OUTSIDE_LOCAL_DATE', 'INVALID_LOCATION', 'LOCATION_NOT_FOUND', 'LOCATION_UNAVAILABLE', 'ABORTED', 'CAPABILITY_UNAVAILABLE']);
export const CapabilityErrorSchema = z.strictObject({
  code: CapabilityErrorCodeSchema, message: z.string(), missingFields: z.array(z.enum(['placeId', 'localDate'])),
  issues: z.array(z.strictObject({ path: z.string(), code: z.string() })),
  splitDateRange: z.strictObject({ startDate: LocalDateSchema, endDate: LocalDateSchema }).nullable(),
});
export type CapabilityError = z.infer<typeof CapabilityErrorSchema>;
export const WeatherAvailabilitySchema = z.strictObject({
  status: z.enum(['available', 'stale', 'partial', 'unavailable']), requestedRange: TimeRangeSchema,
  actualCoverage: WeatherEvidenceSchema.shape.actualCoverage, failures: WeatherEvidenceSchema.shape.failures,
});
export const WeatherCapabilityDataSchema = z.strictObject({
  schemaVersion: z.literal('photography-weather-capability-v1'), timezone: z.literal(PRODUCT_TIMEZONE),
  input: PhotographyCapabilityInputSchema.required(), checkedAt: InstantSchema,
  evidence: WeatherEvidenceSchema, availability: WeatherAvailabilitySchema, validation: WeatherValidationSchema,
});
export const AnalysisCapabilityDataSchema = z.strictObject({
  schemaVersion: z.literal('photography-analysis-capability-v1'), timezone: z.literal(PRODUCT_TIMEZONE),
  weather: WeatherCapabilityDataSchema.omit({ evidence: true }), assessedAt: InstantSchema, models: ModelArtifactSchema,
  versions: z.strictObject({ evidence: z.string(), models: z.strictObject({ photography: z.string(), sunset: z.string() }), parameters: z.strictObject({ photography: z.string(), sunset: z.string() }) }),
});
const failure = z.strictObject({ data: z.null(), error: CapabilityErrorSchema });
export const WeatherCapabilityResultSchema = z.union([z.strictObject({ data: WeatherCapabilityDataSchema, error: z.null() }), failure]);
export const AnalysisCapabilityResultSchema = z.union([z.strictObject({ data: AnalysisCapabilityDataSchema, error: z.null() }), failure]);
export type WeatherCapabilityResult = z.infer<typeof WeatherCapabilityResultSchema>;
export type AnalysisCapabilityResult = z.infer<typeof AnalysisCapabilityResultSchema>;
