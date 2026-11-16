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
