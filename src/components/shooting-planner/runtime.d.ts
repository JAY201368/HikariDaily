import type { Notebook, Reference } from '@/domain/planner';
import type { PlannerStorage } from './storage';
export type PlannerRuntime = {
  setStatus(message: string, error?: boolean): void;
  showIndex(): void;
  refresh(): void;
  replace(notebook: Notebook): void;
  setReference(reference: Reference | null): void;
  receiveReference(reference: Reference): void;
  destroy(): void;
};
export function mountPlanner(root: ShadowRoot, options: {
  notebook: Notebook; storage: PlannerStorage; draft: unknown; view: unknown;
  onClose(): void; onRetry(): void;
}): PlannerRuntime;
