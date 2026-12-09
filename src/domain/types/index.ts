/**
 * 文件作用：为天气简报与摄影分析提供公共 TypeScript 类型，包括指标、地点、来源、光线、风险、时段和题材建议，使静态类型与公开校验契约一致。
 *
 * 模块调用关系：
 * - 上游调用方：components/briefing-client 与 components/daily-journal 的适配和展示、server/briefing-service、server/location-service、domain/photography 和 content 解读模块以类型导入共享这些结构。
 * - 下游依赖：domain/schemas 提供 Zod 契约以推导类型，domain/schemas/evidence 提供需要转导出的天气证据类型。
 */
import type { z } from "zod";
import type * as schemas from "../schemas";

export type Genre = z.infer<typeof schemas.GenreSchema>;
export type MetricState = z.infer<typeof schemas.MetricStateSchema>;
export type Confidence = z.infer<typeof schemas.ConfidenceSchema>;
export type Metric<T> = z.infer<ReturnType<typeof schemas.createMetricSchema<z.ZodType<T>>>>;
export type WeatherMetricName = z.infer<typeof schemas.WeatherMetricNameSchema>;
export type Location = z.infer<typeof schemas.LocationSchema>;
export type Source = z.infer<typeof schemas.SourceSchema>;
export type Hour = z.infer<typeof schemas.HourSchema>;
export type Opportunity = z.infer<typeof schemas.OpportunitySchema>;
export type LightAssessment = z.infer<typeof schemas.LightAssessmentSchema>;
export type RiskNote = z.infer<typeof schemas.RiskNoteSchema>;
export type SolarEvents = z.infer<typeof schemas.SolarEventsSchema>;
export type Summary = z.infer<typeof schemas.SummarySchema>;
export type RecommendedWindow = z.infer<typeof schemas.RecommendedWindowSchema>;
export type GenreAdvice = z.infer<typeof schemas.GenreAdviceSchema>;

export type { EvidenceRun, SamplingPlan, EvidenceSeries, EvidenceSample, EvidenceFailure, WeatherEvidence } from "../schemas/evidence";
