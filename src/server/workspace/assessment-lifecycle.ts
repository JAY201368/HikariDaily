import "server-only";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { PlanContent } from "../../domain/workspace/plans";
import { assessmentPrerequisites, type AssessmentTrigger } from "../../domain/workspace/assessments";
import { WorkspaceError } from "./errors";
export interface SchedulePlan { id: string; version: number; generation: number; data: PlanContent }
export async function assessmentModel(client: PoolClient, ownerId: string) {
  const row = (await client.query("SELECT c.version,c.model,c.capabilities FROM model_configs c JOIN accounts a ON a.id=c.owner_id AND a.model_version=c.version WHERE c.owner_id=$1", [ownerId])).rows[0];
  return { configured: !!row, textAvailable: row?.capabilities?.text === "available", version: row?.version as number | undefined, model: row?.model as string | undefined };
}
export async function validateAssessmentEnabled(client: PoolClient, ownerId: string, plan: PlanContent, before?: PlanContent, restoring = false) {
  // Saved intent is personal data. Only a new explicit enable requires effective prerequisites.
  if (restoring || !plan.assessmentEnabled || before?.assessmentEnabled) return;
  const issues = assessmentPrerequisites(plan, await assessmentModel(client, ownerId));
  if (issues.length) throw new WorkspaceError("ASSESSMENT_PREREQUISITES", 422, "自动评估条件尚未齐全", { prerequisites: issues });
}
/** Pure database lifecycle: callers already hold owner FIRST. No config/model/plan service imports. */
export async function schedulePlanAssessment(client: PoolClient, ownerId: string, plan: SchedulePlan, reason: string) {
  await client.query("UPDATE jobs SET status='cancelled',lease_token=NULL,lease_until=NULL,updated_at=now() WHERE owner_id=$1 AND plan_id=$2 AND kind='assessment' AND status IN ('pending','running','retry')", [ownerId, plan.id]);
  if (plan.version===0 || !plan.data.assessmentEnabled) return;
  const model = await assessmentModel(client, ownerId);
  if (assessmentPrerequisites(plan.data, model).length) return;
  const prior = (await client.query("SELECT 1 FROM records WHERE owner_id=$1 AND plan_id=$2 AND kind='assessment' LIMIT 1", [ownerId, plan.id])).rowCount;
  const due = new Date(Date.parse(plan.data.departureAt!) - plan.data.assessmentLeadMinutes! * 60000);
  const enqueue = async (trigger: AssessmentTrigger, at: Date) => {
    const payload = { ownerId, planId: plan.id, generation: plan.generation, planVersion: plan.version, configVersion: model.version!, trigger };
    await client.query("INSERT INTO jobs(id,owner_id,plan_id,kind,identity,payload,due_at,reason) VALUES($1,$2,$3,'assessment',$4,$5,$6,$7) ON CONFLICT(owner_id,kind,identity) DO NOTHING", [randomUUID(), ownerId, plan.id, `${plan.id}:${plan.generation}:${trigger}`, JSON.stringify(payload), at, reason]);
  };
  if (prior) await enqueue("supplement", new Date());
  // A supplementary review must never consume the user's later pre-departure assessment.
  if (!prior || due.getTime() > Date.now()) await enqueue("automatic", due);
}
export async function refreshOwnerAssessments(client: PoolClient, ownerId: string, reason: string, advanceGeneration: boolean) {
  const rows = (await client.query(advanceGeneration ? "UPDATE plans SET generation=generation+1 WHERE owner_id=$1 RETURNING *" : "SELECT * FROM plans WHERE owner_id=$1", [ownerId])).rows as SchedulePlan[];
  for (const plan of rows) await schedulePlanAssessment(client, ownerId, plan, reason);
}
