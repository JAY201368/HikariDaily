import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { createStreamingCompletion, interpretCompletion } from "../../src/server/journal/model/http";
import { SITE_MODEL_BUDGET } from "../../src/server/journal/model/profile-settings";
import type { PinnedModelResponse } from "../../src/server/workspace/transport";

const reply: PinnedModelResponse = {
    status: 200, retryAfter: undefined, state: "complete", body: Buffer.alloc(0), eventStream: { malformed: false },
};
const delta = (content: string, role?: string | null, finish_reason?: string) => ({
    choices: [{ index: 0, delta: { content, role }, finish_reason }],
});

describe("site SSE completion assembler", () => {
    it("accepts assistant, absent and null delta roles", () => {
        const stream = createStreamingCompletion();
        expect(stream.receive(delta('{"answer":"', "assistant"))).toBe(true);
        expect(stream.receive(delta("雨", null))).toBe(true);
        expect(stream.receive(delta('街"}', undefined, "stop"))).toBe(true);
        expect(interpretCompletion(reply, 0, stream)).toMatchObject({
            text: '{"answer":"雨街"}', code: null, metadata: { finishReason: "stop" },
        });
    });

    it.each(["tool", "user", 0])("rejects non-assistant role %s", role => {
        const stream = createStreamingCompletion();
        stream.receive({ choices: [{ delta: { content: "{}", role } }] });
        expect(interpretCompletion(reply, 0, stream)).toMatchObject({ text: null, code: "SITE_MODEL_INVALID_RESPONSE" });
    });

    it("assembles exact-limit UTF-8 across surrogate halves and empty deltas", () => {
        const stream = createStreamingCompletion();
        const start = '{"answer":"' + "雨".repeat(80_000);
        const end = '"}';
        const padding = "x".repeat(SITE_MODEL_BUDGET.outputBytes - Buffer.byteLength(start + end) - 4);
        const expected = start + padding + "🌦" + end;
        stream.receive(delta(start));
        stream.receive(delta(padding + "\ud83c", null));
        stream.receive(delta("", null));
        stream.receive(delta("\udf26" + end, null, "stop"));
        expect(Buffer.byteLength(expected)).toBe(SITE_MODEL_BUDGET.outputBytes);
        expect(interpretCompletion(reply, 0, stream)).toMatchObject({ text: expected, code: null });
        expect(stream.overLimit).toBe(false);
    });

    it("rejects cumulative UTF-8 bytes and retains metadata already received", () => {
        const stream = createStreamingCompletion();
        const prefix = "雨".repeat(80_000);
        stream.receive(delta(prefix));
        stream.receive(delta("x".repeat(SITE_MODEL_BUDGET.outputBytes - Buffer.byteLength(prefix) - 2)));
        stream.receive({ ...delta("街", null, "length"), model: "fixture-model", reasoning_effort: "none",
            usage: { prompt_tokens: 70, prompt_tokens_details: { cached_tokens: 8 } } });
        expect(stream.overLimit).toBe(true);
        expect(stream.receive({ usage: { completion_tokens: 123, total_tokens: 193 } })).toBe(false);
        expect(interpretCompletion(reply, 0, stream)).toMatchObject({
            text: null, code: "SITE_MODEL_OUTPUT_LIMIT", metadata: {
                observed: { model: "fixture-model", effort: "none" }, finishReason: "length",
                usage: { inputTokens: 70, cachedInputTokens: 8, outputTokens: null, totalTokens: null },
            },
        });
    });

    it("maps bounded transport failure without replacing its prior SSE metadata", () => {
        const stream = createStreamingCompletion();
        stream.receive({ ...delta("{}", null, "stop"), usage: { prompt_tokens: 6 } });
        expect(interpretCompletion({ ...reply, state: "over-limit" }, 0, stream)).toMatchObject({
            text: null, code: "SITE_MODEL_OUTPUT_LIMIT", metadata: {
                finishReason: "stop", usage: { inputTokens: 6, cachedInputTokens: null, outputTokens: null, totalTokens: null },
            },
        });
    });
});
