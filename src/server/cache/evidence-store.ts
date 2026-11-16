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
