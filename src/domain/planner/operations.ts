/**
 * 文件作用：定义本机与账号手册的版本及变更请求契约，校验计划创建和更新请求，生成含回收站标记、缺项及身份关联的读取结果，并整理同步结果。
 *
 * 模块调用关系：
 * - 上游调用方：components/shooting-planner 的 capabilities、storage 与 server/workspace/planner 的 routes、service 共享操作契约。
 * - 下游依赖：domain/planner/index 提供手册、计划的校验模式及类型。
 */
import { z } from 'zod';
import { adjustTextEdit, fieldFor, pruneCitations } from './citations';
import { notebookSchema, planSchema, type Notebook, type Plan } from './index';

export const versionSchema = z.discriminatedUnion('storage', [
  z.object({ storage: z.literal('local'), clock: z.number().int().nonnegative() }).strict(),
  z.object({ storage: z.literal('account'), revision: z.number().int().nonnegative() }).strict(),
]);
export const plannerOperationSchema = z.object({
  schemaVersion: z.literal('planner-operation-v1'), operationId: z.uuid(), baseVersion: versionSchema,
  operation: z.discriminatedUnion('type', [
    z.object({ type: z.literal('plan.create'), plan: planSchema.strict() }).strict(),
    z.object({ type: z.literal('plan.update'), planId: planSchema.shape.id,
      patch: planSchema.omit({ id: true, createdAt: true, updatedAt: true, copiedFrom: true })
        // Zod also applies nested defaults inside partial objects. An omitted key must stay absent.
        .extend({ status: planSchema.shape.status.removeDefault(), references: planSchema.shape.references.removeDefault(), breaks: planSchema.shape.breaks.removeDefault() })
        .partial().strict()
        .refine(value => Object.keys(value).length > 0, '修改内容为空') }).strict(),
  ]),
}).strict();
export type PlannerOperation = z.infer<typeof plannerOperationSchema>;
export type PlannerVersion = z.infer<typeof versionSchema>;
export class PlannerOperationError extends Error {
  constructor(readonly code: string, message: string, readonly details?: Record<string, unknown>) { super(message); }
}
export function parseOperation(value: unknown): PlannerOperation {
  const parsed = plannerOperationSchema.safeParse(value);
  if (!parsed.success) throw new PlannerOperationError('INVALID_OPERATION', '计划操作内容不完整或格式错误');
  return parsed.data;
}
/** Object key order has no bearing on retry identity; array order is meaningful. */
export function canonicalRequest(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalRequest).join(',')}]`;
  if (value !== null && typeof value === 'object') return `{${Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonicalRequest(item)}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
export function validateNotebook(value: unknown): Notebook {
  const parsed = notebookSchema.safeParse(value);
  if (!parsed.success || new TextEncoder().encode(JSON.stringify(parsed.data)).length > 4 * 1024 * 1024)
    throw new PlannerOperationError('INVALID_OPERATION', '计划内容超出限制或标识重复');
  return parsed.data;
}
export function applyOperation(notebook: Notebook, input: PlannerOperation, now: number): { notebook: Notebook; planId: string } {
  if (!Number.isFinite(now) || now < 0) throw new PlannerOperationError('INVALID_OPERATION', '计划修改时间无效');
  const next = structuredClone(notebook);
  const operation = input.operation;
  const planId = operation.type === 'plan.create' ? operation.plan.id : operation.planId;
  if (operation.type === 'plan.create') {
    if ([...next.plans, ...next.trash].some(plan => plan.id === planId)) throw new PlannerOperationError('PLAN_ID_EXISTS', '计划标识已存在');
    next.plans.push({ ...structuredClone(operation.plan), updatedAt: Math.max(now, operation.plan.createdAt) });
  } else {
    const plan = next.plans.find(plan => plan.id === planId);
    if (!plan) throw new PlannerOperationError('PLAN_NOT_FOUND', '未找到计划');
    if (!operation.patch.references) {
      const after = { ...plan, ...operation.patch };
      const keys = new Set(plan.references.map(ref => ref.anchor?.key));
      for (const key of keys) {
        if (!key) continue;
        const field = key.split('/')[2];
        const read = (source: Plan) => (fieldFor(source, key) as Record<string, string> | undefined)?.[field];
        const oldText = read(plan), newText = read(after);
        if (oldText !== undefined && newText !== undefined && oldText !== newText)
          adjustTextEdit(plan, key, oldText, newText);
      }
    }
    Object.assign(plan, operation.patch);
    pruneCitations(plan);
    plan.updatedAt = Math.max(now, plan.createdAt, plan.updatedAt + 1);
  }
  // Existing documents may contain repeated child IDs. Validate only the plan this operation writes.
  const changed = next.plans.find(plan => plan.id === planId)!;
  for (const key of ['schedule', 'checklist', 'photos', 'extraPages', 'references'] as const) {
    const ids = changed[key].map(item => item.id);
    if (new Set(ids).size !== ids.length) throw new PlannerOperationError('INVALID_OPERATION', '子项标识重复');
  }
  return { notebook: validateNotebook(next), planId };
}
export function missingFields(plan: Plan) {
  const missing = (['place', 'timeRange', 'intent'] as const).filter(key => !plan.context?.[key]).map(key => ({ path: `context.${key}`, reason: 'missing' as const }));
  if (plan.context?.intent?.genre === null) missing.push({ path: 'context.intent.genre', reason: 'missing' });
  return missing;
}
export function identityLinks(plan: Plan) {
  return { planId: plan.id, copiedFrom: plan.copiedFrom ?? null,
    photos: plan.photos.map(photo => ({ photoId: photo.id, assetId: photo.assetId })) };
}
export function readPlans(notebook: Notebook, version: PlannerVersion, planId?: string) {
  const plans = [...notebook.plans, ...notebook.trash].filter(plan => !planId || plan.id === planId);
  if (planId && !plans.length) throw new PlannerOperationError('PLAN_NOT_FOUND', '未找到计划');
  return { version, plans: plans.map(plan => ({ planId: plan.id, content: structuredClone(plan), version,
    missingFields: missingFields(plan), identityLinks: identityLinks(plan), trashed: notebook.trash.some(item => item.id === plan.id) })) };
}
export type OperationResult = {
  operationId: string; planId: string; appliedVersion: PlannerVersion; currentVersion: PlannerVersion;
  status: 'saved-local' | 'saved-account' | 'replayed'; syncStatus: 'local-only' | 'pending' | 'synced';
  missingFields: ReturnType<typeof missingFields>; identityLinks: ReturnType<typeof identityLinks>;
};
export function operationResult(input: PlannerOperation, notebook: Notebook, version: PlannerVersion, syncStatus: OperationResult['syncStatus']): OperationResult {
  const planId = input.operation.type === 'plan.create' ? input.operation.plan.id : input.operation.planId;
  const plan = notebook.plans.find(plan => plan.id === planId)!;
  return { operationId: input.operationId, planId, appliedVersion: version, currentVersion: version,
    status: version.storage === 'local' ? 'saved-local' : 'saved-account', syncStatus, missingFields: missingFields(plan), identityLinks: identityLinks(plan) };
}
/** Legacy clients omit new context fields; explicit null remains a deliberate clear. */
export function preserveContext(incoming: Notebook, current: Notebook): Notebook {
  const plans = new Map([...current.plans, ...current.trash].map(plan => [plan.id, plan]));
  const next = structuredClone(incoming);
  for (const plan of [...next.plans, ...next.trash]) {
    if (plan.context === undefined && plans.get(plan.id)?.context !== undefined) plan.context = structuredClone(plans.get(plan.id)!.context);
  }
  return validateNotebook(next);
}
