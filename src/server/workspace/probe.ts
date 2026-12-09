/**
 * 文件作用：在保存前验证候选模型，并用文本、图片和工具调用挑战探测已配置模型的能力。
 *
 * 模块调用关系：
 * - 上游调用方：workspace/model-routes。
 * - 下游依赖：model 创建受预算控制的运行，transport 发送探测请求，config 读写能力状态。
 */
import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import { deflateSync } from "node:zlib";
import { storeCapabilities, untestedCapabilities } from "./config";
import { createModelRun, modelResponseSchema, MODEL_BUDGETS, type ChatInput } from "./model";
import { modelTransport, type ModelTransport } from "./transport";
import { WorkspaceError } from "./errors";
/** Verify the candidate before any configuration is written. */
export async function verifyCandidateModel(candidate: { endpoint: string; model: string; apiKey: string }, options: { transport?: ModelTransport; signal?: AbortSignal } = {}): Promise<void> {
    const token = randomUUID();
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, MODEL_BUDGETS.probe.timeoutMs);
    const onAbort = () => controller.abort();
    options.signal?.addEventListener("abort", onAbort, { once: true });
    if (options.signal?.aborted) controller.abort();
    let stop: (() => void) | undefined;
    try {
        if (controller.signal.aborted) throw new WorkspaceError("MODEL_CANCELLED", 408, "模型调用已停止");
        const aborted = new Promise<never>((_resolve, reject) => {
            stop = () => reject(new WorkspaceError(timedOut ? "MODEL_UNAVAILABLE" : "MODEL_CANCELLED", timedOut ? 502 : 408, timedOut ? "模型调用失败，请检查配置或稍后重试" : "模型调用已停止"));
            controller.signal.addEventListener("abort", stop, { once: true });
            if (controller.signal.aborted) stop();
        });
        const raw = await Promise.race([(options.transport ?? modelTransport)(candidate.endpoint, candidate.apiKey, { model: candidate.model, messages: [{ role: "user", content: `Reply with exactly this token: ${token}` }], max_tokens: 4096, stream: false }, controller.signal), aborted]);
        controller.signal.throwIfAborted();
        const parsed = modelResponseSchema.safeParse(raw);
        if (!parsed.success || parsed.data.choices[0].message.content?.trim() !== token)
            throw new WorkspaceError("MODEL_CAPABILITY_FAILED", 422, "模型未通过对话能力检测，配置未保存；请检查服务地址、模型名称与 API Key");
    } catch (error) {
        if (error instanceof WorkspaceError) throw error;
        const cancelled = controller.signal.aborted && !timedOut;
        throw new WorkspaceError(cancelled ? "MODEL_CANCELLED" : "MODEL_UNAVAILABLE", cancelled ? 408 : 502, cancelled ? "模型调用已停止" : "模型调用失败，请检查配置或稍后重试");
    } finally {
        clearTimeout(timer);
        if (stop) controller.signal.removeEventListener("abort", stop);
        options.signal?.removeEventListener("abort", onAbort);
    }
}
function crc32(value: Buffer) { let crc = 0xffffffff; for (const byte of value) {
    crc ^= byte;
    for (let i = 0; i < 8; i++)
        crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
} return (crc ^ 0xffffffff) >>> 0; }
function chunk(type: string, data: Buffer) { const body = Buffer.concat([Buffer.from(type), data]); const head = Buffer.alloc(4), tail = Buffer.alloc(4); head.writeUInt32BE(data.length); tail.writeUInt32BE(crc32(body)); return Buffer.concat([head, body, tail]); }
function imageChallenge() {
    const colors: [
        string,
        number[]
    ][] = [["red", [255, 0, 0]], ["green", [0, 255, 0]], ["blue", [0, 0, 255]], ["yellow", [255, 255, 0]]];
    // Random arrangement is absent from text; success requires interpreting the actual image.
    for (let i = 3; i > 0; i--) {
        const j = randomBytes(1)[0] % (i + 1);
        [colors[i], colors[j]] = [colors[j], colors[i]];
    }
    const rows: Buffer[] = [];
    for (let y = 0; y < 64; y++) {
        const row = Buffer.alloc(1 + 64 * 3);
        for (let x = 0; x < 64; x++) {
            const rgb = colors[(y >= 32 ? 2 : 0) + (x >= 32 ? 1 : 0)][1];
            for (let c = 0; c < 3; c++)
                row[1 + x * 3 + c] = rgb[c];
        }
        rows.push(row);
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(64);
    header.writeUInt32BE(64, 4);
    header[8] = 8;
    header[9] = 2;
    const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
    return { url: `data:image/png;base64,${png.toString("base64")}`, expected: colors.map(c => c[0]).join(",") };
}
export async function probeModel(ownerId: string, options: {
    transport?: ModelTransport;
    signal?: AbortSignal;
} = {}) {
    const run = await createModelRun(ownerId, "probe", options);
    const capabilities = untestedCapabilities();
    const token = randomUUID();
    const image = imageChallenge();
    const cases: {
        key: keyof typeof capabilities;
        input: ChatInput;
        validate: (response: Awaited<ReturnType<typeof run.call>>["response"]) => boolean;
    }[] = [
        { key: "text", input: { messages: [{ role: "user", content: `Reply with exactly this token: ${token}` }] }, validate: r => r.choices[0].message.content?.trim() === token },
        { key: "image", input: { messages: [{ role: "user", content: [{ type: "text", text: "Name the four square colors in reading order (top left, top right, bottom left, bottom right). Reply only four lowercase English color names separated by commas." }, { type: "image_url", image_url: { url: image.url } }] }] }, validate: r => r.choices[0].message.content?.trim().toLowerCase().replace(/\s/g, "") === image.expected },
        { key: "tools", input: { messages: [{ role: "user", content: `Call capability_check with token ${token}.` }], tools: [{ type: "function", function: { name: "capability_check", parameters: { type: "object", properties: { token: { type: "string", enum: [token] } }, required: ["token"], additionalProperties: false } } }], tool_choice: { type: "function", function: { name: "capability_check" } } }, validate: r => { const calls = r.choices[0].message.tool_calls; if (calls?.length !== 1 || calls[0].function.name !== "capability_check")
                return false; try {
                return JSON.parse(calls[0].function.arguments).token === token;
            }
            catch {
                return false;
            } } },
    ];
    for (const probe of cases) {
        try {
            capabilities[probe.key] = probe.validate((await run.call(probe.input)).response) ? "available" : "unavailable";
        }
        catch (error) {
            // Only capability incompatibility is a probe result. Authentication, quota,
            // rate limits, cancellation and transport failures remain actionable API errors.
            if (!(error instanceof WorkspaceError) || !["MODEL_REQUEST_REJECTED", "MODEL_INVALID_RESPONSE"].includes(error.code))
                throw error;
            capabilities[probe.key] = "unavailable";
        }
    }
    await storeCapabilities(ownerId, run.configVersion, capabilities);
    return { version: run.configVersion, capabilities };
}
