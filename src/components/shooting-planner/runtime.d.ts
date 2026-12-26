/**
 * 文件作用：声明计划本 JavaScript 运行时的挂载选项、控制方法与存储接口，供 TypeScript 调用方检查。
 *
 * 模块调用关系：
 * - 上游调用方：shooting-planner/index.tsx 和 capabilities.ts 导入 runtime.js 时使用此类型声明。
 * - 下游依赖：domain/planner 提供计划本和简报引用类型，storage 提供持久化方法的类型。
 */

import type { Notebook, Reference } from '@/domain/planner';
import type { PlannerStorage } from './storage';
export type PlannerRuntimeStorage = Pick<PlannerStorage, 'save' | 'flush' | 'draft' | 'view' | 'addImage' | 'retryImage'>;
export type PlannerRuntime = {
  withCapabilities<T>(work: () => Promise<T>): Promise<T>;
  prepareNavigation(): Promise<void>;
  cancelTurn(): void;
  setStatus(message: string): void;
  showIndex(): void;
  refresh(): void;
  replace(notebook: Notebook): void;
  clips: { collect(reference: Reference | null, opener: HTMLElement): void; arrive(): void; leave(): void; refreshWeather(): void };
  destroy(): void;
};
export function mountPlanner(root: ShadowRoot, options: {
  trackFocusModality?(mirror: HTMLElement, signal: AbortSignal): void;
  notebook: Notebook; storage: PlannerRuntimeStorage; draft: unknown; view: unknown;
  onClose(): void; onStatus?(message: string, error?: boolean): void;
  openPlanner?(): void; latest?(ref: Reference): Reference | null;
  reducedMotion?(): boolean;
}): PlannerRuntime;
