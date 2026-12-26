import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { emptyNotebook, importNotebook, notebookSchema, planSchema, photoSchema } from '@/domain/planner';
import { registerPlannerCapabilities, getActivePlannerCapabilities } from '@/components/shooting-planner/capabilities';
import type { PlannerRuntime } from '@/components/shooting-planner/runtime.js';
import { PlannerStorage, localGet, localPut, purgePlannerAccount, type LocalRecord } from '@/components/shooting-planner/storage';

const sessions: PlannerStorage[] = [];
const plan = (id = 'plan-one') => planSchema.parse({ id, title: '沿江拍摄', date: '', location: '', genre: '街拍', intent: '', notes: '', createdAt: 1, updatedAt: 1, schedule: [], checklist: [], photos: [], extraPages: [] });
const notebook = () => ({ ...emptyNotebook(), plans: [plan()] });
const session = (owner: string | null = null) => { const value = new PlannerStorage(owner); sessions.push(value); return value; };
const response = (data: unknown, status = 200) => new Response(JSON.stringify(status === 200 ? { data } : { error: data }), { status });
function server() {
  let revision = 0;
  let document = emptyNotebook();
  let operationId: string | null = null;
  const writes: Record<string, unknown>[] = [];
  const fetch = vi.fn(async (_url: string, options: RequestInit) => {
    if (options.method === 'GET') return response({ revision, operationId, notebook: document });
    const input = JSON.parse(options.body as string);
    writes.push(input);
    if (input.operationId !== operationId) {
      if (input.baseVersion !== revision) return response({ code: 'PLANNER_CONFLICT', message: '另一处已更新计划' }, 409);
      revision++; document = input.notebook; operationId = input.operationId;
    }
    return response({ revision, operationId, notebook: document });
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, writes, read: () => ({ revision, notebook: document }) };
}
beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => { sessions.splice(0).forEach(item => item.destroy()); vi.unstubAllGlobals(); });

describe('shooting planner local persistence and sync', () => {
  it('persists guests without contacting account services', async () => {
    const network = server();
    const local = session(); await local.load(); await local.save(notebook());
    await local.sync();
    expect((await session().load()).plans[0].title).toBe('沿江拍摄');
    expect(network.fetch).not.toHaveBeenCalled();
  });
  it('retains an in-memory edit after local storage failure and retries it', async () => {
    const local = session(); await local.load();
    const database = globalThis.indexedDB;
    vi.stubGlobal('indexedDB', { open() { throw new Error('storage full'); } });
    await local.save(notebook());
    await expect(local.flush()).rejects.toThrow('保存失败');
    vi.stubGlobal('indexedDB', database);
    await local.retry(); await local.flush();
    expect((await session().load()).plans[0].title).toBe('沿江拍摄');
  });
  it('coalesces concurrent sync requests and sends only one revision', async () => {
    const network = server(); const account = session('owner-a');
    await account.load(); await account.save(notebook());
    await Promise.all([account.sync(), account.sync(), account.retry()]);
    expect(network.writes).toHaveLength(1);
  });
  it('syncs the notebook envelope without local retry metadata', async () => {
    const network = server(); const account = session('owner-a');
    await account.load(); await account.save(notebook()); await account.sync();
    expect(Object.keys(network.writes[0]).sort()).toEqual(['baseVersion', 'notebook', 'operationId']);
    expect(network.read().revision).toBe(1);
    expect((await localGet<LocalRecord>('notebooks', 'owner-a'))?.pending).toBe(false);
  });
  it('replays an ambiguous response with the same operation identity after reload', async () => {
    const network = server(); const base = network.fetch.getMockImplementation()!;
    let lose = true;
    network.fetch.mockImplementation(async (url, options) => {
      const result = await base(url, options);
      if (options.method === 'PUT' && lose) { lose = false; throw new Error('connection lost'); }
      return result;
    });
    const first = session('owner-a'); await first.load(); await first.save(notebook()); await first.sync(); first.destroy();
    const next = session('owner-a'); await next.load(); await next.sync();
    expect(network.writes[0].operationId).toBe(network.writes[1].operationId);
    expect(network.read().revision).toBe(1);
  });
  it('keeps a newer edit pending when an older request finishes', async () => {
    const network = server(); const base = network.fetch.getMockImplementation()!;
    let release!: () => void;
    let started!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const sent = new Promise<void>(resolve => { started = resolve; });
    network.fetch.mockImplementation(async (url, options) => {
      const result = await base(url, options);
      if (options.method === 'PUT') { started(); await held; }
      return result;
    });
    const account = session('owner-a'); await account.load(); await account.save(notebook());
    const syncing = account.sync(); await sent;
    const changed = notebook(); changed.plans[0].title = '更晚的修改';
    await account.save(changed); release(); await syncing;
    expect((await localGet<LocalRecord>('notebooks', 'owner-a'))?.pending).toBe(true);
    await account.sync();
    expect(network.read().notebook.plans[0].title).toBe('更晚的修改');
    expect(network.read().revision).toBe(2);
  });
  it('detects other-tab writes and retains both divergent plans on merge', async () => {
    const first = session(), second = session(); await first.load(); await second.load();
    await first.save(notebook());
    const changed = notebook(); changed.plans[0].title = '另一窗口'; changed.plans[0].updatedAt = 2;
    await second.save(changed);
    await expect(second.flush()).rejects.toThrow('保存失败');
    const merged = await second.merge();
    expect(merged.plans.map(item => item.title)).toEqual(['沿江拍摄', '另一窗口']);
  });
  it('imports images and plans once and leaves guest originals available', async () => {
    server(); const local = session(); await local.load(); await local.save(notebook());
    const account = session('owner-a'); await account.load(); await account.importGuest(); await account.importGuest();
    expect((await localGet<LocalRecord>('notebooks', 'owner-a'))?.notebook.plans).toHaveLength(1);
    expect((await localGet<LocalRecord>('notebooks', 'guest'))?.notebook.plans).toHaveLength(1);
  });
  it('keeps text readable when an image is missing and separates account scopes', async () => {
    const value = notebook(); value.plans[0].photos.push(photoSchema.parse({ id: 'photo', assetId: 'a'.repeat(64), name: '参考图', caption: '', annotations: [] }));
    const local = session(); await local.load(); await local.save(value);
    expect((await session().load()).plans[0]).toMatchObject({ title: '沿江拍摄', photos: [{ imageError: expect.any(String) }] });
    server(); expect((await session('owner-b').load()).plans).toHaveLength(0);
  });
  it('reports newer remote revisions without replacing active edits', async () => {
    const network = server(); const account = session('owner-a'); await account.load();
    account.onRemoteChange = vi.fn();
    await network.fetch('', { method: 'PUT', body: JSON.stringify({ baseVersion: 0, operationId: crypto.randomUUID(), notebook: notebook() }) });
    await account.checkForUpdates(); expect(account.onRemoteChange).toHaveBeenCalledOnce();
    expect((await localGet<LocalRecord>('notebooks', 'owner-a'))?.notebook.plans).toHaveLength(0);
  });
  it('preserves both local and remote account edits after a revision conflict', async () => {
    const network = server(); const account = session('owner-a'); await account.load(); await account.save(notebook());
    const remote = notebook(); remote.plans[0].title = '远端修改'; remote.plans[0].updatedAt = 3;
    await network.fetch('', { method: 'PUT', body: JSON.stringify({ baseVersion: 0, operationId: crypto.randomUUID(), notebook: remote }) });
    await account.sync();
    const merged = await account.merge(); await account.sync();
    expect(merged.plans.map(item => item.title)).toEqual(['远端修改', '沿江拍摄']);
    expect(network.read().notebook.plans).toHaveLength(2);
  });
});

describe('planner document contracts', () => {
  it('imports long IDs with bounded new identities and remaps manual breaks', () => {
    const local = notebook(); local.plans[0].id = 'x'.repeat(200);
    local.plans[0].breaks[`plan/${local.plans[0].id}/notes`] = [3];
    const imported = importNotebook(emptyNotebook(), local);
    expect(imported.plans[0].breaks[`plan/${imported.plans[0].id}/notes`]).toEqual([3]);
    expect(importNotebook(imported, local).plans).toHaveLength(1);
    expect(importNotebook(imported, imported, 'conflict').plans).toHaveLength(1);
  });
  it('rejects malformed annotations, out-of-image crops and duplicate plan identities', () => {
    const photo = { id: 'p', assetId: 'a'.repeat(64), name: '', caption: '', annotations: [{ type: 'text', color: '#123456' }] };
    expect(photoSchema.safeParse(photo).success).toBe(false);
    expect(photoSchema.safeParse({ ...photo, annotations: [], crop: { x: .9, y: 0, width: .2, height: 1 } }).success).toBe(false);
    expect(notebookSchema.safeParse({ ...notebook(), trash: [plan()] }).success).toBe(false);
  });
  it('removes runtime URLs from persisted images', () => {
    expect(photoSchema.parse({ id: 'p', assetId: 'a'.repeat(64), name: '', caption: '', annotations: [], source: 'blob:private' })).not.toHaveProperty('source');
  });
});

describe('account deletion browser cleanup', () => {
  it('removes only the deleted owner notebook, images, annotations, view and sync preference', async () => {
    for (const owner of ['guest', 'owner-a', 'owner-b']) {
      await localPut('notebooks', owner, { notebook: notebook() });
      await localPut('assets', `${owner}:image`, new Blob(['test']));
      for (const prefix of ['draft', 'view', 'sync']) await localPut('settings', `${prefix}:${owner}`, 'saved');
    }
    await purgePlannerAccount('owner-a');
    for (const owner of ['guest', 'owner-b']) {
      expect(await localGet('notebooks', owner)).toBeDefined();
      expect(await localGet('assets', `${owner}:image`)).toBeDefined();
      expect(await localGet('settings', `draft:${owner}`)).toBe('saved');
    }
    await expect(localPut('settings', 'view:owner-a', 'late write')).rejects.toThrow();
    await expect(localPut('notebooks', 'owner-a', { notebook: notebook() })).rejects.toThrow();
    expect(await localGet('notebooks', 'owner-a')).toBeUndefined();
    expect(await localGet('assets', 'owner-a:image')).toBeUndefined();
    for (const prefix of ['draft', 'view', 'sync']) expect(await localGet('settings', `${prefix}:owner-a`)).toBeUndefined();
  });
});

function createOperation(clock: number, id = crypto.randomUUID()) {
  return { schemaVersion: 'planner-operation-v1', operationId: id, baseVersion: { storage: 'local', clock }, operation: { type: 'plan.create', plan: plan() } };
}
describe('local structured capabilities', () => {
  it('creates, updates and replays A after B without replacing B', async () => {
    const local = session(); await local.load();
    const a = createOperation(0);
    const saved = await local.operate(a);
    expect(saved).toMatchObject({ status: 'saved-local', syncStatus: 'local-only', appliedVersion: { clock: 1 } });
    const storedReceipt = await localGet<{ hash: string; result: unknown }>('operations', `guest:${a.operationId}`);
    expect(storedReceipt?.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(Object.keys(storedReceipt!).sort()).toEqual(['hash', 'result']);
    expect(JSON.stringify(storedReceipt)).not.toContain('沿江拍摄');
    expect(storedReceipt).not.toHaveProperty('operation');
    const createdAtVersion = (await local.read()).plans[0].content.updatedAt;
    expect(createdAtVersion).toBeGreaterThan(1);
    const b = { ...createOperation(1), operation: { type: 'plan.update', planId: 'plan-one', patch: { notes: '新的正文' } } };
    await local.operate(b);
    const updatedAtVersion = (await local.read()).plans[0].content.updatedAt;
    expect(updatedAtVersion).toBeGreaterThan(createdAtVersion);
    const replay = await local.operate(a);
    expect(replay).toMatchObject({ status: 'replayed', appliedVersion: { clock: 1 }, currentVersion: { clock: 2 } });
    expect((await local.read()).plans[0].content).toMatchObject({ notes: '新的正文', updatedAt: updatedAtVersion });
    await expect(local.operate({ ...a, operation: { ...a.operation, plan: plan('different') } })).rejects.toMatchObject({ code: 'OPERATION_ID_REUSED' });
    const reloaded = session(); await reloaded.load();
    expect(await reloaded.operate(a)).toMatchObject({ status: 'replayed', currentVersion: { clock: 2 } });
  });
  it('serializes a queued editor save behind a structured operation without losing the editor snapshot', async () => {
    const local = session(); await local.load();
    const operation = local.operate(createOperation(0));
    const edited = notebook(); edited.plans[0].notes = '后排入队的编辑';
    const saving = local.save(edited);
    expect(await operation).toMatchObject({ appliedVersion: { clock: 1 }, currentVersion: { clock: 2 } }); await saving; await local.flush();
    expect((await local.read()).plans[0].content.notes).toBe('后排入队的编辑');
    expect((await localGet<LocalRecord>('notebooks', 'guest'))?.notebook.plans[0].notes).toBe('后排入队的编辑');
  });
  it('fences two windows at the same clock, missing images and stopped sessions', async () => {
    const a = session(), b = session(); await a.load(); await b.load();
    await a.operate(createOperation(0));
    await expect(b.operate(createOperation(0))).rejects.toMatchObject({ code: 'LOCAL_VERSION_CONFLICT' });
    const imageInput = createOperation(1); imageInput.operation.plan.id = 'image-plan';
    imageInput.operation.plan.photos.push(photoSchema.parse({ id: 'photo', assetId: 'a'.repeat(64), name: '', caption: '', annotations: [] }));
    await expect(a.operate(imageInput)).rejects.toMatchObject({ code: 'IMAGES_PENDING' });
    expect((await a.read()).version).toMatchObject({ clock: 1 });
    a.destroy();
    await expect(a.operate(createOperation(1))).rejects.toMatchObject({ code: 'ACCOUNT_CHANGED' });
  });
  it('reports disk failures accurately and clears account receipts with tombstones', async () => {
    server(); const account = session('owner-a'); await account.load();
    const version = (await account.read()).version;
    if (version.storage !== 'local') throw new Error();
    const input = createOperation(version.clock);
    await account.operate(input);
    expect(await localGet('operations', `owner-a:${input.operationId}`)).toBeDefined();
    await purgePlannerAccount('owner-a');
    expect(await localGet('operations', `owner-a:${input.operationId}`)).toBeUndefined();
    await expect(account.operate(input)).rejects.toMatchObject({ code: 'ACCOUNT_CHANGED' });
    const local = session(); await local.load();
    const database = globalThis.indexedDB;
    vi.stubGlobal('indexedDB', { open() { throw new Error('full'); } });
    await expect(local.operate(createOperation(0))).rejects.toMatchObject({ code: 'LOCAL_SAVE_FAILED' });
    vi.stubGlobal('indexedDB', database);
    expect((await local.read()).plans).toHaveLength(0);
  });
  it('retains a structured edit made while an older upload is in flight', async () => {
    const network = server(); const base = network.fetch.getMockImplementation()!;
    let release!: () => void, started!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const sent = new Promise<void>(resolve => { started = resolve; });
    network.fetch.mockImplementation(async (url, options) => {
      const result = await base(url, options);
      if (options.method === 'PUT') { started(); await held; }
      return result;
    });
    const account = session('owner-a'); await account.load(); await account.save(notebook());
    const uploading = account.sync(); await sent;
    const version = (await account.read()).version;
    await account.operate({ ...createOperation(0), baseVersion: version, operation: { type: 'plan.update', planId: 'plan-one', patch: { notes: '上传中继续编辑' } } });
    release(); await uploading;
    expect((await localGet<LocalRecord>('notebooks', 'owner-a'))?.pending).toBe(true);
    expect((await account.read()).plans[0].content.notes).toBe('上传中继续编辑');
    await account.sync();
    expect(network.read().notebook.plans[0].notes).toBe('上传中继续编辑');
    expect(network.read().revision).toBe(2);
  });
  it('keeps receipt stores compatible with existing version-one notebooks', async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('hikari-shooting-planner', 1);
      request.onupgradeneeded = () => {
        for (const name of ['notebooks', 'assets', 'settings']) request.result.createObjectStore(name);
        request.transaction!.objectStore('notebooks').put({ notebook: notebook(), clock: 4, revision: 0, operationId: null, editId: 'old', pending: true }, 'guest');
      };
      request.onsuccess = () => { request.result.close(); resolve(); }; request.onerror = () => reject(request.error);
    });
    const local = session(); await local.load();
    expect((await local.read()).plans[0].content.title).toBe('沿江拍摄');
    await local.operate({ ...createOperation(4), operation: { type: 'plan.update', planId: 'plan-one', patch: { notes: '升级后' } } });
    expect((await local.read()).plans[0].content.notes).toBe('升级后');
  });
  it('loads historical duplicate child IDs and preserves them across an unrelated local operation', async () => {
    const legacy = notebook();
    legacy.plans[0].checklist = [{ id: 'same', label: '保留甲', checked: false }, { id: 'same', label: '保留乙', checked: true }];
    await localPut('notebooks', 'guest', { notebook: legacy, revision: 0, operationId: null, clock: 3, pending: true, editId: 'legacy' });
    const local = session();
    expect((await local.load()).plans[0].checklist).toEqual(legacy.plans[0].checklist);
    const input = createOperation(3); input.operation.plan.id = 'unrelated';
    await local.operate(input);
    expect((await local.read('plan-one')).plans[0].content).toEqual(legacy.plans[0]);
    expect((await local.read('unrelated')).plans[0].content.updatedAt).toBeGreaterThan(1);
    expect((await session().load()).plans[0].checklist).toEqual(legacy.plans[0].checklist);
  });
  it('returns imported identities and photo relationships while preserving guest IDs', async () => {
    server(); const guest = session(); await guest.load(); await guest.save(notebook());
    const account = session('owner-a'); await account.load(); await account.importGuest();
    const imported = (await account.read()).plans[0];
    expect(imported.planId).not.toBe('plan-one');
    expect(imported.identityLinks.copiedFrom).toMatchObject({ id: 'plan-one', kind: 'import' });
    expect((await guest.read()).plans[0].planId).toBe('plan-one');
  });
});


describe('active formal-host capabilities', () => {
  it('uses the registered session, flushes editor changes, replaces only current snapshots and expires on cleanup', async () => {
    const local = session(); await local.load();
    const replacements: unknown[] = [];
    let edited = false;
    const runtime = {
      async withCapabilities<T>(work: () => Promise<T>) {
        if (!edited) { edited = true; await local.save(notebook()); }
        await local.flush(); return work();
      },
      replace(value: unknown) { replacements.push(value); },
    } as PlannerRuntime;
    const cleanup = registerPlannerCapabilities(local, runtime);
    try {
      const capability = getActivePlannerCapabilities();
      const read = await capability.read();
      expect(read.plans[0].content.title).toBe('沿江拍摄');
      const update = { ...createOperation(1), operation: { type: 'plan.update', planId: 'plan-one', patch: { notes: '能力修改' } } };
      await capability.operate(update);
      await capability.operate({ ...update, operationId: crypto.randomUUID(), baseVersion: { storage: 'local', clock: 2 }, operation: { type: 'plan.update', planId: 'plan-one', patch: { notes: '后续修改' } } });
      await capability.operate(update);
      expect((replacements.at(-1) as ReturnType<typeof notebook>).plans[0].notes).toBe('后续修改');
      cleanup();
      await expect(capability.read()).rejects.toMatchObject({ code: 'ACCOUNT_CHANGED' });
      expect(() => getActivePlannerCapabilities()).toThrow();
    } finally { cleanup(); }
  });
  it('invalidates an old capability when its session stops and refuses to present failed saves as success', async () => {
    const local = session(); await local.load();
    const runtime = { withCapabilities: async (work: () => Promise<unknown>) => { await local.flush(); return work(); }, replace: vi.fn() } as unknown as PlannerRuntime;
    const cleanup = registerPlannerCapabilities(local, runtime);
    try {
      const capability = getActivePlannerCapabilities();
      const database = globalThis.indexedDB;
      vi.stubGlobal('indexedDB', { open() { throw new Error('full'); } });
      await local.save(notebook());
      await expect(capability.read()).rejects.toMatchObject({ code: 'LOCAL_SAVE_FAILED' });
      expect(runtime.replace).not.toHaveBeenCalled();
      vi.stubGlobal('indexedDB', database);
      local.destroy();
      await expect(capability.read()).rejects.toMatchObject({ code: 'ACCOUNT_CHANGED' });
    } finally { cleanup(); }
  });
});

it('imports a guest clip without any plans, syncs its note and keeps independent owner partitions',async()=>{
  const network=server();
  const clips=[{id:'paper1',label:'手记',location:'上海',placeId:'sh',localDate:'2026-11-16',generatedAt:'2026-11-16T08:00:00+08:00',body:'光线',sources:[],note:'私人笔记',pinned:true,color:'#dda922',tag:'江边'}];
  const local=session();await local.load();await local.save({...emptyNotebook(),clips});
  expect(network.fetch).not.toHaveBeenCalled();
  const owner=session('owner');await owner.load();await owner.importGuest();await owner.flush();await owner.sync();
  expect(network.read().notebook.clips).toEqual(clips);
  expect((await session().load()).clips).toEqual(clips);
  expect(await localGet('notebooks','other-owner')).toBeUndefined();
});
