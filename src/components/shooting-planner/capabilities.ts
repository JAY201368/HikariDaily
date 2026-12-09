/**
 * 文件作用：将计划本当前存储会话暴露为串行的读取与操作能力，执行前提交进行中的编辑，执行后同步界面快照。
 *
 * 模块调用关系：
 * - 上游调用方：shooting-planner/index.tsx 在运行时初始化后注册能力，在会话销毁时撤销。
 * - 下游依赖：domain/planner/operations 定义操作结果和错误，storage 持有当前会话，runtime.js 提供编辑提交与快照替换。
 */

import { PlannerOperationError, type OperationResult } from '@/domain/planner/operations';
import type { PlannerStorage } from './storage';
import type { PlannerRuntime } from './runtime.js';

export type PlannerCapabilities = {
  read(planId?: string): ReturnType<PlannerStorage['read']>;
  operate(input: unknown): Promise<OperationResult>;
};
let active: PlannerCapabilities | null = null;
/** The formal host registers its existing session; callers never open a competing storage instance. */
export function registerPlannerCapabilities(session: PlannerStorage, runtime: PlannerRuntime): () => void {
  let alive = true;
  let queue: Promise<unknown> = Promise.resolve();
  const check = () => {
    if (!alive) throw new PlannerOperationError('ACCOUNT_CHANGED', '计划本会话已变化，请重新获取能力');
    session.assertActive();
  };
  function run<T>(work: () => Promise<T>): Promise<T> {
    const result = queue.catch(() => {}).then(async () => {
      check();
      try { return await runtime.withCapabilities(async () => {
        check(); const result = await work(); check();
        const notebook = await session.snapshot(); check(); runtime.replace(notebook);
        return result;
      }); } catch (error) { check(); throw error; }
    });
    queue = result;
    return result;
  }
  const capabilities: PlannerCapabilities = {
    read: planId => run(() => session.read(planId)),
    operate: input => run(() => session.operate(input)),
  };
  active = capabilities;
  return () => { alive = false; if (active === capabilities) active = null; };
}
export function getActivePlannerCapabilities(): PlannerCapabilities {
  if (!active) throw new PlannerOperationError('ACCOUNT_CHANGED', '计划本尚未就绪，请打开计划本后重试');
  return active;
}
