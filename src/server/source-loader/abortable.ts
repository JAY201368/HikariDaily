/**
 * 文件作用：为等待中的异步工作封装取消，使调用方能在 AbortSignal 触发后停止等待。
 *
 * 模块调用关系：
 * - 上游调用方：source-loader/evidence 和 met-retention。
 * - 下游依赖：无内部模块依赖，使用 Promise 与 AbortSignal。
 */
import "server-only";

class Cancelled extends Error {}
export function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Cancelled());
  return new Promise((resolve, reject) => {
    const abort = () => { cleanup(); reject(new Cancelled()); };
    const cleanup = () => signal.removeEventListener("abort", abort);
    signal.addEventListener("abort", abort, { once: true });
    work.then((value) => { cleanup(); resolve(value); }, (error: unknown) => { cleanup(); reject(error); });
  });
}
