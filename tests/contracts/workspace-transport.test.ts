import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import https from "node:https";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { isPublicAddress, normalizeEndpoint, pinEndpoint } from "../../src/server/workspace/endpoint";
import { createModelTransport, createPinnedModelTransport, MAX_MODEL_RESPONSE_BYTES, MAX_MODEL_SSE_WIRE_BYTES } from "../../src/server/workspace/transport";
afterEach(() => vi.restoreAllMocks());
describe("public HTTPS endpoint validation", () => {
    it.each(["8.8.8.8", "1.1.1.1", "93.184.216.34", "2001:4860:4860::8888", "2606:4700:4700::1111"])("permits public unicast %s", address => expect(isPublicAddress(address)).toBe(true));
    it.each(["0.0.0.0", "10.0.0.1", "100.64.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.1", "192.168.1.1", "192.0.0.1", "192.0.2.1", "192.88.99.1", "198.18.0.1", "198.51.100.1", "203.0.113.1", "224.0.0.1", "240.0.0.1", "255.255.255.255", "::", "::1", "fe80::1", "fc00::1", "fd00::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:8.8.8.8", "::ffff:0808:0808", "2001:db8::1", "2001::1", "2001:20::1", "2002:0808:0808::1", "3fff::1", "fe80::1%en0"])("rejects reserved/private/transition %s", address => expect(isPublicAddress(address)).toBe(false));
    it.each(["http://example.com/v1", "https://user:password@example.com/v1", "https://example.com:444/v1", "https://example.com/v1?key=secret", "https://example.com/#redirect", "https://127.1/v1", "https://2130706433/v1", "https://0x7f000001/v1", "https://0177.0.0.1/v1", "https://%31%32%37.0.0.1/v1", "https://[::ffff:127.0.0.1]/v1", "https://[::ffff:8.8.8.8]/v1", "https://localhost/v1", "https://example.com./v1", "https://example.com/%2e%2e/%2fadmin", "https://example.com\\@127.0.0.1", " https://example.com/v1"])("rejects unsafe URL %s", url => expect(() => normalizeEndpoint(url)).toThrow());
    it("normalizes completion path without duplicate suffix", () => {
        expect(normalizeEndpoint("https://example.com:443/v1/")).toBe("https://example.com/v1/chat/completions");
        expect(normalizeEndpoint("https://example.com/v1/chat/completions")).toBe("https://example.com/v1/chat/completions");
    });
    it("rejects mixed/private DNS answers, empty DNS and family inconsistencies", async () => {
        for (const entries of [[], [{ address: "8.8.8.8", family: 4 }, { address: "10.0.0.1", family: 4 }], [{ address: "8.8.8.8", family: 6 }], [{ address: "::ffff:8.8.8.8", family: 6 }]])
            await expect(pinEndpoint("https://example.com/v1", async () => entries)).rejects.toThrow();
    });
});
function fakeConnection(options: {
    peer?: string;
    status?: number;
    body?: string;
    retryAfter?: string;
    incomplete?: boolean;
    tlsError?: boolean;
    contentType?: string;
    write?: (response: PassThrough) => void;
} = {}) {
    const sent: Buffer[] = [];
    let requestOptions: https.RequestOptions | undefined;
    let target: URL | undefined;
    let destroyed = false;
    vi.spyOn(https, "request").mockImplementation(((url: URL, config: https.RequestOptions) => {
        requestOptions = config;
        target = url;
        const request = new EventEmitter() as EventEmitter & {
            end: (body: Buffer) => void;
            destroy: (error?: Error) => void;
        };
        request.destroy = (error?: Error) => { destroyed = true; if (error)
            queueMicrotask(() => request.emit("error", error)); };
        request.end = (body: Buffer) => { sent.push(body); const response = new PassThrough() as PassThrough & {
            statusCode: number; headers: { "retry-after"?: string; "content-type"?: string };
        }; response.statusCode = options.status ?? 200; response.headers = { "retry-after": options.retryAfter, "content-type": options.contentType };
        queueMicrotask(() => {
            request.emit("response", response);
            if (options.write) { options.write(response); return; }
            const body = options.body ?? '{"choices":[{"message":{"content":"ok"}}]}';
            if (options.incomplete) { response.write(body); response.destroy(new Error("fixture socket-body-closed")); }
            else response.end(body);
        }); };
        queueMicrotask(() => { const socket = new EventEmitter() as EventEmitter & {
            remoteAddress: string;
        }; socket.remoteAddress = options.peer ?? "8.8.8.8"; request.emit("socket", socket);
        if (options.tlsError) request.emit("error", new Error("fixture certificate error"));
        else socket.emit("secureConnect"); });
        return request;
    }) as typeof https.request);
    return { sent, get requestOptions() { return requestOptions!; }, get target() { return target!; }, get destroyed() { return destroyed; } };
}
const done = "data: [DONE]\n\n";
const readSse = (onEvent = vi.fn()) => createPinnedModelTransport(async () => [{ address: "8.8.8.8", family: 4 }])(
    "https://model.example/v1", "key-secret", { stream: true }, new AbortController().signal, undefined, undefined, { onHeaders() {}, onEvent });

describe("pinned model transport (injected DNS/socket; no live external model)", () => {
    it("resolves once, pins verified lookup, preserves TLS hostname and sends Key only after peer validation", async () => {
        const connection = fakeConnection();
        const resolver = vi.fn().mockResolvedValueOnce([{ address: "8.8.8.8", family: 4 }]).mockResolvedValue([{ address: "127.0.0.1", family: 4 }]);
        await createModelTransport(resolver)("https://model.example/v1", "key-secret", { hello: "world" }, new AbortController().signal);
        expect(resolver).toHaveBeenCalledTimes(1);
        expect(connection.target.hostname).toBe("model.example");
        expect(connection.requestOptions.agent).toBe(false);
        expect(connection.requestOptions.rejectUnauthorized).not.toBe(false);
        expect(connection.requestOptions.headers).toMatchObject({ Authorization: "Bearer key-secret" });
        expect(connection.sent).toHaveLength(1);
        const callback = vi.fn();
        connection.requestOptions.lookup!("model.example", { family: 4 }, callback);
        expect(callback).toHaveBeenCalledWith(null, "8.8.8.8", 4);
    });
    it("supports equivalent public IPv6 socket notation and IPv4-mapped socket representation", async () => {
        const connection = fakeConnection({ peer: "2001:4860:4860::8888" });
        await createModelTransport(async () => [{ address: "2001:4860:4860:0:0:0:0:8888", family: 6 }])("https://model.example/v1", "key-secret", {}, new AbortController().signal);
        expect(connection.sent).toHaveLength(1);
        vi.restoreAllMocks();
        const mapped = fakeConnection({ peer: "::ffff:8.8.8.8" });
        await createModelTransport(async () => [{ address: "8.8.8.8", family: 4 }])("https://model.example/v1", "key-secret", {}, new AbortController().signal);
        expect(mapped.sent).toHaveLength(1);
    });
    it("rejects a changed actual peer before transmitting request headers/body", async () => {
        const connection = fakeConnection({ peer: "127.0.0.1" });
        await expect(createModelTransport(async () => [{ address: "8.8.8.8", family: 4 }])("https://model.example/v1", "key-secret", {}, new AbortController().signal)).rejects.toMatchObject({ code: "MODEL_UNAVAILABLE" });
        expect(connection.sent).toHaveLength(0);
        expect(connection.destroyed).toBe(true);
    });
    it("requires verified TLS and never dispatches the Key when certificate verification fails", async () => {
        const connection = fakeConnection({ tlsError: true });
        const authorize = vi.fn();
        await expect(createPinnedModelTransport(async () => [{ address: "8.8.8.8", family: 4 }])("https://model.example/v1", "key-secret", {}, new AbortController().signal, authorize)).rejects.toMatchObject({ code: "MODEL_UNAVAILABLE" });
        expect(connection.requestOptions.rejectUnauthorized).toBe(true);
        expect(authorize).not.toHaveBeenCalled();
        expect(connection.sent).toEqual([]);
    });
    it("rejects redirects without following or forwarding Key and never returns upstream error body", async () => {
        const connection = fakeConnection({ status: 302, body: "upstream secret-key private-body" });
        await expect(createModelTransport(async () => [{ address: "8.8.8.8", family: 4 }])("https://model.example/v1", "key-secret", {}, new AbortController().signal)).rejects.toMatchObject({ code: "MODEL_REDIRECT_REJECTED", message: "模型端点返回重定向，请填写最终 HTTPS 地址" });
        expect(https.request).toHaveBeenCalledTimes(1);
        expect(connection.destroyed).toBe(true);
    });
    it.each([[401, "MODEL_AUTH_FAILED"], [403, "MODEL_AUTH_FAILED"], [402, "MODEL_QUOTA_EXCEEDED"], [429, "MODEL_RATE_LIMITED"], [404, "MODEL_REQUEST_REJECTED"], [500, "MODEL_UNAVAILABLE"]])("classifies HTTP %s without exposing upstream bodies", async (status, code) => {
        fakeConnection({ status: status as number, body: "private-provider-content key-secret" });
        await expect(createModelTransport(async () => [{ address: "8.8.8.8", family: 4 }])("https://model.example/v1", "key-secret", {}, new AbortController().signal)).rejects.toMatchObject({ code });
    });
    it("bounds response bytes and rejects invalid JSON", async () => {
        fakeConnection({ body: "x".repeat(256 * 1024 + 1) });
        await expect(createModelTransport(async () => [{ address: "8.8.8.8", family: 4 }])("https://model.example/v1", "key-secret", {}, new AbortController().signal)).rejects.toThrow();
        vi.restoreAllMocks();
        fakeConnection({ body: "invalid JSON private-content" });
        await expect(createModelTransport(async () => [{ address: "8.8.8.8", family: 4 }])("https://model.example/v1", "key-secret", {}, new AbortController().signal)).rejects.toThrow();
    });
    it.each([
        ["complete", { status: 429, retryAfter: "60", body: '{"usage":{"prompt_tokens":0}}' }, '{"usage":{"prompt_tokens":0}}'],
        ["incomplete", { body: '{"choices":', incomplete: true }, '{"choices":'],
        ["over-limit", { body: "x".repeat(MAX_MODEL_RESPONSE_BYTES + 1) }, "x".repeat(MAX_MODEL_RESPONSE_BYTES)],
        ["headers-only", { status: 302, body: "discard redirect body" }, ""],
    ] as const)("reports bounded original bytes for the site consumer in state %s", async (state, options, expected) => {
        const connection = fakeConnection(options);
        const receive = vi.fn();
        const reply = await createPinnedModelTransport(async () => [{ address: "8.8.8.8", family: 4 }])("https://model.example/v1", "key-secret", {}, new AbortController().signal, async send => send(), receive);
        expect(reply.state).toBe(state);
        expect(reply.body.toString()).toBe(expected);
        if ("retryAfter" in options) expect(reply.retryAfter).toBe("60");
        expect(receive).toHaveBeenCalledExactlyOnceWith(reply);
        expect(connection.sent).toHaveLength(1);
        expect(https.request).toHaveBeenCalledTimes(1);
    });
    it("reads SSE event boundaries incrementally across UTF-8 and CRLF splits and terminates on DONE", async () => {
        const chunk = { choices: [{ index: 0, delta: { content: "雨" } }] };
        const usage = { choices: [], usage: { prompt_tokens: 5, prompt_tokens_details: { cached_tokens: 3 }, completion_tokens: 1, total_tokens: 6 } };
        const writes = Buffer.from(`\uFEFF: gateway heartbeat\r\n\r\ndata: ${JSON.stringify(chunk)}\r\n\r\ndata: ${JSON.stringify(usage)}\n\ndata: [DONE]\n\n`);
        const onHeaders = vi.fn(), onEvent = vi.fn(), receive = vi.fn();
        const connection = fakeConnection({ contentType: "Text/Event-Stream; charset=utf-8", write: response => {
            for (const byte of writes) response.write(Buffer.from([byte]));
        } });
        const reply = await createPinnedModelTransport(async () => [{ address: "8.8.8.8", family: 4 }])("https://model.example/v1", "key-secret", { stream: true },
            new AbortController().signal, send => Promise.resolve(send()), receive, { onHeaders, onEvent });
        expect(reply).toMatchObject({ state: "complete", eventStream: { malformed: false }, body: writes });
        expect(onHeaders).toHaveBeenCalledTimes(1);
        expect(onEvent.mock.calls).toEqual([[chunk], [usage]]);
        expect(receive).toHaveBeenCalledExactlyOnceWith(reply);
        expect(connection.requestOptions.headers).toMatchObject({ Accept: "text/event-stream", Authorization: "Bearer key-secret" });
    });
    it("retains previous SSE events and original bytes across a disconnect", async () => {
        const event = { choices: [{ delta: {}, finish_reason: "stop" }] };
        const frame = `data: ${JSON.stringify(event)}\n\n`;
        const onEvent = vi.fn();
        fakeConnection({ contentType: "text/event-stream", write: response => {
            response.write(frame);
            response.destroy(new Error("fixture disconnect"));
        } });
        const reply = await readSse(onEvent);
        expect(reply).toMatchObject({ state: "incomplete", body: Buffer.from(frame), observedBytes: Buffer.byteLength(frame) });
        expect(onEvent).toHaveBeenCalledExactlyOnceWith(event);
    });
    it.each([0, 1])("enforces the 8 MiB SSE wire cap with %s excess byte", async excess => {
        const event = { choices: [{ delta: {}, finish_reason: "stop" }] };
        const first = Buffer.from(`data: ${JSON.stringify(event)}\n\n`);
        const harmlessRecord = (bytes: number) => `data: {}${" ".repeat(bytes - "data: {}\n\n".length)}\n\n`;
        const record = Buffer.from(harmlessRecord(16 * 1024));
        const remaining = MAX_MODEL_SSE_WIRE_BYTES - first.length - done.length;
        const records = Math.floor(remaining / record.length);
        const tail = harmlessRecord(remaining % record.length);
        const last = excess ? harmlessRecord(done.length + excess) : done;
        let destroyed = false;
        fakeConnection({ contentType: "text/event-stream", write: response => {
            response.write(first);
            for (let i = 0; i < records; i++) response.write(record);
            response.write(tail);
            response.write(last);
            destroyed = response.destroyed;
        } });
        const onEvent = vi.fn();
        const reply = await readSse(onEvent);
        const prefix = Buffer.concat([first, ...Array<Buffer>(16).fill(record)], MAX_MODEL_RESPONSE_BYTES);
        expect(reply).toMatchObject({ state: excess ? "over-limit" : "complete", body: prefix, observedBytes: MAX_MODEL_SSE_WIRE_BYTES + excess });
        expect(reply.body.buffer.byteLength).toBe(MAX_MODEL_RESPONSE_BYTES);
        expect(destroyed).toBe(true);
        expect(onEvent).toHaveBeenNthCalledWith(1, event);
        expect(onEvent).toHaveBeenCalledTimes(records + 2);
    });
    it.each([0, 1])("enforces a split physical line with %s excess byte before its terminator", async excess => {
        const halfLine = "x".repeat(MAX_MODEL_RESPONSE_BYTES / 2);
        let stoppedBeforeTerminator = false;
        fakeConnection({ contentType: "text/event-stream", write: response => {
            response.write(`:${halfLine.slice(1)}`);
            response.write(halfLine + "x".repeat(excess));
            stoppedBeforeTerminator = response.destroyed;
            if (!stoppedBeforeTerminator) response.write(`\n\n${done}`);
        } });
        const reply = await readSse();
        expect(reply.state).toBe(excess ? "over-limit" : "complete");
        expect(reply.body.length).toBe(MAX_MODEL_RESPONSE_BYTES);
        expect(stoppedBeforeTerminator).toBe(Boolean(excess));
    });
    it.each([0, 1])("enforces aggregated multiline events with %s excess byte before their terminator", async excess => {
        const firstLine = `data: {"value":${" ".repeat(MAX_MODEL_RESPONSE_BYTES / 2)}\r`;
        const secondLine = `data: ${" ".repeat(MAX_MODEL_RESPONSE_BYTES - firstLine.length - 1 - "data: 0}".length + excess)}0}`;
        let stoppedBeforeTerminator = false;
        fakeConnection({ contentType: "text/event-stream", write: response => {
            response.write(firstLine);
            response.write(`\n${secondLine.slice(0, 12)}`);
            response.write(secondLine.slice(12));
            stoppedBeforeTerminator = response.destroyed;
            if (!stoppedBeforeTerminator) response.write(`\n\n${done}`);
        } });
        const onEvent = vi.fn();
        const reply = await readSse(onEvent);
        expect(reply.state).toBe(excess ? "over-limit" : "complete");
        expect(reply.body.length).toBe(MAX_MODEL_RESPONSE_BYTES);
        expect(stoppedBeforeTerminator).toBe(Boolean(excess));
        expect(onEvent.mock.calls).toEqual(excess ? [] : [[{ value: 0 }]]);
    });
    it.each([
        [true, 200, "application/json"],
        [false, 200, "text/event-stream"],
        [true, 429, "text/event-stream"],
    ] as const)("keeps its non-SSE cap when request stream is %s and response is %s %s", async (stream, status, contentType) => {
        const data = Buffer.alloc(MAX_MODEL_RESPONSE_BYTES + 32, "x");
        let stoppedEarly = false;
        fakeConnection({ status, contentType, retryAfter: "10", write: response => {
            response.write(data);
            stoppedEarly = response.destroyed;
        } });
        const onEvent = vi.fn();
        const reply = await createPinnedModelTransport(async () => [{ address: "8.8.8.8", family: 4 }])(
            "https://model.example/v1", "key-secret", { stream }, new AbortController().signal, undefined, undefined, { onHeaders() {}, onEvent });
        expect(reply).toMatchObject({ status, retryAfter: "10", state: "over-limit", body: data.subarray(0, MAX_MODEL_RESPONSE_BYTES) });
        expect(reply.body.buffer).not.toBe(data.buffer);
        expect(reply).not.toHaveProperty("eventStream");
        expect(onEvent).not.toHaveBeenCalled();
        expect(stoppedEarly).toBe(true);
    });
    it("rejects a malformed SSE event without losing later valid data in the same response", async () => {
        const onEvent = vi.fn();
        const event = { choices: [{ delta: { content: "雨" }, finish_reason: "stop" }] };
        fakeConnection({ contentType: "text/event-stream", body: `data: bad-json\n\ndata: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n` });
        const reply = await createPinnedModelTransport(async () => [{ address: "8.8.8.8", family: 4 }])("https://model.example/v1", "key-secret", { stream: true },
            new AbortController().signal, undefined, undefined, { onHeaders() {}, onEvent });
        expect(reply).toMatchObject({ state: "complete", eventStream: { malformed: true } });
        expect(onEvent).toHaveBeenCalledExactlyOnceWith(event);
    });
});
