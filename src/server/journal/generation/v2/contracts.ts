import { z } from 'zod';
import { FusionResultSchema, AdjustmentSchema } from '../../../../domain/photography/fusion';
import { GenreSchema } from '../../../../domain/schemas';
import type { PhotographyGoal } from '../../../../domain/photography/evidence-types';
import { EvidenceOpportunitySchema, EvidenceWindowSchema } from '../model-schemas';

export const JOURNAL_V2_PROTOCOL = 'journal-pipeline-v2' as const;
export const JOURNAL_V2_LIMITS = Object.freeze({
    durationMs: 15 * 60_000, technicalRetries: 3, reviewRounds: 4, contentRepairs: 3, fallbackSections: 3,
});

const id = z.string().min(1);
const ids = z.array(id);
const level = z.number().min(1).max(5);
const goal = EvidenceOpportunitySchema.shape.goal;
const windowKey = z.string().regex(/^W[1-9]\d*$/u);
export const RationaleIdSchema = z.union([
    z.literal('analysis:edition-angle'), z.literal('analysis:sunset'),
    z.templateLiteral(['analysis:goal:', goal]), z.templateLiteral(['analysis:window:', windowKey]),
]);
export type RationaleId = z.infer<typeof RationaleIdSchema>;
export function rationaleTextLimits(id: RationaleId) {
    return {min: id === 'analysis:edition-angle' ? 10 : 8, max: id.startsWith('analysis:window:') ? 160 : 240};
}
export const RationalePayloadSchema = z.strictObject({
    text: z.string().min(8).max(240),
    opportunities: z.array(z.strictObject({id, text: z.string().min(8).max(600)})).min(1).optional(),
});
export type RationalePayload = z.infer<typeof RationalePayloadSchema>;
const knowledgeKey = z.string().regex(/^K_[a-z0-9-]+$/u);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/u);
const count = z.number().int().nonnegative();
const decision = z.strictObject({
    goal, physicalLevel: level.nullable(), imageLevel: level,
    reason: z.string().min(8).max(240), knowledgeKeys: z.array(knowledgeKey).max(4),
});
const windowNote = z.strictObject({windowId: windowKey, reason: z.string().min(8).max(160)});
const sunsetDecision = z.strictObject({
    physicalLevel: level.nullable(), reason: z.string().min(8).max(240), knowledgeKeys: z.array(knowledgeKey).max(3),
});
export const CompactAIAnalysisWireSchema = z.strictObject({
    editionAngle: z.string().min(10).max(240),
    goals: z.array(decision).max(goal.options.length),
    preferredWindowIds: z.array(windowKey),
    windowNotes: z.array(windowNote).max(12),
    sunset: sunsetDecision,
});
export type CompactAIAnalysisWire = z.infer<typeof CompactAIAnalysisWireSchema>;

/** Human-readable data only. Canonical bindings are rebuilt server-side from the frozen inputs. */
export type CompactBrief = Readonly<{
    text: string;
    goals: readonly Readonly<{
        goal: PhotographyGoal;
        candidateWindowKeys: readonly string[];
        knowledgeKeys: readonly string[];
    }>[];
    sunsetKnowledgeKeys: readonly string[];
}>;

export const AIAnalysisV2Schema = CompactAIAnalysisWireSchema.extend({
    schemaVersion: z.literal('journal-ai-analysis-v2'),
    opportunities: z.array(AdjustmentSchema.extend({factIds: ids.min(1), evidenceIds: ids})),
    windows: z.array(z.strictObject({
        windowId: id, factIds: ids.min(1), evidenceIds: ids, reason: id,
    })),
    sunset: sunsetDecision.extend({factIds: ids.min(1), evidenceIds: ids, knowledgeKeys: ids.max(3)}),
    fusion: FusionResultSchema,
});
export type AIAnalysisV2 = z.infer<typeof AIAnalysisV2Schema>;

export const SectionDraftSchema = z.strictObject({
    short: z.string().min(6).max(600),
    full: z.string().min(12).max(2400),
    knowledgeKeys: z.array(knowledgeKey).max(4).default([]),
});
export type SectionDraft = z.infer<typeof SectionDraftSchema>;
export const REVIEW_FINDING_LIMIT = 30;
export const REVIEW_TEXT_LIMIT = 400;
export const ReviewFieldSchema = z.enum(['short', 'full', 'both']);
export const ReviewCategorySchema = z.enum([
    'factual-contradiction', 'risk-or-status-conflict', 'missing-or-inconsistent',
]);
export const ReviewFindingSchema = z.strictObject({
    sectionId: id, field: ReviewFieldSchema, category: ReviewCategorySchema,
    reason: z.string().min(4).max(REVIEW_TEXT_LIMIT), fixHint: z.string().min(4).max(REVIEW_TEXT_LIMIT),
});
export type ReviewFinding = z.infer<typeof ReviewFindingSchema>;
export const ReviewFormatCauseSchema = z.enum([
    'invalid-json', 'invalid-envelope', 'missing-findings', 'duplicate-findings', 'findings-not-array', 'all-findings-invalid',
    'finding-limit', 'provider-output-invalid', 'provider-output-truncated', 'provider-output-limit',
]);
export type ReviewFormatCause = z.infer<typeof ReviewFormatCauseSchema>;
export const ReviewDiagnosticCauseSchema = ReviewFormatCauseSchema.or(z.enum([
    'finding-not-object', 'unassigned-section', 'invalid-category', 'invalid-field', 'invalid-text', 'unsafe-text', 'text-truncated',
]));
export const ReviewDiagnosticSchema = z.strictObject({
    round: count.min(1).max(JOURNAL_V2_LIMITS.reviewRounds),
    attempt: z.union([z.literal(1), z.literal(2)]),
    cause: ReviewDiagnosticCauseSchema,
    index: count.optional(),
    field: z.enum(['reason', 'fixHint']).optional(),
});
export type ReviewDiagnostic = z.infer<typeof ReviewDiagnosticSchema>;

const topic = GenreSchema.or(z.literal('overview'));
const sectionPlan = z.strictObject({
    id, topic, duty: id, factIds: ids.min(1), knowledgeKeys: z.array(knowledgeKey),
    fallbackAllowed: z.boolean(), crossGroup: z.boolean(),
});
const plannedWindow = EvidenceWindowSchema.pick({range: true, remainingRange: true, status: true, qualification: true, short: true, selection: true, blockers: true}).extend({
    windowId: id, opportunityId: id, goal, genre: GenreSchema, key: windowKey.nullable(),
});
const rationale = z.strictObject({
    id: RationaleIdSchema, kind: z.enum(['edition-angle', 'goal-reason', 'window-note', 'sunset-reason']), text: id,
    sectionIds: ids.min(1), windowKeys: z.array(windowKey),
});
export const EditorialPlanSchema = z.strictObject({
    editionAngle: id,
    windows: z.array(plannedWindow),
    sections: z.array(sectionPlan),
    authoredRationales: z.array(rationale),
    knowledge: z.array(z.strictObject({alias: knowledgeKey, key: id, genre: GenreSchema, title: id, text: id})),
});
export type EditorialPlan = z.infer<typeof EditorialPlanSchema>;
export type AuthoredRationale = EditorialPlan['authoredRationales'][number];
export type EditorialSectionPlan = z.infer<typeof sectionPlan>;
export type EditorialTopic = z.infer<typeof topic>;
export type EditorialGroupId = EditorialTopic | `${z.infer<typeof GenreSchema>}:${'core' | 'manual'}`;
export type EditorialGroupPlan = Readonly<{
    id: EditorialGroupId;
    topic: EditorialTopic;
    sections: readonly EditorialSectionPlan[];
}>;
export type StablePrefix = Readonly<{system: string; user: string}>;

export const JournalV2UsageSchema = z.strictObject({
    calls: count,
    // Token counts are reported subtotals. unknownUsageCalls preserves partial measurement.
    inputTokens: count.nullable(), cachedInputTokens: count.nullable(), outputTokens: count.nullable(),
    providerMs: count, unknownUsageCalls: count,
});
export type JournalV2Usage = z.infer<typeof JournalV2UsageSchema>;

export const JournalV2RevisionSchema = z.strictObject({sectionId: id, revision: count, contentDigest: sha256});
export const JournalV2CoverageSchema = JournalV2RevisionSchema.extend({passed: z.boolean()});
export type JournalV2Coverage = z.infer<typeof JournalV2CoverageSchema>;
export const JournalV2ReviewRoundSchema = z.strictObject({
    round: count.min(1).max(JOURNAL_V2_LIMITS.reviewRounds),
    covered: z.array(JournalV2CoverageSchema),
});
export type JournalV2ReviewRound = z.infer<typeof JournalV2ReviewRoundSchema>;
const ReviewPendingSchema = z.strictObject({
    round: JournalV2ReviewRoundSchema.shape.round, subjects: z.array(JournalV2RevisionSchema),
    formatCorrection: ReviewFormatCauseSchema.optional(),
});
const AuditReviewProgressSchema = z.strictObject({
    roundsUsed: count.max(JOURNAL_V2_LIMITS.reviewRounds),
    rounds: z.array(JournalV2ReviewRoundSchema).max(JOURNAL_V2_LIMITS.reviewRounds),
    pending: ReviewPendingSchema.nullable(),
});
export const JournalV2ReviewProgressSchema = AuditReviewProgressSchema.extend({
    pending: ReviewPendingSchema.extend({
        priorFindings: z.array(ReviewFindingSchema).max(REVIEW_FINDING_LIMIT).optional(),
    }).nullable(),
});
export type JournalV2ReviewProgress = z.infer<typeof JournalV2ReviewProgressSchema>;

const finalRevision = z.strictObject({
    revision: count, contentDigest: sha256, repairCount: count.max(JOURNAL_V2_LIMITS.contentRepairs),
    state: z.enum(['ACCEPTED', 'FALLBACK_READY']),
});
export const JournalV2AuditSchema = z.strictObject({
    schemaVersion: z.literal('journal-v2-audit-v1'), protocolVersion: z.literal(JOURNAL_V2_PROTOCOL),
    runId: z.uuid(), deadlineAt: z.iso.datetime(),
    briefDigest: sha256, stablePrefixDigest: sha256,
    usage: JournalV2UsageSchema,
    technicalRetriesUsed: count.max(JOURNAL_V2_LIMITS.technicalRetries),
    fallbackSectionIds: ids.max(JOURNAL_V2_LIMITS.fallbackSections),
    reviews: z.record(id, AuditReviewProgressSchema),
    sections: z.record(id, finalRevision),
    rationales: z.partialRecord(RationaleIdSchema, finalRevision),
});
export type JournalV2Audit = z.infer<typeof JournalV2AuditSchema>;
