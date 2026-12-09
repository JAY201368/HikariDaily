/**
 * 文件作用：用查询时刻刷新既有证据摄影窗口的剩余时长和选中状态，汇总主推、等待、过往记录与各题材可用性。保留原分析标识和窗口区间。
 *
 * 模块调用关系：
 * - 上游调用方：evidence-analysis 在分析结束时生成题材状态，server/journal/reader/applicability 更新阅读时的时间投影。
 * - 下游依赖：evidence-windows 投影窗口，domain/time 解析时刻和格式化时间，evidence-types 与 domain/types 提供分析结构和题材类型。
 */
import { shanghaiIso, toEpoch } from "../time";
import type { Genre } from "../types";
import type { EvidencePhotographyAnalysis, EvidencePhotographyParameters } from "./evidence-types";
import { projectEvidenceWindows } from "./evidence-windows";

/** Pure projection of immutable computed opportunities. No weather/physics is recalculated. */
export function photographyTimeSelection(input: Pick<EvidencePhotographyAnalysis, "windows" | "opportunities" | "components" | "unknowns">): Pick<EvidencePhotographyAnalysis, "selection" | "genres"> {
  const { windows, opportunities, components, unknowns } = input;
  const anyKnown = components.some((c) => [c.directDiffuse, c.transparency].some((part) => part.state === "assessed"));
  const available = windows.filter((w) => w.qualification === "eligible" && !w.short && w.status !== "past");
  const future = available.filter((w) => w.status === "future");
  const genreEntries = (["landscape", "portrait", "street"] as Genre[]).map((genre) => {
    const ws = available.filter((w) => w.genre === genre).sort((a, b) => Date.parse(a.remainingRange!.start) - Date.parse(b.remainingRange!.start) || b.level - a.level);
    const all = windows.filter((w) => w.genre === genre && w.status !== "past");
    const state = ws.length ? "available" : all.some((w) => w.qualification === "eligible" && w.short) ? "short-only"
      : all.some((w) => w.qualification === "blocked") ? "blocked" : all.some((w) => w.qualification === "unknown") ? "unknown"
        : components.every((c) => c.phase === "night") ? "no-opportunity" : unknowns.length && !opportunities.some((o) => o.genre === genre) ? "unknown" : "no-opportunity";
    return [genre, { state,
      opportunityIds: opportunities.filter((o) => o.genre === genre).map((o) => o.id), mainWindowIds: ws.filter((w) => w.selection === "main").map((w) => w.id),
      waitingWindowIds: ws.filter((w) => w.status === "future").map((w) => w.id), nextWindowId: ws[0]?.id ?? null }];
  });
  const selectionState = available.length ? "available" : windows.some((w) => w.status !== "past" && w.qualification === "eligible" && w.short) ? "short-only"
    : windows.some((w) => w.status !== "past" && w.qualification === "blocked") ? "blocked" : !anyKnown || windows.some((w) => w.qualification === "unknown") ? "unknown" : "no-opportunity";
  return {
    selection: { main: windows.filter((w) => w.selection === "main").map((w) => w.id), next: genreEntries.flatMap(([, g]) => typeof g === "object" && g.nextWindowId ? [g.nextWindowId] : []),
      waiting: future.map((w) => w.id), records: windows.filter((w) => w.status === "past").map((w) => w.id), state: selectionState },
    genres: Object.fromEntries(genreEntries) as EvidencePhotographyAnalysis["genres"]
  };
}

export function projectEvidencePhotography(analysis: EvidencePhotographyAnalysis, now: string | number, parameters: EvidencePhotographyParameters) {
  if (parameters.parameterVersion !== analysis.parameterVersion) throw new RangeError("摄影投影参数版本不匹配");
  const windows = projectEvidenceWindows(analysis.windows, now, parameters);
  const selection = photographyTimeSelection({ ...analysis, windows });
  // With no computed opportunity for a genre, its unknown/no-opportunity state
  // is a non-temporal result of the original calculation. analysis.unknowns also
  // contains upstream failure messages appended after that calculation; they
  // must not change this result merely because the reader projects its clock.
  for (const genre of ["landscape", "portrait", "street"] as const) {
    if (!analysis.opportunities.some(opportunity => opportunity.genre === genre)) selection.genres[genre].state = analysis.genres[genre].state;
  }
  return { ...analysis, windows, ...selection, projectedAt: shanghaiIso(toEpoch(now)) };
}
