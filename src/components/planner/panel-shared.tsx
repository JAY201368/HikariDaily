"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PlanChange, ShootPlan } from "@/domain/workspace/plans";
import type { AgentEvidence } from "@/domain/workspace/agent";
import { skyReading } from "@/content/interpret/levels";
import type { Metric } from "@/domain/types";
import type { TargetFacts } from "@/domain/workspace/target-facts";
import { usePlanner } from "./context";
import { changeLabel, dateText, displayValue } from "./collaboration-state";
/** Fence lifecycle, account, resource and optionally model version; never render late private output. */
export function usePanelGuard() {
  const c = usePlanner(), current = useRef(c), alive = useRef(true);
  useLayoutEffect(() => { current.current = c; }, [c]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  return useCallback((configVersion?: number) => alive.current && current.current.isCurrent(c.accountGeneration, c.resourceGeneration) && (configVersion === undefined || current.current.config?.version === configVersion), [c.accountGeneration, c.resourceGeneration]);
}
export function useNavigationLock(name: string, dirty: boolean) {
  const { lockNavigation } = usePlanner();
  useEffect(() => { lockNavigation(name, dirty); return () => lockNavigation(name, false); }, [name, dirty, lockNavigation]);
}
export async function savedBase(c: ReturnType<typeof usePlanner>): Promise<ShootPlan> {
  if (!c.editor) throw new Error("请先打开计划");
  if(c.editor.state.saved.version===0)throw new Error("保存一个版本后可评估和记录拍后反馈");
  return structuredClone(c.editor.state.saved);
}
export async function draftBase(c: ReturnType<typeof usePlanner>): Promise<ShootPlan & {draftVersion:number}> {
  if(!c.editor)throw new Error("请先打开计划");const checkpoint=await c.editor.stash();
  if(!checkpoint||c.editor.state.pending||c.editor.state.pendingStash||c.editor.state.conflicts.length)throw new Error("请先确认在途请求并处理草稿差异");
  return {...checkpoint.saved,...checkpoint.content,draftVersion:checkpoint.draftVersion};
}
export function DiffView({ changes, plan }: { changes: PlanChange[]; plan?: ShootPlan; }) { return <div className="planner-diff">{changes.map((d, i) => <article key={i}><b>{changeLabel(d, plan)}</b><div className="planner-diff-pair"><div><small>修改前</small><pre>{displayValue(d.before)}</pre></div><div><small>修改后</small><pre>{displayValue(d.after)}</pre></div></div></article>)}</div>; }
export function EvidenceView({ evidence }: { evidence: AgentEvidence; }) { return <details><summary>使用的知识与私人历史（{evidence.knowledge.length + evidence.private.length}）</summary>{evidence.knowledge.map(e => <article key={`${e.source.id}:${e.id}`}><b>{e.title}</b><p>{e.text}</p><small>{e.source.title} · v{e.source.version} · {e.source.sourceFile} {e.locator} · {e.source.permission} · {dateText(e.source.updatedAt)}</small></article>)}{evidence.private.map(e => <article key={e.id}><b>{e.content.label}</b><p>{e.content.text}</p><small>私人{e.content.kind === "memory" ? "记忆" : e.content.kind === "place" ? "地点" : "机位"} v{e.version} · {e.origin === "model-inference" ? "模型推断" : "用户记录"}</small>{e.evidence.map((s, i) => <blockquote key={i}>{s.quote}<small> {s.sourceKind === "feedback" ? "拍后反馈" : s.sourceKind === "draft" ? "工作草稿快照" : "计划"} v{s.version}</small></blockquote>)}</article>)}</details>; }
const coverageNames: Record<string, string> = { available: "已覆盖", partial: "部分覆盖", "known-not-covered": "超出预报覆盖", "execution-unavailable": "来源执行失败", unresolved: "地点或时间未确定", "too-large": "时间跨度超限" };
const factReasons: Record<string, string> = { LOCATION_UNRESOLVED: "地点坐标未确定", TIME_UNRESOLVED: "拍摄时间未确定", INVALID_INTERVAL: "拍摄时间范围无效", SPAN_TOO_LARGE: "拍摄跨度超过7个北京时间日期", OUTSIDE_FORECAST_COVERAGE: "超出来源预报覆盖", SOURCE_EXECUTION_UNAVAILABLE: "来源获取失败", SOURCE_DISABLED: "来源未启用", MISSING_FIELDS: "部分字段缺失", STALE_VALUES: "使用允许的旧值", SOURCE_CONFLICT: "来源有分歧" };
const metricNames: Record<string, [string, string]> = { temperature:["气温","℃"], humidity:["湿度","%"], weatherCode:["天气现象",""], precipitation:["小时降水","毫米"], precipitationProbability:["降水概率","%"], windSpeed:["平均风速","米/秒"], windGust:["阵风","米/秒"], cloudTotal:["总云量","%"], cloudLow:["低云量","%"], cloudMid:["中云量","%"], cloudHigh:["高云量","%"], visibility:["能见度","米"], referenceAqi:["美国EPA参考AQI",""], pm25:["PM2.5","微克/立方米"], pm10:["PM10","微克/立方米"] };
const metricStates: Record<string,string> = { ok:"可用", missing:"缺失", stale:"旧值", conflict:"来源分歧", unavailable:"不可用", failed:"获取失败", disabled:"未启用" };
function MetricDetails({ name, metric, cloud }: { name:string; metric:Metric<number>; cloud:Metric<number> }) {
  const [label, unit] = metricNames[name] || [name, ""];
  return <div className="planner-fact-metric"><dt>{label}</dt><dd>{name === "weatherCode" ? skyReading(metric, cloud).label : metric.value === null ? "未知" : `${metric.value}${unit}`} · {metricStates[metric.state] || metric.state}<small>来源：{metric.sourceIds.join("、") || "未取得"}</small>{metric.notes.map((note,i)=><p key={i}>{note}</p>)}{metric.alternatives?.map((alternative,i)=><p key={i}>其他来源 {alternative.sourceId}：{alternative.value === null ? "未知" : `${alternative.value}${unit}`}</p>)}</dd></div>;
}
export function FactsView({ value }: { value: unknown }) {
  if (!value || typeof value !== "object" || !("days" in value)) return <p>本轮未取得天气事实。</p>;
  const facts = value as TargetFacts;
  return <details><summary>天气事实 · {coverageNames[facts.status] || facts.status} · {dateText(facts.generatedAt)}</summary><p>规则 {facts.rulesVersion} · 事实 {facts.version} · 北京时间</p><p>{facts.reasons.map(r=>factReasons[r] || r).join("、") || "无整体缺项"}</p>{facts.days.map((day, i) => <article key={i}><b>{day.target.localDate} · {coverageNames[day.coverage]}</b><p>{day.reasons.map(r=>factReasons[r] || r).join("、")}</p><p>{day.warnings.join("；")}</p><p>日出 {dateText(day.solar.sunrise)} · 日落 {dateText(day.solar.sunset)}</p>{day.snapshots.map((snapshot,j)=><div key={j}><b>{snapshot.source.provider} · {snapshot.source.dataset}</b><p>获取：{dateText(snapshot.source.fetchedAt)}</p><p>覆盖 {dateText(snapshot.source.validFrom)} — {dateText(snapshot.source.validTo)} · {metricStates[snapshot.source.status] || snapshot.source.status}</p><p>{snapshot.notes.join("；")}</p></div>)}</article>)}<p>逐时字段保留旧值、来源分歧和缺失标记。</p>{facts.hours.map((hour,i)=><details key={i}><summary>{dateText(hour.overlap.start)} — {dateText(hour.overlap.end)} · {hour.risks.map(r=>r.message).join("；") || "无已知关键风险"}</summary><p>{hour.light.description}</p><dl>{Object.entries({...hour.weather,...hour.air}).map(([name,metric])=><MetricDetails key={name} name={name} metric={metric} cloud={hour.weather.cloudTotal}/>)}</dl></details>)}</details>;
}
export function useMessage() { const [message, setMessage] = useState(""); return { message, setMessage }; }
