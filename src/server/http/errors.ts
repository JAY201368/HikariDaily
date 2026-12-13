/**
 * 文件作用：定义地点服务的错误类及错误码到 HTTP 状态和公开消息的映射。
 *
 * 模块调用关系：
 * - 上游调用方：/api/locations、地点搜索与 geocoding 模块，以及简报和摄影能力服务。
 * - 下游依赖：无内部模块依赖。
 */
import "server-only";

const errors = {
  INVALID_LOCATION: { status: 400, message: "地点参数无效，请输入 2–40 个字符的名称或有效地点 ID。" },
  LOCATION_NOT_FOUND: { status: 404, message: "地点不存在或不在当前服务范围内，请选择所属城市。" },
  LOCATION_UNAVAILABLE: { status: 503, message: "地点服务暂时不可用，请稍后重试。" },
} as const;
export type LocationErrorCode = keyof typeof errors;
export class LocationError extends Error {
  constructor(public readonly code: LocationErrorCode) { super(errors[code].message); }
}
export function locationErrorResponse(error: unknown): Response {
  const code = error instanceof LocationError ? error.code : "LOCATION_UNAVAILABLE";
  const { status, message } = errors[code];
  return Response.json({ data: null, error: { code, message } }, { status });
}
