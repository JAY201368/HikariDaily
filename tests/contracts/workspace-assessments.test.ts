import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { randomBytes, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { assessmentPrerequisites } from "../../src/domain/workspace/assessments";
import { planContentSchema, planBlockSchema, type PlanContent } from "../../src/domain/workspace/plans";
import { register } from "../../src/server/workspace/auth";
import { closeDatabase, getPool, query, withOwnerLock } from "../../src/server/workspace/db";
import { migrate } from "../../src/server/workspace/migrate";
import { deleteModelConfig, putModelConfig, storeCapabilities } from "../../src/server/workspace/config";
import { applyPlanOperations, createPlan, deletePlan, getPlan, listPlanRevisions, revisePlan } from "../../src/server/workspace/plans";
import { claimAssessmentJob, assertAssessmentLease, failAssessment, heartbeatAssessment } from "../../src/server/workspace/assessment-queue";
import { assessmentGuards, executeAssessment, listAssessments, listNotifications, manualRecheck, markNotification, runAssessmentBatch } from "../../src/server/workspace/assessments";
import { authorizeJobs, handleAssessments, handleInternalJobs, handleNotifications } from "../../src/server/workspace/assessment-routes";
import { assessmentFacts, assessmentResponse, assessmentTransport } from "../fixtures/workspace/assessment-runtime";
import { getTargetFacts } from "../../src/server/workspace/target-facts";
import type { ModelTransport } from "../../src/server/workspace/transport";
import { retrievalContexts } from "../../src/server/workspace/agent-context";
import { importKnowledge } from "../../src/server/workspace/knowledge";
import { mutateLibrary, retrievePrivateLibrary } from "../../src/server/workspace/library";
import { saveFeedback } from "../../src/server/workspace/feedback";
const database = process.env.HIKARI_TEST_DATABASE_URL ? describe : describe.skip;
const owners: string[] = [], sources: string[] = [];
const identity = (baseVersion: number) => ({ baseVersion, operationId: randomUUID() });
const block = () => planBlockSchema.parse({ id: randomUUID(), type: "text", section: "theme", order: 0, layout: { x: 0, y: 0, width: 1 }, text: "窗边人像" });
const origin = "http://localhost:3000";
const req = (path: string, token?: string, method = "GET", body?: unknown) => new Request(origin + path, { method, headers: { origin, "content-type": "application/json", ...(token ? { cookie: `hikari_session=${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
async function setup(configured = true, overrides: Partial<PlanContent> = {}) {
  const a = await register({ username: `assess_${randomUUID().replaceAll("-", "").slice(0, 17)}`, password: "assessment-test-password" }); const owner = a.account.id; owners.push(owner);
  if (configured) { await putModelConfig(owner, { baseVersion: 0, baseUrl: "https://8.8.8.8/v1", model: "explicit-injected-assessment", apiKey: "private-assessment-key" }); await storeCapabilities(owner, 1, { text: "available", image: "untested", tools: "untested" }); }
  const start = new Date(Date.now() + 86400000); start.setUTCHours(15, 30, 0, 0);
  const plan = (await createPlan(owner, { ...identity(0), id: randomUUID(), plan: { title: "跨日私人计划", genre: "portrait", location: { name: "私人窗边", latitude: 28.68001, longitude: 115.85002 }, departureAt: new Date(Date.now() + 3600000).toISOString(), shootStart: start.toISOString(), shootEnd: new Date(+start + 7200000).toISOString(), assessmentLeadMinutes: 120, assessmentEnabled: configured, blocks: [block()], ...overrides } })).plan;
  return { owner, plan, token: a.token };
}
async function job(owner: string, planId: string) { return (await query("SELECT * FROM jobs WHERE owner_id=$1 AND plan_id=$2 ORDER BY created_at DESC,id DESC LIMIT 1", [owner, planId])).rows[0]; }
async function pending(owner: string, id: string) { await query("UPDATE jobs SET due_at=now()-interval '1 second' WHERE owner_id=$1 AND id=$2", [owner, id]); }
async function waitForDatabase(check: () => Promise<boolean>) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error("Expected PostgreSQL boundary was not reached");
}
async function waitForBlockedQuery(blockerPid: number, statement: string) {
  await waitForDatabase(async () => (await query("SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid)) AND query LIKE $2", [blockerPid, `${statement}%`])).rowCount! > 0);
}
async function commitEvidenceSource() {
  const source = `fence-${randomUUID().replaceAll("-", "")}`; sources.push(source);
  await importKnowledge({ source: { id: source, version: 1, title: source, author: "HikariDaily", sourceFile: "tests/authored-assessment-fence", permission: "CC BY 4.0", permissionUrl: "https://creativecommons.org/licenses/by/4.0/", updatedAt: "2026-10-28T00:00:00Z", original: true }, chunks: [{ id: `${source}-chunk`, locator: "/chunks/0", title: source, text: "用窗边光线保留人物与背景的层次。", topics: ["light"], keywords: [source], conditions: { genres: ["portrait"], phases: [], characters: [], weather: [], equipment: [], aesthetics: [], excludedRisks: [] } }] });
  return source;
}
const options = { facts: assessmentFacts, transport: assessmentTransport };
beforeAll(() => { process.env.HIKARI_APP_ORIGIN = origin; process.env.HIKARI_CREDENTIAL_KEYS = JSON.stringify({ test: randomBytes(32).toString("base64") }); process.env.HIKARI_JOB_SECRET = randomBytes(32).toString("base64url"); });
describe("assessment prerequisites and operator secret", () => {
  it("requires user lead, future departure, coordinates, interval and verified text", () => {
    expect(planContentSchema.parse({})).toMatchObject({ assessmentEnabled: false, assessmentLeadMinutes: null });
    const p = planContentSchema.parse({ assessmentEnabled: true });
    expect(assessmentPrerequisites(p, { configured: false, textAvailable: false })).toEqual(expect.arrayContaining(["LOCATION_UNRESOLVED", "DEPARTURE_REQUIRED", "SHOOT_WINDOW_REQUIRED", "LEAD_REQUIRED", "MODEL_NOT_CONFIGURED"]));
    expect(planContentSchema.safeParse({ assessmentLeadMinutes: 10081 }).success).toBe(false);
    expect(() => authorizeJobs(req("/api/internal/jobs"))).toThrowError(expect.objectContaining({ code: "UNAUTHORIZED" }));
    expect(() => authorizeJobs(new Request(origin, { headers: { authorization: `Bearer ${process.env.HIKARI_JOB_SECRET}` } }))).not.toThrow();
  });
});
database("persistent assessment queue with real PostgreSQL", () => {
  beforeAll(async () => { process.env.HIKARI_DATABASE_URL = process.env.HIKARI_TEST_DATABASE_URL; await migrate(); });
  afterEach(async () => { await query("UPDATE jobs SET status='cancelled',lease_token=NULL,lease_until=NULL WHERE owner_id=ANY($1::uuid[]) AND status IN ('pending','running','retry')", [owners]); });
  afterAll(async () => { for (const id of owners) await query("DELETE FROM accounts WHERE id=$1", [id]); for (const id of sources) await query("DELETE FROM knowledge_sources WHERE id=$1", [id]); await closeDatabase(); });
  it("atomically schedules credential-free absolute due dates, advances generations on layout/content and reschedules", async () => {
    const s = await setup(), first = await job(s.owner, s.plan.id);
    expect(first.due_at.getTime()).toBe(Date.parse(s.plan.departureAt!) - 120 * 60000);
    expect(Object.keys(first.payload).sort()).toEqual(["configVersion", "generation", "ownerId", "planId", "planVersion", "trigger"]);
    expect(JSON.stringify(first)).not.toContain("private-assessment-key");
    const b = s.plan.blocks[0]; const p = await applyPlanOperations(s.owner, s.plan.id, { ...identity(1), operations: [{ type: "move-block", id: b.id, section: "theme", order: 0, layout: { x: 0.2, y: 1, width: 0.8 } }] });
    expect(p.plan.generation).toBe(s.plan.generation + 1); expect((await query("SELECT status FROM jobs WHERE id=$1", [first.id])).rows[0].status).toBe("cancelled"); expect((await job(s.owner, s.plan.id)).payload.planVersion).toBe(2);
    const changed = await applyPlanOperations(s.owner, s.plan.id, { ...identity(2), operations: [{ type: "set-field", field: "departureAt", value: new Date(Date.parse(s.plan.shootStart!) - 3600000).toISOString() }] });
    expect((await job(s.owner, s.plan.id)).due_at.getTime()).toBe(Date.parse(changed.plan.departureAt!) - 120 * 60000);
  });
  it("validates only explicit new enabling; Key deletion permits all manual edits and history restore of enabled intent", async () => {
    const no = await setup(false); await expect(applyPlanOperations(no.owner, no.plan.id, { ...identity(1), operations: [{ type: "set-field", field: "assessmentEnabled", value: true }] })).rejects.toMatchObject({ code: "ASSESSMENT_PREREQUISITES" });
    const s = await setup(); const revision = (await listPlanRevisions(s.owner, s.plan.id))[0]; await deleteModelConfig(s.owner, 1);
    const p = await applyPlanOperations(s.owner, s.plan.id, { ...identity(1), operations: [{ type: "set-field", field: "location", value: null }, { type: "set-field", field: "departureAt", value: null }, { type: "set-field", field: "assessmentLeadMinutes", value: null }, { type: "set-field", field: "assessmentEnabled", value: false }] });
    expect(p.plan.assessmentEnabled).toBe(false);
    const restored = await revisePlan(s.owner, s.plan.id, { ...identity(2), action: "restore", revisionId: revision.id }); expect(restored.plan.assessmentEnabled).toBe(true);
    await applyPlanOperations(s.owner, s.plan.id, { ...identity(3), operations: [{ type: "set-field", field: "shootStart", value: null }, { type: "set-field", field: "location", value: null }] });
    expect(await listAssessments(s.owner, s.plan.id)).toMatchObject({ enabled: true, effectiveEnabled: false, prerequisites: expect.arrayContaining(["MODEL_NOT_CONFIGURED", "LOCATION_UNRESOLVED", "SHOOT_WINDOW_REQUIRED"]) });
  });
  it("claims a due job once across competing workers and respects owner-first locked accounts", async () => {
    const s = await setup(); const j = await job(s.owner, s.plan.id);
    const claims = await Promise.all(Array.from({ length: 6 }, () => claimAssessmentJob({ ownerId: s.owner, jobId: j.id })));
    expect(claims.filter(Boolean)).toHaveLength(1); const claimed = claims.find(Boolean)!;
    const before = claimed.lease_until; await heartbeatAssessment(claimed); expect((await job(s.owner, s.plan.id)).lease_until.getTime()).toBeGreaterThanOrEqual(+before);
    await withOwnerLock(s.owner, async () => { expect(await claimAssessmentJob({ ownerId: s.owner, jobId: j.id })).toBeNull(); });
    await failAssessment(claimed, Error("private external body")); expect((await job(s.owner, s.plan.id)).last_error.message).not.toContain("private external");
  });
  it("recovers crashed leases with token fencing; third interrupted attempt becomes failed", async () => {
    const s = await setup(), j = await job(s.owner, s.plan.id); const old = (await claimAssessmentJob({ ownerId: s.owner, jobId: j.id }))!;
    await query("UPDATE jobs SET lease_until=now()-interval '1 second' WHERE id=$1", [j.id]); const current = (await claimAssessmentJob({ ownerId: s.owner, jobId: j.id }))!;
    expect(current.attempts).toBe(2); expect(current.lease_token).not.toBe(old.lease_token);
    await expect(withOwnerLock(s.owner, c => assertAssessmentLease(c, old))).rejects.toMatchObject({ code: "ASSESSMENT_SUPERSEDED" }); await executeAssessment(old, options); expect((await listAssessments(s.owner, s.plan.id)).assessments).toHaveLength(0);
    await query("UPDATE jobs SET lease_until=now()-interval '1 second' WHERE id=$1", [j.id]); expect((await claimAssessmentJob({ ownerId: s.owner, jobId: j.id }))!.attempts).toBe(3);
    await query("UPDATE jobs SET lease_until=now()-interval '1 second' WHERE id=$1", [j.id]); expect(await claimAssessmentJob({ ownerId: s.owner, jobId: j.id })).toBeNull(); expect((await job(s.owner, s.plan.id)).status).toBe("failed");
  });
  it("checks lease wall-clock expiry after waiting for the owner lock, not transaction-start time", async () => {
    const s = await setup(), claimed = (await claimAssessmentJob({ ownerId: s.owner, jobId: (await job(s.owner, s.plan.id)).id }))!; let checked!: Promise<unknown>;
    await withOwnerLock(s.owner, async client => {
      await client.query("UPDATE jobs SET lease_until=clock_timestamp()+interval '100 milliseconds' WHERE id=$1", [claimed.id]);
      checked = withOwnerLock(s.owner, c => assertAssessmentLease(c, claimed)).catch(error => error);
      await new Promise(resolve => setTimeout(resolve, 150));
    }); expect(await checked).toMatchObject({ code: "ASSESSMENT_SUPERSEDED" });
  });
  it("uses exponential 30/60-second retries, then terminal failure, without successful unknown substitution", async () => {
    const s = await setup(), j = await job(s.owner, s.plan.id); let calls = 0;
    for (let attempt = 1; attempt <= 3; attempt++) {
      await pending(s.owner, j.id); const claimed = (await claimAssessmentJob({ ownerId: s.owner, jobId: j.id }))!; const before = Date.now();
      await executeAssessment(claimed, { facts: async raw => ({ ...await assessmentFacts(raw), status: "execution-unavailable" }), transport: async () => { calls++; return {}; } });
      const row = await job(s.owner, s.plan.id); expect(row.status).toBe(attempt === 3 ? "failed" : "retry"); expect(row.last_error.code).toBe("WEATHER_EXECUTION_UNAVAILABLE"); if (attempt < 3) expect(row.due_at.getTime() - before).toBeGreaterThanOrEqual(30 * 2 ** (attempt - 1) * 1000 - 50);
    }
    expect(calls).toBe(0); expect((await listAssessments(s.owner, s.plan.id)).assessments).toHaveLength(0);
  });
  it("drains invalid/legacy rows and missed tasks without starving another due job", async () => {
    const s = await setup();
    for (let n = 0; n < 5; n++) await query("INSERT INTO jobs(id,owner_id,kind,identity,payload,due_at) VALUES($1,$2,'assessment',$3,'{}',now()-interval '1 day')", [randomUUID(), s.owner, randomUUID()]);
    const claimed = await claimAssessmentJob({ ownerId: s.owner, jobId: (await job(s.owner, s.plan.id)).id }); expect(claimed).not.toBeNull(); await failAssessment(claimed!, Error());
    await pending(s.owner, claimed!.id); await runAssessmentBatch({ ...options, limit: 1 }); expect((await listAssessments(s.owner, s.plan.id)).assessments).toHaveLength(1);
    const m = await setup(); const mid = (await job(m.owner, m.plan.id)).id; await query("UPDATE plans SET data=jsonb_set(data,'{departureAt}',to_jsonb((now()-interval '1 hour')::text)) WHERE owner_id=$1 AND id=$2", [m.owner, m.plan.id]); expect(await claimAssessmentJob({ ownerId: m.owner, jobId: mid })).toBeNull(); expect((await job(m.owner, m.plan.id)).status).toBe("missed");
  });
  it("persists exact cross-midnight facts, sources, versions, late marker and atomic unique unread notification; feedback links", async () => {
    const s = await setup(), j = await job(s.owner, s.plan.id); const claimed = (await claimAssessmentJob({ ownerId: s.owner, jobId: j.id }))!; let calls = 0;
    await executeAssessment(claimed, { ...options, facts: async raw => { expect(raw).toMatchObject({ location: s.plan.location, shootStart: s.plan.shootStart, shootEnd: s.plan.shootEnd, timezone: "Asia/Shanghai" }); return assessmentFacts(raw); }, transport: async (...args) => { calls++; expect((args[2] as { max_tokens: number }).max_tokens).toBe(4096); expect(Buffer.byteLength(JSON.stringify(args[2]))).toBeLessThan(48 * 1024); return assessmentTransport(...args); } });
    await executeAssessment(claimed, options); const result = await listAssessments(s.owner, s.plan.id), a = result.assessments[0]; expect(calls).toBe(1); expect(result.assessments).toHaveLength(1); expect(result.unreadCount).toBe(1); expect(a).toMatchObject({ version: 1, trigger: "automatic", timing: "pre-departure", conclusion: "feasible", schedule: { late: true }, metadata: { configVersion: 1, promptVersion: "assessment-v1" } });
    expect(a.facts.days).toHaveLength(2); expect(a.facts.days[0].snapshots[0].source.fetchedAt).toBeTruthy(); expect(a.facts.days[1].target.localDate).not.toBe(a.facts.days[0].target.localDate); expect((await getPlan(s.owner, s.plan.id)).version).toBe(1);
    await saveFeedback(s.owner, s.plan.id, { ...identity(0), id: randomUUID(), feedback: { planVersion: 1, assessmentId: a.id, assessmentVersion: 1 } });
    const ns = await listNotifications(s.owner); expect(ns).toHaveLength(1); await markNotification(s.owner, ns[0].id, true); expect(await listNotifications(s.owner, { unread: true })).toHaveLength(0); await markNotification(s.owner, ns[0].id, false); expect((await listAssessments(s.owner, s.plan.id)).unreadCount).toBe(1);
  });
  it("schedules immediate supplement after content revision and records previous conclusion, never rewrites plan", async () => {
    const s = await setup(), j = await job(s.owner, s.plan.id); await executeAssessment((await claimAssessmentJob({ ownerId: s.owner, jobId: j.id }))!, options);
    const p = await applyPlanOperations(s.owner, s.plan.id, { ...identity(1), operations: [{ type: "set-field", field: "title", value: "人工新主题" }] }); const next = await job(s.owner, s.plan.id); expect(next.payload.trigger).toBe("supplement"); expect(next.due_at.getTime()).toBeLessThanOrEqual(Date.now());
    await executeAssessment((await claimAssessmentJob({ ownerId: s.owner, jobId: next.id }))!, options); const results = await listAssessments(s.owner, s.plan.id); expect(results.assessments).toHaveLength(2); expect(results.assessments[0]).toMatchObject({ planVersion: p.plan.version, trigger: "supplement", changeFromLast: { changed: false } }); expect((await getPlan(s.owner, s.plan.id)).title).toBe("人工新主题");
  });
  it.each(["completed", "cancelled", "archived"])("stops old automatic jobs on plan %s and deletion cascades result/notifications", async status => {
    const s = await setup(), j = await job(s.owner, s.plan.id); const claimed = (await claimAssessmentJob({ ownerId: s.owner, jobId: j.id }))!;
    await applyPlanOperations(s.owner, s.plan.id, { ...identity(1), operations: [{ type: "set-field", field: "status", value: status }] }); let count = 0; await executeAssessment(claimed, { ...options, transport: async () => { count++; return {}; } }); expect(count).toBe(0); expect((await job(s.owner, s.plan.id)).status).toBe("cancelled");
    await deletePlan(s.owner, s.plan.id, identity(2)); expect((await query("SELECT 1 FROM jobs WHERE owner_id=$1 AND plan_id=$2", [s.owner, s.plan.id])).rowCount).toBe(0);
  });
  it("revokes all owner AI jobs including orphan/legacy jobs, and rejects retry/pre-dispatch/late commit after Key removal", async () => {
    const s = await setup(), j = await job(s.owner, s.plan.id); const claimed = (await claimAssessmentJob({ ownerId: s.owner, jobId: j.id }))!;
    await query("INSERT INTO jobs(id,owner_id,kind,identity,payload,due_at) VALUES($1,$2,'assessment',$3,'{}',now())", [randomUUID(), s.owner, randomUUID()]);
    let entered!: () => void, release!: () => void; const started = new Promise<void>(r => { entered = r; }), gate = new Promise<void>(r => { release = r; });
    const execution = executeAssessment(claimed, { ...options, transport: async (_u, _k, body) => { entered(); await gate; return assessmentResponse(body); } }); await started; await deleteModelConfig(s.owner, 1); release(); await execution;
    expect((await query("SELECT status FROM jobs WHERE owner_id=$1", [s.owner])).rows.every(r => r.status === "cancelled")).toBe(true); expect((await listAssessments(s.owner, s.plan.id)).assessments).toHaveLength(0); expect(await listNotifications(s.owner)).toHaveLength(0); expect(await claimAssessmentJob({ ownerId: s.owner, jobId: j.id })).toBeNull();
    const other = await setup(), next = (await claimAssessmentJob({ ownerId: other.owner, jobId: (await job(other.owner, other.plan.id)).id }))!; let dispatched = false;
    await executeAssessment(next, { ...options, transport: async (_u, _k, body, _s, authorize) => { await deleteModelConfig(other.owner, 1); await authorize!(() => { dispatched = true; }); return assessmentResponse(body); } }); expect(dispatched).toBe(false); expect((await listAssessments(other.owner, other.plan.id)).assessments).toHaveLength(0);
  });
  it("fences in-flight plan generations at dispatch and at commit, including capability probe re-generation", async () => {
    for (const beforeDispatch of [true, false]) {
      const s = await setup(), original = (await claimAssessmentJob({ ownerId: s.owner, jobId: (await job(s.owner, s.plan.id)).id }))!; let dispatched = false;
      await executeAssessment(original, { ...options, transport: async (_u, _k, body, _s, authorize) => {
        if (!beforeDispatch) await authorize!(() => { dispatched = true; });
        await applyPlanOperations(s.owner, s.plan.id, { ...identity(1), operations: [{ type: "set-field", field: "aesthetic", value: "人工新内容" }] });
        if (beforeDispatch) await authorize!(() => { dispatched = true; });
        return assessmentResponse(body);
      } }); expect(dispatched).toBe(!beforeDispatch); expect((await listAssessments(s.owner, s.plan.id)).assessments).toHaveLength(0);
      const previous = await job(s.owner, s.plan.id), generation = (await getPlan(s.owner, s.plan.id)).generation;
      await storeCapabilities(s.owner, 1, { text: "available", image: "available", tools: "available" }); expect((await getPlan(s.owner, s.plan.id)).generation).toBe(generation); expect((await job(s.owner, s.plan.id)).id).toBe(previous.id);
      await storeCapabilities(s.owner, 1, { text: "unavailable", image: "available", tools: "available" }); expect((await query("SELECT status FROM jobs WHERE id=$1", [previous.id])).rows[0].status).toBe("cancelled");
      await storeCapabilities(s.owner, 1, { text: "available", image: "available", tools: "available" }); const after = await job(s.owner, s.plan.id); expect(after.payload.generation).toBe(generation + 2); expect(after.id).not.toBe(previous.id);
      await putModelConfig(s.owner, { baseVersion: 1, baseUrl: "https://8.8.8.8/v1", model: "updated", apiKey: "replacement-key" }); expect((await listAssessments(s.owner, s.plan.id)).effectiveEnabled).toBe(false);
    }
  });
  it("keeps temporary failures separate from known insufficient and enforces risks over optimistic model", async () => {
    const s = await setup(); const f = await assessmentFacts({ location: s.plan.location, shootStart: s.plan.shootStart, shootEnd: s.plan.shootEnd, timezone: s.plan.timezone });
    expect(assessmentGuards(s.plan, f).forced).toBeNull(); // primary weather works without MET/air
    const missing = structuredClone(f); missing.hours[0].weather.windSpeed.value = null; expect(assessmentGuards(s.plan, missing).forced).toBe("insufficient");
    const risk = structuredClone(missing); risk.hours[0].risks.push({ code: "thunderstorm", start: risk.hours[0].start, end: risk.hours[0].end, sourceIds: ["met-norway"], message: "雷暴，改在室内拍摄。" });
    const c = (await claimAssessmentJob({ ownerId: s.owner, jobId: (await job(s.owner, s.plan.id)).id }))!; await executeAssessment(c, { ...options, facts: async () => risk }); expect((await listAssessments(s.owner, s.plan.id)).assessments[0]).toMatchObject({ conclusion: "unfavorable", guards: [{ code: "RISK_thunderstorm" }] });
    const known = await setup(); await executeAssessment((await claimAssessmentJob({ ownerId: known.owner, jobId: (await job(known.owner, known.plan.id)).id }))!, { ...options, facts: async raw => getTargetFacts({ ...raw, shootStart: "2027-12-01T10:00:00+08:00", shootEnd: "2027-12-01T11:00:00+08:00" }) }); expect((await listAssessments(known.owner, known.plan.id)).assessments[0].conclusion).toBe("insufficient");
  });
  it.each(["以现场为准", "风速99m/s。"])("rejects invalid generated text %s without saving assessment/reminder", async text => {
    const s = await setup(), j = (await claimAssessmentJob({ ownerId: s.owner, jobId: (await job(s.owner, s.plan.id)).id }))!;
    await executeAssessment(j, { ...options, transport: async (_u, _k, body) => assessmentResponse(body, "feasible", [text]) }); expect((await job(s.owner, s.plan.id)).status).toBe("retry"); expect((await listAssessments(s.owner, s.plan.id)).assessments).toHaveLength(0); expect(await listNotifications(s.owner)).toHaveLength(0);
  });
  it("manual post-departure review is distinct/idempotent, owner authenticated, readable after Key deletion", async () => {
    const s = await setup(false, { departureAt: new Date(Date.now() - 3600000).toISOString() }); await putModelConfig(s.owner, { baseVersion: 0, baseUrl: "https://8.8.8.8/v1", model: "manual", apiKey: "private-assessment-key" }); await storeCapabilities(s.owner, 1, { text: "available", image: "untested", tools: "untested" });
    const input = identity(1); let calls = 0; const custom: ModelTransport = async (...args) => { calls++; return assessmentTransport(...args); };
    const result = await manualRecheck(s.owner, s.plan.id, input, { ...options, transport: custom }); await manualRecheck(s.owner, s.plan.id, input, { ...options, transport: custom }); expect(calls).toBe(1); expect(result.assessments[0]).toMatchObject({ trigger: "manual", timing: "post-departure", schedule: { late: false } });
    const other = await setup(false); await expect(listAssessments(other.owner, s.plan.id)).rejects.toMatchObject({ code: "NOT_FOUND" }); await expect(markNotification(other.owner, (await listNotifications(s.owner))[0].id, true)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await deleteModelConfig(s.owner, 1); expect((await handleAssessments(req(`/api/workspace/plans/${s.plan.id}/assessments`, s.token), s.plan.id)).status).toBe(200); expect((await handleAssessments(req(`/api/workspace/plans/${s.plan.id}/assessments`), s.plan.id)).status).toBe(401); expect((await handleNotifications(req("/api/workspace/notifications?unread=1", s.token))).status).toBe(200);
    expect((await handleInternalJobs(req("/api/internal/jobs", undefined, "POST"))).status).toBe(401);
    await deletePlan(s.owner, s.plan.id, identity(1)); expect(await listNotifications(s.owner)).toHaveLength(0); expect((await query("SELECT 1 FROM records WHERE owner_id=$1 AND kind='assessment'", [s.owner])).rowCount).toBe(0);
  });
  it("bounded timeout aborts and refuses an uncancellable late response", async () => {
    const s = await setup(), j = (await claimAssessmentJob({ ownerId: s.owner, jobId: (await job(s.owner, s.plan.id)).id }))!;
    await executeAssessment(j, { ...options, maxRunMs: 20, transport: async (_u, _k, body) => { await new Promise(r => setTimeout(r, 50)); return assessmentResponse(body); } }); expect((await listAssessments(s.owner, s.plan.id)).assessments).toHaveLength(0); expect((await job(s.owner, s.plan.id)).status).toBe("retry");
  });
  describe.each(["evidence", "notification"] as const)("final %s lock wait", boundary => {
    it.each(["cancel", "timeout", "lease"] as const)("rolls back all result/reminder writes after %s", async stop => {
      const source = await commitEvidenceSource(), s = await setup(true, { title: source });
      const claimed = (await claimAssessmentJob({ ownerId: s.owner, jobId: (await job(s.owner, s.plan.id)).id }))!;
      const blocker = await getPool().connect(), controller = new AbortController();
      let execution: Promise<void> | undefined;
      try {
        await blocker.query("BEGIN");
        const blockerPid = (await blocker.query("SELECT pg_backend_pid() AS pid")).rows[0].pid as number;
        if (boundary === "evidence") await blocker.query("SELECT id FROM knowledge_sources WHERE id=$1 FOR UPDATE", [source]);
        else await blocker.query("LOCK TABLE notifications IN ACCESS EXCLUSIVE MODE");
        if (stop === "lease") await query("UPDATE jobs SET lease_until=clock_timestamp()+interval '1 second' WHERE owner_id=$1 AND id=$2", [s.owner, claimed.id]);
        const startedAt = Date.now();
        execution = executeAssessment(claimed, { ...options, signal: controller.signal, ...(stop === "timeout" ? { maxRunMs: 1000 } : {}), transport: async (_u, _k, body, _signal, authorize) => {
          await authorize!(() => {});
          const input = JSON.parse((body as { messages: { role: string; content: string }[] }).messages.find(m => m.role === "user")!.content);
          expect(input.knowledge.some((e: { source: { id: string } }) => e.source.id === source)).toBe(true);
          return assessmentResponse(body);
        } });
        // Observe the actual blocked SQL before triggering cancellation or waiting for
        // expiry; this cannot pass by cancelling before the commit boundary is reached.
        await waitForBlockedQuery(blockerPid, boundary === "evidence" ? "SELECT s.id FROM knowledge_sources" : "INSERT INTO notifications");
        if (stop === "cancel") controller.abort();
        else if (stop === "timeout") await new Promise(resolve => setTimeout(resolve, Math.max(0, startedAt + 1050 - Date.now())));
        else await waitForDatabase(async () => (await query("SELECT lease_until<=clock_timestamp() AS expired FROM jobs WHERE owner_id=$1 AND id=$2", [s.owner, claimed.id])).rows[0].expired);
        await blocker.query("COMMIT");
        await execution;
      } finally {
        controller.abort();
        await blocker.query("ROLLBACK"); blocker.release();
        await execution;
      }
      expect((await listAssessments(s.owner, s.plan.id)).assessments).toHaveLength(0);
      expect(await listNotifications(s.owner)).toHaveLength(0);
      const failed = await job(s.owner, s.plan.id);
      expect(failed.status).toBe(stop === "lease" ? "running" : "retry");
      if (stop === "lease") {
        // An expired fenced worker leaves recovery to a new token, not a false
        // completion or a stale failure update under the old lease.
        const recovered = (await claimAssessmentJob({ ownerId: s.owner, jobId: claimed.id }))!;
        expect(recovered.lease_token).not.toBe(claimed.lease_token);
        expect(recovered.attempts).toBe(2);
        await executeAssessment(recovered, options);
        expect((await listAssessments(s.owner, s.plan.id)).assessments).toHaveLength(1);
        expect(await listNotifications(s.owner)).toHaveLength(1);
        expect((await job(s.owner, s.plan.id)).status).toBe("completed");
      } else {
        expect(failed.attempts).toBe(1);
        expect(failed.lease_token).toBeNull();
        expect(failed.due_at.getTime()).toBeGreaterThan(Date.now());
      }
    }, 15000);
  });
  it("rolls back the assessment if its unique notification cannot be committed", async () => {
    const s = await setup(), queued = await job(s.owner, s.plan.id); await query("INSERT INTO notifications(owner_id,id,identity,plan_id,data) VALUES($1,$2,$3,$4,'{}')", [s.owner, randomUUID(), `assessment:${queued.id}`, s.plan.id]);
    await executeAssessment((await claimAssessmentJob({ ownerId: s.owner, jobId: queued.id }))!, options); expect((await listAssessments(s.owner, s.plan.id)).assessments).toHaveLength(0); expect((await job(s.owner, s.plan.id)).status).toBe("retry"); expect(await listNotifications(s.owner)).toHaveLength(1);
  });
  it("graceful worker cancellation ends an active model call and leaves only a retryable job", async () => {
    const s = await setup(), controller = new AbortController(); const claimed = (await claimAssessmentJob({ ownerId: s.owner, jobId: (await job(s.owner, s.plan.id)).id }))!;
    await executeAssessment(claimed, { ...options, signal: controller.signal, transport: async () => { controller.abort(); return new Promise(() => {}); } }); expect((await job(s.owner, s.plan.id)).status).toBe("retry"); expect((await listAssessments(s.owner, s.plan.id)).assessments).toHaveLength(0);
  });
  it("retains the chosen future automatic due after an immediate supplement finishes", async () => {
    const s = await setup(); await executeAssessment((await claimAssessmentJob({ ownerId: s.owner, jobId: (await job(s.owner, s.plan.id)).id }))!, options);
    const departureAt = new Date(Date.parse(s.plan.shootStart!) - 3600000).toISOString();
    await applyPlanOperations(s.owner, s.plan.id, { ...identity(1), operations: [{ type: "set-field", field: "departureAt", value: departureAt }, { type: "set-field", field: "assessmentLeadMinutes", value: 1 }] });
    const scheduled = (await query("SELECT * FROM jobs WHERE owner_id=$1 AND status='pending' ORDER BY due_at", [s.owner])).rows; expect(scheduled).toHaveLength(2); expect(scheduled[0].payload.trigger).toBe("supplement"); expect(scheduled[1].payload.trigger).toBe("automatic"); expect(scheduled[1].due_at.getTime()).toBe(Date.parse(departureAt) - 60000);
    await executeAssessment((await claimAssessmentJob({ ownerId: s.owner, jobId: scheduled[0].id }))!, options); expect((await query("SELECT status FROM jobs WHERE id=$1", [scheduled[1].id])).rows[0].status).toBe("pending"); expect(await claimAssessmentJob({ ownerId: s.owner, jobId: scheduled[1].id })).toBeNull();
    await pending(s.owner, scheduled[1].id); await executeAssessment((await claimAssessmentJob({ ownerId: s.owner, jobId: scheduled[1].id }))!, options); expect((await listAssessments(s.owner, s.plan.id)).assessments).toHaveLength(3);
  });
  it("derives condition-specific retrieval only from known selected facts and normalizes Chinese genre aliases", async () => {
    const s = await setup(true, { genre: "人像" });
    const f = await assessmentFacts({ location: s.plan.location, shootStart: s.plan.shootStart, shootEnd: s.plan.shootEnd, timezone: s.plan.timezone });
    const contexts = retrievalContexts(s.plan, f); expect(contexts.publicContext).toMatchObject({ genre: "portrait", phases: ["night"], weather: ["clear-distance"] });
    const id = randomUUID(); await mutateLibrary(s.owner, { ...identity(0), id, action: "create", content: { kind: "memory", memoryType: "preference", label: "夜间通透背景", text: "私人夜间背景偏好", conditions: { genres: ["人像"], phases: ["night"], weather: ["clear-distance"] } } });
    expect((await retrievePrivateLibrary(s.owner, contexts.privateContext)).some(e => e.id === id)).toBe(true);
    expect(await retrievePrivateLibrary(s.owner, retrievalContexts(s.plan).privateContext)).toHaveLength(0);
    const stale = structuredClone(f); for (const h of stale.hours) { h.weather.visibility.state = "stale"; h.weather.cloudTotal.state = "conflict"; }
    expect(retrievalContexts(s.plan, stale).publicContext?.weather).toEqual(["unknown"]); expect(retrievalContexts(s.plan, stale).publicContext?.characters).toContain("unknown"); expect(await retrievePrivateLibrary(s.owner, retrievalContexts(s.plan, stale).privateContext)).toHaveLength(0);
    const source = `assessment-${randomUUID().replaceAll("-", "")}`; sources.push(source);
    await importKnowledge({ source: { id: source, version: 1, title: "夜间原创摄影", author: "HikariDaily", sourceFile: "tests/authored-assessment", permission: "CC BY 4.0", permissionUrl: "https://creativecommons.org/licenses/by/4.0/", updatedAt: "2026-10-27T00:00:00Z", original: true }, chunks: [{ id: `${source}-chunk`, locator: "/chunks/0", title: "夜间", text: "夜间用背景灯光衬托人物。", topics: ["light"], keywords: ["夜间"], conditions: { genres: ["portrait"], phases: ["night"], characters: [], weather: ["clear-distance"], equipment: [], aesthetics: [], excludedRisks: [] } }] });
    await executeAssessment((await claimAssessmentJob({ ownerId: s.owner, jobId: (await job(s.owner, s.plan.id)).id }))!, options); const a = (await listAssessments(s.owner, s.plan.id)).assessments[0]; expect(a.evidence.knowledge.some(e => e.source.id === source)).toBe(true); expect(a.evidence.private.some(e => e.id === id)).toBe(true);
  });
  it("keeps outdoor/mixed critical facts and Chinese labels, while indoor-only hazards retain scene relevance", async () => {
    const s = await setup(); const f = await assessmentFacts({ location: s.plan.location, shootStart: s.plan.shootStart, shootEnd: s.plan.shootEnd, timezone: s.plan.timezone }); f.hours[0].weather.windSpeed.value = null;
    const mixed = { ...s.plan, aesthetic: "户外主拍，室内备选" }; const guarded = assessmentGuards(mixed, f); expect(guarded.forced).toBe("insufficient"); expect(guarded.guards[0].message).toContain("风速"); expect(guarded.guards[0].message).not.toContain("windSpeed");
    expect(assessmentGuards({ ...s.plan, aesthetic: "室内备选" }, f).forced).toBe("insufficient");
    f.hours[0].risks.push({ code: "strong-wind", start: f.hours[0].start, end: f.hours[0].end, sourceIds: ["gfs"], message: "强风，避开树木。" });
    expect(assessmentGuards(mixed, f).forced).toBe("unfavorable"); const indoor = assessmentGuards({ ...s.plan, aesthetic: "室内棚拍" }, f); expect(indoor.forced).toBeNull(); expect(indoor.guards[0].message).toContain("室外天气风险");
    const { id: _id, version: _v, generation: _g, createdAt: _c, updatedAt: _u, ...content } = s.plan; void [_id, _v, _g, _c, _u];
    const impossible = planContentSchema.parse({ ...content, departureAt: s.plan.shootEnd }); expect(assessmentPrerequisites(impossible, { configured: true, textAvailable: true })).toContain("DEPARTURE_AFTER_SHOOT_START");
    const past = planContentSchema.parse({ ...content, shootStart: "2020-01-01T01:00:00Z", shootEnd: "2020-01-01T02:00:00Z" }); expect(assessmentPrerequisites(past, { configured: true, textAvailable: true })).toContain("SHOOT_WINDOW_PASSED"); expect(assessmentPrerequisites(past, { configured: true, textAvailable: true }, Date.now(), true)).not.toContain("SHOOT_WINDOW_PASSED");
  });
  it("an independent Node worker executes durable queue with no page/server and competes safely with a second process", async () => {
    const s = await setup(); await closeDatabase();
    const command = () => promisify(execFile)(process.execPath, ["--conditions=react-server", "--import", "tsx", "tests/fixtures/workspace/assessment-worker-process.ts"], { cwd: process.cwd(), env: { ...process.env }, timeout: 20000 });
    await Promise.all([command(), command()]); const result = await listAssessments(s.owner, s.plan.id); expect(result.assessments).toHaveLength(1); expect(result.unreadCount).toBe(1); expect((await job(s.owner, s.plan.id)).status).toBe("completed");
    const once = await promisify(execFile)(process.execPath, ["--conditions=react-server", "--import", "tsx", "scripts/workspace-worker.ts", "--once"], { env: { ...process.env }, timeout: 10000 }); expect(once.stderr).toBe("");
  }, 30000);
});
