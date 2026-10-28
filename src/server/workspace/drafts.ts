import "server-only";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { PoolClient } from "pg";
import { createPlanDraftSchema, draftIdentitySchema, planContentSchema, planDraftContentSchema, reviseDraftSchema, stashPlanDraftSchema, type DraftContribution, type DraftUpdateResult, type PlanContent, type PlanDraft, type PlanDraftSnapshot, type PlanOperation, type PlanCommitResult, type DraftResolution, type PlanChange } from "../../domain/workspace/plans";
import { assertConfigVersion } from "./config";
import { withOwnerLock } from "./db";
import { WorkspaceError } from "./errors";
import { diffPlan, mergePlan, rebasePlan, operateDraft, protectLocked, undoPlan } from "./plan-operations";
import { assetIds, checkReferences, commitRevision, notFound, parse, parseId, planRow, view, type PlanWriteContext } from "./plans";
import { findReceipt, requestHash, saveReceipt } from "./receipts";
type DraftRow = { base_version: number; draft_version: number; content: PlanContent; contributions: DraftContribution[]; updated_at: Date };
export async function readDraft(client: Pick<PoolClient, "query">, ownerId: string, id: string): Promise<PlanDraft> {
  const saved = view(await planRow(client, ownerId, id));
  // Explicit compatibility APIs may have advanced the saved head. Preserve a differing draft for a visible conflict.
  let row = (await client.query<DraftRow>("SELECT * FROM plan_drafts WHERE owner_id=$1 AND plan_id=$2", [ownerId,id])).rows[0];
  if (!row) { row = (await client.query<DraftRow>("INSERT INTO plan_drafts(owner_id,plan_id,base_version,content) VALUES($1,$2,$3,$4) ON CONFLICT(owner_id,plan_id) DO UPDATE SET plan_id=excluded.plan_id RETURNING *", [ownerId,id,saved.version,JSON.stringify(planContentSchema.parse(Object.fromEntries(Object.keys(planContentSchema.shape).map(k=>[k,saved[k as keyof typeof saved]]))))])).rows[0]; }
  let baseContent:PlanContent|undefined,conflicts:PlanDraft["conflicts"];
  if(row.base_version!==saved.version) {
    baseContent=row.base_version===0?planContentSchema.parse({}):(await client.query("SELECT data FROM plan_revisions WHERE owner_id=$1 AND plan_id=$2 AND version=$3",[ownerId,id,row.base_version])).rows[0]?.data;
    if(!baseContent)throw new WorkspaceError("DRAFT_BASE_UNAVAILABLE",409,"草稿基础版本不存在，请保留本页内容并恢复历史");
    conflicts=mergePlan(baseContent,saved,row.content).conflicts;
  }
  return { ...(baseContent?{baseContent,conflicts}:{}), saved, plan: {...saved,...row.content}, baseVersion:row.base_version, draftVersion:row.draft_version, contributions:row.contributions, updatedAt:row.updated_at.toISOString() };
}
export async function getPlanDraft(ownerId: string,id: string) { parseId(id); return withOwnerLock(ownerId, client=>readDraft(client,ownerId,id)); }
export function checkDraft(draft: PlanDraft, input: {baseVersion:number;baseDraftVersion:number}, pending:unknown,allowRebase=false) {
  if ((!allowRebase && draft.baseVersion!==draft.saved.version) || draft.saved.version!==input.baseVersion || draft.draftVersion!==input.baseDraftVersion) throw new WorkspaceError("DRAFT_CONFLICT",409,"工作草稿已有更新，请合并待保存内容",{draft,plan:draft.plan,currentVersion:draft.saved.version,pending});
}
function fieldValue(content: PlanContent, field: string): unknown { let v: unknown=content; for (const key of field.split(".")) { if (!["__proto__","constructor","prototype"].includes(key) && v && typeof v==="object") v=Array.isArray(v)?(/^\d+$/.test(key)?v[Number(key)]:v.find(a=>a.id===key)):(v as Record<string,unknown>)[key]; else return undefined; } return v; }
/** Source target correction retracts copies, merge dependents, receipts, and old Agent candidates. */
async function retractCorrectedSources(client: PoolClient,ownerId:string,id:string,next:PlanContent) {
  const rows=(await client.query("SELECT r.kind,r.id,r.data FROM records r WHERE r.owner_id=$1 AND r.plan_id=$2 AND r.kind IN ('memory','place','spot')",[ownerId,id])).rows;
  const removed:string[]=[];
  for(const row of rows) for(const e of row.data.evidence??[]) if(e.sourceKind==="draft") {
    const source=(await client.query("SELECT content FROM plan_draft_snapshots WHERE owner_id=$1 AND plan_id=$2 AND id=$3",[ownerId,id,e.sourceId])).rows[0];
    if(!source || !isDeepStrictEqual(fieldValue(source.content,e.field),fieldValue(next,e.field))) { await client.query("DELETE FROM records WHERE owner_id=$1 AND kind=$2 AND id=$3",[ownerId,row.kind,row.id]); removed.push(row.id); break; }
  }
  if(removed.length) {
    await client.query("UPDATE agent_turns SET result=jsonb_set(result,'{candidates}',coalesce((SELECT jsonb_agg(c) FROM jsonb_array_elements(result->'candidates') c WHERE NOT(c->>'id'=ANY($3::text[]))),'[]'::jsonb)) WHERE owner_id=$1 AND plan_id=$2 AND result IS NOT NULL",[ownerId,id,removed]);
    await client.query("UPDATE receipts SET result='{}',revoked=true WHERE owner_id=$1 AND plan_id=$2 AND (kind LIKE 'agent:%' OR kind='library:propose')",[ownerId,id]);
  }
}
function leafChanges(changes:PlanChange[]):PlanChange[] {
  const out:PlanChange[]=[];
  const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
  function flatten(c:PlanChange){
    if(object(c.before)||object(c.after)) {
      const before=object(c.before)?c.before:{},after=object(c.after)?c.after:{};
      for(const key of new Set([...Object.keys(before),...Object.keys(after)]))flatten({...c,path:[...c.path,key],beforeExists:c.beforeExists&&Object.hasOwn(before,key),afterExists:c.afterExists&&Object.hasOwn(after,key),before:before[key]??null,after:after[key]??null});
    }else out.push(c);
  }
  changes.forEach(flatten);return out;
}
/** Attribution is bounded by the final net leaf changes, rather than every keystroke/stash. */
function contributionsFor(saved:PlanContent,next:PlanContent,prior:DraftContribution[],latest:DraftContribution):DraftContribution[] {
  const events=[...prior,latest],groups=new Map<string,DraftContribution>();
  for(const leaf of leafChanges(diffPlan(saved,next))) {
    const event=[...events].reverse().find(e=>e.changes.some(c=>c.target===leaf.target&&(c.path.every((p,i)=>leaf.path[i]===p)||leaf.path.every((p,i)=>c.path[i]===p))))??latest;
    const {changes:_changes,...identity}=event;void _changes;
    const key=JSON.stringify(identity);const group=groups.get(key)??{...identity,changes:[]};group.changes.push(leaf);groups.set(key,group);
  }
  return [...groups.values()];
}
export async function writeDraft(client:PoolClient,ownerId:string,id:string,before:PlanDraft,next:PlanContent,operationId:string,context:PlanWriteContext={},snapshotId?:string,origin?:{action:"restore"|"undo";sourceRevisionId:string}):Promise<DraftUpdateResult> {
  next=parse(planDraftContentSchema,next);
  const images=new Set(next.blocks.flatMap(b=>b.assetId?[b.assetId]:[])); if(next.annotations.some(a=>!images.has(a.assetId))) throw new WorkspaceError("INVALID_INPUT",422,"图片批注须关联计划图片");
  if(context.actor==="agent") { await assertConfigVersion(client,ownerId,context.configVersion); protectLocked(before.plan,next,context.acceptedLockedBlockIds); }
  await checkReferences(client,ownerId,next,before.plan);
  const diff=diffPlan(before.plan,next);
  if(!diff.length && before.baseVersion===before.saved.version) return {...before,diff,conflicts:[]};
  const contributions=contributionsFor(before.saved,next,before.contributions,{actor:context.actor??"user",changes:leafChanges(diff),operationId,...origin,...(context.actor==="agent"?{configVersion:context.configVersion,snapshotId}: {})});
  await client.query("UPDATE plan_drafts SET content=$3,draft_version=draft_version+1,contributions=$4,base_version=$5,updated_at=now() WHERE owner_id=$1 AND plan_id=$2",[ownerId,id,JSON.stringify(next),JSON.stringify(contributions),before.saved.version]);
  await client.query("DELETE FROM plan_draft_asset_refs WHERE owner_id=$1 AND plan_id=$2",[ownerId,id]);
  for(const asset of assetIds(next)) await client.query("INSERT INTO plan_draft_asset_refs VALUES($1,$2,$3)",[ownerId,id,asset]);
  const invalidated=diff.map(c=>{const [kind,target]=c.target.split(":");return [...(kind==="field"?[target]:[kind==="block"?"blocks":"annotations",target]),...c.path].join(".");});
  await client.query("UPDATE plan_draft_snapshots SET invalidated_fields=ARRAY(SELECT DISTINCT unnest(invalidated_fields||$3::text[])) WHERE owner_id=$1 AND plan_id=$2",[ownerId,id,invalidated]);
  await retractCorrectedSources(client,ownerId,id,next);
  return {...await readDraft(client,ownerId,id),diff,conflicts:[]};
}
export async function createPlanDraft(ownerId:string,raw:unknown):Promise<PlanDraft> {
  const input=parse(createPlanDraftSchema,raw),hash=requestHash(input);
  return withOwnerLock(ownerId,async client=>{
    const replay=await findReceipt<PlanDraft>(client,ownerId,input.operationId,"plan:draft-create",input.id,hash);if(replay)return replay;
    if((await client.query("SELECT 1 FROM plans WHERE owner_id=$1 AND id=$2",[ownerId,input.id])).rowCount) throw new WorkspaceError("VERSION_CONFLICT",409,"计划编号已存在");
    const baseline=planContentSchema.parse({});
    await client.query("INSERT INTO plans(owner_id,id,version,generation,data) VALUES($1,$2,0,0,$3)",[ownerId,input.id,JSON.stringify(baseline)]);
    await client.query("INSERT INTO plan_drafts(owner_id,plan_id,base_version,content) VALUES($1,$2,0,$3)",[ownerId,input.id,JSON.stringify(baseline)]);
    const result=await writeDraft(client,ownerId,input.id,await readDraft(client,ownerId,input.id),input.plan,input.operationId);
    await saveReceipt(client,ownerId,input.operationId,"plan:draft-create",input.id,hash,result,input.id);return result;
  });
}
export async function stashPlanDraft(ownerId:string,id:string,raw:unknown):Promise<DraftUpdateResult> {
  parseId(id);const input=parse(stashPlanDraftSchema,raw),hash=requestHash(input);
  return withOwnerLock(ownerId,async client=>{const replay=await findReceipt<DraftUpdateResult>(client,ownerId,input.operationId,"plan:draft-stash",id,hash);if(replay)return replay;const before=await readDraft(client,ownerId,id);checkDraft(before,input,input,true);
    let next=input.content;
    if(before.baseVersion!==before.saved.version){
      if(input.resolutions===undefined)throw new WorkspaceError("DRAFT_CONFLICT",409,"已保存版本在草稿期间更新，请逐项合并",{draft:before,conflicts:before.conflicts,pending:input});
      next=rebasePlan(before.baseContent!,before.saved,before.plan,input.content,input.resolutions);
    } else if(input.resolutions?.length)throw new WorkspaceError("INVALID_RESOLUTIONS",422,"当前没有需要解决的保存头冲突");
    const result=await writeDraft(client,ownerId,id,before,next,input.operationId);await saveReceipt(client,ownerId,input.operationId,"plan:draft-stash",id,hash,result,id);return result;});
}
export async function captureDraft(client:PoolClient,ownerId:string,id:string):Promise<PlanDraftSnapshot> {
  const d=await readDraft(client,ownerId,id), snapshot={id:randomUUID(),planId:id,baseVersion:d.baseVersion,draftVersion:d.draftVersion,content:planDraftContentSchema.parse(Object.fromEntries(Object.keys(planDraftContentSchema.shape).map(k=>[k,d.plan[k as keyof typeof d.plan]]))),contributions:d.contributions};
  await client.query("INSERT INTO plan_draft_snapshots(owner_id,plan_id,id,base_version,draft_version,content,contributions,content_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[ownerId,id,snapshot.id,d.baseVersion,d.draftVersion,JSON.stringify(snapshot.content),JSON.stringify(d.contributions),requestHash(snapshot.content)]);
  for(const asset of assetIds(snapshot.content)) await client.query("INSERT INTO plan_snapshot_asset_refs VALUES($1,$2,$3)",[ownerId,snapshot.id,asset]);
  return snapshot;
}
export async function applyDraftOperations(client:PoolClient,ownerId:string,id:string,operations:PlanOperation[],operationId:string,context:PlanWriteContext={},snapshot?:PlanDraftSnapshot,resolutions?:DraftResolution[]):Promise<DraftUpdateResult> {
  const current=await readDraft(client,ownerId,id);
  const proposed=operateDraft(snapshot?.content??current.plan,operations);
  const merged=snapshot?mergePlan(snapshot.content,current.plan,proposed,resolutions):{content:proposed,conflicts:[]};
  if(merged.conflicts.length) throw new WorkspaceError("DRAFT_CONFLICT",409,"提案与后来输入有差异，双方内容已保留",{draft:current,conflicts:merged.conflicts,pending:operations});
  return writeDraft(client,ownerId,id,current,merged.content,operationId,context,snapshot?.id);
}
export async function commitPlanDraft(ownerId:string,id:string,raw:unknown):Promise<PlanCommitResult> {
  parseId(id);const input=parse(draftIdentitySchema,raw),hash=requestHash(input);
  return withOwnerLock(ownerId,async client=>{
    const replay=await findReceipt<PlanCommitResult>(client,ownerId,input.operationId,"plan:draft-commit",id,hash);if(replay)return replay;
    const draft=await readDraft(client,ownerId,id);checkDraft(draft,input,input);
    const next=parse(planContentSchema,Object.fromEntries(Object.keys(planContentSchema.shape).map(k=>[k,draft.plan[k as keyof typeof draft.plan]])));
    const diff=diffPlan(draft.saved,next);
    let revision=null;
    if(draft.saved.version===0||diff.length) {
      const intent=[...draft.contributions].reverse().find(c=>c.changes.some(change=>change.target==="field:assessmentEnabled"));
      const result=await commitRevision(client,ownerId,id,await planRow(client,ownerId,id),next,input,draft.saved.version===0?"create":"apply",null,[],{},!!intent?.action);revision=result.revision;
      const contributions=contributionsFor(draft.saved,next,draft.contributions,{actor:"user",changes:[],operationId:input.operationId});revision.contributions=contributions;
      await client.query("UPDATE plan_revisions SET contributions=$3 WHERE owner_id=$1 AND id=$2",[ownerId,revision.id,JSON.stringify(contributions)]);
      await client.query("UPDATE plan_drafts SET base_version=$3,draft_version=draft_version+1,contributions='[]',updated_at=now() WHERE owner_id=$1 AND plan_id=$2",[ownerId,id,result.plan.version]);
    }
    const result={...await readDraft(client,ownerId,id),revision,diff,conflicts:[],created:revision!==null};
    await saveReceipt(client,ownerId,input.operationId,"plan:draft-commit",id,hash,result,id);return result;
  });
}
export async function revisePlanDraft(ownerId:string,id:string,raw:unknown):Promise<DraftUpdateResult> {
  const input=parse(reviseDraftSchema,raw),hash=requestHash(input);parseId(id);
  return withOwnerLock(ownerId,async client=>{
    const replay=await findReceipt<DraftUpdateResult>(client,ownerId,input.operationId,`plan:draft-${input.action}`,id,hash);if(replay)return replay;
    const draft=await readDraft(client,ownerId,id);checkDraft(draft,input,input);
    const r=(await client.query("SELECT * FROM plan_revisions WHERE owner_id=$1 AND plan_id=$2 AND id=$3",[ownerId,id,input.revisionId])).rows[0];if(!r)throw notFound();
    const next=input.action==="restore"?{content:r.data,conflicts:[]}:undoPlan(draft.plan,r.diff,true);
    const result={...await writeDraft(client,ownerId,id,draft,next.content,input.operationId,{},undefined,{action:input.action,sourceRevisionId:input.revisionId}),conflicts:next.conflicts};
    await saveReceipt(client,ownerId,input.operationId,`plan:draft-${input.action}`,id,hash,result,id);return result;
  });
}
