import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import https from "node:https";
import { PassThrough } from "node:stream";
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
import { assertSiteConfigVersion, createSiteModelGateway, createSiteModelService, disableSiteConfig, getSiteConfigView, SITE_MODEL_BUDGET, SiteModelError, updateSiteConfig, type SiteModelOriginal, type SiteModelRequest } from "../../src/server/journal/model";
import { decryptSiteCredential, loadSiteConfig } from "../../src/server/journal/model/config";
import type { SiteHttpOutputMode } from "../../src/server/journal/model/config";
import { unitSchema } from "../../src/server/journal/generation/v3/prompts";
import { assertToolFreePrompt, CODEX_INSTRUCTIONS, resolveCodexRuntime, toolFreeCatalog } from "../../src/server/journal/model/codex";
import { MAX_MODEL_RESPONSE_BYTES, MAX_MODEL_SSE_WIRE_BYTES, type PinnedModelTransport } from "../../src/server/workspace/transport";
import type { CodexAdapter } from "../../src/server/journal/model/codex";
import { pinnedReply } from "../fixtures/journal-generation/model-transport";

const testUrl = process.env.HIKARI_TEST_DATABASE_URL;
const database = testUrl ? describe : describe.skip;
const secret = "site-secret-never-return";
const outputSchema = z.object({ answer: z.number().int() }).strict();
const request = (version: number) => ({ configVersion: version, requestId: randomUUID(), purpose: "probe", promptVersion: "test-v1", input: { publicEvidence: 42 }, outputSchema });
const response = { model: "observed-http-model", choices: [{ message: { content: '{"answer":42}' } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } };
const replyWith = (value: unknown): PinnedModelTransport => async (_endpoint, _key, _body, signal, authorize) => {
    await authorize?.(() => signal.throwIfAborted());
    return pinnedReply(value);
};
const transport = replyWith(response);
function deferred<T = void>() { let resolve!: (value: T | PromiseLike<T>) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }
async function configure(provider: "http" | "codex" = "http", outputMode?: SiteHttpOutputMode) {
    const { version } = await getSiteConfigView();
    return updateSiteConfig(provider === "http" ? { baseVersion: version, provider: "openai-compatible", endpoint: "https://8.8.8.8/v1", model: "configured-model", apiKey: secret, outputMode } : { baseVersion: version, provider: "codex-subscription", runtimeRef: "test" });
}
const rawRequest = (version: number): SiteModelRequest => ({
    ...request(version), generationRunId: randomUUID(), operation: "generation", allowedWriteKeys: ["b1"], responseSchema: z.toJSONSchema(outputSchema),
});
const v2Prompt = { system: "只使用公共事实写作。", user: '固定前缀\n示例 {"answer":"雨街"}' };
const v2Request = (configVersion: number): SiteModelRequest => ({
    configVersion, requestId: randomUUID(), generationRunId: randomUUID(), purpose: "probe", promptVersion: "test-v2",
    operation: "generation", allowedWriteKeys: ["b1"], responseSchema: { type: "object" }, prompt: v2Prompt,
});
const delta = (content: string, finish_reason?: string) => ({
    model: "observed-stream-model", choices: [{ index: 0, delta: { content }, finish_reason }],
});
const streamUsage = { choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, prompt_tokens_details: { cached_tokens: 7 } } };
const frame = (event: unknown) => `data: ${JSON.stringify(event)}\n\n`;
const done = "data: [DONE]\n\n";
function mockSseConnection(write: (response: PassThrough) => void) {
    return vi.spyOn(https, "request").mockImplementation((() => {
        const request = Object.assign(new EventEmitter(), {
            end() {
                const response = Object.assign(new PassThrough(), { statusCode: 200, headers: { "content-type": "text/event-stream" } });
                queueMicrotask(() => {
                    request.emit("response", response);
                    write(response);
                });
            },
            destroy() {},
        });
        queueMicrotask(() => {
            const socket = Object.assign(new EventEmitter(), { remoteAddress: "8.8.8.8" });
            request.emit("socket", socket);
            socket.emit("secureConnect");
        });
        return request;
    }) as unknown as typeof https.request);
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
        const spy = vi.fn<PinnedModelTransport>(async (...args) => {
            expect(onCallBudget).toHaveBeenCalledExactlyOnceWith({ provider: 'openai-compatible', deadline });
            return transport(...args);
        });
        const result = await createSiteModelService({ transport: spy })({ ...request(version), deadline, onCallBudget });
        expect(result).toMatchObject({ output: { answer: 42 }, configVersion: version, requested: { model: "configured-model", effort: null }, observed: { model: "observed-http-model", effort: null }, runtimeVersion: null, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } });
        expect(result.durationMs).toBeGreaterThanOrEqual(0); expect(spy).toHaveBeenCalledTimes(1);
        const noUsage = await createSiteModelService({ transport: replyWith({ choices: response.choices }) })(request(version));
        expect(noUsage.observed).toEqual({ model: null, effort: null }); expect(noUsage.usage.inputTokens).toBeNull();
        await expect(createSiteModelService({ transport: replyWith({ choices: [{ message: { content: '{"answer":"wrong"}' } }] }) })(request(version))).rejects.toMatchObject({ code: "SITE_MODEL_INVALID_OUTPUT" });
    });
    it.each(["text", "json_object", "json_schema"] as const)("sends %s exactly once per call and classifies protocol and format evidence independently", async outputMode => {
        const { version } = await configure("http", outputMode);
        const jsonText = (content: string | null, finish_reason = "stop", refusal?: string) => ({
            model: secret, reasoning_effort: "/private/auth.json", choices: [{ finish_reason, message: { content, refusal } }],
            usage: { prompt_tokens: 0, completion_tokens: 5, total_tokens: 5, prompt_tokens_details: { cached_tokens: 0 } },
        });
        const cases = [
            { reply: pinnedReply(jsonText('{"b1": {"draft":1}, "b1":null}')), code: null, retry: null, usage: "reported" },
            { reply: pinnedReply(jsonText('{"b1":', "length")), code: "SITE_MODEL_OUTPUT_TRUNCATED", retry: "format", usage: "reported" },
            { reply: pinnedReply(jsonText(null, "stop", "private refusal")), code: "SITE_MODEL_REFUSED", retry: "none", usage: "reported" },
            { reply: pinnedReply(jsonText(null, "content_filter")), code: "SITE_MODEL_REFUSED", retry: "none", usage: "reported" },
            { reply: pinnedReply(jsonText('no { json')), code: "SITE_MODEL_INVALID_JSON", retry: "format", usage: "reported" },
            { reply: pinnedReply(jsonText('{}', "function_call")), code: "SITE_MODEL_TOOLS_REJECTED", retry: "none", usage: "reported" },
            { reply: pinnedReply({ problem: secret, usage: { prompt_tokens: 0, completion_tokens: "missing" } }, { status: 429, retryAfter: "37" }), code: "SITE_MODEL_RATE_LIMITED", retry: "transport", usage: "partial" },
            { reply: pinnedReply({ problem: secret }, { status: 429, retryAfter: "Thu, 01 Jan 2037 00:00:00 GMT" }), code: "SITE_MODEL_RATE_LIMITED", retry: "transport", usage: "unknown" },
            { reply: pinnedReply('{"choices":', { state: "incomplete" }), code: "SITE_MODEL_INCOMPLETE_RESPONSE", retry: "transport", usage: "unknown" },
            { reply: pinnedReply("not JSON"), code: "SITE_MODEL_NON_JSON_RESPONSE", retry: "none", usage: "unknown" },
            { reply: pinnedReply("x".repeat(SITE_MODEL_BUDGET.outputBytes + 13)), code: "SITE_MODEL_OUTPUT_LIMIT", retry: "format", usage: "unknown" },
            { reply: pinnedReply(jsonText(null), { status: 401 }), code: "SITE_MODEL_AUTH_FAILED", retry: "none", usage: "reported" },
            { reply: pinnedReply(jsonText(null), { status: 422 }), code: "SITE_MODEL_REQUEST_REJECTED", retry: "none", usage: "reported" },
        ];
        for (const { reply, code, retry, usage } of cases) {
            const capture = vi.fn<(original: SiteModelOriginal) => void>(), sent = vi.fn();
            const stub = vi.fn<PinnedModelTransport>(async (endpoint, key, body, _signal, authorize, receive) => {
                await authorize?.(() => sent(endpoint, key, body));
                receive?.(reply);
                return reply;
            });
            const call = createSiteModelGateway({ transport: stub });
            const modelRequest = { ...rawRequest(version), onOriginal: capture };
            const pending = call(modelRequest);
            const result = code ? await pending.catch(error => error) : await pending;
            const execution = code ? result.execution : result;
            expect(execution).toMatchObject({
                configVersion: version, requestId: modelRequest.requestId,
                requested: { model: "configured-model" }, observed: { model: null, effort: null },
                receipt: { outputMode, dispatchState: "dispatched", usageState: usage, httpStatus: reply.status, responseBytes: reply.body.length, responseComplete: reply.state === "complete" },
            });
            expect(execution.receipt.providerDurationMs).toBeGreaterThanOrEqual(0);
            expect(JSON.stringify(execution)).not.toContain(secret);
            expect(JSON.stringify(execution)).not.toContain("/private/auth.json");
            if (code) expect(result).toMatchObject({ code, retryClass: retry });
            else expect(result.payload).toBe('{"b1": {"draft":1}, "b1":null}');
            if (reply.retryAfter === "37") expect(Date.parse(execution.receipt.retryAfterAt) - Date.parse(execution.finishedAt)).toBeGreaterThan(36_000);
            if (reply.retryAfter?.startsWith("Thu,")) expect(execution.receipt.retryAfterAt).toBe("2037-01-01T00:00:00.000Z");
            if (usage !== "unknown") expect(execution.usage.inputTokens).toBe(0);
            expect(capture).toHaveBeenCalledExactlyOnceWith({ source: "http-body", bytes: new Uint8Array(reply.body), complete: reply.state === "complete" });
            expect(stub).toHaveBeenCalledTimes(1);
            expect(sent).toHaveBeenCalledTimes(1);
            const [endpoint, key, body] = sent.mock.calls[0];
            expect(endpoint).toBe("https://8.8.8.8/v1/chat/completions");
            expect(key).toBe(secret);
            expect(body).toMatchObject({ model: "configured-model", stream: false });
            expect(body).not.toHaveProperty("tools");
            expect(body).not.toHaveProperty("tool_choice");
            expect(JSON.parse(body.messages[1].content)).toMatchObject({ outputSchema: z.toJSONSchema(outputSchema) });
            if (outputMode === "text") expect(body).not.toHaveProperty("response_format");
            else if (outputMode === "json_object") expect(body.response_format).toEqual({ type: "json_object" });
            else expect(body.response_format).toEqual({ type: "json_schema", json_schema: { name: "hikari_public_output", strict: true, schema: z.toJSONSchema(outputSchema) } });
        }
    });
    it("returns a complete fenced original for future decoding and preserves the old strict JSON contract", async () => {
        const { version } = await configure();
        const content = '  ```json\n{"answer":42}\n```\n';
        const stub = replyWith({ choices: [{ message: { content } }] });
        const result = await createSiteModelGateway({ transport: stub })(rawRequest(version));
        expect(result.payload).toBe(content);
        await expect(createSiteModelService({ transport: stub })(request(version))).rejects.toMatchObject({ code: "SITE_MODEL_INVALID_JSON", execution: { receipt: { dispatchState: "dispatched" } } });
        for (const malformed of [`before ${content}`, content + content, content.slice(0, -3)]) {
            const stub = replyWith({ choices: [{ message: { content: malformed } }] });
            await expect(createSiteModelGateway({ transport: stub })(rawRequest(version))).rejects.toMatchObject({ code: "SITE_MODEL_INVALID_JSON" });
        }
    });
    it.each(["text", "json_object", "json_schema"] as const)("sends the complete schema for explicit prompts in %s mode", async mode => {
        const { version } = await configure("http", mode);
        const stub = vi.fn<PinnedModelTransport>(replyWith(response));
        const schema = unitSchema("chapter:portrait");
        await createSiteModelGateway({ transport: stub })({ ...v2Request(version), responseSchema: schema });
        const body = stub.mock.calls[0][2];
        const userMessage = mode === "json_schema" ? v2Prompt.user
            : `${v2Prompt.user}\n\n请只返回符合以下 JSON Schema 的 JSON 对象。\n${JSON.stringify(schema)}`;
        expect(body).toMatchObject({ stream: false, messages: [
            { role: "system", content: v2Prompt.system }, { role: "user", content: userMessage },
        ] });
        expect(body).not.toHaveProperty("max_tokens");
        expect(body).not.toHaveProperty("reasoning_effort");
        expect(body).not.toHaveProperty("stream_options");
        if (mode === "json_schema") expect(body).toHaveProperty("response_format.json_schema.schema", schema);
        else if (mode === "text") expect(body).not.toHaveProperty("response_format");
        else expect(body).toHaveProperty("response_format", { type: "json_object" });
    });
    it("counts the appended schema toward the HTTP input budget before dispatch", async () => {
        const { version } = await configure("http", "json_object");
        const stub = vi.fn<PinnedModelTransport>(replyWith(response));
        const schema = { type: "object", description: "字".repeat(Math.floor(SITE_MODEL_BUDGET.inputBytes / 3)) };
        await expect(createSiteModelGateway({ transport: stub })({ ...v2Request(version), responseSchema: schema }))
            .rejects.toMatchObject({ code: "SITE_MODEL_BUDGET_EXCEEDED" });
        expect(stub).not.toHaveBeenCalled();
    });
    it("joins SSE deltas, preserves final usage and passes explicit HTTP tuning", async () => {
        const { version } = await configure();
        const events = [delta('{"answer":"雨'), delta('街"}'), delta("", "stop"), streamUsage];
        const raw = events.map(frame).join("") + "data: [DONE]\n\n";
        const capture = vi.fn();
        const stub = vi.fn<PinnedModelTransport>(async (_endpoint, _key, _body, _signal, authorize, _receive, stream) => {
            await authorize?.(() => {});
            stream!.onHeaders();
            for (const event of events) stream!.onEvent(event);
            return pinnedReply(raw, { eventStream: { malformed: false } });
        });
        const result = await createSiteModelGateway({ transport: stub })({
            ...v2Request(version), stream: true, maxTokens: 512, reasoningEffort: "high", onOriginal: capture,
        });
        expect(result).toMatchObject({ payload: '{"answer":"雨街"}', observed: { model: "observed-stream-model" }, requested: { effort: "high" },
            usage: { inputTokens: 10, cachedInputTokens: 7, outputTokens: 5, totalTokens: 15 },
            receipt: { usageState: "reported", finishReason: "stop", httpStatus: 200, responseComplete: true, responseBytes: Buffer.byteLength(raw) } });
        expect(stub.mock.calls[0][2]).toMatchObject({ stream: true, stream_options: { include_usage: true }, max_tokens: 512, reasoning_effort: "high" });
        expect(capture).toHaveBeenCalledExactlyOnceWith({ source: "http-body", bytes: new Uint8Array(Buffer.from(raw)), complete: true });
    });
    it.each(["headers", "event"] as const)("signals response-start once on SSE %s even when its observer fails", async first => {
        const { version } = await configure();
        const response = delta('{"answer":"雨街"}', "stop");
        const progress = vi.fn((phase: string) => {
            if (phase === "response-start") throw new Error("observer failure");
        });
        const transport: PinnedModelTransport = async (_endpoint, _key, _body, _signal, authorize, _receive, stream) => {
            expect(progress).not.toHaveBeenCalled();
            await authorize?.(() => {});
            expect(progress.mock.calls).toEqual([["dispatched"]]);
            if (first === "headers") {
                stream!.onHeaders();
                expect(progress.mock.calls).toEqual([["dispatched"], ["response-start"]]);
            }
            stream!.onEvent(response);
            expect(progress.mock.calls).toEqual([["dispatched"], ["response-start"]]);
            stream!.onEvent(streamUsage);
            return pinnedReply(frame(response) + frame(streamUsage) + "data: [DONE]\n\n", {eventStream: {malformed: false}});
        };
        const result = await createSiteModelGateway({transport})({...v2Request(version), stream: true, onHttpStreamProgress: progress});
        expect(progress.mock.calls).toEqual([["dispatched"], ["response-start"]]);
        expect(result).toMatchObject({payload: '{"answer":"雨街"}', receipt: {responseComplete: true, finishReason: "stop"}});
    });
    it("assembles editorial JSON and late usage after the raw audit prefix fills", async () => {
        const { version } = await configure("http", "json_object");
        const subjects = { lead: "旧桥", light: "临水白墙", timeline: "沿江步道", sunset: "西岸轮廓",
            "landscape:advice": "远山", "landscape:timing": "湾口", "landscape:composition": "滩涂", "landscape:alternative": "河岸树影" };
        const editorial = JSON.stringify(Object.fromEntries(Object.entries(subjects).map(([id, subject]) => [id, {
            short: `以${subject}为主体，留出水面倒影，把画面重心放在明暗交界。`,
            full: (`沿步道寻找能把${subject}和水面分开的站位。低机位让倒影伸向画面下缘，稍收光圈可留住远处的纹理。` +
                "顺着亮面移动，避开直射反光。先拍一张包含周围环境的横幅，再用较长焦距收紧构图，保留天光与暗部的层次。").repeat(3),
            knowledgeKeys: [],
        }])));
        const characters = Array.from(editorial);
        const frames: string[] = [];
        for (let offset = 0; offset < characters.length;) {
            const next = offset + (offset % 3 === 0 ? 1 : 2);
            frames.push(frame({ id: "chatcmpl-editorial-fixture-20261123", object: "chat.completion.chunk", created: 1795440000,
                model: "observed-stream-model", system_fingerprint: "fp_protocol_fixture", usage: null,
                choices: [{ index: 0, delta: { role: offset === 0 ? "assistant" : null, content: characters.slice(offset, next).join(""), reasoning_content: null },
                    logprobs: null, finish_reason: null }] }));
            offset = next;
        }
        frames.push(frame(delta("", "stop")), frame(streamUsage), done);
        const wire = Buffer.from(frames.join(""));
        const mock = mockSseConnection(response => {
            // Irregular transport chunks split SSE frames and multibyte code points independently of model deltas.
            for (let offset = 0; offset < wire.length; offset += 713) response.write(wire.subarray(offset, offset + 713));
        });
        const capture = vi.fn();
        try {
            const result = await createSiteModelGateway()({ ...v2Request(version), stream: true,
                operation: "generation", allowedWriteKeys: Object.keys(subjects), onOriginal: capture });
            expect(Buffer.byteLength(editorial)).toBeGreaterThan(6 * 1024);
            expect(Buffer.byteLength(editorial)).toBeLessThan(10 * 1024);
            expect(wire.length).toBeGreaterThan(512 * 1024);
            expect(wire.length).toBeLessThan(1024 * 1024);
            expect(result).toMatchObject({ payload: editorial,
                usage: { inputTokens: 10, cachedInputTokens: 7, outputTokens: 5, totalTokens: 15 },
                receipt: { usageState: "reported", finishReason: "stop", responseComplete: true, responseBytes: wire.length } });
            expect(capture).toHaveBeenCalledExactlyOnceWith({ source: "http-body",
                bytes: new Uint8Array(wire.subarray(0, MAX_MODEL_RESPONSE_BYTES)), complete: false });
        } finally { mock.mockRestore(); }
    });
    it.each([0, 1])("enforces the effective UTF-8 cap with %s excess byte on the pinned reader", async excess => {
        const { version } = await configure();
        const start = '{"answer":"' + "雨".repeat(80_000), end = '"}';
        const padding = "x".repeat(SITE_MODEL_BUDGET.outputBytes - Buffer.byteLength(start + end) - 4 + excess);
        const payload = start + padding + "🌦" + end;
        const earlyUsage = { choices: [], usage: { prompt_tokens: 10, prompt_tokens_details: { cached_tokens: 7 } } };
        const chunks = [frame(earlyUsage), frame(delta(start)), frame(delta(padding + "\ud83c")), frame(delta("\udf26" + end, "stop"))];
        const throughContent = chunks.join("");
        const tail = frame(streamUsage) + done;
        let stoppedBeforeTail = false;
        const mock = mockSseConnection(response => {
            for (const chunk of chunks) response.write(chunk);
            stoppedBeforeTail = response.destroyed;
            if (!stoppedBeforeTail) response.write(tail);
        });
        try {
            const pending = createSiteModelGateway()({ ...v2Request(version), stream: true });
            expect(Buffer.byteLength(payload)).toBe(SITE_MODEL_BUDGET.outputBytes + excess);
            expect(Buffer.byteLength(throughContent + tail)).toBeLessThan(MAX_MODEL_SSE_WIRE_BYTES);
            if (excess) {
                await expect(pending).rejects.toMatchObject({ code: "SITE_MODEL_OUTPUT_LIMIT", execution: {
                    usage: { inputTokens: 10, cachedInputTokens: 7, outputTokens: null, totalTokens: null },
                    receipt: { usageState: "partial", finishReason: "stop", responseComplete: false, responseBytes: Buffer.byteLength(throughContent) },
                } });
            } else {
                await expect(pending).resolves.toMatchObject({ payload, receipt: { usageState: "reported", finishReason: "stop",
                    responseComplete: true, responseBytes: Buffer.byteLength(throughContent + tail) } });
            }
            expect(stoppedBeforeTail).toBe(Boolean(excess));
        } finally { mock.mockRestore(); }
    });
    it("keeps the output-limit classification if a substituted SSE transport ignores the stop instruction", async () => {
        const { version } = await configure();
        const stop = vi.fn();
        const stub: PinnedModelTransport = async (_endpoint, _key, _body, _signal, authorize, _receive, stream) => {
            await authorize?.(() => {});
            stream!.onHeaders();
            stream!.onEvent({ usage: { prompt_tokens: 10 } });
            stream!.onEvent(delta("x".repeat(SITE_MODEL_BUDGET.outputBytes)));
            stop(stream!.onEvent(delta("x", "stop")));
            stream!.onEvent(streamUsage);
            return pinnedReply(done, { eventStream: { malformed: false } });
        };
        await expect(createSiteModelGateway({ transport: stub })({ ...v2Request(version), stream: true })).rejects.toMatchObject({
            code: "SITE_MODEL_OUTPUT_LIMIT", execution: { usage: { inputTokens: 10, outputTokens: null },
                receipt: { usageState: "partial", finishReason: "stop" } },
        });
        expect(stop).toHaveBeenCalledExactlyOnceWith("over-limit");
    });
    it.each(["idle", "total", "cancel", "disconnect"] as const)("classifies SSE %s and retains received metadata", async scenario => {
        const { version } = await configure();
        const external = new AbortController();
        const finish = delta('{"answer":"雨街"}', "stop");
        const partial = { choices: [], usage: { prompt_tokens: 10, prompt_tokens_details: { cached_tokens: 7 } } };
        const raw = scenario === "disconnect" ? frame(finish) : frame(finish) + frame(partial);
        const stub: PinnedModelTransport = async (_endpoint, _key, _body, signal, authorize, receive, stream) => {
            await authorize?.(() => {});
            signal.throwIfAborted();
            stream!.onHeaders();
            stream!.onEvent(finish);
            const reply = pinnedReply(raw, { state: "incomplete", eventStream: { malformed: false } });
            if (scenario === "disconnect") return reply;
            stream!.onEvent(partial);
            return new Promise(resolve => {
                const cadence = setInterval(() => stream!.onEvent(scenario === "total" ? partial : { heartbeat: true }), 15);
                signal.addEventListener("abort", () => {
                    clearInterval(cadence);
                    receive?.(reply);
                    resolve(reply);
                }, { once: true });
                if (scenario === "cancel") external.abort();
            });
        };
        const idle = 200;
        const started = Date.now();
        const deadline = started + (scenario === "total" ? 500 : 2000);
        const result = await createSiteModelGateway({ transport: stub, streamIdleTimeoutMs: idle })({
            ...v2Request(version), stream: true, deadline, signal: external.signal,
        }).catch(error => error);
        const missing = scenario === "disconnect";
        expect(result).toMatchObject({ code: scenario === "cancel" ? "SITE_MODEL_CANCELLED" : missing ? "SITE_MODEL_INCOMPLETE_RESPONSE" : "SITE_MODEL_TIMEOUT",
            execution: { usage: { inputTokens: missing ? null : 10, cachedInputTokens: missing ? null : 7, outputTokens: null, totalTokens: null },
                receipt: { usageState: missing ? "unknown" : "partial", finishReason: "stop", httpStatus: 200, responseComplete: false } } });
        if (scenario === "idle") expect(result.execution.durationMs).toBeLessThan(1000);
        if (scenario === "total") expect(new Date(result.execution.finishedAt).getTime()).toBeGreaterThanOrEqual(deadline);
        expect(result).not.toHaveProperty("payload");
    });
    it.each([[400, "SITE_MODEL_REQUEST_REJECTED"], [402, "SITE_MODEL_QUOTA_EXCEEDED"],
        [429, "SITE_MODEL_RATE_LIMITED"], [500, "SITE_MODEL_UNAVAILABLE"]] as const)("classifies non-SSE HTTP %s inside a streaming call", async (status, code) => {
        const { version } = await configure();
        const stub: PinnedModelTransport = async (_endpoint, _key, _body, _signal, authorize, _receive, stream) => {
            await authorize?.(() => {});
            stream!.onHeaders();
            return pinnedReply({ error: secret }, { status, retryAfter: "12" });
        };
        const error = await createSiteModelGateway({ transport: stub })({ ...v2Request(version), stream: true }).catch(error => error);
        expect(error).toMatchObject({ code, execution: { receipt: { httpStatus: status, retryAfterAt: expect.any(String), usageState: "unknown" } } });
        expect(JSON.stringify(error)).not.toContain(secret);
    });
    it("binds an immutable write scope to each raw request and denies any review write keys", async () => {
        const { version } = await configure();
        const transport = vi.fn(replyWith({ choices: [{ message: { content: '{"allowedWriteKeys":["b1"],"b1":{"draft":1}}' } }] }));
        const call = createSiteModelGateway({ transport });
        const review = { ...rawRequest(version), operation: "review", purpose: "journal-review", allowedWriteKeys: [] } as const;
        await expect(call({ ...review, allowedWriteKeys: ["b1"] } as unknown as SiteModelRequest)).rejects.toMatchObject({ code: "SITE_MODEL_INVALID_INPUT" });
        expect(transport).not.toHaveBeenCalled();
        const result = await call(review);
        expect(result.writeScope).toEqual({ operation: "review", allowedWriteKeys: [] });
        expect(Object.isFrozen(result.writeScope.allowedWriteKeys)).toBe(true);
        expect(result.receipt.operation).toBe("review");
        const repairKeys = ["b1"];
        const pending = call({ ...rawRequest(version), operation: "repair", allowedWriteKeys: repairKeys });
        repairKeys.push("b2");
        await expect(pending).resolves.toMatchObject({ receipt: { operation: "repair" }, writeScope: { operation: "repair", allowedWriteKeys: ["b1"] } });
    });
    it("deduplicates concurrent run/request IDs and prevents a repeated dispatch authorization", async () => {
        const { version } = await configure();
        const sent = vi.fn(), started = deferred(), finish = deferred();
        const call = createSiteModelGateway({ transport: async (_url, _key, _body, _signal, authorize) => {
            await authorize?.(sent);
            started.resolve();
            await finish.promise;
            await expect(async () => authorize?.(sent)).rejects.toMatchObject({ code: "SITE_MODEL_DUPLICATE_REQUEST" });
            return pinnedReply(response);
        } });
        const request = rawRequest(version), pending = call(request);
        await started.promise;
        await expect(call(request)).rejects.toMatchObject({ code: "SITE_MODEL_DUPLICATE_REQUEST" });
        finish.resolve();
        await expect(pending).resolves.toMatchObject({ receipt: { dispatchState: "dispatched" } });
        expect(sent).toHaveBeenCalledTimes(1);
    });
    it.each([
        ["JSON", "rejected-private-body", "SITE_MODEL_INVALID_JSON"],
        ["schema", '{"answer":"rejected-private-body"}', "SITE_MODEL_INVALID_OUTPUT"],
    ])("preserves HTTP execution facts after %s rejection without rejected content", async (_kind, content, code) => {
        const { version } = await configure();
        const onSchemaRejected = vi.fn();
        const call = {...request(version), onSchemaRejected};
        const spy = vi.fn<PinnedModelTransport>(replyWith({ ...response, choices: [{ message: { content } }], body: secret, prompt: secret }));
        const error = await createSiteModelService({ transport: spy })(call).catch(error => error);
        expect(error).toBeInstanceOf(SiteModelError);
        expect(error.execution.durationMs).toBeGreaterThanOrEqual(0);
        expect(Number.isFinite(Date.parse(error.execution.finishedAt))).toBe(true);
        expect(error).toMatchObject({ code, execution: { configVersion: version, requestId: call.requestId, purpose: "probe", promptVersion: "test-v1", requested: { provider: "openai-compatible", model: "configured-model", effort: null }, observed: { model: "observed-http-model", effort: null }, runtimeVersion: null, isolation: null, usage: { inputTokens: 10, cachedInputTokens: null, outputTokens: 5, totalTokens: 15 } } });
        expect(error.execution.durationMs).toBeGreaterThanOrEqual(0);
        expect(Number.isFinite(Date.parse(error.execution.finishedAt))).toBe(true);
        expect(Object.keys(error.execution).sort()).toEqual(["configVersion", "requestId", "purpose", "promptVersion", "requested", "observed", "runtimeVersion", "usage", "durationMs", "finishedAt", "isolation", "receipt"].sort());
        expect(JSON.stringify(error)).not.toMatch(/rejected-private-body|site-secret-never-return|body|prompt"|endpoint|cause/);
        expect(spy).toHaveBeenCalledTimes(1);
        if (_kind === 'schema') expect(onSchemaRejected).toHaveBeenCalledExactlyOnceWith({answer: 'rejected-private-body'});
        else expect(onSchemaRejected).not.toHaveBeenCalled();
    });
    it("independently validates HTTP facts when the overall envelope is invalid", async () => {
        const { version } = await configure();
        const error = await createSiteModelService({ transport: replyWith({ model: secret.repeat(30), reasoning_effort: "high", choices: [], usage: { prompt_tokens: 7, completion_tokens: -1, total_tokens: "unknown", prompt_tokens_details: { cached_tokens: 2, body: secret } }, body: secret }) })(request(version)).catch(error => error);
        expect(error).toMatchObject({ code: "SITE_MODEL_INVALID_RESPONSE", execution: { observed: { model: null, effort: "high" }, usage: { inputTokens: 7, cachedInputTokens: 2, outputTokens: null, totalTokens: null } } });
        expect(JSON.stringify(error)).not.toContain(secret);
        const unknown = await createSiteModelService({ transport: replyWith({ body: secret }) })(request(version)).catch(error => error);
        expect(unknown.execution.usage).toEqual({ inputTokens: null, cachedInputTokens: null, outputTokens: null, totalTokens: null });
        expect(unknown.execution.observed).toEqual({ model: null, effort: null });
    });
    it("retains CLI execution facts and copies only safe nested fields", async () => {
        const { version } = await configure("codex");
        const codex = vi.fn<CodexAdapter>(async call => {
            await call.authorize(() => {});
            return { text: secret, observed: { model: null, effort: null }, runtimeVersion: "codex-cli 0.165.0", usage: { inputTokens: 12, cachedInputTokens: 3, outputTokens: 4, totalTokens: 16 }, isolation: { policyVersion: "test-policy", catalogSha256: "a".repeat(64), toolCount: 0 } };
        });
        const error = await createSiteModelService({ codex })(request(version)).catch(error => error);
        expect(error).toMatchObject({ code: "SITE_MODEL_INVALID_JSON", execution: { requested: { provider: "codex-subscription", model: "gpt-6-luna", effort: "max" }, observed: { model: null, effort: null }, runtimeVersion: "codex-cli 0.165.0", usage: { inputTokens: 12, cachedInputTokens: 3, outputTokens: 4, totalTokens: 16 }, isolation: { policyVersion: "test-policy", catalogSha256: "a".repeat(64), toolCount: 0 } } });
        expect(JSON.stringify(error)).not.toContain(secret);
        expect(codex).toHaveBeenCalledTimes(1);
        expect(new SiteModelError("SITE_CONFIG_CHANGED", 42)).toMatchObject({ code: "SITE_CONFIG_CHANGED", currentVersion: 42, execution: undefined });
    });
    it("preserves received usage when cancellation rejects the output", async () => {
        const { version } = await configure();
        const controller = new AbortController();
        const error = await createSiteModelService({ transport: async (_endpoint, _key, _body, _signal, authorize, receive) => {
            await authorize?.(() => {});
            const reply = pinnedReply(response);
            receive?.(reply);
            controller.abort();
            return reply;
        } })({ ...request(version), signal: controller.signal }).catch(error => error);
        expect(error).toMatchObject({ code: "SITE_MODEL_CANCELLED", execution: { usage: { totalTokens: 15 } } });
        expect(error).not.toHaveProperty("output");
    });
    it("rejects cross-process version changes immediately before dispatch and after late responses", async () => {
        let version = (await configure()).version;
        let sent = false;
        await expect(createSiteModelService({ transport: async (...args) => {
            await query("UPDATE site_inference_configs SET version=version+1 WHERE id='site'");
            await args[4]?.(() => { sent = true; }); return pinnedReply(response);
        } })(request(version))).rejects.toMatchObject({ code: "SITE_CONFIG_CHANGED" });
        expect(sent).toBe(false);
        version = (await configure()).version;
        const started = deferred(), result = deferred<ReturnType<typeof pinnedReply>>();
        const pending = createSiteModelService({ transport: async (...args) => { await args[4]?.(() => {}); started.resolve(); return result.promise; } })(request(version));
        await started.promise;
        await query("UPDATE site_inference_configs SET version=version+1 WHERE id='site'");
        result.resolve(pinnedReply(response));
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
        const never: PinnedModelTransport = async () => new Promise(() => {});
        await expect(createSiteModelService({ transport: never })({ ...request(version), deadline: Date.now() + 30 })).rejects.toMatchObject({ code: "SITE_MODEL_TIMEOUT", execution: { receipt: { dispatchState: "not-dispatched", usageState: "not-dispatched" } } });
        const controller = new AbortController(); controller.abort();
        await expect(createSiteModelService({ transport })({ ...request(version), signal: controller.signal })).rejects.toMatchObject({ code: "SITE_MODEL_CANCELLED" });
        await expect(createSiteModelService({ transport })({ ...request(version), input: "x".repeat(SITE_MODEL_BUDGET.inputBytes + 1) })).rejects.toMatchObject({ code: "SITE_MODEL_BUDGET_EXCEEDED" });
        await expect(createSiteModelService({ transport: replyWith({ choices: [{ message: { content: "x".repeat(256 * 1024 + 1) } }] }) })(request(version))).rejects.toMatchObject({ code: "SITE_MODEL_OUTPUT_LIMIT" });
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
        const site = await configure(); const siteStarted = deferred(), siteReply = deferred<ReturnType<typeof pinnedReply>>();
        const sitePending = createSiteModelService({ transport: async (...args) => { await args[4]?.(() => {}); siteStarted.resolve(); return siteReply.promise; } })(request(site.version));
        await siteStarted.promise; await deleteModelConfig(user.account.id, 1); siteReply.resolve(pinnedReply(response));
        expect((await sitePending).configVersion).toBe(site.version);
        expect((await getModelConfig(user.account.id)).version).toBe(2);
        const unauth = await handleModel("put", new Request("http://localhost:3000/api/workspace/model", { method: "PUT", headers: { origin: "http://localhost:3000", "content-type": "application/json" }, body: JSON.stringify({ baseVersion: site.version, provider: "codex-subscription", runtimeRef: "test" }) }));
        expect(unauth.status).toBe(401);
        const accountWrite = await handleModel("put", new Request("http://localhost:3000/api/workspace/model", { method: "PUT", headers: { origin: "http://localhost:3000", "content-type": "application/json", cookie: `hikari_identity.session_token=${user.token}` }, body: JSON.stringify({ baseVersion: site.version, provider: "codex-subscription", runtimeRef: "test" }) }));
        expect(accountWrite.status).toBe(400); expect((await getSiteConfigView()).version).toBe(site.version);
    });
});
