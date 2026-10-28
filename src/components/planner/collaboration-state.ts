import type { AgentInput, AgentTurn } from "@/domain/workspace/agent";
import type { PlanChange, PlanContent, ShootPlan } from "@/domain/workspace/plans";
import type { PlannerSelection } from "./context";
export const fieldNames: Record<keyof PlanContent, string> = { title: "计划名称", genre: "题材", aesthetic: "审美目标", equipment: "器材", location: "地点", departureAt: "出发时间", shootStart: "拍摄开始", shootEnd: "拍摄结束", timezone: "时区", status: "计划状态", assessmentLeadMinutes: "提前评估间隔", assessmentEnabled: "自动评估", blocks: "内容块", annotations: "图上批注" };
export const sectionLabels = { theme: "主题与场景", time: "时间与行程", equipment: "器材与镜头", styling: "道具与妆造", references: "样片与灵感", notes: "备注与准备" };
export function selectionFor(plan: ShootPlan, selection: PlannerSelection, whole: boolean, text: string): AgentInput["selection"] {
  const block = plan.blocks.find(b => b.id === selection.blockId), annotation = plan.annotations.find(a => a.id === selection.annotationId);
  const imageId = annotation?.assetId ?? block?.assetId ?? selection.assetId;
  return { blockIds: whole ? [] : block ? [block.id] : [], annotationIds: whole ? [] : annotation ? [annotation.id] : [], imageIds: whole ? [] : imageId && plan.blocks.some(b => b.assetId === imageId) ? [imageId] : [], text };
}
export function changeLabel(change: Pick<PlanChange, "target" | "path">, plan?: Pick<PlanContent, "blocks" | "annotations">): string {
  const [kind, id] = change.target.split(":");
  const block = plan?.blocks.find(b => b.id === id), annotation = plan?.annotations.find(a => a.id === id);
  const target = kind === "field" ? fieldNames[id as keyof PlanContent] || id : kind === "block" ? block ? `${sectionLabels[block.section]} · ${block.type === "image" ? "图片" : block.type === "checklist" ? "清单" : "文字"}` : "内容块" : annotation ? `图上${({ note: "点注", line: "线", rectangle: "方框" })[annotation.type]}` : "图上批注";
  const labels: Record<string, string> = { text: "文字", locked: "锁定", section: "栏目", order: "阅读顺序", layout: "排版", x: "横向位置", y: "纵向位置", width: "宽度", items: "清单事项", checked: "完成状态", points: "坐标", assetId: "图片", type: "类型" };
  return [target, ...change.path.map(p => labels[p] || (/^\d+$/.test(p) ? `第${Number(p) + 1}项` : p))].join(" · ");
}
export function displayValue(value: unknown): string {
  if (value === undefined) return "（无）"; if (value === null) return "未知"; if (typeof value === "boolean") return value ? "是" : "否"; if (typeof value !== "object") return String(value);
  if (Array.isArray(value)) return value.map(displayValue).join("；");
  const labels: Record<string, string> = { ...fieldNames, ...sectionLabels, text: "文字", name: "名称", latitude: "纬度", longitude: "经度", x: "横向", y: "纵向", width: "宽度", section: "栏目", locked: "锁定", items: "清单", checked: "已完成", points: "坐标", layout: "排版", order: "顺序", type: "类型" };
  return Object.entries(value).filter(([k]) => !["id", "assetId", "placeId", "spotId"].includes(k)).map(([k, v]) => `${labels[k] || k}：${displayValue(v)}`).join("\n");
}
export const dateText = (value: string | null | undefined) => value ? new Date(value).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }) : "未记录";
export const localTime = (value: string | null) => value ? new Date(Date.parse(value) + 28800000).toISOString().slice(0, 16) : "";
export const instant = (value: string) => value ? new Date(`${value}+08:00`).toISOString() : null;

/** A delayed history GET cannot replace a newer persisted POST result for the same turn. */
export function mergeTurns(current: AgentTurn[], incoming: AgentTurn[]) {
  const turns = new Map(current.map(t => [t.id, t]));
  for (const t of incoming) { const old = turns.get(t.id); if (!old || t.updatedAt > old.updatedAt || (t.updatedAt === old.updatedAt && (old.status === "running" || t.proposalBaseVersion > old.proposalBaseVersion))) turns.set(t.id, t); }
  return [...turns.values()].sort((a,b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}
