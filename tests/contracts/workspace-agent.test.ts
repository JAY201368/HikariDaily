import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { randomBytes, randomUUID } from "node:crypto";
import sharp from "sharp";
import { agentTurnSchema } from "../../src/domain/workspace/agent";
import { libraryContentSchema, type LibraryEntry } from "../../src/domain/workspace/library";
import { planBlockSchema, planDraftContentSchema } from "../../src/domain/workspace/plans";
import { register } from "../../src/server/workspace/auth";
import { closeDatabase, query } from "../../src/server/workspace/db";
import { migrate } from "../../src/server/workspace/migrate";
import { putModelConfig, storeCapabilities, deleteModelConfig } from "../../src/server/workspace/config";
import { commitPlanDraft, getPlanDraft, revisePlanDraft, stashPlanDraft } from "../../src/server/workspace/drafts";
import { createPlan, applyPlanOperations, getPlan, deletePlan } from "../../src/server/workspace/plans";
import { uploadAsset, getAsset } from "../../src/server/workspace/assets";
import { runAgentTurn, acceptAgentProposal, listAgentTurns, agentSuboperation } from "../../src/server/workspace/agent";
import { guardAgentWeather } from "../../src/server/workspace/agent-policy";
import { handleAgent } from "../../src/server/workspace/agent-routes";
import { compactFacts, readPlanImage } from "../../src/server/workspace/agent-context";
import { saveFeedback, deleteFeedback } from "../../src/server/workspace/feedback";
import { extractFeedbackCandidates } from "../../src/server/workspace/feedback-extraction";
import { mutateLibrary } from "../../src/server/workspace/library";
import { importKnowledge, withdrawKnowledge } from "../../src/server/workspace/knowledge";
import { getTargetFacts } from "../../src/server/workspace/target-facts";
import { assessmentFacts } from "../fixtures/workspace/assessment-runtime";
import type { ModelTransport } from "../../src/server/workspace/transport";
const database = process.env.HIKARI_TEST_DATABASE_URL ? describe : describe.skip;
const owners: string[] = [], sources: string[] = [];
const identity = (baseVersion: number) => ({ baseVersion, operationId: randomUUID() });
const block = (text = "原来内容", locked = false) => planBlockSchema.parse({ id: randomUUID(), type: "text", section: "theme", order: 0, layout: { x: 0, y: 0, width: 1 }, text, locked });
async function setup(configured = true, blocks = [block()]) {
  const a = await register({ username: `agent_${randomUUID().replaceAll("-", "").slice(0, 18)}`, password: "private-agent-password" }); const owner = a.account.id; owners.push(owner);
  if (configured) { await putModelConfig(owner, { baseVersion: 0, baseUrl: "https://8.8.8.8/v1", model: "explicit-injected-agent", apiKey: "private-agent-key" }); await storeCapabilities(owner, 1, { text: "available", image: "available", tools: "available" }); }
  const p = await createPlan(owner, { ...identity(0), id: randomUUID(), plan: { title: "私人拍摄计划", genre: "portrait", blocks } }); return { owner, plan: p.plan, token: a.token };
}
function input(version = 1, extras: Record<string, unknown> = {}) { return agentTurnSchema.parse({ ...identity(version), question: "调整拍摄策划", ...extras }); }
function userContext(body: unknown) { const m = (body as { messages: { role: string; content: unknown }[] }).messages.find(m => m.role === "user")!; const c = m.content as { text: string }[]; return JSON.parse(c[0].text); }
function final(body: unknown, reply = "建议在窗边安排柔和侧光。") {
  const c = userContext(body); const knowledge = c.knowledge.entries.map((e: { id: string; source: { id: string; version: number } }) => ({ sourceId: e.source.id, version: e.source.version, chunkId: e.id }));
  const priv = c.private.entries.map((e: LibraryEntry) => ({ kind: e.content.kind, id: e.id, version: e.version }));
  return { choices: [{ message: { content: JSON.stringify({ reply, knowledge, private: priv }) } }], usage: { total_tokens: 5 } };
}
const call = (name: string, args: unknown, id = randomUUID()) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });
function scripted(calls: ReturnType<typeof call>[], beforeFinal?: (body: unknown) => Promise<void>): ModelTransport {
  let n = 0; return async (_url, key, body) => { expect(key).toBe("private-agent-key"); expect(JSON.stringify(body)).not.toContain(key); if (n++ === 0) return { choices: [{ message: { content: null, tool_calls: calls } }] }; await beforeFinal?.(body); return final(body); };
}
const simple: ModelTransport = async (_url, _key, body) => final(body);
beforeAll(() => { process.env.HIKARI_APP_ORIGIN = "http://localhost:3000"; process.env.HIKARI_CREDENTIAL_KEYS = JSON.stringify({ test: randomBytes(32).toString("base64") }); });
describe("Agent weather claim units", () => {
  const facts = { hours: [{ weather: { windSpeed: { value: 10 }, cloudTotal: { value: 10 }, precipitation: { value: 10 }, precipitationProbability: { value: 70 }, visibility: { value: 10000 } } }] };
  it("converts wind km/h to source m/s and rejects the same number in a mismatching unit", () => {
    expect(() => guardAgentWeather("风速36km/h。", facts)).not.toThrow();
    expect(() => guardAgentWeather("风速10m/s。", facts)).not.toThrow();
    expect(() => guardAgentWeather("风速10km/h。", facts)).toThrowError(expect.objectContaining({ code: "AGENT_UNGROUNDED" }));
  });
  it("rejects units from another weather field, including conditional thresholds", () => {
    expect(() => guardAgentWeather("云量10%。", facts)).not.toThrow();
    expect(() => guardAgentWeather("云量10℃。", facts)).toThrowError(expect.objectContaining({ code: "AGENT_UNGROUNDED" }));
    expect(() => guardAgentWeather("云量低于10℃时拍摄。", facts)).toThrowError(expect.objectContaining({ code: "AGENT_UNGROUNDED" }));
  });
  it("distinguishes precipitation probability from rainfall and converts visibility km to meters", () => {
    expect(() => guardAgentWeather("降水概率70%，降水10mm，能见度10km。", facts)).not.toThrow();
    expect(() => guardAgentWeather("降水概率10%。", facts)).toThrowError(expect.objectContaining({ code: "AGENT_UNGROUNDED" }));
    expect(() => guardAgentWeather("降水概率10mm。", facts)).toThrowError(expect.objectContaining({ code: "AGENT_UNGROUNDED" }));
  });
});
database("bounded plan Agent with real PostgreSQL", () => {
  beforeAll(async () => { process.env.HIKARI_DATABASE_URL = process.env.HIKARI_TEST_DATABASE_URL; await migrate(); });
  afterAll(async () => { for (const id of owners) await query("DELETE FROM accounts WHERE id=$1", [id]); for (const id of sources) await query("DELETE FROM knowledge_sources WHERE id=$1", [id]); await closeDatabase(); });
  it("persists questions/history without Key, authenticates GET and preserves raw user text", async () => {
    const s = await setup(false), i = input(1, { question: "以现场为准 是我保存的原始问题" });
    await expect(runAgentTurn(s.owner, s.plan.id, i)).rejects.toMatchObject({ code: "MODEL_NOT_CONFIGURED" });
    await closeDatabase(); const h = await listAgentTurns(s.owner, s.plan.id); expect(h.turns[0]).toMatchObject({ status: "failed", question: i.question });
    const request = new Request(`http://localhost:3000/api/workspace/plans/${s.plan.id}/agent`, { headers: { cookie: `hikari_session=${s.token}` } }); expect((await handleAgent(request, s.plan.id)).status).toBe(200);
    expect((await handleAgent(new Request(request.url), s.plan.id)).status).toBe(401);
  });
  it("does actual schema-validated tool roundtrip, stages diff, applies explicit scope once and permits revision undo", async () => {
    const s = await setup(), i = input(1, { mode: "apply", scope: { fields: ["title"] } }); let count = 0;
    const transport = scripted([call("propose_operations", { operations: [{ type: "set-field", field: "title", value: "窗边人像" }] })]);
    const wire: ModelTransport = async (...args) => { count++; const b = args[2] as { tools: { type: string; function: { strict?: boolean; parameters: { type: string; additionalProperties: boolean } } }[] }; expect(b.tools.every(t => t.type === "function" && t.function.strict === undefined && t.function.parameters.type === "object" && t.function.parameters.additionalProperties === false)).toBe(true); return transport(...args); };
    const t = await runAgentTurn(s.owner, s.plan.id, i, { transport: wire }); expect(t.result?.applied?.plan).toMatchObject({ title: "窗边人像", version: 1 }); expect(t.result?.diff.some(d => d.target === "field:title")).toBe(true);
    expect((await runAgentTurn(s.owner, s.plan.id, i, { transport: wire })).id).toBe(t.id); expect(count).toBe(2);
    const draft=await getPlanDraft(s.owner,s.plan.id); const saved=await commitPlanDraft(s.owner,s.plan.id,{...identity(1),baseDraftVersion:draft.draftVersion});
    const undone = await revisePlanDraft(s.owner, s.plan.id, { ...identity(2),baseDraftVersion:saved.draftVersion, action: "undo", revisionId: saved.revision!.id }); expect(undone.plan.title).toBe(s.plan.title);
    expect(agentSuboperation(i.operationId, "apply")).not.toBe(i.operationId);
  });
  it("suggest defaults pending, locked/active expansions require explicit acceptance of stored operations", async () => {
    const b = block("锁定正文", true), s = await setup(true, [b]), newBlock = block("新增建议");
    const t = await runAgentTurn(s.owner, s.plan.id, input(1, { mode: "apply", scope: { blockIds: [b.id] } }), { transport: scripted([call("propose_operations", { operations: [{ type: "upsert-block", block: { ...b, text: "柔和侧光" } }, { type: "upsert-block", block: newBlock }] })]) });
    expect(t.result?.applied).toBeNull(); expect(t.result?.pendingOperations).toHaveLength(2); expect((await getPlan(s.owner, s.plan.id)).version).toBe(1);
    const i = { ...identity(1), turnId: t.id }; const adopted = await acceptAgentProposal(s.owner, s.plan.id, i); expect(adopted.result?.accepted?.plan.blocks).toHaveLength(2); expect(adopted.result?.accepted?.plan.blocks[0].text).toBe("柔和侧光"); expect(await acceptAgentProposal(s.owner, s.plan.id, i)).toEqual(adopted);
  });
  it("does not apply unscoped fields and accepts pending proposal against the resulting version", async () => {
    const s = await setup(); const t = await runAgentTurn(s.owner, s.plan.id, input(1, { mode: "apply", scope: { fields: ["title"] } }), { transport: scripted([call("propose_operations", { operations: [{ type: "set-field", field: "title", value: "新主题" }, { type: "set-field", field: "aesthetic", value: "窗边侧光" }] })]) });
    expect(t.proposalBaseVersion).toBe(1); expect(t.result?.pendingOperations).toHaveLength(1); const accepted = await acceptAgentProposal(s.owner, s.plan.id, { ...identity(1), turnId: t.id }); expect(accepted.result?.accepted?.plan.aesthetic).toBe("窗边侧光");
  });
  it("reserves an in-flight operation before network so concurrent duplicate makes no second model call", async () => {
    const s = await setup(), i = input(); let release!: () => void, entered!: () => void; const gate = new Promise<void>(r => { release = r; }), started = new Promise<void>(r => { entered = r; }); let n = 0;
    const transport: ModelTransport = async (_url, _key, body) => { n++; entered(); await gate; return final(body); }; const first = runAgentTurn(s.owner, s.plan.id, i, { transport }); await started;
    await expect(runAgentTurn(s.owner, s.plan.id, i, { transport })).rejects.toMatchObject({ code: "AGENT_TURN_RUNNING" }); release(); await first; expect(n).toBe(1);
    await expect(runAgentTurn(s.owner, s.plan.id, { ...i, question: "其他" })).rejects.toMatchObject({ code: "OPERATION_REUSED" });
  });
  it("CAS failure preserves question/diff/proposal and never saves model operations", async () => {
    const s = await setup(), op = { type: "set-field", field: "title", value: "模型主题" };
    await expect(runAgentTurn(s.owner, s.plan.id, input(1, { mode: "apply", scope: { fields: ["title"] } }), { transport: scripted([call("propose_operations", { operations: [op] })], async () => { await applyPlanOperations(s.owner, s.plan.id, { ...identity(1), operations: [{ ...op, value: "人工主题" }] }); }) })).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
    const h = await listAgentTurns(s.owner, s.plan.id); expect(h.turns[0]).toMatchObject({ status: "conflicted", result: { pendingOperations: [op], applied: null } }); expect((await getPlan(s.owner, s.plan.id)).title).toBe("人工主题");
  });
  it("configuration revocation rejects late result and old accept/replay while history stays available", async () => {
    const s = await setup(); const t = await runAgentTurn(s.owner, s.plan.id, input(), { transport: scripted([call("propose_operations", { operations: [{ type: "set-field", field: "title", value: "建议" }] })]) }); await deleteModelConfig(s.owner, 1);
    await expect(acceptAgentProposal(s.owner, s.plan.id, { ...identity(1), turnId: t.id })).rejects.toMatchObject({ code: "CONFIG_CHANGED" }); expect((await listAgentTurns(s.owner, s.plan.id)).turns[0].id).toBe(t.id);
    const s2 = await setup(); await expect(runAgentTurn(s2.owner, s2.plan.id, input(), { transport: async (_u, _k, body) => { await deleteModelConfig(s2.owner, 1); return final(body); } })).rejects.toMatchObject({ code: "CONFIG_CHANGED" }); expect((await getPlan(s2.owner, s2.plan.id)).version).toBe(1);
  });
  it("rejects other-owner plan and arbitrary tool names/arguments", async () => {
    const s = await setup(), other = await setup(); await expect(runAgentTurn(other.owner, s.plan.id, input(), { transport: simple })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(runAgentTurn(s.owner, s.plan.id, input(), { transport: scripted([call("fetch_url", { url: "https://example.org" })]) })).rejects.toMatchObject({ code: "AGENT_TOOL_REJECTED" });
    await expect(runAgentTurn(s.owner, s.plan.id, input(), { transport: scripted([call("get_target_weather", { sql: "select *" })]) })).rejects.toMatchObject({ code: "AGENT_INVALID_OUTPUT" });
  });
  it("enforces at most three calls even when model ignores final tool_choice:none", async () => {
    const s = await setup(); let n = 0; await expect(runAgentTurn(s.owner, s.plan.id, input(), { transport: async () => { n++; return { choices: [{ message: { tool_calls: [call("search_private_library", { query: "窗边" })] } }] }; } })).rejects.toMatchObject({ code: "AGENT_INVALID_OUTPUT" }); expect(n).toBe(3);
  });
  it("actual weather tool passes saved target dates and preserves unknown/risk source facts", async () => {
    const s = await setup(); const p = await applyPlanOperations(s.owner, s.plan.id, { ...identity(1), operations: [{ type: "set-field", field: "shootStart", value: "2026-11-01T23:30:00+08:00" }, { type: "set-field", field: "shootEnd", value: "2026-11-02T01:00:00+08:00" }] }); let seen = false;
    const facts: typeof getTargetFacts = async raw => { expect(raw).toMatchObject({ shootStart: p.plan.shootStart, shootEnd: p.plan.shootEnd, timezone: "Asia/Shanghai" }); seen = true; return getTargetFacts(raw); };
    const t = await runAgentTurn(s.owner, s.plan.id, input(2), { transport: scripted([call("get_target_weather", {})], async body => { expect(JSON.stringify(body)).toContain("LOCATION_UNRESOLVED"); }), facts }); expect(seen).toBe(true); expect(t.result?.facts).toMatchObject({ status: "unresolved", priority: "unknown" });
  });
  it("uses newly fetched target facts for later conditional knowledge/private searches in the same tool turn", async () => {
    const s = await setup(); const start = new Date(Date.now() + 86400000); start.setUTCHours(15, 30, 0, 0);
    const p = await applyPlanOperations(s.owner, s.plan.id, { ...identity(1), operations: [{ type: "set-field", field: "genre", value: "人像" }, { type: "set-field", field: "location", value: { name: "私人窗边", latitude: 28.68, longitude: 115.85 } }, { type: "set-field", field: "shootStart", value: start.toISOString() }, { type: "set-field", field: "shootEnd", value: new Date(+start + 3600000).toISOString() }] });
    const memory = await mutateLibrary(s.owner, { ...identity(0), id: randomUUID(), action: "create", content: { kind: "memory", memoryType: "preference", label: "夜间偏好", text: "私人夜间柔和背景", conditions: { genres: ["人像"], phases: ["night"], weather: ["clear-distance"] } } }) as LibraryEntry;
    const sourceId = `agent-facts-${randomUUID().replaceAll("-", "")}`; sources.push(sourceId);
    await importKnowledge({ source: { id: sourceId, version: 1, title: "夜间原创", author: "HikariDaily", sourceFile: "tests/authored-agent-facts", permission: "CC BY 4.0", permissionUrl: "https://creativecommons.org/licenses/by/4.0/", updatedAt: "2026-10-27T00:00:00Z", original: true }, chunks: [{ id: `${sourceId}-chunk`, locator: "/chunks/0", title: "夜间", text: "夜间安排灯光背景。", topics: ["light"], keywords: ["夜间"], conditions: { genres: ["portrait"], phases: ["night"], characters: [], weather: ["clear-distance"], equipment: [], aesthetics: [], excludedRisks: [] } }] });
    let calls = 0;
    const turn = await runAgentTurn(s.owner, s.plan.id, input(p.plan.version), { facts: assessmentFacts, transport: async (_u, _k, body) => {
      if (calls++ === 0) { expect(JSON.stringify(userContext(body))).not.toContain(memory.id); return { choices: [{ message: { tool_calls: [call("get_target_weather", {}), call("search_knowledge", { query: "夜间" }), call("search_private_library", { query: "夜间" })] } }] }; }
      expect(JSON.stringify(body)).toContain("私人夜间柔和背景"); expect(JSON.stringify(body)).toContain(sourceId);
      const response = final(body); const answer = JSON.parse(response.choices[0].message.content); answer.knowledge.push({ sourceId, chunkId: `${sourceId}-chunk`, version: 1 }); answer.private.push({ kind: "memory", id: memory.id, version: 1 }); response.choices[0].message.content = JSON.stringify(answer); return response;
    } }); expect(turn.result?.evidence.private.some(e => e.id === memory.id)).toBe(true); expect(turn.result?.evidence.knowledge.some(e => e.source.id === sourceId)).toBe(true);
  });
  it("normalizes EXIF pixels with original bytes intact, includes caption/geometry and sends images only once", async () => {
    const s = await setup(); const id = randomUUID(); const bytes = await sharp({ create: { width: 10, height: 20, channels: 3, background: "red" } }).jpeg().withMetadata({ orientation: 6 }).toBuffer(); await uploadAsset(s.owner, { ...identity(0), id, metadata: { caption: "左侧窗户" } }, bytes, "image/jpeg");
    const b = planBlockSchema.parse({ ...block(), type: "image", assetId: id, text: "靠窗站位" }); const a = { id: randomUUID(), assetId: id, type: "rectangle", points: [{ x: 0.1, y: 0.2 }, { x: 0.8, y: 0.9 }], text: "人物范围" };
    const p = await applyPlanOperations(s.owner, s.plan.id, { ...identity(1), operations: [{ type: "upsert-block", block: b }, { type: "upsert-annotation", annotation: a }] }); const view = await readPlanImage(s.owner, p.plan, id); expect(view.metadata).toMatchObject({ width: 20, height: 10, caption: "左侧窗户", annotations: [a] }); expect((await getAsset(s.owner, id)).bytes.equals(bytes)).toBe(true);
    let n = 0; const t = await runAgentTurn(s.owner, s.plan.id, input(2, { selection: { annotationIds: [a.id] } }), { transport: async (_u, _k, body) => { const bdy = JSON.stringify(body); if (n++ === 0) { expect(bdy).toContain("data:image/jpeg;base64,"); expect(bdy).toContain("人物范围"); return { choices: [{ message: { tool_calls: [call("read_image", { assetId: id })] } }] }; } expect(bdy).not.toContain("data:image/"); return final(body); } }); expect(t.result?.analyzedImageIds).toEqual([id]); expect(t.result?.imageAnalysis).toBe("completed");
  });
  it("image toolbox rejects same-owner assets from another plan, other-owner images, and unsupported image capability", async () => {
    const s = await setup(), other = await setup(); const bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background: "blue" } }).png().toBuffer();
    for (const owner of [s.owner, other.owner]) { const id = randomUUID(); await uploadAsset(owner, { ...identity(0), id }, bytes, "image/png"); await expect(runAgentTurn(s.owner, s.plan.id, input(), { transport: scripted([call("read_image", { assetId: id })]) })).rejects.toMatchObject({ code: "NOT_FOUND" }); }
    const id = randomUUID(); await uploadAsset(s.owner, { ...identity(0), id }, bytes, "image/png"); const b = planBlockSchema.parse({ ...block(), type: "image", assetId: id }); await applyPlanOperations(s.owner, s.plan.id, { ...identity(1), operations: [{ type: "upsert-block", block: b }] }); await storeCapabilities(s.owner, 1, { text: "available", image: "unavailable", tools: "available" }); let calls = 0;
    await expect(runAgentTurn(s.owner, s.plan.id, input(2, { selection: { imageIds: [id] } }), { transport: async () => { calls++; return {}; } })).rejects.toMatchObject({ code: "IMAGE_ANALYSIS_NOT_DONE" }); expect(calls).toBe(0);
  });
  it("feedback→model candidate→adopt→Agent retrieval/citation→feedback deletion removes old memory from next model context", async () => {
    const s = await setup(); const f = await saveFeedback(s.owner, s.plan.id, { ...identity(0), id: randomUUID(), feedback: { planVersion: 1, reasons: ["喜欢私密蓝色窗框"], observations: "一次观察" } });
    const c = await extractFeedbackCandidates(s.owner, s.plan.id, { ...identity(1), id: f.id, planVersion: 1 }, { transport: async () => ({ choices: [{ message: { content: JSON.stringify({ candidates: [{ content: libraryContentSchema.parse({ kind: "memory", label: "私密蓝色窗框", text: "喜欢私密蓝色窗框", memoryType: "preference" }), evidence: [{ sourceKind: "feedback", sourceId: f.id, version: 1, field: "reasons.0", quote: "喜欢私密蓝色窗框" }] }] }) } }] }) });
    const adopted = await mutateLibrary(s.owner, { ...identity(1), action: "adopt", kind: "memory", id: c.candidates[0].id }) as LibraryEntry;
    const first = await runAgentTurn(s.owner, s.plan.id, input(), { transport: async (_u, _k, body) => { expect(JSON.stringify(body)).toContain("私密蓝色窗框"); return final(body, "依据已采纳的私人偏好，安排窗框构图。"); } }); expect(first.result?.answer?.private).toEqual([{ kind: "memory", id: adopted.id, version: adopted.version }]);
    await deleteFeedback(s.owner, s.plan.id, { ...identity(1), id: f.id }); await runAgentTurn(s.owner, s.plan.id, input(), { transport: async (_u, _k, body) => { expect(JSON.stringify(body)).not.toContain("私密蓝色窗框"); expect(JSON.stringify(body)).not.toContain(adopted.id); expect(JSON.stringify(body)).not.toContain("依据已采纳"); return final(body); } });
    expect((await listAgentTurns(s.owner, s.plan.id)).turns[0].result).toBeNull();
  });
  it("retrieves active public knowledge, cites exact source, and rejects source withdrawal before final commit/accept", async () => {
    const sourceId = `agent-${randomUUID().replaceAll("-", "")}`; sources.push(sourceId); await importKnowledge({ source: { id: sourceId, version: 1, title: "窗边人像原创", author: "HikariDaily", sourceFile: "tests/authored-agent", permission: "CC BY 4.0", permissionUrl: "https://creativecommons.org/licenses/by/4.0/", updatedAt: "2026-10-27T00:00:00Z", original: true }, chunks: [{ id: `${sourceId}-chunk`, locator: "/chunks/0", title: "窗边", text: "窗边安排侧光。", topics: ["light"], keywords: ["窗边"], conditions: { genres: ["portrait"], phases: [], characters: [], weather: [], equipment: [], aesthetics: [], excludedRisks: [] } }] });
    const s = await setup(); const t = await runAgentTurn(s.owner, s.plan.id, input(1, { question: "窗边" }), { transport: scripted([call("propose_operations", { operations: [{ type: "set-field", field: "title", value: "窗边" }] })]) }); expect(t.result?.answer?.knowledge.some(r => r.sourceId === sourceId)).toBe(true); await withdrawKnowledge(sourceId, 1); await expect(acceptAgentProposal(s.owner, s.plan.id, { ...identity(1), turnId: t.id })).rejects.toMatchObject({ code: "KNOWLEDGE_CHANGED" });
  });
  it("rejects generated disclaimer and unsupported citations; unchanged user question is retained", async () => {
    const s = await setup(); await expect(runAgentTurn(s.owner, s.plan.id, input(), { transport: async (_u, _k, body) => final(body, "以现场为准") })).rejects.toMatchObject({ code: "AGENT_INVALID_OUTPUT" });
    await expect(runAgentTurn(s.owner, s.plan.id, input(), { transport: scripted([call("propose_operations", { operations: [{ type: "set-field", field: "aesthetic", value: "实际效果仍需现场判断" }] })]) })).rejects.toMatchObject({ code: "AGENT_INVALID_OUTPUT" });
    await expect(runAgentTurn(s.owner, s.plan.id, input(), { transport: async () => ({ choices: [{ message: { content: JSON.stringify({ reply: "窗边拍摄。", knowledge: [], private: [{ kind: "memory", id: randomUUID(), version: 1 }] }) } }] }) })).rejects.toMatchObject({ code: "AGENT_INVALID_OUTPUT" });
  });
  it("reads full current blocks beyond initial preview and explicitly adds blocks/annotations within authorized scopes", async () => {
    const full = "摄影正文".repeat(100), b = block(full), s = await setup(true, [b]), fresh = block("新块"); let read = false;
    const t = await runAgentTurn(s.owner, s.plan.id, input(1, { mode: "apply", scope: { sections: ["theme"] } }), { transport: scripted([call("read_plan", {}), call("propose_operations", { operations: [{ type: "upsert-block", block: fresh }] })], async body => { const messages = (body as { messages: { role: string; content: string }[] }).messages; expect(messages.some(m => m.role === "tool" && m.content.includes(full))).toBe(true); read = true; }) });
    expect(read).toBe(true); expect(t.result?.applied?.plan.blocks).toHaveLength(2);
    const imageId = randomUUID(), bytes = await sharp({ create: { width: 3, height: 3, channels: 3, background: "blue" } }).png().toBuffer(); await uploadAsset(s.owner, { ...identity(0), id: imageId }, bytes, "image/png"); const imageBlock = planBlockSchema.parse({ ...block(), type: "image", assetId: imageId }); const d=await getPlanDraft(s.owner,s.plan.id);await stashPlanDraft(s.owner,s.plan.id,{...identity(1),baseDraftVersion:d.draftVersion,content:Object.fromEntries(Object.keys(planDraftContentSchema.shape).map(k=>[k,k==="blocks"?[...d.plan.blocks,imageBlock]:d.plan[k as keyof typeof d.plan]]))});
    const annotation = { id: randomUUID(), assetId: imageId, type: "line", points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], text: "对角线" }; const added = await runAgentTurn(s.owner, s.plan.id, input(1, { mode: "apply", scope: { imageIds: [imageId] } }), { transport: scripted([call("propose_operations", { operations: [{ type: "upsert-annotation", annotation }] })]) }); expect(added.result?.applied?.plan.annotations).toEqual([annotation]);
  });
  it("failed validation/revocation never persists invalid reply or withdrawn private snapshots", async () => {
    const s = await setup(); await expect(runAgentTurn(s.owner, s.plan.id, input(), { transport: async (_u, _k, body) => final(body, "实际效果仍需现场判断") })).rejects.toMatchObject({ code: "AGENT_INVALID_OUTPUT" }); expect((await listAgentTurns(s.owner, s.plan.id)).turns[0].result?.answer).toBeNull();
    const memory = await mutateLibrary(s.owner, { ...identity(0), action: "create", id: randomUUID(), content: libraryContentSchema.parse({ kind: "memory", label: "撤回敏感偏好", text: "敏感的私人偏好", memoryType: "preference" }) }) as LibraryEntry;
    await expect(runAgentTurn(s.owner, s.plan.id, input(), { transport: async (_u, _k, body) => { await mutateLibrary(s.owner, { ...identity(1), action: "delete", kind: "memory", id: memory.id }); return final(body); } })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const failed = (await listAgentTurns(s.owner, s.plan.id)).turns.at(-1)!; expect(failed.result?.answer).toBeNull(); expect(failed.result?.evidence.private).toEqual([]); expect(JSON.stringify(failed.result)).not.toContain("撤回敏感偏好");
    const s2 = await setup(); await expect(runAgentTurn(s2.owner, s2.plan.id, input(), { transport: async (_u, _k, body) => { await deleteModelConfig(s2.owner, 1); return final(body, "迟到私有输出"); } })).rejects.toMatchObject({ code: "CONFIG_CHANGED" }); expect(JSON.stringify((await listAgentTurns(s2.owner, s2.plan.id)).turns[0].result)).not.toContain("迟到私有输出");
  });
  it("expired reservation becomes interrupted and late original run cannot commit", async () => {
    const s = await setup(), i = input(); let enter!: () => void, release!: () => void; const entered = new Promise<void>(r => { enter = r; }), gate = new Promise<void>(r => { release = r; });
    const running = runAgentTurn(s.owner, s.plan.id, i, { transport: async (_u, _k, body) => { enter(); await gate; return final(body); } }); const rejection = expect(running).rejects.toMatchObject({ code: "AGENT_INTERRUPTED" }); await entered;
    await query("UPDATE agent_turns SET created_at=now()-interval '46 seconds' WHERE owner_id=$1 AND operation_id=$2", [s.owner, i.operationId]); expect((await listAgentTurns(s.owner, s.plan.id)).turns[0]).toMatchObject({ status: "failed", error: { code: "AGENT_INTERRUPTED" } }); release(); await rejection; expect((await getPlan(s.owner, s.plan.id)).version).toBe(1);
    expect((await runAgentTurn(s.owner, s.plan.id, i)).status).toBe("failed");
  });
  it("cancelled selected image never claims completed analysis and cannot commit", async () => {
    const s = await setup(), imageId = randomUUID(), bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background: "blue" } }).png().toBuffer(); await uploadAsset(s.owner, { ...identity(0), id: imageId }, bytes, "image/png"); const b = planBlockSchema.parse({ ...block(), type: "image", assetId: imageId }); await applyPlanOperations(s.owner, s.plan.id, { ...identity(1), operations: [{ type: "upsert-block", block: b }] }); const controller = new AbortController();
    await expect(runAgentTurn(s.owner, s.plan.id, input(2, { selection: { imageIds: [imageId] } }), { signal: controller.signal, transport: async (_u, _k, body) => { controller.abort(); return final(body); } })).rejects.toMatchObject({ code: "MODEL_CANCELLED" }); const failed = (await listAgentTurns(s.owner, s.plan.id)).turns[0]; expect(failed.result?.imageAnalysis).toBe("not-completed"); expect(failed.result?.analyzedImageIds).toEqual([]);
  });
  it("stages plan place candidates with provenance and rolls all candidates back when plan commit fails", async () => {
    const s = await setup(); const candidate = { content: libraryContentSchema.parse({ kind: "place", label: "备选墙面", text: "用浅色墙面作背景" }), evidence: [{ sourceKind: "plan", sourceId: s.plan.id, version: 1, field: "title", quote: s.plan.title }] };
    const t = await runAgentTurn(s.owner, s.plan.id, input(), { transport: scripted([call("propose_library_candidates", { candidates: [candidate] })]) }); expect(t.result?.candidates[0]).toMatchObject({ status: "candidate", origin: "model-inference", generation: { promptVersion: "plan-agent-v1", configVersion: 1 } });
    const other = await setup(); const c = { ...candidate, evidence: [{ ...candidate.evidence[0], sourceId: other.plan.id, quote: other.plan.title }] }; await expect(runAgentTurn(other.owner, other.plan.id, input(1, { mode: "apply", scope: { fields: ["title"] } }), { transport: scripted([call("propose_library_candidates", { candidates: [c] }), call("propose_operations", { operations: [{ type: "set-field", field: "title", value: "候选同步" }] })], async () => { await applyPlanOperations(other.owner, other.plan.id, { ...identity(1), operations: [{ type: "set-field", field: "title", value: "人工后改" }] }); }) })).rejects.toMatchObject({ code: "VERSION_CONFLICT" }); expect((await query("SELECT 1 FROM records WHERE owner_id=$1 AND kind='place'", [other.owner])).rowCount).toBe(0);
  });
  it("rejects guessed coordinates and ungrounded weather but permits gear digits and intended null-coordinate locations", async () => {
    const s = await setup(); await expect(runAgentTurn(s.owner, s.plan.id, input(), { transport: scripted([call("propose_operations", { operations: [{ type: "set-field", field: "location", value: { name: "窗边", latitude: 28, longitude: 115, placeId: null, spotId: null } }] })]) })).rejects.toMatchObject({ code: "AGENT_UNGROUNDED" });
    await expect(runAgentTurn(s.owner, s.plan.id, input(), { transport: async (_u, _k, body) => final(body, "明天气温25℃，降水5mm。") })).rejects.toMatchObject({ code: "AGENT_UNGROUNDED" });
    await expect(runAgentTurn(s.owner, s.plan.id, input(), { transport: async (_u, _k, body) => final(body, "明天肯定晴。") })).rejects.toMatchObject({ code: "AGENT_UNGROUNDED" });
    const t = await runAgentTurn(s.owner, s.plan.id, input(), { transport: async (_u, _k, body) => final(body, "使用50mm镜头安排窗边人像。") }); expect(t.status).toBe("completed");
  });
  it("restores an authorized pending proposal so the next turn can refine it", async () => {
    const s = await setup(); const first = await runAgentTurn(s.owner, s.plan.id, input(), { transport: scripted([call("propose_operations", { operations: [{ type: "set-field", field: "title", value: "第一条窗边提案" }] })]) });
    const second = await runAgentTurn(s.owner, s.plan.id, input(1, { question: "上一条提案再改一下" }), { transport: async (_u, _k, body) => { const c = userContext(body); expect(c.history.entries).toHaveLength(1); expect(c.history.entries[0]).toMatchObject({ turnId: first.id, historical: true, pendingOperations: [{ type: "set-field", field: "title", value: "第一条窗边提案" }] }); return final(body, "将上一条主题细化为窗框与人物的呼应。"); } }); expect(second.status).toBe("completed");
  });
  it("compacts real out-of-coverage multi-day facts without losing nulls, source references or unknown intervals", async () => {
    const facts = await getTargetFacts({ location: { name: "目标", latitude: 28.68, longitude: 115.86, placeId: null, spotId: null }, shootStart: "2030-01-01T00:00:00+08:00", shootEnd: "2030-01-03T00:00:00+08:00", timezone: "Asia/Shanghai" }, { now: () => Date.parse("2026-10-27T00:00:00Z") });
    const compact = compactFacts(facts); expect(compact).toMatchObject({ status: "known-not-covered", priority: "unknown", reasons: expect.arrayContaining(["OUTSIDE_FORECAST_COVERAGE"]) }); expect(compact.days).toHaveLength(2);
    expect(compact.days[0].metrics.weather.temperature).toMatchObject({ min: null, max: null, available: 0, coverage: 24, nonOk: [{ start: "2030-01-01T00:00:00.000+08:00", end: "2030-01-02T00:00:00.000+08:00", state: "missing", sourceIds: [] }] });
  });
  it("cascades durable conversations and redacts turn receipts with plan deletion", async () => {
    const s = await setup(); const t = await runAgentTurn(s.owner, s.plan.id, input(), { transport: simple }); await deletePlan(s.owner, s.plan.id, identity(1)); expect((await query("SELECT 1 FROM agent_turns WHERE owner_id=$1 AND id=$2", [s.owner, t.id])).rowCount).toBe(0); expect((await query("SELECT revoked,result FROM receipts WHERE owner_id=$1 AND operation_id=$2", [s.owner, t.operationId])).rows[0]).toMatchObject({ revoked: true, result: {} });
  });
});
