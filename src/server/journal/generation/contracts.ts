import { z } from 'zod';
import { SourceTargetSchema, InstantSchema, TimeRangeSchema } from '../../../domain/schemas/primitives';
import { WeatherEvidenceSchema } from '../../../domain/schemas/evidence';
import { SolarEventsSchema, RiskNoteSchema } from '../../../domain/schemas';
import { knowledgeChunkSchema, knowledgeReferenceSchema, knowledgeSourceSchema } from '../../../domain/workspace/knowledge';
import { KnowledgeAuthorityRejections } from '../../workspace/knowledge/retrieval';
import { SiteModelReceiptSchema } from '../model/errors';
import { FusionParametersSchema, AdjustmentSchema } from '../../../domain/photography/fusion';
import { CandidateHandoffSchema, CandidateRecoverySchema, GenerationVersionsSchema, RunMetadataSchema } from '../store/contracts';
import { PhotographyAnalysisSchema, PhysicalSunsetSchema, EvidenceOpportunitySchema, EvidenceWindowSchema, SunsetWindowSchema } from './model-schemas';
import { BlockQuantityProtocolSchema, QuantityProtocolSchema, SCOPED_REFERENCE_VERSION, ScopedWireReasonSchema, WireReasonSchema } from './quantity-contracts';
export const JOURNAL_CONTENT_VERSION = 'journal-content-v1' as const;
export const JOURNAL_PROMPT_VERSION = 'journal-prompts-v9' as const;
export const JOURNAL_VALIDATOR_VERSION = 'journal-validator-v15' as const;
export const JOURNAL_GENERATION_BUDGET = Object.freeze({
    calls: 3, corrections: 1, durationMs: 1800000, inputBytes: 256 * 1024
});
const text = z.string().min(1), ids = z.array(text), genre = z.enum(['landscape', 'portrait', 'street']);
export const FactSchema = z.strictObject({
    id: text, kind: z.enum(['forecast', 'calculation', 'inference', 'data-state']), text,
    evidenceIds: ids, range: TimeRangeSchema.nullable()
});
export const CopySchema = z.strictObject({
    id: text, short: text.max(1200), full: text.max(5000), factIds: ids, knowledgeKeys: ids
});
export type JournalCopy = z.infer<typeof CopySchema>;
/** Only prose and references are model-authored; all weather/time/risk identities are server-owned. */
export const EditorialSchema = z.strictObject({
    sections: z.array(CopySchema.omit({
        factIds: true
    })).min(1).max(100)
});
const factor = z.strictObject({
    kind: z.enum(['direct-diffuse', 'contrast', 'transparency', 'duration', 'risk', 'missing', 'composition', 'sunset-geometry', 'sunset-extent']), effect: z.enum(['boost', 'reduce', 'neutral']), factIds: ids.min(1)
});
export const AIAnalysisSchema = z.strictObject({
    schemaVersion: z.literal('journal-ai-analysis-v1'),
    opportunities: z.array(AdjustmentSchema.extend({
        reason: text.min(8).max(600), factIds: ids.min(1), knowledgeKeys: ids, factors: z.array(factor).min(1).max(4)
    })),
    sunset: z.strictObject({
        physicalLevel: z.number().min(1).max(5).nullable(), reason: text.min(8).max(600), evidenceIds: ids, factIds: ids.min(1), knowledgeKeys: ids, factors: z.array(factor).min(1).max(4)
    }),
    preferredWindowIds: ids, tradeoffs: z.array(z.strictObject({
        windowId: text, factIds: ids.min(1), reason: text.max(400),
        evidenceIds: ids.optional(), knowledgeKeys: ids.optional()
    })),
    quantityProtocol: QuantityProtocolSchema.optional(),
    referenceVersion: z.literal(SCOPED_REFERENCE_VERSION).optional(),
});
export type AIAnalysis = z.infer<typeof AIAnalysisSchema>;
// The block protocol binds prose to its compiler version while reusing the
// persisted quantity fields. Legacy validators retain their original schema.
export const BlockAIAnalysisSchema = AIAnalysisSchema.extend({
    opportunities: AIAnalysisSchema.shape.opportunities.element.extend({reason: text.max(600)}).array(),
    sunset: AIAnalysisSchema.shape.sunset.extend({reason: text.max(600)}),
    quantityProtocol: BlockQuantityProtocolSchema,
}).required({referenceVersion: true});
/** The model never supplies persisted proofs or a rendered reason. */
export const AIAnalysisWireSchema = z.strictObject({
    schemaVersion: z.literal('journal-ai-analysis-v2'),
    opportunities: z.array(AIAnalysisSchema.shape.opportunities.element.extend({reason: WireReasonSchema})),
    sunset: AIAnalysisSchema.shape.sunset.extend({reason: WireReasonSchema}),
    preferredWindowIds: ids,
    tradeoffs: z.array(AIAnalysisSchema.shape.tradeoffs.element.omit({evidenceIds: true, knowledgeKeys: true}).extend({reason: WireReasonSchema})),
});
export type AIAnalysisWire = z.infer<typeof AIAnalysisWireSchema>;
export const ScopedAIAnalysisWireSchema = z.strictObject({
    schemaVersion: z.literal('journal-ai-analysis-v3'),
    opportunities: z.array(AIAnalysisSchema.shape.opportunities.element.extend({reason: ScopedWireReasonSchema})),
    sunset: AIAnalysisSchema.shape.sunset.extend({reason: ScopedWireReasonSchema}),
    preferredWindowIds: ids,
    tradeoffs: z.array(AIAnalysisSchema.shape.tradeoffs.element.extend({reason: ScopedWireReasonSchema, evidenceIds: ids, knowledgeKeys: ids})),
});
export type ScopedAIAnalysisWire = z.infer<typeof ScopedAIAnalysisWireSchema>;
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const blockPatch = <T extends z.ZodType>(kind: string, value: T) =>
    z.strictObject({kind: z.literal(kind), blockId: text, value});
const discardPatch = z.strictObject({kind: z.literal('discard'), blockId: text});
export const AnalysisPatchSchema = z.strictObject({
    schemaVersion: z.literal('journal-analysis-patch-v1'),
    draftDigest: sha256,
    patches: z.array(z.union([
        blockPatch('opportunity', ScopedAIAnalysisWireSchema.shape.opportunities.element),
        blockPatch('window', ScopedAIAnalysisWireSchema.shape.tradeoffs.element),
        blockPatch('sunset', ScopedAIAnalysisWireSchema.shape.sunset),
        blockPatch('preferences', ScopedAIAnalysisWireSchema.shape.preferredWindowIds),
        discardPatch,
    ])).min(1),
});
export const EditorialPatchSchema = z.strictObject({
    schemaVersion: z.literal('journal-editorial-patch-v1'),
    draftDigest: sha256,
    patches: z.array(z.union([blockPatch('section', EditorialSchema.shape.sections.element), discardPatch])).min(1),
});
export const CORRECTION_WIRE_VERSION = {
    analysis: 'journal-analysis-patch-v2',
    editorial: 'journal-editorial-patch-v2',
} as const;
export const CORRECTION_VALUE_SCHEMAS = {
    opportunity: ScopedAIAnalysisWireSchema.shape.opportunities.element.omit({id: true}),
    window: ScopedAIAnalysisWireSchema.shape.tradeoffs.element.omit({windowId: true}),
    sunset: ScopedAIAnalysisWireSchema.shape.sunset,
    preferences: ScopedAIAnalysisWireSchema.shape.preferredWindowIds,
    section: EditorialSchema.shape.sections.element.omit({id: true}),
    discard: z.null(),
} as const;
// Stored payloads have independent draft identities. Dispatch uses a separate,
// strict schema for the exact keys in the current draft.
const AnalysisKeyedPatchWireSchema = z.strictObject({
    schemaVersion: z.literal(CORRECTION_WIRE_VERSION.analysis), draftDigest: sha256,
    patches: z.record(text, z.union([
        CORRECTION_VALUE_SCHEMAS.opportunity, CORRECTION_VALUE_SCHEMAS.window, CORRECTION_VALUE_SCHEMAS.sunset,
        CORRECTION_VALUE_SCHEMAS.preferences, CORRECTION_VALUE_SCHEMAS.discard,
    ])),
});
const EditorialKeyedPatchWireSchema = z.strictObject({
    schemaVersion: z.literal(CORRECTION_WIRE_VERSION.editorial), draftDigest: sha256,
    patches: z.record(text, z.union([CORRECTION_VALUE_SCHEMAS.section, CORRECTION_VALUE_SCHEMAS.discard])),
});
export const GenerationPhaseSchema = z.enum(['analysis', 'analysis-correction', 'editorial', 'editorial-correction']);
export type GenerationPhase = z.infer<typeof GenerationPhaseSchema>;
const outputWire = z.union([
    AIAnalysisWireSchema, ScopedAIAnalysisWireSchema, EditorialSchema, AnalysisPatchSchema, EditorialPatchSchema,
    AnalysisKeyedPatchWireSchema, EditorialKeyedPatchWireSchema,
]);
export const GenerationOutputSchema=z.strictObject({
    purpose:z.enum(['journal-analysis','journal-editorial']),
    output:z.union([AIAnalysisSchema,outputWire]).nullable(),
    digest:sha256,
    wire:outputWire.optional(),
    phase: GenerationPhaseSchema.optional(),
    invalidWire: z.json().optional(),
    appliedPatch: z.strictObject({draftDigest: sha256, mergedDigest: sha256, blockIds: ids}).optional(),
    decodedDigest:z.string().regex(/^[a-f0-9]{64}$/).optional(),
    rendered:AIAnalysisSchema.optional(),
    renderedDigest:z.string().regex(/^[a-f0-9]{64}$/).optional(),
});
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
const validatorVersions = ['journal-validator-v2', 'journal-validator-v3', 'journal-validator-v4', 'journal-validator-v5', 'journal-validator-v6', 'journal-validator-v7', 'journal-validator-v8', 'journal-validator-v9', 'journal-validator-v10', 'journal-validator-v11', 'journal-validator-v12', 'journal-validator-v13', 'journal-validator-v14', JOURNAL_VALIDATOR_VERSION] as const;
export const CheckSchema = z.strictObject({
    version: z.enum(['journal-validator-v1', ...validatorVersions]), passed: z.boolean(), issues: ids
});
export const ModelArtifactSchema = z.strictObject({
    schemaVersion: z.literal('journal-model-artifact-v1'), evidence: WeatherEvidenceSchema, solar: SolarEventsSchema,
    photography: PhotographyAnalysisSchema, sunset: PhysicalSunsetSchema
});
export type ModelArtifact = z.infer<typeof ModelArtifactSchema>;
export const JournalAnalysisSchema = z.strictObject({
    schemaVersion: z.literal('journal-analysis-v1'), models: ModelArtifactSchema,
    ai: AIAnalysisSchema.nullable(), fusion: FusionSchema, knowledge: z.array(KnowledgeSelectionSchema),
    // Selected scope and text are stored once, in knowledge, and bound by selectionDigest.
    knowledgeSnapshot: KnowledgeSnapshotSchema.optional(),
    supportIndex: z.record(text, ids), attempts: z.array(z.strictObject({
        purpose: text, outcome: z.enum(['succeeded', 'failed']), code: text.nullable(), durationMs: z.number().nonnegative(), execution: RunMetadataSchema.nullable(),
        phase: GenerationPhaseSchema.optional(),
        provider: z.enum(['codex-subscription', 'openai-compatible']).nullable().optional(),
        cachedInputTokens: z.number().int().nonnegative().nullable().optional(),
        receipt: SiteModelReceiptSchema.optional(),
    })).max(3),
    outputs:z.array(GenerationOutputSchema).max(3).default([]),
    promptVersion: z.enum(['journal-prompts-v1', 'journal-prompts-v2', 'journal-prompts-v3', 'journal-prompts-v4', 'journal-prompts-v5', 'journal-prompts-v6', 'journal-prompts-v7', 'journal-prompts-v8', JOURNAL_PROMPT_VERSION]), prompts: z.array(z.strictObject({
        purpose: text, input: z.json(), instructions: text, serializedBytes: z.number().int().nonnegative(),
        phase: GenerationPhaseSchema.optional(), phaseDeadline: InstantSchema.optional(), providerDeadline: InstantSchema.optional(),
        // Internal audit only. The dispatched input uses controlled short paths.
        correctionIssues: ids.optional(),
        correctionSchemaDigest: sha256.optional(),
    })),
    calls: z.number().int().min(0).max(3), runs: z.array(RunMetadataSchema).max(3), trace: ids, checks: CheckSchema,
    // Absent in historical audits and when no analysis semantic check ran.
    // Body/foundation checks are independent and may pass after analysis fails.
    analysisChecks: CheckSchema.optional(),
    finalization: z.strictObject({
        version: z.literal('journal-reader-finalization-v1'), actualPromptVersion: text, fusionVersion: text,
        sourceCandidateDigest: text.nullable(), sourceBodyDigest: text.nullable(), finalBodyDigest: text,
        rules: ids, changes: z.array(z.strictObject({path: text, rule: text, beforeDigest: text, afterDigest: text})), finalizedAt: InstantSchema
    }).optional(),
    revalidation: z.strictObject({
        version: z.literal('journal-revalidation-v1'), validatorVersion: z.enum(validatorVersions), windowSelectionVersion: z.literal('journal-window-selection-v1'),
        sourceRequestIds: ids, sourceResponseDigests: ids, selectedAnalysisRequestId: text,
        originalPromptsDigest: text, originalResultDigest: text, revalidatedAt: InstantSchema,
        validatorCodeDigest: text.optional(), fusionCodeDigest: text.optional(), rendererCodeDigest: text.optional(), editorialPromptDigest: text.optional(), resumedResultDigest: text.optional()
        ,programDigests:z.record(text,text).optional()
    }).optional(),
});
export type JournalAnalysis = z.infer<typeof JournalAnalysisSchema>;
/** Final audit references the already persisted weather/model artifact. */
export const JournalGenerationAuditSchema = JournalAnalysisSchema.omit({
    models: true
}).extend({
    schemaVersion: z.literal('journal-generation-audit-v1'),
    evidenceIdentity: z.strictObject({
        weatherId: text, photographyInputHash: text, sunsetInputHash: text
    }),
    storedEvidenceId: text.nullable(), failure: text.nullable(),
    recovery: CandidateRecoverySchema.optional(), handoff: CandidateHandoffSchema.optional(),
});
export type JournalGenerationAudit = z.infer<typeof JournalGenerationAuditSchema>;
export function generationAudit(analysis: JournalAnalysis, storedEvidenceId: string | null = null, failure: string | null = null): JournalGenerationAudit {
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
export const FAILURE_REASONS = ['cancelled', 'deadline-exceeded', 'budget-exceeded', 'model-unavailable', 'invalid-analysis', 'invalid-editorial', 'semantic-check-failed', 'configuration-changed', 'knowledge-changed', 'knowledge-unavailable', 'external-injection', 'invalid-input', 'lease-lost'] as const;
export type GenerationFailure = typeof FAILURE_REASONS[number];
export type JournalGenerationResult = {
    status: 'generated';
    candidate: GenerationCandidate;
} | {
    status: 'foundation';
    reason: GenerationFailure;
    body: JournalContent;
    analysis: JournalAnalysis;
    projection: JournalProjection;
    candidate: null;
};
