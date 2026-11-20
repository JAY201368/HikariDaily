import 'server-only';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { callSiteModel, SITE_MODEL_BUDGET, SiteModelError, type SiteModelErrorCode, type SiteModelExecution,
    type SiteModelRequest } from '../../model';
import { assertPublicJson } from '../../store/contracts';
import { decodeJournalObject } from './parse';
import type { BlockIssue } from './wire';
import type { DispatchOutcome, DispatchRecord, OriginalReceipt } from './run-progress';

export type BlockCall = {
    request: SiteModelRequest;
    dispatch: DispatchRecord;
    authorize: (client?: PoolClient) => Promise<void>;
};

type ExecutionResult = {
    execution: SiteModelExecution | null;
    original: OriginalReceipt | null;
};
export type BlockCallResult = ExecutionResult & (
    {status: 'response'; payload: string} |
    {status: 'content-failure' | 'transient' | 'terminal'; code: SiteModelErrorCode}
);
export type BlockCallExecutor = (call: BlockCall) => Promise<BlockCallResult>;

const contentErrors = new Set<SiteModelErrorCode>([
    'SITE_MODEL_INVALID_JSON', 'SITE_MODEL_OUTPUT_TRUNCATED', 'SITE_MODEL_OUTPUT_LIMIT',
]);

const hash = (value: Uint8Array | string) => createHash('sha256').update(value).digest('hex');

export function safeParseIssue(issue: BlockIssue): BlockIssue {
    if (!['duplicate-json-key', 'unexpected-write-key'].includes(issue.code) || !issue.fieldPath.length) return issue;
    // Duplicate keys can hide earlier provider fields from the gateway's
    // decoded value. The diagnostic must not echo those field names.
    return {code: issue.code, fieldPath: [], received: {pathDigest: hash(JSON.stringify(issue.fieldPath))}};
}

export function safeReplayPayload(payload: string): string | null {
    const {decoded} = decodeJournalObject(payload);
    if (!decoded || decoded.duplicates.length) return null;
    try {
        assertPublicJson(payload);
        assertPublicJson(decoded.value);
        return payload;
    } catch {
        return null;
    }
}

/** Adapter for the actual provider. Raw HTTP bodies and ambiguous or invalid
 * model text may contain credentials, so failure originals retain fingerprints. */
export function siteBlockCallExecutor(authorize: (client: PoolClient, dispatch: DispatchRecord) => Promise<void>): BlockCallExecutor {
    return async call => {
        let original: OriginalReceipt | null = null;
        try {
            const {payload, writeScope, ...execution} = await callSiteModel({
                ...call.request,
                async authorize(client) {
                    await authorize(client, call.dispatch);
                    await call.authorize(client);
                },
                onOriginal(value) {
                    original = {source: value.source, sha256: hash(value.bytes), bytes: value.bytes.length, complete: value.complete};
                },
            });
            if (writeScope.operation !== call.request.operation ||
                JSON.stringify(writeScope.allowedWriteKeys) !== JSON.stringify(call.request.allowedWriteKeys))
                return {status: 'terminal', code: 'SITE_MODEL_INVALID_RESPONSE', execution, original};
            return {status: 'response', payload, execution, original};
        } catch (error) {
            if (!(error instanceof SiteModelError)) throw error;
            const status = contentErrors.has(error.code) ? 'content-failure'
                : error.retryClass === 'transport' ? 'transient' : 'terminal';
            return {status, code: error.code, execution: error.execution ?? null, original};
        }
    };
}

export function settleBlockCall(result: BlockCallResult, call: BlockCall, authorizedAtMs: number | null, settledAtMs: number): DispatchOutcome {
    const {execution} = result;
    const response = result.status === 'response' ? result.payload : null;
    const bytes = response === null ? 0 : Buffer.byteLength(response);
    const receipt = execution?.receipt;
    const request = call.request;
    if (execution && (execution.configVersion !== request.configVersion || execution.requestId !== request.requestId ||
        execution.purpose !== request.purpose || execution.promptVersion !== request.promptVersion ||
        receipt && (receipt.requestId !== request.requestId || receipt.generationRunId !== request.generationRunId ||
        receipt.configVersion !== request.configVersion || receipt.operation !== request.operation)))
        throw new Error('block-execution-identity');
    if (response !== null && (authorizedAtMs === null || receipt?.dispatchState === 'not-dispatched')) throw new Error('block-dispatch-not-authorized');
    if (receipt?.dispatchState && receipt.dispatchState !== 'not-dispatched' && authorizedAtMs === null)
        throw new Error('block-dispatch-not-authorized');
    const tooLarge = bytes > SITE_MODEL_BUDGET.outputBytes;
    const dispatchState = receipt?.dispatchState ?? (authorizedAtMs === null ? 'not-dispatched'
        : response === null ? 'possibly-dispatched' : 'dispatched');
    return {dispatchId: call.dispatch.dispatchId, status: tooLarge ? 'content-failure' : result.status,
        code: tooLarge ? 'SITE_MODEL_OUTPUT_LIMIT' : result.status === 'response' ? null : result.code,
        dispatchState, authorizedAtMs, settledAtMs, execution, retryAfterMs: receipt?.retryAfterAt ? Date.parse(receipt.retryAfterAt) : null,
        original: result.original ?? (response === null ? null : {source: 'payload', sha256: hash(response), bytes, complete: !tooLarge}),
        payload: response === null || tooLarge ? null : safeReplayPayload(response)};
}

export type BlockExecutionClock = {now: () => number; wait: (ms: number, signal: AbortSignal) => Promise<void>};

export function realBlockExecutionClock(): BlockExecutionClock {
    const start = Date.now(), offset = performance.now();
    return {
        now: () => start + Math.floor(performance.now() - offset),
        async wait(ms, signal) {
            const {setTimeout} = await import('node:timers/promises');
            await setTimeout(ms, undefined, {signal});
        },
    };
}
