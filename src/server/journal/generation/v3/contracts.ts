import { z } from 'zod';
import { GenreSchema } from '../../../../domain/schemas';
import { FusionResultSchema } from '../../../../domain/photography/fusion';
import { EvidenceOpportunitySchema } from '../model-schemas';
import { FrontPageDispatchSchema, GenreColumnSchema, type FrontPageDispatch, type GenreColumn } from '../../../../shared/journal-editorial';
export * from '../../../../shared/journal-editorial';

export const JOURNAL_V3_PROTOCOL = 'journal-pipeline-v3';
export const JOURNAL_V3_LIMITS = Object.freeze({
    deadlineMs: 600_000, technicalRetries: 3, directorRepairs: 2, unitRepairs: 2, polishRepairs: 1, warmupMs: 3000,
});
export const genres = GenreSchema.options;
export type Genre = z.infer<typeof GenreSchema>;
export type UnitId = 'front-page' | `chapter:${Genre}`;
export type UnitDraft = FrontPageDispatch | GenreColumn;

const level = z.number().min(1).max(5);
export const DirectorDecisionWireSchema = z.strictObject({
    internalAngle: z.string().min(10).max(160),
    goals: z.array(z.strictObject({goal: EvidenceOpportunitySchema.shape.goal, physicalLevel: level.nullable(), imageLevel: level})),
    preferredWindowIds: z.array(z.string()), sunsetPhysicalLevel: level.nullable(),
});
export type DirectorDecisionWire = z.infer<typeof DirectorDecisionWireSchema>;
export const EditorialPlanV3Schema = z.strictObject({
    protocol: z.literal(JOURNAL_V3_PROTOCOL), truthDigest: z.string().length(64), configVersion: z.number().int().positive(),
    evidenceId: z.string().min(1), knowledgeDigest: z.string().length(64), decision: DirectorDecisionWireSchema,
    briefVersion: z.enum(['editorial-v1', 'editorial-v2']).optional(), fusion: FusionResultSchema, prefixDigest: z.string().length(64),
});
export type EditorialPlanV3 = z.infer<typeof EditorialPlanV3Schema>;
export type EditorialTiming = {closedDay: boolean; sunsetPast: boolean};
export type StablePrefixV3 = Readonly<{system: string; user: string; timing?: EditorialTiming}>;
export const ChiefEditorResponseSchema = z.strictObject({
    status: z.enum(['pass', 'revised']), notes: z.array(z.string().max(240)).max(6).optional(),
    revisedFrontPage: FrontPageDispatchSchema.optional(),
    revisedChapters: z.strictObject({landscape: GenreColumnSchema.optional(), portrait: GenreColumnSchema.optional(), street: GenreColumnSchema.optional()}).optional(),
});
