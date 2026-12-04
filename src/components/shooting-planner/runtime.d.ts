import type { Notebook, Reference } from '@/domain/planner';
import type { PlannerStorage } from './storage';
export type PlannerRuntimeStorage = Pick<PlannerStorage, 'save' | 'flush' | 'draft' | 'view' | 'addImage' | 'retryImage'>;
export type PlannerRuntime = {
  withCapabilities<T>(work: () => Promise<T>): Promise<T>;
  prepareNavigation(): Promise<void>;
  setStatus(message: string): void;
  showIndex(): void;
  refresh(): void;
  replace(notebook: Notebook): void;
  setReference(reference: Reference | null): void;
  receiveReference(reference: Reference, genre: string, summary: { hour: number; scope: string }): void;
  destroy(): void;
};
export function mountPlanner(root: ShadowRoot, options: {
  trackFocusModality?(mirror: HTMLElement, signal: AbortSignal): void;
  notebook: Notebook; storage: PlannerRuntimeStorage; draft: unknown; view: unknown;
  onClose(): void; onStatus?(message: string, error?: boolean): void;
  reducedMotion?(): boolean;
}): PlannerRuntime;
