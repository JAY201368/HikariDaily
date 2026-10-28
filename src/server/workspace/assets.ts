import "server-only";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { z } from "zod";
import type { PoolClient } from "pg";
import { assetMetadataSchema, writeIdentitySchema, type PlanAsset } from "../../domain/workspace/plans";
import { withOwnerLock } from "./db";
import { invalid, WorkspaceError } from "./errors";
import { notFound, parse, parseId } from "./plans";
import { findReceipt, requestHash, saveReceipt } from "./receipts";
import { query } from "./db";
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_IMAGE_PIXELS = 40_000_000;
const types: Record<string, PlanAsset["mimeType"]> = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
const uploadSchema = writeIdentitySchema.extend({ id: z.uuid(), metadata: assetMetadataSchema.default(() => assetMetadataSchema.parse({})) }).strict().refine(v => v.baseVersion === 0);
const tooLarge = () => new WorkspaceError("IMAGE_TOO_LARGE", 413, "图片不能超过8MB或4000万像素");
export async function readImageBody(request: Request): Promise<Buffer> {
    const declared = Number(request.headers.get("content-length") ?? 0);
    if (!Number.isFinite(declared) || declared < 0) throw invalid();
    if (declared > MAX_IMAGE_BYTES) throw tooLarge();
    const reader = request.body?.getReader(); if (!reader) throw invalid();
    const chunks: Uint8Array[] = []; let size = 0;
    try {
        while (true) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength; if (size > MAX_IMAGE_BYTES) { await reader.cancel(); throw tooLarge(); } chunks.push(part.value); }
    } catch (error) { if (error instanceof WorkspaceError) throw error; throw invalid(); }
    if (!size) throw invalid(); return Buffer.concat(chunks);
}
export async function validateImage(bytes: Buffer, declaredMime: string) {
    if (!bytes.length) throw invalid(); if (bytes.length > MAX_IMAGE_BYTES) throw tooLarge();
    try {
        const decoder = sharp(bytes, { limitInputPixels: MAX_IMAGE_PIXELS, failOn: "warning", animated: true });
        const metadata = await decoder.metadata();
        if (!metadata.format || !types[metadata.format] || types[metadata.format] !== declaredMime || !metadata.width || !metadata.height || (metadata.pages ?? 1) !== 1 || metadata.width * metadata.height > MAX_IMAGE_PIXELS) throw invalid();
        // Metadata alone accepts truncated/corrupt images; force decoding every pixel, without rewriting stored bytes.
        await decoder.raw().toBuffer();
        return { mimeType: types[metadata.format], width: metadata.width, height: metadata.height };
    } catch (error) { if (error instanceof WorkspaceError) throw error; throw new WorkspaceError("INVALID_IMAGE", 422, "图片内容无法解码或超过像素限制"); }
}
function assetView(row: Record<string, unknown>): PlanAsset {
    const metadata = row.metadata as { caption: string; source: string; permission: string; width: number; height: number; size: number };
    return { id: row.id as string, mimeType: row.mime_type as PlanAsset["mimeType"], size: metadata.size, width: metadata.width, height: metadata.height, status: "ready", metadata: { caption: metadata.caption, source: metadata.source, permission: metadata.permission }, createdAt: (row.created_at as Date).toISOString() };
}
export async function uploadAsset(ownerId: string, raw: unknown, bytes: Buffer, mime: string): Promise<PlanAsset> {
    const input = parse(uploadSchema, raw), decoded = await validateImage(bytes, mime);
    const hash = requestHash({ input, mime, bytesHash: createHash("sha256").update(bytes).digest("hex") });
    return withOwnerLock(ownerId, async client => {
        const replay = await findReceipt<PlanAsset>(client, ownerId, input.operationId, "asset:upload", input.id, hash); if (replay) return replay;
        if ((await client.query("SELECT 1 FROM assets WHERE owner_id=$1 AND id=$2", [ownerId, input.id])).rowCount) throw new WorkspaceError("VERSION_CONFLICT", 409, "图片编号已存在");
        const row = (await client.query("INSERT INTO assets(owner_id,id,mime_type,bytes,metadata) VALUES($1,$2,$3,$4,$5) RETURNING id,mime_type,metadata,created_at", [ownerId, input.id, decoded.mimeType, bytes, JSON.stringify({ ...input.metadata, ...decoded, size: bytes.length })])).rows[0];
        const result = assetView(row); await saveReceipt(client, ownerId, input.operationId, "asset:upload", input.id, hash, result); return result;
    });
}
export async function getAsset(ownerId: string, id: string): Promise<{ asset: PlanAsset; bytes: Buffer }> {
    parseId(id); const row = (await query("SELECT * FROM assets WHERE owner_id=$1 AND id=$2", [ownerId, id])).rows[0]; if (!row) throw notFound();
    return { asset: assetView(row), bytes: row.bytes };
}
export async function deleteAsset(ownerId: string, id: string, raw: unknown) {
    parseId(id); const input = parse(writeIdentitySchema.refine(v => v.baseVersion === 0), raw), hash = requestHash(input);
    return withOwnerLock(ownerId, async client => {
        const replay = await findReceipt<{ id: string; deleted: true }>(client, ownerId, input.operationId, "asset:delete", id, hash); if (replay) return replay;
        if (!(await client.query("SELECT 1 FROM assets WHERE owner_id=$1 AND id=$2", [ownerId, id])).rowCount) throw notFound();
        if ((await client.query("SELECT 1 FROM plan_asset_refs WHERE owner_id=$1 AND asset_id=$2 UNION ALL SELECT 1 FROM record_asset_refs WHERE owner_id=$1 AND asset_id=$2 UNION ALL SELECT 1 FROM plan_draft_asset_refs WHERE owner_id=$1 AND asset_id=$2 UNION ALL SELECT 1 FROM plan_snapshot_asset_refs WHERE owner_id=$1 AND asset_id=$2 LIMIT 1", [ownerId, id])).rowCount) throw new WorkspaceError("ASSET_REFERENCED", 409, "图片仍由计划或历史版本引用");
        await client.query("DELETE FROM assets WHERE owner_id=$1 AND id=$2", [ownerId, id]);
        await client.query("UPDATE receipts SET result='{}',revoked=true WHERE owner_id=$1 AND resource_id=$2 AND kind LIKE 'asset:%'", [ownerId, id]);
        const result = { id, deleted: true as const }; await saveReceipt(client, ownerId, input.operationId, "asset:delete", id, hash, result); return result;
    });
}
/** Owner-scoped maintenance. Enumerators must call per owner; no unsafe global delete. */
export async function collectOrphanAssets(ownerId: string): Promise<string[]> {
    return withOwnerLock(ownerId, async client => {
        const rows = (await client.query("DELETE FROM assets a WHERE owner_id=$1 AND created_at<now()-interval '24 hours' AND NOT EXISTS(SELECT 1 FROM plan_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id) AND NOT EXISTS(SELECT 1 FROM plan_draft_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id) AND NOT EXISTS(SELECT 1 FROM plan_snapshot_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id) AND NOT EXISTS(SELECT 1 FROM record_asset_refs r WHERE r.owner_id=a.owner_id AND r.asset_id=a.id) RETURNING id", [ownerId])).rows;
        const ids = rows.map(row => row.id as string);
        if (ids.length) await client.query("UPDATE receipts SET result='{}',revoked=true WHERE owner_id=$1 AND kind LIKE 'asset:%' AND resource_id=ANY($2::uuid[])", [ownerId, ids]);
        return ids;
    });
}

/** Call inside the caller's owner-locked record transaction, after inserting/updating the record.
 * Replaces only this source's references. Source/account deletion cascades these rows.
 * T04 must use this for feedback/library images; do not hide asset IDs only inside JSON.
 */
export async function replaceRecordAssetReferences(client: PoolClient, ownerId: string, kind: string, resourceId: string, ids: readonly string[]) {
    parseId(resourceId); for (const id of ids) parseId(id);
    if (!(await client.query("SELECT 1 FROM records WHERE owner_id=$1 AND kind=$2 AND id=$3", [ownerId, kind, resourceId])).rowCount) throw notFound();
    const unique = [...new Set(ids)];
    if (unique.length && (await client.query("SELECT 1 FROM assets WHERE owner_id=$1 AND id=ANY($2::uuid[])", [ownerId, unique])).rowCount !== unique.length) throw notFound();
    await client.query("DELETE FROM record_asset_refs WHERE owner_id=$1 AND kind=$2 AND resource_id=$3", [ownerId, kind, resourceId]);
    for (const id of unique) await client.query("INSERT INTO record_asset_refs(owner_id,kind,resource_id,asset_id) VALUES($1,$2,$3,$4)", [ownerId, kind, resourceId, id]);
}
