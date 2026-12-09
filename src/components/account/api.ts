/**
 * 文件作用：封装工作区 JSON 请求，统一提取响应数据、服务错误、重试时间和写操作结果不明状态。
 *
 * 模块调用关系：
 * - 上游调用方：account.tsx 读取会话和模型配置，settings.tsx 管理注销与模型配置。
 * - 下游依赖：通过 HTTP 调用 app/api/workspace 下的相应路由。
 */

export class WorkspaceError extends Error {
  constructor(message: string, public code = "NETWORK", public ambiguous = false, public retryAfter?: number) {
    super(message);
  }
}
export async function workspaceApi<T>(path: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try { response = await fetch(`/api/workspace/${path}`, { method, credentials: "same-origin", cache: "no-store", headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), signal }); }
  catch { throw new WorkspaceError("网络连接中断", "NETWORK", method !== "GET"); }
  let envelope;
  try { envelope = await response.json(); } catch { throw new WorkspaceError("服务响应未确认", "RESPONSE", method !== "GET"); }
  if (!response.ok || envelope.error) throw new WorkspaceError(envelope.error?.message || "请求未完成", envelope.error?.code, response.status >= 500 && method !== "GET", Number(response.headers.get("Retry-After")) || undefined);
  return envelope.data as T;
}
