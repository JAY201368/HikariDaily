/**
 * 文件作用：定义公共源缓存的重校验间隔、最大年龄、上游错误和 HTTP 元数据，并计算重试与过期时间。
 *
 * 模块调用关系：
 * - 上游调用方：evidence-store、geocoding/diagnostics，以及 source-loader 的证据、MET 保留与元数据模块。
 * - 下游依赖：无内部模块依赖，使用 Zod 和日期解析。
 */
import "server-only";
import { z } from "zod";

export const REVALIDATE_MS = 15 * 60_000;
export const MAX_SOURCE_AGE_MS = 3 * 60 * 60_000;
export const SourceErrorSchema = z.enum([
  "OUTSIDE_FORECAST_COVERAGE", "HTTP_ERROR", "INVALID_JSON", "TIMEOUT", "ABORTED", "NETWORK_ERROR", "INVALID_RESPONSE",
  "SOURCE_DISABLED", "MET_IDENTITY_REQUIRED", "CACHE_UNAVAILABLE", "CACHE_READ_FAILED",
  "CACHE_WRITE_FAILED", "CACHE_INVALID", "CACHE_EXPIRED", "CACHE_TARGET_MISMATCH",
  "RETRY_AFTER", "NOT_MODIFIED_WITHOUT_DATA", "AGGREGATE_TIMEOUT",
]);
export type SourceError = z.infer<typeof SourceErrorSchema>;
export const HttpMetadataSchema = z.strictObject({
  status: z.number().int().min(100).max(599).nullable(),
  expires: z.string().max(512).nullable(), lastModified: z.string().max(512).nullable(), retryAfter: z.string().max(512).nullable(),
});
/** HTTP-date or integer delay; malformed/past values cannot authorize a retry loop. */
export function retryAfterTime(value: string | null, now: number): number | null {
  if (!value || /[\r\n]/.test(value)) return null;
  const parsed = /^\d+$/.test(value.trim()) ? now + Number(value.trim()) * 1000 : Date.parse(value);
  return Number.isFinite(parsed) && parsed >= now && parsed <= 8.64e15 ? parsed : null;
}
export function expiresTime(value: string | null): number | null {
  if (!value || /[\r\n]/.test(value)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}
