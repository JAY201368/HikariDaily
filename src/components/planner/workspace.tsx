"use client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ComponentType } from "react";
import Link from "next/link";
import { planContentSchema, type ShootPlan, type PlanSummary, type PlanUpdateResult } from "@/domain/workspace/plans";
import type { ModelConfigView } from "@/domain/workspace/model";
import { workspaceApi, WorkspaceError } from "./api";
import { clearOwnerRecovery, contentOf, EditorStore, recoveryKey, type Recovery } from "./editor-state";
import { PlannerContext, type PlannerSelection } from "./context";
import { AccountGate, Settings } from "./settings";
import { PlanEditor, statusNames } from "./editor";
import { ConflictPanel, HistoryPanel } from "./history";
type Account = { id: string; username: string; };
const emptySubscribe = () => () => { }, emptySnapshot = () => null;
const noSelection = { blockId: null, assetId: null, annotationId: null };
/** Supply a mounted collaboration panel in T06b; it shares this provider with the editor. */
export function PlannerWorkspace({ CollaborationPanel = HistoryPanel, NotificationPanel }: { CollaborationPanel?: ComponentType; NotificationPanel?: ComponentType; }) {
  const [owner, setOwner] = useState<Account | null>(null), [booting, setBooting] = useState(true), [config, setConfig] = useState<ModelConfigView | null>(null), [plans, setPlans] = useState<PlanSummary[]>([]), [search, setSearch] = useState(""), [offset, setOffset] = useState(0), [store, setStore] = useState<EditorStore | null>(null), [selection, setSelection] = useState<PlannerSelection>(noSelection), [settings, setSettings] = useState(false), [side, setSide] = useState<"editor" | "collaboration">("editor"), [message, setMessage] = useState(""), [loading, setLoading] = useState(false), [deleteConfirm, setDeleteConfirm] = useState(false);
  const [targetAssessmentId, setTargetAssessmentId] = useState<string | null>(null), [notificationEpoch, setNotificationEpoch] = useState(0);
  const navigationLocks = useRef(new Set<string>());
  const lockNavigation = useCallback((name: string, locked: boolean) => { if (locked) navigationLocks.current.add(name); else navigationLocks.current.delete(name); }, []);
  const refreshNotifications = useCallback(() => setNotificationEpoch(n => n + 1), []);
  function navigationReady() { if (!navigationLocks.current.size) return true; setMessage(`请先保存或明确放弃协作侧输入：${[...navigationLocks.current].join("、")}。切换标签仍可继续填写。`); return false; }
  const ownerRef = useRef<Account | null>(null), storeRef = useRef<EditorStore | null>(null), accountGeneration = useRef(0), resourceGeneration = useRef(0), listGeneration = useRef(0), sessionGeneration = useRef(0), openGeneration = useRef(0), configGeneration = useRef(0), searchRef = useRef(search), offsetRef = useRef(offset);
  const [epochs, setEpochs] = useState({ account: 0, resource: 0 });
  const [uploads, setUploads] = useState(() => new Map<string, import("./uploads").UploadDraft>());
  const state = useSyncExternalStore(store?.subscribe || emptySubscribe, store?.getSnapshot || emptySnapshot, emptySnapshot);
  const createPending = useRef<{ id: string; operationId: string; } | null>(null), deletePending = useRef<{ baseVersion: number; operationId: string; } | null>(null);
  const replaceOwner = useCallback((next: Account | null) => {
    if (next?.id === ownerRef.current?.id) return;
    navigationLocks.current.clear(); setTargetAssessmentId(null);
    const previous = ownerRef.current; accountGeneration.current++; resourceGeneration.current++; listGeneration.current++; openGeneration.current++; configGeneration.current++; setUploads(new Map());
    setEpochs({ account: accountGeneration.current, resource: resourceGeneration.current }); storeRef.current?.dispose(); storeRef.current = null; setStore(null); setSelection(noSelection); setPlans([]); setConfig(null); setSettings(false); setMessage(""); searchRef.current = ""; offsetRef.current = 0; setSearch(""); setOffset(0); setDeleteConfirm(false); createPending.current = null; deletePending.current = null;
    setLoading(false); if (previous) { try { clearOwnerRecovery(localStorage, previous.id); } catch { } }
    ownerRef.current = next; setOwner(next);
  }, []);
  const refreshConfig = useCallback(async () => {
    const token = accountGeneration.current, request = ++configGeneration.current; if (!ownerRef.current) return;
    try { const value = await workspaceApi<ModelConfigView>("model"); if (token === accountGeneration.current && request === configGeneration.current) setConfig(previous => previous && previous.version > value.version ? previous : value); }
    catch (error) { if (token === accountGeneration.current && request === configGeneration.current) { if ((error as WorkspaceError).code === "UNAUTHORIZED") replaceOwner(null); else setMessage((error as Error).message); } }
  }, [replaceOwner]);
  const refreshPlans = useCallback(async () => {
    const token = accountGeneration.current, listToken = ++listGeneration.current; if (!ownerRef.current) return;
    try { const result = await workspaceApi<PlanSummary[]>(`plans?search=${encodeURIComponent(searchRef.current)}&limit=50&offset=${offsetRef.current}`); if (token === accountGeneration.current && listToken === listGeneration.current) setPlans(result); }
    catch (error) { if (token === accountGeneration.current && listToken === listGeneration.current) setMessage((error as Error).message); }
  }, []);
  const refreshCurrent = useCallback(async () => {
    const active = storeRef.current, token = accountGeneration.current, resource = resourceGeneration.current; if (!active || active.state.pending || active.state.phase === "saving") return;
    const base = active.state.saved;
    try { const result = await workspaceApi<ShootPlan>(`plans/${base.id}`); if (token === accountGeneration.current && resource === resourceGeneration.current) { if (result.version > active.state.saved.version) active.integrateExternal(base, result); else active.refreshMetadata(result); } }
    catch (error) { if (token === accountGeneration.current && resource === resourceGeneration.current) setMessage((error as Error).message); }
  }, []);
  useEffect(() => { if (ownerRef.current) void refreshCurrent(); }, [config?.version, config?.capabilities.text, refreshCurrent]);
  const revalidate = useCallback(async () => {
    const token = ++sessionGeneration.current;
    try { const account = await workspaceApi<Account>("auth/session"); if (token !== sessionGeneration.current) return; replaceOwner(account); await refreshConfig(); await refreshPlans(); await refreshCurrent(); }
    catch (error) { if (token === sessionGeneration.current) { if ((error as WorkspaceError).code === "UNAUTHORIZED") replaceOwner(null); else setMessage((error as Error).message); } }
    finally { if (token === sessionGeneration.current) setBooting(false); }
  }, [replaceOwner, refreshConfig, refreshPlans, refreshCurrent]);
  const invalidateSession = useCallback(() => { sessionGeneration.current++; }, []);
  useEffect(() => { queueMicrotask(() => void revalidate()); const focus = () => void revalidate(); const storage = (e: StorageEvent) => { if (e.key === "hikari:planner:invalidate") void revalidate(); }; window.addEventListener("focus", focus); window.addEventListener("storage", storage); return () => { invalidateSession(); storeRef.current?.dispose(); window.removeEventListener("focus", focus); window.removeEventListener("storage", storage); }; }, [revalidate, invalidateSession]);
  useEffect(() => { if (owner) void refreshPlans(); }, [notificationEpoch, owner, refreshPlans]);
  useEffect(() => { if (!owner) return; const timer = setTimeout(() => void refreshPlans(), 250); return () => clearTimeout(timer); }, [owner, search, offset, refreshPlans]);
  useEffect(() => { if (!store || state?.phase !== "dirty") return; const timer = setTimeout(() => void store.save(), 1200); return () => clearTimeout(timer); }, [store, state]);
  useEffect(() => { if (state?.saved.version) { void refreshPlans(); try { localStorage.setItem("hikari:planner:invalidate", crypto.randomUUID()); } catch { } } }, [state?.saved.version, refreshPlans]);
  useEffect(() => { const warn = (e: BeforeUnloadEvent) => { if (storeRef.current?.dirty || storeRef.current?.state.pending || uploads.size || navigationLocks.current.size) e.preventDefault(); }; window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn); }, [uploads]);
  function mountPlan(plan: ShootPlan) {
    const account = ownerRef.current; if (!account) return;
    storeRef.current?.dispose(); resourceGeneration.current++; openGeneration.current++; let recovery: Recovery | null = null;
    try { const raw = localStorage.getItem(recoveryKey(account.id, plan.id)); if (raw) { const parsed = JSON.parse(raw) as Recovery; planContentSchema.parse(parsed.draft); contentOf(parsed.saved); if (parsed.saved.id === plan.id) recovery = parsed; } } catch { }
    const token = accountGeneration.current, resource = resourceGeneration.current;
    setEpochs({ account: accountGeneration.current, resource: resourceGeneration.current });
    const next = new EditorStore(plan, async (id, pending) => {
      const result = await workspaceApi<PlanUpdateResult>(`plans/${id}`, "PATCH", { baseVersion: pending.baseVersion, operationId: pending.operationId, operations: pending.operations });
      if (token !== accountGeneration.current || resource !== resourceGeneration.current) throw new Error("编辑上下文已切换"); return result;
    }, value => { if (token !== accountGeneration.current || resource !== resourceGeneration.current) return; try { const key = recoveryKey(account.id, plan.id); if (value) localStorage.setItem(key, JSON.stringify(value)); else localStorage.removeItem(key); } catch { setMessage("浏览器未能保存恢复副本，请保持页面打开并保存到服务器"); } }, recovery);
    storeRef.current = next; setStore(next); setSelection(noSelection); setSide("editor"); setMessage(""); setDeleteConfirm(false); deletePending.current = null;
  }
  async function openPlan(id: string, assessmentId?: string) {
    if (id === storeRef.current?.state.saved.id) { setTargetAssessmentId(assessmentId || null); if (assessmentId) setSide("collaboration"); return; }
    if (!navigationReady()) return;
    const token = accountGeneration.current, request = ++openGeneration.current; setLoading(true); setMessage("");
    try { const plan = await workspaceApi<ShootPlan>(`plans/${id}`); if (token === accountGeneration.current && request === openGeneration.current && navigationReady()) { mountPlan(plan); setTargetAssessmentId(assessmentId || null); if (assessmentId) setSide("collaboration"); } }
    catch (error) { if (token === accountGeneration.current && request === openGeneration.current) setMessage((error as Error).message); }
    finally { if (token === accountGeneration.current && (request === openGeneration.current || storeRef.current?.state.saved.id === id)) setLoading(false); }
  }
  async function create(): Promise<ShootPlan | null> {
    if (loading || !navigationReady()) return null; const token = accountGeneration.current; setLoading(true);
    if (!createPending.current) createPending.current = { id: crypto.randomUUID(), operationId: crypto.randomUUID() };
    try { const result = await workspaceApi<PlanUpdateResult>("plans", "POST", { ...createPending.current, baseVersion: 0, plan: planContentSchema.parse({}) }); if (token !== accountGeneration.current) return null; createPending.current = null; if (!navigationReady()) { void refreshPlans(); return null; } mountPlan(result.plan); void refreshPlans(); return result.plan; }
    catch (error) { if (token === accountGeneration.current) { if (!(error as WorkspaceError).ambiguous) createPending.current = null; setMessage(`${(error as Error).message}${createPending.current ? "；再次新建将确认同一请求" : ""}`); } }
    finally { if (token === accountGeneration.current) setLoading(false); }
    return null;
  }
  async function reuseInNewPlan(entry: import("@/domain/workspace/library").LibraryEntry) {
    if (entry.status !== "adopted" || entry.content.kind === "memory") throw Error("请选择已采纳地点或机位");
    const token = accountGeneration.current;
    const plan = await create(); if (!plan || token !== accountGeneration.current) return;
    const resource = resourceGeneration.current, active = storeRef.current;
    try {
      const result = await workspaceApi<PlanUpdateResult>("library", "POST", { action: "reuse", kind: entry.content.kind, id: entry.id, baseVersion: entry.version, operationId: crypto.randomUUID(), planId: plan.id, planVersion: plan.version });
      if (token !== accountGeneration.current || resource !== resourceGeneration.current) return;
      active?.integrateExternal(plan, result.plan); void refreshPlans(); setMessage("已新建计划并复用私人地点");
    } catch (e) { if (token === accountGeneration.current && resource === resourceGeneration.current) { setMessage(`${(e as Error).message}；新计划已保留，可在私人库重新复用`); void refreshCurrent(); } }
  }
  async function remove() {
    const active = storeRef.current; if (!active || loading || !navigationReady()) return; const token = accountGeneration.current, resource = resourceGeneration.current; setLoading(true);
    try {
      await active.save(); if (token !== accountGeneration.current || resource !== resourceGeneration.current) return;
      if (active.dirty || active.state.pending || active.state.phase === "conflict") { setMessage("先保存或处理当前修改，再删除计划"); return; }
      if (!deletePending.current) deletePending.current = { baseVersion: active.state.saved.version, operationId: crypto.randomUUID() };
      await workspaceApi(`plans/${active.state.saved.id}`, "DELETE", deletePending.current);
      if (token !== accountGeneration.current || resource !== resourceGeneration.current) return;
      try { localStorage.removeItem(recoveryKey(ownerRef.current!.id, active.state.saved.id)); localStorage.setItem("hikari:planner:invalidate", crypto.randomUUID()); } catch { }
      active.dispose(); storeRef.current = null; resourceGeneration.current++; setEpochs({ account: accountGeneration.current, resource: resourceGeneration.current }); setStore(null); setSelection(noSelection); setDeleteConfirm(false); deletePending.current = null; void refreshPlans();
    } catch (error) { if (token === accountGeneration.current && resource === resourceGeneration.current) { if (!(error as WorkspaceError).ambiguous) deletePending.current = null; setMessage(`${(error as Error).message}；计划仍保留在本页`); void refreshCurrent(); } }
    finally { if (token === accountGeneration.current) setLoading(false); }
  }
  return <main className="planner-app">
    <header className="planner-masthead">
      <Link href="/" prefetch={false}>← 逐光日刊</Link>
      <span>HIKARI / 策划簿</span>{owner && <button onClick={() => setSettings(!settings)}>{owner.username} · 设置</button>}</header>{booting ? <p className="planner-loading">正在打开策划簿…</p> : !owner ? <>
        <p role="alert">{message}</p>
        <AccountGate onAccount={account => { sessionGeneration.current++; replaceOwner(account); setBooting(false); void refreshConfig(); void refreshPlans(); try { localStorage.setItem("hikari:planner:invalidate", crypto.randomUUID()); } catch { } }} />
      </> : <PlannerContext.Provider value={{ owner, accountGeneration: epochs.account, resourceGeneration: epochs.resource, isCurrent: (account, resource) => account === accountGeneration.current && resource === resourceGeneration.current, editor: store, state, dirty: !!store?.dirty, selection, select: setSelection, save: async () => { await storeRef.current?.save(); }, integrateExternal: (base, plan) => storeRef.current?.integrateExternal(base, plan), config, refreshConfig, refreshPlans, refreshCurrent, uploads, reuseInNewPlan, openPlan, createPlan: create, targetAssessmentId, notificationEpoch, refreshNotifications, lockNavigation }}>{settings && <Settings key={`${owner.id}:${epochs.account}`} onClose={() => setSettings(false)} onLogout={() => { sessionGeneration.current++; replaceOwner(null); }} />}{NotificationPanel && <NotificationPanel key={owner.id} />}<nav className="planner-shelf" aria-label="计划列表">
        <div>
          <p className="planner-eyebrow">MY NOTEBOOKS</p>
          <button disabled={loading} onClick={() => void create()}>＋ 新建计划</button>
        </div>
        <label>查找计划<input aria-label="查找计划" type="search" value={search} maxLength={200} onChange={e => { searchRef.current = e.target.value; offsetRef.current = 0; setSearch(e.target.value); setOffset(0); }} placeholder="名称、地点或正文" />
        </label>
        <div className="planner-plan-list">{plans.map(plan => <button className={state?.saved.id === plan.id ? "is-current" : ""} key={plan.id} disabled={loading} onClick={() => void openPlan(plan.id)}>
          <b>{plan.title || "未命名计划"}</b>
          <small>{statusNames[plan.status]} · v{plan.version}{plan.unreadAssessmentCount > 0 && ` · 未读评估 ${plan.unreadAssessmentCount}`}</small>
        </button>)}{!plans.length && <small>{search ? "未找到计划" : "还没有保存的计划"}</small>}</div>
        <div className="planner-row">
          <button disabled={offset === 0} onClick={() => { offsetRef.current = Math.max(0, offset - 50); setOffset(offsetRef.current); }}>上一组</button>
          <button disabled={plans.length < 50} onClick={() => { offsetRef.current = offset + 50; setOffset(offsetRef.current); }}>下一组</button>
        </div>
      </nav>
        <div className="planner-toolbar">
          <div role="status" aria-live="polite" data-testid="save-status">{state ? `${state.message} · 版本 ${state.saved.version}` : "选择或新建一页"}</div>
          <button disabled={!store || state?.phase === "saving" || !!state?.conflicts.length || loading} onClick={() => void store?.save()}>{state?.pending ? "确认并重试保存" : "保存"}</button>{store && <button className="planner-quiet" onClick={() => setDeleteConfirm(!deleteConfirm)}>删除计划</button>}{deleteConfirm && <span className="planner-delete-confirm">删除计划、图片引用与全部历史？ <button className="planner-danger" disabled={loading} onClick={() => void remove()}>确认删除计划</button>
          </span>}</div>
        <p className="planner-workspace-message" role="alert">{message}</p>
        <nav className="planner-side-tabs" aria-label="策划簿两侧">
          <button aria-pressed={side === "editor"} onClick={() => setSide("editor")}>计划编辑</button>
          <button aria-pressed={side === "collaboration"} onClick={() => setSide("collaboration")}>Agent 与资料</button>
        </nav>
        <div className="planner-spread" data-side={side}>
          <section className="planner-editor-side" aria-label="计划编辑侧">
            <ConflictPanel />
            <PlanEditor key={`${owner.id}:${state?.saved.id || "empty"}`} />
          </section>
          <aside className="planner-collaboration-side" aria-label="协作上下文侧">
            <CollaborationPanel key={`${owner.id}:${state?.saved.id || "empty"}`} />
          </aside>
        </div>
      </PlannerContext.Provider>}</main>;
}
