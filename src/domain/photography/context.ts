/**
 * 文件作用：在基础摄影规则运行前验证传入的分析时间，并确认地点标识及经纬度与归一化目标一致。
 *
 * 模块调用关系：
 * - 上游调用方：domain/photography/index 在编排分析前调用并转导出校验函数。
 * - 下游依赖：domain/time 解析时间，domain/normalization 和 domain/types 分别提供归一化日数据和地点类型。
 */
import type { NormalizedDay } from "../normalization";
import type { Location } from "../types";
import { toEpoch } from "../time";

/** Validate the explicit analysis context before independent rule nodes run. */
export function validatePhotographyContext(day: NormalizedDay, location: Location, now: string | number): void {
  toEpoch(now);
  if (day.target.locationId !== location.id || day.target.latitude !== location.latitude || day.target.longitude !== location.longitude) {
    throw new RangeError("摄影规则地点与归一化目标不匹配");
  }
}
