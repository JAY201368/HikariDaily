/**
 * 文件作用：遍历归一化小时，调用风险规则并返回与天气小时一一对应的风险列表。
 *
 * 模块调用关系：
 * - 上游调用方：domain/photography/index 调用并转导出 analyzeHourlyRisks。
 * - 下游依赖：risks 评估逐小时来源风险，domain/normalization 与 domain/types 定义小时输入和风险输出类型。
 */
import type { NormalizedDay } from "../normalization";
import type { RiskNote } from "../types";
import { assessHourRisks } from "./risks";

/** Keep per-source hazard assessment independent of light and recommendation scoring. */
export function analyzeHourlyRisks(day: NormalizedDay): RiskNote[][] {
  return day.hours.map(assessHourRisks);
}
