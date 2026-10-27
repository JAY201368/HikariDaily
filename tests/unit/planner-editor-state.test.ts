import { describe, expect, it, vi } from "vitest";
import { planContentSchema, type ShootPlan, type PlanUpdateResult } from "../../src/domain/workspace/plans";
import { clearOwnerRecovery, contentOf, EditorStore, mergeContent, normalizedPoint, operationsBetween, recoveryKey } from "../../src/components/planner/editor-state";
import { WorkspaceError } from "../../src/components/planner/api";
const plan = (extra: Partial<ShootPlan> = {}): ShootPlan => ({ ...planContentSchema.parse({}), id: crypto.randomUUID(), version: 1, generation: 1, createdAt: "2026-10-28T00:00:00Z", updatedAt: "2026-10-28T00:00:00Z", ...extra });
const result = (p: ShootPlan) => ({ plan: p, conflicts: [], diff: [], revision: {} } as unknown as PlanUpdateResult);
function deferred<T>() { let resolve!: (v: T) => void; let reject!: (e: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
describe("planner serialized draft engine", () => {
  it("acks only submitted input and preserves edits typed in flight", async () => {
    const original = plan(), waiting = deferred<PlanUpdateResult>(); const send = vi.fn(() => waiting.promise); const persist = vi.fn(); const store = new EditorStore(original, send, persist);
    store.edit(d => { d.title = "提交的标题"; }); const saving = store.save();
    store.edit(d => { d.title = "继续输入的新标题"; d.genre = "街拍"; }); await store.save(); expect(send).toHaveBeenCalledTimes(1); expect(store.state.phase).toBe("saving");
    waiting.resolve(result({ ...original, title: "提交的标题", version: 2 })); await saving;
    expect(store.state.saved.title).toBe("提交的标题"); expect(store.state.draft.title).toBe("继续输入的新标题"); expect(store.state.draft.genre).toBe("街拍"); expect(store.state.phase).toBe("dirty");
  });
  it("retries ambiguous writes with exactly the same identity and payload", async () => {
    const original = plan(), send = vi.fn().mockRejectedValueOnce(new WorkspaceError("断线", "NETWORK", {}, true)).mockImplementationOnce(async (_id, p) => result({ ...original, ...p.snapshot, version: 2 })); const store = new EditorStore(original, send, () => { });
    store.edit(d => { d.title = "A"; }); await store.save(); const first = structuredClone(send.mock.calls[0]); store.edit(d => { d.title = "B"; }); await store.save();
    expect(send.mock.calls[1]).toEqual(first); expect(store.state.saved.title).toBe("A"); expect(store.state.draft.title).toBe("B"); expect(store.state.phase).toBe("dirty");
  });
  it("restores a network-ambiguous operation after reload before saving later input", async () => {
    const original = plan(); let recovery; const first = new EditorStore(original, async () => { throw new WorkspaceError("断线", "NETWORK", {}, true); }, value => { recovery = value; });
    first.edit(d => { d.title = "已发出"; }); await first.save(); first.edit(d => { d.title = "后续输入"; });
    const send = vi.fn(async (_id: string, _pending: import("../../src/components/planner/editor-state").PendingSave) => { expect(_id).toBe(original.id); expect(_pending.baseVersion).toBe(1); return result({ ...original, title: "已发出", version: 2 }); }); const resumed = new EditorStore({ ...original, title: "已发出", version: 2 }, send, () => { }, recovery);
    await resumed.save(); expect(send.mock.calls[0][1].operationId).toBe(first.state.pending!.operationId); expect(resumed.state.draft.title).toBe("后续输入"); expect(resumed.dirty).toBe(true);
  });
  it("retains both conflicting values, merges independent fields, requires explicit resolution", async () => {
    const original = plan(); const remote = { ...original, title: "另一标签页", aesthetic: "柔光", version: 2 };
    const send = vi.fn().mockRejectedValue(new WorkspaceError("冲突", "VERSION_CONFLICT", { plan: remote })); const store = new EditorStore(original, send, () => { });
    store.edit(d => { d.title = "本页标题"; d.genre = "人像"; }); await store.save();
    expect(store.state.phase).toBe("conflict"); expect(store.state.draft.title).toBe("本页标题"); expect(store.state.draft.aesthetic).toBe("柔光"); expect(store.state.draft.genre).toBe("人像"); expect(store.state.conflicts[0].remote).toBe("另一标签页");
    await store.save(); expect(send).toHaveBeenCalledTimes(1); store.resolve(0, "remote"); expect(store.state.draft.title).toBe("另一标签页"); expect(store.state.phase).toBe("dirty");
  });
  it("merges stable block properties without overwriting independent edits", () => {
    const id = crypto.randomUUID(); const base = planContentSchema.parse({ blocks: [{ id, type: "text", section: "notes", order: 0, layout: { x: 0, y: 0, width: 1 } }] }); const local = structuredClone(base), remote = structuredClone(base);
    local.blocks[0].text = "我的输入"; remote.blocks[0].layout.y = 200;
    const merged = mergeContent(base, local, remote); expect(merged.conflicts).toEqual([]); expect(merged.draft.blocks[0]).toMatchObject({ text: "我的输入", layout: { y: 200 } });
  });
  it("integrates historical/external results with input typed while their request ran", () => {
    const original = plan(); const store = new EditorStore(original, vi.fn(), () => { }); store.edit(d => { d.title = "请求期间输入"; });
    store.integrateExternal(original, { ...original, genre: "人像", version: 2 }); expect(store.state.draft.title).toBe("请求期间输入"); expect(store.state.draft.genre).toBe("人像"); expect(store.dirty).toBe(true);
  });
  it("does not persist or notify a late response after account/resource disposal", async () => {
    const original = plan(), waiting = deferred<PlanUpdateResult>(), persist = vi.fn(), notify = vi.fn(); const store = new EditorStore(original, () => waiting.promise, persist); store.subscribe(notify); store.edit(d => { d.title = "私人草稿"; }); const saving = store.save(); store.dispose(); const count = persist.mock.calls.length; waiting.resolve(result({ ...original, title: "私人草稿", version: 2 })); await saving; expect(persist).toHaveBeenCalledTimes(count); expect(notify).toHaveBeenCalledTimes(2);
  });
  it("invalid content and explicit save failure keep input and never claim saved", async () => {
    const original = plan(), send = vi.fn().mockRejectedValue(new WorkspaceError("校验失败", "INVALID_INPUT")); const store = new EditorStore(original, send, () => { }); store.edit(d => { d.title = "保留"; }); await store.save(); expect(store.state.phase).toBe("error"); expect(store.state.draft.title).toBe("保留"); expect(store.state.saved.title).toBe(original.title); expect(store.state.pending).toBeNull();
    store.edit(d => { d.shootStart = "2026-10-29T12:00:00+08:00"; d.shootEnd = "2026-10-29T10:00:00+08:00"; }); await store.save(); expect(send).toHaveBeenCalledTimes(1); expect(store.state.phase).toBe("error");
  });
  it("recovery is owner/plan scoped and clearing one owner preserves another", () => {
    const values = new Map([[recoveryKey("a", "p"), "private"], [recoveryKey("b", "p"), "other"], ["unrelated", "keep"]]);
    const storage = { get length() { return values.size; }, key: (i: number) => [...values.keys()][i] || null, removeItem: (k: string) => { values.delete(k); }, clear: () => values.clear(), getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v); } } as Storage;
    clearOwnerRecovery(storage, "a"); expect([...values.keys()]).toEqual([recoveryKey("b", "p"), "unrelated"]); expect(recoveryKey("a", "p")).not.toBe(recoveryKey("a", "q"));
  });
  it("removes linked annotations with image deletion and keeps normalized geometry across reflow", () => {
    const image = crypto.randomUUID(), assetId = crypto.randomUUID(); const base = planContentSchema.parse({ blocks: [{ id: image, type: "image", section: "references", order: 0, layout: { x: 0, y: 0, width: 1 }, assetId }], annotations: [{ id: crypto.randomUUID(), assetId, type: "line", points: [{ x: .2, y: .3 }, { x: .8, y: .9 }], text: "逆光边缘" }] });
    const next = structuredClone(base); next.blocks = []; next.annotations = []; expect(operationsBetween(base, next).map(o => o.type)).toEqual(["remove-block", "remove-annotation"]);
    expect(normalizedPoint(50, 80, { left: 10, top: 20, width: 200, height: 200 })).toEqual({ x: .2, y: .3 }); expect(normalizedPoint(90, 140, { left: 10, top: 20, width: 400, height: 400 })).toEqual({ x: .2, y: .3 }); expect(contentOf(plan({ ...base })).annotations[0].points).toEqual(base.annotations[0].points);
  });
  it("keeps an image/annotation dependency conflict actionable after remote image deletion", () => {
    const assetId = crypto.randomUUID(), blockId = crypto.randomUUID();
    const base = plan({ blocks: [{ id: blockId, assetId, type: "image", section: "references", order: 0, layout: { x: 0, y: 0, width: 1 }, text: "", items: [], locked: false }] });
    const store = new EditorStore(base, vi.fn(), () => {});
    store.edit(d => { d.annotations.push({ id: crypto.randomUUID(), assetId, type: "note", points: [{ x: .5, y: .5 }], text: "新批注" }); });
    store.integrateExternal(base, { ...base, blocks: [], version: 2 });
    expect(store.state.conflicts).toHaveLength(1); expect(store.state.draft.blocks).toHaveLength(1); expect(store.state.draft.annotations).toHaveLength(1);
    store.resolve(0, "remote"); expect(store.state.draft.blocks).toEqual([]); expect(store.state.draft.annotations).toEqual([]); expect(store.state.phase).toBe("saved");
  });

  it("treats PostgreSQL JSONB property ordering as the same content and stops autosaving", async () => {
    const block = { id: crypto.randomUUID(), type: "text" as const, section: "notes" as const, order: 0, layout: { x: 0, y: 0, width: 1 }, text: "", assetId: null, locked: false, items: [] };
    const original = plan({ blocks: [block] });
    const reordered = { ...block, layout: { width: 1, y: 0, x: 0 } };
    const store = new EditorStore(original, async () => result({ ...original, blocks: [reordered], title: "已改", version: 2 }), () => {});
    store.edit(d => { d.title = "已改"; }); await store.save(); expect(store.dirty).toBe(false); expect(store.state.phase).toBe("saved"); expect(operationsBetween(store.state.saved, store.state.draft)).toEqual([]);
  });

  it("keeps unresolved choices across focus refreshes and updates their local preview", async () => {
    const base = plan(); const remote = { ...base, title: "服务器标题", version: 2 };
    const store = new EditorStore(base, async () => { throw new WorkspaceError("冲突", "VERSION_CONFLICT", { plan: remote }); }, () => {});
    store.edit(d => { d.title = "我的标题"; }); await store.save();
    store.edit(d => { d.title = "继续修改的标题"; });
    expect(store.state.conflicts[0].local).toBe("继续修改的标题");
    store.integrateExternal(remote, { ...remote, genre: "街拍", version: 3 });
    expect(store.state.phase).toBe("conflict"); expect(store.state.conflicts).toHaveLength(1); expect(store.state.draft.genre).toBe("街拍");
    store.resolve(0, "remote"); expect(store.state.draft.title).toBe("服务器标题"); expect(store.dirty).toBe(false);
  });

  it("persists unresolved conflicts through a reload instead of silently autosaving local input", async () => {
    const base = plan(); const remote = { ...base, title: "服务器标题", version: 2 }; let recovery: import("../../src/components/planner/editor-state").Recovery | null = null;
    const first = new EditorStore(base, async () => { throw new WorkspaceError("冲突", "VERSION_CONFLICT", { plan: remote }); }, value => { recovery = value; });
    first.edit(d => { d.title = "尚未确认的本页标题"; }); await first.save();
    const send = vi.fn(); const resumed = new EditorStore(remote, send, () => {}, recovery);
    expect(resumed.state.phase).toBe("conflict"); expect(resumed.state.draft.title).toBe("尚未确认的本页标题"); expect(resumed.state.conflicts[0].remote).toBe("服务器标题");
    await resumed.save(); expect(send).not.toHaveBeenCalled(); resumed.resolve(0, "remote"); expect(resumed.dirty).toBe(false);
  });

});
