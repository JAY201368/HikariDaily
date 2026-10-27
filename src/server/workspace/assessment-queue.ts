import "server-only";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { PlanContent } from "../../domain/workspace/plans";
import type { AssessmentJob, AssessmentTrigger } from "../../domain/workspace/assessments";
import { transaction, withOwnerLock } from "./db";
import { assessmentModel } from "./assessment-lifecycle";
import { WorkspaceError } from "./errors";
export const ASSESSMENT_MAX_ATTEMPTS = 3;
export const ASSESSMENT_LEASE_SECONDS = 45;
export const ASSESSMENT_RUN_MS = 65000;
export interface JobPayload { ownerId: string; planId: string; generation: number; planVersion: number; configVersion: number; trigger: AssessmentTrigger }
export interface LeasedJob { id: string; owner_id: string; plan_id: string; payload: JobPayload; lease_token: string; attempts: number; reason: string; due_at: Date; lease_until: Date; status: string; last_error: AssessmentJob["error"]; created_at: Date; updated_at: Date }
export const jobView = (j: LeasedJob): AssessmentJob => ({ ...j.payload, id: j.id, planId: j.plan_id, reason: j.reason, status: j.status as AssessmentJob["status"], dueAt: j.due_at.toISOString(), attempts: j.attempts, leaseUntil: j.lease_until?.toISOString() ?? null, error: j.last_error, createdAt: j.created_at.toISOString(), updatedAt: j.updated_at.toISOString() });
/** Caller holds owner before looking at the job. Recheck on execution, heartbeat, dispatch and commit. */
export async function assertAssessmentLease(client: PoolClient, job: LeasedJob) {
  if (job.payload?.ownerId !== job.owner_id || job.payload?.planId !== job.plan_id || !["automatic", "supplement", "manual"].includes(job.payload?.trigger)) throw new WorkspaceError("ASSESSMENT_SUPERSEDED", 409, "此评估任务已失效");
  const live = (await client.query("SELECT * FROM jobs WHERE owner_id=$1 AND id=$2 AND status='running' AND lease_token=$3 AND lease_until>clock_timestamp() FOR UPDATE", [job.owner_id, job.id, job.lease_token])).rows[0];
  if (!live) throw new WorkspaceError("ASSESSMENT_SUPERSEDED", 409, "此评估任务已失效");
  const plan = (await client.query("SELECT * FROM plans WHERE owner_id=$1 AND id=$2", [job.owner_id, job.plan_id])).rows[0];
  const model = await assessmentModel(client, job.owner_id);
  if (!plan || plan.version !== job.payload.planVersion || plan.generation !== job.payload.generation || model.version !== job.payload.configVersion || !model.textAvailable || ["completed", "cancelled", "archived"].includes(plan.data.status) || (job.payload.trigger !== "manual" && !plan.data.assessmentEnabled)) throw new WorkspaceError("ASSESSMENT_SUPERSEDED", 409, "此评估任务已失效");
  if (job.payload.trigger !== "manual" && Date.parse(plan.data.departureAt) <= Date.now()) throw new WorkspaceError("ASSESSMENT_MISSED", 409, "出发时间已过，自动评估已错过");
  return plan as { id: string; version: number; generation: number; data: PlanContent; created_at: Date; updated_at: Date };
}
/** Account locks FIRST; selecting a job FOR UPDATE before its owner would deadlock plan/config writes. */
async function claimCandidate(only?: { ownerId: string; jobId: string }): Promise<LeasedJob | null | undefined> {
  return transaction(async client => {
    const owner = (await client.query(`SELECT a.id FROM accounts a WHERE ($1::uuid IS NULL OR a.id=$1) AND EXISTS(SELECT 1 FROM jobs j WHERE j.owner_id=a.id AND j.kind='assessment' AND ($2::uuid IS NULL OR j.id=$2) AND ((j.status IN ('pending','retry') AND j.due_at<=now()) OR (j.status='running' AND j.lease_until<=now()))) ORDER BY a.id FOR UPDATE OF a SKIP LOCKED LIMIT 1`, [only?.ownerId ?? null, only?.jobId ?? null])).rows[0];
    if (!owner) return null;
    const job = (await client.query(`SELECT * FROM jobs WHERE owner_id=$1 AND kind='assessment' AND ($2::uuid IS NULL OR id=$2) AND ((status IN ('pending','retry') AND due_at<=now()) OR (status='running' AND lease_until<=now())) ORDER BY due_at,id FOR UPDATE SKIP LOCKED LIMIT 1`, [owner.id, only?.jobId ?? null])).rows[0] as LeasedJob | undefined;
    if (!job) return null;
    if (job.attempts >= ASSESSMENT_MAX_ATTEMPTS) { await client.query("UPDATE jobs SET status='failed',lease_token=NULL,lease_until=NULL,last_error=$3,updated_at=now() WHERE owner_id=$1 AND id=$2", [owner.id, job.id, { code: "ASSESSMENT_INTERRUPTED", message: "评估执行中断，已达到重试次数" }]); return undefined; }
    const token = randomUUID();
    const claimed = (await client.query("UPDATE jobs SET status='running',attempts=attempts+1,lease_token=$3,lease_until=clock_timestamp()+make_interval(secs=>$4),updated_at=now() WHERE owner_id=$1 AND id=$2 RETURNING *", [owner.id, job.id, token, ASSESSMENT_LEASE_SECONDS])).rows[0] as LeasedJob;
    try { await assertAssessmentLease(client, claimed); }
    catch (error) { await client.query("UPDATE jobs SET status=$3,lease_token=NULL,lease_until=NULL,last_error=$4,updated_at=now() WHERE owner_id=$1 AND id=$2", [owner.id, job.id, error instanceof WorkspaceError && error.code === "ASSESSMENT_MISSED" ? "missed" : "cancelled", { code: error instanceof WorkspaceError ? error.code : "ASSESSMENT_SUPERSEDED", message: error instanceof WorkspaceError ? error.message : "此评估任务已失效" }]); return undefined; }
    return claimed;
  });
}
/** Drain retired rows in separate short owner transactions so stale jobs cannot hide due work. */
export async function claimAssessmentJob(only?: { ownerId: string; jobId: string }): Promise<LeasedJob | null> {
  const deadline = Date.now() + 5000;
  for (let skipped = 0; skipped < 250 && Date.now() < deadline; skipped++) {
    const candidate = await claimCandidate(only);
    if (candidate !== undefined) return candidate;
    if (only) return null;
  }
  return null;
}
export async function heartbeatAssessment(job: LeasedJob) {
  return withOwnerLock(job.owner_id, async client => { await assertAssessmentLease(client, job); await client.query("UPDATE jobs SET lease_until=clock_timestamp()+make_interval(secs=>$4),updated_at=now() WHERE owner_id=$1 AND id=$2 AND lease_token=$3", [job.owner_id, job.id, job.lease_token, ASSESSMENT_LEASE_SECONDS]); });
}
export function sanitizedAssessmentError(error: unknown) {
  // WorkspaceError messages are authored sanitized boundary errors, never upstream response text.
  return error instanceof WorkspaceError ? { code: error.code, message: error.message } : { code: "ASSESSMENT_EXECUTION_FAILED", message: "评估执行失败，请稍后重试" };
}
export async function failAssessment(job: LeasedJob, error: unknown) {
  const failure = sanitizedAssessmentError(error);
  await withOwnerLock(job.owner_id, async client => {
    const live = (await client.query("SELECT * FROM jobs WHERE owner_id=$1 AND id=$2 AND lease_token=$3 AND status='running' AND lease_until>clock_timestamp() FOR UPDATE", [job.owner_id, job.id, job.lease_token])).rows[0]; if (!live) return;
    let status = job.attempts < ASSESSMENT_MAX_ATTEMPTS ? "retry" : "failed";
    try { await assertAssessmentLease(client, job); } catch (e) { status = e instanceof WorkspaceError && e.code === "ASSESSMENT_MISSED" ? "missed" : "cancelled"; }
    await client.query("UPDATE jobs SET status=$4,last_error=$5,due_at=CASE WHEN $4='retry' THEN now()+make_interval(secs=>$6) ELSE due_at END,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE owner_id=$1 AND id=$2 AND lease_token=$3", [job.owner_id, job.id, job.lease_token, status, failure, 30 * 2 ** (job.attempts - 1)]);
  });
}
