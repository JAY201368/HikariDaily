import { planContentSchema, planFieldsSchema, type PlanContent, type PlanOperation, type ShootPlan, type PlanUpdateResult } from "../../domain/workspace/plans";

export const copy = <T,>(value: T): T => structuredClone(value);
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]));
  return value;
}
const equal = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
export const contentOf = (plan: PlanContent): PlanContent => planContentSchema.parse(planFieldsAndContent(plan));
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
export interface PendingSave { baseVersion: number; operationId: string; operations: PlanOperation[]; snapshot: PlanContent; }
export interface EditorState { saved: ShootPlan; draft: PlanContent; pending: PendingSave | null; phase: "saved" | "dirty" | "saving" | "error" | "conflict"; message: string; conflicts: MergeConflict[]; }
export type SaveTransport = (id: string, pending: PendingSave) => Promise<PlanUpdateResult>;
export interface Recovery { saved: ShootPlan; draft: PlanContent; pending: PendingSave | null; conflicts?: MergeConflict[]; }
export class EditorStore {
  private listeners = new Set<() => void>();
  private active = true;
  private running = false;
  state: EditorState;
  constructor(plan: ShootPlan, private transport: SaveTransport, private persist: (recovery: Recovery | null) => void, recovery?: Recovery | null) {
    this.state = { saved: copy(plan), draft: contentOf(plan), pending: null, phase: "saved", message: "已保存", conflicts: [] };
    if (recovery && recovery.saved.id === plan.id) {
      if (recovery.pending) this.state = { ...this.state, saved: recovery.saved, draft: recovery.draft, pending: recovery.pending, phase: "error", message: "上次保存结果未确认，请重试原请求" };
      else {
        this.state.conflicts = (recovery.conflicts || []).filter(conflict => Array.isArray(conflict.path) && conflict.path.length > 0 && [...Object.keys(planFieldsSchema.shape), "blocks", "annotations"].includes(conflict.path[0]) && conflict.path.every(key => typeof key === "string" && !["__proto__", "constructor", "prototype"].includes(key)));
        this.integrate(recovery.saved, recovery.draft, plan);
      }
    }
  }
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  getSnapshot = () => this.state;
  private emit() { if (!this.active) return; this.persist(this.state.phase === "saved" ? null : { saved: this.state.saved, draft: this.state.draft, pending: this.state.pending, conflicts: this.state.conflicts }); this.listeners.forEach(fn => fn()); }
  dispose() { this.active = false; this.listeners.clear(); }
  get dirty() { return operationsBetween(this.state.saved, this.state.draft).length > 0; }
  edit(update: (draft: PlanContent) => void) {
    if (!this.active) return;
    const draft = copy(this.state.draft); update(draft);
    const conflicts = this.state.conflicts.map(conflict => ({ ...conflict, local: copy(valueAt(draft, conflict.path)) }));
    this.state = { ...this.state, draft, conflicts, phase: conflicts.length ? "conflict" : this.running ? "saving" : this.state.pending ? "error" : operationsBetween(this.state.saved, draft).length ? "dirty" : "saved", message: operationsBetween(this.state.saved, draft).length ? "有未保存的修改" : "与已保存版本一致" }; this.emit();
  }
  private integrate(base: PlanContent, local: PlanContent, remote: ShootPlan) {
    const merged = mergeContent(contentOf(base), local, contentOf(remote));
    // A later independent server update cannot silently resolve a choice the user has not made.
    for (const conflict of this.state.conflicts) {
      const localValue = valueAt(merged.draft, conflict.path), remoteValue = valueAt(remote, conflict.path);
      if (!equal(localValue, remoteValue) && !merged.conflicts.some(next => equal(next.path, conflict.path))) merged.conflicts.push({ path: conflict.path, local: copy(localValue), remote: copy(remoteValue) });
    }
    const dirty = operationsBetween(remote, merged.draft).length > 0;
    this.state = { saved: copy(remote), draft: merged.draft, pending: null, conflicts: merged.conflicts, phase: merged.conflicts.length ? "conflict" : dirty ? "dirty" : "saved", message: merged.conflicts.length ? "同一内容有多个版本，请逐项选择" : dirty ? "保留了尚未保存的输入" : "已保存" };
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
    const conflicts = this.state.conflicts.filter((_, i) => i !== index);
    this.state = { ...this.state, draft, conflicts, phase: conflicts.length ? "conflict" : operationsBetween(this.state.saved, draft).length ? "dirty" : "saved", message: conflicts.length ? "继续选择冲突内容" : "差异已处理，可保存" }; this.emit();
  }
  async save() {
    if (!this.active || this.running || this.state.conflicts.length) return;
    if (!this.state.pending && !this.dirty) return;
    if (!this.state.pending) {
      try { planContentSchema.parse(this.state.draft); } catch { this.state = { ...this.state, phase: "error", message: "请检查日期、布局和图片批注；输入已保留" }; this.emit(); return; }
      this.state = { ...this.state, pending: { baseVersion: this.state.saved.version, operationId: crypto.randomUUID(), operations: operationsBetween(this.state.saved, this.state.draft), snapshot: copy(this.state.draft) } };
    }
    const pending = this.state.pending!;
    this.running = true; this.state = { ...this.state, phase: "saving", message: "保存中…" }; this.emit();
    try {
      const result = await this.transport(this.state.saved.id, pending);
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
