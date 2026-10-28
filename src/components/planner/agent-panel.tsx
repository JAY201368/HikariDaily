"use client";
import { useEffect, useRef, useState } from "react";
import type { AgentInput, AgentTurn } from "@/domain/workspace/agent";
import { planSections, type ShootPlan } from "@/domain/workspace/plans";
import { usePlanner } from "./context";
import { workspaceApi, WorkspaceError } from "./api";
import { mergeTurns, dateText, fieldNames, sectionLabels, selectionFor } from "./collaboration-state";
import { DiffView, EvidenceView, FactsView, savedBase, useNavigationLock, usePanelGuard } from "./panel-shared";
type Request = { base: ShootPlan; configVersion: number; body: { action: "turn"; input: AgentInput } | { action: "accept"; input: { baseVersion: number; operationId: string; turnId: string } } };
export function AgentPanel() {
  const c = usePlanner(), guard = usePanelGuard();
  const [turns, setTurns] = useState<AgentTurn[]>([]), [question, setQuestion] = useState(""), [text, setText] = useState(""), [whole, setWhole] = useState(false), [mode, setMode] = useState<"suggest" | "apply">("suggest"), [scope, setScope] = useState<AgentInput["scope"]>({ fields: [], sections: [], blockIds: [], annotationIds: [], imageIds: [] }), [busy, setBusy] = useState(false), [message, setMessage] = useState(""), [retry, setRetry] = useState(false), [external, setExternal] = useState<{ base: ShootPlan; plan: ShootPlan } | null>(null);
  const pending = useRef<Request | null>(null), requestGeneration = useRef(0);
  const planId = c.state?.saved.id;
  useEffect(() => { if (pending.current && pending.current.configVersion !== c.config?.version) { pending.current = null; queueMicrotask(() => { setRetry(false); setMessage("模型配置已变化，旧请求结果不写入本页；问题保留，可开始新一轮"); }); } }, [c.config?.version]);
  useNavigationLock("Agent 问题或未确认请求", !!question || !!text || whole || Object.values(scope).some(ids => ids.length) || busy || retry || !!external);
  async function load() {
    if (!planId) return; const request = ++requestGeneration.current;
    try { const data = await workspaceApi<{ turns: AgentTurn[] }>(`plans/${planId}/agent`); if (guard() && request === requestGeneration.current) setTurns(old => mergeTurns(old, data.turns)); } catch (e) { if (guard()) setMessage((e as Error).message); }
  }
  useEffect(() => { let live = true; if (planId) void workspaceApi<{ turns: AgentTurn[] }>(`plans/${planId}/agent`).then(data => { if (live && guard()) setTurns(old => mergeTurns(old, data.turns)); }).catch(e => { if (live) setMessage(e.message); }); return () => { live = false; }; }, [planId, guard]);
  async function send(accept?: AgentTurn) {
    if (busy || !c.editor || !planId) return; setBusy(true); setMessage("");
    let request = pending.current;
    try {
      if (!request) {
        const base = await savedBase(c); if (!guard()) return;
        if (!c.config?.configured) throw new Error("尚未配置模型；已有对话和计划仍可阅读");
        if (accept && base.version !== accept.proposalBaseVersion) throw new Error("计划已在提案之后修改。提案已保留，请带着当前内容开启新一轮讨论");
        request = { base, configVersion: c.config.version, body: accept ? { action: "accept", input: { turnId: accept.id, baseVersion: base.version, operationId: crypto.randomUUID() } } : { action: "turn", input: { baseVersion: base.version, operationId: crypto.randomUUID(), question, selection: selectionFor(base, c.selection, whole, text), mode, scope: structuredClone(scope) } } };
        pending.current = request;
      }
      setRetry(true);
      const result = await workspaceApi<AgentTurn>(`plans/${planId}/agent`, "POST", request.body);
      if (!guard(request.configVersion)) return;
      pending.current = null; setRetry(false); setTurns(old => mergeTurns(old, [result]));
      if (request.body.action === "turn") { const sent = request.body.input.question; setQuestion(old => old === sent ? "" : old); }
      const update = result.result?.accepted ?? result.result?.applied;
      if (update) {
        if (c.editor.state.pending || c.editor.state.phase === "saving") { setExternal({ base: request.base, plan: update.plan }); setMessage("Agent 已保存修改。请确认在途保存后整合，当前输入已保留"); }
        else { c.integrateExternal(request.base, update.plan); setMessage("Agent 修改已与当前输入整合，可在版本页选择性撤销"); }
        void c.refreshPlans(); c.refreshNotifications();
      } else setMessage(result.result?.pendingOperations.length ? "建议已保存。逐项阅读差异后，可明确采纳全部待采纳修改（包括锁定或授权外内容）" : "本轮已保存");
    } catch (e) {
      if (!guard(request?.configVersion)) return;
      const error = e as WorkspaceError;
      if (!error.ambiguous && error.code !== "AGENT_TURN_RUNNING") { pending.current = null; setRetry(false); }
      if (error.plan && request && !c.editor.state.pending) c.integrateExternal(request.base, error.plan);
      setMessage(`${error.message}；问题与建议保留。${pending.current ? "重试将确认相同请求" : "可刷新对话，依据当前内容开启新一轮"}`); void load();
    } finally { if (guard()) setBusy(false); }
  }
  if (!c.state) return <p>打开计划后，与 Agent 讨论选区和整份计划。</p>;
  const selected = selectionFor(c.state.saved, c.selection, whole, text), canCall = c.config?.configured && c.config.capabilities.text === "available" && c.config.capabilities.tools === "available";
  const changeScope = <K extends keyof AgentInput["scope"]>(key: K, id: AgentInput["scope"][K][number], checked: boolean) => setScope(old => ({ ...old, [key]: checked ? [...old[key], id] : old[key].filter(v => v !== id) }));
  return <section className="planner-panel" aria-label="Agent 协作"><h2>一起推敲计划</h2><p>当前{whole ? "整份计划" : selected.annotationIds.length ? "图上批注与图片" : selected.imageIds.length ? "图片与图旁说明" : selected.blockIds.length ? "内容块" : "计划上下文"}；阅读选区与写入授权分别设置。</p><label><input type="checkbox" checked={whole} disabled={busy || retry} onChange={e => setWhole(e.target.checked)} />讨论整份计划</label><button disabled={busy || retry} onClick={() => { c.select({ blockId: null, assetId: null, annotationId: null }); setWhole(false); setText(""); }}>清除选区</button><label>选中文字（可选）<textarea aria-label="选中文字（可选）" value={text} maxLength={12000} disabled={busy || retry} onChange={e => setText(e.target.value)} /></label>
    <label>本轮方式<select aria-label="本轮方式" value={mode} disabled={busy || retry} onChange={e => setMode(e.target.value as typeof mode)}><option value="suggest">仅提出建议</option><option value="apply">直接修改明确授权范围</option></select></label>
    <details><summary>本轮写入授权 · {Object.values(scope).reduce((n, ids) => n + ids.length, 0)} 项</summary><p>只对勾选的范围直接写入；锁定内容和范围外修改保留为待采纳提案。</p><fieldset disabled={busy || retry}><legend>计划字段</legend>{Object.entries(fieldNames).filter(([k]) => !["blocks", "annotations", "timezone"].includes(k)).map(([id, label]) => <label key={id}><input type="checkbox" checked={scope.fields.includes(id as never)} onChange={e => changeScope("fields", id as never, e.target.checked)} />允许修改{label}</label>)}<legend>可新增内容的栏目</legend>{planSections.map(id => <label key={id}><input type="checkbox" checked={scope.sections.includes(id)} onChange={e => changeScope("sections", id, e.target.checked)} />{sectionLabels[id]}</label>)}<legend>现有内容和批注</legend>{c.state.saved.blocks.map((b, i) => <label key={b.id}><input type="checkbox" checked={scope.blockIds.includes(b.id)} onChange={e => changeScope("blockIds", b.id, e.target.checked)} />{sectionLabels[b.section]} · {i + 1} · {b.text.slice(0, 45) || "图片/清单"}{b.locked && "（锁定）"}</label>)}{c.state.saved.annotations.map((a, i) => <label key={a.id}><input type="checkbox" checked={scope.annotationIds.includes(a.id)} onChange={e => changeScope("annotationIds", a.id, e.target.checked)} />批注 {i + 1} · {a.text.slice(0, 45)}</label>)}<legend>可新增批注的图片</legend>{c.state.saved.blocks.filter(b => b.assetId).map((b, i) => <label key={b.id}><input type="checkbox" checked={scope.imageIds.includes(b.assetId!)} onChange={e => changeScope("imageIds", b.assetId!, e.target.checked)} />图片 {i + 1} · {b.text.slice(0, 45)}</label>)}</fieldset></details>
    <label>给 Agent 的问题<textarea aria-label="给 Agent 的问题" value={question} maxLength={12000} disabled={busy || retry} onChange={e => setQuestion(e.target.value)} /></label><p>本轮必要的计划内容、所选原图和批注将发送至账户配置的外部模型。</p>{!canCall && <p>新对话需要文本与工具能力验证通过；图片需单独通过图像验证。已有历史始终可读。</p>}<div className="planner-row"><button disabled={busy || (!retry && (!question.trim() || !canCall))} onClick={() => void send()}>{busy ? "Agent 处理中…" : retry ? "确认并重试同一请求" : "发送本轮"}</button><button disabled={busy} onClick={() => void load()}>刷新持久对话</button>{!retry && <button disabled={busy} onClick={() => { setQuestion(""); setText(""); setWhole(false); setScope({ fields: [], sections: [], blockIds: [], annotationIds: [], imageIds: [] }); }}>放弃未发送输入</button>}</div><p role="status">{message}</p>
    {external && <button onClick={() => { try { c.integrateExternal(external.base, external.plan); setExternal(null); } catch (e) { setMessage((e as Error).message); } }}>整合已保存 Agent 修改</button>}
    <ol className="planner-turns">{turns.map(turn => <li key={turn.id}><h3>你：{turn.question}</h3><small>{dateText(turn.createdAt)} · 基于版本 {turn.baseVersion} · {({ running: "处理中", completed: "已完成", failed: "失败", conflicted: "版本冲突" })[turn.status]}</small>{turn.error && <p role="alert">{turn.error.message}</p>}{turn.result && <><p className="planner-prose">{turn.result.answer?.reply}</p><p>图像分析：{({ "not-requested": "未请求", completed: "已执行", unavailable: "不可用", "not-completed": "未完成" })[turn.result.imageAnalysis]} · 已分析 {turn.result.analyzedImageIds.length} 张</p><small>模型 {turn.result.model || "未调用"} · 配置 v{turn.result.configVersion ?? "未知"} · 提示 {turn.result.promptVersion} · 更新 {dateText(turn.updatedAt)} · {turn.result.metrics.calls} 次调用</small><DiffView changes={turn.result.diff} plan={c.state!.saved} /><EvidenceView evidence={turn.result.evidence} /><FactsView value={turn.result.facts} />{turn.result.pendingOperations.length > 0 && <p>待采纳 {turn.result.pendingOperations.length} 项；采纳包括提案中的锁定内容及原授权范围外内容。</p>}{turn.status === "completed" && !!turn.result.pendingOperations.length && <button disabled={busy || retry || !canCall} onClick={() => void send(turn)}>明确采纳全部待采纳修改</button>}</>}{(["failed", "conflicted"].includes(turn.status) || !!turn.result?.pendingOperations.length) && <button disabled={busy || retry} onClick={() => setQuestion(turn.question)}>保留问题，开启新一轮</button>}{turn.status === "running" && <p>刷新对话可查看执行结果；相同请求不会重复应用。</p>}</li>)}</ol>
  </section>;
}
