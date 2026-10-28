import { z } from "zod";
import type { PlanContent } from "./plans";
import type { TargetFacts } from "./target-facts";
import type { KnowledgeEvidence } from "./knowledge";
import type { LibraryEntry } from "./library";
export const assessmentConclusions = ["feasible", "adjust", "unfavorable", "insufficient"] as const;
export type AssessmentConclusion = typeof assessmentConclusions[number];
export type AssessmentTrigger = "automatic" | "supplement" | "manual";
export type AssessmentPrerequisite = "LOCATION_UNRESOLVED" | "DEPARTURE_REQUIRED" | "DEPARTURE_PASSED" | "SHOOT_WINDOW_REQUIRED" | "INVALID_INTERVAL" | "DEPARTURE_AFTER_SHOOT_START" | "SHOOT_WINDOW_PASSED" | "SPAN_TOO_LARGE" | "LEAD_REQUIRED" | "MODEL_NOT_CONFIGURED" | "TEXT_CAPABILITY_REQUIRED" | "PLAN_CLOSED";
export function assessmentPrerequisites(plan: PlanContent, model: { configured: boolean; textAvailable: boolean }, now = Date.now(), manual = false): AssessmentPrerequisite[] {
  const errors: AssessmentPrerequisite[] = [];
  if (!plan.location || plan.location.latitude === null || plan.location.longitude === null) errors.push("LOCATION_UNRESOLVED");
  if (!manual && !plan.departureAt) errors.push("DEPARTURE_REQUIRED");
  else if (!manual && Date.parse(plan.departureAt!) <= now) errors.push("DEPARTURE_PASSED");
  if (!plan.shootStart || !plan.shootEnd) errors.push("SHOOT_WINDOW_REQUIRED");
  else {
    const start = Date.parse(plan.shootStart), end = Date.parse(plan.shootEnd);
    if (end <= start) errors.push("INVALID_INTERVAL");
    if (!manual && end <= now) errors.push("SHOOT_WINDOW_PASSED");
    if (!manual && plan.departureAt && Date.parse(plan.departureAt) > start) errors.push("DEPARTURE_AFTER_SHOOT_START");
    if (end > start && Math.floor((end - 1 + 28800000) / 86400000) - Math.floor((start + 28800000) / 86400000) + 1 > 7) errors.push("SPAN_TOO_LARGE");
  }
  if (!manual && (!plan.assessmentLeadMinutes || plan.assessmentLeadMinutes < 1 || plan.assessmentLeadMinutes > 10080)) errors.push("LEAD_REQUIRED");
  if (!model.configured) errors.push("MODEL_NOT_CONFIGURED");
  else if (!model.textAvailable) errors.push("TEXT_CAPABILITY_REQUIRED");
  if (["completed", "cancelled", "archived"].includes(plan.status)) errors.push("PLAN_CLOSED");
  return errors;
}
export const manualAssessmentSchema = z.strictObject({ baseVersion: z.number().int().nonnegative(), operationId: z.uuid() });
export const markNotificationSchema = z.strictObject({ id: z.uuid(), read: z.boolean() });
export const assessmentOutputSchema = z.strictObject({
  conclusion: z.enum(assessmentConclusions), reasons: z.array(z.string().min(1).max(1000)).min(1).max(8),
  adjustments: z.array(z.string().min(1).max(1500)).max(8),
  knowledge: z.array(z.strictObject({ sourceId: z.string(), chunkId: z.string(), version: z.number().int().positive() })).max(8),
  private: z.array(z.strictObject({ kind: z.enum(["memory", "place", "spot"]), id: z.uuid(), version: z.number().int().positive() })).max(8),
});
export type AssessmentOutput = z.infer<typeof assessmentOutputSchema>;
export interface Assessment {
  id: string; version: number; planId: string; planVersion: number; generation: number; jobId: string;
  trigger: AssessmentTrigger; triggerReason: string; timing: "pre-departure" | "post-departure" | "departure-unknown";
  schedule: { dueAt: string; startedAt: string; late: boolean; lateByMs: number };
  conclusion: AssessmentConclusion; reasons: string[]; adjustments: string[];
  changeFromLast: { assessmentId: string; conclusion: AssessmentConclusion; changed: boolean } | null;
  guards: { code: string; message: string }[];
  facts: TargetFacts; evidence: { knowledge: KnowledgeEvidence[]; private: LibraryEntry[] };
  metadata: { configVersion: number; model: string; promptVersion: string; rulesVersion: string; factsVersion: string; generatedAt: string; metrics: { durationMs: number; usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } } };
}
export interface AssessmentJob {
  id: string; planId: string; generation: number; planVersion: number; configVersion: number; trigger: AssessmentTrigger; reason: string;
  status: "pending" | "running" | "retry" | "completed" | "failed" | "cancelled" | "missed";
  dueAt: string; attempts: number; leaseUntil: string | null; error: { code: string; message: string } | null; createdAt: string; updatedAt: string;
}
export interface AssessmentNotification { id: string; planId: string; assessmentId: string; conclusion: AssessmentConclusion; trigger: AssessmentTrigger; readAt: string | null; createdAt: string }

export const assessmentPageSchema = z.strictObject({ limit: z.coerce.number().int().min(1).max(100).default(100), assessmentBeforeId: z.uuid().optional(), jobBeforeId: z.uuid().optional() });
export interface AssessmentList { configVersion: number | null; planVersion: number; generation: number; enabled: boolean; effectiveEnabled: boolean; prerequisites: AssessmentPrerequisite[]; jobs: AssessmentJob[]; assessments: Assessment[]; unreadCount: number; page: { limit: number; nextAssessmentBeforeId: string | null; nextJobBeforeId: string | null } }
