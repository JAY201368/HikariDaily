import "server-only";
import { isDeepStrictEqual } from "node:util";
import { applyDraftOperations, readDraft, checkDraft } from "./drafts";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { canonicalGenre, libraryMutationSchema, libraryContentSchema, libraryKindSchema, privateContextSchema, extractionOutputSchema, type LibraryContent, type LibraryEntry, type LibraryKind, type PrivateContext, type PrivateEvidence } from "../../domain/workspace/library";
import { writeIdentitySchema } from "../../domain/workspace/plans";
import type { DraftUpdateResult, PlanDraftSnapshot } from "../../domain/workspace/plans";
import { query, withOwnerLock } from "./db";
import { invalid, WorkspaceError } from "./errors";
import { notFound, parse, parseId } from "./plans";
import { findReceipt, requestHash, saveReceipt } from "./receipts";
import { assertConfigVersion } from "./config";
import { hasDefensiveDisclaimer } from "./advice-policy";
import { checkPrivateVersion, libraryView, privateRow, retractDependents, revokePrivateReceipts, writeLibrary, type LibraryData, type PrivateRow } from "./private-records";

export function evidenceValue(source: unknown, field: string): unknown {
  if (!/^[a-zA-Z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9-]+)*$/.test(field) || field.split(".").some(p=>["__proto__","prototype","constructor"].includes(p))) return undefined;
  let value: unknown = source;
  for (const part of field.split(".")) {
    if (!value || typeof value !== "object") return undefined;
    value = Array.isArray(value) ? (/^\d+$/.test(part)?value[Number(part)]:value.find(v=>v.id===part)) : Object.hasOwn(value,part) ? (value as Record<string, unknown>)[part] : undefined;
  }
  return value;
}
/** Only draft evidence is canonicalized; saved plan/feedback history keeps its existing paths. */
export function stableDraftField(source:unknown,field:string):string {
  let value:unknown=source;const parts:string[]=[];
  for(const part of field.split(".")) {
    if(Array.isArray(value)) {const selected=/^\d+$/.test(part)?value[Number(part)]:value.find(v=>v?.id===part);parts.push(selected&&typeof selected.id==="string"?selected.id:part);value=selected;}
    else {parts.push(part);value=value&&typeof value==="object"&&Object.hasOwn(value,part)?(value as Record<string,unknown>)[part]:undefined;}
  }
  return parts.join(".");
}
/** Evidence always resolves an owner-scoped saved record/revision; quotation is literal, never a model claim. */
export async function validateEvidence(client: PoolClient, ownerId: string, evidence: PrivateEvidence): Promise<string> {
  let source: unknown, planId: string;
  if (evidence.sourceKind === "feedback") {
    const row = await privateRow(client, ownerId, "feedback", evidence.sourceId);
    checkPrivateVersion(row, evidence.version, evidence); source = row.data; planId = row.plan_id!;
  } else if (evidence.sourceKind === "draft") {
    const row = (await client.query("SELECT s.content,s.plan_id,s.draft_version,s.invalidated_fields,d.content AS current FROM plan_draft_snapshots s JOIN plan_drafts d ON d.owner_id=s.owner_id AND d.plan_id=s.plan_id WHERE s.owner_id=$1 AND s.id=$2", [ownerId,evidence.sourceId])).rows[0];
    if(!row)throw notFound();
    evidence={...evidence,field:stableDraftField(row.content,evidence.field)};
    if (row.draft_version !== evidence.version || row.invalidated_fields.some((path:string)=>evidence.field===path||evidence.field.startsWith(path+".")||path.startsWith(evidence.field+".")) || !isDeepStrictEqual(evidenceValue(row.content,evidence.field),evidenceValue(row.current,evidence.field))) throw notFound();
    source=row.content; planId=row.plan_id;
  } else {
    const row = (await client.query("SELECT data FROM plan_revisions WHERE owner_id=$1 AND plan_id=$2 AND version=$3", [ownerId, evidence.sourceId, evidence.version])).rows[0];
    if (!row) throw notFound(); source = row.data; planId = evidence.sourceId;
  }
  const value = evidenceValue(source, evidence.field);
  const encoded = typeof value === "string" ? value : JSON.stringify(value);
  if (!encoded || !encoded.includes(evidence.quote)) throw new WorkspaceError("INVALID_EVIDENCE", 422, "候选依据与已保存记录不符");
  return planId;
}
export async function addLibraryDependencies(client: PoolClient, ownerId: string, kind: LibraryKind, id: string, evidence: PrivateEvidence[]) {
  for (const e of evidence) if (e.sourceKind === "feedback") await client.query(`INSERT INTO library_dependencies(owner_id,kind,resource_id,source_kind,source_id,source_version) VALUES($1,$2,$3,'feedback',$4,$5) ON CONFLICT DO NOTHING`, [ownerId, kind, id, e.sourceId, e.version]);
}
async function validateContentReferences(client: PoolClient, ownerId: string, content: LibraryContent, old?: LibraryContent) {
  if (content.kind === "spot" && content.placeId && !(old?.kind === "spot" && old.placeId === content.placeId)) {
    const place = await privateRow(client, ownerId, "place", content.placeId); if (place.data.status !== "adopted") throw notFound();
  }
  if (content.kind !== "memory" && content.access.confirmed && (!content.access.verifiedAt || !content.access.source)) throw invalid();
}
const active = (entry: LibraryEntry) => { if (entry.status !== "adopted") throw new WorkspaceError("NOT_ADOPTED", 409, "请先采纳资料"); };

/** User mutations. Model callers submit proposals through their separately authorized generation boundary. */
export type LibraryMutationResult = LibraryEntry | DraftUpdateResult | { id: string; deleted: true };
export async function mutateLibrary(ownerId: string, raw: unknown): Promise<LibraryMutationResult> {
  const input = parse(libraryMutationSchema, raw), hash = requestHash(input);
  const kind = "content" in input && (input.action === "create" || input.action === "candidate") ? input.content.kind : (input as { kind: LibraryKind }).kind;
  return withOwnerLock(ownerId, async client => {
    const receiptKind = `library:${input.action}`;
    const replay = await findReceipt<LibraryMutationResult>(client, ownerId, input.operationId, receiptKind, input.id, hash); if (replay) return replay;
    let result: LibraryMutationResult, planId: string | null = null;
    if (input.action === "create" || input.action === "candidate") {
      if (input.baseVersion !== 0) throw invalid();
      if ((await client.query("SELECT 1 FROM records WHERE owner_id=$1 AND kind=$2 AND id=$3 UNION ALL SELECT 1 FROM receipts WHERE owner_id=$1 AND resource_id=$3 AND kind LIKE 'library:%'", [ownerId, kind, input.id])).rowCount) throw new WorkspaceError("VERSION_CONFLICT", 409, "资料编号已使用");
      await validateContentReferences(client, ownerId, input.content);
      if (input.source) planId = await validateEvidence(client, ownerId, input.source);
      let evidence = input.source ? [input.source] : [];
      if(input.source?.sourceKind==="draft"){const snap=(await client.query("SELECT content FROM plan_draft_snapshots WHERE owner_id=$1 AND id=$2",[ownerId,input.source.sourceId])).rows[0];evidence=[{...input.source,field:stableDraftField(snap.content,input.source.field)}];}
      result = await writeLibrary(client, ownerId, kind, input.id, 1, { content: input.content, status: input.action === "create" ? "adopted" : "candidate", origin: "user-record", evidence, ownEvidence: evidence, ownPhotos: input.content.photos, generation: null, mergedInto: null, mergedSources: [] }, planId);
      await addLibraryDependencies(client, ownerId, kind, input.id, evidence);
    } else {
      const old = await privateRow(client, ownerId, kind, input.id); checkPrivateVersion(old, input.baseVersion, input);
      const entry = libraryView(old); planId = old.plan_id;
      if (input.action === "delete") {
        await client.query("DELETE FROM records WHERE owner_id=$1 AND kind=$2 AND id=$3", [ownerId, kind, input.id]); result = { id: input.id, deleted: true };
      } else if (input.action === "reuse") {
        active(entry); if (entry.content.kind === "memory") throw invalid();
        const c = entry.content;
        let parentPlaceId = c.kind === "place" ? entry.id : c.placeId;
        if (c.kind === "spot" && parentPlaceId && !(await client.query("SELECT 1 FROM records WHERE owner_id=$1 AND kind='place' AND id=$2 AND data->>'status'='adopted'", [ownerId, parentPlaceId])).rowCount) parentPlaceId = null;
        // The selected spot's unknown coordinates stay unknown; never substitute its enclosing place's center.
        const draft=await readDraft(client,ownerId,input.planId); checkDraft(draft,{baseVersion:input.planVersion,baseDraftVersion:input.baseDraftVersion},input);
        result = await applyDraftOperations(client, ownerId, input.planId, [{ type: "set-field", field: "location", value: { name: c.location.name ?? c.label, latitude: c.location.latitude, longitude: c.location.longitude, placeId: parentPlaceId, spotId: c.kind === "spot" ? entry.id : null } }], input.operationId);
        planId = input.planId;
      } else if (input.action === "merge") {
        active(entry); if (input.sourceId === input.id) throw invalid();
        const sourceRow = await privateRow(client, ownerId, kind, input.sourceId); checkPrivateVersion(sourceRow, input.sourceVersion, input); const source = libraryView(sourceRow); active(source);
        await retractDependents(client, ownerId, kind, input.id); await revokePrivateReceipts(client, ownerId, input.id);
        // Explicit target wins conflicts; source variants, provenance and photo references remain addressable.
        const mergedContent = parse(libraryContentSchema, { ...entry.content, photos: [...new Set([...entry.content.photos, ...source.content.photos])] });
        const data: LibraryData = { ...old.data as LibraryData, content: mergedContent, evidence: [...entry.evidence, ...source.evidence], mergedSources: [...entry.mergedSources, { id: source.id, version: source.version, content: source.content, evidence: source.evidence }] };
        result = await writeLibrary(client, ownerId, kind, input.id, old.version + 1, data, planId);
        await revokePrivateReceipts(client, ownerId, source.id);
        await writeLibrary(client, ownerId, kind, source.id, source.version + 1, { ...sourceRow.data as LibraryData, status: "withdrawn", mergedInto: input.id }, source.planId);
        await client.query("INSERT INTO library_dependencies(owner_id,kind,resource_id,source_kind,source_id,source_version,relation) VALUES($1,$2,$3,$2,$4,$5,'merge')", [ownerId, kind, input.id, source.id, source.version + 1]);
      } else {
        if (input.action === "adopt") for (const evidence of entry.evidence) await validateEvidence(client,ownerId,evidence);
        if (input.action === "adopt" && entry.status !== "candidate") throw new WorkspaceError("NOT_CANDIDATE", 409, "只有待采纳候选可被采纳");
        if (input.action === "update" && input.content.kind !== kind) throw invalid();
        if (input.action === "update") await validateContentReferences(client, ownerId, input.content, entry.content);
        if (input.action !== "adopt") { await retractDependents(client, ownerId, kind, input.id); await revokePrivateReceipts(client, ownerId, input.id); }
        const importedPhotos = new Set(entry.mergedSources.flatMap(s => s.content.photos));
        const data: LibraryData = { ...old.data as LibraryData, ...(input.action === "update" ? { content: input.content, ownPhotos: input.content.photos.filter(id => entry.ownPhotos.includes(id) || !importedPhotos.has(id)) } : { status: input.action === "adopt" ? "adopted" as const : "withdrawn" as const }) };
        result = await writeLibrary(client, ownerId, kind, input.id, old.version + 1, data, planId);
      }
    }
    await saveReceipt(client, ownerId, input.operationId, receiptKind, input.id, hash, result, planId); return result;
  });
}
export const librarySearchSchema = z.strictObject({ kind: libraryKindSchema.optional(), status: z.enum(["candidate", "adopted", "withdrawn"]).optional(), query: z.string().max(300).default(""), limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).max(100000).default(0) });
export async function searchLibrary(ownerId: string, raw: unknown = {}) {
  const input = parse(librarySearchSchema, raw);
  return (await query<PrivateRow>(`SELECT * FROM records WHERE owner_id=$1 AND kind IN ('memory','place','spot') AND ($2::text IS NULL OR kind=$2)
    AND ($3::text IS NULL OR data->>'status'=$3) AND ($4='' OR strpos(lower((data->'content')::text),lower($4))>0) ORDER BY updated_at DESC,id LIMIT $5 OFFSET $6`, [ownerId, input.kind ?? null, input.status ?? null, input.query, input.limit, input.offset])).rows.map(libraryView);
}
export async function getLibraryEntry(ownerId: string, kind: LibraryKind, id: string) { parse(libraryKindSchema, kind); return libraryView(await privateRow({ query } as Pick<PoolClient, "query">, ownerId, kind, parseId(id))); }
export async function listLibraryVersions(ownerId: string, kind: LibraryKind, id: string) {
  await getLibraryEntry(ownerId, kind, id);
  return (await query("SELECT version,data,created_at FROM library_versions WHERE owner_id=$1 AND kind=$2 AND resource_id=$3 ORDER BY version DESC", [ownerId, kind, id])).rows.map(r => ({ version: r.version as number, data: r.data as LibraryData, createdAt: (r.created_at as Date).toISOString() }));
}
export function privateApplicable(entry: LibraryEntry, context: PrivateContext): boolean {
  return Object.entries(entry.content.conditions).every(([key, conditions]) => {
    if (!conditions.length) return true;
    const actual = context[key as keyof PrivateContext];
    if (["weather", "equipment", "aesthetics"].includes(key)) return conditions.every(t => t !== "unknown" && actual.includes(t));
    const allowed = key === "genres" ? conditions.map(canonicalGenre) : conditions;
    const sampled = key === "genres" ? actual.map(canonicalGenre) : actual;
    return sampled.length > 0 && !sampled.includes("unknown") && sampled.every(t => allowed.includes(t));
  });
}
/** Owner filtering in SQL and applicability BEFORE ranking. Candidates/withdrawn records never enter later Agent context. */
export async function retrievePrivateLibrary(ownerId: string, contextRaw: PrivateContext, search = "", kind?: LibraryKind, limit = 10): Promise<LibraryEntry[]> {
  const context = parse(privateContextSchema, contextRaw); if (kind) parse(libraryKindSchema, kind); parse(z.string().max(300), search);
  const rows = (await query<PrivateRow>(`SELECT r.* FROM records r WHERE r.owner_id=$1 AND r.kind IN ('memory','place','spot') AND r.data->>'status'='adopted' AND ($2::text IS NULL OR r.kind=$2)
    AND NOT EXISTS(SELECT 1 FROM library_dependencies d LEFT JOIN records s ON s.owner_id=d.owner_id AND s.kind=d.source_kind AND s.id=d.source_id WHERE d.owner_id=r.owner_id AND d.kind=r.kind AND d.resource_id=r.id AND (s.id IS NULL OR s.version<>d.source_version))`, [ownerId, kind ?? null])).rows;
  const terms = search.toLowerCase().split(/[\s,，。]+/).filter(Boolean);
  return rows.map(libraryView).filter(e => privateApplicable(e, context)).map(e => ({ e, score: terms.reduce((n, t) => n + (JSON.stringify(e.content).toLowerCase().includes(t) ? 1 : 0), 0) })).sort((a, b) => b.score - a.score || a.e.id.localeCompare(b.e.id)).slice(0, Math.max(0, Math.min(30, limit))).map(x => x.e);
}
/** Before generated Agent commit, hold owner lock and recheck each retrieved version. */
export async function assertPrivateLibraryCurrent(client: PoolClient, ownerId: string, references: { kind: LibraryKind; id: string; version: number }[]) {
  for (const ref of references) { const row = await privateRow(client, ownerId, ref.kind, ref.id); checkPrivateVersion(row, ref.version, ref); active(libraryView(row)); }
}
/** T04 tool boundary: authenticated server supplies configVersion; model output never chooses its actor or adopts itself. */
export async function proposePlanLibraryCandidates(ownerId: string, raw: unknown, context: { configVersion: number; snapshot?: PlanDraftSnapshot; generation?: Omit<NonNullable<LibraryEntry["generation"]>, "model" | "configVersion" | "sources"> }) {
  return withOwnerLock(ownerId, client => proposePlanLibraryCandidatesInTransaction(client, ownerId, raw, context));
}
/** Caller holds the owner lock; used to atomically persist Agent turn/candidates/plan changes. */
export async function proposePlanLibraryCandidatesInTransaction(client: PoolClient, ownerId: string, raw: unknown, context: { configVersion: number; snapshot?: PlanDraftSnapshot; generation?: Omit<NonNullable<LibraryEntry["generation"]>, "model" | "configVersion" | "sources"> }) {
  const input = parse(writeIdentitySchema.extend({ planId: z.uuid(), candidates: extractionOutputSchema.shape.candidates }).strict(), raw);
  const hash = requestHash({ input, configVersion: context.configVersion });
    await assertConfigVersion(client, ownerId, context.configVersion);
    const replay = await findReceipt<LibraryEntry[]>(client, ownerId, input.operationId, "library:propose", input.planId, hash); if (replay) return replay;
    const plan = (await client.query("SELECT version,data FROM plans WHERE owner_id=$1 AND id=$2", [ownerId, input.planId])).rows[0]; if (!plan) throw notFound();
    if (plan.version !== input.baseVersion) throw new WorkspaceError("VERSION_CONFLICT", 409, "计划已有更新");
    const source = context.snapshot ? {data:context.snapshot.content} : plan;
    const photos = new Set((source.data.blocks as { assetId: string | null }[]).flatMap(b => b.assetId ? [b.assetId] : []));
    const result: LibraryEntry[] = [];
    for (const original of input.candidates) {
      const c = context.snapshot ? {...original,evidence:original.evidence.map(e=> e.sourceKind === "plan" && e.sourceId===input.planId && e.version===input.baseVersion ? {...e,sourceKind:"draft" as const,sourceId:context.snapshot!.id,version:context.snapshot!.draftVersion}:e)} : original;
      if(context.snapshot)c.evidence=c.evidence.map(e=>({...e,field:stableDraftField(context.snapshot!.content,e.field)}));
      if (hasDefensiveDisclaimer(JSON.stringify(c.content)) || c.content.photos.some(id => !photos.has(id)) || c.evidence.some(e => context.snapshot ? e.sourceKind !== "draft" || e.sourceId !== context.snapshot.id || e.version !== context.snapshot.draftVersion : e.sourceKind !== "plan" || e.sourceId !== input.planId || e.version !== input.baseVersion)) throw invalid();
      // Plan locations may be area centers. Agent plan proposals cannot infer exact new coordinates/directions.
      if (c.content.kind !== "memory" && (c.content.location.latitude !== null || c.content.location.longitude !== null || c.content.direction !== null || c.content.access.confirmed || c.content.access.verifiedAt !== null || (c.content.kind === "spot" && c.content.placeId !== null))) throw invalid();
      for (const e of c.evidence) await validateEvidence(client, ownerId, e);
      result.push(await writeLibrary(client, ownerId, c.content.kind, randomUUID(), 1, { content: c.content, status: "candidate", origin: "model-inference", evidence: c.evidence, ownEvidence: c.evidence, ownPhotos: c.content.photos, generation: { model: (await client.query("SELECT model FROM model_configs WHERE owner_id=$1", [ownerId])).rows[0].model, configVersion: context.configVersion, promptVersion: "agent-plan-candidate-v1", generatedAt: new Date().toISOString(), analyzedImageIds: [], metrics: null, ...context.generation, sources: c.evidence }, mergedInto: null, mergedSources: [] }, input.planId));
    }
    await assertConfigVersion(client, ownerId, context.configVersion);
    await saveReceipt(client, ownerId, input.operationId, "library:propose", input.planId, hash, result, input.planId); return result;
}
