import { z } from "zod";
import { draftResolutionSchema, planFieldsSchema, planOperationSchema, writeIdentitySchema, planSections, type PlanChange, type DraftUpdateResult } from "./plans";
import { knowledgeReferenceSchema, type KnowledgeEvidence } from "./knowledge";
import { extractionOutputSchema, libraryKindSchema, type LibraryEntry } from "./library";

const ids = z.array(z.uuid()).max(100);
export const agentSelectionSchema = z.strictObject({ blockIds: ids.default([]), annotationIds: ids.default([]), imageIds: z.array(z.uuid()).max(4).default([]), text: z.string().max(12000).default("") });
export const agentScopeSchema = z.strictObject({ sections: z.array(z.enum(planSections)).max(6).default([]), imageIds: z.array(z.uuid()).max(4).default([]), fields: z.array(z.enum(Object.keys(planFieldsSchema.shape) as [keyof typeof planFieldsSchema.shape, ...(keyof typeof planFieldsSchema.shape)[]])).max(14).default([]), blockIds: ids.default([]), annotationIds: ids.default([]) });
export const agentTurnSchema = writeIdentitySchema.extend({ baseDraftVersion: z.number().int().positive().optional(), question: z.string().min(1).max(12000), mode: z.enum(["suggest", "apply"]).default("suggest"), selection: agentSelectionSchema.default(() => agentSelectionSchema.parse({})), scope: agentScopeSchema.default(() => agentScopeSchema.parse({})) }).strict();
export const agentAcceptSchema = writeIdentitySchema.extend({ baseDraftVersion: z.number().int().positive().optional(), resolutions:z.array(draftResolutionSchema).max(500).optional(), turnId: z.uuid() }).strict();
export const agentRequestSchema = z.discriminatedUnion("action", [z.strictObject({ action: z.literal("turn"), input: agentTurnSchema }), z.strictObject({ action: z.literal("accept"), input: agentAcceptSchema })]);
export const privateReferenceSchema = z.strictObject({ kind: libraryKindSchema, id: z.uuid(), version: z.number().int().positive() });
export const agentAnswerSchema = z.strictObject({ reply: z.string().min(1).max(16000), knowledge: z.array(knowledgeReferenceSchema).max(20), private: z.array(privateReferenceSchema).max(20) });
export const agentOperationsSchema = z.strictObject({ operations: z.array(planOperationSchema).min(1).max(100) });
export const agentCandidatesSchema = extractionOutputSchema;
export type AgentInput = z.infer<typeof agentTurnSchema>;
export type AgentAnswer = z.infer<typeof agentAnswerSchema>;
export interface AgentEvidence { knowledge: KnowledgeEvidence[]; private: LibraryEntry[] }
export interface AgentResult {
  answer: AgentAnswer | null; operations: z.infer<typeof planOperationSchema>[]; pendingOperations: z.infer<typeof planOperationSchema>[];
  diff: PlanChange[]; applied: DraftUpdateResult | null; accepted: DraftUpdateResult | null;
  evidence: AgentEvidence; candidates: LibraryEntry[]; configVersion: number | null; model: string | null; promptVersion: string;
  imageAnalysis: "not-requested" | "completed" | "unavailable" | "not-completed"; analyzedImageIds: string[];
  facts: unknown; metrics: { calls: number; durationMs: number; usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } };
}
export interface AgentTurn { snapshotId?: string | null; draftVersion?: number; id: string; planId: string; operationId: string; baseVersion: number; proposalBaseVersion: number; question: string; input: AgentInput; status: "running" | "completed" | "failed" | "conflicted"; error: { code: string; message: string } | null; result: AgentResult | null; createdAt: string; updatedAt: string }
