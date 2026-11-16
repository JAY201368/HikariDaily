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
