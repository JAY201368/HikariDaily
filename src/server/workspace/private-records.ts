import "server-only";
import type { PoolClient } from "pg";
import type { LibraryEntry, LibraryKind, Feedback, FeedbackContent } from "../../domain/workspace/library";
import { WorkspaceError } from "./errors";
import { notFound } from "./plans";
import { replaceRecordAssetReferences } from "./assets";

export interface PrivateRow { id: string; kind: string; version: number; data: Record<string, unknown>; plan_id: string | null; created_at: Date; updated_at: Date }
export type LibraryData = Pick<LibraryEntry, "content" | "status" | "origin" | "evidence" | "mergedInto" | "mergedSources" | "ownPhotos" | "ownEvidence" | "generation">;
export const feedbackView = (r: PrivateRow): Feedback => ({ ...r.data as FeedbackContent, id: r.id, version: r.version, planId: r.plan_id!, createdAt: r.created_at.toISOString(), updatedAt: r.updated_at.toISOString() });
export const libraryView = (r: PrivateRow): LibraryEntry => ({ ...r.data as LibraryData, id: r.id, version: r.version, planId: r.plan_id, createdAt: r.created_at.toISOString(), updatedAt: r.updated_at.toISOString() });
export async function privateRow(client: Pick<PoolClient, "query">, ownerId: string, kind: string, id: string): Promise<PrivateRow> {
  const r = (await client.query("SELECT * FROM records WHERE owner_id=$1 AND kind=$2 AND id=$3", [ownerId, kind, id])).rows[0];
  if (!r) throw notFound(); return r;
}
export function checkPrivateVersion(row: PrivateRow, version: number, pending: unknown) {
  if (row.version !== version) throw new WorkspaceError("VERSION_CONFLICT", 409, "资料已有更新，请合并待保存内容", { currentVersion: row.version, pending });
}
/** Same owner transaction; delete triggers recursively erase derived history, references and private receipts. */
export async function retractDependents(client: PoolClient, ownerId: string, kind: string, id: string) {
  await client.query("SELECT retract_private_dependents($1,$2,$3)", [ownerId, kind, id]);
}
export async function revokePrivateReceipts(client: PoolClient, ownerId: string, id: string) {
  await client.query("UPDATE receipts SET result='{}',revoked=true WHERE owner_id=$1 AND resource_id=$2 AND (kind LIKE 'feedback:%' OR kind LIKE 'library:%')", [ownerId, id]);
}
export async function replacePrivatePhotos(client: PoolClient, ownerId: string, kind: string, id: string, photos: string[]) {
  const old = (await client.query("SELECT asset_id FROM record_asset_refs WHERE owner_id=$1 AND kind=$2 AND resource_id=$3", [ownerId, kind, id])).rows.map(r => r.asset_id as string);
  await replaceRecordAssetReferences(client, ownerId, kind, id, photos);
  const removed = old.filter(p => !photos.includes(p));
  if (removed.length) await client.query(`WITH deleted AS (DELETE FROM assets a WHERE a.owner_id=$1 AND a.id=ANY($2::uuid[])
    AND NOT EXISTS(SELECT 1 FROM plan_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id) AND NOT EXISTS(SELECT 1 FROM plan_draft_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id) AND NOT EXISTS(SELECT 1 FROM plan_snapshot_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id)
    AND NOT EXISTS(SELECT 1 FROM record_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id) RETURNING id)
    UPDATE receipts SET result='{}',revoked=true WHERE owner_id=$1 AND kind LIKE 'asset:%' AND resource_id IN (SELECT id FROM deleted)`, [ownerId, removed]);
}
export async function writeLibrary(client: PoolClient, ownerId: string, kind: LibraryKind, id: string, version: number, data: LibraryData, planId: string | null): Promise<LibraryEntry> {
  const r = (await client.query(`INSERT INTO records(owner_id,kind,id,version,data,plan_id) VALUES($1,$2,$3,$4,$5,$6)
    ON CONFLICT(owner_id,kind,id) DO UPDATE SET version=$4,data=$5,updated_at=now() RETURNING *`, [ownerId, kind, id, version, JSON.stringify(data), planId])).rows[0];
  await client.query("INSERT INTO library_versions(owner_id,kind,resource_id,version,data) VALUES($1,$2,$3,$4,$5)", [ownerId, kind, id, version, JSON.stringify(data)]);
  const history = (await client.query("SELECT data FROM library_versions WHERE owner_id=$1 AND kind=$2 AND resource_id=$3", [ownerId, kind, id])).rows;
  await replacePrivatePhotos(client, ownerId, kind, id, [...new Set(history.flatMap(r => (r.data as LibraryData).content.photos))]);
  return libraryView(r);
}
