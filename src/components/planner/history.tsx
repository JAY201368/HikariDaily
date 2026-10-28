"use client";
import { useEffect, useRef, useState } from "react";
import type { PlanRevision, DraftUpdateResult, ShootPlan } from "@/domain/workspace/plans";
import { usePlanner } from "./context";
import { workspaceApi, WorkspaceError } from "./api";
import { changeLabel, displayValue, fieldNames } from "./collaboration-state";
export function ConflictPanel() {
  const { editor, state } = usePlanner(); if (!state?.conflicts.length) return null;
  return <section className="planner-conflicts" aria-label="保存冲突">
    <h2>选择要保留的内容</h2>
    <p>服务器工作草稿代次 {state.draftVersion} 已读取。不同位置的修改已合并，同一位置的两个版本保留如下。</p>{state.conflicts.map((conflict, i) => <article key={conflict.path.join("/")}>
      <h3>{conflict.path.map(p => fieldNames[p as keyof typeof fieldNames] || (state.draft.blocks.some(b => b.id === p) ? "所选内容块" : state.draft.annotations.some(a => a.id === p) ? "所选批注" : p)).join(" · ")}</h3>
      <div className="planner-conflict-values">
        <div>
          <b>本页输入</b>
          <pre>{format(conflict.local)}</pre>
          <button onClick={() => editor!.resolve(i, "local")}>保留本页这一项</button>
        </div>
        <div>
          <b>服务器内容</b>
          <pre>{format(conflict.remote)}</pre>
          <button onClick={() => editor!.resolve(i, "remote")}>采用服务器这一项</button>
        </div>
      </div>
    </article>)}</section>;
}
function format(value: unknown) { return displayValue(value); }
export function HistoryPanel() { const { state } = usePlanner(); return <HistoryContent key={state?.saved.id || "empty"} />; }
function HistoryContent() {
  const { editor, state, selection, refreshPlans } = usePlanner(); const [history, setHistory] = useState<PlanRevision[]>([]), [message, setMessage] = useState(""), [busy, setBusy] = useState(false), [hasPending, setHasPending] = useState(false);
  const pending = useRef<{ base: ShootPlan; body: { baseVersion: number; baseDraftVersion:number; operationId: string; revisionId: string; action: "restore" | "undo"; }; } | null>(null);
  const generation = useRef(0);
  const planId = state?.saved.id, version = state?.saved.version;
  useEffect(() => { const token = ++generation.current; return () => { generation.current = token + 1; }; }, []);
  useEffect(() => { let active = true; if (planId) void workspaceApi<PlanRevision[]>(`plans/${planId}/revisions`).then(result => { if (active) setHistory(result); }).catch(error => { if (active) setMessage(error.message); }); return () => { active = false; }; }, [planId, version]);
  async function revise(action: "restore" | "undo", revisionId: string) {
    if (!editor || !state || busy) return;
    setBusy(true); setMessage(""); const token = generation.current;
    try {
      if (!pending.current) {
        const checkpoint=await editor.stash(); if (generation.current !== token) return;
        if (!checkpoint || editor.state.pendingStash || editor.state.pending || editor.state.phase === "conflict") { setMessage("先保存或处理当前草稿，再操作历史；输入已保留"); return; }
        pending.current = { base: {...checkpoint.saved,...checkpoint.content}, body: { baseVersion: checkpoint.saved.version,baseDraftVersion:checkpoint.draftVersion, operationId: crypto.randomUUID(), action, revisionId } };
      }
      setHasPending(true); const request = pending.current;
      const result = await workspaceApi<DraftUpdateResult>(`plans/${state.saved.id}/draft`, "POST", request.body);
      if (generation.current !== token) return;
      pending.current = null; setHasPending(false); editor.integrateDraft(request.base, result);
      setMessage(result.conflicts.length ? `已恢复到工作草稿；${result.conflicts.length} 处后续修改被保留：${result.conflicts.map(c => `${c.target}/${c.path.join("/")}`).join("、")}` : "已恢复到工作草稿，主动保存后建立新版本");
      void refreshPlans();
    } catch (error) {
      if (generation.current !== token) return;
      const e = error as WorkspaceError;
      if (e.draft && pending.current) { editor.integrateDraft(pending.current.base, e.draft); pending.current = null; }
      else if (!e.ambiguous) pending.current = null;
      setHasPending(!!pending.current); setMessage(`${e.message}；当前输入已保留${pending.current ? "，可重试原历史操作" : ""}`);
    } finally { if (generation.current === token) setBusy(false); }
  }
  return <div className="planner-history">
    <p className="planner-eyebrow">VERSION / SELECTION</p>
    <h2>版本与选区</h2>
    <p>{selection.annotationId ? "已选图片批注" : selection.assetId ? "已选图片" : selection.blockId ? "已选内容块" : "尚未选择内容"}</p><p role="status">{busy ? "正在处理历史…" : message}</p>{hasPending && <button disabled={busy} onClick={() => void revise(pending.current!.body.action, pending.current!.body.revisionId)}>重试原历史操作</button>}{!planId ? <p>打开计划后查看保存记录。</p> : <>
      <p>恢复进入工作草稿，主动保存后建立新版本；选择性撤销保留后来修改过的内容。</p>
      <ol>{history.map(revision => <li key={revision.id}>
        <div>
          <b>版本 {revision.version}</b>
          <span>{revision.actor === "user" ? "你" : "Agent"} · {({ create: "新建", apply: "编辑", restore: "恢复", undo: "撤销" })[revision.action]}</span>
        </div>
        <time>{new Date(revision.createdAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}</time>
        <details>
          <summary>{revision.diff.length} 项修改</summary>{revision.diff.map((diff, i) => <div className="planner-history-diff" key={i}>
            <b>{changeLabel(diff, state?.saved)}</b>
            <del>{format(diff.before)}</del>
            <ins>{format(diff.after)}</ins>
          </div>)}</details>
        <div className="planner-row">
          <button disabled={busy} onClick={() => void revise("restore", revision.id)}>恢复此版本</button>
          <button disabled={busy || revision.action === "create"} onClick={() => void revise("undo", revision.id)}>选择性撤销</button>
        </div>
      </li>)}</ol>
    </>}</div>;
}
