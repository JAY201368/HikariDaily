import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
vi.mock('server-only', () => ({}));
vi.mock('../../src/server/workspace/db', () => {
    const query = vi.fn(async () => ({ rows: [{ version: 3, enabled: true, configured: true, profile: {
        id: '48d5eb0c-cb15-465c-9a16-499b73277fd5', name: 'mock', revision: 1, provider: 'codex-subscription', model: 'gpt-6-luna', credential: null,
        settings: { settingsVersion: 1, timeoutMs: 600000, effort: 'max', runtimeRef: 'mock' },
    } }] }));
    return { query, transaction: async (work: (client: { query: typeof query }) => unknown) => work({ query }) };
});
import { createSiteModelService, SITE_MODEL_BUDGET, type StructuredRequest } from '../../src/server/journal/model';
import { JOURNAL_GENERATION_BUDGET } from '../../src/server/journal/generation/contracts';
import type { CodexAdapter } from '../../src/server/journal/model/codex';

const outputSchema = z.string();
const request = (input = ''): StructuredRequest<string> => ({
    configVersion: 3, requestId: 'input-budget', purpose: 'budget-probe', promptVersion: 'test-v1',
    instructions: 'Use public evidence.', input, outputSchema,
});
const envelope = (r: StructuredRequest<string>) => JSON.stringify({ purpose: r.purpose, promptVersion: r.promptVersion, instructions: r.instructions, input: r.input, outputSchema: z.toJSONSchema(r.outputSchema) });
const exactRequest = (bytes: number) => request('x'.repeat(bytes - Buffer.byteLength(envelope(request()))));
function provider(text = '"ok"') {
    return vi.fn<CodexAdapter>(async options => {
        await options.authorize?.(() => options.signal.throwIfAborted());
        return { text, observed: { model: null, effort: null }, runtimeVersion: null,
            usage: { inputTokens: null, cachedInputTokens: null, outputTokens: null, totalTokens: null } };
    });
}
afterEach(() => vi.useRealTimers());

describe('complete UTF-8 public model input budget', () => {
    it('keeps both input budgets aligned and preserves all other limits', () => {
        expect(SITE_MODEL_BUDGET).toEqual({ timeoutMs: 180000, inputBytes: 262144, outputBytes: 262144, totalUsageLimit: null });
        expect(JOURNAL_GENERATION_BUDGET).toEqual({ calls: 3, corrections: 1, durationMs: 1800000, inputBytes: SITE_MODEL_BUDGET.inputBytes });
    });
    it.each([138057, 256 * 1024])('dispatches a complete %i-byte envelope through the normal entry', async bytes => {
        const codex = provider(), r = exactRequest(bytes);
        expect(Buffer.byteLength(envelope(r))).toBe(bytes);
        const result = await createSiteModelService({ codex })(r);
        expect(result.output).toBe('ok');
        expect(codex).toHaveBeenCalledTimes(1);
        expect(Buffer.byteLength(codex.mock.calls[0][0].prompt)).toBe(bytes);
        expect(result.usage.totalTokens).toBeNull();
    });
    it('rejects one byte over the complete envelope limit before provider dispatch', async () => {
        const codex = provider(), r = exactRequest(SITE_MODEL_BUDGET.inputBytes + 1);
        expect(Buffer.byteLength(envelope(r))).toBe(SITE_MODEL_BUDGET.inputBytes + 1);
        await expect(createSiteModelService({ codex })(r)).rejects.toMatchObject({ code: 'SITE_MODEL_BUDGET_EXCEEDED', execution: undefined });
        expect(codex).not.toHaveBeenCalled();
    });
    it('counts multibyte evidence and instructions as UTF-8 instead of character length', async () => {
        const codex = provider(), r = request('光'.repeat(90000));
        r.instructions = '公开摄影证据。';
        expect(envelope(r).length).toBeLessThan(SITE_MODEL_BUDGET.inputBytes);
        expect(Buffer.byteLength(envelope(r))).toBeGreaterThan(SITE_MODEL_BUDGET.inputBytes);
        await expect(createSiteModelService({ codex })(r)).rejects.toMatchObject({ code: 'SITE_MODEL_BUDGET_EXCEEDED', execution: undefined });
        expect(codex).not.toHaveBeenCalled();
    });
    it('includes schema and trusted instructions in the limit', async () => {
        const codex = provider(), r = request('x'.repeat(SITE_MODEL_BUDGET.inputBytes - 3));
        expect(Buffer.byteLength(JSON.stringify(r.input))).toBeLessThan(SITE_MODEL_BUDGET.inputBytes);
        expect(Buffer.byteLength(envelope(r))).toBeGreaterThan(SITE_MODEL_BUDGET.inputBytes);
        await expect(createSiteModelService({ codex })(r)).rejects.toMatchObject({ code: 'SITE_MODEL_BUDGET_EXCEEDED' });
        expect(codex).not.toHaveBeenCalled();
    });
    it('preserves the output boundary and safe unknown usage on rejection', async () => {
        const accepted = provider(JSON.stringify('x'.repeat(SITE_MODEL_BUDGET.outputBytes - 2)));
        expect((await createSiteModelService({ codex: accepted })(request())).output.length).toBe(SITE_MODEL_BUDGET.outputBytes - 2);
        const rejected = provider(JSON.stringify('x'.repeat(SITE_MODEL_BUDGET.outputBytes - 1)));
        await expect(createSiteModelService({ codex: rejected })(request())).rejects.toMatchObject({ code: 'SITE_MODEL_OUTPUT_LIMIT', execution: { usage: { totalTokens: null } } });
        expect(rejected).toHaveBeenCalledTimes(1);
    });
    it('retains configured 600-second timeout and earlier caller deadline', async () => {
        vi.useFakeTimers();
        const codex = vi.fn<CodexAdapter>(() => new Promise(() => {}));
        const service = createSiteModelService({ codex });
        const timed = expect(service(request())).rejects.toMatchObject({ code: 'SITE_MODEL_TIMEOUT', execution: { receipt: { dispatchState: 'not-dispatched', providerDurationMs: null } } });
        await vi.advanceTimersByTimeAsync(600000);
        await timed;
        const earlier = expect(service({ ...request(), deadline: Date.now() + 1000 })).rejects.toMatchObject({ code: 'SITE_MODEL_TIMEOUT' });
        await vi.advanceTimersByTimeAsync(1000);
        await earlier;
        expect(codex).toHaveBeenCalledTimes(2);
    });
});
