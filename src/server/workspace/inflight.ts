/**
 * 文件作用：维护按账户索引的进程内模型调用登记，支持在删除账户或更新配置时取消请求。
 *
 * 模块调用关系：
 * - 上游调用方：workspace/model 登记调用，config 与 account-deletion 触发取消。
 * - 下游依赖：无内部模块依赖，使用进程内映射与 AbortController。
 */
import "server-only";
const calls = new Map<string, Map<AbortController, number>>();
export function trackOwnerCall(ownerId: string, version: number, controller: AbortController): () => void {
    const set = calls.get(ownerId) ?? new Map<AbortController, number>();
    calls.set(ownerId, set);
    set.set(controller, version);
    return () => { set.delete(controller); if (!set.size)
        calls.delete(ownerId); };
}
export function cancelOwnerCalls(ownerId: string, beforeVersion = Infinity) {
    const set = calls.get(ownerId);
    for (const [controller, version] of set ?? [])
        if (version < beforeVersion) {
            controller.abort();
            set?.delete(controller);
        }
    if (!set?.size)
        calls.delete(ownerId);
}
