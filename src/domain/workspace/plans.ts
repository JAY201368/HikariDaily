import { z } from "zod";

export const planSections = ["theme", "time", "equipment", "styling", "references", "notes"] as const;
export const planStatus = z.enum(["draft", "scheduled", "completed", "cancelled", "archived"]);
const id = z.uuid();
const text = z.string().max(20000);
const instant = z.iso.datetime({ offset: true }).nullable();
const point = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).strict();
export const planLayoutSchema = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(10000), width: z.number().positive().max(1) }).strict().refine(v => v.x + v.width <= 1.000001, "layout exceeds section width");
export const planBlockSchema = z.object({
    id, section: z.enum(planSections), type: z.enum(["text", "image", "checklist"]),
    order: z.number().int().nonnegative().max(100000), layout: planLayoutSchema,
    text: text.default(""), assetId: id.nullable().default(null), locked: z.boolean().default(false),
    items: z.array(z.object({ id, text: z.string().max(2000), checked: z.boolean() }).strict()).max(200).default([]),
}).strict().superRefine((v, ctx) => {
    if ((v.type === "image") !== (v.assetId !== null)) ctx.addIssue({ code: "custom", message: "image requires asset; other blocks cannot reference assets" });
});
export const planAnnotationSchema = z.object({
    id, assetId: id, type: z.enum(["note", "line", "rectangle"]), points: z.array(point).max(500), text,
}).strict().superRefine((v, ctx) => {
    if ((v.type === "note" && v.points.length > 1) || (v.type === "line" && v.points.length < 2) || (v.type === "rectangle" && v.points.length !== 2)) ctx.addIssue({ code: "custom", message: "invalid annotation geometry" });
});
export const planFieldsSchema = z.object({
    title: z.string().max(200).default("未命名计划"), genre: z.string().max(200).nullable().default(null),
    aesthetic: text.nullable().default(null), equipment: z.array(z.string().max(500)).max(100).default([]),
    location: z.object({ name: z.string().max(500).nullable(), latitude: z.number().min(-90).max(90).nullable(), longitude: z.number().min(-180).max(180).nullable(), placeId: id.nullable().default(null), spotId: id.nullable().default(null) }).strict().nullable().default(null),
    departureAt: instant.default(null), shootStart: instant.default(null), shootEnd: instant.default(null),
    timezone: z.literal("Asia/Shanghai").default("Asia/Shanghai"), status: planStatus.default("draft"),
    assessmentLeadMinutes: z.number().int().min(1).max(10080).nullable().default(null), assessmentEnabled: z.boolean().default(false),
});
export const planDraftContentSchema = planFieldsSchema.extend({ blocks: z.array(planBlockSchema).max(500).default([]), annotations: z.array(planAnnotationSchema).max(1000).default([]) }).strict().superRefine((v, ctx) => {
    if (new Set(v.blocks.map(b => b.id)).size !== v.blocks.length || new Set(v.annotations.map(a => a.id)).size !== v.annotations.length) ctx.addIssue({ code: "custom", message: "duplicate stable id" });
});
export const planContentSchema = planDraftContentSchema.superRefine((v, ctx) => {
    if (v.shootStart && v.shootEnd && Date.parse(v.shootEnd) < Date.parse(v.shootStart)) ctx.addIssue({ code: "custom", message: "end precedes start" });
});
export const planOperationSchema = z.discriminatedUnion("type", [
    z.object({ type: z.literal("set-field"), field: z.enum(Object.keys(planFieldsSchema.shape) as [keyof typeof planFieldsSchema.shape, ...(keyof typeof planFieldsSchema.shape)[]]), value: z.json() }).strict(),
    z.object({ type: z.literal("upsert-block"), block: planBlockSchema }).strict(),
    z.object({ type: z.literal("remove-block"), id }).strict(),
    z.object({ type: z.literal("move-block"), id, section: z.enum(planSections), order: z.number().int().min(0).max(100000), layout: planLayoutSchema }).strict(),
    z.object({ type: z.literal("upsert-annotation"), annotation: planAnnotationSchema }).strict(),
    z.object({ type: z.literal("remove-annotation"), id }).strict(),
]);
export const writeIdentitySchema = z.object({ baseVersion: z.number().int().nonnegative(), operationId: id }).strict();
export const applyPlanInputSchema = writeIdentitySchema.extend({ operations: z.array(planOperationSchema).min(1).max(500) }).strict();
export const createPlanInputSchema = writeIdentitySchema.extend({ id, plan: planContentSchema.default(() => planContentSchema.parse({})) }).strict().refine(v => v.baseVersion === 0);
export const revisionInputSchema = writeIdentitySchema.extend({ action: z.enum(["restore", "undo"]), revisionId: id }).strict();
export const assetMetadataSchema = z.object({ caption: z.string().max(2000).default(""), source: z.string().max(2000).default(""), permission: z.string().max(2000).default("") }).strict();
export type PlanContent = z.infer<typeof planContentSchema>;
export type PlanBlock = z.infer<typeof planBlockSchema>;
export type PlanAnnotation = z.infer<typeof planAnnotationSchema>;
export type PlanOperation = z.infer<typeof planOperationSchema>;
export type ApplyPlanInput = z.infer<typeof applyPlanInputSchema>;
export type PlanActor = "user" | "agent";
export interface ShootPlan extends PlanContent { id: string; version: number; generation: number; createdAt: string; updatedAt: string }
export interface PlanSummary extends ShootPlan { unreadAssessmentCount: number; draftVersion?: number; unsaved?: boolean }
/** target is field:<name>, block:<uuid>, annotation:<uuid>; path is relative to that target. */
export interface PlanChange { target: string; path: string[]; beforeExists: boolean; afterExists: boolean; before: unknown; after: unknown }
export interface PlanConflict { target: string; path: string[]; expected: unknown; current: unknown; proposed: unknown }
export interface PlanRevision { id: string; planId: string; baseVersion: number; version: number; actor: PlanActor; operationId: string; action: "create" | "apply" | "restore" | "undo"; sourceRevisionId: string | null; contributions?: DraftContribution[]; diff: PlanChange[]; conflicts: PlanConflict[]; createdAt: string }
export interface PlanUpdateResult { plan: ShootPlan; revision: PlanRevision; diff: PlanChange[]; conflicts: PlanConflict[] }

export interface PlanAsset { id: string; mimeType: "image/jpeg" | "image/png" | "image/webp"; size: number; width: number; height: number; status: "ready"; metadata: z.infer<typeof assetMetadataSchema>; createdAt: string }

export const draftIdentitySchema = writeIdentitySchema.extend({ baseDraftVersion: z.number().int().positive() }).strict();
export const draftResolutionSchema=z.strictObject({target:z.string().max(100),path:z.array(z.string().max(100).refine(v=>!["__proto__","prototype","constructor"].includes(v))).max(8),choice:z.enum(["current","proposal"])});
export const stashPlanDraftSchema = draftIdentitySchema.extend({ content: planDraftContentSchema, resolutions:z.array(draftResolutionSchema).max(10000).optional() }).strict();
export const createPlanDraftSchema = writeIdentitySchema.extend({ id:z.uuid(),plan:planDraftContentSchema.default(()=>planDraftContentSchema.parse({})) }).strict().refine(v=>v.baseVersion===0);
export const reviseDraftSchema = draftIdentitySchema.extend({ action: z.enum(["restore", "undo"]), revisionId: z.uuid() }).strict();
export interface DraftContribution { actor: "user" | "agent"; changes: PlanChange[]; snapshotId?: string; configVersion?: number; operationId: string; action?:"restore"|"undo"; sourceRevisionId?:string }
export interface PlanDraft { baseContent?:PlanContent; conflicts?:PlanConflict[]; plan: ShootPlan; saved: ShootPlan; baseVersion: number; draftVersion: number; contributions: DraftContribution[]; updatedAt: string }
export interface DraftUpdateResult extends PlanDraft {  diff: PlanChange[]; conflicts: PlanConflict[] }
export interface PlanCommitResult extends PlanDraft { revision: PlanRevision | null; diff: PlanChange[]; conflicts: PlanConflict[]; created: boolean }
export interface PlanDraftSnapshot { id: string; planId: string; baseVersion: number; draftVersion: number; content: PlanContent; contributions: DraftContribution[] }

export interface DraftResolution { target:string; path:string[]; choice:"current"|"proposal" }
