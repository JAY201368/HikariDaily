import { describe, expect, it } from 'vitest';
import { emptyNotebook, importNotebook, notebookSchema, planSchema } from '@/domain/planner';
import { applyOperation, canonicalRequest, parseOperation, preserveContext, readPlans } from '@/domain/planner/operations';
const plan = () => planSchema.parse({ id: 'one', title: '旧标题', date: '2026-11-16', location: '旧地点', genre: '旧题材', intent: '旧意图', notes: '旧正文', createdAt: 1, updatedAt: 1, schedule: [], checklist: [], photos: [], extraPages: [] });
const create = () => parseOperation({ schemaVersion: 'planner-operation-v1', operationId: crypto.randomUUID(), baseVersion: { storage: 'local', clock: 0 }, operation: { type: 'plan.create', plan: plan() } });
describe('structured planner operation contract', () => {
  it('preserves free text and returns precise missing context and stable identity', () => {
    const input = create(); const notebook = applyOperation(emptyNotebook(), input, 1).notebook;
    expect(readPlans(notebook, input.baseVersion).plans[0]).toMatchObject({ planId: 'one', content: plan(), missingFields: [{ path: 'context.place' }, { path: 'context.timeRange' }, { path: 'context.intent' }], identityLinks: { planId: 'one', photos: [] } });
    const next = applyOperation(notebook, parseOperation({ ...input, operation: { type: 'plan.update', planId: 'one', patch: { context: { place: { placeId: 'nanchang' }, timeRange: { start: '2026-11-16T16:00:00+08:00', end: '2026-11-16T17:00:00+08:00' }, intent: { genre: 'street', goal: '逆光人物' } } } } }), 100).notebook;
    expect(readPlans(next, input.baseVersion).plans[0].missingFields).toEqual([]);
    expect(next.plans[0].location).toBe('旧地点');
    expect(next.plans[0].intent).toBe('旧意图');
    const legacy = { ...next, plans: [plan()] };
    expect(preserveContext(legacy, next).plans[0].context).toEqual(next.plans[0].context);
    legacy.plans[0].context = null;
    expect(preserveContext(legacy, next).plans[0].context).toBeNull();
  });
  it('rejects identity patching, duplicate child IDs, invalid time and duplicate plans', () => {
    const input = create();
    expect(() => parseOperation({ ...input, operation: { type: 'plan.update', planId: 'one', patch: { id: 'two' } } })).toThrow();
    expect(() => applyOperation(applyOperation(emptyNotebook(), input, 1).notebook, input, 2)).toThrow('标识已存在');
    const invalid = create(); if (invalid.operation.type !== 'plan.create') throw new Error();
    invalid.operation.plan.checklist = [{ id: 'x', label: '', checked: false }, { id: 'x', label: '', checked: false }];
    expect(() => applyOperation(emptyNotebook(), invalid, 1)).toThrow();
    expect(() => parseOperation({ ...input, operation: { type: 'plan.update', planId: 'one', patch: { context: { place: null, intent: null, timeRange: { start: '2026-11-16T17:00:00+08:00', end: '2026-11-16T16:00:00+08:00' } } } } })).toThrow();
    expect(() => readPlans(emptyNotebook(), input.baseVersion, 'missing')).toThrow('未找到');
  });
  it('uses only structured Genre values or null while preserving the free-text genre', () => {
    const context = { place: null, timeRange: null, intent: { genre: null, goal: '拍逆光人物' } };
    for (const genre of ['landscape', 'portrait', 'street', null]) {
      expect(planSchema.parse({ ...plan(), context: { ...context, intent: { ...context.intent, genre } } }).context?.intent?.genre).toBe(genre);
    }
    expect(planSchema.safeParse({ ...plan(), context: { ...context, intent: { genre: '街拍', goal: '拍逆光人物' } } }).success).toBe(false);
    const notebook = { ...emptyNotebook(), plans: [planSchema.parse({ ...plan(), context })] };
    expect(readPlans(notebook, { storage: 'local', clock: 0 }).plans[0]).toMatchObject({ content: { genre: '旧题材' }, missingFields: [{ path: 'context.place' }, { path: 'context.timeRange' }, { path: 'context.intent.genre' }] });
  });
  it('derives strictly advancing modification times and preserves imported version identities', () => {
    const input = create();
    const created = applyOperation(emptyNotebook(), input, 100).notebook;
    expect(created.plans[0]).toMatchObject({ createdAt: 1, updatedAt: 100 });
    expect(input.operation.type === 'plan.create' && input.operation.plan.updatedAt).toBe(1);
    const update = parseOperation({ ...input, operationId: crypto.randomUUID(), operation: { type: 'plan.update', planId: 'one', patch: { notes: '版本二' } } });
    const updated = applyOperation(created, update, 100).notebook;
    expect(updated.plans[0]).toMatchObject({ createdAt: 1, updatedAt: 101, notes: '版本二' });
    expect(applyOperation(updated, update, 99).notebook.plans[0].updatedAt).toBe(102);
    for (const kind of ['import', 'conflict'] as const) {
      const first = importNotebook(emptyNotebook(), created, kind);
      const second = importNotebook(first, updated, kind);
      expect(second.plans.map(plan => plan.copiedFrom?.updatedAt)).toEqual([100, 101]);
      expect(importNotebook(second, updated, kind).plans).toHaveLength(2);
    }
    expect(() => parseOperation({ ...update, operation: { ...update.operation, patch: { updatedAt: 999 } } })).toThrow();
    const future = create(); if (future.operation.type !== 'plan.create') throw Error();
    future.operation.plan.createdAt = 200;
    expect(applyOperation(emptyNotebook(), future, 100).notebook.plans[0]).toMatchObject({ createdAt: 200, updatedAt: 200 });
  });
  it('reads historical repeated child IDs and leaves them intact when writing an unrelated plan', () => {
    const legacy = plan(); legacy.checklist = [{ id: 'duplicate', label: '甲', checked: false }, { id: 'duplicate', label: '乙', checked: true }];
    const notebook = notebookSchema.parse({ ...emptyNotebook(), plans: [legacy] });
    expect(readPlans(notebook, { storage: 'local', clock: 0 }).plans[0].content.checklist).toEqual(legacy.checklist);
    const input = create(); if (input.operation.type !== 'plan.create') throw Error(); input.operation.plan.id = 'unrelated';
    const created = applyOperation(notebook, input, 100).notebook;
    const update = parseOperation({ ...input, operation: { type: 'plan.update', planId: 'unrelated', patch: { notes: '无关计划修改' } } });
    expect(applyOperation(created, update, 101).notebook.plans[0]).toEqual(legacy);
    expect(() => applyOperation(notebook, parseOperation({ ...input, operation: { type: 'plan.update', planId: 'one', patch: { notes: '触及旧计划' } } }), 102)).toThrow('子项标识重复');
  });
  it('canonicalizes object order without normalizing array order', () => {
    expect(canonicalRequest({ b: 1, a: { d: 3, c: 2 } })).toBe(canonicalRequest({ a: { c: 2, d: 3 }, b: 1 }));
    expect(canonicalRequest([1, 2])).not.toBe(canonicalRequest([2, 1]));
  });
});
