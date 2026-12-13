/**
 * 文件作用：集中定义日刊生成版本、知识快照、分析产物、候选、投影与审核记录的校验契约。
 *
 * 模块调用关系：
 * - 上游调用方：日刊生成、存储、调度、读版和 V3 生成模块，以及简报、能力契约与评估脚本。
 * - 下游依赖：model-schemas 和 v3/contracts、v3/checkpoint 提供模型和 V3 模式，workspace/knowledge/retrieval 与 journal/store 的 contracts、diagnostics 定义知识与审核数据。
 */
import { z } from 'zod';
import { InstantSchema } from '../../../domain/schemas/primitives';
import { WeatherEvidenceSchema } from '../../../domain/schemas/evidence';
import { SolarEventsSchema } from '../../../domain/schemas';
import { knowledgeChunkSchema, knowledgeReferenceSchema, knowledgeSourceSchema } from '../../../domain/workspace/knowledge';
import { KnowledgeRejectionReasons } from '../../workspace/knowledge/retrieval';
import { CandidateHandoffSchema, CandidateRecoverySchema, GenerationVersionsSchema, RunMetadataSchema } from '../store/contracts';
import { GenerationFailureCodeSchema } from '../store/diagnostics';
import { PhotographyAnalysisSchema, PhysicalSunsetSchema } from './model-schemas';
import { JOURNAL_V3_LIMITS, JOURNAL_V3_PROTOCOL, EditorialPlanV3Schema } from './v3/contracts';
import { V3UsageSchema } from './v3/checkpoint';
import { PublicJournalContentSchema, PublicJournalProjectionSchema, PublicFusionSchema } from '../../../shared/journal-read';
export const JOURNAL_CONTENT_VERSION = 'journal-content-v2';
export const JOURNAL_PROMPT_VERSION = JOURNAL_V3_PROTOCOL;
export const JOURNAL_VALIDATOR_VERSION = 'journal-v3-hard-checks-v1';
export const JOURNAL_GENERATION_BUDGET = Object.freeze({durationMs: JOURNAL_V3_LIMITS.deadlineMs});
const text = z.string().min(1), ids = z.array(text), genre = z.enum(['landscape', 'portrait', 'street']);
export const FusionSchema = PublicFusionSchema;
export const KnowledgeSelectionSchema = z.strictObject({
    key: text, entry: knowledgeChunkSchema.extend({
        source: knowledgeSourceSchema
    }),
    genre, opportunityIds: ids, windowIds: ids
});
export type KnowledgeSelection = z.infer<typeof KnowledgeSelectionSchema>;
const knowledgeHash = z.string().regex(/^[a-f0-9]{64}$/);
export const KnowledgeSnapshotSchema = z.strictObject({
    schemaVersion: z.literal('journal-knowledge-snapshot-v1'),
    coverage: z.enum(['available', 'empty']),
    corpusIdentity: knowledgeHash, queryDigest: knowledgeHash, selectionDigest: knowledgeHash,
    retrieverVersion: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,79}$/),
    policyVersion: text,
    rejections: z.array(z.strictObject({
        reference: knowledgeReferenceSchema.nullable(),
        reason: z.enum(KnowledgeRejectionReasons),
    })),
});
export type KnowledgeSnapshot = z.infer<typeof KnowledgeSnapshotSchema>;
export const JournalContentSchema = PublicJournalContentSchema;
export type JournalContent = z.infer<typeof JournalContentSchema>;
export const ModelArtifactSchema = z.strictObject({
    schemaVersion: z.literal('journal-model-artifact-v1'), evidence: WeatherEvidenceSchema, solar: SolarEventsSchema,
    photography: PhotographyAnalysisSchema, sunset: PhysicalSunsetSchema
});
export type ModelArtifact = z.infer<typeof ModelArtifactSchema>;
// Stored evidence predates V2. Retain its metadata fields so reading a historical
// deterministic artifact preserves its content digest.
export const CheckSchema = z.strictObject({
    version: text, passed: z.boolean(), issues: ids,
});
export const JournalAnalysisSchema = z.strictObject({
    schemaVersion: z.literal('journal-analysis-v1'), models: ModelArtifactSchema,
    ai: z.null(), fusion: FusionSchema, knowledge: z.array(KnowledgeSelectionSchema),
    knowledgeSnapshot: KnowledgeSnapshotSchema.optional(),
    supportIndex: z.record(text, ids),
    attempts: z.array(z.never()).length(0),
    outputs: z.array(z.never()).length(0).optional(),
    promptVersion: text, prompts: z.array(z.never()).length(0),
    calls: z.number().int().nonnegative(), runs: z.array(RunMetadataSchema), trace: ids, checks: CheckSchema,
    v3Audit: z.strictObject({runId: z.uuid(), deadlineAt: InstantSchema, usage: V3UsageSchema, technicalRetriesUsed: z.number().int().min(0).max(3), editorialDigest: knowledgeHash, plan: EditorialPlanV3Schema}).optional(),
    interruptedRun: z.strictObject({
        runId: z.uuid(), deadlineAt: InstantSchema, usage: V3UsageSchema,
        technicalRetriesUsed: z.number().int().min(0).max(JOURNAL_V3_LIMITS.technicalRetries),
    }).optional(),
});
export type JournalAnalysis = z.infer<typeof JournalAnalysisSchema>;
/** Final audit references the already persisted weather/model artifact. */
export const JournalGenerationAuditSchema = JournalAnalysisSchema.omit({
    models: true
}).extend({
    schemaVersion: z.literal('journal-generation-audit-v1'),
    promptVersion: z.literal(JOURNAL_PROMPT_VERSION),
    evidenceIdentity: z.strictObject({
        weatherId: text, photographyInputHash: text, sunsetInputHash: text
    }),
    storedEvidenceId: text.nullable(), failure: GenerationFailureCodeSchema.nullable(),
    recovery: CandidateRecoverySchema.optional(), handoff: CandidateHandoffSchema.optional(),
});
// Quarantined backup rows keep their original bytes and provenance. Only V3
// audits are eligible for publication, takeover, or foreground use.
export const ArchivalJournalGenerationAuditSchema = z.looseObject({
    schemaVersion: z.literal('journal-generation-audit-v1'),
    promptVersion: z.string().refine(p => p !== JOURNAL_PROMPT_VERSION),
});
export type JournalGenerationAudit = z.infer<typeof JournalGenerationAuditSchema>;
export function generationAudit(analysis: JournalAnalysis, storedEvidenceId: string | null = null, failure: GenerationFailure | null = null): JournalGenerationAudit {
    const { models, ...audit } = analysis;
    return JournalGenerationAuditSchema.parse({
        ...audit, schemaVersion: 'journal-generation-audit-v1', storedEvidenceId, failure, evidenceIdentity: {
            weatherId: models.evidence.id, photographyInputHash: models.photography.inputHash, sunsetInputHash: models.sunset.input.hash
        }
    });
}
export const JournalProjectionSchema = PublicJournalProjectionSchema;
export type JournalProjection = z.infer<typeof JournalProjectionSchema>;
export const GenerationCandidateSchema = z.strictObject({
    body: JournalContentSchema, analysis: JournalAnalysisSchema, projection: JournalProjectionSchema,
    versions: GenerationVersionsSchema, generatedAt: InstantSchema, checks: CheckSchema, runs: z.array(RunMetadataSchema).max(3)
});
export type GenerationCandidate = z.infer<typeof GenerationCandidateSchema>;
export type GenerationFailure = z.infer<typeof GenerationFailureCodeSchema>;
export type JournalGenerationResult = {
    status: 'generated';
    candidate: GenerationCandidate;
};
