import "server-only";
import { runAssessmentBatch, type AssessmentExecutionOptions } from "./assessments";
/** Independent of any web page or Next request. Dependencies are explicit test injection only. */
export async function runAssessmentWorker(options: AssessmentExecutionOptions & { once?: boolean; intervalMs?: number } = {}) {
  do {
    if (options.signal?.aborted) break;
    await runAssessmentBatch(options);
    if (options.once || options.signal?.aborted) break;
    await new Promise<void>(resolve => {
      const stop = () => { clearTimeout(timer); resolve(); };
      const timer = setTimeout(() => { options.signal?.removeEventListener("abort", stop); resolve(); }, options.intervalMs ?? 30000);
      options.signal?.addEventListener("abort", stop, { once: true });
      if (options.signal?.aborted) stop();
    });
  } while (!options.signal?.aborted);
}
