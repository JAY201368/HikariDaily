/**
 * 文件作用：清理和校验地点搜索词与地点 ID，拒绝超出接口约束的输入。
 *
 * 模块调用关系：
 * - 上游调用方：location-service/service 与 geocoding 的 cache、provider、upstream；adapter 转出接口。
 * - 下游依赖：http/errors 构造统一的地点参数错误。
 */
import "server-only";
import { LocationError } from "../../http/errors";

export function parseLocationQuery(value: unknown): string {
  if (typeof value !== "string") throw new LocationError("INVALID_LOCATION");
  const query = value.trim();
  if ([...query].length < 2 || [...query].length > 40 || /[\u0000-\u001f\u007f<>]/u.test(query)) {
    throw new LocationError("INVALID_LOCATION");
  }
  return query;
}
export function parseLocationId(value: unknown): string {
  if (typeof value !== "string" || !/^geonames:[1-9]\d{0,15}$/.test(value) ||
      !Number.isSafeInteger(Number(value.slice(9)))) throw new LocationError("INVALID_LOCATION");
  return value;
}
