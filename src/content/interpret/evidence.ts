/**
 * 文件作用：把证据版摄影分析转成面向读者的时段解读，说明主推、等待、已结束、短窗和风险资格，按题材归纳机会。
 *
 * 模块调用关系：
 * - 上游调用方：content/interpret/index 转导出 createEvidenceInterpretation。
 * - 下游依赖：domain/photography/evidence-types 定义分析和窗口结构，domain/photography/shared 格式化起止时间，domain/types 提供题材类型。
 */
import type { EvidencePhotographyAnalysis, EvidenceWindow } from "../../domain/photography/evidence-types";
import { rangeLabel } from "../../domain/photography/shared";
import type { Genre } from "../../domain/types";

function windowLine(window: EvidenceWindow) {
  const [start, end] = rangeLabel(window.range).split("–");
  const label = `${start}–${window.range.start.slice(0, 10) === window.range.end.slice(0, 10) ? "" : "次日"}${end}`;
  if (window.status === "past") return `${label}已结束。`;
  if (window.qualification === "blocked") return `${label}停止户外主推荐。${window.blockers.join("")}`;
  if (window.qualification === "unknown") return `${label}的风险资料缺项，主推荐资格未知。`;
  if (window.short) return `${label}剩余${Math.floor(window.remainingMinutes)}分钟，保留为短窗记录。`;
  if (window.status === "ongoing") return `${label}正在进行，剩余${Math.floor(window.remainingMinutes)}分钟，可用至${rangeLabel(window.remainingRange!).split("–")[1]}。`;
  return `${label}${window.selection === "main" ? "为主推时段" : "值得等待"}。`;
}

/** Deterministic base-edition copy and timeline marks consume precisely the same
 * projected windows. No independent weather scoring or future invites. */
export function createEvidenceInterpretation(analysis: EvidencePhotographyAnalysis) {
  const byId = new Map(analysis.windows.map((w) => [w.id, w]));
  const opportunityById = new Map(analysis.opportunities.map((o) => [o.id, o]));
  const genres = Object.fromEntries((["landscape", "portrait", "street"] as Genre[]).map((genre) => {
    const info = analysis.genres[genre];
    const main = info.mainWindowIds.flatMap((id) => byId.has(id) ? [byId.get(id)!] : []);
    const short = main.map((w) => {
      const o = opportunityById.get(w.opportunityId)!;
      return `${o.title}。${windowLine(w)}${o.action}`;
    }).join("") || (info.state === "unknown" ? "拍摄条件资料缺项，当前没有可推荐时段。"
      : info.state === "blocked" ? `停止户外主推荐。${[...new Set(analysis.windows.filter((w) => w.genre === genre && w.status !== "past").flatMap((w) => w.blockers))].join("")}`
        : info.state === "short-only" ? "接下来仅有短窗，时长已列在窗口记录中。" : "接下来没有符合条件的推荐时段。");
    return [genre, { short, opportunities: info.opportunityIds.map((id) => {
      const o = opportunityById.get(id)!;
      const windows = o.windowIds.map((windowId) => byId.get(windowId)!);
      const active = windows.some((w) => w.status !== "past" && w.qualification === "eligible" && !w.short);
      return { id: o.id, title: o.title, line: windows.map(windowLine).join(""),
        action: active ? o.action : null, alternative: active ? o.alternative : null,
        reasons: o.reasons, unknowns: o.unknowns, approximations: o.approximations };
    }) }];
  }));
  return { modelVersion: analysis.modelVersion, inputHash: analysis.inputHash, genres,
    windows: analysis.windows.map((w) => ({ id: w.id, opportunityId: w.opportunityId, status: w.status,
      qualification: w.qualification, selection: w.selection, line: windowLine(w) })),
    marks: analysis.components.map((component) => ({ range: component.range, opportunityIds: analysis.windows.filter((w) =>
      w.remainingRange && !w.short && w.qualification === "eligible" && Date.parse(w.remainingRange.start) < Date.parse(component.range.end) &&
        Date.parse(w.remainingRange.end) > Date.parse(component.range.start)).map((w) => w.opportunityId) })),
    unknowns: analysis.unknowns };
}
