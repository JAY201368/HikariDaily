/**
 * 文件作用：定义天气证据缓存的记录校验和读写接口，统一证据、刷新状态与 HTTP 元数据的形状。
 *
 * 模块调用关系：
 * - 上游调用方：source-loader/evidence 校验缓存记录，postgres-source-store 与 vercel-source-store 实现存储接口。
 * - 下游依赖：domain/schemas/evidence 与 source-store 提供证据、上游错误和 HTTP 元数据模式。
 */
import "server-only";
import { z } from "zod";
import { EvidenceFailureSchema, EvidenceSeriesSchema } from "../../domain/schemas/evidence";
import { HttpMetadataSchema } from "./source-store";
export const EvidenceRecordSchema = z.strictObject({
  version: z.literal("weather-evidence-record-v1"), key: z.string().startsWith("weather-evidence-v1:"),
  series: z.array(EvidenceSeriesSchema), failures: z.array(EvidenceFailureSchema),
  http: HttpMetadataSchema, checkedAt: z.number().nonnegative(), nextAllowedAt: z.number().nonnegative(),
  lastError: z.string().nullable(),
});
export type EvidenceRecord = z.infer<typeof EvidenceRecordSchema>;
export interface WeatherEvidenceStore {
  get(key: string): Promise<unknown | null>;
  set(key: string, record: EvidenceRecord, ttlSeconds: number): Promise<void>;
}
