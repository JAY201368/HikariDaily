import type { Metric, RecommendedWindow } from "../types";
import { shanghaiIso } from "../time";

export const unique = <T>(values: T[]): T[] => [...new Set(values)];
export const present = (metric: Metric<number>): metric is Metric<number> & { value: number } =>
  metric.state !== "missing" && metric.value !== null && Number.isFinite(metric.value);
export const hasConflict = (metric: Metric<number>) => metric.state === "conflict" ||
  metric.notes.some((note) => /分歧|冲突/.test(note));
export function metricLimitations(metrics: Metric<number>[]): string[] {
  return unique([
    ...metrics.flatMap((metric) => metric.notes),
    ...(metrics.some((metric) => metric.state === "stale") ? ["使用旧缓存，详见来源抓取时间。"] : []),
    ...(metrics.some(hasConflict) ? ["多源预报存在分歧，详见对比值。"] : []),
  ]);
}
export function timeLabel(instant: string): string { return shanghaiIso(instant).slice(11, 16); }
export function rangeLabel(range: Pick<RecommendedWindow, "start" | "end">): string {
  return `${timeLabel(range.start)}–${timeLabel(range.end)}（北京时间）`;
}
