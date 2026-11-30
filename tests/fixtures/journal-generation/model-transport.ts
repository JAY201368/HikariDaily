import { MAX_MODEL_RESPONSE_BYTES, type PinnedModelResponse } from '../../../src/server/workspace/transport';

export function pinnedReply(value: unknown, options: Partial<Omit<PinnedModelResponse, 'body'>> = {}): PinnedModelResponse {
    const bytes = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
    return {
        status: 200, retryAfter: undefined,
        state: bytes.length > MAX_MODEL_RESPONSE_BYTES ? 'over-limit' : 'complete',
        ...options,
        body: bytes.subarray(0, MAX_MODEL_RESPONSE_BYTES),
    };
}
