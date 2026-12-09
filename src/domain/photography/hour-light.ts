/**
 * 文件作用：遍历归一化小时，以各小时中点、当地太阳事件和云量读数生成逐时光线评估。
 *
 * 模块调用关系：
 * - 上游调用方：domain/photography/index 调用并转导出 analyzeHourlyLight。
 * - 下游依赖：light 根据太阳位置和天气判断光线，domain/normalization 与 domain/types 提供输入输出类型。
 */
import type { NormalizedDay } from "../normalization";
import type { LightAssessment, Location, SolarEvents } from "../types";
import { assessLight } from "./light";

/** Assess each normalized hour at its midpoint without fetching or interpolating weather. */
export function analyzeHourlyLight(day: NormalizedDay, solar: SolarEvents, location: Location): LightAssessment[] {
  return day.hours.map((hour) => assessLight(
    (Date.parse(hour.start) + Date.parse(hour.end)) / 2, location, hour.weather.cloudTotal, solar,
  ));
}
