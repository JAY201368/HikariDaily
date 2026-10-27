import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { randomBytes, randomUUID } from "node:crypto";
import sharp from "sharp";
import { Pool } from "pg";
import { planContentSchema, planBlockSchema, planAnnotationSchema, type PlanContent, type PlanOperation } from "../../src/domain/workspace/plans";
import { closeDatabase, query, withOwnerLock } from "../../src/server/workspace/db";
import { migrate } from "../../src/server/workspace/migrate";
import { register, tokenHash, deleteAccount } from "../../src/server/workspace/auth";
import { deleteModelConfig, putModelConfig } from "../../src/server/workspace/config";
import { applyPlanOperations, createPlan, deletePlan, getPlan, listPlanRevisions, listPlans, revisePlan } from "../../src/server/workspace/plans";
import { collectOrphanAssets, deleteAsset, getAsset, MAX_IMAGE_BYTES, readImageBody, uploadAsset, validateImage, replaceRecordAssetReferences } from "../../src/server/workspace/assets";
import { handleAssets, handlePlans } from "../../src/server/workspace/plan-routes";
import { diffPlan, undoPlan, protectLocked } from "../../src/server/workspace/plan-operations";
import { requestHash, saveReceipt, findReceipt, revokeResourceReceipts } from "../../src/server/workspace/receipts";
const testUrl = process.env.HIKARI_TEST_DATABASE_URL;
const database = testUrl ? describe : describe.skip;
const owners: string[] = [], limiterKeys: string[] = [];
const origin = "http://localhost:3000";
const identity = (baseVersion: number) => ({ baseVersion, operationId: randomUUID() });
const block = (text = "原文") => planBlockSchema.parse({ id: randomUUID(), section: "theme", type: "text", order: 0, layout: { x: 0, y: 0, width: 1 }, text });
const request = (path: string, method = "GET", body?: unknown, token?: string, extra: Record<string, string> = {}) => new Request(`${origin}${path}`, { method, headers: { origin, "content-type": "application/json", ...(token ? { cookie: `hikari_session=${token}` } : {}), ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
let png: Buffer;
async function account() { const result = await register({ username: `p_${randomUUID().replaceAll("-", "").slice(0, 20)}`, password: "plans-private-test-password" }); owners.push(result.account.id); return result; }
async function plan(ownerId: string, content: Partial<PlanContent> = {}) { return createPlan(ownerId, { ...identity(0), id: randomUUID(), plan: { title: "测试计划", ...content } }); }
async function image(ownerId: string, bytes = png, mime = "image/png") { const input = { ...identity(0), id: randomUUID(), metadata: { caption: "旁注", source: "本人", permission: "自有作品" } }; return { input, asset: await uploadAsset(ownerId, input, bytes, mime) }; }
const apply = (ownerId: string, id: string, version: number, operations: PlanOperation[]) => applyPlanOperations(ownerId, id, { ...identity(version), operations });
beforeAll(async () => { process.env.HIKARI_APP_ORIGIN = origin; process.env.HIKARI_CREDENTIAL_KEYS = JSON.stringify({ test: randomBytes(32).toString("base64") }); png = await sharp({ create: { width: 10, height: 8, channels: 3, background: "red" } }).png().toBuffer(); });
describe("plan schemas, image boundary and inverse", () => {
    it("defaults manual draft without a model and rejects invalid sections, geometry, times and arbitrary fields", () => {
        expect(planContentSchema.parse({})).toMatchObject({ status: "draft", timezone: "Asia/Shanghai", assessmentEnabled: false, departureAt: null });
        expect(planBlockSchema.safeParse({ ...block(), section: "unknown" }).success).toBe(false);
        expect(planBlockSchema.safeParse({ ...block(), layout: { x: .8, y: 0, width: .5 } }).success).toBe(false);
        expect(planAnnotationSchema.safeParse({ id: randomUUID(), assetId: randomUUID(), type: "rectangle", points: [{ x: 2, y: 0 }], text: "" }).success).toBe(false);
        expect(planContentSchema.safeParse({ shootStart: "2026-10-28T12:00:00+08:00", shootEnd: "2026-10-28T11:00:00+08:00" }).success).toBe(false);
    });
    it("hashes reordered JSON equally and distinguishes changed values", () => { expect(requestHash({ a: 1, b: { c: 2 } })).toBe(requestHash({ b: { c: 2 }, a: 1 })); expect(requestHash({ a: 2 })).not.toBe(requestHash({ a: 1 })); });
    it.each(["jpeg", "png", "webp"] as const)("actually decodes %s, preserves dimensions and checks claimed type", async format => {
        const bytes = await sharp(png)[format]().toBuffer(); const mime = format === "jpeg" ? "image/jpeg" : `image/${format}`;
        expect(await validateImage(bytes, mime)).toMatchObject({ width: 10, height: 8, mimeType: mime });
        await expect(validateImage(bytes, "image/gif")).rejects.toMatchObject({ status: 400 });
    });
    it("rejects malformed/truncated/oversized/pixel-bomb and animated image inputs", async () => {
        await expect(validateImage(Buffer.from("not an image"), "image/png")).rejects.toMatchObject({ status: 422 });
        await expect(validateImage(png.subarray(0, 40), "image/png")).rejects.toMatchObject({ status: 422 });
        await expect(validateImage(Buffer.alloc(MAX_IMAGE_BYTES + 1), "image/png")).rejects.toMatchObject({ status: 413 });
        const huge = await sharp({ create: { width: 8000, height: 5001, channels: 3, background: "white" } }).png().toBuffer();
        await expect(validateImage(huge, "image/png")).rejects.toMatchObject({ status: 422 });
        const animation = await sharp(Buffer.concat([Buffer.alloc(10 * 8 * 3, 0), Buffer.alloc(10 * 8 * 3, 255)]), { raw: { width: 10, height: 16, channels: 3, pageHeight: 8 } }).webp({ delay: [100, 100], loop: 0 }).toBuffer();
        await expect(validateImage(animation, "image/webp")).rejects.toMatchObject({ status: 400 });
        const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAAAAAAALAAAAAABAAEAAAIBRAA7", "base64");
        await expect(validateImage(gif, "image/gif")).rejects.toMatchObject({ status: 400 });
    });
    it("caps streamed bodies even without a length and rejects dishonest declared sizes", async () => {
        await expect(readImageBody(new Request(origin, { method: "POST", body: new Uint8Array(MAX_IMAGE_BYTES + 1) }))).rejects.toMatchObject({ status: 413 });
        await expect(readImageBody(new Request(origin, { method: "POST", headers: { "content-length": String(MAX_IMAGE_BYTES + 1) }, body: "small" }))).rejects.toMatchObject({ status: 413 });
        expect(await readImageBody(new Request(origin, { method: "POST", body: new Uint8Array(png) }))).toEqual(png);
    });
    it("protects annotations attached to locked image blocks until explicit service authorization", () => {
        const assetId = randomUUID(), b = { ...block(), type: "image" as const, assetId, locked: true };
        const note = planAnnotationSchema.parse({ id: randomUUID(), assetId, type: "note", points: [], text: "人工说明" });
        const before = planContentSchema.parse({ blocks: [b], annotations: [note] }), after = structuredClone(before); after.annotations[0].text = "Agent修改";
        expect(() => protectLocked(before, after)).toThrow(); expect(() => protectLocked(before, after, [b.id])).not.toThrow();
    });
    it("property inverse preserves later text/layout and does not resurrect removed blocks/annotations", () => {
        const b = block(); const before = planContentSchema.parse({ blocks: [b] });
        const after = structuredClone(before); after.blocks[0].text = "AI"; after.blocks[0].layout.y = 5; after.title = "AI标题";
        const current = structuredClone(after); current.blocks[0].text = "人工"; current.blocks[0].layout.x = .2; current.blocks[0].layout.width = .8;
        const undone = undoPlan(current, diffPlan(before, after));
        expect(undone.content.blocks[0]).toMatchObject({ text: "人工", layout: { x: .2, y: 0, width: .8 } }); expect(undone.content.title).toBe(before.title); expect(undone.conflicts).toHaveLength(1);
        const deleted = undoPlan({ ...after, blocks: [] }, diffPlan(before, after)); expect(deleted.content.blocks).toEqual([]); expect(deleted.conflicts.length).toBeGreaterThan(0);
    });
});
database("plans/assets real PostgreSQL", () => {
    beforeAll(async () => { process.env.HIKARI_DATABASE_URL = testUrl!; await migrate(); });
    afterAll(async () => {
        for (const owner of owners) { const row = (await query("SELECT username FROM accounts WHERE id=$1", [owner])).rows[0]; if (row) limiterKeys.push(tokenHash(`auth-user:register:${row.username}`)); limiterKeys.push(tokenHash(`plans:${owner}`), tokenHash(`assets:${owner}`)); await query("DELETE FROM accounts WHERE id=$1", [owner]); }
        if (limiterKeys.length) await query("DELETE FROM workspace_rate_limits WHERE key_hash=ANY($1::text[])", [limiterKeys]); await closeDatabase();
    });
    it("persists no-Key create/search/read/edit/status/archive across connections with stable blocks", async () => {
        const { account: a } = await account(); const b = block(); const created = await plan(a.id, { title: "雨后人像", blocks: [b], location: { name: null, latitude: null, longitude: null, placeId: null, spotId: null } });
        await closeDatabase(); expect((await getPlan(a.id, created.plan.id)).blocks).toEqual([b]); expect(await listPlans(a.id, { search: "雨后" })).toHaveLength(1);
        let version = 1; for (const status of ["scheduled", "completed", "cancelled", "archived"] as const) { const updated = await apply(a.id, created.plan.id, version++, [{ type: "set-field", field: "status", value: status }]); expect(updated.plan.status).toBe(status); expect(updated.plan.blocks).toEqual([b]); }
        expect(await listPlans(a.id, { status: "archived" })).toHaveLength(1); expect(await listPlans(a.id, { search: "不存在" })).toEqual([]);
    });
    it("serializes concurrent CAS writers and persists exactly one receipt without failed-success records", async () => {
        const { account: a } = await account(); const created = await plan(a.id); const inputs = [1, 2].map(n => ({ ...identity(1), operations: [{ type: "set-field", field: "title", value: `写入${n}` }] }));
        const settled = await Promise.allSettled(inputs.map(input => applyPlanOperations(a.id, created.plan.id, input)));
        expect(settled.filter(r => r.status === "fulfilled")).toHaveLength(1); const failure = settled.find(r => r.status === "rejected") as PromiseRejectedResult;
        expect(failure.reason).toMatchObject({ code: "VERSION_CONFLICT", details: { currentVersion: 2, pending: expect.any(Object) } });
        expect((await query("SELECT 1 FROM receipts WHERE owner_id=$1 AND operation_id=ANY($2::uuid[])", [a.id, inputs.map(i => i.operationId)])).rowCount).toBe(1);
    });
    it("deduplicates identical concurrent create/apply and rejects operation identity reuse by payload/resource/kind", async () => {
        const { account: a } = await account(); const input = { ...identity(0), id: randomUUID(), plan: { title: "一次" } }; const [one, two] = await Promise.all([createPlan(a.id, input), createPlan(a.id, input)]); expect(one).toEqual(two);
        const update = { ...identity(1), operations: [{ type: "set-field", field: "title", value: "幂等" }] }; const values = await Promise.all([applyPlanOperations(a.id, input.id, update), applyPlanOperations(a.id, input.id, update)]); expect(values[0]).toEqual(values[1]); expect(await applyPlanOperations(a.id, input.id, update, { actor: "user" })).toEqual(values[0]);
        await expect(applyPlanOperations(a.id, input.id, { ...update, operations: [{ type: "set-field", field: "title", value: "不同" }] })).rejects.toMatchObject({ code: "OPERATION_REUSED" });
        const other = await plan(a.id); await expect(applyPlanOperations(a.id, other.plan.id, update)).rejects.toMatchObject({ code: "OPERATION_REUSED" });
        await expect(deletePlan(a.id, input.id, { baseVersion: 2, operationId: update.operationId })).rejects.toMatchObject({ code: "OPERATION_REUSED" });
    });
    it("restores as a new version then selectively undoes text/layout and annotation edits", async () => {
        const { account: a } = await account(); const { asset } = await image(a.id); const b = { ...block(), type: "image" as const, assetId: asset.id };
        const annotation = planAnnotationSchema.parse({ id: randomUUID(), assetId: asset.id, type: "rectangle", points: [{ x: .1, y: .1 }, { x: .8, y: .8 }], text: "原批注" });
        const initial = await plan(a.id, { blocks: [b], annotations: [annotation] });
        const changed = await apply(a.id, initial.plan.id, 1, [{ type: "upsert-block", block: { ...b, text: "模型文字", layout: { x: 0, y: 6, width: 1 } } }, { type: "upsert-annotation", annotation: { ...annotation, text: "模型批注", points: [{ x: .2, y: .2 }, { x: .7, y: .7 }] } }]);
        await apply(a.id, initial.plan.id, 2, [{ type: "upsert-block", block: { ...changed.plan.blocks[0], text: "后来人工文字" } }, { type: "upsert-annotation", annotation: { ...changed.plan.annotations[0], text: "后来人工批注" } }]);
        const undone = await revisePlan(a.id, initial.plan.id, { ...identity(3), action: "undo", revisionId: changed.revision.id });
        expect(undone.plan.blocks[0]).toMatchObject({ text: "后来人工文字", layout: b.layout }); expect(undone.plan.annotations[0]).toMatchObject({ text: "后来人工批注", points: annotation.points }); expect(undone.conflicts).toHaveLength(2);
        const restored = await revisePlan(a.id, initial.plan.id, { ...identity(4), action: "restore", revisionId: initial.revision.id }); expect(restored.plan.version).toBe(5); expect(restored.plan.blocks).toEqual([b]); expect(await listPlanRevisions(a.id, initial.plan.id)).toHaveLength(5);
    });
    it("undo preserves later removed block and annotation and returns conflicts", async () => {
        const { account: a } = await account(); const { asset } = await image(a.id); const b = { ...block(), type: "image" as const, assetId: asset.id };
        const note = planAnnotationSchema.parse({ id: randomUUID(), assetId: asset.id, type: "note", points: [], text: "原" });
        const p = await plan(a.id, { blocks: [b], annotations: [note] });
        const edit = await apply(a.id, p.plan.id, 1, [{ type: "upsert-block", block: { ...b, text: "改" } }, { type: "upsert-annotation", annotation: { ...note, text: "改" } }]);
        await apply(a.id, p.plan.id, 2, [{ type: "remove-block", id: b.id }, { type: "remove-annotation", id: note.id }]);
        const undo = await revisePlan(a.id, p.plan.id, { ...identity(3), action: "undo", revisionId: edit.revision.id }); expect(undo.plan.blocks).toEqual([]); expect(undo.plan.annotations).toEqual([]); expect(undo.conflicts).toHaveLength(2);
    });
    it("keeps unaffected undo changes when a later annotation prevents removing its image", async () => {
        const { account: a } = await account(); const { asset } = await image(a.id); const p = await plan(a.id);
        const imageBlock = { ...block(), type: "image" as const, assetId: asset.id };
        const note = planAnnotationSchema.parse({ id: randomUUID(), assetId: asset.id, type: "note", points: [], text: "原批注" });
        const edit = await apply(a.id, p.plan.id, 1, [{ type: "set-field", field: "title", value: "AI标题" }, { type: "upsert-block", block: imageBlock }, { type: "upsert-annotation", annotation: note }]);
        const later = { ...note, id: randomUUID(), text: "后来人工批注" };
        await apply(a.id, p.plan.id, 2, [{ type: "upsert-annotation", annotation: later }]);
        const undone = await revisePlan(a.id, p.plan.id, { ...identity(3), action: "undo", revisionId: edit.revision.id });
        expect(undone.plan.title).toBe(p.plan.title); expect(undone.plan.annotations).toEqual([later]); expect(undone.plan.blocks).toEqual([imageBlock]); expect(undone.conflicts).toHaveLength(1); expect(undone.conflicts[0].target).toBe(`block:${imageBlock.id}`);
    });
    it("owner-isolates plans/revisions/search/assets and validates all private image/location references", async () => {
        const { account: a } = await account(), { account: b } = await account(); const p = await plan(a.id); const { asset } = await image(a.id);
        for (const operation of [() => getPlan(b.id, p.plan.id), () => listPlanRevisions(b.id, p.plan.id), () => apply(b.id, p.plan.id, 1, [{ type: "set-field", field: "title", value: "越权" }]), () => deletePlan(b.id, p.plan.id, identity(1)), () => getAsset(b.id, asset.id), () => deleteAsset(b.id, asset.id, identity(0))]) await expect(operation()).rejects.toMatchObject({ status: 404 });
        expect(await listPlans(b.id)).toEqual([]);
        await expect(plan(b.id, { blocks: [{ ...block(), type: "image", assetId: asset.id }] })).rejects.toMatchObject({ status: 404 });
        await expect(plan(b.id, { location: { name: "私有地点", latitude: null, longitude: null, placeId: randomUUID(), spotId: null } })).rejects.toMatchObject({ status: 404 });
    });
    it("stores original image bytes/metadata and all normalized annotation types; history protects removed images", async () => {
        const { account: a } = await account(); const uploaded = await image(a.id); const asset = uploaded.asset; expect((await getAsset(a.id, asset.id)).bytes).toEqual(png); expect(asset).toMatchObject({ width: 10, height: 8, metadata: uploaded.input.metadata });
        expect(await uploadAsset(a.id, uploaded.input, png, "image/png")).toEqual(asset);
        const annotations = (["note", "line", "rectangle"] as const).map(type => planAnnotationSchema.parse({ id: randomUUID(), assetId: asset.id, type, points: type === "note" ? [] : [{ x: .1, y: .2 }, { x: .7, y: .8 }], text: type }));
        const p = await plan(a.id, { blocks: [{ ...block(), type: "image", assetId: asset.id }], annotations }); expect((await getPlan(a.id, p.plan.id)).annotations).toEqual(annotations);
        await apply(a.id, p.plan.id, 1, [{ type: "remove-block", id: p.plan.blocks[0].id }, ...annotations.map(a => ({ type: "remove-annotation" as const, id: a.id }))]);
        await expect(deleteAsset(a.id, asset.id, identity(0))).rejects.toMatchObject({ code: "ASSET_REFERENCED" }); await query("UPDATE assets SET created_at=now()-interval '2 days' WHERE owner_id=$1 AND id=$2", [a.id, asset.id]); expect(await collectOrphanAssets(a.id)).toEqual([]);
        const restored = await revisePlan(a.id, p.plan.id, { ...identity(2), action: "restore", revisionId: p.revision.id }); expect(restored.plan.annotations).toEqual(annotations); expect((await getAsset(a.id, asset.id)).bytes).toEqual(png);
    });
    it("serializes image upload replay and reference/delete races without dangling successful plans", async () => {
        const { account: a } = await account(); const input = { ...identity(0), id: randomUUID() };
        const [one, two] = await Promise.all([uploadAsset(a.id, input, png, "image/png"), uploadAsset(a.id, input, png, "image/png")]); expect(one).toEqual(two);
        const planId = randomUUID(); const results = await Promise.allSettled([
            createPlan(a.id, { ...identity(0), id: planId, plan: { blocks: [{ ...block(), type: "image", assetId: one.id }] } }),
            deleteAsset(a.id, one.id, identity(0)),
        ]);
        expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
        if (results[0].status === "fulfilled") { expect((await getAsset(a.id, one.id)).bytes).toEqual(png); expect((await getPlan(a.id, planId)).blocks[0].assetId).toBe(one.id); expect(results[1]).toMatchObject({ status: "rejected", reason: { code: "ASSET_REFERENCED" } }); }
        else { await expect(getPlan(a.id, planId)).rejects.toMatchObject({ status: 404 }); await expect(getAsset(a.id, one.id)).rejects.toMatchObject({ status: 404 }); }
    });
    it("collects only unreferenced uploads after 24h and revokes upload success receipts on GC/delete", async () => {
        const { account: a } = await account(); const old = await image(a.id), fresh = await image(a.id);
        await query("UPDATE assets SET created_at=now()-interval '25 hours' WHERE owner_id=$1 AND id=$2", [a.id, old.asset.id]); expect(await collectOrphanAssets(a.id)).toEqual([old.asset.id]); expect((await getAsset(a.id, fresh.asset.id)).asset.id).toBe(fresh.asset.id);
        await expect(uploadAsset(a.id, old.input, png, "image/png")).rejects.toMatchObject({ code: "OPERATION_EXPIRED" });
        const del = identity(0); expect(await deleteAsset(a.id, fresh.asset.id, del)).toEqual(await deleteAsset(a.id, fresh.asset.id, del)); await expect(uploadAsset(a.id, fresh.input, png, "image/png")).rejects.toMatchObject({ code: "OPERATION_EXPIRED" });
    });
    it("deletes plan descendants, historical exclusive assets and receipts while preserving shared images", async () => {
        const { account: a } = await account(); const exclusive = await image(a.id), shared = await image(a.id); const p = await plan(a.id, { blocks: [exclusive, shared].map(({ asset }) => ({ ...block(), type: "image", assetId: asset.id })) }); const other = await plan(a.id, { blocks: [{ ...block(), type: "image", assetId: shared.asset.id }] });
        await query("INSERT INTO records(owner_id,kind,id,plan_id,data) VALUES($1,'conversation',$2,$3,'{}')", [a.id, randomUUID(), p.plan.id]); await query("INSERT INTO jobs(id,owner_id,kind,identity,plan_id,payload,due_at) VALUES($1,$2,'test',$3::text,$4::uuid,'{}',now())", [randomUUID(), a.id, p.plan.id, p.plan.id]); await query("INSERT INTO notifications(owner_id,id,identity,plan_id,data) VALUES($1,$2,$3::text,$4::uuid,'{}')", [a.id, randomUUID(), p.plan.id, p.plan.id]);
        const input = identity(1); expect(await deletePlan(a.id, p.plan.id, input)).toEqual(await deletePlan(a.id, p.plan.id, input));
        for (const table of ["records", "jobs", "notifications", "plan_revisions", "plan_asset_refs"]) expect((await query(`SELECT 1 FROM ${table} WHERE owner_id=$1 AND plan_id=$2`, [a.id, p.plan.id])).rowCount).toBe(0);
        await expect(getAsset(a.id, exclusive.asset.id)).rejects.toMatchObject({ status: 404 }); expect((await getAsset(a.id, shared.asset.id)).bytes).toEqual(png); expect((await getPlan(a.id, other.plan.id)).version).toBe(1);
        await expect(createPlan(a.id, { baseVersion: 0, operationId: p.revision.operationId, id: p.plan.id, plan: { blocks: p.plan.blocks, title: "测试计划" } })).rejects.toMatchObject({ code: expect.stringMatching(/OPERATION_(EXPIRED|REUSED)/) });
        const revoked = (await query("SELECT result,revoked FROM receipts WHERE owner_id=$1 AND operation_id=$2", [a.id, p.revision.operationId])).rows[0]; expect(revoked).toEqual({ result: {}, revoked: true });
    });
    it("record references protect auxiliary images and clean exclusive feedback images on plan deletion", async () => {
        const { account: a } = await account(); const p = await plan(a.id); const exclusive = await image(a.id), shared = await image(a.id); const recordId = randomUUID(), libraryId = randomUUID();
        await withOwnerLock(a.id, async client => {
            await client.query("INSERT INTO records(owner_id,kind,id,plan_id,data) VALUES($1,'feedback',$2,$3,'{}')", [a.id, recordId, p.plan.id]);
            await replaceRecordAssetReferences(client, a.id, "feedback", recordId, [exclusive.asset.id, shared.asset.id]);
            await client.query("INSERT INTO records(owner_id,kind,id,data) VALUES($1,'memory',$2,'{}')", [a.id, libraryId]);
            await replaceRecordAssetReferences(client, a.id, "memory", libraryId, [shared.asset.id]);
        });
        await query("UPDATE assets SET created_at=now()-interval '2 days' WHERE owner_id=$1", [a.id]); expect(await collectOrphanAssets(a.id)).toEqual([]);
        await expect(deleteAsset(a.id, exclusive.asset.id, identity(0))).rejects.toMatchObject({ code: "ASSET_REFERENCED" });
        await deletePlan(a.id, p.plan.id, identity(1)); await expect(getAsset(a.id, exclusive.asset.id)).rejects.toMatchObject({ status: 404 }); expect((await getAsset(a.id, shared.asset.id)).bytes).toEqual(png);
        await withOwnerLock(a.id, client => replaceRecordAssetReferences(client, a.id, "memory", libraryId, [])); expect(await collectOrphanAssets(a.id)).toEqual([shared.asset.id]);
    });
    it("account deletion cascades plans, history and images with both kinds of asset references", async () => {
        const { account: a } = await account(); const { asset } = await image(a.id); const p = await plan(a.id, { blocks: [{ ...block(), type: "image", assetId: asset.id }] });
        const recordId = randomUUID(); await withOwnerLock(a.id, async client => { await client.query("INSERT INTO records(owner_id,kind,id,plan_id,data) VALUES($1,'feedback',$2,$3,'{}')", [a.id, recordId, p.plan.id]); await replaceRecordAssetReferences(client, a.id, "feedback", recordId, [asset.id]); });
        const username = a.username; await deleteAccount(a.id, "plans-private-test-password"); limiterKeys.push(tokenHash(`auth-user:register:${username}`));
        for (const table of ["assets", "plans", "plan_revisions", "plan_asset_refs", "record_asset_refs", "receipts"]) expect((await query(`SELECT 1 FROM ${table} WHERE owner_id=$1`, [a.id])).rowCount).toBe(0);
    });
    it("redacts bound successor receipts on plan delete and explicit source deletion", async () => {
        const { account: a } = await account(); const p = await plan(a.id); const op = randomUUID(), source = randomUUID(), hash = requestHash({ message: "private" });
        await withOwnerLock(a.id, client => saveReceipt(client, a.id, op, "feedback:create", source, hash, { privateText: "私人反馈" }, p.plan.id));
        await deletePlan(a.id, p.plan.id, identity(1));
        expect((await query("SELECT result,revoked,plan_id FROM receipts WHERE owner_id=$1 AND operation_id=$2", [a.id, op])).rows[0]).toEqual({ result: {}, revoked: true, plan_id: null });
        await expect(withOwnerLock(a.id, client => findReceipt(client, a.id, op, "feedback:create", source, hash))).rejects.toMatchObject({ code: "OPERATION_EXPIRED" });
        const nextOp = randomUUID(); await withOwnerLock(a.id, async client => { await saveReceipt(client, a.id, nextOp, "library:edit", source, hash, { privateText: "私人笔记" }); await revokeResourceReceipts(client, a.id, "library:edit", source); });
        expect((await query("SELECT result,revoked FROM receipts WHERE owner_id=$1 AND operation_id=$2", [a.id, nextOp])).rows[0]).toEqual({ result: {}, revoked: true });
    });
    it("moves stable blocks and rolls invalid writes back without revisions or success receipts", async () => {
        const { account: a } = await account(); const b = block(); const p = await plan(a.id, { blocks: [b] });
        const moved = await apply(a.id, p.plan.id, 1, [{ type: "move-block", id: b.id, section: "notes", order: 3, layout: { x: .1, y: 7, width: .8 } }]); expect(moved.plan.blocks[0]).toMatchObject({ id: b.id, section: "notes", order: 3, layout: { x: .1, y: 7, width: .8 } });
        const input = { ...identity(2), operations: [{ type: "set-field", field: "title", value: "应回滚" }, { type: "set-field", field: "timezone", value: "UTC" }] };
        await expect(applyPlanOperations(a.id, p.plan.id, input)).rejects.toMatchObject({ status: 400 }); expect((await getPlan(a.id, p.plan.id)).title).toBe(p.plan.title); expect((await listPlanRevisions(a.id, p.plan.id))).toHaveLength(2); expect((await query("SELECT 1 FROM receipts WHERE owner_id=$1 AND operation_id=$2", [a.id, input.operationId])).rowCount).toBe(0);
    });
    it("agent requires current config inside owner transaction and protects locked block/annotation writes", async () => {
        const { account: a } = await account(); const b = { ...block(), locked: true }; const p = await plan(a.id, { blocks: [b] });
        const input = { ...identity(1), operations: [{ type: "upsert-block", block: { ...b, text: "AI更改" } }] };
        await expect(applyPlanOperations(a.id, p.plan.id, input, { actor: "agent", configVersion: 0 })).rejects.toMatchObject({ code: "CONFIG_CHANGED" });
        await putModelConfig(a.id, { baseVersion: 0, baseUrl: "https://8.8.8.8/v1", model: "test", apiKey: "private-key" });
        await expect(applyPlanOperations(a.id, p.plan.id, input, { actor: "agent", configVersion: 1 })).rejects.toMatchObject({ code: "LOCKED_CONTENT" });
        const accepted = await applyPlanOperations(a.id, p.plan.id, input, { actor: "agent", configVersion: 1, acceptedLockedBlockIds: [b.id] }); expect(accepted.revision.actor).toBe("agent");
        await deleteModelConfig(a.id, 1); await expect(applyPlanOperations(a.id, p.plan.id, { ...identity(2), operations: [{ type: "set-field", field: "title", value: "迟到" }] }, { actor: "agent", configVersion: 1 })).rejects.toMatchObject({ code: "CONFIG_CHANGED" }); expect((await getPlan(a.id, p.plan.id)).version).toBe(2);
        // No-Key user restore remains available.
        expect((await revisePlan(a.id, p.plan.id, { ...identity(2), action: "restore", revisionId: p.revision.id })).plan.version).toBe(3);
    });
    it("external owner lock serializes config revoke before agent final commit", async () => {
        const { account: a } = await account(); await putModelConfig(a.id, { baseVersion: 0, baseUrl: "https://8.8.8.8/v1", model: "test", apiKey: "private-key" }); const p = await plan(a.id);
        const pool = new Pool({ connectionString: testUrl }); const client = await pool.connect();
        try { await client.query("BEGIN"); await client.query("SELECT 1 FROM accounts WHERE id=$1 FOR UPDATE", [a.id]); const input = { ...identity(1), operations: [{ type: "set-field", field: "title", value: "不应提交" }] }; const write = expect(applyPlanOperations(a.id, p.plan.id, input, { actor: "agent", configVersion: 1 })).rejects.toMatchObject({ code: "CONFIG_CHANGED" }); await client.query("DELETE FROM model_configs WHERE owner_id=$1", [a.id]); await client.query("UPDATE accounts SET model_version=2 WHERE id=$1", [a.id]); await client.query("COMMIT"); await write; expect((await getPlan(a.id, p.plan.id)).version).toBe(1); expect((await query("SELECT 1 FROM receipts WHERE owner_id=$1 AND operation_id=$2", [a.id, input.operationId])).rowCount).toBe(0); }
        finally { await client.query("ROLLBACK"); client.release(); await pool.end(); }
    });
    it("HTTP authenticates, enforces origin, returns private metadata/bytes and rejects actor override", async () => {
        expect((await handlePlans("list", request("/api/workspace/plans"))).status).toBe(401); const { account: a, token } = await account();
        expect((await handlePlans("create", request("/api/workspace/plans", "POST", {}, token, { origin: "https://bad.example" }))).status).toBe(403);
        const p = await plan(a.id); const bad = await handlePlans("apply", request(`/api/workspace/plans/${p.plan.id}`, "PATCH", { ...identity(1), actor: "agent", operations: [{ type: "set-field", field: "title", value: "bad" }] }, token), p.plan.id); expect(bad.status).toBe(400);
        const raw = new Request(`${origin}/api/workspace/assets`, { method: "POST", headers: { origin, cookie: `hikari_session=${token}`, "content-type": "image/png", "x-base-version": "0", "x-operation-id": randomUUID(), "x-asset-id": randomUUID(), "x-asset-metadata": encodeURIComponent(JSON.stringify({ caption: "中文", source: "原创", permission: "自有" })) }, body: new Uint8Array(png) });
        const uploaded = await handleAssets("upload", raw); expect(uploaded.status).toBe(201); const asset = (await uploaded.json()).data;
        const bytes = await handleAssets("get", request(`/api/workspace/assets/${asset.id}`, "GET", undefined, token), asset.id); expect(bytes.headers.get("cache-control")).toBe("no-store"); expect(bytes.headers.get("x-content-type-options")).toBe("nosniff"); expect(Buffer.from(await bytes.arrayBuffer())).toEqual(png);
        const metadata = await handleAssets("get", request(`/api/workspace/assets/${asset.id}?metadata=1`, "GET", undefined, token), asset.id); expect((await metadata.json()).data.metadata.caption).toBe("中文");
        expect((await handleAssets("get", request(`/api/workspace/assets/${asset.id}`), asset.id)).status).toBe(401);
    });
});
