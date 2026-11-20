import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { z } from "zod";
import { closeDatabase, getPool, query, transaction } from "../../src/server/workspace/db";
import { migrate } from "../../src/server/workspace/migrate";
import { decryptCredential } from "../../src/server/workspace/credentials";
import { createModelRun } from "../../src/server/workspace/model";
import { getModelConfig, putModelConfig, deleteModelConfig } from "../../src/server/workspace/config";
import { handleModel } from "../../src/server/workspace/model-routes";
import { WorkspaceError } from "../../src/server/workspace/errors";
import { register } from "../fixtures/workspace/identity";
import { assertSiteConfigVersion, createSiteModelService, disableSiteConfig, getSiteConfigView, SITE_MODEL_BUDGET, SiteModelError, updateSiteConfig } from "../../src/server/journal/model";
import { decryptSiteCredential, loadSiteConfig } from "../../src/server/journal/model/config";
import { assertToolFreePrompt, CODEX_INSTRUCTIONS, resolveCodexRuntime, toolFreeCatalog } from "../../src/server/journal/model/codex";
import type { ModelTransport } from "../../src/server/workspace/transport";

const testUrl = process.env.HIKARI_TEST_DATABASE_URL;
const database = testUrl ? describe : describe.skip;
const secret = "site-secret-never-return";
const outputSchema = z.object({ answer: z.number().int() }).strict();
const request = (version: number) => ({ configVersion: version, requestId: randomUUID(), purpose: "probe", promptVersion: "test-v1", input: { publicEvidence: 42 }, outputSchema });
const response = { model: "observed-http-model", choices: [{ message: { content: '{"answer":42}' } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } };
const transport: ModelTransport = async (_endpoint, _key, _body, signal, authorize) => { await authorize?.(() => signal.throwIfAborted()); return response; };
function deferred<T = void>() { let resolve!: (value: T | PromiseLike<T>) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }
async function configure(provider: "http" | "codex" = "http") {
    const { version } = await getSiteConfigView();
    return updateSiteConfig(provider === "http" ? { baseVersion: version, provider: "openai-compatible", endpoint: "https://8.8.8.8/v1", model: "configured-model", apiKey: secret } : { baseVersion: version, provider: "codex-subscription", runtimeRef: "test" });
}

describe("public inference tool-free catalog and input boundary", () => {
    it("removes model-catalog tools that override ordinary feature toggles", () => {
        const catalog = toolFreeCatalog({ models: [{ slug: "gpt-6-luna", supported_reasoning_levels: [{ effort: "max" }], tool_mode: "code_mode_only", multi_agent_version: "v2", experimental_supported_tools: ["clock"], apply_patch_tool_type: "freeform", node_repl_disabled: false }] }, "gpt-6-luna", "max");
        expect(catalog.models[0]).toMatchObject({ slug: "gpt-6-luna", tool_mode: null, multi_agent_version: null, experimental_supported_tools: [], apply_patch_tool_type: null, node_repl_disabled: true, base_instructions: CODEX_INSTRUCTIONS });
        expect(() => toolFreeCatalog({ models: [] }, "gpt-6-luna", "max")).toThrow();
    });
    it("fails closed for ANY tool, inherited instruction, environment path or hidden context", () => {
        const message = (role: string, text: string) => ({ type: "message", role, content: [{ type: "input_text", text }] });
        const safe = [message("developer", CODEX_INSTRUCTIONS), message("user", "HIKARI_ISOLATION_PREFLIGHT")];
        expect(() => assertToolFreePrompt(safe)).not.toThrow();
        for (const value of [[{ type: "additional_tools", tools: [] }, ...safe], [...safe, message("developer", "personal instructions")], [message("developer", CODEX_INSTRUCTIONS), message("user", "/private/auth.json")], []]) expect(() => assertToolFreePrompt(value)).toThrow();
    });
    it("resolves only trusted runtime references and sanitizes malformed mappings", () => {
        const previous = process.env.HIKARI_CODEX_RUNTIMES;
        try {
            process.env.HIKARI_CODEX_RUNTIMES = JSON.stringify({ test: { executable: "/trusted/codex", authDirectory: "/private/auth" } });
            expect(resolveCodexRuntime("test").executable).toBe("/trusted/codex");
            expect(() => resolveCodexRuntime("/bin/sh")).toThrow();
            process.env.HIKARI_CODEX_RUNTIMES = "secret malformed";
            expect(() => resolveCodexRuntime("test")).toThrow("站点模型运行器未就绪");
        } finally { if (previous === undefined) delete process.env.HIKARI_CODEX_RUNTIMES; else process.env.HIKARI_CODEX_RUNTIMES = previous; }
    });
});

database("site inference isolated PostgreSQL configuration and dispatch", () => {
    const schema = `journal_model_test_${randomUUID().replaceAll("-", "")}`;
    let admin: Pool, isolatedUrl: string;
    beforeAll(async () => {
        if (!testUrl || !/test/i.test(new URL(testUrl).pathname) || process.env.HIKARI_DATABASE_URL !== testUrl) throw Error("Explicit isolated test database required");
        admin = new Pool({ connectionString: testUrl });
        await admin.query(`CREATE SCHEMA ${schema}`);
        const url = new URL(testUrl);
        url.searchParams.set("options", `-c search_path=${schema}`);
        isolatedUrl = url.href;
        vi.stubEnv("HIKARI_DATABASE_URL", isolatedUrl);
        vi.stubEnv("HIKARI_TEST_DATABASE_URL", isolatedUrl);
        vi.stubEnv("HIKARI_CREDENTIAL_KEYS", JSON.stringify({ test: randomBytes(32).toString("base64") }));
        await migrate();
    });
    afterAll(async () => {
        await closeDatabase();
        await admin?.query(`DROP SCHEMA ${schema} CASCADE`);
        await admin?.end();
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    });
    it("migration is repeatable, unconfigured state is explicit, defaults and status are masked", async () => {
        await migrate();
        expect(await getSiteConfigView()).toMatchObject({ configured: false, version: 0, totalUsageLimit: null });
        await expect(createSiteModelService()(request(0))).rejects.toMatchObject({ code: "SITE_MODEL_NOT_CONFIGURED" });
        const config = await configure("codex");
        expect(config).toMatchObject({ version: 1, model: "gpt-6-luna", effort: "max", timeoutMs: 180000, totalUsageLimit: null });
        expect(JSON.stringify(config)).not.toMatch(/runtimeRef|authDirectory|endpoint|credential|apiKey/);
        expect(SITE_MODEL_BUDGET.totalUsageLimit).toBeNull();
    });
    it("encrypts HTTP credentials with independent site/profile revision identity and switches providers", async () => {
        const config = await configure();
        const internal = await loadSiteConfig(config.version);
        expect(internal.provider).toBe("openai-compatible");
        if (internal.provider !== "openai-compatible") throw Error();
        expect(decryptSiteCredential(internal)).toBe(secret);
        expect(JSON.stringify(internal.credential)).not.toContain(secret);
        expect(() => decryptCredential("account-id", config.version, internal.credential)).toThrow();
        expect(() => decryptCredential("hikari:site-inference:site", config.version + 1, internal.credential)).toThrow();
        expect(JSON.stringify(await getSiteConfigView())).not.toContain(secret);
    });
    it("CAS admits one concurrent writer, disable retains monotonic tombstone and removes secrets", async () => {
        const { version } = await getSiteConfigView();
        const input = { baseVersion: version, provider: "codex-subscription", runtimeRef: "test" };
        const results = await Promise.allSettled([updateSiteConfig(input), updateSiteConfig(input)]);
        expect(results.filter(item => item.status === "fulfilled")).toHaveLength(1);
        expect((results.find(item => item.status === "rejected") as PromiseRejectedResult).reason.code).toBe("SITE_CONFIG_CONFLICT");
        const disabled = await disableSiteConfig(version + 1);
        expect(disabled).toMatchObject({ enabled: false, version: version + 2 });
        expect((await query("SELECT credential,settings FROM site_inference_profiles WHERE name='default'")).rows[0]).toMatchObject({ credential: null });
        await expect(createSiteModelService()(request(disabled.version))).rejects.toMatchObject({ code: "SITE_MODEL_DISABLED" });
        expect((await configure()).version).toBe(version + 3);
    });
    it("holds the publishing SHARE fence until commit and rolls back failed writes", async () => {
        const { version } = await configure();
        const first = await getPool().connect();
        try {
            await first.query("BEGIN"); await assertSiteConfigVersion(first, version);
            let updated = false;
            const pending = disableSiteConfig(version).then(result => { updated = true; return result; });
            await new Promise(resolve => setTimeout(resolve, 30));
            expect(updated).toBe(false);
            await first.query("COMMIT"); expect((await pending).version).toBe(version + 1);
        } finally { await first.query("ROLLBACK"); first.release(); }
        await expect(transaction(client => assertSiteConfigVersion(client, version))).rejects.toMatchObject({ code: "SITE_CONFIG_CHANGED" });
    });
    it("records actual HTTP observations, nulls unreported fields and validates output without retries", async () => {
        const { version } = await configure();
        const deadline = Date.now() + 30_000;
        const onCallBudget = vi.fn(async (budget: { provider: string; deadline: number }) => {
            expect(budget).toEqual({ provider: 'openai-compatible', deadline });
        });
        const spy = vi.fn<ModelTransport>(async (...args) => {
            expect(onCallBudget).toHaveBeenCalledExactlyOnceWith({ provider: 'openai-compatible', deadline });
            return transport(...args);
        });
        const result = await createSiteModelService({ transport: spy })({ ...request(version), deadline, onCallBudget });
        expect(result).toMatchObject({ output: { answer: 42 }, configVersion: version, requested: { model: "configured-model", effort: null }, observed: { model: "observed-http-model", effort: null }, runtimeVersion: null, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } });
        expect(result.durationMs).toBeGreaterThanOrEqual(0); expect(spy).toHaveBeenCalledTimes(1);
        const noUsage = await createSiteModelService({ transport: async (...args) => { await args[4]?.(() => {}); return { choices: response.choices }; } })(request(version));
        expect(noUsage.observed).toEqual({ model: null, effort: null }); expect(noUsage.usage.inputTokens).toBeNull();
        await expect(createSiteModelService({ transport: async () => ({ choices: [{ message: { content: '{"answer":"wrong"}' } }] }) })(request(version))).rejects.toMatchObject({ code: "SITE_MODEL_INVALID_OUTPUT" });
    });
    it.each([
        ["JSON", "rejected-private-body", "SITE_MODEL_INVALID_OUTPUT"],
        ["schema", '{"answer":"rejected-private-body"}', "SITE_MODEL_INVALID_OUTPUT"],
        ["budget", "rejected-private-body".repeat(20_000), "SITE_MODEL_BUDGET_EXCEEDED"],
    ])("preserves HTTP execution facts after %s rejection without rejected content", async (_kind, content, code) => {
        const { version } = await configure();
        const onSchemaRejected = vi.fn();
        const call = {...request(version), onSchemaRejected};
        const spy = vi.fn<ModelTransport>(async () => ({ ...response, choices: [{ message: { content } }], body: secret, prompt: secret }));
        const error = await createSiteModelService({ transport: spy })(call).catch(error => error);
        expect(error).toBeInstanceOf(SiteModelError);
        expect(error.execution.durationMs).toBeGreaterThanOrEqual(0);
        expect(Number.isFinite(Date.parse(error.execution.finishedAt))).toBe(true);
        expect(error).toMatchObject({ code, execution: { configVersion: version, requestId: call.requestId, purpose: "probe", promptVersion: "test-v1", requested: { provider: "openai-compatible", model: "configured-model", effort: null }, observed: { model: "observed-http-model", effort: null }, runtimeVersion: null, isolation: null, usage: { inputTokens: 10, cachedInputTokens: null, outputTokens: 5, totalTokens: 15 } } });
        expect(error.execution.durationMs).toBeGreaterThanOrEqual(0);
        expect(Number.isFinite(Date.parse(error.execution.finishedAt))).toBe(true);
        expect(Object.keys(error.execution).sort()).toEqual(["configVersion", "requestId", "purpose", "promptVersion", "requested", "observed", "runtimeVersion", "usage", "durationMs", "finishedAt", "isolation"].sort());
        expect(JSON.stringify(error)).not.toMatch(/rejected-private-body|site-secret-never-return|body|prompt"|endpoint|cause/);
        expect(spy).toHaveBeenCalledTimes(1);
        if (_kind === 'schema') expect(onSchemaRejected).toHaveBeenCalledExactlyOnceWith({answer: 'rejected-private-body'});
        else expect(onSchemaRejected).not.toHaveBeenCalled();
    });
    it("independently validates HTTP facts when the overall envelope is invalid", async () => {
        const { version } = await configure();
        const error = await createSiteModelService({ transport: async () => ({ model: secret.repeat(30), reasoning_effort: "high", choices: [], usage: { prompt_tokens: 7, completion_tokens: -1, total_tokens: "unknown", prompt_tokens_details: { cached_tokens: 2, body: secret } }, body: secret }) })(request(version)).catch(error => error);
        expect(error).toMatchObject({ code: "SITE_MODEL_INVALID_OUTPUT", execution: { observed: { model: null, effort: "high" }, usage: { inputTokens: 7, cachedInputTokens: 2, outputTokens: null, totalTokens: null } } });
        expect(JSON.stringify(error)).not.toContain(secret);
        const unknown = await createSiteModelService({ transport: async () => ({ body: secret }) })(request(version)).catch(error => error);
        expect(unknown.execution.usage).toEqual({ inputTokens: null, cachedInputTokens: null, outputTokens: null, totalTokens: null });
        expect(unknown.execution.observed).toEqual({ model: null, effort: null });
    });
    it("retains CLI execution facts and copies only safe nested fields", async () => {
        const { version } = await configure("codex");
        const codex = vi.fn(async () => ({ text: secret, observed: { model: null, effort: null, body: secret }, runtimeVersion: "codex-cli 0.165.0", usage: { inputTokens: 12, cachedInputTokens: 3, outputTokens: 4, totalTokens: 16, body: secret }, isolation: { policyVersion: "test-policy", catalogSha256: "a".repeat(64), toolCount: 0, path: secret }, body: secret }));
        const error = await createSiteModelService({ codex })(request(version)).catch(error => error);
        expect(error).toMatchObject({ code: "SITE_MODEL_INVALID_OUTPUT", execution: { requested: { provider: "codex-subscription", model: "gpt-6-luna", effort: "max" }, observed: { model: null, effort: null }, runtimeVersion: "codex-cli 0.165.0", usage: { inputTokens: 12, cachedInputTokens: 3, outputTokens: 4, totalTokens: 16 }, isolation: { policyVersion: "test-policy", catalogSha256: "a".repeat(64), toolCount: 0 } } });
        expect(JSON.stringify(error)).not.toContain(secret);
        expect(codex).toHaveBeenCalledTimes(1);
        expect(new SiteModelError("SITE_CONFIG_CHANGED", 42)).toMatchObject({ code: "SITE_CONFIG_CHANGED", currentVersion: 42, execution: undefined });
    });
    it("preserves received usage when cancellation rejects the output", async () => {
        const { version } = await configure();
        const controller = new AbortController();
        const error = await createSiteModelService({ transport: async () => { controller.abort(); return response; } })({ ...request(version), signal: controller.signal }).catch(error => error);
        expect(error).toMatchObject({ code: "SITE_MODEL_CANCELLED", execution: { usage: { totalTokens: 15 } } });
        expect(error).not.toHaveProperty("output");
    });
    it("rejects cross-process version changes immediately before dispatch and after late responses", async () => {
        let version = (await configure()).version;
        let sent = false;
        await expect(createSiteModelService({ transport: async (...args) => {
            await query("UPDATE site_inference_configs SET version=version+1 WHERE id='site'");
            await args[4]?.(() => { sent = true; }); return response;
        } })(request(version))).rejects.toMatchObject({ code: "SITE_CONFIG_CHANGED" });
        expect(sent).toBe(false);
        version = (await configure()).version;
        const started = deferred(), result = deferred<unknown>();
        const pending = createSiteModelService({ transport: async (...args) => { await args[4]?.(() => {}); started.resolve(); return result.promise; } })(request(version));
        await started.promise;
        await query("UPDATE site_inference_configs SET version=version+1 WHERE id='site'");
        result.resolve(response);
        await expect(pending).rejects.toMatchObject({ code: "SITE_CONFIG_CHANGED", currentVersion: undefined, execution: { usage: { totalTokens: 15 } } });
    });
    it("same-process revocation cancels site calls and rejects uncancellable late results", async () => {
        const { version } = await configure(); const started = deferred(); let signal: AbortSignal | undefined;
        const pending = createSiteModelService({ transport: async (...args) => { signal = args[3]; await args[4]?.(() => {}); started.resolve(); return new Promise(() => {}); } })(request(version));
        const checked = expect(pending).rejects.toMatchObject({ code: "SITE_CONFIG_CHANGED" });
        await started.promise; await disableSiteConfig(version); await checked; expect(signal?.aborted).toBe(true);
    });
    it("single deadlines/cancellation/input/output budgets are bounded and errors exclude secrets", async () => {
        const { version } = await configure();
        const never: ModelTransport = async () => new Promise(() => {});
        await expect(createSiteModelService({ transport: never })({ ...request(version), deadline: Date.now() + 30 })).rejects.toMatchObject({ code: "SITE_MODEL_TIMEOUT", execution: undefined });
        const controller = new AbortController(); controller.abort();
        await expect(createSiteModelService({ transport })({ ...request(version), signal: controller.signal })).rejects.toMatchObject({ code: "SITE_MODEL_CANCELLED" });
        await expect(createSiteModelService({ transport })({ ...request(version), input: "x".repeat(SITE_MODEL_BUDGET.inputBytes + 1) })).rejects.toMatchObject({ code: "SITE_MODEL_BUDGET_EXCEEDED" });
        await expect(createSiteModelService({ transport: async () => ({ choices: [{ message: { content: "x".repeat(256 * 1024 + 1) } }] }) })(request(version))).rejects.toMatchObject({ code: "SITE_MODEL_BUDGET_EXCEEDED" });
        for (const code of ["MODEL_QUOTA_EXCEEDED", "MODEL_RATE_LIMITED", "MODEL_AUTH_FAILED", "MODEL_REDIRECT_REJECTED"]) {
            await expect(createSiteModelService({ transport: async () => { throw new WorkspaceError(code, 502, secret); } })(request(version))).rejects.toMatchObject({ code: `SITE_${code}` });
        }
        try { await createSiteModelService({ transport: async () => { throw Error(secret); } })(request(version)); }
        catch (error) { expect(String(error)).not.toContain(secret); }
    });
    it("sanitizes configuration-storage failures before a provider call can start", async () => {
        const { version } = await configure();
        const databaseUrl = process.env.HIKARI_DATABASE_URL;
        delete process.env.HIKARI_DATABASE_URL;
        try { await expect(createSiteModelService({ transport })(request(version))).rejects.toMatchObject({ code: "SITE_MODEL_UNAVAILABLE" }); }
        finally { process.env.HIKARI_DATABASE_URL = databaseUrl; }
    });
    it.each(["http://example.com", "https://127.0.0.1/v1", "https://user:secret@example.com/v1", "https://example.com:444/v1", "https://example.com/v1?key=secret"])("rejects unsafe site endpoint %s", async endpoint => {
        const { version } = await getSiteConfigView();
        await expect(updateSiteConfig({ baseVersion: version, provider: "openai-compatible", endpoint, apiKey: secret, model: "test" })).rejects.toMatchObject({ code: "SITE_MODEL_INVALID_INPUT" });
        expect((await getSiteConfigView()).version).toBe(version);
    });
    it("operator CLI reads masked status, accepts secret JSON through stdin, disables by CAS and sanitizes errors", async () => {
        const run = (args: string[], input?: string) => spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "scripts/journal-model-config.ts", ...args], { encoding: "utf8", input, env: { NODE_ENV: "test", PATH: process.env.PATH, HIKARI_DATABASE_URL: isolatedUrl, HIKARI_CREDENTIAL_KEYS: process.env.HIKARI_CREDENTIAL_KEYS } });
        const { version } = await getSiteConfigView();
        const updated = run(["update", "-"], JSON.stringify({ baseVersion: version, provider: "openai-compatible", endpoint: "https://8.8.8.8/v1", model: "cli-model", apiKey: secret }));
        expect(updated.status).toBe(0);
        expect(JSON.parse(updated.stdout)).toMatchObject({ version: version + 1, enabled: true, model: "cli-model" });
        expect(updated.stdout + updated.stderr).not.toContain(secret);
        expect(run(["status"]).stdout).not.toMatch(/apiKey|endpoint|credential|runtimeRef/);
        const disabled = run(["disable", String(version + 1)]);
        expect(disabled.status).toBe(0); expect(JSON.parse(disabled.stdout)).toMatchObject({ version: version + 2, enabled: false });
        const rejected = run(["update", "-"], '{"apiKey":"' + secret + '"');
        expect(rejected.status).toBe(1); expect(rejected.stdout + rejected.stderr).not.toContain(secret);
    });

    it("site/account authorization, encryption and cancellation lifecycles stay independent", async () => {
        vi.stubGlobal("fetch", vi.fn(async () => Response.json({
            issuer: "https://identity.example.invalid",
            authorization_endpoint: "https://identity.example.invalid/authorize",
            token_endpoint: "https://identity.example.invalid/token",
            jwks_uri: "https://identity.example.invalid/jwks",
        })));
        const user = await register({ username: `site_${randomUUID().slice(0, 8)}` });
        await putModelConfig(user.account.id, { baseVersion: 0, baseUrl: "https://8.8.8.8/v1", model: "account-model", apiKey: "account-secret" });
        const { version } = await configure();
        const started = deferred(), reply = deferred<unknown>();
        const run = await createModelRun(user.account.id, "advice", { transport: async (...args) => { await args[4]?.(() => {}); started.resolve(); return reply.promise; } });
        const accountPending = run.call({ messages: [{ role: "user", content: "public input" }] });
        await started.promise; await disableSiteConfig(version); reply.resolve(response);
        expect((await accountPending).configVersion).toBe(1);
        const site = await configure(); const siteStarted = deferred(), siteReply = deferred<unknown>();
        const sitePending = createSiteModelService({ transport: async (...args) => { await args[4]?.(() => {}); siteStarted.resolve(); return siteReply.promise; } })(request(site.version));
        await siteStarted.promise; await deleteModelConfig(user.account.id, 1); siteReply.resolve(response);
        expect((await sitePending).configVersion).toBe(site.version);
        expect((await getModelConfig(user.account.id)).version).toBe(2);
        const unauth = await handleModel("put", new Request("http://localhost:3000/api/workspace/model", { method: "PUT", headers: { origin: "http://localhost:3000", "content-type": "application/json" }, body: JSON.stringify({ baseVersion: site.version, provider: "codex-subscription", runtimeRef: "test" }) }));
        expect(unauth.status).toBe(401);
        const accountWrite = await handleModel("put", new Request("http://localhost:3000/api/workspace/model", { method: "PUT", headers: { origin: "http://localhost:3000", "content-type": "application/json", cookie: `hikari_identity.session_token=${user.token}` }, body: JSON.stringify({ baseVersion: site.version, provider: "codex-subscription", runtimeRef: "test" }) }));
        expect(accountWrite.status).toBe(400); expect((await getSiteConfigView()).version).toBe(site.version);
    });
});
