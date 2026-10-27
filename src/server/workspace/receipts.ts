import "server-only";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { WorkspaceError } from "./errors";
function canonical(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
    if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(",")}}`;
    return JSON.stringify(value) ?? "null";
}
export const requestHash = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");
/** Must be called only after lockOwner, in the same transaction as the mutation. */
export async function findReceipt<T>(client: PoolClient, ownerId: string, operationId: string, kind: string, resourceId: string, hash: string): Promise<T | undefined> {
    const row = (await client.query("SELECT kind,resource_id,request_hash,result,revoked FROM receipts WHERE owner_id=$1 AND operation_id=$2", [ownerId, operationId])).rows[0];
    if (!row) return undefined;
    if (row.kind !== kind || row.resource_id !== resourceId || row.request_hash !== hash) throw new WorkspaceError("OPERATION_REUSED", 409, "操作编号已用于其他内容");
    if (row.revoked) throw new WorkspaceError("OPERATION_EXPIRED", 409, "操作对应的内容已删除");
    return row.result as T;
}
export async function saveReceipt(client: PoolClient, ownerId: string, operationId: string, kind: string, resourceId: string, hash: string, result: unknown, planId: string | null = null) {
    await client.query("INSERT INTO receipts(owner_id,operation_id,kind,resource_id,request_hash,result,plan_id) VALUES($1,$2,$3,$4,$5,$6,$7)", [ownerId, operationId, kind, resourceId, hash, JSON.stringify(result), planId]);
}

/** Caller holds the owner lock in the source deletion transaction. Retain identity, erase private result. */
export async function revokeResourceReceipts(client: PoolClient, ownerId: string, kind: string, resourceId: string) {
    await client.query("UPDATE receipts SET result='{}',revoked=true WHERE owner_id=$1 AND kind=$2 AND resource_id=$3", [ownerId, kind, resourceId]);
}
