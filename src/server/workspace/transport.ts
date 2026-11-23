import "server-only";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { pinEndpoint, type Resolver } from "./endpoint";
import { WorkspaceError } from "./errors";
function canonicalPeer(value: string | undefined): string | undefined {
    if (!value)
        return undefined;
    const address = value.replace(/^::ffff:/i, "");
    if (isIP(address) === 6)
        return new URL(`https://[${address}]/`).hostname;
    return address;
}
export const MAX_MODEL_RESPONSE_BYTES = 256 * 1024;
/** Authorize and synchronously dispatch under the caller's owner transaction; never await the response here. */
export type DispatchAuthorizer = (dispatch: () => void) => Promise<void>;
export type ModelTransport = (endpoint: string, key: string, body: unknown, signal: AbortSignal, authorizeDispatch?: DispatchAuthorizer) => Promise<unknown>;
export type PinnedModelResponse = {
    status: number;
    retryAfter: string | undefined;
    body: Buffer;
    state: "complete" | "incomplete" | "over-limit" | "headers-only";
    eventStream?: { malformed: boolean };
};
type PinnedModelStreamObserver = { onHeaders: () => void; onEvent: (value: unknown) => void };
export type PinnedModelTransport = (endpoint: string, key: string, body: unknown, signal: AbortSignal,
    authorizeDispatch?: DispatchAuthorizer, receive?: (response: PinnedModelResponse) => void,
    streamObserver?: PinnedModelStreamObserver) => Promise<PinnedModelResponse>;

function eventStreamReader(onEvent: ((value: unknown) => void) | undefined) {
    // Decode completed lines so an invalid byte in a later event cannot erase earlier events in the same chunk.
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    const lineParts: Buffer[] = [];
    const data: string[] = [];
    let afterCR = false, firstLine = true, done = false, malformed = false;
    function handleLine() {
        let line: string;
        try { line = decoder.decode(Buffer.concat(lineParts)); }
        catch { malformed = true; return; }
        if (firstLine) line = line.replace(/^\uFEFF/, "");
        firstLine = false;
        if (line === "" && data.length) {
            const event = data.join("\n");
            data.length = 0;
            if (event === "[DONE]") { done = true; return; }
            let value: unknown;
            try { value = JSON.parse(event); }
            catch { malformed = true; return; }
            onEvent?.(value);
        } else if (line === "data" || line.startsWith("data:")) {
            const value = line.slice(5);
            data.push(value.startsWith(" ") ? value.slice(1) : value);
        }
    }
    return {
        get done() { return done; },
        get malformed() { return malformed; },
        read(chunk: Buffer) {
            let start = 0;
            for (let i = 0; i < chunk.length && !done; i++) {
                const byte = chunk[i];
                if (afterCR && byte === 10) {
                    afterCR = false;
                    start = i + 1;
                    continue;
                }
                afterCR = byte === 13;
                if (afterCR || byte === 10) {
                    if (i > start) lineParts.push(chunk.subarray(start, i));
                    handleLine();
                    lineParts.length = 0;
                    start = i + 1;
                }
            }
            if (!done && start < chunk.length) lineParts.push(chunk.subarray(start));
        },
    };
}
const transportFailure = () => new WorkspaceError("MODEL_UNAVAILABLE", 502, "模型调用失败，请检查配置或稍后重试");
export function modelHttpError(status: number): WorkspaceError {
    if (status === 401 || status === 403)
        return new WorkspaceError("MODEL_AUTH_FAILED", 422, "模型凭证无效或无访问权限，请更新配置");
    if (status === 402)
        return new WorkspaceError("MODEL_QUOTA_EXCEEDED", 429, "模型账户额度不足，请检查服务商账户");
    if (status === 429)
        return new WorkspaceError("MODEL_RATE_LIMITED", 429, "模型服务调用受限，请稍后重试或检查额度");
    if (status >= 300 && status < 400)
        return new WorkspaceError("MODEL_REDIRECT_REJECTED", 422, "模型端点返回重定向，请填写最终 HTTPS 地址");
    if (status === 400 || status === 404 || status === 405 || status === 422)
        return new WorkspaceError("MODEL_REQUEST_REJECTED", 422, "模型端点、模型名或请求能力不兼容，请检查配置");
    return transportFailure();
}
/** Resolves once, validates every answer and verifies TLS and its pinned peer before sending the Key. */
export function createPinnedModelTransport(resolver?: Resolver, readErrorResponses = true): PinnedModelTransport {
    return async (endpoint, key, body, signal, authorizeDispatch, receive, streamObserver) => {
        const pinned = await pinEndpoint(endpoint, resolver);
        signal.throwIfAborted();
        const streamRequested = body !== null && typeof body === "object" && "stream" in body && body.stream === true;
        return new Promise((resolve, reject) => {
            const selected = pinned.addresses[0];
            const lookup: LookupFunction = (_host, options, callback) => {
                if (typeof options === "object" && options.all)
                    callback(null, [selected]);
                else
                    callback(null, selected.address, selected.family);
            };
            const bytes = Buffer.from(JSON.stringify(body));
            const request = https.request(pinned.url, {
                method: "POST", agent: false, lookup, family: selected.family, rejectUnauthorized: true,
                signal, headers: { "Content-Type": "application/json", "Content-Length": bytes.length, Authorization: `Bearer ${key}`,
                    ...(streamRequested && { Accept: "text/event-stream" }) },
            });
            const report = (reply: PinnedModelResponse) => {
                resolve(reply);
                try { receive?.(reply); }
                catch { /* Preserve the bounded response even if its trusted observer fails. */ }
            };
            request.on("socket", socket => {
                socket.once("secureConnect", () => {
                    // Socket address is commonly represented as IPv4-mapped IPv6 by Node.
                    const peer = canonicalPeer(socket.remoteAddress);
                    if (peer !== canonicalPeer(selected.address)) {
                        request.destroy(transportFailure());
                        return;
                    }
                    const dispatch = () => {
                        // The callback may have waited for a database lock after TLS completed.
                        signal.throwIfAborted();
                        request.end(bytes);
                    };
                    // HTTP headers remain buffered until end; DNS/TLS never hold the owner lock.
                    void (async () => {
                        if (authorizeDispatch)
                            await authorizeDispatch(dispatch);
                        else
                            dispatch();
                    })().catch(error => {
                        reject(error);
                        request.destroy();
                    });
                });
            });
            request.on("response", response => {
                const status = response.statusCode ?? 500;
                const retryAfter = response.headers?.["retry-after"];
                streamObserver?.onHeaders();
                if (status >= 300 && status < 400 || (!readErrorResponses && (status < 200 || status >= 300))) {
                    report({ status, retryAfter, body: Buffer.alloc(0), state: "headers-only" });
                    response.destroy();
                    request.destroy();
                    return;
                }
                let size = 0;
                let settled = false;
                const chunks: Buffer[] = [];
                const mediaType = response.headers?.["content-type"]?.split(";", 1)[0].trim().toLowerCase();
                const reader = streamRequested && status >= 200 && status < 300 && mediaType === "text/event-stream"
                    ? eventStreamReader(streamObserver?.onEvent) : null;
                const finish = (state: PinnedModelResponse["state"]) => {
                    if (settled) return;
                    settled = true;
                    signal.removeEventListener("abort", incomplete);
                    report({ status, retryAfter, state, body: Buffer.concat(chunks, size),
                        ...(reader && { eventStream: { malformed: reader.malformed } }) });
                };
                const incomplete = () => finish("incomplete");
                response.on("data", (chunk: Buffer) => {
                    if (settled) return;
                    const available = MAX_MODEL_RESPONSE_BYTES - size;
                    const bounded = chunk.length <= available ? chunk : chunk.subarray(0, available);
                    chunks.push(bounded);
                    size += bounded.length;
                    reader?.read(bounded);
                    if (chunk.length > available || reader?.done) {
                        finish(chunk.length > available ? "over-limit" : "complete");
                        response.destroy();
                    }
                });
                response.on("error", incomplete);
                response.on("close", incomplete);
                response.on("end", () => finish(reader || response.complete === false ? "incomplete" : "complete"));
                signal.addEventListener("abort", incomplete, { once: true });
                if (signal.aborted) incomplete();
            });
            request.on("error", () => reject(transportFailure()));
        });
    };
}
export function createModelTransport(resolver?: Resolver): ModelTransport {
    const transport = createPinnedModelTransport(resolver, false);
    return async (...args) => {
        const { status, state, body } = await transport(...args);
        if (status < 200 || status >= 300) throw modelHttpError(status);
        if (state !== "complete") throw transportFailure();
        try { return JSON.parse(body.toString("utf8")); }
        catch { throw transportFailure(); }
    };
}
export const modelTransport = createModelTransport();
