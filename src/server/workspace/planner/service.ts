/**
 * 文件作用：处理账户计划本快照和操作式保存，校验版本、图片归属与幂等回执，并保留重试所需的操作上下文。
 *
 * 模块调用关系：
 * - 上游调用方：workspace/planner/routes 的计划本及能力处理器。
 * - 下游依赖：domain/planner 与 operations 校验并应用操作，workspace/db 提供账户锁及事务，workspace/errors 返回业务错误。
 */
import 'server-only';
import { createHash } from 'node:crypto';
import { assetIds, emptyNotebook, type Notebook, type NotebookSnapshot, type Plan } from '@/domain/planner';
import { applyOperation, canonicalRequest, operationResult, preserveContext, readPlans, validateNotebook, type OperationResult, type PlannerOperation } from '@/domain/planner/operations';
import { withOwnerLock } from '../db';
import { WorkspaceError } from '../errors';

type LegacySave = { baseVersion: number; operationId: string; notebook: Notebook };
type LegacyReceipt = {
  kind: 'legacy'; revision: number; operationId: string;
  contextSupplements: { planId: string; context: NonNullable<Plan['context']> | null }[];
};
/** The verified retry supplies the original text/images; retain only context added at application time. */
function legacyReceipt(input: LegacySave, notebook: Notebook, revision: number): LegacyReceipt {
  const incoming = new Map([...input.notebook.plans, ...input.notebook.trash].map(plan => [plan.id, plan]));
  const contextSupplements = [...notebook.plans, ...notebook.trash]
    .filter(plan => incoming.get(plan.id)?.context === undefined && plan.context !== undefined)
    .map(plan => ({ planId: plan.id, context: structuredClone(plan.context!) }));
  return { kind: 'legacy', revision, operationId: input.operationId, contextSupplements };
}
function replayLegacy(input: LegacySave, receipt: LegacyReceipt | NotebookSnapshot): NotebookSnapshot {
  // Read receipts written by the earlier implementation without creating more full-document receipts.
  if ('notebook' in receipt) return receipt;
  const supplements = new Map(receipt.contextSupplements.map(item => [item.planId, item.context]));
  const notebook = structuredClone(input.notebook);
  for (const plan of [...notebook.plans, ...notebook.trash]) {
    if (plan.context === undefined && supplements.has(plan.id)) plan.context = structuredClone(supplements.get(plan.id)!);
  }
  return { revision: receipt.revision, operationId: receipt.operationId, notebook: validateNotebook(notebook) };
}
export async function readAccountPlans(ownerId: string, planId?: string) {
  return withOwnerLock(ownerId, async client => {
    const { rows } = await client.query('SELECT revision,document FROM planner_notebooks WHERE owner_id=$1', [ownerId]);
    return readPlans(rows[0]?.document ?? emptyNotebook(), { storage: 'account', revision: rows[0]?.revision ?? 0 }, planId);
  });
}
export async function saveAccountPlans(ownerId: string, input: PlannerOperation): Promise<OperationResult>;
export async function saveAccountPlans(ownerId: string, input: LegacySave): Promise<NotebookSnapshot>;
export async function saveAccountPlans(ownerId: string, input: PlannerOperation | LegacySave): Promise<OperationResult | NotebookSnapshot> {
  const structured = 'schemaVersion' in input;
  const hash = createHash('sha256').update(canonicalRequest(input)).digest('hex');
  return withOwnerLock(ownerId, async client => {
    const receipt = (await client.query('SELECT request_hash,result FROM planner_operations WHERE owner_id=$1 AND operation_id=$2', [ownerId, input.operationId])).rows[0];
    if (receipt) {
      if (receipt.request_hash !== hash) throw new WorkspaceError('OPERATION_ID_REUSED', 409, '操作标识已用于其他内容');
      if (!structured) return replayLegacy(input, receipt.result);
      const current = (await client.query('SELECT revision FROM planner_notebooks WHERE owner_id=$1', [ownerId])).rows[0];
      return { ...receipt.result, status: 'replayed', currentVersion: { storage: 'account', revision: current.revision } };
    }
    await client.query('INSERT INTO planner_notebooks(owner_id) VALUES($1) ON CONFLICT DO NOTHING', [ownerId]);
    const current = (await client.query('SELECT revision,operation_id,document FROM planner_notebooks WHERE owner_id=$1 FOR UPDATE', [ownerId])).rows[0];
    // A browser may still hold the latest pre-migration full-PUT attempt. Preserve that retry identity.
    if (current.operation_id === input.operationId) {
      if (structured || current.revision !== input.baseVersion + 1 || canonicalRequest(preserveContext(input.notebook, current.document)) !== canonicalRequest(current.document))
        throw new WorkspaceError('OPERATION_ID_REUSED', 409, '操作标识已用于其他内容');
      const result = { revision: current.revision, operationId: input.operationId, notebook: current.document };
      await client.query('INSERT INTO planner_operations(owner_id,operation_id,request_hash,result) VALUES($1,$2,$3,$4)', [ownerId, input.operationId, hash, JSON.stringify(legacyReceipt(input, current.document, current.revision))]);
      return result;
    }
    const base = structured ? (input.baseVersion.storage === 'account' ? input.baseVersion.revision : -1) : input.baseVersion;
    if (current.revision !== base) throw new WorkspaceError('PLANNER_CONFLICT', 409, '另一处已更新计划，请合并保存', { currentVersion: { storage: 'account', revision: current.revision } });
    const notebook = structured ? applyOperation(current.document, input, Date.now()).notebook : preserveContext(input.notebook, current.document);
    const ids = assetIds(notebook);
    const images = await client.query('SELECT id FROM planner_images WHERE owner_id=$1 AND id=ANY($2::text[])', [ownerId, ids]);
    if (images.rows.length !== ids.length) throw new WorkspaceError('IMAGES_PENDING', 409, '图片尚未上传完成，请重试保存');
    const revision = current.revision + 1;
    const result = structured ? operationResult(input, notebook, { storage: 'account', revision }, 'synced') : { revision, operationId: input.operationId, notebook };
    await client.query('UPDATE planner_notebooks SET revision=$2,operation_id=$3,document=$4,updated_at=now() WHERE owner_id=$1', [ownerId, revision, input.operationId, JSON.stringify(notebook)]);
    const receiptResult = structured ? result : legacyReceipt(input, notebook, revision);
    await client.query('INSERT INTO planner_operations(owner_id,operation_id,request_hash,result) VALUES($1,$2,$3,$4)', [ownerId, input.operationId, hash, JSON.stringify(receiptResult)]);
    return result;
  });
}
