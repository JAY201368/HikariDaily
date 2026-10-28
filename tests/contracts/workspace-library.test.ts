import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { randomBytes, randomUUID } from "node:crypto";
import sharp from "sharp";
import { feedbackContentSchema, libraryContentSchema, privateContextSchema, type LibraryEntry, type LibraryContent, type PrivateEvidence } from "../../src/domain/workspace/library";
import { register, tokenHash } from "../../src/server/workspace/auth";
import { closeDatabase, query, withOwnerLock } from "../../src/server/workspace/db";
import { migrate } from "../../src/server/workspace/migrate";
import { putModelConfig, storeCapabilities, deleteModelConfig } from "../../src/server/workspace/config";
import { commitPlanDraft, getPlanDraft } from "../../src/server/workspace/drafts";
import { createPlan, applyPlanOperations, deletePlan, listPlanRevisions } from "../../src/server/workspace/plans";
import { saveFeedback, listFeedback, deleteFeedback } from "../../src/server/workspace/feedback";
import { extractFeedbackCandidates } from "../../src/server/workspace/feedback-extraction";
import { getLibraryEntry, mutateLibrary, privateApplicable, proposePlanLibraryCandidates, retrievePrivateLibrary, searchLibrary, assertPrivateLibraryCurrent } from "../../src/server/workspace/library";
import { getAsset, uploadAsset } from "../../src/server/workspace/assets";
import { handleFeedback, handleLibrary } from "../../src/server/workspace/library-routes";
import type { ModelTransport } from "../../src/server/workspace/transport";
const testUrl = process.env.HIKARI_TEST_DATABASE_URL;
const database = testUrl ? describe : describe.skip;
const owners: string[] = [], usernames: string[] = [];
const identity = (baseVersion: number) => ({ baseVersion, operationId: randomUUID() });
const memory = (overrides: Record<string, unknown> = {}) => libraryContentSchema.parse({ kind: "memory", label: "窗边人像", text: "喜欢窗边的柔和过渡。", memoryType: "preference", ...overrides });
const place = (kind: "place" | "spot" = "place", overrides: Record<string, unknown> = {}) => libraryContentSchema.parse({ kind, label: "旧街", text: "入口旁的墙面。", ...overrides });
const context = privateContextSchema.parse({ genres: ["portrait"], equipment: ["50mm"] });
const req = (method: string, body?: unknown, token?: string, origin = "http://localhost:3000") => new Request("http://localhost:3000/api/workspace/library", { method, headers: { origin, "content-type": "application/json", ...(token ? { cookie: `hikari_session=${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
async function account(configured = false) {
  const username = `lib_${randomUUID().replaceAll("-", "").slice(0, 18)}`; usernames.push(username);
  const a = await register({ username, password: "library-private-password" }); owners.push(a.account.id);
  if (configured) { await putModelConfig(a.account.id, { baseVersion: 0, baseUrl: "https://8.8.8.8/v1", model: "injected-extraction", apiKey: "private-library-secret" }); await storeCapabilities(a.account.id, 1, { text: "available", image: "untested", tools: "untested" }); }
  return a;
}
async function source(configured = true, photos: string[] = []) {
  const a = await account(configured), ownerId = a.account.id;
  const p = await createPlan(ownerId, { ...identity(0), id: randomUUID(), plan: { title: "私人旧街策划", genre: "portrait" } });
  const f = await saveFeedback(ownerId, p.plan.id, { ...identity(0), id: randomUUID(), feedback: { planVersion: 1, actualStart: "2026-10-27T15:00:00+08:00", actualEnd: "2026-10-27T16:00:00+08:00", execution: "completed", observations: "窗边光线柔和。", reasons: ["喜欢窗边的人像。"], adviceRating: 4, photos } });
  return { ...a, ownerId, plan: p.plan, feedback: f };
}
const feedbackData = (f: Awaited<ReturnType<typeof source>>["feedback"]) => { const { id, version, planId, createdAt, updatedAt, ...data } = f; void [id, version, planId, createdAt, updatedAt]; return feedbackContentSchema.parse(data); };
const evidence = (f: { id: string; version: number }): PrivateEvidence => ({ sourceKind: "feedback", sourceId: f.id, version: f.version, field: "reasons.0", quote: "喜欢窗边的人像。" });
function wire(content?: LibraryContent, edit?: (output: { candidates: { content: LibraryContent; evidence: PrivateEvidence[] }[] }, input: Record<string, unknown>) => void, before?: () => Promise<void>): ModelTransport {
  return async (_url, key, raw) => {
    expect(key).toBe("private-library-secret");
    const messages = (raw as { messages: { content: string | { type: string; text?: string }[] }[] }).messages;
    const text = typeof messages[1].content === "string" ? messages[1].content : messages[1].content[0].text!;
    expect(text).not.toContain(key);
    const input = JSON.parse(text);
    const output = { candidates: [{ content: content ?? memory(), evidence: [evidence({ id: input.feedbackId, version: input.feedbackVersion })] }] };
    edit?.(output, input); await before?.();
    return { choices: [{ message: { content: JSON.stringify(output) } }], usage: { total_tokens: 100 } };
  };
}
const extract = (s: Awaited<ReturnType<typeof source>>, transport = wire(), extras: Record<string, unknown> = {}) => extractFeedbackCandidates(s.ownerId, s.plan.id, { ...identity(s.feedback.version), id: s.feedback.id, planVersion: s.plan.version, ...extras }, { transport });
const create = async (ownerId: string, content: LibraryContent, extras: Record<string, unknown> = {}) => await mutateLibrary(ownerId, { ...identity(0), action: "create", id: randomUUID(), content, ...extras }) as LibraryEntry;
const adopt = async (ownerId: string, c: LibraryEntry) => await mutateLibrary(ownerId, { ...identity(c.version), action: "adopt", kind: c.content.kind, id: c.id }) as LibraryEntry;
let png: Buffer;
beforeAll(async () => { process.env.HIKARI_APP_ORIGIN = "http://localhost:3000"; process.env.HIKARI_CREDENTIAL_KEYS = JSON.stringify({ test: randomBytes(32).toString("base64") }); png = await sharp({ create: { width: 5, height: 5, channels: 3, background: "blue" } }).png().toBuffer(); });
describe("strict private contracts", () => {
  it("retains unknown coordinates/direction and requires paired coordinates and assessment version", () => {
    expect(place("spot")).toMatchObject({ location: { latitude: null, longitude: null }, direction: null, access: { verifiedAt: null, confirmed: false } });
    expect(libraryContentSchema.safeParse({ ...place(), location: { latitude: 1, longitude: null } }).success).toBe(false);
    expect(feedbackContentSchema.safeParse({ planVersion: 1, assessmentId: randomUUID() }).success).toBe(false);
    expect(feedbackContentSchema.safeParse({ planVersion: 1, actor: "agent" }).success).toBe(false);
  });
  it("filters applicability before ranking and does not satisfy specific conditions with unknown context", () => {
    const e = { content: memory({ conditions: { genres: ["portrait"], equipment: ["50mm"] } }) } as LibraryEntry;
    expect(privateApplicable(e, context)).toBe(true); expect(privateApplicable(e, privateContextSchema.parse({}))).toBe(false);
    expect(privateApplicable(e, privateContextSchema.parse({ genres: ["portrait"], equipment: ["35mm"] }))).toBe(false);
  });
  it("matches required rain/50mm/aesthetic predicates with independent extra context but rejects missing requirements", () => {
    const entry = { content: memory({ conditions: { genres: ["人像"], seasons: ["autumn"], phases: ["day"], weather: ["rain-forecast"], equipment: ["50mm"], aesthetics: ["graphic"] } }) } as LibraryEntry;
    const actual = privateContextSchema.parse({ genres: ["portrait"], seasons: ["autumn"], phases: ["day"], weather: ["rain-forecast", "clear-distance"], equipment: ["50mm", "camera", "tripod"], aesthetics: ["graphic", "retro"] });
    expect(privateApplicable(entry, actual)).toBe(true);
    for (const [key, values] of [["weather", ["clear-distance"]], ["equipment", ["camera", "tripod"]], ["aesthetics", ["retro"]]] as const) expect(privateApplicable(entry, { ...actual, [key]: [...values] })).toBe(false);
    entry.content.conditions.equipment.push("flash"); expect(privateApplicable(entry, actual)).toBe(false); expect(privateApplicable(entry, { ...actual, equipment: [...actual.equipment, "flash"] })).toBe(true);
  });
  it("keeps genre/season/phase ranges conservative for mixed and unknown samples", () => {
    const entry = { content: memory({ conditions: { genres: ["portrait"], seasons: ["autumn"], phases: ["day"], weather: ["rain-forecast"] } }) } as LibraryEntry;
    const actual = privateContextSchema.parse({ genres: ["portrait"], seasons: ["autumn"], phases: ["day"], weather: ["rain-forecast", "clear-distance"] });
    for (const [key, values] of [["genres", ["portrait", "street"]], ["seasons", ["autumn", "winter"]], ["phases", ["day", "night"]], ["phases", ["unknown"]], ["phases", []], ["weather", ["unknown"]]] as const) expect(privateApplicable(entry, { ...actual, [key]: [...values] })).toBe(false);
    entry.content.conditions.phases.push("unknown"); expect(privateApplicable(entry, { ...actual, phases: ["unknown"] })).toBe(false);
    entry.content.conditions.weather = ["unknown"]; expect(privateApplicable(entry, { ...actual, weather: ["unknown"] })).toBe(false);
  });
});
database("feedback and private library real PostgreSQL", () => {
  beforeAll(async () => { process.env.HIKARI_DATABASE_URL = testUrl!; await migrate(); });
  afterAll(async () => {
    for (const id of owners) await query("DELETE FROM accounts WHERE id=$1", [id]);
    const keys = [...owners.flatMap(id => ["library", "feedback"].map(n => tokenHash(`${n}:${id}`))), ...usernames.map(n => tokenHash(`auth-user:register:${n}`))];
    if (keys.length) await query("DELETE FROM workspace_rate_limits WHERE key_hash=ANY($1::text[])", [keys]); await closeDatabase();
  });
  it("saves actual records without a Key, optional assessment links and survives connections", async () => {
    const s = await source(false); await closeDatabase(); expect(await listFeedback(s.ownerId, s.plan.id)).toEqual([s.feedback]);
    expect(s.feedback).toMatchObject({ actualStart: "2026-10-27T15:00:00+08:00", execution: "completed", adviceRating: 4, assessmentId: null });
    await query("INSERT INTO records(owner_id,kind,id,version,data,plan_id) VALUES($1,'assessment',$2,1,'{}',$3)", [s.ownerId, s.plan.id, s.plan.id]);
    const linked = await saveFeedback(s.ownerId, s.plan.id, { ...identity(1), id: s.feedback.id, feedback: { ...feedbackData(s.feedback), assessmentId: s.plan.id, assessmentVersion: 1 } });
    expect(linked.assessmentId).toBe(s.plan.id);
  });
  it("extracts with the actual bounded caller, explicit inference provenance, adopts then retrieves evidence in later calls", async () => {
    const s = await source(); const output = await extract(s); expect(output.candidates).toHaveLength(1);
    const c = output.candidates[0]; expect(c).toMatchObject({ status: "candidate", origin: "model-inference", planId: s.plan.id, evidence: [evidence(s.feedback)] });
    expect(c.generation).toMatchObject({ model: "injected-extraction", configVersion: 1, promptVersion: "feedback-extraction-v1", analyzedImageIds: [], sources: [evidence(s.feedback)], metrics: { usage: { total_tokens: 100 } } });
    expect(await retrievePrivateLibrary(s.ownerId, context)).toEqual([]); const accepted = await adopt(s.ownerId, c);
    await closeDatabase(); expect(await retrievePrivateLibrary(s.ownerId, context, "窗边", "memory")).toEqual([accepted]);
    expect(await searchLibrary(s.ownerId, { query: "窗边" })).toHaveLength(1);
    await withOwnerLock(s.ownerId, client => assertPrivateLibraryCurrent(client, s.ownerId, [{ kind: "memory", id: accepted.id, version: accepted.version }]));
  });
  it("correcting feedback atomically retracts adopted candidates/history/receipts and allows only a fresh explicit extraction", async () => {
    const s = await source(), input = { ...identity(1), id: s.feedback.id, planVersion: 1 };
    const out = await extractFeedbackCandidates(s.ownerId, s.plan.id, input, { transport: wire() }); const accepted = await adopt(s.ownerId, out.candidates[0]);
    await saveFeedback(s.ownerId, s.plan.id, { ...identity(1), id: s.feedback.id, feedback: { ...feedbackData(s.feedback), observations: "后来修正了观察。" } });
    expect(await retrievePrivateLibrary(s.ownerId, context)).toEqual([]); await expect(getLibraryEntry(s.ownerId, "memory", accepted.id)).rejects.toMatchObject({ status: 404 });
    expect((await query("SELECT 1 FROM library_versions WHERE owner_id=$1 AND resource_id=$2", [s.ownerId, accepted.id])).rowCount).toBe(0);
    expect((await query("SELECT result,revoked FROM receipts WHERE owner_id=$1 AND operation_id=$2", [s.ownerId, input.operationId])).rows[0]).toEqual({ result: {}, revoked: true });
    await expect(extractFeedbackCandidates(s.ownerId, s.plan.id, input, { transport: wire() })).rejects.toMatchObject({ code: "OPERATION_EXPIRED" });
    const fresh = await extract(s, wire(), { baseVersion: 2 }); expect(fresh.candidates[0].id).not.toBe(accepted.id); expect(fresh.candidates[0].status).toBe("candidate");
  });
  it("deduplicates concurrent extraction commits and rejects changed-payload operation reuse", async () => {
    const s = await source(), input = { ...identity(1), id: s.feedback.id, planVersion: 1 };
    const results = await Promise.all([1, 2].map(() => extractFeedbackCandidates(s.ownerId, s.plan.id, input, { transport: wire() })));
    expect(results[0]).toEqual(results[1]); expect(await searchLibrary(s.ownerId)).toHaveLength(1);
    await expect(extractFeedbackCandidates(s.ownerId, s.plan.id, { ...input, analyzeImages: true }, { transport: wire() })).rejects.toMatchObject({ code: "OPERATION_REUSED" });
  });
  it.each(["feedback", "plan", "config"])("rejects late extraction when %s changed during the call", async changed => {
    const s = await source();
    const transport = wire(undefined, undefined, async () => {
      if (changed === "feedback") await saveFeedback(s.ownerId, s.plan.id, { ...identity(1), id: s.feedback.id, feedback: { ...feedbackData(s.feedback), observations: "改正" } });
      else if (changed === "plan") await applyPlanOperations(s.ownerId, s.plan.id, { ...identity(1), operations: [{ type: "set-field", field: "title", value: "改正" }] });
      else await deleteModelConfig(s.ownerId, 1);
    });
    await expect(extract(s, transport)).rejects.toMatchObject({ code: changed === "config" ? "CONFIG_CHANGED" : "VERSION_CONFLICT" });
    expect(await searchLibrary(s.ownerId)).toEqual([]);
  });
  it("does not fabricate candidates for missing/untested model or unsupported requested images", async () => {
    const s = await source(false); await expect(extract(s)).rejects.toMatchObject({ code: "MODEL_NOT_CONFIGURED" });
    await putModelConfig(s.ownerId, { baseVersion: 0, baseUrl: "https://8.8.8.8/v1", model: "test", apiKey: "private-library-secret" });
    await expect(extract(s)).rejects.toMatchObject({ code: "TEXT_CAPABILITY_REQUIRED" });
    await storeCapabilities(s.ownerId, 1, { text: "available", image: "unavailable", tools: "available" });
    await expect(extract(s, wire(), { analyzeImages: true })).rejects.toMatchObject({ code: "IMAGE_ANALYSIS_NOT_DONE" }); expect(await searchLibrary(s.ownerId)).toEqual([]);
  });
  it.each(["wrong-owner-evidence", "invented-quote", "disclaimer", "universal-weather", "guessed-coordinate", "false-verification", "wrong-spot-center"])("rejects unsupported candidate %s", async flaw => {
    const s = await source();
    await expect(extract(s, wire(undefined, (o, input) => {
      const c = o.candidates[0];
      if (flaw === "wrong-owner-evidence") c.evidence[0].sourceId = randomUUID();
      if (flaw === "invented-quote") c.evidence[0].quote = "没有记载的句子";
      if (flaw === "disclaimer") c.content.text = "以现场为准。";
      if (flaw === "universal-weather") c.content = memory({ memoryType: "observation", text: "这种天气必然出现光束。" });
      if (flaw === "guessed-coordinate" || flaw === "wrong-spot-center") c.content = place(flaw === "wrong-spot-center" ? "spot" : "place", { location: { name: "旧街", latitude: 28.6, longitude: 115.8 } });
      if (flaw === "false-verification") c.content = place("place", { access: { conditions: "开放", confirmed: true, source: "模型", verifiedAt: "2026-10-27T00:00:00Z" } });
      expect(input.feedbackId).toBe(s.feedback.id);
    }))).rejects.toMatchObject({ code: "EXTRACTION_INVALID" });
    expect(await searchLibrary(s.ownerId)).toEqual([]);
  });
  it("accepts explicit source coordinates only at recorded precision and never from the enclosing area", async () => {
    const s = await source(); const f = { ...feedbackData(s.feedback), actualPlace: { name: "墙边站位", latitude: 28.6, longitude: 115.8 }, actualPlacePrecision: "spot", actualDirection: 90 };
    await saveFeedback(s.ownerId, s.plan.id, { ...identity(1), id: s.feedback.id, feedback: f });
    const transport = wire(place("spot", { location: f.actualPlace, direction: 90 }), (o, input) => { o.candidates[0].evidence = [{ sourceKind: "feedback", sourceId: input.feedbackId as string, version: 2, field: "actualPlace", quote: JSON.stringify(f.actualPlace) }, { sourceKind: "feedback", sourceId: input.feedbackId as string, version: 2, field: "actualDirection", quote: "90" }]; });
    const out = await extract(s, transport, { baseVersion: 2 }); expect(out.candidates[0].content).toMatchObject({ kind: "spot", location: f.actualPlace, direction: 90 });
    await saveFeedback(s.ownerId, s.plan.id, { ...identity(2), id: s.feedback.id, feedback: { ...f, actualPlacePrecision: "place" } });
    await expect(extract(s, wire(place("spot", { location: f.actualPlace })), { baseVersion: 3 })).rejects.toMatchObject({ code: "EXTRACTION_INVALID" });
  });
  it("actually sends owner-private images only when requested and protects shared/history bytes on source deletion", async () => {
    const s = await source(), asset = await uploadAsset(s.ownerId, { ...identity(0), id: randomUUID() }, png, "image/png");
    await saveFeedback(s.ownerId, s.plan.id, { ...identity(1), id: s.feedback.id, feedback: { ...feedbackData(s.feedback), photos: [asset.id] } });
    await storeCapabilities(s.ownerId, 1, { text: "available", image: "available", tools: "unavailable" });
    const transport: ModelTransport = async (...args) => { const body = args[2] as { messages: { content: unknown }[] }; expect(JSON.stringify(body.messages[1].content)).toContain(`data:image/png;base64,${png.toString("base64")}`); return wire(memory({ photos: [asset.id] }))(...args); };
    const out = await extract(s, transport, { baseVersion: 2, analyzeImages: true }); expect(out.imageAnalysis).toBe("completed"); await adopt(s.ownerId, out.candidates[0]);
    await deleteFeedback(s.ownerId, s.plan.id, { ...identity(2), id: s.feedback.id }); await expect(getAsset(s.ownerId, asset.id)).rejects.toMatchObject({ status: 404 });
    const shared = await uploadAsset(s.ownerId, { ...identity(0), id: randomUUID() }, png, "image/png");
    await applyPlanOperations(s.ownerId, s.plan.id, { ...identity(1), operations: [{ type: "upsert-block", block: { id: randomUUID(), section: "references", type: "image", order: 0, layout: { x: 0, y: 0, width: 1 }, assetId: shared.id } }] });
    const f = await saveFeedback(s.ownerId, s.plan.id, { ...identity(0), id: randomUUID(), feedback: { planVersion: 2, photos: [shared.id] } });
    await deleteFeedback(s.ownerId, s.plan.id, { ...identity(1), id: f.id }); expect((await getAsset(s.ownerId, shared.id)).bytes).toEqual(png);
  });
  it("selects four-or-fewer images from a larger feedback without sending or claiming the rest", async () => {
    const s = await source(), ids: string[] = [];
    for (let i = 0; i < 5; i++) ids.push((await uploadAsset(s.ownerId, { ...identity(0), id: randomUUID() }, png, "image/png")).id);
    await saveFeedback(s.ownerId, s.plan.id, { ...identity(1), id: s.feedback.id, feedback: { ...feedbackData(s.feedback), photos: ids } });
    await storeCapabilities(s.ownerId, 1, { text: "available", image: "available", tools: "unavailable" });
    await expect(extract(s, wire(), { baseVersion: 2, analyzeImages: true })).rejects.toMatchObject({ code: "MODEL_BUDGET_EXCEEDED" });
    const selected = [ids[2], ids[4]];
    const transport: ModelTransport = async (...args) => {
      const content = (args[2] as { messages: { content: { type: string; text?: string }[] }[] }).messages[1].content;
      expect(content.filter(p => p.type === "image_url")).toHaveLength(2);
      expect(content.filter(p => p.type === "text").map(p => p.text).slice(1)).toEqual(selected.map(id => `assetId:${id}`));
      return wire()(...args);
    };
    const out = await extract(s, transport, { baseVersion: 2, analyzeImages: true, imageIds: selected });
    expect(out.analyzedImageIds).toEqual(selected); expect(out.candidates[0].generation?.analyzedImageIds).toEqual(selected);
    await expect(extract(s, wire(), { baseVersion: 2, analyzeImages: true, imageIds: [randomUUID()] })).rejects.toMatchObject({ status: 404 });
  });
  it("rolls back invalid private photo references and protects source/photo ownership", async () => {
    const a = await source(false), b = await source(false), photo = await uploadAsset(a.ownerId, { ...identity(0), id: randomUUID() }, png, "image/png");
    await expect(create(b.ownerId, memory({ photos: [photo.id] }))).rejects.toMatchObject({ status: 404 });
    expect(await searchLibrary(b.ownerId)).toEqual([]);
    await expect(saveFeedback(b.ownerId, b.plan.id, { ...identity(1), id: b.feedback.id, feedback: { ...feedbackData(b.feedback), photos: [photo.id] } })).rejects.toMatchObject({ status: 404 });
    expect((await listFeedback(b.ownerId, b.plan.id))[0].version).toBe(1);
    await expect(create(b.ownerId, memory(), { source: evidence(a.feedback) })).rejects.toMatchObject({ status: 404 });
  });
  it("owner isolates feedback/library/photos/reuse and rejects stale mutation CAS", async () => {
    const a = await source(), b = await source(false), out = await extract(a), c = out.candidates[0];
    expect(await searchLibrary(b.ownerId)).toEqual([]); expect(await retrievePrivateLibrary(b.ownerId, context)).toEqual([]);
    for (const fn of [() => listFeedback(b.ownerId, a.plan.id), () => getLibraryEntry(b.ownerId, "memory", c.id), () => adopt(b.ownerId, c), () => deleteFeedback(b.ownerId, a.plan.id, { ...identity(1), id: a.feedback.id })]) await expect(fn()).rejects.toMatchObject({ status: 404 });
    const p = await create(a.ownerId, place());
    await expect(mutateLibrary(b.ownerId, { ...identity(1), action: "reuse", kind: "place", id: p.id, planId: b.plan.id, planVersion: 1,baseDraftVersion:(await getPlanDraft(b.ownerId,b.plan.id)).draftVersion })).rejects.toMatchObject({ status: 404 });
    await expect(mutateLibrary(a.ownerId, { ...identity(0), action: "update", kind: "place", id: p.id, content: place() })).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
    const ops = [1, 2].map(i => ({ ...identity(1), action: "update", kind: "place", id: p.id, content: place("place", { label: `版本${i}` }) }));
    const settled = await Promise.allSettled(ops.map(o => mutateLibrary(a.ownerId, o))); expect(settled.filter(r => r.status === "fulfilled")).toHaveLength(1);
  });
  it("manual candidate/adopt/update/search/merge/reuse/delete preserve differences and historical plan snapshots", async () => {
    const s = await source(false); const a = await create(s.ownerId, place("place", { label: "旧街", location: { name: "旧街", latitude: 28.6, longitude: 115.8 } }), { action: "candidate" });
    expect(await retrievePrivateLibrary(s.ownerId, context, "旧街")).toEqual([]); const adopted = await adopt(s.ownerId, a);
    const spot = await create(s.ownerId, place("spot", { label: "旧街", placeId: a.id }));
    expect(await searchLibrary(s.ownerId, { query: "旧街" })).toHaveLength(2);
    const reuseInput = { ...identity(spot.version), action: "reuse", kind: "spot", id: spot.id, planId: s.plan.id, planVersion: 1,baseDraftVersion:(await getPlanDraft(s.ownerId,s.plan.id)).draftVersion };
    await mutateLibrary(s.ownerId, reuseInput); const reused = (await getPlanDraft(s.ownerId, s.plan.id)).plan; expect(reused.location).toMatchObject({ latitude: null, longitude: null, placeId: a.id, spotId: spot.id });
    expect(await mutateLibrary(s.ownerId, reuseInput)).toMatchObject({ plan: { version: 1 } });
    const d=await getPlanDraft(s.ownerId,s.plan.id);await commitPlanDraft(s.ownerId,s.plan.id,{...identity(1),baseDraftVersion:d.draftVersion});
    const variant = await create(s.ownerId, place("place", { label: "旧街北口", direction: 180, obstructions: ["树枝"] }));
    const merged = await mutateLibrary(s.ownerId, { ...identity(adopted.version), action: "merge", kind: "place", id: adopted.id, sourceId: variant.id, sourceVersion: 1 }) as LibraryEntry;
    expect(merged.mergedSources[0].content).toMatchObject({ direction: 180, obstructions: ["树枝"] }); expect((await getLibraryEntry(s.ownerId, "place", variant.id)).status).toBe("withdrawn");
    expect(await retrievePrivateLibrary(s.ownerId, context, "旧街", "place")).toHaveLength(1);
    await mutateLibrary(s.ownerId, { ...identity(spot.version), action: "delete", kind: "spot", id: spot.id });
    await applyPlanOperations(s.ownerId, s.plan.id, { ...identity(2), operations: [{ type: "set-field", field: "title", value: "删除机位后仍可编辑" }] });
    expect((await listPlanRevisions(s.ownerId, s.plan.id)).find(r => r.version === 2)?.content.location?.spotId).toBe(spot.id);
    await expect(createPlan(s.ownerId, { ...identity(0), id: randomUUID(), plan: { location: reused.location } })).rejects.toMatchObject({ status: 404 });
  });
  it("retracts merged descendants when feedback is corrected and withdrawal prevents retrieval", async () => {
    const s = await source(), out = await extract(s), c = await adopt(s.ownerId, out.candidates[0]), other = await create(s.ownerId, memory());
    await mutateLibrary(s.ownerId, { ...identity(other.version), action: "merge", kind: "memory", id: other.id, sourceId: c.id, sourceVersion: c.version });
    await saveFeedback(s.ownerId, s.plan.id, { ...identity(1), id: s.feedback.id, feedback: { ...feedbackData(s.feedback), observations: "纠正" } });
    expect(await searchLibrary(s.ownerId)).toHaveLength(1);
    const preserved = await getLibraryEntry(s.ownerId, "memory", other.id); expect(preserved.content).toEqual(other.content); expect(preserved.mergedSources).toEqual([]);
    await mutateLibrary(s.ownerId, { ...identity(preserved.version), action: "delete", kind: "memory", id: other.id });
    const manual = await create(s.ownerId, memory()); await mutateLibrary(s.ownerId, { ...identity(1), action: "withdraw", kind: "memory", id: manual.id });
    expect(await retrievePrivateLibrary(s.ownerId, context)).toEqual([]); await expect(adopt(s.ownerId, { ...manual, version: 2 })).rejects.toMatchObject({ code: "NOT_CANDIDATE" });
  });
  it("reuses an independent spot after its parent place is deleted without guessing coordinates", async () => {
    const s = await source(false), parent = await create(s.ownerId, place()), spot = await create(s.ownerId, place("spot", { placeId: parent.id }));
    await mutateLibrary(s.ownerId, { ...identity(1), action: "delete", kind: "place", id: parent.id });
    await mutateLibrary(s.ownerId, { ...identity(1), action: "reuse", kind: "spot", id: spot.id, planId: s.plan.id, planVersion: 1,baseDraftVersion:(await getPlanDraft(s.ownerId,s.plan.id)).draftVersion });
    expect((await getPlanDraft(s.ownerId, s.plan.id)).plan.location).toMatchObject({ placeId: null, spotId: spot.id, latitude: null, longitude: null });
  });
  it("redacts imported merge photos/evidence/history while retaining independent manual content and photos", async () => {
    const s = await source(); const own = await uploadAsset(s.ownerId, { ...identity(0), id: randomUUID() }, png, "image/png"), imported = await uploadAsset(s.ownerId, { ...identity(0), id: randomUUID() }, png, "image/png");
    await saveFeedback(s.ownerId, s.plan.id, { ...identity(1), id: s.feedback.id, feedback: { ...feedbackData(s.feedback), photos: [imported.id] } });
    const extracted = await extract(s, wire(memory({ photos: [imported.id] })), { baseVersion: 2 }); const c = await adopt(s.ownerId, extracted.candidates[0]);
    const target = await create(s.ownerId, memory({ label: "独立手动偏好", text: "喜欢自己的原始记录。", photos: [own.id] }));
    const merged = await mutateLibrary(s.ownerId, { ...identity(1), action: "merge", kind: "memory", id: target.id, sourceId: c.id, sourceVersion: c.version }) as LibraryEntry;
    await mutateLibrary(s.ownerId, { ...identity(merged.version), action: "update", kind: "memory", id: target.id, content: { ...merged.content, label: "手动改名" } });
    await deleteFeedback(s.ownerId, s.plan.id, { ...identity(2), id: s.feedback.id });
    const kept = await getLibraryEntry(s.ownerId, "memory", target.id); expect(kept).toMatchObject({ status: "adopted", content: { label: "手动改名", text: target.content.text, photos: [own.id] }, mergedSources: [], evidence: [] });
    expect((await getAsset(s.ownerId, own.id)).bytes).toEqual(png); await expect(getAsset(s.ownerId, imported.id)).rejects.toMatchObject({ status: 404 });
    const history = (await query("SELECT data FROM library_versions WHERE owner_id=$1 AND resource_id=$2", [s.ownerId, target.id])).rows;
    expect(history).toHaveLength(1); expect(JSON.stringify(history)).not.toContain(imported.id);
  });
  it("deleting a candidate redacts the original extraction receipt and never replays a deleted snapshot", async () => {
    const s = await source(), input = { ...identity(1), id: s.feedback.id, planVersion: 1 };
    const out = await extractFeedbackCandidates(s.ownerId, s.plan.id, input, { transport: wire() }), c = out.candidates[0];
    await mutateLibrary(s.ownerId, { ...identity(1), action: "delete", kind: "memory", id: c.id });
    await expect(extractFeedbackCandidates(s.ownerId, s.plan.id, input, { transport: wire() })).rejects.toMatchObject({ code: "OPERATION_EXPIRED" });
    expect((await query("SELECT result,revoked FROM receipts WHERE owner_id=$1 AND operation_id=$2", [s.ownerId, input.operationId])).rows[0]).toEqual({ result: {}, revoked: true });
  });
  it("plan deletion cascades all plan-derived candidates and sensitive proposal receipts", async () => {
    const s = await source(), proposalInput = { ...identity(1), planId: s.plan.id, candidates: [{ content: place("spot"), evidence: [{ sourceKind: "plan", sourceId: s.plan.id, version: 1, field: "title", quote: s.plan.title }] }] };
    const proposed = await proposePlanLibraryCandidates(s.ownerId, proposalInput, { configVersion: 1 }); expect(proposed[0].status).toBe("candidate");
    const out = await extract(s); await adopt(s.ownerId, out.candidates[0]);
    await deletePlan(s.ownerId, s.plan.id, identity(1)); expect(await searchLibrary(s.ownerId)).toEqual([]);
    expect((await query("SELECT result,revoked FROM receipts WHERE owner_id=$1 AND operation_id=$2", [s.ownerId, proposalInput.operationId])).rows[0]).toEqual({ result: {}, revoked: true });
    await expect(saveFeedback(s.ownerId, s.plan.id, { ...identity(0), id: s.feedback.id, feedback: { planVersion: 1 } })).rejects.toMatchObject({ status: 404 });
  });
  it("deleted feedback IDs cannot be reused to authorize a late response", async () => {
    const s = await source(); await deleteFeedback(s.ownerId, s.plan.id, { ...identity(1), id: s.feedback.id });
    await expect(saveFeedback(s.ownerId, s.plan.id, { ...identity(0), id: s.feedback.id, feedback: { planVersion: 1 } })).rejects.toMatchObject({ code: "ID_RETIRED" });
  });
  it("HTTP uses session/Origin, strict action bodies, no actor trust and no-store envelopes", async () => {
    const s = await source(false);
    expect((await handleLibrary("GET", req("GET"))).status).toBe(401);
    expect((await handleLibrary("POST", req("POST", {}, s.token, "https://evil.example"))).status).toBe(403);
    const body = { ...identity(0), action: "create", id: randomUUID(), content: place() };
    const response = await handleLibrary("POST", req("POST", body, s.token)); expect(response.status).toBe(201); expect(response.headers.get("cache-control")).toBe("no-store");
    expect((await handleLibrary("POST", req("POST", { ...body, actor: "agent" }, s.token))).status).toBe(400);
    expect((await handleLibrary("DELETE", req("DELETE", body, s.token))).status).toBe(400);
    expect((await handleFeedback("GET", req("GET", undefined, s.token), s.plan.id)).status).toBe(200);
    expect((await handleFeedback("POST", req("POST", { action: "extract", input: { ...identity(1), id: s.feedback.id, planVersion: 1 } }, s.token), s.plan.id)).status).toBe(503);
  });
});
