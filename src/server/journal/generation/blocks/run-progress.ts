import type { PoolClient } from 'pg';
import type { FusionParameters } from '../../../../domain/photography/fusion';
import type { SiteModelExecution } from '../../model';
import type { AssembledEdition } from './assembly';
import type { CallEnvelope, DispatchBudget, DispatchOperation } from './budget';
import type { AcceptedBlock, BlockReceipt } from './compiler';
import type { GroupContext, RepairContext } from './context';
import type { AnalysisFactSheet, EditorialPlan } from './editorial-plan';
import type { BlockKey, BlockManifest } from './manifest';
import type { JournalReviewRequest, JournalReviewResult } from './review';
import type { ReviewProof } from './review-contract';

export const BLOCK_RUN_VERSION = 'journal-block-run-v1';
export type BlockRunHeader = {
    version: typeof BLOCK_RUN_VERSION;
    manifest: BlockManifest;
    facts: AnalysisFactSheet;
    fusionParameters: FusionParameters;
    commitReserveMs: number;
    measurementBasis: 'isolated-measurement' | 'controlled-clock' | 'calibration';
    measurementDigest: string;
};
export type DispatchRecord = {
    dispatchId: string;
    operation: DispatchOperation;
    technicalAttempt: number;
    preparedAtMs: number;
    deadlineMs: number;
    size: CallEnvelope;
    estimate: {callMs: number; providerMs: number};
    requestDigest: string;
    planDigest: string | null;
    context: {groups: GroupContext[]; contextDigest: string} | {review: JournalReviewRequest};
};
export type OriginalReceipt = {
    source: 'http-body' | 'codex-message' | 'payload';
    sha256: string;
    bytes: number;
    complete: boolean;
};
export type DispatchOutcome = {
    dispatchId: string;
    authorizedAtMs: number | null;
    settledAtMs: number;
    status: 'response' | 'content-failure' | 'transient' | 'terminal';
    code: string | null;
    dispatchState: 'not-dispatched' | 'possibly-dispatched' | 'dispatched';
    retryAfterMs: number | null;
    execution: SiteModelExecution | null;
    original: OriginalReceipt | null;
    /** Replays public, unambiguous values. Untrusted wire failures carry only a fingerprint. */
    payload: string | null;
};
export type RunProgressEvent =
    | {type: 'planned'; atMs: number; decision: unknown}
    | {type: 'editorial-plan'; atMs: number; plan: EditorialPlan}
    | {type: 'prepared'; dispatch: DispatchRecord}
    | {type: 'authorized'; dispatchId: string; atMs: number}
    | {type: 'settled'; outcome: DispatchOutcome}
    | {type: 'compiled'; dispatchId: string; atMs: number; durationMs: number; rawDigest: string; envelopeIssues: unknown; blocks: BlockReceipt[]}
    | {type: 'analysis-assembled'; atMs: number; analysisDigest: string; fusionDigest: string}
    | {type: 'reopen'; atMs: number; blockKey: BlockKey; expectedRevisionDigest: string; repair: RepairContext}
    | {type: 'rebound'; atMs: number; expectedRevisionDigest: string; accepted: AcceptedBlock}
    | {type: 'reviewed'; dispatchId: string; atMs: number; result: JournalReviewResult}
    | {type: 'assembled'; atMs: number; closure: AssembledEdition['closure']}
    | {type: 'waiting'; atMs: number; untilMs: number; dispatchIds: string[]}
    | {type: 'completed'; atMs: number; proof: ReviewProof; budget: DispatchBudget; reservations: DispatchBudget}
    | {type: 'failed'; atMs: number; code: string; detail: unknown; budget: DispatchBudget; reservations: DispatchBudget};

/** Bind writes to the supplied run. A durable implementation also fences
 * authorization and append against the lease that owns that run. */
export type BlockRunProgress = {
    start(header: BlockRunHeader): Promise<void>;
    append(runId: string, event: RunProgressEvent, client?: PoolClient): Promise<void>;
};

export function memoryBlockRunProgress(): BlockRunProgress & {read: (runId: string) => {
    header: BlockRunHeader; events: RunProgressEvent[];
} | null} {
    const runs = new Map<string, {header: BlockRunHeader; events: RunProgressEvent[]}>();
    return {
        async start(header) {
            const id = header.manifest.run.generationRunId;
            if (runs.has(id)) throw new Error('block-progress-run-exists');
            runs.set(id, {header: structuredClone(header), events: []});
        },
        async append(runId, event) {
            const record = runs.get(runId);
            if (!record) throw new Error('block-progress-run-missing');
            record.events.push(structuredClone(event));
        },
        read(runId) { return structuredClone(runs.get(runId) ?? null); },
    };
}
