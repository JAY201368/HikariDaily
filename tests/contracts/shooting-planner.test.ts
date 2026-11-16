import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { register } from '../fixtures/workspace/identity';
import { closeDatabase, query } from '@/server/workspace/db';
import { migrate } from '@/server/workspace/migrate';
import { handleNotebook, handleImage, handleCapabilities } from '@/server/workspace/planner/routes';
import { emptyNotebook, planSchema } from '@/domain/planner';
import { GET as capabilityGET, POST as capabilityPOST } from '@/app/api/workspace/planner/capabilities/route';
import { withOwnerLock } from '@/server/workspace/db';
import { saveAccountPlans } from '@/server/workspace/planner/service';

const database = process.env.HIKARI_TEST_DATABASE_URL ? describe : describe.skip;
const origin = 'http://localhost:3000';
const accounts: Awaited<ReturnType<typeof register>>[] = [];
function request(index: number, method = 'GET', body?: unknown, expectedOwner = accounts[index]?.account.id) {
  return new Request(`${origin}/api/workspace/planner`, { method, headers: {
    origin, 'content-type': body instanceof Uint8Array ? 'application/octet-stream' : 'application/json',
    cookie: `hikari_identity.session_token=${accounts[index]?.token}`, 'X-Planner-Owner': expectedOwner,
  }, body: body === undefined ? undefined : body instanceof Uint8Array ? Buffer.from(body) : JSON.stringify(body) });
}
database('private planner persistence', () => {
  beforeAll(async () => {
    process.env.HIKARI_APP_ORIGIN = origin;
    process.env.HIKARI_DATABASE_URL = process.env.HIKARI_TEST_DATABASE_URL;
    await migrate();
    for (let index = 0; index < 2; index++) accounts.push(await register({ username: `planner_${randomUUID().slice(0, 8)}`, password: 'planner-integration-test-47' }));
  });
  afterAll(async () => {
    for (const account of accounts) { await query('DELETE FROM accounts WHERE id=$1', [account.account.id]); await query('DELETE FROM identity_users WHERE id=$1', [account.userId]); }
    await closeDatabase();
  });
  it('requires authentication, matching owner and same origin', async () => {
    expect((await handleNotebook(new Request(`${origin}/api/workspace/planner`))).status).toBe(401);
    expect((await handleNotebook(request(0, 'GET', undefined, accounts[1].account.id))).status).toBe(409);
    const forged = request(0, 'PUT', {}); forged.headers.set('origin', 'https://example.net');
    expect((await handleNotebook(forged)).status).toBe(403);
  });
  it('saves once on retry, fences stale versions and isolates accounts', async () => {
    const operationId = randomUUID();
    const input = { baseVersion: 0, operationId, notebook: emptyNotebook() };
    for (let index = 0; index < 2; index++) {
      const saved = await handleNotebook(request(0, 'PUT', input));
      expect(saved.status).toBe(200);
      expect((await saved.json()).data.revision).toBe(1);
    }
    expect((await handleNotebook(request(0, 'PUT', { ...input, operationId: randomUUID() }))).status).toBe(409);
    expect((await (await handleNotebook(request(1))).json()).data.revision).toBe(0);
  });
  it('serves normal account routes and retains receipts across A → B → retry A and legacy PUT', async () => {
    const plan = planSchema.parse({ id: 'structured', title: '原文', date: '', location: '自由文本地点', genre: '街拍', intent: '原想法', notes: '原笔记', createdAt: 1, updatedAt: 1, schedule: [], checklist: [], photos: [], extraPages: [] });
    const a = { schemaVersion: 'planner-operation-v1', operationId: randomUUID(), baseVersion: { storage: 'account', revision: 1 }, operation: { type: 'plan.create', plan } };
    const created = await capabilityPOST(request(0, 'POST', a)); expect(created.status).toBe(200);
    expect((await created.json()).data).toMatchObject({ status: 'saved-account', appliedVersion: { revision: 2 }, missingFields: [{ path: 'context.place' }, { path: 'context.timeRange' }, { path: 'context.intent' }] });
    const context = { place: { placeId: 'nanchang' }, timeRange: { start: '2026-11-16T16:00:00+08:00', end: '2026-11-16T17:00:00+08:00' }, intent: { genre: 'street', goal: '逆光人物' } };
    const createdPlan = (await (await capabilityGET(request(0))).json()).data.plans[0].content;
    expect(createdPlan.updatedAt).toBeGreaterThan(plan.updatedAt);
    const b = { ...a, operationId: randomUUID(), baseVersion: { storage: 'account', revision: 2 }, operation: { type: 'plan.update', planId: plan.id, patch: { notes: '新笔记', context } } };
    expect((await capabilityPOST(request(0, 'POST', b))).status).toBe(200);
    const replay = await capabilityPOST(request(0, 'POST', a));
    expect((await replay.json()).data).toMatchObject({ status: 'replayed', appliedVersion: { revision: 2 }, currentVersion: { revision: 3 } });
    const read = await capabilityGET(new Request(`${origin}/api/workspace/planner/capabilities?planId=structured`, { headers: request(0).headers }));
    const updatedPlan = (await read.json()).data.plans[0];
    expect(updatedPlan).toMatchObject({ content: { notes: '新笔记', location: '自由文本地点', context }, missingFields: [], identityLinks: { planId: 'structured' } });
    expect(updatedPlan.content.updatedAt).toBeGreaterThan(createdPlan.updatedAt);
    expect(updatedPlan.content.createdAt).toBe(plan.createdAt);
    const reused = await capabilityPOST(request(0, 'POST', { ...a, operation: { ...a.operation, plan: { ...plan, notes: 'different' } } }));
    expect((await reused.json()).error.code).toBe('OPERATION_ID_REUSED');
    expect((await capabilityPOST(request(0, 'POST', { ...b, operationId: randomUUID() }))).status).toBe(409);
    const legacy = { baseVersion: 3, operationId: randomUUID(), notebook: { ...emptyNotebook(), plans: [plan] } };
    const old = await handleNotebook(request(0, 'PUT', legacy)); expect(old.status).toBe(200);
    const originalLegacy = (await old.json()).data;
    expect(originalLegacy.notebook.plans[0].context).toEqual(context);
    const compact = (await query('SELECT result FROM planner_operations WHERE owner_id=$1 AND operation_id=$2', [accounts[0].account.id, legacy.operationId])).rows[0].result;
    expect(compact).toEqual({ kind: 'legacy', revision: 4, operationId: legacy.operationId, contextSupplements: [{ planId: plan.id, context }] });
    expect(compact).not.toHaveProperty('notebook');
    expect(JSON.stringify(compact)).not.toContain('原笔记');
    const cleared = { baseVersion: 4, operationId: randomUUID(), notebook: { ...emptyNotebook(), plans: [{ ...plan, context: null }] } };
    expect((await handleNotebook(request(0, 'PUT', cleared))).status).toBe(200);
    const legacyReplay = await handleNotebook(request(0, 'PUT', legacy));
    expect((await legacyReplay.json()).data).toEqual(originalLegacy);
    expect((await (await capabilityGET(request(0))).json()).data).toMatchObject({ version: { revision: 5 }, plans: [{ content: { context: null } }] });
    const changedLegacy = await handleNotebook(request(0, 'PUT', { ...legacy, notebook: emptyNotebook() }));
    expect((await changedLegacy.json()).error.code).toBe('OPERATION_ID_REUSED');
  });
  it('rejects unauthenticated, cross-account, invalid operations and revoked sessions', async () => {
    expect((await handleCapabilities(new Request(`${origin}/api/workspace/planner/capabilities`))).status).toBe(401);
    expect((await handleCapabilities(request(0, 'GET', undefined, accounts[1].account.id))).status).toBe(409);
    const invalid = await handleCapabilities(request(0, 'POST', {}));
    expect((await invalid.json()).error.code).toBe('INVALID_OPERATION');
    const forged = request(0, 'POST', {}); forged.headers.set('origin', 'https://example.net');
    expect((await handleCapabilities(forged)).status).toBe(403);
    const current = await register({ username: `revoked_${randomUUID().slice(0, 8)}` }); accounts.push(current);
    const index = accounts.length - 1;
    await query('DELETE FROM identity_sessions WHERE token=$1', [current.session]);
    expect((await handleCapabilities(request(index))).status).toBe(401);
    expect((await handleCapabilities(request(index, 'POST', {}))).status).toBe(401);
    expect((await handleNotebook(request(index))).status).toBe(401);
    await query('UPDATE accounts SET deletion_pending=true WHERE id=$1', [current.account.id]);
    await expect(withOwnerLock(current.account.id, async () => {})).rejects.toMatchObject({ status: 401 });
    expect((await query('SELECT 1 FROM planner_operations WHERE owner_id=$1', [current.account.id])).rowCount).toBe(0);
  });
  it('serializes concurrent operations at one revision and rejects deleted-owner replays', async () => {
    const plan = planSchema.parse({ id: 'race', title: '', date: '', location: '', genre: '', intent: '', notes: '', createdAt: 1, updatedAt: 1, schedule: [], checklist: [], photos: [], extraPages: [] });
    const input = { schemaVersion: 'planner-operation-v1' as const, operationId: randomUUID(), baseVersion: { storage: 'account' as const, revision: 0 }, operation: { type: 'plan.create' as const, plan } };
    const results = await Promise.all([capabilityPOST(request(1, 'POST', input)), capabilityPOST(request(1, 'POST', { ...input, operationId: randomUUID() }))]);
    expect(results.map(result => result.status).sort()).toEqual([200, 409]);
    // Restore this owner's original empty state for the existing image isolation case below.
    await handleNotebook(request(1, 'PUT', { baseVersion: 1, operationId: randomUUID(), notebook: emptyNotebook() }));
    const deleted = await register({ username: `deleted_${randomUUID().slice(0, 8)}` }); accounts.push(deleted);
    await saveAccountPlans(deleted.account.id, input);
    await query('DELETE FROM accounts WHERE id=$1', [deleted.account.id]);
    expect((await query('SELECT 1 FROM planner_operations WHERE owner_id=$1', [deleted.account.id])).rowCount).toBe(0);
    await expect(saveAccountPlans(deleted.account.id, input)).rejects.toMatchObject({ status: 401 });
  });
  it('adopts the latest pre-migration full-PUT retry without advancing its revision', async () => {
    const legacyOwner = await register({ username: `legacy_planner_${randomUUID().slice(0, 8)}` }); accounts.push(legacyOwner);
    const operationId = randomUUID();
    await query('INSERT INTO planner_notebooks(owner_id,revision,operation_id,document) VALUES($1,1,$2,$3)', [legacyOwner.account.id, operationId, JSON.stringify(emptyNotebook())]);
    const input = { operationId, baseVersion: 0, notebook: emptyNotebook() };
    expect(await saveAccountPlans(legacyOwner.account.id, input)).toMatchObject({ revision: 1, operationId });
    expect(await saveAccountPlans(legacyOwner.account.id, input)).toMatchObject({ revision: 1, operationId });
    const stored = await query('SELECT result FROM planner_operations WHERE owner_id=$1', [legacyOwner.account.id]);
    expect(stored.rowCount).toBe(1); expect(stored.rows[0].result).toEqual({ kind: 'legacy', revision: 1, operationId, contextSupplements: [] });
    await expect(saveAccountPlans(legacyOwner.account.id, { ...input, baseVersion: 1 })).rejects.toMatchObject({ code: 'OPERATION_ID_REUSED' });
  });
  it('validates private image bytes, ownership and referenced assets', async () => {
    const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#b4b8a1' } }).png().toBuffer();
    const id = createHash('sha256').update(bytes).digest('hex');
    expect((await handleImage(request(0, 'PUT', bytes), id)).status).toBe(200);
    expect((await handleImage(request(0, 'PUT', bytes), id)).status).toBe(200);
    expect((await handleImage(request(0, 'PUT', bytes), 'b'.repeat(64))).status).toBe(400);
    const invalid = Buffer.from('<svg onload="alert(1)"></svg>');
    expect((await handleImage(request(0, 'PUT', invalid), createHash('sha256').update(invalid).digest('hex'))).status).toBe(400);
    const image = await handleImage(request(0), id);
    expect(image.headers.get('cache-control')).toContain('no-store');
    expect(image.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await image.arrayBuffer())).toEqual(bytes);
    expect((await handleImage(request(1), id)).status).toBe(404);
    const plan = planSchema.parse({ id: 'plan', title: 'test', date: '', location: '', genre: '', intent: '', notes: '', createdAt: 1, updatedAt: 1, schedule: [], checklist: [], extraPages: [], photos: [{ id: 'photo', assetId: id, name: '', caption: '', annotations: [] }] });
    const notebook = { ...emptyNotebook(), plans: [plan] };
    const forbiddenImage = await capabilityPOST(request(1, 'POST', { schemaVersion: 'planner-operation-v1', operationId: randomUUID(), baseVersion: { storage: 'account', revision: 2 }, operation: { type: 'plan.create', plan } }));
    expect((await forbiddenImage.json()).error.code).toBe('IMAGES_PENDING');
    expect((await handleNotebook(request(1, 'PUT', { baseVersion: 2, operationId: randomUUID(), notebook }))).status).toBe(409);
    const linked = await capabilityPOST(request(0, 'POST', { schemaVersion: 'planner-operation-v1', operationId: randomUUID(), baseVersion: { storage: 'account', revision: 5 }, operation: { type: 'plan.create', plan } }));
    expect(linked.status).toBe(200);
    expect((await linked.json()).data.identityLinks).toMatchObject({ planId: plan.id, photos: [{ photoId: 'photo', assetId: id }] });
    expect((await handleNotebook(request(0, 'PUT', { baseVersion: 6, operationId: randomUUID(), notebook }))).status).toBe(200);
    await query('DELETE FROM accounts WHERE id=$1', [accounts[0].account.id]);
    expect((await query('SELECT id FROM planner_images WHERE owner_id=$1', [accounts[0].account.id])).rowCount).toBe(0);
    expect((await query('SELECT owner_id FROM planner_notebooks WHERE owner_id=$1', [accounts[0].account.id])).rowCount).toBe(0);
  });
});
