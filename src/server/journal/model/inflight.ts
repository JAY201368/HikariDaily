/**
 * 文件作用：登记站点模型正在执行的请求，供配置变更时按版本取消相关调用。
 *
 * 模块调用关系：
 * - 上游调用方：journal/model/index 登记请求，model/config 触发取消。
 * - 下游依赖：无内部模块依赖，使用进程内映射和 AbortController。
 */
import "server-only";
// Intentionally separate from all account/owner cancellation maps.
const calls = new Map<AbortController, number>();
export function trackSiteCall(version: number, controller: AbortController) {
    calls.set(controller, version);
    return () => { calls.delete(controller); };
}
export function cancelSiteCalls(beforeVersion: number) {
    for (const [controller, version] of calls) if (version < beforeVersion) controller.abort();
}
