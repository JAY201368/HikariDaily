"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentType } from "react";
import { planContentSchema, planDraftContentSchema, type ShootPlan, type PlanSummary, type PlanDraft, type PlanCommitResult } from "@/domain/workspace/plans";
import { workspaceApi, WorkspaceError } from "./api";
import { clearOwnerRecovery, contentOf, EditorStore, operationsBetween, recoveryKey, type Recovery } from "./editor-state";
import { PlannerContext, type PlannerSelection } from "./context";
import { useWorkspaceAccount } from "./account";
import { capturePaperSelection, restorePaperSelection, type PaperSelection } from "./paper-writing";
import { PagedPaper, turnToPaperAnchor } from "./paged-paper";
import { PaperFileStack, mergePaperFiles } from "./paper-file-stack";
import { PlanEditor, sectionNames, statusNames } from "./editor";
import { PlanLocationSearch } from "./location-search";
import { AssessmentPanel } from "./assessment-panel";
import { FeedbackPanel } from "./feedback-panel";
import { LibraryPanel } from "./library-panel";
import { ConflictPanel, HistoryPanel } from "./history";
import { DirectoryIcon } from "./directory-icon";
type Account = { id: string; username: string; };
const emptySubscribe = () => () => { }, emptySnapshot = () => null;
const noSelection = { blockId: null, assetId: null, annotationId: null };
const planChapters = Object.entries(sectionNames).map(([id, label]) => ({ id, label, target: `[data-section="${id}"] > header` }));
/** Supply a mounted collaboration panel in T06b; it shares this provider with the editor. */
export function PlannerWorkspace({ CollaborationPanel = HistoryPanel, NotificationPanel }: { CollaborationPanel?: ComponentType; NotificationPanel?: ComponentType<{onUnreadCount?:(count:number|null)=>void}>; }) {
  const { owner, booting, config, refreshConfig } = useWorkspaceAccount();
  const [plans, setPlans] = useState<PlanSummary[]>([]), [search, setSearch] = useState(""), [store, setStore] = useState<EditorStore | null>(null), [selection, setSelection] = useState<PlannerSelection>(noSelection), [side, setSide] = useState<"editor" | "collaboration">("editor"), [message, setMessage] = useState(""), [loading, setLoading] = useState(false), [deleteConfirm, setDeleteConfirm] = useState(false);
  const [leafFace,setLeafFace]=useState<"front"|"review"|"back"|"history"|"pocket">("front"), [libraryEpoch,setLibraryEpoch]=useState(0), [directoryOpen,setDirectoryOpen]=useState(false);
  const [leafMotion,setLeafMotion]=useState("rest");
  const leafRef=useRef<HTMLDivElement>(null);
  const [libraryVisible,setLibraryVisible]=useState(false);
  const [morePlans,setMorePlans]=useState(false),[listBusy,setListBusy]=useState(false),[listError,setListError]=useState("");
  const listBusyRef=useRef(false),loadedPlanCount=useRef(50);
  const planSearchResultsRef=useRef<HTMLUListElement>(null);
  const [assessmentFocusEpoch,setAssessmentFocusEpoch]=useState(0);
  const [targetAssessmentId, setTargetAssessmentId] = useState<string | null>(null), [notificationEpoch, setNotificationEpoch] = useState(0);
  const padRef = useRef<HTMLDialogElement>(null), padPullRef = useRef<HTMLButtonElement>(null), padScroll = useRef(0), padFocusPending = useRef(false);
  const padReturnFocus = useRef<HTMLElement | null>(null), padReturnRange = useRef<PaperSelection | null>(null);
  const [locationHost, setLocationHost] = useState<HTMLElement | null>(null);
  const [overlay,setOverlay]=useState<"search"|"notifications"|"library"|"locations"|null>(null), [searchKind,setSearchKind]=useState<"plans"|"spots">("plans"), [spotSearch,setSpotSearch]=useState(""), [searchOpenError,setSearchOpenError]=useState("");
  const [libraryHost,setLibraryHost]=useState<HTMLElement|null>(null), [inspectionHost,setInspectionHost]=useState<HTMLDivElement|null>(null), [spotSearchHost,setSpotSearchHost]=useState<HTMLElement|null>(null);
  const [hasUnread,setHasUnread]=useState<number|null>(null);
  const toolsDialog=useRef<HTMLDialogElement>(null),toolsTrigger=useRef<HTMLElement|null>(null);
  function openTools(next: "search"|"notifications"|"library"|"locations", trigger:HTMLElement) { if(overlay!=="locations")toolsTrigger.current=trigger;if(next==="search")setSearchOpenError("");setOverlay(next); }
  useLayoutEffect(()=>{
    const dialog=toolsDialog.current;if(!dialog)return;
    const escape=(event:KeyboardEvent)=>{if(event.key==="Escape"&&!event.isComposing){event.preventDefault();event.stopPropagation();setOverlay(null);}};
    dialog.addEventListener("keydown",escape,true);
    if(overlay){if(!dialog.open)dialog.showModal();requestAnimationFrame(()=>{if(!dialog.open)return;const target=(overlay==='search'||overlay==='locations')?[...dialog.querySelectorAll<HTMLInputElement>('input[type=search]')].find(input=>input.getClientRects().length):dialog.querySelector<HTMLElement>('[data-tools-close]');target?.focus({preventScroll:true});});}
    else if(dialog.open){dialog.close();toolsTrigger.current?.focus({preventScroll:true});}
    return()=>dialog.removeEventListener("keydown",escape,true);
  },[overlay,searchKind]);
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
  const navigationLocks = useRef(new Set<string>());
  const lockNavigation = useCallback((name: string, locked: boolean) => { if (locked) navigationLocks.current.add(name); else navigationLocks.current.delete(name); }, []);
  const refreshNotifications = useCallback(() => setNotificationEpoch(n => n + 1), []);
  function navigationReady() { if (!navigationLocks.current.size) return true; setMessage(`请先保存或明确放弃协作侧输入：${[...navigationLocks.current].join("、")}。收回纸页仍可继续填写。`); return false; }
  const ownerRef = useRef<Account | null>(null), storeRef = useRef<EditorStore | null>(null), accountGeneration = useRef(0), resourceGeneration = useRef(0), listGeneration = useRef(0), openGeneration = useRef(0), searchRef = useRef(search);
  const [epochs, setEpochs] = useState({ account: 0, resource: 0 });
  const [uploads, setUploads] = useState(() => new Map<string, import("./uploads").UploadDraft>());
  const state = useSyncExternalStore(store?.subscribe || emptySubscribe, store?.getSnapshot || emptySnapshot, emptySnapshot);
  useEffect(()=>{if(leafFace!=="front"&&!(leafFace==="review"&&targetAssessmentId)){const frame=requestAnimationFrame(()=>turnToPaperAnchor(leafRef.current?.querySelector(({review:'[data-tail="assessment"]',back:'[data-tail="feedback"]',history:'[data-tail="history"]',pocket:'[data-tail="library"]'} as const)[leafFace])||null));return()=>cancelAnimationFrame(frame);}},[leafFace,state?.saved.id,targetAssessmentId]);
  const createPending = useRef<{ id: string; operationId: string; } | null>(null), deletePending = useRef<{ baseVersion: number; operationId: string; } | null>(null);
  const replaceOwner = useCallback((next: Account | null) => {
    if (next?.id === ownerRef.current?.id) return;
    setOverlay(null);setSpotSearch("");setSearchKind("plans");setHasUnread(null);navigationLocks.current.clear(); setTargetAssessmentId(null); setLibraryVisible(false); setSide("editor"); setLeafFace("front"); setDirectoryOpen(false); padScroll.current = 0; padFocusPending.current = false;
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
    setOverlay(null);setLeafFace("front");setLibraryVisible(false); setDirectoryOpen(false); setLeafMotion("extract");
    const account = ownerRef.current; if (!account) return;
    storeRef.current?.dispose(); resourceGeneration.current++; openGeneration.current++; let recovery: Recovery | null = null;
    try { const raw = localStorage.getItem(recoveryKey(account.id, plan.id)); if (raw) { const parsed = JSON.parse(raw) as Recovery; planDraftContentSchema.parse(parsed.draft); contentOf(parsed.saved); if (parsed.saved.id === plan.id) recovery = parsed; } } catch { }
    const token = accountGeneration.current, resource = resourceGeneration.current;
    setEpochs({ account: accountGeneration.current, resource: resourceGeneration.current });
    const next = new EditorStore(plan, null, value => { if (token !== accountGeneration.current || resource !== resourceGeneration.current) return; try { const key = recoveryKey(account.id, plan.id); if (value) localStorage.setItem(key, JSON.stringify(value)); else localStorage.removeItem(key); } catch { setMessage("浏览器未能保存恢复副本，请保持页面打开并保存到服务器"); } }, recovery, {initial:draft,stash:(id,input)=>workspaceApi<PlanDraft>(`plans/${id}/draft`,"PUT",input),commit:(id,input)=>workspaceApi<PlanCommitResult>(`plans/${id}/commit`,"POST",input)});
    storeRef.current = next; setStore(next); setSelection(noSelection); changeSide("editor"); setMessage(""); setDeleteConfirm(false); deletePending.current = null;
  }
  async function openPlan(id: string, assessmentId?: string, onOpenError?: (message:string)=>void) {
    if (id === storeRef.current?.state.saved.id) { setOverlay(null);setLibraryVisible(false);if(assessmentId)setAssessmentFocusEpoch(n=>n+1); setTargetAssessmentId(assessmentId || null); if (assessmentId) { setLeafFace("review"); changeSide("editor"); setDirectoryOpen(false); }; return; }
    if (!navigationReady()) { onOpenError?.("请先保存或明确放弃当前协作输入，再打开策划案。");return; }
    if(storeRef.current){try{await storeRef.current.stash();}catch{const reason="请先重试暂存并处理差异，输入已保留";setMessage(reason);onOpenError?.(reason);return;}if(storeRef.current.state.pending||storeRef.current.state.pendingStash||storeRef.current.state.conflicts.length){const reason="请先重试暂存并处理草稿差异，再打开策划案。";setMessage(reason);onOpenError?.(reason);return;}}
    const token = accountGeneration.current, request = ++openGeneration.current; setLoading(true); setMessage("");
    try { setLeafMotion("return"); const plan = await workspaceApi<PlanDraft>(`plans/${id}/draft`); if (token === accountGeneration.current && request === openGeneration.current) { if(navigationReady()){ mountPlan(plan); setTargetAssessmentId(assessmentId || null); if (assessmentId) { setLeafFace("review"); changeSide("editor"); setDirectoryOpen(false); }; } else onOpenError?.("请先处理当前协作输入，再打开策划案。"); } }
    catch (error) { if (token === accountGeneration.current && request === openGeneration.current) { const reason=(error as Error).message;setMessage(reason);onOpenError?.(reason); } }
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
      <div className="planner-welcome-copy"><h2 className="planner-handwritten-brand">Hikari Daily</h2><p>在书页里记下地点、灵感与样片。登录后可继续你的图文计划。</p><p>从主页顶栏登录或注册账户后打开你的档案。</p></div>
    </section> : <PlannerContext.Provider value={{ openLocations:trigger=>openTools("locations",trigger), owner, accountGeneration: epochs.account, resourceGeneration: epochs.resource, isCurrent: (account, resource) => account === accountGeneration.current && resource === resourceGeneration.current, editor: store, state, dirty: !!store?.dirty, selection, select: setSelection, save: async () => { await storeRef.current?.save(); }, integrateExternal: (base, plan) => storeRef.current?.integrateExternal(base, plan), config, refreshConfig, refreshPlans, refreshCurrent, uploads, reuseInNewPlan, openPlan, createPlan: create, targetAssessmentId, notificationEpoch, refreshNotifications, lockNavigation }}>
      <div className="planner-book-interior" data-side={side} data-directory={directoryOpen} inert={side === "collaboration"}>
        <button className="planner-mobile-directory" onClick={()=>setDirectoryOpen(!directoryOpen)}>{directoryOpen?"返回策划书页 ↗":"☷ 策划档案库"}</button>
        <aside className="planner-directory" aria-label="策划簿目录">
          <p className="planner-eyebrow">HIKARI / INDEX</p><h2>策划档案库</h2>
          <div className="planner-directory-tools" role="group" aria-label="档案工具">
            <button aria-label="搜索" title="搜索策划案与机位册" aria-haspopup="dialog" onClick={e=>openTools("search",e.currentTarget)}><DirectoryIcon name="search"/></button>
            <button aria-label={hasUnread?"通知 · 有未读提醒":"通知"} title={hasUnread?"通知 · 有未读提醒":"通知"} aria-haspopup="dialog" onClick={e=>openTools("notifications",e.currentTarget)}><DirectoryIcon name="bell"/>{hasUnread===1&&<i className="planner-unread-dot"/>}</button>
            <button aria-label="档案" title="私人资料、候选与来源" aria-haspopup="dialog" onClick={e=>openTools("library",e.currentTarget)}><DirectoryIcon name="archive"/></button>
          </div>
          <div className="planner-directory-section-heading">
            <h3 className="planner-directory-section">策划案</h3>
            <button aria-label="新建策划案" title="新建策划案" disabled={loading} onClick={()=>void create()}><DirectoryIcon name="plus"/></button>
          </div>
          <div className="planner-plan-list"><PaperFileStack items={plans} label="计划目录" resetKey={search} currentId={state?.saved.id} busy={listBusy} more={morePlans} error={listError} onMore={()=>void refreshPlans(true)} onOpen={plan=>void openPlan(plan.id)} render={plan=><><b>{plan.title||"未命名计划"}</b><small>{statusNames[plan.status]} · {plan.version===0?"尚未保存版本":`v${plan.version}`}{plan.unsaved&&" · 草稿"}{plan.unreadAssessmentCount>0&&` · 未读评估 ${plan.unreadAssessmentCount}`}</small><span className="planner-file-open">打开档案 ↗</span></>}/></div>
        </aside>
        <main ref={leafRef} className="planner-writing-page" data-motion={leafMotion} onAnimationEnd={()=>setLeafMotion("rest")}>
          <p className="planner-workspace-message" role="alert">{message}</p>
          <PagedPaper label="策划簿" resetKey={state?.saved.id||"empty"} singlePage={!store&&!libraryVisible} chapters={store && !libraryVisible ? planChapters : undefined} toolbar={store && state && !libraryVisible ? <>
            <div className="planner-save-status" role="status" aria-live="polite" data-testid="save-status">{state.phase === "saved" ? state.saved.version ? `已保存版本 ${state.saved.version}` : "工作草稿 · 尚未保存版本" : `${state.message}${state.saved.version ? ` · 当前版本 ${state.saved.version}` : ""}`}</div>
            <div className="planner-toolbar">{operationsBetween(state.saved, state.draft).length > 0 && <button disabled={state.phase === "saving" || !!state.conflicts.length || loading} onClick={() => void store.save()}>{state.phase === "saving" ? "保存中…" : state.pending ? "确认并重试保存" : "保存版本"}</button>}
            <button className="planner-quiet" disabled={loading} aria-expanded={deleteConfirm} title={deleteConfirm ? "再次点击取消删除" : "删除计划"} onClick={() => setDeleteConfirm(!deleteConfirm)}>删除计划</button>
            {deleteConfirm && <button className="planner-danger" disabled={loading} onClick={()=>void remove()}>确认删除</button>}
          </div></> : null}>
            {!store&&!libraryVisible&&<section className="planner-empty-page"><h2 className="planner-handwritten-brand">Hikari Daily</h2><p>从左侧档案库中打开或新建策划案</p></section>}
            <section hidden={!store||libraryVisible} className="planner-editor-side" aria-label="计划编辑侧"><ConflictPanel/><PlanEditor key={`${owner.id}:${state?.saved.id||"empty"}`}/></section>
            <section hidden={!store||libraryVisible} className="planner-plan-tail" data-tail="assessment" data-page-anchor="tail-assessment"><p className="planner-eyebrow">AFTER THE PLAN / 案尾</p><AssessmentPanel focusEpoch={assessmentFocusEpoch} key={`${owner.id}:${state?.saved.id||"empty"}`}/></section>
            <section hidden={!store||libraryVisible} className="planner-plan-tail" data-tail="feedback" data-page-anchor="tail-feedback"><FeedbackPanel key={`${owner.id}:${state?.saved.id||"empty"}`} onLibraryChanged={()=>setLibraryEpoch(n=>n+1)}/></section>
            <section hidden={!libraryVisible} className="planner-plan-tail planner-library-file" data-tail="library" data-page-anchor="tail-library"><div ref={setInspectionHost}/></section>
            <section hidden={!store||libraryVisible} className="planner-plan-tail" data-tail="history" data-page-anchor="tail-history"><HistoryPanel key={`${owner.id}:${state?.saved.id||"empty"}`}/></section>
          </PagedPaper>
        </main>
        <button ref={padPullRef} className="planner-pad-pull" aria-label="取出拍纸本" aria-expanded={side==="collaboration"} onPointerDown={e=>{padReturnFocus.current=e.currentTarget;padReturnRange.current=capturePaperSelection();}} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){padReturnFocus.current=e.currentTarget;padReturnRange.current=capturePaperSelection();}}} onClick={()=>changeSide("collaboration")}><span className="planner-pad-front" aria-hidden="true"/><span className="planner-pad-caption"><small>AGENT ↗</small></span></button>
      </div>
      <dialog ref={toolsDialog} className="planner-tools-dialog" aria-label={overlay==="search"?"搜索档案":overlay==="notifications"?"账户通知":overlay==="locations"?"选择地点与机位":"私人档案"} onCancel={e=>{e.preventDefault();e.stopPropagation();setOverlay(null);}} onClose={()=>setOverlay(null)} onClick={e=>{if(e.target===e.currentTarget){const r=e.currentTarget.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)setOverlay(null);}}}>
        <header><p className="planner-eyebrow">HIKARI / {overlay==="search"?"SEARCH":overlay==="notifications"?"INBOX":overlay==="locations"?"LOCATIONS":"ARCHIVE"}</p><button data-tools-close aria-label="关闭浮层" title="关闭" onClick={()=>setOverlay(null)}><DirectoryIcon name="close"/></button></header>
        <section hidden={overlay!=="search"} className="planner-search-sheet"><h2>查找档案</h2><div className="planner-search-kinds" role="group" aria-label="搜索类别"><button aria-pressed={searchKind==="plans"} onClick={()=>setSearchKind("plans")}>策划案</button><button aria-pressed={searchKind==="spots"} onClick={()=>setSearchKind("spots")}>机位册</button></div>
          <section hidden={searchKind!=="plans"} aria-label="策划案搜索">
            <label>查找计划<input aria-label="查找计划" type="search" value={search} maxLength={200} onChange={e=>{planSearchResultsRef.current?.scrollTo({top:0});setSearchOpenError("");searchRef.current=e.target.value;loadedPlanCount.current=50;listGeneration.current++;setPlans([]);setMorePlans(false);setListError("");setListBusy(true);setSearch(e.target.value);}} placeholder="名称、地点或正文"/></label>
            <p role="status" aria-live="polite">{loading?"正在打开策划案…":listBusy?"正在查找…":`已找到 ${plans.length}${morePlans?'＋':''} 份策划案`}</p>
            <ul ref={planSearchResultsRef} className="planner-search-results" aria-label="策划案搜索结果" onScroll={event=>{const list=event.currentTarget;if(list.scrollHeight-list.scrollTop-list.clientHeight<72&&morePlans&&!listBusy)void refreshPlans(true);}}>
              {plans.map(plan=><li key={plan.id}><button className="planner-search-result" disabled={loading} onClick={()=>{setSearchOpenError("");void openPlan(plan.id,undefined,setSearchOpenError);}}><span className="planner-search-result-copy"><b>{plan.title||"未命名计划"}</b><small>{plan.location?.name&&`${plan.location.name} · `}{statusNames[plan.status]} · {plan.version===0?"尚未保存版本":`v${plan.version}`}{plan.unsaved&&" · 草稿"}{plan.unreadAssessmentCount>0&&` · 未读评估 ${plan.unreadAssessmentCount}`}</small></span><span className="planner-search-result-open">打开策划案 ↗</span></button></li>)}
              {!plans.length&&!listBusy&&!listError&&<li className="planner-search-empty" role="status">没有找到策划案</li>}
              {listError&&<li className="planner-search-retry" role="alert"><span>{listError}</span><button onClick={()=>void refreshPlans(morePlans)}>重试查找策划案</button></li>}
              {searchOpenError&&<li className="planner-search-retry" role="alert">{searchOpenError}</li>}
              {morePlans&&!listError&&<li><button className="planner-search-more" disabled={listBusy} onClick={()=>void refreshPlans(true)}>{listBusy?"正在续取…":"继续加载策划案"}</button></li>}
            </ul>
          </section>
          <section hidden={searchKind!=="spots"} ref={setSpotSearchHost}/>
        </section>
        <section hidden={overlay!=="notifications"}><h2>账户通知</h2>{NotificationPanel&&<NotificationPanel key={owner.id} onUnreadCount={setHasUnread}/>}</section>
        <section hidden={overlay!=="locations"}><h2>选择地点与机位</h2>{overlay === "locations" && store && <PlanLocationSearch key={`${owner.id}:${state?.saved.id}`} onSelect={() => setOverlay(null)}/>}<h3>从机位册选用</h3><div ref={setLocationHost}/></section>
        <section hidden={overlay!=="library"} ref={setLibraryHost}/>
      </dialog>
      <LibraryPanel key={owner.id} epoch={libraryEpoch} contentHost={libraryHost} inspectionHost={inspectionHost} onManage={trigger=>openTools("library",trigger)} locationMode={overlay==="locations"} searchHost={overlay==="locations"?locationHost:spotSearchHost} catalogueQuery={spotSearch} onCatalogueQuery={setSpotSearch} onInspect={()=>{setOverlay(null);setLibraryVisible(true);setDirectoryOpen(false);}}/>
      <dialog ref={padRef} className="planner-agent-dialog" aria-label="独立 Agent 拍纸本" onCancel={e=>{e.preventDefault();changeSide("editor");}} onClose={()=>{if(side!=="editor")changeSide("editor");}} onClick={e=>{
        const target=e.target;
        if(!(target instanceof Element)||target.closest(".planner-agent-settings"))return;
        const conversation=target.closest<HTMLElement>(".planner-agent-conversation");
        if(conversation){const bounds=conversation.getBoundingClientRect(),x=(e.clientX-bounds.left)/bounds.width,y=(e.clientY-bounds.top)/bounds.height;if(x>=.08&&x<=.92&&y>=.085&&y<=.925)return;}
        changeSide("editor");
      }}>
        <CollaborationPanel key={`${owner.id}:${state?.saved.id||"empty"}`}/>
      </dialog>
    </PlannerContext.Provider>}</div>;
}
