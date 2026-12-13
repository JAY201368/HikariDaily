/**
 * 文件作用：定义日刊持久化的任务、租约、版本、候选及恢复契约，提供稳定 JSON 摘要、上海日界和公开数据校验。
 *
 * 模块调用关系：
 * - 上游调用方：日刊的存储、生成、模型审校、调度与读版模块，以及摄影能力服务和 worker 运维脚本。
 * - 下游依赖：domain/schemas/primitives 提供基础模式，Node.js crypto 计算摘要。
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { InstantSchema, LocalDateSchema, SourceTargetSchema } from '../../../domain/schemas/primitives';

export class JournalStoreError extends Error {
  constructor(public readonly code: 'STORAGE_UNAVAILABLE' | 'INVALID_PUBLIC_PAYLOAD' | 'LEASE_LOST' | 'TARGET_CHANGED' | 'INVALID_TRANSITION' | 'PUBLISH_CONFLICT' | 'RESTORE_REQUIRES_ISOLATION' | 'RESTORE_INVALID') {
    super(code); this.name = 'JournalStoreError';
  }
}
export const fail = (code: JournalStoreError['code']): never => { throw new JournalStoreError(code); };
const text = z.string().min(1);
export const KnowledgeReferenceSchema = z.strictObject({ sourceId: text, version: z.number().int().positive(), chunkId: text });
export const GenerationVersionsSchema = z.strictObject({
  evidence: text,
  models: z.record(text, text).refine(v => Object.keys(v).length>0), parameters: z.record(text, text).refine(v => Object.keys(v).length>0),
  fusion: text, knowledge: text, prompt: text,
  siteConfig: z.number().int().positive(), knowledgeReferences: z.array(KnowledgeReferenceSchema),
});
export const RetainGenerationSchema = z.strictObject({
  generationVersion: z.number().int().positive(), targetIdentity: z.string().regex(/^[a-f0-9]{64}$/),
  evidenceId: z.string().regex(/^[a-f0-9]{64}$/), versions: GenerationVersionsSchema,
});
export type RetainGeneration = z.infer<typeof RetainGenerationSchema>;
export type GenerationVersions = z.infer<typeof GenerationVersionsSchema>;
const tokenCount = z.number().int().nonnegative().nullable();
export const RunMetadataSchema = z.strictObject({
  requested: z.strictObject({ model: text, effort: text.nullable() }),
  observed: z.strictObject({ model: text.nullable(), effort: text.nullable() }),
  runtimeVersion: text.nullable(),
  usage: z.strictObject({ inputTokens: tokenCount, outputTokens: tokenCount, totalTokens: tokenCount }),
  durationMs: z.number().nonnegative(),
});
export type RunMetadata = z.infer<typeof RunMetadataSchema>;
export const CandidateMetadataSchema = z.strictObject({ generatedAt: InstantSchema, runs: z.array(RunMetadataSchema) });
export const DayKeySchema = z.strictObject({ placeId: SourceTargetSchema.shape.locationId, localDate: LocalDateSchema });
export type DayKey = z.infer<typeof DayKeySchema>;
export type JobStatus = 'queued' | 'leased' | 'retry_wait' | 'failed' | 'superseded' | 'completed' | 'generating' | 'validating' | 'ready' | 'published';
export type Lease = DayKey & { jobId: string; token: string; fence: number; kind: 'check' | 'generate'; attempt: number; expiresAt: string; generationVersion: number | null; evidenceId: string | null; versions: GenerationVersions | null };
export const LeaseSchema = DayKeySchema.extend({ jobId: z.uuid(), token: z.uuid(), fence: z.number().int().positive(), kind: z.enum(['check','generate']), attempt: z.number().int().positive(), expiresAt: InstantSchema, generationVersion: z.number().int().positive().nullable(), evidenceId: text.nullable(), versions: GenerationVersionsSchema.nullable() });
const sha = z.string().regex(/^[a-f0-9]{64}$/u);
export const RecoverySourceSchema = z.strictObject({
  jobId:z.uuid(), fence:z.number().int().positive(), candidateDigest:sha, analysisDigest:sha,
  evidenceId:sha, contentGeneratedAt:InstantSchema, validation:z.enum(['pending','passed','failed']),
  validationVersion:text.nullable(), validatedAt:InstantSchema.nullable(),
});
export const CandidateRecoverySchema = z.strictObject({
  schemaVersion:z.literal('journal-candidate-recovery-v1'),
  source:RecoverySourceSchema,
  check:z.strictObject({
    evidenceId:sha, sequence:z.number().int().positive(), weatherCheckedAt:InstantSchema,
    projectedEvent:sha, assessedAt:InstantSchema, validator:text,
  }),
});
export type CandidateRecovery = z.infer<typeof CandidateRecoverySchema>;
export type RecoverySource = z.infer<typeof RecoverySourceSchema>;
export const CandidateHandoffSchema = CandidateRecoverySchema.extend({
  schemaVersion:z.literal('journal-candidate-handoff-v1'),
  retainedFence:z.number().int().positive(),
  bodyDigest:sha,
  target:z.strictObject({ jobId:z.uuid(), fence:z.number().int().positive(), generationVersion:z.number().int().positive(), evidenceId:sha, identity:sha }),
  references:z.array(z.strictObject({ original:text, current:text, originalSupport:z.array(text), currentSupport:z.array(text) })),
});
export type CandidateHandoff = z.infer<typeof CandidateHandoffSchema>;
export const FailureSchema = z.strictObject({ code: z.enum(['upstream-unavailable','rate-limited','timeout','invalid-output','validation-failed','cancelled','worker-error','lease-expired']), retryAfterMs: z.number().nonnegative().optional() });
export type Failure = z.infer<typeof FailureSchema>;

/** Server-owned strict domain schemas are mandatory. This is not a public arbitrary-JSON API. */
export function parsePublic<T>(schema: z.ZodType<T>, value: unknown): T {
  // Inspect BEFORE Zod strips unknown keys, and after any schema transform.
  assertPublicJson(value);
  const parsed = schema.safeParse(value);
  if (!parsed.success) return fail('INVALID_PUBLIC_PAYLOAD');
  assertPublicJson(parsed.data);
  return parsed.data;
}
const privateKeys = new Set(['owner','ownerid','account','accounts','accountid','user','userid','email','password','passwordhash','apikey','secret','credential','credentials','authorization','authentication','cookie','token','accesstoken','refreshtoken','idtoken','sessiontoken','privateplan','privateplans','privateimage','privateimages','plans','notebook','images','imagebytes','authdirectory','runtimeref','endpoint']);
export function assertPublicJson(value: unknown, ancestors = new Set<object>()): void {
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (typeof value === 'string') {
    if (/\bBearer\s+\S+|\bsk-[\w-]{8,}|-----BEGIN [\w ]*PRIVATE KEY-----|\beyJ[\w-]+\.[\w-]+\.[\w-]+/.test(value)) fail('INVALID_PUBLIC_PAYLOAD');
    // Public URLs must not carry embedded credentials or signed/authenticated query values.
    if (/^https?:\/\//i.test(value)) {
      try { const url = new URL(value); if (url.username || url.password || [...url.searchParams.keys()].some(k => /^(?:api[_-]?key|access[_-]?token|token|signature|credential|x-amz-.+)$/i.test(k))) fail('INVALID_PUBLIC_PAYLOAD'); }
      catch (error) { if (error instanceof JournalStoreError) throw error; }
    }
    return;
  }
  if (typeof value !== 'object') return fail('INVALID_PUBLIC_PAYLOAD');
  if (ancestors.has(value)) return fail('INVALID_PUBLIC_PAYLOAD');
  const array = Array.isArray(value);
  if (!array && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) fail('INVALID_PUBLIC_PAYLOAD');
  if (Object.getOwnPropertySymbols(value).length) fail('INVALID_PUBLIC_PAYLOAD');
  // Read each descriptor once. Building a descriptor map and an entries array
  // for every sample dominates the cost of large weather and analysis records.
  ancestors.add(value);
  let index = 0;
  for (const key of Object.getOwnPropertyNames(value)) {
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (!field || !('value' in field)) return fail('INVALID_PUBLIC_PAYLOAD');
    if (!field.enumerable) continue;
    if (array) {
      if (key !== String(index++)) fail('INVALID_PUBLIC_PAYLOAD');
    } else if (privateKeys.has(key.replace(/[_-]/g, '').toLowerCase()) || key === '__proto__' || key === 'prototype' || key === 'constructor') {
      fail('INVALID_PUBLIC_PAYLOAD');
    }
    assertPublicJson(field.value, ancestors);
  }
  if (array && index !== value.length) fail('INVALID_PUBLIC_PAYLOAD');
  ancestors.delete(value);
}
/** Stable JSON independent of object key order; no lossy coercion of undefined/NaN/etc. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(value);
}
export function digest(value: unknown): string { assertPublicJson(value); return createHash('sha256').update(canonical(value)).digest('hex'); }
export function shanghaiDay(now: Date): string { return new Date(now.getTime() + 8 * 3600000).toISOString().slice(0,10); }
export function shanghaiHour(now: Date): number { return new Date(now.getTime() + 8 * 3600000).getUTCHours(); }

/** Null preserves the original pre-audit candidate digest formula. */
export function candidateDigest(snapshot: unknown, generatedAt: string, generationAnalysisDigest: string | null): string {
  return digest({snapshot,generatedAt,...(generationAnalysisDigest === null ? {} : {generationAnalysisDigest})});
}
export function generationAnalysisDigest(jobId: string, fence: number, evidenceId: string, analysis: unknown): string {
  return digest({schemaVersion:'journal-generation-analysis-v1',jobId,fence,evidenceId,analysis});
}
