"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentType } from "react";
import { planContentSchema, planDraftContentSchema, type ShootPlan, type PlanSummary, type PlanDraft, type PlanCommitResult } from "@/domain/workspace/plans";
import { workspaceApi, WorkspaceError } from "./api";
import { clearOwnerRecovery, contentOf, EditorStore, recoveryKey, type Recovery } from "./editor-state";
import { PlannerContext, type PlannerSelection } from "./context";
import { useWorkspaceAccount } from "./account";
import { capturePaperSelection, restorePaperSelection, type PaperSelection } from "./paper-writing";
import { PagedPaper, turnToPaperAnchor } from "./paged-paper";
import { PaperFileStack, mergePaperFiles } from "./paper-file-stack";
import { PlanEditor, statusNames } from "./editor";
import { AssessmentPanel } from "./assessment-panel";
import { FeedbackPanel } from "./feedback-panel";
import { LibraryPanel } from "./library-panel";
import { ConflictPanel, HistoryPanel } from "./history";
type Account = { id: string; username: string; };
const emptySubscribe = () => () => { }, emptySnapshot = () => null;
const noSelection = { blockId: null, assetId: null, annotationId: null };
/** Supply a mounted collaboration panel in T06b; it shares this provider with the editor. */
export function PlannerWorkspace({ CollaborationPanel = HistoryPanel, NotificationPanel }: { CollaborationPanel?: ComponentType; NotificationPanel?: ComponentType<{onUnreadCount?:(count:number|null)=>void}>; }) {
  const { owner, booting, config, refreshConfig } = useWorkspaceAccount();
  const [plans, setPlans] = useState<PlanSummary[]>([]), [search, setSearch] = useState(""), [store, setStore] = useState<EditorStore | null>(null), [selection, setSelection] = useState<PlannerSelection>(noSelection), [side, setSide] = useState<"editor" | "collaboration">("editor"), [message, setMessage] = useState(""), [loading, setLoading] = useState(false), [deleteConfirm, setDeleteConfirm] = useState(false);
  const [leafFace,setLeafFace]=useState<"front"|"review"|"back"|"history"|"pocket">("front"), [libraryEpoch,setLibraryEpoch]=useState(0), [directoryOpen,setDirectoryOpen]=useState(false);
  const [leafMotion,setLeafMotion]=useState("rest");
  const leafRef=useRef<HTMLDivElement>(null);
  const [unreadState, setUnreadState] = useState<{id:string|null;count:number|null}>({id:null,count:null}), [libraryVisible,setLibraryVisible]=useState(false);
  const [morePlans,setMorePlans]=useState(false),[listBusy,setListBusy]=useState(false),[listError,setListError]=useState("");
  const listBusyRef=useRef(false),loadedPlanCount=useRef(50);
  const [assessmentFocusEpoch,setAssessmentFocusEpoch]=useState(0);
  const [targetAssessmentId, setTargetAssessmentId] = useState<string | null>(null), [notificationEpoch, setNotificationEpoch] = useState(0);
  const padRef = useRef<HTMLDialogElement>(null), padPullRef = useRef<HTMLButtonElement>(null), padScroll = useRef(0), padFocusPending = useRef(false);
  const padReturnFocus = useRef<HTMLElement | null>(null), padReturnRange = useRef<PaperSelection | null>(null);
  const [catalogueHost, setCatalogueHost] = useState<HTMLDivElement | null>(null);
  function changeSide(next: "editor" | "collaboration") { padFocusPending.current = true; setSide(next); }
  useLayoutEffect(() => {
    if (side === "collaboration") { if (!padRef.current?.open) padRef.current?.showModal(); }
    else if (padRef.current?.open) {
      padRef.current.close();
      if (padFocusPending.current) {
        (padReturnFocus.current?.isConnected ? padReturnFocus.current : padPullRef.current)?.focus({preventScroll:true});
        if (leafRef.current) restorePaperSelection(padReturnRange.current,leafRef.current);
      }
    }
    padFocusPending.current = false;
  }, [side]);
  function jump(selector: string) { setLibraryVisible(!store);setDirectoryOpen(false); requestAnimationFrame(()=>turnToPaperAnchor(leafRef.current?.querySelector(selector)||null)); }
  const navigationLocks = useRef(new Set<string>());
  const lockNavigation = useCallback((name: string, locked: boolean) => { if (locked) navigationLocks.current.add(name); else navigationLocks.current.delete(name); }, []);
  const refreshNotifications = useCallback(() => setNotificationEpoch(n => n + 1), []);
  function navigationReady() { if (!navigationLocks.current.size) return true; setMessage(`请先保存或明确放弃协作侧输入：${[...navigationLocks.current].join("、")}。收回纸页仍可继续填写。`); return false; }
  const ownerRef = useRef<Account | null>(null), storeRef = useRef<EditorStore | null>(null), accountGeneration = useRef(0), resourceGeneration = useRef(0), listGeneration = useRef(0), openGeneration = useRef(0), searchRef = useRef(search);
  const [epochs, setEpochs] = useState({ account: 0, resource: 0 });
  const [uploads, setUploads] = useState(() => new Map<string, import("./uploads").UploadDraft>());
  const state = useSyncExternalStore(store?.subscribe || emptySubscribe, store?.getSnapshot || emptySnapshot, emptySnapshot);
  const unreadCount=unreadState.id===state?.saved.id?unreadState.count:null;
  const setUnreadCount=useCallback((count:number|null)=>setUnreadState({id:storeRef.current?.state.saved.id||null,count}),[]);
  useEffect(()=>{if(leafFace!=="front"&&!(leafFace==="review"&&targetAssessmentId)){const frame=requestAnimationFrame(()=>turnToPaperAnchor(leafRef.current?.querySelector(({review:'[data-tail="assessment"]',back:'[data-tail="feedback"]',history:'[data-tail="history"]',pocket:'[data-tail="library"]'} as const)[leafFace])||null));return()=>cancelAnimationFrame(frame);}},[leafFace,state?.saved.id,targetAssessmentId]);
  const createPending = useRef<{ id: string; operationId: string; } | null>(null), deletePending = useRef<{ baseVersion: number; operationId: string; } | null>(null);
  const replaceOwner = useCallback((next: Account | null) => {
    if (next?.id === ownerRef.current?.id) return;
    navigationLocks.current.clear(); setTargetAssessmentId(null); setUnreadState({id:null,count:null});setLibraryVisible(false); setSide("editor"); setLeafFace("front"); setDirectoryOpen(false); padScroll.current = 0; padFocusPending.current = false;
    const previous = ownerRef.current; accountGeneration.current++; resourceGeneration.current++; listGeneration.current++; openGeneration.current++; setUploads(new Map());
    setEpochs({ account: accountGeneration.current, resource: resourceGeneration.current }); storeRef.current?.dispose(); storeRef.current = null; setStore(null); setSelection(noSelection); setPlans([]); setMessage(""); searchRef.current = ""; loadedPlanCount.current=50;setMorePlans(false);listBusyRef.current=false;setListBusy(false);setListError("");setSearch(""); setDeleteConfirm(false); createPending.current = null; deletePending.current = null;
    setLoading(false); if (previous) { try { clearOwnerRecovery(localStorage, previous.id); } catch { } }
    ownerRef.current = next;
  }, []);
  const refreshPlans = useCallback(async (more=false) => {
    if (!ownerRef.current || (more&&listBusyRef.current)) return;
    const token=accountGeneration.current,listToken=++listGeneration.current;
    listBusyRef.current=true;setListBusy(true);setListError("");
    const requested=more?loadedPlanCount.current+50:loadedPlanCount.current;
    try {
      let result:PlanSummary[]=[],last:PlanSummary[]=[];
      for(let offset=0;offset<requested;offset+=50){last=await workspaceApi<PlanSummary[]>(`plans?search=${encodeURIComponent(searchRef.current)}&limit=50&offset=${offset}`);if(token!==accountGeneration.current||listToken!==listGeneration.current)return;result=mergePaperFiles(result,last);if(last.length<50)break;}
      if(token===accountGeneration.current&&listToken===listGeneration.current){loadedPlanCount.current=Math.max(50,Math.ceil(result.length/50)*50);setPlans(result);setMorePlans(last.length===50);}
    } catch(error){if(token===accountGeneration.current&&listToken===listGeneration.current)setListError((error as Error).message);}
    finally{if(token===accountGeneration.current&&listToken===listGeneration.current){listBusyRef.current=false;setListBusy(false);}}
  }, []);
  const refreshCurrent = useCallback(async () => {
    const active = storeRef.current, token = accountGeneration.current, resource = resourceGeneration.current; if (!active || active.state.pending || active.state.phase === "saving") return;
    const base = active.state.saved;
    try { const result = await workspaceApi<PlanDraft>(`plans/${base.id}/draft`); if (token === accountGeneration.current && resource === resourceGeneration.current) { active.integrateDraft(active.state.serverDraft,result); active.refreshMetadata(result.saved); } }
    catch (error) { if (token === accountGeneration.current && resource === resourceGeneration.current) setMessage((error as Error).message); }
  }, []);
  useEffect(() => { if (ownerRef.current) void refreshCurrent(); }, [config?.version, config?.capabilities.text, refreshCurrent]);
  useLayoutEffect(() => { replaceOwner(owner); }, [owner, replaceOwner]);
  useEffect(() => { if (owner) { void refreshPlans(); void refreshCurrent(); } }, [owner, refreshPlans, refreshCurrent]);
  const dispose = useCallback(() => { accountGeneration.current++; resourceGeneration.current++; storeRef.current?.dispose(); }, []);
  useEffect(() => {
    const refresh = () => { void refreshPlans(); void refreshCurrent(); };
    const storage = (event: StorageEvent) => { if (event.key === "hikari:planner:records" || event.key === null) refresh(); };
    window.addEventListener("focus", refresh); window.addEventListener("storage", storage);
    return () => { dispose(); window.removeEventListener("focus", refresh); window.removeEventListener("storage", storage); };
  }, [refreshPlans, refreshCurrent, dispose]);
  useEffect(() => {if(owner)void refreshPlans();},[notificationEpoch,owner,refreshPlans]);
  useEffect(() => { if (!owner) return; const timer = setTimeout(() => void refreshPlans(), 250); return () => clearTimeout(timer); }, [owner, search, refreshPlans]);
  useEffect(() => { if (!store || state?.phase !== "dirty") return; const timer = setTimeout(() => void store.stash().catch(() => undefined), 1200); return () => clearTimeout(timer); }, [store, state]);
  useEffect(() => { if (state?.saved.id) { void refreshPlans(); try { localStorage.setItem("hikari:planner:records", crypto.randomUUID()); } catch { } } }, [state?.saved.id, state?.saved.version, state?.draftVersion, refreshPlans]);
  useEffect(() => { const warn = (e: BeforeUnloadEvent) => { if (storeRef.current?.dirty || storeRef.current?.state.pending || storeRef.current?.state.pendingStash || uploads.size || navigationLocks.current.size) e.preventDefault(); }; window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn); }, [uploads]);
  function mountPlan(draft: PlanDraft) {
    const plan=draft.plan;
    setLeafFace("front");setLibraryVisible(false); setDirectoryOpen(false); setLeafMotion("extract");
    const account = ownerRef.current; if (!account) return;
    storeRef.current?.dispose(); resourceGeneration.current++; openGeneration.current++; let recovery: Recovery | null = null;
    try { const raw = localStorage.getItem(recoveryKey(account.id, plan.id)); if (raw) { const parsed = JSON.parse(raw) as Recovery; planDraftContentSchema.parse(parsed.draft); contentOf(parsed.saved); if (parsed.saved.id === plan.id) recovery = parsed; } } catch { }
    const token = accountGeneration.current, resource = resourceGeneration.current;
    setEpochs({ account: accountGeneration.current, resource: resourceGeneration.current });
    const next = new EditorStore(plan, null, value => { if (token !== accountGeneration.current || resource !== resourceGeneration.current) return; try { const key = recoveryKey(account.id, plan.id); if (value) localStorage.setItem(key, JSON.stringify(value)); else localStorage.removeItem(key); } catch { setMessage("浏览器未能保存恢复副本，请保持页面打开并保存到服务器"); } }, recovery, {initial:draft,stash:(id,input)=>workspaceApi<PlanDraft>(`plans/${id}/draft`,"PUT",input),commit:(id,input)=>workspaceApi<PlanCommitResult>(`plans/${id}/commit`,"POST",input)});
    storeRef.current = next; setStore(next); setSelection(noSelection); changeSide("editor"); setMessage(""); setDeleteConfirm(false); deletePending.current = null;
  }
  async function openPlan(id: string, assessmentId?: string) {
    if (id === storeRef.current?.state.saved.id) { setLibraryVisible(false);if(assessmentId)setAssessmentFocusEpoch(n=>n+1); setTargetAssessmentId(assessmentId || null); if (assessmentId) { setLeafFace("review"); changeSide("editor"); setDirectoryOpen(false); }; return; }
    if (!navigationReady()) return;
    if(storeRef.current){try{await storeRef.current.stash();}catch{setMessage("请先重试暂存并处理差异，输入已保留");return;}if(storeRef.current.state.pending||storeRef.current.state.pendingStash||storeRef.current.state.conflicts.length)return;}
    const token = accountGeneration.current, request = ++openGeneration.current; setLoading(true); setMessage("");
    try { setLeafMotion("return"); const plan = await workspaceApi<PlanDraft>(`plans/${id}/draft`); if (token === accountGeneration.current && request === openGeneration.current && navigationReady()) { mountPlan(plan); setTargetAssessmentId(assessmentId || null); if (assessmentId) { setLeafFace("review"); changeSide("editor"); setDirectoryOpen(false); }; } }
    catch (error) { if (token === accountGeneration.current && request === openGeneration.current) setMessage((error as Error).message); }
    finally { if (token === accountGeneration.current && (request === openGeneration.current || storeRef.current?.state.saved.id === id)) setLoading(false); }
  }
  async function create(): Promise<ShootPlan | null> {
    if (loading || !navigationReady()) return null; if(storeRef.current){try{await storeRef.current.stash();}catch{return null;}if(storeRef.current.state.pending||storeRef.current.state.pendingStash||storeRef.current.state.conflicts.length)return null;} const token = accountGeneration.current; setLoading(true);
    if (!createPending.current) createPending.current = { id: crypto.randomUUID(), operationId: crypto.randomUUID() };
    try { const result = await workspaceApi<PlanDraft>("plans/drafts", "POST", { ...createPending.current, baseVersion: 0, plan: planContentSchema.parse({}) }); if (token !== accountGeneration.current) return null; createPending.current = null; if (!navigationReady()) { void refreshPlans(); return null; } mountPlan(result); void refreshPlans(); return result.plan; }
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
      const result = await workspaceApi<import("@/domain/workspace/plans").DraftUpdateResult>("library", "POST", { action: "reuse", kind: entry.content.kind, id: entry.id, baseVersion: entry.version, operationId: crypto.randomUUID(), planId: plan.id, planVersion: plan.version,baseDraftVersion:active?.state.draftVersion });
      if (token !== accountGeneration.current || resource !== resourceGeneration.current) return;
      active?.integrateDraft(plan, result); void refreshPlans(); setMessage("已新建计划并复用私人地点");
    } catch (e) { if (token === accountGeneration.current && resource === resourceGeneration.current) { setMessage(`${(e as Error).message}；新计划已保留，可在私人库重新复用`); void refreshCurrent(); } }
  }
  async function remove() {
    const active = storeRef.current; if (!active || loading || !navigationReady()) return; const token = accountGeneration.current, resource = resourceGeneration.current; setLoading(true);
    try {
      await active.stash(); if (token !== accountGeneration.current || resource !== resourceGeneration.current) return;
      if (active.state.pendingStash || active.state.pending || active.state.phase === "conflict") { setMessage("先保存或处理当前修改，再删除计划"); return; }
      if (!deletePending.current) deletePending.current = { baseVersion: active.state.saved.version, operationId: crypto.randomUUID() };
      await workspaceApi(`plans/${active.state.saved.id}`, "DELETE", deletePending.current);
      if (token !== accountGeneration.current || resource !== resourceGeneration.current) return;
      try { localStorage.removeItem(recoveryKey(ownerRef.current!.id, active.state.saved.id)); localStorage.setItem("hikari:planner:records", crypto.randomUUID()); } catch { }
      active.dispose(); storeRef.current = null; resourceGeneration.current++; setEpochs({ account: accountGeneration.current, resource: resourceGeneration.current }); setStore(null); setSelection(noSelection); setDeleteConfirm(false); deletePending.current = null; void refreshPlans();
    } catch (error) { if (token === accountGeneration.current && resource === resourceGeneration.current) { if (!(error as WorkspaceError).ambiguous) deletePending.current = null; setMessage(`${(error as Error).message}；计划仍保留在本页`); void refreshCurrent(); } }
    finally { if (token === accountGeneration.current) setLoading(false); }
  }
  return <div className="planner-app planner-bound-book">
    {booting ? <p className="planner-loading">正在打开策划簿…</p> : !owner ? <section className="planner-welcome-page">
      <p className="planner-eyebrow">FIELD NOTES / 逐光随身记录</p><h2>下一次出发，<br />从这一页开始。</h2><p>在书页里记下地点、灵感与样片。登录后可继续你的图文计划。</p><p>从主页顶栏登录或注册账户后打开你的档案。</p>
    </section> : <PlannerContext.Provider value={{ owner, accountGeneration: epochs.account, resourceGeneration: epochs.resource, isCurrent: (account, resource) => account === accountGeneration.current && resource === resourceGeneration.current, editor: store, state, dirty: !!store?.dirty, selection, select: setSelection, save: async () => { await storeRef.current?.save(); }, integrateExternal: (base, plan) => storeRef.current?.integrateExternal(base, plan), config, refreshConfig, refreshPlans, refreshCurrent, uploads, reuseInNewPlan, openPlan, createPlan: create, targetAssessmentId, notificationEpoch, refreshNotifications, lockNavigation }}>
      <div className="planner-book-interior" data-side={side} data-directory={directoryOpen} inert={side === "collaboration"}>
        <button className="planner-mobile-directory" onClick={()=>setDirectoryOpen(!directoryOpen)}>{directoryOpen?"返回策划书页 ↗":"☷ 策划案与机位册"}</button>
        <aside className="planner-directory" aria-label="策划簿目录">
          <p className="planner-eyebrow">HIKARI / INDEX</p><h2>出发档案</h2>
          <button disabled={loading} onClick={() => void create()}>＋ 新建计划</button>
          <label>查找计划<input aria-label="查找计划" type="search" value={search} maxLength={200} onChange={e => { searchRef.current=e.target.value;loadedPlanCount.current=50;listGeneration.current++;setPlans([]);setMorePlans(false);setSearch(e.target.value); }} placeholder="名称、地点或正文" /></label>
          <div className="planner-plan-list"><PaperFileStack items={plans} label="计划目录" resetKey={search} currentId={state?.saved.id} busy={listBusy} more={morePlans} error={listError} onMore={()=>void refreshPlans(true)} onOpen={plan=>void openPlan(plan.id)} render={plan=><><b>{plan.title||"未命名计划"}</b><small>{statusNames[plan.status]} · {plan.version===0?"尚未保存版本":`v${plan.version}`}{plan.unsaved&&" · 草稿"}{plan.unreadAssessmentCount>0&&` · 未读评估 ${plan.unreadAssessmentCount}`}</small><span className="planner-file-open">打开档案 ↗</span></>}/></div>
          <div ref={setCatalogueHost} className="planner-spot-catalogue" />
          <button onClick={()=>jump('[data-tail="library"]')}>私人资料 · 候选与来源 ↗</button>
          {NotificationPanel&&<NotificationPanel key={`${owner.id}:${state?.saved.id||"global"}`} onUnreadCount={setUnreadCount}/>}
        </aside>
        <main ref={leafRef} className="planner-writing-page" data-motion={leafMotion} onAnimationEnd={()=>setLeafMotion("rest")}>
          <div className="planner-toolbar">
            <span className="planner-book-mark">逐光 · 策划案</span><div role="status" aria-live="polite" data-testid="save-status">{state?`${state.message}${state.saved.version?` · 已保存版本 ${state.saved.version}`:" · 尚未保存版本"}`:"选择或新建计划"}</div>
            <button disabled={!store||state?.phase==="saving"||!!state?.conflicts.length||loading} onClick={()=>void store?.save()}>{state?.phase==="saving"?"保存中…":state?.pending?"确认并重试保存":"保存版本"}</button>
            <button disabled={!store} onClick={()=>jump('[data-tail="assessment"]')}>案尾{unreadCount!==null?` · 未读 ${unreadCount}`:""} ↓</button>
            {store&&<button className="planner-quiet" onClick={()=>setDeleteConfirm(!deleteConfirm)}>删除计划</button>}
          </div>
          {deleteConfirm&&<div className="planner-delete-confirm">删除计划、图片引用与全部历史？ <button className="planner-danger" disabled={loading} onClick={()=>void remove()}>确认删除计划</button><button onClick={()=>setDeleteConfirm(false)}>保留计划</button></div>}
          <p className="planner-workspace-message" role="alert">{message}</p>
          <PagedPaper label="策划簿" resetKey={state?.saved.id||"empty"} singlePage={!store&&!libraryVisible}>
            {!store&&!libraryVisible&&<section className="planner-empty-page"><p className="planner-eyebrow">A NEW DEPARTURE</p><h2>下一次出发，<br/>从这一页开始。</h2><p>从左侧档案中打开策划案或机位，<br/>也可以新建一份计划。</p></section>}
            <section hidden={!store||libraryVisible} className="planner-editor-side" aria-label="计划编辑侧"><ConflictPanel/><PlanEditor key={`${owner.id}:${state?.saved.id||"empty"}`}/></section>
            <section hidden={!store||libraryVisible} className="planner-plan-tail" data-tail="assessment" data-page-anchor="tail-assessment"><p className="planner-eyebrow">AFTER THE PLAN / 案尾</p><AssessmentPanel focusEpoch={assessmentFocusEpoch} key={`${owner.id}:${state?.saved.id||"empty"}`}/></section>
            <section hidden={!store||libraryVisible} className="planner-plan-tail" data-tail="feedback" data-page-anchor="tail-feedback"><FeedbackPanel key={`${owner.id}:${state?.saved.id||"empty"}`} onLibraryChanged={()=>setLibraryEpoch(n=>n+1)}/></section>
            <section hidden={!store&&!libraryVisible} className={`planner-plan-tail ${libraryVisible?"planner-library-file":""}`} data-tail="library" data-page-anchor="tail-library"><LibraryPanel key={owner.id} epoch={libraryEpoch} catalogueHost={catalogueHost} onInspect={()=>{setLibraryVisible(true);setDirectoryOpen(false);}}/></section>
            <section hidden={!store||libraryVisible} className="planner-plan-tail" data-tail="history" data-page-anchor="tail-history"><HistoryPanel key={`${owner.id}:${state?.saved.id||"empty"}`}/></section>
          </PagedPaper>
        </main>
        <button ref={padPullRef} className="planner-pad-pull" aria-label="取出拍纸本" aria-expanded={side==="collaboration"} onPointerDown={()=>{padReturnFocus.current=document.activeElement as HTMLElement;padReturnRange.current=capturePaperSelection();}} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){padReturnFocus.current=e.currentTarget;padReturnRange.current=capturePaperSelection();}}} onClick={()=>changeSide("collaboration")}><span className="planner-pad-front" aria-hidden="true"/><span className="planner-pad-caption"><b>拍纸本</b><small>AGENT ↗</small></span></button>
      </div>
      <dialog ref={padRef} className="planner-agent-dialog" aria-label="独立 Agent 拍纸本" onCancel={e=>{e.preventDefault();changeSide("editor");}} onClose={()=>{if(side!=="editor")changeSide("editor");}}>
        <div className="planner-pad-heading"><span>随手拍纸本 <small>FIELD PAD / AGENT</small></span><button onClick={()=>changeSide("editor")}>收回 · 返回书页</button></div>
        <CollaborationPanel key={`${owner.id}:${state?.saved.id||"empty"}`}/>
      </dialog>
    </PlannerContext.Provider>}</div>;
}
