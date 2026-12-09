/**
 * 文件作用：定义可追溯天气证据的版本与校验契约，覆盖采样计划、模式起报、时间语义、空间代表性、样本来源、跨源比较及失败原因。
 *
 * 模块调用关系：
 * - 上游调用方：server/providers/weather-evidence、server/source-loader 和 server/cache 校验与存储证据，server/journal 的 generation、reader、runtime、store 复用契约。
 *   domain/normalization/evidence 与 domain/photography 消费类型和校验，domain/schemas 与 domain/types 转导出。
 * - 下游依赖：primitives 提供坐标、绝对时间、时间区间、采样目标和 MET 留存信息的校验模式。
 */
import { z } from "zod";
import { CoordinatesSchema, InstantSchema, MetCaptureSchema, SourceTargetSchema, TextSchema, TimeRangeSchema } from "./primitives";

export const WEATHER_EVIDENCE_VERSION = "weather-evidence-v1" as const;
export const EvidenceRunSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("latest-composite") }),
  z.strictObject({ kind: z.literal("exact-run"), issuedAt: InstantSchema }).refine(({ issuedAt }) =>
    Date.parse(issuedAt) % (6 * 3_600_000) === 0, "起报必须为UTC 00/06/12/18时"),
]);
export const SamplingPlanSchema = z.strictObject({
  id: TextSchema, version: TextSchema,
  points: z.array(z.strictObject({ id: TextSchema, ...CoordinatesSchema.shape })).min(1).max(256),
  pressureLevelsHpa: z.array(z.number().int().min(10).max(1000)).max(32),
}).superRefine((plan, ctx) => {
  if (new Set(plan.points.map((p) => p.id)).size !== plan.points.length) ctx.addIssue({ code: "custom", message: "采样点身份必须唯一" });
  if (new Set(plan.pressureLevelsHpa).size !== plan.pressureLevelsHpa.length) ctx.addIssue({ code: "custom", message: "压力层不得重复" });
});
export const EvidenceSampleSchema = z.strictObject({
  metCapture: MetCaptureSchema.optional(), validTime: InstantSchema, validRange: TimeRangeSchema.nullable(), value: z.number().finite().nullable(),
  state: z.enum(["ok", "missing", "stale"]), reasonCode: TextSchema.nullable(),
}).refine((s) => (s.value === null) === (s.state === "missing"), "缺失必须为null，有效值必须有状态");
export const EvidenceSeriesSchema = z.strictObject({
  id: TextSchema, sourceId: TextSchema, provider: TextSchema, dataset: TextSchema, model: TextSchema,
  upstreamLineage: z.array(TextSchema).min(1), field: TextSchema, pressureHpa: z.number().positive().nullable(),
  unit: TextSchema, rawUnit: z.string().nullable(), pointId: TextSchema,
  grid: z.strictObject({
    requested: CoordinatesSchema, responseReference: CoordinatesSchema.nullable(),
    nativeResolutionDegrees: z.number().positive().nullable(), nativeCell: CoordinatesSchema.nullable(),
    selection: z.enum(["land", "nearest", "sea"]), nativeCellStatus: z.enum(["verified", "unavailable"]),
    elevationM: z.number().finite().nullable(),
  }).refine((g) => (g.nativeCellStatus === "verified") === (g.nativeCell !== null), "原生格点状态必须与格点一致"),
  issuedAt: InstantSchema.nullable(), runIdentity: z.enum(["exact-run", "latest-composite", "unavailable"]),
  fetchedAt: InstantSchema, checkedAt: InstantSchema,
  nativeStepSeconds: z.number().positive().nullable(), outputStepSeconds: z.number().positive().nullable(),
  temporalSemantics: z.enum(["instant", "preceding-hour-mean", "preceding-hour-sum", "preceding-hour-maximum", "preceding-hour-probability", "following-hour-sum", "following-hour-category", "interval-mean", "interval-sum"]),
  derivation: z.strictObject({ status: z.enum(["native", "derived", "unresolved"]), method: TextSchema.nullable(), inputFields: z.array(TextSchema), references: z.array(z.url()) }),
  attributionUrl: z.url(), notes: z.array(TextSchema), samples: z.array(EvidenceSampleSchema).max(4096),
}).superRefine((s, ctx) => {
  if ((s.runIdentity === "exact-run") !== (s.issuedAt !== null)) ctx.addIssue({ code: "custom", message: "只有绑定明确起报的序列才可设置issuedAt" });
  s.samples.forEach((sample, i) => {
    if (sample.metCapture && s.sourceId !== "met-norway")
      ctx.addIssue({ code: "custom", message: "MET 留存时钟必须属于 MET 来源", path: ["samples", i, "metCapture"] });
    if (i && Date.parse(sample.validTime) <= Date.parse(s.samples[i - 1].validTime)) ctx.addIssue({ code: "custom", message: "证据时间必须严格递增", path: ["samples", i] });
    if (s.temporalSemantics.startsWith("preceding-hour") && (!sample.validRange ||
      Date.parse(sample.validRange.end) !== Date.parse(sample.validTime) || Date.parse(sample.validRange.start) !== Date.parse(sample.validTime) - 3_600_000))
      ctx.addIssue({ code: "custom", message: "前一小时量必须保留[t-1h,t)区间", path: ["samples", i] });
    if (s.temporalSemantics.startsWith("interval-") && (!sample.validRange || Date.parse(sample.validRange.end) !== Date.parse(sample.validTime)))
      ctx.addIssue({ code: "custom", message: "区间统计量必须保留真实起止，validTime为区间终点", path: ["samples", i] });
  });
});
export const EvidenceComparisonSchema = z.strictObject({
  id: TextSchema, evidenceIds: z.tuple([TextSchema, TextSchema]), field: TextSchema, pointId: TextSchema,
  validTime: InstantSchema, validRange: TimeRangeSchema.nullable(), difference: z.number().nonnegative(),
  independent: z.boolean(), commonUpstream: z.array(TextSchema), diverged: z.boolean().nullable(), threshold: z.number().nonnegative().nullable(),
}).refine((c) => (c.threshold === null) === (c.diverged === null), "未标定阈值时分歧判断必须为null");
export const EvidenceFailureSchema = z.strictObject({
  sourceId: TextSchema, field: TextSchema.nullable(), pointId: TextSchema.nullable(), range: TimeRangeSchema,
  code: TextSchema, message: TextSchema,
});
export const WeatherEvidenceSchema = z.strictObject({
  schemaVersion: z.literal(WEATHER_EVIDENCE_VERSION), id: TextSchema, target: SourceTargetSchema,
  requestedRange: TimeRangeSchema, samplingPlan: SamplingPlanSchema,
  actualCoverage: z.array(z.strictObject({ evidenceId: TextSchema, ranges: z.array(TimeRangeSchema) })),
  series: z.array(EvidenceSeriesSchema), comparisons: z.array(EvidenceComparisonSchema), failures: z.array(EvidenceFailureSchema),
}).superRefine((e, ctx) => {
  const ids = new Set(e.series.map((s) => s.id));
  if (ids.size !== e.series.length) ctx.addIssue({ code: "custom", message: "证据ID必须唯一" });
  for (const coverage of e.actualCoverage) if (!ids.has(coverage.evidenceId)) ctx.addIssue({ code: "custom", message: "覆盖引用不存在的证据" });
  for (const comparison of e.comparisons) if (comparison.evidenceIds.some((id) => !ids.has(id))) ctx.addIssue({ code: "custom", message: "比较引用不存在的证据" });
});
export type EvidenceRun = z.infer<typeof EvidenceRunSchema>;
export type SamplingPlan = z.infer<typeof SamplingPlanSchema>;
export type EvidenceSeries = z.infer<typeof EvidenceSeriesSchema>;
export type EvidenceSample = z.infer<typeof EvidenceSampleSchema>;
export type EvidenceFailure = z.infer<typeof EvidenceFailureSchema>;
export type WeatherEvidence = z.infer<typeof WeatherEvidenceSchema>;
