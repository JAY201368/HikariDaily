/**
 * 文件作用：集中定义生成任务的重试间隔、尝试次数和租约状态，第四次失败后的重启由调度器决定。
 *
 * 模块调用关系：
 * - 上游调用方：generation/store、journal/scheduler 及其 queue、journal/store。
 * - 下游依赖：journal/store/contracts 提供任务状态类型。
 */
import type { JobStatus } from '../store/contracts';
export const RETRY_DELAYS_MS = [60_000, 300_000, 900_000] as const;
export const MAX_ATTEMPTS = 4;
export const LEASED_STATES: JobStatus[] = ['leased','generating','validating','ready'];
export const TERMINAL_STATES: JobStatus[] = ['completed','published','superseded'];
/** The failed fourth attempt is retained; only the scheduler may explicitly restart it. */
export function nextRetry(attempt: number, now: Date, retryAfterMs = 0): Date | null {
  if (attempt >= MAX_ATTEMPTS) return null;
  return new Date(now.getTime() + Math.max(RETRY_DELAYS_MS[Math.max(0,attempt - 1)], retryAfterMs));
}
