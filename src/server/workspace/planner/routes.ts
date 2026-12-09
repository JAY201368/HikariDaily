/**
 * 文件作用：提供计划本、单项操作与私有图片的 HTTP 处理器，检查账户归属、请求版本和写入限额。
 *
 * 模块调用关系：
 * - 上游调用方：/api/workspace/planner、/api/workspace/planner/capabilities 和 /api/workspace/planner/images/[id]。
 * - 下游依赖：workspace/auth、http 和 db 处理鉴权、限流和读取，planner/service 与 images 保存计划本和图片，domain/planner 解析操作。
 */
import 'server-only';
import { z } from 'zod';
import { emptyNotebook, notebookSchema } from '@/domain/planner';
import { requireAccount } from '../auth';
import { query } from '../db';
import { invalid, WorkspaceError } from '../errors';
import { json, rateLimit, readJson, requireSameOrigin, route } from '../http';
import { getImage, maxImageBytes, putImage } from './images';

import { parseOperation, PlannerOperationError } from '@/domain/planner/operations';
import { readAccountPlans, saveAccountPlans } from './service';

const saveSchema = z.object({ baseVersion: z.number().int().nonnegative(), operationId: z.uuid(), notebook: notebookSchema }).strict();
async function owner(request: Request, writing: boolean) {
  if (writing) requireSameOrigin(request);
  const account = await requireAccount(request);
  const expected = request.headers.get('X-Planner-Owner') ?? new URL(request.url).searchParams.get('owner');
  if (expected !== account.id) throw new WorkspaceError('ACCOUNT_CHANGED', 409, '账户已变化，请重新打开计划本');
  return account.id;
}
async function capabilityErrors(work: () => Promise<Response>) {
  try { return await work(); }
  catch (error) {
    if (error instanceof PlannerOperationError) throw new WorkspaceError(error.code, error.code === 'INVALID_OPERATION' ? 400 : error.code === 'PLAN_NOT_FOUND' ? 404 : 409, error.message, error.details);
    throw error;
  }
}
export function handleCapabilities(request: Request) {
  return route(() => capabilityErrors(async () => {
    const writing = request.method === 'POST';
    const ownerId = await owner(request, writing);
    if (!writing) return json(await readAccountPlans(ownerId, new URL(request.url).searchParams.get('planId') ?? undefined));
    await rateLimit(`planner:save:${ownerId}`, 300);
    const input = parseOperation(await readJson(request, 4 * 1024 * 1024));
    if (input.baseVersion.storage !== 'account') throw new PlannerOperationError('INVALID_OPERATION', '账户操作需要账户版本');
    return json(await saveAccountPlans(ownerId, input));
  }));
}
export function handleNotebook(request: Request) {
  return route(() => capabilityErrors(async () => {
    const writing = request.method === 'PUT';
    const ownerId = await owner(request, writing);
    if (!writing) {
      const { rows } = await query('SELECT revision,operation_id,document FROM planner_notebooks WHERE owner_id=$1', [ownerId]);
      return json({ revision: rows[0]?.revision ?? 0, operationId: rows[0]?.operation_id ?? null, notebook: rows[0]?.document ?? emptyNotebook() });
    }
    await rateLimit(`planner:save:${ownerId}`, 300);
    const parsed = saveSchema.safeParse(await readJson(request, 4 * 1024 * 1024));
    if (!parsed.success) throw invalid();
    const input = parsed.data;
    return json(await saveAccountPlans(ownerId, input));
  }));
}
export function handleImage(request: Request, id: string) {
  return route(async () => {
    if (!/^[a-f0-9]{64}$/.test(id)) throw invalid();
    const writing = request.method === 'PUT';
    const ownerId = await owner(request, writing);
    if (!writing) {
      const image = await getImage(ownerId, id);
      return new Response(new Uint8Array(image.bytes), { headers: { 'Content-Type': image.mime_type, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
    }
    await rateLimit(`planner:image:${ownerId}`, 100);
    const reader = request.body?.getReader();
    if (!reader) throw invalid();
    let length = 0;
    const chunks: Uint8Array[] = [];
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.length;
      if (length > maxImageBytes) { await reader.cancel(); throw new WorkspaceError('IMAGE_TOO_LARGE', 413, '单张图片最多15 MB'); }
      chunks.push(part.value);
    }
    return json(await putImage(ownerId, id, Buffer.concat(chunks)));
  });
}
