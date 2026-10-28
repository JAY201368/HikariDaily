import "server-only";
import { randomUUID } from "node:crypto";
import type { PoolClient, QueryResult } from "pg";
import { z } from "zod";
import { applyPlanInputSchema, createPlanInputSchema, revisionInputSchema, writeIdentitySchema, type PlanActor, type PlanContent, type PlanRevision, type PlanUpdateResult, type ShootPlan } from "../../domain/workspace/plans";
import { assertConfigVersion } from "./config";
import { schedulePlanAssessment, validateAssessmentEnabled } from "./assessment-lifecycle";
import { query, withOwnerLock } from "./db";
import { invalid, WorkspaceError } from "./errors";
import { diffPlan, operatePlan, protectLocked, undoPlan, validateContent } from "./plan-operations";
import { findReceipt, requestHash, saveReceipt } from "./receipts";

export const notFound = () => new WorkspaceError("NOT_FOUND", 404, "内容不存在");
export function parse<T>(schema: z.ZodType<T>, input: unknown): T { const result = schema.safeParse(input); if (!result.success) throw invalid(); return result.data; }
export function parseId(id: string): string { return parse(z.uuid(), id); }
export interface PlanRow { id: string; version: number; generation: number; data: PlanContent; created_at: Date; updated_at: Date }
export const view = (row: PlanRow): ShootPlan => ({ ...row.data, id: row.id, version: row.version, generation: row.generation, createdAt: row.created_at.toISOString(), updatedAt: row.updated_at.toISOString() });
export async function planRow(client: { query(sql: string, values: unknown[]): Promise<QueryResult> }, ownerId: string, id: string): Promise<PlanRow> {
    const row = (await client.query("SELECT * FROM plans WHERE owner_id=$1 AND id=$2", [ownerId, id])).rows[0];
    if (!row) throw notFound(); return row;
}
export async function getPlan(ownerId: string, id: string) { return view(await planRow({ query }, ownerId, parseId(id))); }
export async function listPlans(ownerId: string, input: { search?: string; status?: string; limit?: number; offset?: number } = {}) {
    const filter = parse(z.object({ search: z.string().max(200).default(""), status: z.enum(["draft", "scheduled", "completed", "cancelled", "archived"]).optional(), limit: z.number().int().min(1).max(100).default(50), offset: z.number().int().min(0).max(100000).default(0) }).strict(), input);
    const result = await query<PlanRow & { unread_count: number; draft_content?: PlanContent; draft_version?: number }>("SELECT p.*, d.content AS draft_content, d.draft_version, (SELECT count(*)::int FROM notifications n WHERE n.owner_id=p.owner_id AND n.plan_id=p.id AND n.read_at IS NULL) AS unread_count FROM plans p LEFT JOIN plan_drafts d ON d.owner_id=p.owner_id AND d.plan_id=p.id WHERE p.owner_id=$1 AND ($2='' OR strpos(lower(coalesce(d.content,p.data)::text),lower($2))>0) AND ($3::text IS NULL OR coalesce(d.content,p.data)->>'status'=$3) ORDER BY coalesce(d.updated_at,p.updated_at) DESC,p.id LIMIT $4 OFFSET $5", [ownerId, filter.search, filter.status ?? null, filter.limit, filter.offset]);
    return result.rows.map(row => ({ ...view(row), ...(row.draft_content ?? {}), draftVersion: row.draft_version, unsaved: row.version===0 || !!row.draft_content && diffPlan(row.data,row.draft_content).length>0, unreadAssessmentCount: row.unread_count }));
}
function checkVersion(plan: PlanRow, baseVersion: number, pending: unknown) {
    if (plan.version !== baseVersion) throw new WorkspaceError("VERSION_CONFLICT", 409, "计划已有更新，请合并待保存内容", { currentVersion: plan.version, plan: view(plan), pending });
}
export function assetIds(content: PlanContent): string[] { return [...new Set([...content.blocks.flatMap(b => b.assetId ? [b.assetId] : []), ...content.annotations.map(a => a.assetId)])]; }
export async function checkReferences(client: PoolClient, ownerId: string, content: PlanContent, before?: PlanContent) {
    const ids = assetIds(content);
    if (ids.length && (await client.query("SELECT id FROM assets WHERE owner_id=$1 AND id=ANY($2::uuid[])", [ownerId, ids])).rowCount !== ids.length) throw notFound();
    // Personal places/spots are records, never cross-owner opaque IDs. T04 owns their contents.
    for (const [kind, id] of [["place", content.location?.placeId], ["spot", content.location?.spotId]] as const) {
        const previous = kind === "place" ? before?.location?.placeId : before?.location?.spotId;
        if (id && id !== previous && !(await client.query("SELECT 1 FROM records WHERE owner_id=$1 AND kind=$2 AND id=$3 AND data->>'status'='adopted'", [ownerId, kind, id])).rowCount) throw notFound();
    }
}
/** Trusted service context only. Agent tools/HTTP bodies must never choose this authorization. */
export type PlanWriteContext = { actor?: "user" } | { actor: "agent"; configVersion: number; acceptedLockedBlockIds?: readonly string[] };
export async function commitRevision(client: PoolClient, ownerId: string, id: string, before: PlanRow | null, next: PlanContent, identity: { baseVersion: number; operationId: string }, action: PlanRevision["action"], sourceRevisionId: string | null, conflicts: PlanRevision["conflicts"], context: PlanWriteContext, restoringIntent = false): Promise<PlanUpdateResult> {
    const actor: PlanActor = context.actor ?? "user";
    if (context.actor === "agent") {
        if (before) protectLocked(before.data, next, context.acceptedLockedBlockIds);
        await assertConfigVersion(client, ownerId, context.configVersion);
    }
    await validateAssessmentEnabled(client, ownerId, next, before?.data, action === "restore" || action === "undo" || restoringIntent);
    await checkReferences(client, ownerId, next, before?.data);
    const version = (before?.version ?? 0) + 1;
    const changed = diffPlan(before?.data ?? null, next);
    const row = before
        ? (await client.query("UPDATE plans SET version=$3,generation=generation+1,data=$4,updated_at=now() WHERE owner_id=$1 AND id=$2 AND version=$5 RETURNING *", [ownerId, id, version, JSON.stringify(next), identity.baseVersion])).rows[0]
        : (await client.query("INSERT INTO plans(owner_id,id,version,data) VALUES($1,$2,$3,$4) RETURNING *", [ownerId, id, version, JSON.stringify(next)])).rows[0];
    if (!row) throw new WorkspaceError("VERSION_CONFLICT", 409, "计划已有更新");
    const revision: PlanRevision = { id: randomUUID(), planId: id, baseVersion: identity.baseVersion, version, actor, operationId: identity.operationId, action, sourceRevisionId, diff: changed, conflicts, createdAt: row.updated_at.toISOString() };
    await client.query("INSERT INTO plan_revisions(owner_id,plan_id,id,version,base_version,operation_id,actor,action,source_revision_id,before_data,data,diff,conflicts) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)", [ownerId, id, revision.id, version, identity.baseVersion, identity.operationId, actor, action, sourceRevisionId, before ? JSON.stringify(before.data) : null, JSON.stringify(next), JSON.stringify(changed), JSON.stringify(conflicts)]);
    for (const asset of assetIds(next)) await client.query("INSERT INTO plan_asset_refs(owner_id,plan_id,version,asset_id) VALUES($1,$2,$3,$4)", [ownerId, id, version, asset]);
    await schedulePlanAssessment(client, ownerId, row, before?.version ? "plan-revised" : "plan-created");
    if(before) await client.query("UPDATE plan_drafts SET base_version=$3,content=$4,draft_version=draft_version+1,contributions='[]',updated_at=now() WHERE owner_id=$1 AND plan_id=$2 AND content=$5::jsonb",[ownerId,id,version,JSON.stringify(next),JSON.stringify(before.data)]);
    // assertConfigVersion is in this same owner transaction; config mutations cannot interleave.
    if (context.actor === "agent") await assertConfigVersion(client, ownerId, context.configVersion);
    return { plan: view(row), revision, diff: changed, conflicts };
}
export async function createPlan(ownerId: string, raw: unknown): Promise<PlanUpdateResult> {
    const input = parse(createPlanInputSchema, raw), hash = requestHash(input);
    return withOwnerLock(ownerId, async client => {
        const replay = await findReceipt<PlanUpdateResult>(client, ownerId, input.operationId, "plan:create", input.id, hash); if (replay) return replay;
        if ((await client.query("SELECT 1 FROM plans WHERE owner_id=$1 AND id=$2", [ownerId, input.id])).rowCount) throw new WorkspaceError("VERSION_CONFLICT", 409, "计划编号已存在");
        const result = await commitRevision(client, ownerId, input.id, null, validateContent(input.plan), input, "create", null, [], {});
        await saveReceipt(client, ownerId, input.operationId, "plan:create", input.id, hash, result, input.id); return result;
    });
}
export async function applyPlanOperations(ownerId: string, id: string, raw: unknown, context: PlanWriteContext = {}): Promise<PlanUpdateResult> {
    parseId(id); const input = parse(applyPlanInputSchema, raw);
    return withOwnerLock(ownerId, client => applyPlanOperationsInTransaction(client, ownerId, id, input, context));
}
/** Trusted services only: caller already holds the owner lock in this transaction. */
export async function applyPlanOperationsInTransaction(client: PoolClient, ownerId: string, id: string, raw: unknown, context: PlanWriteContext = {}): Promise<PlanUpdateResult> {
    parseId(id); const input = parse(applyPlanInputSchema, raw);
    const authorization = context.actor === "agent" ? { actor: "agent", configVersion: context.configVersion, acceptedLockedBlockIds: [...new Set(context.acceptedLockedBlockIds ?? [])].sort() } : { actor: "user" };
    const hash = requestHash({ input, context: authorization });
        if (context.actor === "agent") await assertConfigVersion(client, ownerId, context.configVersion);
        const replay = await findReceipt<PlanUpdateResult>(client, ownerId, input.operationId, "plan:apply", id, hash); if (replay) return replay;
        const before = await planRow(client, ownerId, id); checkVersion(before, input.baseVersion, input);
        const result = await commitRevision(client, ownerId, id, before, operatePlan(before.data, input.operations), input, "apply", null, [], context);
        await saveReceipt(client, ownerId, input.operationId, "plan:apply", id, hash, result, id); return result;
}
function revisionView(row: Record<string, unknown>): PlanRevision {
    return { id: row.id as string, planId: row.plan_id as string, baseVersion: row.base_version as number, version: row.version as number, actor: row.actor as PlanActor, operationId: row.operation_id as string, action: row.action as PlanRevision["action"], sourceRevisionId: row.source_revision_id as string | null, contributions:row.contributions as PlanRevision["contributions"], diff: row.diff as PlanRevision["diff"], conflicts: row.conflicts as PlanRevision["conflicts"], createdAt: (row.created_at as Date).toISOString() };
}
export async function listPlanRevisions(ownerId: string, id: string) {
    parseId(id); await getPlan(ownerId, id);
    return (await query("SELECT * FROM plan_revisions WHERE owner_id=$1 AND plan_id=$2 ORDER BY version DESC", [ownerId, id])).rows.map(row => ({ ...revisionView(row), content: row.data as PlanContent }));
}
export async function revisePlan(ownerId: string, id: string, raw: unknown): Promise<PlanUpdateResult> {
    parseId(id); const input = parse(revisionInputSchema, raw), hash = requestHash(input);
    return withOwnerLock(ownerId, async client => {
        const replay = await findReceipt<PlanUpdateResult>(client, ownerId, input.operationId, `plan:${input.action}`, id, hash); if (replay) return replay;
        const before = await planRow(client, ownerId, id); checkVersion(before, input.baseVersion, input);
        const revision = (await client.query("SELECT * FROM plan_revisions WHERE owner_id=$1 AND plan_id=$2 AND id=$3", [ownerId, id, input.revisionId])).rows[0]; if (!revision) throw notFound();
        if (input.action === "undo" && revision.action === "create") throw invalid();
        const next = input.action === "restore" ? { content: validateContent(revision.data), conflicts: [] } : undoPlan(before.data, revision.diff);
        const result = await commitRevision(client, ownerId, id, before, next.content, input, input.action, input.revisionId, next.conflicts, {});
        await saveReceipt(client, ownerId, input.operationId, `plan:${input.action}`, id, hash, result, id); return result;
    });
}
export async function deletePlan(ownerId: string, id: string, raw: unknown) {
    parseId(id); const input = parse(writeIdentitySchema, raw), hash = requestHash(input);
    return withOwnerLock(ownerId, async client => {
        const replay = await findReceipt<{ id: string; deleted: true }>(client, ownerId, input.operationId, "plan:delete", id, hash); if (replay) return replay;
        const before = await planRow(client, ownerId, id); checkVersion(before, input.baseVersion, input);
        const assets = (await client.query("SELECT asset_id FROM plan_asset_refs WHERE owner_id=$1 AND plan_id=$2 UNION SELECT asset_id FROM plan_draft_asset_refs WHERE owner_id=$1 AND plan_id=$2 UNION SELECT a.asset_id FROM plan_snapshot_asset_refs a JOIN plan_draft_snapshots s ON s.owner_id=a.owner_id AND s.id=a.snapshot_id WHERE s.owner_id=$1 AND s.plan_id=$2 UNION SELECT a.asset_id FROM record_asset_refs a JOIN records r ON r.owner_id=a.owner_id AND r.kind=a.kind AND r.id=a.resource_id WHERE r.owner_id=$1 AND r.plan_id=$2", [ownerId, id])).rows.map(row => row.asset_id);
        await client.query("DELETE FROM plans WHERE owner_id=$1 AND id=$2", [ownerId, id]);
        await client.query("UPDATE receipts SET result='{}',revoked=true WHERE owner_id=$1 AND resource_id=$2 AND kind LIKE 'plan:%'", [ownerId, id]);
        // Shared images survive; bytes exclusively attached to this deleted plan are removed immediately.
        if (assets.length) {
            const removed = await client.query("DELETE FROM assets a WHERE a.owner_id=$1 AND a.id=ANY($2::uuid[]) AND NOT EXISTS(SELECT 1 FROM plan_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id) AND NOT EXISTS(SELECT 1 FROM plan_draft_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id) AND NOT EXISTS(SELECT 1 FROM plan_snapshot_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id) AND NOT EXISTS(SELECT 1 FROM record_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id) RETURNING id", [ownerId, assets]);
            if (removed.rowCount) await client.query("UPDATE receipts SET result='{}',revoked=true WHERE owner_id=$1 AND kind LIKE 'asset:%' AND resource_id=ANY($2::uuid[])", [ownerId, removed.rows.map(row => row.id)]);
        }
        const result = { id, deleted: true as const }; await saveReceipt(client, ownerId, input.operationId, "plan:delete", id, hash, result); return result;
    });
}
