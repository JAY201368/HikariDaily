/**
 * 文件作用：将逐时光线与风险结果拼回归一化天气小时，生成公开 Hour，省去仅供内部规则使用的主源和逐源风险输入。
 *
 * 模块调用关系：
 * - 上游调用方：domain/photography/index 调用并转导出 assemblePhotographyHours。
 * - 下游依赖：domain/normalization 和 domain/types 分别提供归一数据及公开小时、光线和风险类型。
 */
import type { NormalizedDay } from "../normalization";
import type { Hour, LightAssessment, RiskNote } from "../types";

/** Join independently computed rule results without exposing normalization-only fields. */
export function assemblePhotographyHours(day: NormalizedDay, light: LightAssessment[], risks: RiskNote[][]): Hour[] {
  if (light.length !== day.hours.length || risks.length !== day.hours.length) {
    throw new RangeError("逐小时摄影结果与归一化时段数量不匹配");
  }
  return day.hours.map((hour, index) => ({
    start: hour.start, end: hour.end, weather: hour.weather, air: hour.air,
    light: light[index], risks: risks[index],
  }));
}
