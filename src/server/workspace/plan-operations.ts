import "server-only";
import { isDeepStrictEqual } from "node:util";
import { planContentSchema, planDraftContentSchema, type PlanChange, type PlanConflict, type PlanContent, type PlanOperation, type DraftResolution } from "../../domain/workspace/plans";
import { invalid, WorkspaceError } from "./errors";

const clone = <T>(value: T): T => structuredClone(value);
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
function walk(target: string, path: string[], before: unknown, after: unknown, beforeExists: boolean, afterExists: boolean, out: PlanChange[]) {
    if (beforeExists === afterExists && isDeepStrictEqual(before, after)) return;
    if (beforeExists && afterExists && object(before) && object(after)) {
        for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) walk(target, [...path, key], before[key], after[key], Object.hasOwn(before, key), Object.hasOwn(after, key), out);
    } else out.push({ target, path, beforeExists, afterExists, before: beforeExists ? before : null, after: afterExists ? after : null });
}
export function diffPlan(before: PlanContent | null, after: PlanContent): PlanChange[] {
    const out: PlanChange[] = [];
    for (const key of Object.keys(after).filter(k => k !== "blocks" && k !== "annotations") as (keyof PlanContent)[]) walk(`field:${key}`, [], before?.[key], after[key], before !== null, true, out);
    for (const [key, prefix] of [["blocks", "block"], ["annotations", "annotation"]] as const) {
        const old = new Map((before?.[key] ?? []).map(item => [item.id, item]));
        const next = new Map(after[key].map(item => [item.id, item]));
        for (const id of new Set([...old.keys(), ...next.keys()])) walk(`${prefix}:${id}`, [], old.get(id), next.get(id), old.has(id), next.has(id), out);
    }
    return out;
}
export function operatePlan(before: PlanContent, operations: PlanOperation[], draft = false): PlanContent {
    const next = clone(Object.fromEntries(Object.keys(planDraftContentSchema.shape).map(k=>[k,before[k as keyof PlanContent]])) as PlanContent);
    for (const op of operations) {
        switch (op.type) {
            case "set-field": Object.assign(next, { [op.field]: op.value }); break;
            case "upsert-block": { const index = next.blocks.findIndex(b => b.id === op.block.id); if (index < 0) next.blocks.push(clone(op.block)); else next.blocks[index] = clone(op.block); break; }
            case "remove-block": next.blocks = next.blocks.filter(b => b.id !== op.id); break;
            case "move-block": { const block = next.blocks.find(b => b.id === op.id); if (!block) throw invalid(); Object.assign(block, { section: op.section, order: op.order, layout: clone(op.layout) }); break; }
            case "upsert-annotation": { const index = next.annotations.findIndex(a => a.id === op.annotation.id); if (index < 0) next.annotations.push(clone(op.annotation)); else next.annotations[index] = clone(op.annotation); break; }
            case "remove-annotation": next.annotations = next.annotations.filter(a => a.id !== op.id); break;
        }
    }
    return validateContent(next, draft);
}
export function validateContent(input: unknown, draft = false): PlanContent {
    const result = (draft ? planDraftContentSchema : planContentSchema).safeParse(input);
    if (!result.success) throw invalid();
    const assets = new Set(result.data.blocks.flatMap(b => b.assetId ? [b.assetId] : []));
    if (result.data.annotations.some(a => !assets.has(a.assetId))) throw invalid();
    return result.data;
}
/** Three-way inverse: a missing entity is a conflict, never a reason to recreate later-removed content. */
export function undoPlan(current: PlanContent, changes: PlanChange[], draft = false): { content: PlanContent; conflicts: PlanConflict[] } {
    current=Object.fromEntries(Object.keys(planDraftContentSchema.shape).map(k=>[k,current[k as keyof PlanContent]])) as PlanContent;
    const content = clone(current), conflicts: PlanConflict[] = [];
    for (const change of [...changes].reverse()) {
        const [kind, id] = change.target.split(":");
        const list = kind === "block" ? content.blocks : content.annotations;
        const entity = kind === "field" ? (content as unknown as Record<string, unknown>)[id] : list.find(b => b.id === id);
        let parent: Record<string, unknown> | undefined, key = "", value: unknown = entity;
        let exists = kind === "field" ? Object.hasOwn(content, id) : entity !== undefined;
        for (const segment of change.path) {
            parent = object(value) ? value : undefined; key = segment;
            exists = !!parent && Object.hasOwn(parent, key); value = parent?.[key];
        }
        if (exists !== change.afterExists || (exists && !isDeepStrictEqual(value, change.after)) || (change.path.length > 0 && !parent)) {
            conflicts.push({ target: change.target, path: change.path, expected: change.after, current: exists ? clone(value) : null, proposed: change.before }); continue;
        }
        if (change.path.length) {
            if (change.beforeExists) parent![key] = clone(change.before); else delete parent![key];
        } else if (kind === "field") {
            if (change.beforeExists) Object.assign(content, { [id]: clone(change.before) });
            else conflicts.push({ target: change.target, path: [], expected: change.after, current: value, proposed: null });
        } else {
            const index = list.findIndex(b => b.id === id);
            if (!change.beforeExists) { if (index >= 0) list.splice(index, 1); }
            else if (index < 0) list.push(clone(change.before) as never);
            else list[index] = clone(change.before) as never;
        }
    }
    try { return { content: validateContent(content,draft), conflicts }; }
    catch {
        // Keep independent inverses even when a dependent image/date inverse cannot apply.
        let safe = clone(current);
        const pending = [...changes].reverse().filter(change => !conflicts.some(c => c.target === change.target && isDeepStrictEqual(c.path, change.path)));
        let progress = true;
        while (pending.length && progress) {
            progress = false;
            for (let index = 0; index < pending.length;) {
                const candidate = inverseSingle(safe, pending[index]);
                try {
                    safe = validateContent(candidate,draft);
                    pending.splice(index, 1); progress = true;
                } catch { index++; }
            }
        }
        return { content: safe, conflicts: [...conflicts, ...pending.map(change => ({ target: change.target, path: change.path, expected: change.after, current: change.after, proposed: change.before }))] };
    }
}
/** The caller already checked three-way equality against the original current snapshot. */
function inverseSingle(content: PlanContent, change: PlanChange): PlanContent {
    const next = clone(content), [kind, id] = change.target.split(":");
    const list = kind === "block" ? next.blocks : next.annotations;
    if (!change.path.length) {
        if (kind === "field") { if (change.beforeExists) Object.assign(next, { [id]: clone(change.before) }); }
        else {
            const index = list.findIndex(item => item.id === id);
            if (!change.beforeExists) { if (index >= 0) list.splice(index, 1); }
            else if (index < 0) list.push(clone(change.before) as never);
            else list[index] = clone(change.before) as never;
        }
    } else {
        let parent: unknown = kind === "field" ? (next as unknown as Record<string, unknown>)[id] : list.find(item => item.id === id);
        for (const part of change.path.slice(0, -1)) parent = object(parent) ? parent[part] : undefined;
        if (object(parent)) {
            const key = change.path.at(-1)!;
            if (change.beforeExists) parent[key] = clone(change.before); else delete parent[key];
        }
    }
    return next;
}

export function protectLocked(before: PlanContent, after: PlanContent, acceptedIds: readonly string[] = []) {
    const accepted = new Set(acceptedIds);
    for (const block of before.blocks.filter(b => b.locked && !accepted.has(b.id))) {
        if (!isDeepStrictEqual(block, after.blocks.find(b => b.id === block.id))) throw new WorkspaceError("LOCKED_CONTENT", 409, "锁定内容需要先采纳修改建议", { blockId: block.id });
        const priorAnnotations = before.annotations.filter(a => a.assetId === block.assetId);
        if (!isDeepStrictEqual(priorAnnotations, after.annotations.filter(a => a.assetId === block.assetId))) throw new WorkspaceError("LOCKED_CONTENT", 409, "锁定内容需要先采纳修改建议", { blockId: block.id });
    }
}

export const operateDraft = (before: PlanContent, operations: PlanOperation[]) => operatePlan(before, operations, true);
/** Apply only leaves still matching the captured draft. Reject any overlap atomically. */
function changeValue(content:PlanContent,change:PlanChange) {
    const [kind,id]=change.target.split(":");
    let value:unknown=kind==="field"?(content as unknown as Record<string,unknown>)[id]:(kind==="block"?content.blocks:content.annotations).find(v=>v.id===id);
    let exists=kind==="field"?Object.hasOwn(content,id):value!==undefined;
    for(const part of change.path){exists=object(value)&&Object.hasOwn(value,part);value=object(value)?value[part]:undefined;}
    return {value,exists};
}
export function mergePlan(base: PlanContent, current: PlanContent, proposed: PlanContent, resolutions?:DraftResolution[]) {
    const inverse=diffPlan(proposed,base).filter(change=>{const actual=changeValue(current,change);return actual.exists!==change.beforeExists || !isDeepStrictEqual(actual.value,change.beforeExists?change.before:undefined);});
    const merged=undoPlan(current,inverse,true);
    if(resolutions===undefined)return merged;
    const key=(r:{target:string;path:string[]})=>JSON.stringify([r.target,r.path]);
    const keys=new Set(resolutions.map(key)), conflicts=new Set(merged.conflicts.map(key));
    if(keys.size!==resolutions.length || keys.size!==conflicts.size || [...keys].some(k=>!conflicts.has(k))) throw new WorkspaceError("INVALID_RESOLUTIONS",422,"请逐项选择全部实际冲突；重复或未知目标不能采纳");
    const force=resolutions.filter(r=>r.choice==="proposal").map(r=>{const change=inverse.find(c=>key(c)===key(r))!;const actual=changeValue(merged.content,change);return {...change,after:actual.exists?actual.value:null,afterExists:actual.exists};});
    const result=undoPlan(merged.content,force,true);
    if(result.conflicts.length)throw new WorkspaceError("INVALID_RESOLUTIONS",422,"所选内容的图片或字段关系不完整，请重新选择");
    return result;
}
/** Resolve saved-head drift against both the persisted working copy and the submitted local copy. */
export function rebasePlan(base:PlanContent,current:PlanContent,working:PlanContent,proposed:PlanContent,resolutions:DraftResolution[]) {
    const key=(r:{target:string;path:string[]})=>JSON.stringify([r.target,r.path]);
    const merged=mergePlan(base,current,proposed);
    const conflicts=[...new Map([...mergePlan(base,current,working).conflicts,...merged.conflicts].map(c=>[key(c),c])).values()];
    const keys=new Set(resolutions.map(key));
    if(keys.size!==resolutions.length||keys.size!==conflicts.length||conflicts.some(c=>!keys.has(key(c))))throw new WorkspaceError("INVALID_RESOLUTIONS",422,"请逐项选择全部保存头冲突；重复或未知目标不能提交");
    const force=resolutions.map(r=>{const c=conflicts.find(c=>key(c)===key(r))!;const probe:PlanChange={...c,before:null,after:null,beforeExists:false,afterExists:false};const selected=changeValue(r.choice==="current"?current:proposed,probe),actual=changeValue(merged.content,probe);return {...probe,before:selected.exists?selected.value:null,beforeExists:selected.exists,after:actual.exists?actual.value:null,afterExists:actual.exists};});
    const result=undoPlan(merged.content,force,true);
    if(result.conflicts.length)throw new WorkspaceError("INVALID_RESOLUTIONS",422,"所选内容的图片或字段关系不完整，请重新选择");
    return result.content;
}
