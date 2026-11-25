import { z } from 'zod';
import { SourceTargetSchema, InstantSchema, TimeRangeSchema } from '../../../domain/schemas/primitives';
import { WeatherEvidenceSchema } from '../../../domain/schemas/evidence';
import { SolarEventsSchema, RiskNoteSchema } from '../../../domain/schemas';
import { knowledgeChunkSchema, knowledgeReferenceSchema, knowledgeSourceSchema } from '../../../domain/workspace/knowledge';
import { KnowledgeAuthorityRejections } from '../../workspace/knowledge/retrieval';
import { FusionParametersSchema } from '../../../domain/photography/fusion';
import { CandidateHandoffSchema, CandidateRecoverySchema, GenerationVersionsSchema, RunMetadataSchema } from '../store/contracts';
import { GenerationFailureCodeSchema } from '../store/diagnostics';
import { PhotographyAnalysisSchema, PhysicalSunsetSchema, EvidenceOpportunitySchema, EvidenceWindowSchema, SunsetWindowSchema } from './model-schemas';
import { AIAnalysisV2Schema, JOURNAL_V2_LIMITS, JournalV2AuditSchema, JournalV2UsageSchema } from './v2/contracts';
import { PROMPT_VERSION, REVIEW_PROMPT_VERSION } from './v2/prompts';
export const JOURNAL_CONTENT_VERSION = 'journal-content-v1' as const;
export const JOURNAL_PROMPT_VERSION = `${PROMPT_VERSION}/${REVIEW_PROMPT_VERSION}` as const;
export const LEGACY_JOURNAL_PROMPT_VERSION = 'journal-v2.4/journal-v2.4';
export const LEGACY_V25_JOURNAL_PROMPT_VERSION = 'journal-v2.5/journal-v2.4';
export const ReadableJournalPromptVersionSchema = z.literal([JOURNAL_PROMPT_VERSION, LEGACY_V25_JOURNAL_PROMPT_VERSION, LEGACY_JOURNAL_PROMPT_VERSION]);
export const JOURNAL_VALIDATOR_VERSION = 'journal-v2-hard-checks-v1' as const;
export const JOURNAL_GENERATION_BUDGET = Object.freeze({ durationMs: JOURNAL_V2_LIMITS.durationMs });
const text = z.string().min(1), ids = z.array(text), genre = z.enum(['landscape', 'portrait', 'street']);
export const FactSchema = z.strictObject({
    id: text, kind: z.enum(['forecast', 'calculation', 'inference', 'data-state']), text,
    evidenceIds: ids, range: TimeRangeSchema.nullable()
});
export const CopySchema = z.strictObject({
    id: text, short: text.max(1200), full: text.max(5000), factIds: ids, knowledgeKeys: ids
});
export type JournalCopy = z.infer<typeof CopySchema>;
export const FusionSchema = z.strictObject({
    schemaVersion: z.literal('journal-fusion-v1'), parameters: FusionParametersSchema,
    opportunities: z.array(z.strictObject({
        id: text, modelLevel: z.number(), aiPhysicalLevel: z.number().nullable(), aiImageLevel: z.number(), physicalScore: z.number(), imageScore: z.number(), rankingScore: z.number(), reason: z.string(), evidenceIds: ids, knowledgeKeys: ids
    })),
    sunset: z.strictObject({
        modelLevel: z.number().nullable(), aiLevel: z.number().nullable(), physicalScore: z.number().nullable(), reason: z.string(), evidenceIds: ids, knowledgeKeys: ids
    }),
    mainWindowIds: ids, waitingWindowIds: ids, recordWindowIds: ids,
    windowSelectionVersion: z.literal('journal-window-selection-v1').optional(),
    windowDecisions: z.array(z.strictObject({windowId: text, preferred: z.boolean(), reason: z.string()})).optional(),
});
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
        reason: z.enum([...KnowledgeAuthorityRejections, 'invalid-candidate', 'inapplicable', 'external-instruction']),
    })),
});
export type KnowledgeSnapshot = z.infer<typeof KnowledgeSnapshotSchema>;
const manual = z.strictObject({
    timing: CopySchema, light: CopySchema, composition: CopySchema, operation: CopySchema, film: CopySchema, alternative: CopySchema
});
const goal = z.strictObject({
    goal: EvidenceOpportunitySchema.shape.goal, copy: CopySchema, opportunities: z.array(EvidenceOpportunitySchema), windowIds: ids
});
export const JournalContentSchema = z.strictObject({
    schemaVersion: z.literal(JOURNAL_CONTENT_VERSION), mode: z.enum(['ai', 'foundation']), target: SourceTargetSchema, asOf: InstantSchema, evidenceId: text,
    fusion: FusionSchema,
    headline: CopySchema, lead: CopySchema, light: CopySchema, lightSequence: PhotographyAnalysisSchema.shape.components,
    genres: z.array(z.strictObject({
        genre, state: PhotographyAnalysisSchema.shape.genres.shape.landscape,
        advice: CopySchema, goals: z.array(goal), manual
    })).length(3),
    timeline: z.strictObject({
        introduction: CopySchema, windows: z.array(EvidenceWindowSchema), mainWindowIds: ids, waitingWindowIds: ids, recordWindowIds: ids
    }),
    sunset: z.strictObject({
        copy: CopySchema, state: PhysicalSunsetSchema.shape.state, overall: PhysicalSunsetSchema.shape.overall, peak: PhysicalSunsetSchema.shape.peak,
        evaluationRanges: z.array(TimeRangeSchema), windows: z.array(SunsetWindowSchema), selection: PhysicalSunsetSchema.shape.selection, fusedPhysicalLevel: z.number().nullable()
    }),
    facts: z.array(FactSchema), risks: z.array(RiskNoteSchema), unknowns: ids, sources: z.array(z.strictObject({
        id: text, provider: text, dataset: text, model: text, attributionUrl: text, issuedAt: InstantSchema.nullable(), fetchedAt: InstantSchema
    })),
    knowledge: z.array(KnowledgeSelectionSchema), knowledgeCoverage: z.enum(['available', 'empty', 'unavailable']),
});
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
    ai: AIAnalysisV2Schema.nullable(), fusion: FusionSchema, knowledge: z.array(KnowledgeSelectionSchema),
    knowledgeSnapshot: KnowledgeSnapshotSchema.optional(),
    supportIndex: z.record(text, ids),
    attempts: z.array(z.never()).length(0),
    outputs: z.array(z.never()).length(0).optional(),
    promptVersion: text, prompts: z.array(z.never()).length(0),
    calls: z.number().int().nonnegative(), runs: z.array(RunMetadataSchema), trace: ids, checks: CheckSchema,
    v2Audit: JournalV2AuditSchema.optional(),
    interruptedRun: z.strictObject({
        runId: z.uuid(), deadlineAt: InstantSchema, usage: JournalV2UsageSchema,
        technicalRetriesUsed: z.number().int().min(0).max(JOURNAL_V2_LIMITS.technicalRetries),
    }).optional(),
});
export type JournalAnalysis = z.infer<typeof JournalAnalysisSchema>;
/** Final audit references the already persisted weather/model artifact. */
export const JournalGenerationAuditSchema = JournalAnalysisSchema.omit({
    models: true
}).extend({
    schemaVersion: z.literal('journal-generation-audit-v1'),
    promptVersion: ReadableJournalPromptVersionSchema,
    evidenceIdentity: z.strictObject({
        weatherId: text, photographyInputHash: text, sunsetInputHash: text
    }),
    storedEvidenceId: text.nullable(), failure: GenerationFailureCodeSchema.nullable(),
    recovery: CandidateRecoverySchema.optional(), handoff: CandidateHandoffSchema.optional(),
});
// Quarantined backup rows keep their original bytes and provenance. Only V2
// audits are eligible for publication, takeover, or foreground use.
export const ArchivalJournalGenerationAuditSchema = z.looseObject({
    schemaVersion: z.literal('journal-generation-audit-v1'),
    promptVersion: z.string().regex(/^journal-prompts-v[1-9]\d*$/u),
    v2Audit: z.never().optional(),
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
export const JournalProjectionSchema = z.strictObject({
    schemaVersion: z.literal('journal-projection-v1'), target: SourceTargetSchema, asOf: InstantSchema, evidenceId: text,
    windows: z.array(EvidenceWindowSchema), mainWindowIds: ids, waitingWindowIds: ids, recordWindowIds: ids,
    eligibility: PhotographyAnalysisSchema.shape.eligibility, risks: z.array(RiskNoteSchema), unknowns: ids,
    sunset: z.strictObject({
        state: PhysicalSunsetSchema.shape.state, evaluationRanges: z.array(TimeRangeSchema), windows: z.array(SunsetWindowSchema), selection: PhysicalSunsetSchema.shape.selection
    }),
});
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
