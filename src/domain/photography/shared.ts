/**
 * 文件作用：为摄影规则和内容解读提供通用工具，包括有效指标和来源分歧判断、冻雨识别、限制提取、去重，以及北京时间的时刻和窗口格式化。
 *
 * 模块调用关系：
 * - 上游调用方：domain/photography 的 light、risks、sunset 和 windows 使用规则工具，content/advice、content/summary 和 content/interpret 多处复用。
 * - 下游依赖：domain/time 提供北京时间格式，domain/types 提供指标和推荐窗口类型。
 */
import type { Metric, RecommendedWindow } from "../types";
import { shanghaiIso } from "../time";

export const unique = <T>(values: T[]): T[] => [...new Set(values)];
export const present = (metric: Metric<number>): metric is Metric<number> & { value: number } =>
  metric.state !== "missing" && metric.value !== null && Number.isFinite(metric.value);
export const hasConflict = (metric: Metric<number>) => metric.state === "conflict" ||
  metric.notes.some((note) => /分歧|冲突/.test(note));
/** Plain notes only; raw per-metric notes stay on the metric for the source detail view. */
export function metricLimitations(metrics: Metric<number>[]): string[] {
  return unique([
    ...(metrics.some((metric) => metric.state === "stale") ? ["部分预报是几小时前存下的旧缓存。"] : []),
    ...(metrics.some(hasConflict) ? ["两家天气预报在这段时间说法不一（有分歧）。"] : []),
  ]);
}
export function timeLabel(instant: string): string { return shanghaiIso(instant).slice(11, 16); }
export function rangeLabel(range: Pick<RecommendedWindow, "start" | "end">): string {
  return `${timeLabel(range.start)}–${timeLabel(range.end)}`;
}

/** Merged weather-code predicate only; this does not extend the public risk protocol. */
export const freezingRain = (code: Metric<number>): boolean => present(code) && [56, 57, 66, 67].includes(code.value);
