/**
 * 文件作用：定义 V3 续跑的运行身份、进度、计量与单元检查点契约，并提供内存适配器。
 *
 * 模块调用关系：
 * - 上游调用方：v3/engine 按接口读写，store/v3-checkpoints 实现持久化，generation/contracts 校验审核进度。
 * - 下游依赖：v3/contracts 提供单元和编辑计划模式，journal/store/contracts 与 domain/schemas/primitives 提供摘要及校验基础。
 */
import { z } from 'zod';
import { InstantSchema, LocalDateSchema } from '../../../../domain/schemas/primitives';
import { digest } from '../../store/contracts';
import { EditorialPlanV3Schema, FrontPageDispatchSchema, GenreColumnSchema, JOURNAL_V3_PROTOCOL } from './contracts';

const count = z.number().int().nonnegative();
const token = count.nullable();
export const V3IdentitySchema = z.strictObject({
    jobId: z.uuid(), placeId: z.string().min(1), localDate: LocalDateSchema, generationVersion: count.positive(),
    evidenceId: z.string().min(1), configVersion: count.positive(), knowledgeDigest: z.string().length(64), protocolVersion: z.literal(JOURNAL_V3_PROTOCOL),
});
export type V3Identity = z.infer<typeof V3IdentitySchema>;
export const V3CloseStatusSchema = z.enum(['failed', 'superseded']);
export const V3UsageSchema = z.strictObject({calls: count, unknownUsageCalls: count, inputTokens: token, cachedInputTokens: token, outputTokens: token, providerMs: count});
export const V3ProgressSchema = z.strictObject({
    status: z.enum(['running', 'assembled', ...V3CloseStatusSchema.options]), technicalRetriesUsed: count.max(3), retryNotBeforeAt: InstantSchema.nullable(), usage: V3UsageSchema,
});
export type V3Usage = z.infer<typeof V3UsageSchema>;
export type V3Progress = z.infer<typeof V3ProgressSchema>;
export const V3ItemSchema = z.discriminatedUnion('key', [
    z.strictObject({key: z.literal('director'), attempts: count.max(3), issues: z.array(z.string()), plan: EditorialPlanV3Schema.nullable(), scopeDigest: z.string().length(64)}),
    z.strictObject({key: z.enum(['unit:front-page','unit:landscape','unit:portrait','unit:street']), attempts: count.max(3),
        state: z.enum(['PENDING','DRAFT','CORRECTION','VERIFIED','FAILED']), draft: z.union([FrontPageDispatchSchema, GenreColumnSchema]).nullable(),
        issues: z.array(z.string()), revision: z.string().max(8000).nullable()}),
    z.strictObject({key: z.literal('chief-editor'), state: z.enum(['VERIFIED','FAILED','CORRECTION']),
        envelopeIssues: z.array(z.string()).max(8).optional(), repairReserved: z.literal(true).optional()}),
]);
export type V3Item = z.infer<typeof V3ItemSchema>;
export type V3Unit = Extract<V3Item, {draft: unknown}>;
export type V3Checkpoint = {runId: string; deadlineAt: string; progress: V3Progress; items: Partial<Record<V3Item['key'], V3Item>>};
export interface V3CheckpointStore {
    open(identity: V3Identity, proposedRunId: string, deadlineAt: string): Promise<V3Checkpoint>;
    /** Execute a synchronous read/modify/write under the bound lease, authority and run lock. */
    change<T>(runId: string, update: (snapshot: V3Checkpoint) => T): Promise<T>;
    close(runId: string, status: 'failed' | 'superseded'): Promise<void>;
}
export function initialProgress(): V3Progress {
    return {status: 'running', technicalRetriesUsed: 0, retryNotBeforeAt: null,
        usage: {calls: 0, unknownUsageCalls: 0, inputTokens: null, cachedInputTokens: null, outputTokens: null, providerMs: 0}};
}
/** Offline/test adapter, share one instance across claims to simulate a process restart. */
export class MemoryV3CheckpointStore implements V3CheckpointStore {
    private readonly runs = new Map<string, V3Checkpoint>();
    private readonly ids = new Map<string, string>();
    constructor(private readonly now: () => number = Date.now) {}

    async open(identity: V3Identity, proposedRunId: string, deadlineAt: string) {
        const identityKey = digest(V3IdentitySchema.parse(identity));
        const existing = this.ids.get(identityKey);
        if (existing && this.runs.get(existing)!.progress.status !== 'superseded') return structuredClone(this.runs.get(existing)!);
        if (this.runs.has(proposedRunId)) throw Error('JOURNAL_V3_DUPLICATE_RUN');
        const run = {runId: proposedRunId, deadlineAt, progress: initialProgress(), items: {}};
        this.runs.set(proposedRunId, run);
        this.ids.set(identityKey, proposedRunId);
        return structuredClone(run);
    }
    async change<T>(runId: string, update: (snapshot: V3Checkpoint) => T) {
        const original = this.runs.get(runId);
        if (!original) throw Error('JOURNAL_V3_CHECKPOINT_LOST');
        if (this.now() >= Date.parse(original.deadlineAt)) throw Error('JOURNAL_V3_DEADLINE');
        if (original.progress.status !== 'running' && original.progress.status !== 'assembled') throw Error('JOURNAL_V3_RUN_CLOSED');
        const next = structuredClone(original);
        const result = update(next);
        this.runs.set(runId, structuredClone(next));
        return result;
    }
    async close(runId: string, status: 'failed' | 'superseded') {
        const run = this.runs.get(runId);
        if (run && (run.progress.status === 'running' || run.progress.status === 'assembled'))
            run.progress.status = V3CloseStatusSchema.parse(status);
    }
}
