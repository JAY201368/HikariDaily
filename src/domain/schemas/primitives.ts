/**
 * 文件作用：提供领域层共用的坐标、绝对时间、日期、区间、目标与 MET 留存校验，以及北京时间和时间单位常量。
 *
 * 模块调用关系：
 * - 上游调用方：domain/schemas 的 index、evidence 及 domain/time、domain/solar、domain/normalization 调用基础契约。
 *   server/cache、server/source-loader、server/journal/store 等服务端模块复用，components/daily-journal/journal/graphics 和 content/interpret/periods 共享常量。
 * - 下游依赖：无项目内部依赖，使用 Zod 定义基础校验。
 */
import { z } from "zod";

export const PRODUCT_TIMEZONE = "Asia/Shanghai" as const;
export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
export const SHANGHAI_OFFSET_MS = 8 * HOUR_MS;

/** Public instants must identify an absolute instant (Z or an explicit offset). */
export const InstantSchema = z.iso.datetime({ offset: true });
export const LocalDateSchema = z.iso.date();
export const TextSchema = z.string().min(1);
export const SourceIdsSchema = z.array(TextSchema);
export const NotesSchema = z.array(TextSchema);
export const CoordinatesSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

export const MetCaptureSchema = z.strictObject({
  fetchedAt: InstantSchema, validatedAt: InstantSchema, providerUpdatedAt: InstantSchema.nullable(),
  responseReference: CoordinatesSchema.nullable(),
});
export type MetCapture = z.infer<typeof MetCaptureSchema>;

export const TimeRangeSchema = z.strictObject({
  start: InstantSchema,
  end: InstantSchema,
}).refine(({ start, end }) => Date.parse(start) < Date.parse(end), {
  message: "时间区间必须满足 start < end",
  path: ["end"],
});

/** Resolved server target shared by hourly and enhanced evidence contracts. */
export const SourceTargetSchema = z.strictObject({
  locationId: z.string().regex(/^(?:geonames:[1-9]\d*|coords:[a-f0-9]{64})$/),
  localDate: LocalDateSchema, ...CoordinatesSchema.shape,
});
