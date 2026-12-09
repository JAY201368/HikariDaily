/**
 * 文件作用：为基础摄影分析提供单题材建议的规则入口，将归一化天气、太阳事件、地点、时刻及晚霞机会传入内容层。
 *
 * 模块调用关系：
 * - 上游调用方：domain/photography/index 针对每个题材调用并转导出 analyzeGenreAdvice。
 * - 下游依赖：content/advice 实际生成题材建议，domain/normalization 和 domain/types 提供归一数据及公共输出类型。
 */
import type { NormalizedDay } from "../normalization";
import type { Genre, GenreAdvice, Location, Opportunity, SolarEvents } from "../types";
import { createGenreAdvice } from "../../content/advice";

/** A single genre use case, shared by the facade and independently scheduled graph nodes. */
export function analyzeGenreAdvice(day: NormalizedDay, solar: SolarEvents, location: Location,
  genre: Genre, now: string | number, sunsetOpportunity: Opportunity): GenreAdvice {
  return createGenreAdvice(day, solar, location, genre, now, sunsetOpportunity);
}
