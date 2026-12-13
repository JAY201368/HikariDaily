import { describe, expect, it } from 'vitest';
import { emptyNotebook, importNotebook, notebookSchema, planSchema } from '@/domain/planner';
import { replaceRange } from '@/domain/planner/citations';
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

describe('clipping snapshots and field offsets', () => {
  const clip = { id:'paper', label:'阵风', kind:'reading' as const, location:'上海', placeId:'sh', localDate:'2026-11-16', generatedAt:'2026-11-16T08:00:00+08:00', body:'8 m/s', sources:[], note:'江岸', tag:'风', color:'#a68a38' };
  const linked = () => notebookSchema.parse({ ...emptyNotebook(),clips:[clip],plans:[{...plan(),notes:'看阵风',references:[{...clip,id:'use',clipId:clip.id,anchor:{key:'plan/one/notes',start:1,end:3,mode:'link'}}]}]});
  it('rebinds imported notes to the copy and preserves independently edited papers on conflict',()=>{
    const local=linked(), remote=emptyNotebook();
    remote.clips=[{...clip,note:'另一份'}];
    const result=importNotebook(remote,local,'conflict');
    const copy=result.plans[0];
    expect(copy.references[0].anchor?.key).toBe('plan/'+copy.id+'/notes');
    expect(result.clips?.find(c=>c.id===copy.references[0].clipId)?.note).toBe('江岸');
    expect(importNotebook(result,local,'conflict')).toEqual(result);
  });
  it('keeps manual breaks and adjacent citations aligned through a cross-link replacement', () => {
    const plan = linked().plans[0], key = 'plan/one/notes';
    plan.notes = '看阵风和降雨。';
    plan.breaks[key] = [4, 6];
    plan.references.push({ ...clip, id: 'rain', anchor: {key, start:4, end:6, mode:'link'} });
    expect(replaceRange(plan, key, 0, 0, '📷')).toBe(true);
    expect(plan.breaks[key]).toEqual([6, 8]);
    expect(replaceRange(plan, key, 4, 7, '与')).toBe(true);
    expect(plan.notes).toBe('📷看阵与雨。');
    expect(plan.references.map(ref => ref.anchor)).toMatchObject([
      {start:3, end:4, custom:true}, {start:5, end:6, custom:true},
    ]);
    expect(plan.breaks[key]).toEqual([6]);
  });
  it('moves anchors during an operation patch, retaining the clip after removing its text',()=>{
    const patch = (notes:string)=>parseOperation({schemaVersion:'planner-operation-v1',operationId:crypto.randomUUID(),baseVersion:{storage:'local',clock:0},operation:{type:'plan.update',planId:'one',patch:{notes}}});
    const moved=applyOperation(linked(),patch('出发前看阵风'),10).notebook;
    expect(moved.plans[0].references[0].anchor).toMatchObject({start:4,end:6});
    const removed=applyOperation(moved,patch('出发前看'),11).notebook;
    expect(removed.plans[0].references).toEqual([]);
    expect(removed.clips).toEqual([clip]);
  });
});
