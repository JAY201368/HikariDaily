import { planContentSchema, planDraftContentSchema, planFieldsSchema, type PlanContent, type PlanOperation, type ShootPlan, type PlanUpdateResult, type PlanDraft, type PlanCommitResult, type DraftResolution } from "../../domain/workspace/plans";

export const copy = <T,>(value: T): T => structuredClone(value);
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]));
  return value;
}
const equal = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
export const contentOf = (plan: PlanContent): PlanContent => planDraftContentSchema.parse(planFieldsAndContent(plan));
function planFieldsAndContent(plan: PlanContent) { return Object.fromEntries([...Object.keys(planFieldsSchema.shape), "blocks", "annotations"].map(key => [key, plan[key as keyof PlanContent]])); }
export function operationsBetween(before: PlanContent, after: PlanContent): PlanOperation[] {
  const operations: PlanOperation[] = [];
  for (const field of Object.keys(planFieldsSchema.shape) as (keyof typeof planFieldsSchema.shape)[]) if (!equal(before[field], after[field])) operations.push({ type: "set-field", field, value: after[field] });
  for (const [key, upsert, remove] of [["blocks", "upsert-block", "remove-block"], ["annotations", "upsert-annotation", "remove-annotation"]] as const) {
    for (const item of before[key]) if (!after[key].some(next => next.id === item.id)) operations.push({ type: remove, id: item.id });
    for (const item of after[key]) if (!equal(before[key].find(previous => previous.id === item.id), item)) operations.push(upsert === "upsert-block" ? { type: upsert, block: item as PlanContent["blocks"][number] } : { type: upsert, annotation: item as PlanContent["annotations"][number] });
  }
  return operations;
}
function valueAt(content: PlanContent, path: string[]): unknown {
  let value: unknown = content;
  for (const key of path) value = Array.isArray(value) ? value.find(item => item.id === key) : value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
  return value;
}
export interface MergeConflict { path: string[]; local: unknown; remote: unknown; }
/** Merge at property level; stable IDs let independent block/annotation edits coexist. */
export function mergeContent(base: PlanContent, local: PlanContent, remote: PlanContent) {
  const conflicts: MergeConflict[] = [];
  function merge(b: unknown, l: unknown, r: unknown, path: string[]): unknown {
    if (equal(l, b)) return copy(r);
    if (equal(r, b) || equal(l, r)) return copy(l);
    if (path.length === 1 && (path[0] === "blocks" || path[0] === "annotations")) {
      const ba = b as { id: string; }[], la = l as { id: string; }[], ra = r as { id: string; }[];
      return [...new Set([...ra, ...la].map(v => v.id))].map(id => merge(ba.find(v => v.id === id), la.find(v => v.id === id), ra.find(v => v.id === id), [...path, id])).filter(v => v !== undefined);
    }
    if (b && l && r && !Array.isArray(l) && typeof l === "object" && typeof r === "object") {
      const bo = b as Record<string, unknown>, lo = l as Record<string, unknown>, ro = r as Record<string, unknown>;
      return Object.fromEntries([...new Set([...Object.keys(lo), ...Object.keys(ro)])].map(key => [key, merge(bo[key], lo[key], ro[key], [...path, key])]));
    }
    conflicts.push({ path, local: copy(l), remote: copy(r) });
    return copy(l);
  }
  const draft = merge(base, local, remote, []) as PlanContent;
  // Image membership and its annotations form one constraint even when different properties changed.
  for (const assetId of new Set(draft.annotations.map(a => a.assetId))) {
    if (draft.blocks.some(b => b.assetId === assetId)) continue;
    const localBlock = local.blocks.find(b => b.assetId === assetId);
    const remoteBlock = remote.blocks.find(b => b.assetId === assetId);
    const image = localBlock || remoteBlock;
    if (image && !conflicts.some(c => c.path[0] === "blocks" && c.path[1] === image.id)) {
      conflicts.push({ path: ["blocks", image.id], local: copy(localBlock), remote: copy(remoteBlock) });
      if (localBlock) draft.blocks.push(copy(localBlock));
    }
  }
  return { draft, conflicts };
}
export function chooseRemote(draft: PlanContent, conflict: MergeConflict): PlanContent {
  const result = copy(draft);
  let target: Record<string, unknown> | unknown[] = result as unknown as Record<string, unknown>;
  conflict.path.forEach((key, index) => {
    const last = index === conflict.path.length - 1;
    if (Array.isArray(target)) {
      const at = target.findIndex(v => (v as { id: string; }).id === key);
      if (last) { if (conflict.remote === undefined) target.splice(at, 1); else if (at < 0) target.push(copy(conflict.remote)); else target[at] = copy(conflict.remote); }
      else target = target[at] as Record<string, unknown>;
    } else if (last) { if (conflict.remote === undefined) delete target[key]; else target[key] = copy(conflict.remote); }
    else target = target[key] as Record<string, unknown>;
  });
  return result;
}
export interface PendingSave { baseDraftVersion?: number; baseVersion: number; operationId: string; operations: PlanOperation[]; snapshot: PlanContent; }
export interface DraftCheckpoint { content:PlanContent; saved:ShootPlan; draftVersion:number }
export interface PendingStash { resolutions?:DraftResolution[]; baseVersion:number; baseDraftVersion:number; operationId:string; content:PlanContent }
export interface DraftBackend { initial:PlanDraft; stash:(id:string,input:PendingStash)=>Promise<PlanDraft>; commit:(id:string,input:{baseVersion:number;baseDraftVersion:number;operationId:string})=>Promise<PlanCommitResult> }
export interface EditorState { serverDraft:PlanContent; draftVersion:number; pendingStash:PendingStash|null; rebaseResolutions:DraftResolution[]|null; saved: ShootPlan; draft: PlanContent; pending: PendingSave | null; phase: "saved" | "dirty" | "saving" | "error" | "conflict"; message: string; conflicts: MergeConflict[]; }
export type SaveTransport = (id: string, pending: PendingSave) => Promise<PlanUpdateResult>;
export interface Recovery { serverDraft?:PlanContent; draftVersion?:number; pendingStash?:PendingStash|null; rebaseResolutions?:DraftResolution[]|null; saved: ShootPlan; draft: PlanContent; pending: PendingSave | null; conflicts?: MergeConflict[]; }
export class EditorStore {
  private listeners = new Set<() => void>();
  private active = true;
  private running = false;
  state: EditorState;
  constructor(plan: ShootPlan, private transport: SaveTransport | null, private persist: (recovery: Recovery | null) => void, recovery?: Recovery | null, private backend?:DraftBackend) {
    this.state = { serverDraft:contentOf(backend?.initial.plan??plan), draftVersion:backend?.initial.draftVersion??1, pendingStash:null, rebaseResolutions:null, saved: copy(backend?.initial.saved??plan), draft: contentOf(backend?.initial.plan??plan), pending: null, phase: "saved", message: "已保存", conflicts: [] };
    if(backend?.initial.baseContent){
      const merged=mergeContent(backend.initial.baseContent,this.state.draft,contentOf(backend.initial.saved));
      this.state.draft=merged.draft;this.state.conflicts=merged.conflicts;this.state.rebaseResolutions=[];
    }
    if(backend) { this.state.phase=this.state.conflicts.length?"conflict":this.dirty?"dirty":"saved"; this.state.message=plan.version===0?"工作草稿 · 尚未保存版本":this.dirty?"草稿已恢复，有未保存的修改":"已保存"; }
    if (recovery && recovery.saved.id === plan.id) {
      if(backend) {
        this.state.serverDraft=copy(recovery.serverDraft??contentOf(recovery.saved));this.state.draftVersion=recovery.draftVersion??backend.initial.draftVersion;this.state.pendingStash=recovery.pendingStash??null;this.state.rebaseResolutions=recovery.rebaseResolutions??null;
        this.state.draft=copy(recovery.draft);this.state.pending=recovery.pending;this.state.saved=copy(recovery.saved);this.state.conflicts=(recovery.conflicts??[]).filter(conflict=>Array.isArray(conflict.path)&&conflict.path.length>0&&[...Object.keys(planFieldsSchema.shape),"blocks","annotations"].includes(conflict.path[0])&&conflict.path.every(key=>typeof key==="string"&&!["__proto__","constructor","prototype"].includes(key)));
        if(this.state.pending||this.state.pendingStash) {this.state.phase="error";this.state.message="上次请求结果未确认，请重试原请求";}
        else this.integrateDraft(this.state.serverDraft,backend.initial);
        return;
      }
      if (recovery.pending) this.state = { ...this.state, saved: recovery.saved, draft: recovery.draft, pending: recovery.pending, phase: "error", message: "上次保存结果未确认，请重试原请求" };
      else {
        this.state.conflicts = (recovery.conflicts || []).filter(conflict => Array.isArray(conflict.path) && conflict.path.length > 0 && [...Object.keys(planFieldsSchema.shape), "blocks", "annotations"].includes(conflict.path[0]) && conflict.path.every(key => typeof key === "string" && !["__proto__", "constructor", "prototype"].includes(key)));
        this.integrate(recovery.saved, recovery.draft, plan);
      }
    }
  }
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  getSnapshot = () => this.state;
  private emit() { if (!this.active) return; this.persist(this.state.phase === "saved" && !this.state.pending && !this.state.pendingStash && !this.dirty && this.state.rebaseResolutions===null ? null : { saved: this.state.saved, draft: this.state.draft, pending: this.state.pending, serverDraft:this.state.serverDraft, draftVersion:this.state.draftVersion, pendingStash:this.state.pendingStash, rebaseResolutions:this.state.rebaseResolutions, conflicts: this.state.conflicts }); this.listeners.forEach(fn => fn()); }
  dispose() { this.active = false; this.listeners.clear(); }
  get dirty() { return this.state.saved.version===0 || operationsBetween(this.state.saved, this.state.draft).length > 0; }
  edit(update: (draft: PlanContent) => void) {
    if (!this.active) return;
    const draft = copy(this.state.draft); update(draft);
    const conflicts = this.state.conflicts.map(conflict => ({ ...conflict, local: copy(valueAt(draft, conflict.path)) }));
    this.state = { ...this.state, draft, conflicts, phase: conflicts.length ? "conflict" : this.running ? "saving" : this.state.pending || this.state.pendingStash ? "error" : this.state.saved.version===0 || operationsBetween(this.state.saved, draft).length ? "dirty" : "saved", message: this.state.saved.version===0 ? "工作草稿 · 尚未保存版本" : operationsBetween(this.state.saved, draft).length ? "有未保存的修改" : "与已保存版本一致" }; this.emit();
  }
  private integrate(base: PlanContent, local: PlanContent, remote: ShootPlan) {
    const merged = mergeContent(contentOf(base), local, contentOf(remote));
    // A later independent server update cannot silently resolve a choice the user has not made.
    for (const conflict of this.state.conflicts) {
      const localValue = valueAt(merged.draft, conflict.path), remoteValue = valueAt(remote, conflict.path);
      if (!equal(localValue, remoteValue) && !merged.conflicts.some(next => equal(next.path, conflict.path))) merged.conflicts.push({ path: conflict.path, local: copy(localValue), remote: copy(remoteValue) });
    }
    const dirty = operationsBetween(remote, merged.draft).length > 0;
    this.state = { ...this.state, saved: copy(remote), draft: merged.draft, pending: null, conflicts: merged.conflicts, phase: merged.conflicts.length ? "conflict" : dirty ? "dirty" : "saved", message: merged.conflicts.length ? "同一内容有多个版本，请逐项选择" : dirty ? "保留了尚未保存的输入" : "已保存" };
  }
  /** T06b must supply the saved snapshot used by its request, never replace the draft directly. */
  integrateExternal(base: ShootPlan, remote: ShootPlan) {
    if (!this.active || remote.id !== this.state.saved.id || remote.version <= this.state.saved.version) return;
    if (this.running || this.state.pending) throw new Error("请先确认在途保存，再整合外部修改");
    this.integrate(base, this.state.draft, remote); this.emit();
  }
  /** Scheduling metadata can advance without a content version; never replace equal-version content. */
  refreshMetadata(remote: Pick<ShootPlan, "id" | "version" | "generation">) {
    if (!this.active || remote.id !== this.state.saved.id || remote.version !== this.state.saved.version || remote.generation <= this.state.saved.generation) return;
    this.state = { ...this.state, saved: { ...this.state.saved, generation: remote.generation } }; this.emit();
  }
  resolve(index: number, use: "local" | "remote") {
    const conflict = this.state.conflicts[index]; if (!conflict) return;
    const draft = use === "remote" ? chooseRemote(this.state.draft, conflict) : copy(this.state.draft);
    if (conflict.path[0] === "blocks" && conflict.path.length === 2) {
      const chosen = use === "remote" ? conflict.remote : conflict.local;
      const assetId = (conflict.local as { assetId?: string } | undefined)?.assetId || (conflict.remote as { assetId?: string } | undefined)?.assetId;
      if (!chosen && assetId && !draft.blocks.some(b => b.assetId === assetId)) draft.annotations = draft.annotations.filter(a => a.assetId !== assetId);
    }
    if(this.state.rebaseResolutions) {
      const [kind,target,...path]=conflict.path;
      const resolution:DraftResolution=kind==="blocks"||kind==="annotations"?{target:`${kind==="blocks"?"block":"annotation"}:${target}`,path,choice:use==="local"?"proposal":"current"}:{target:`field:${kind}`,path:conflict.path.slice(1),choice:use==="local"?"proposal":"current"};
      this.state.rebaseResolutions=[...this.state.rebaseResolutions.filter(r=>JSON.stringify([r.target,r.path])!==JSON.stringify([resolution.target,resolution.path])),resolution];
    }
    const conflicts = this.state.conflicts.filter((_, i) => i !== index);
    this.state = { ...this.state, draft, conflicts, phase: conflicts.length ? "conflict" : operationsBetween(this.state.saved, draft).length ? "dirty" : "saved", message: conflicts.length ? "继续选择冲突内容" : "差异已处理，可保存" }; this.emit();
  }
  private draftFlight:Promise<DraftCheckpoint|undefined>|null=null;
  integrateDraft(base:PlanContent,remote:PlanDraft) {
    if(!this.active||remote.plan.id!==this.state.saved.id||remote.draftVersion<this.state.draftVersion)return;
    let merged=mergeContent(contentOf(base),this.state.draft,contentOf(remote.plan));
    if(remote.baseContent) {
      const head=mergeContent(remote.baseContent,merged.draft,contentOf(remote.saved));
      this.state.rebaseResolutions=[];
      merged={draft:head.draft,conflicts:[...merged.conflicts,...head.conflicts]};
    }
    for(const conflict of this.state.conflicts) if(!equal(valueAt(merged.draft,conflict.path),valueAt(remote.plan,conflict.path))&&!merged.conflicts.some(c=>equal(c.path,conflict.path)))merged.conflicts.push({...conflict,local:copy(valueAt(merged.draft,conflict.path)),remote:copy(valueAt(remote.plan,conflict.path))});
    this.state={...this.state,saved:copy(remote.saved),serverDraft:contentOf(remote.plan),draftVersion:remote.draftVersion,draft:merged.draft,conflicts:merged.conflicts};
    this.state.phase=merged.conflicts.length?"conflict":this.running?"saving":this.dirty?"dirty":"saved";
    this.state.message=merged.conflicts.length?"工作草稿有差异，请逐项选择":this.dirty?"工作草稿已暂存，尚未保存为版本":"已保存";this.emit();
  }
  async stash():Promise<DraftCheckpoint|undefined> {
    if(!this.backend||!this.active||this.state.conflicts.length)return;
    const snapshot=copy(this.state.draft),previous=this.draftFlight;
    const flight=(async()=>{
      if(previous)await previous;
      if(!this.active||this.state.conflicts.length||this.state.pending)return;
      await this.stashSnapshot(snapshot);
      return {content:copy(snapshot),saved:copy(this.state.saved),draftVersion:this.state.draftVersion};
    })();
    this.draftFlight=flight;
    try{return await flight;}finally{if(this.draftFlight===flight)this.draftFlight=null;}
  }
  private async stashSnapshot(snapshot:PlanContent) {
    if(!this.backend)return;
    if(!this.state.pendingStash&&this.state.rebaseResolutions===null&&equal(snapshot,this.state.serverDraft))return;
    const pending=this.state.pendingStash??{...(this.state.rebaseResolutions?{resolutions:copy(this.state.rebaseResolutions)}:{}),baseVersion:this.state.saved.version,baseDraftVersion:this.state.draftVersion,operationId:crypto.randomUUID(),content:copy(snapshot)};
    this.state={...this.state,pendingStash:pending};this.emit();
    try {
      const result=await this.backend.stash(this.state.saved.id,pending);if(!this.active)return;
      this.state={...this.state,pendingStash:null,rebaseResolutions:null};this.integrateDraft(pending.content,result);
      if(!equal(snapshot,pending.content))await this.stashSnapshot(snapshot);
    }catch(error){
      const e=error as {draft?:PlanDraft;ambiguous?:boolean;message?:string};
      if(e.draft){this.state={...this.state,pendingStash:null,pending:null};this.integrateDraft(this.state.serverDraft,e.draft);}
      else {this.state={...this.state,pendingStash:e.ambiguous?pending:null,phase:"error",message:`${e.message??"暂存失败"}；本页输入已保留`};this.emit();}
      throw error;
    }
  }
  private async saveDraftMode() {
    if(!this.active||this.running||this.state.conflicts.length)return;
    if(!this.state.pending&&!this.dirty&&this.state.rebaseResolutions===null)return;
    if(!this.state.pending) {try{planContentSchema.parse(this.state.draft);}catch{this.state={...this.state,phase:"error",message:"请检查日期、布局和图片批注；输入已保留"};this.emit();return;}
      this.state={...this.state,pending:{baseVersion:this.state.saved.version,operationId:crypto.randomUUID(),operations:[],snapshot:copy(this.state.draft)}};
    }
    const pending=this.state.pending!;this.running=true;this.state={...this.state,phase:"saving",message:"保存中…"};this.emit();
    try {
      if(this.draftFlight)await this.draftFlight;
      if(pending.baseDraftVersion===undefined){await this.stashSnapshot(pending.snapshot);if(this.state.conflicts.length)return;pending.baseDraftVersion=this.state.draftVersion;this.state={...this.state,pending};this.emit();}
      const result=await this.backend!.commit(this.state.saved.id,{baseVersion:pending.baseVersion,baseDraftVersion:pending.baseDraftVersion,operationId:pending.operationId});
      if(!this.active)return;this.state={...this.state,pending:null};this.integrateDraft(pending.snapshot,result);
    }catch(error){if(!this.active)return;const e=error as {draft?:PlanDraft;ambiguous?:boolean;message?:string};
      if(e.draft){this.state={...this.state,pending:null};this.integrateDraft(this.state.serverDraft,e.draft);}
      else this.state={...this.state,pending:e.ambiguous||this.state.pendingStash?pending:null,phase:"error",message:`${e.message??"保存失败"}；输入已保留${e.ambiguous?"，重试将确认原请求":""}`};
    }finally{this.running=false;if(this.state.phase==="saving"){this.state={...this.state,phase:this.dirty?"dirty":"saved",message:this.dirty?"保留了尚未保存的输入":"已保存"};}this.emit();}
  }
  async save() {
    if(this.backend) return this.saveDraftMode();
    if (!this.active || this.running || this.state.conflicts.length) return;
    if (!this.state.pending && !this.dirty) return;
    if (!this.state.pending) {
      try { planContentSchema.parse(this.state.draft); } catch { this.state = { ...this.state, phase: "error", message: "请检查日期、布局和图片批注；输入已保留" }; this.emit(); return; }
      this.state = { ...this.state, pending: { baseVersion: this.state.saved.version, operationId: crypto.randomUUID(), operations: operationsBetween(this.state.saved, this.state.draft), snapshot: copy(this.state.draft) } };
    }
    const pending = this.state.pending!;
    this.running = true; this.state = { ...this.state, phase: "saving", message: "保存中…" }; this.emit();
    try {
      const result = await this.transport!(this.state.saved.id, pending);
      if (!this.active) return;
      this.integrate(pending.snapshot, this.state.draft, result.plan);
    } catch (error) {
      if (!this.active) return;
      const e = error as { message?: string; code?: string; plan?: ShootPlan; ambiguous?: boolean; };
      if (e.code === "VERSION_CONFLICT" && e.plan) this.integrate(this.state.saved, this.state.draft, e.plan);
      else this.state = { ...this.state, pending: e.ambiguous ? pending : null, phase: "error", message: `${e.message || "保存失败"}；输入已保留${e.ambiguous ? "，重试将确认原请求" : ""}` };
    } finally { this.running = false; this.emit(); }
  }
}
export function recoveryKey(ownerId: string, planId: string) { return `hikari:planner:draft:${ownerId}:${planId}`; }
export function clearOwnerRecovery(storage: Storage, ownerId: string) { for (let i = storage.length - 1; i >= 0; i--) { const key = storage.key(i); if (key?.startsWith(`hikari:planner:draft:${ownerId}:`)) storage.removeItem(key); } }
export function normalizedPoint(clientX: number, clientY: number, rect: { left: number; top: number; width: number; height: number; }) { return { x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)), y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)) }; }
