/**
 * 文件作用：统一日刊生成尝试的阶段、故障和目标变化诊断，并将事件追加到尝试记录。
 *
 * 模块调用关系：
 * - 上游调用方：日刊生成、调度与存储模块，以及 scripts/journal-worker.ts。
 * - 下游依赖：store/contracts 校验公开数据，model/errors 识别站点模型错误，domain/schemas/primitives 提供基础约束。
 */
import 'server-only';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { InstantSchema } from '../../../domain/schemas/primitives';
import { JournalStoreError, parsePublic, type GenerationVersions } from './contracts';
import { SiteModelReceiptSchema } from '../model/errors';

const phases = ['analysis', 'analysis-correction', 'editorial', 'editorial-correction'] as const;
export const targetDimensions = [
    'date', 'place-inactive', 'day-missing', 'check-sequence', 'latest-evidence', 'generation-version',
    'target-identity', 'generation-evidence', 'weather-content', 'time-projection', 'site-config',
    'knowledge', 'prompt-version', 'model-versions', 'parameter-versions', 'fusion-version',
    'authority-refresh', 'target-cleared', 'missing-evidence', 'missing-check',
] as const;
export type TargetDimension = typeof targetDimensions[number];
const historicalFailures = [
    'cancelled', 'deadline-exceeded', 'budget-exceeded', 'model-unavailable', 'invalid-analysis',
    'invalid-editorial', 'semantic-check-failed', 'configuration-changed', 'knowledge-changed',
    'knowledge-unavailable', 'external-injection', 'invalid-input', 'lease-lost',
    'upstream-unavailable', 'rate-limited', 'timeout', 'invalid-output', 'validation-failed',
    'worker-error', 'lease-expired', 'authority-changed',
] as const;
const errorCodes = [
    'SITE_MODEL_NOT_CONFIGURED', 'SITE_MODEL_DISABLED', 'SITE_CONFIG_CONFLICT', 'SITE_CONFIG_CHANGED',
    'SITE_MODEL_INVALID_INPUT', 'SITE_MODEL_BUDGET_EXCEEDED', 'SITE_MODEL_TIMEOUT', 'SITE_MODEL_CANCELLED',
    'SITE_MODEL_UNAVAILABLE', 'SITE_MODEL_AUTH_FAILED', 'SITE_MODEL_QUOTA_EXCEEDED', 'SITE_MODEL_RATE_LIMITED',
    'SITE_MODEL_REDIRECT_REJECTED', 'SITE_MODEL_REQUEST_REJECTED', 'SITE_MODEL_INVALID_OUTPUT',
    'SITE_MODEL_INVALID_JSON', 'SITE_MODEL_NON_JSON_RESPONSE', 'SITE_MODEL_INVALID_RESPONSE',
    'SITE_MODEL_OUTPUT_TRUNCATED', 'SITE_MODEL_OUTPUT_LIMIT', 'SITE_MODEL_REFUSED', 'SITE_MODEL_TOOLS_REJECTED',
    'SITE_MODEL_INCOMPLETE_RESPONSE', 'SITE_MODEL_ENDPOINT_REJECTED', 'SITE_MODEL_DUPLICATE_REQUEST',
    'SITE_MODEL_RUNTIME_UNAVAILABLE', 'SITE_MODEL_ISOLATION_FAILED', 'KNOWLEDGE_CHANGED', 'LEASE_LOST',
    'TARGET_CHANGED', 'PUBLISH_CONFLICT', 'INVALID_TRANSITION', 'INVALID_PUBLIC_PAYLOAD', 'STORAGE_UNAVAILABLE',
    'ABORTED', 'WORKER_ERROR', 'external-injection', 'knowledge-unavailable', 'invalid-input',
    'JOURNAL_V3_DEADLINE', 'JOURNAL_V3_RUN_CLOSED', 'JOURNAL_V3_RUN_FAILED', 'JOURNAL_V3_HEADLINE_EXHAUSTED',
    'JOURNAL_V3_DIRECTOR_EXHAUSTED', 'JOURNAL_V3_REPRINT_EXHAUSTED', 'JOURNAL_V3_TECHNICAL_RETRIES_EXHAUSTED',
    'JOURNAL_V3_CHIEF_INVALID', 'JOURNAL_V3_CHIEF_ENVELOPE', 'JOURNAL_V3_CHIEF_WRITE_SCOPE', 'JOURNAL_V3_FROZEN_PLAN_CHANGED',
    'JOURNAL_V2_DEADLINE_EXCEEDED', 'JOURNAL_V2_CANCELLED', 'JOURNAL_V2_RUN_CLOSED',
    'JOURNAL_V2_CORE_SECTION_EXHAUSTED', 'JOURNAL_V2_FALLBACK_LIMIT',
    'JOURNAL_V2_TECHNICAL_RETRIES_EXHAUSTED', 'JOURNAL_V2_ANALYSIS_EXHAUSTED',
    'JOURNAL_V2_ANALYSIS_REVIEW_BLOCKED', 'JOURNAL_V2_REVIEW_ROUND_LIMIT', 'JOURNAL_V2_REVIEW_RESPONSE',
    'JOURNAL_V2_CHECKPOINT_LOST', 'JOURNAL_V2_IDENTITY', 'JOURNAL_V2_FROZEN_INPUT_CHANGED',
    'JOURNAL_V2_KNOWLEDGE_AUTHORITY', 'JOURNAL_V2_INVALID_FINAL_DRAFT',
] as const;
export const GenerationFailureCodeSchema = z.enum(errorCodes);
const failures = [...historicalFailures, ...errorCodes] as const;
const issueCode = z.enum([
    'unsafe-text', 'section-coverage', 'knowledge-scope', 'content-structure',
    'immutable-fact-risk-time-envelope', 'fusion-boundary', 'knowledge-inapplicable',
    'computation-authority-changed', 'photography-judgment-changed', 'missing-published-analysis',
    'time-projection-changed', 'analysis-structure', 'section-audit-coverage', 'section-draft', 'section-fallback',
    'section-review-proof', 'rationale-audit-coverage', 'rationale-review-proof', 'unclassified-issue',
]);
const Issue = z.strictObject({
    code: z.string().regex(/^[a-z][a-z0-9-]{0,80}$/u),
    // Only server-derived identifiers and structural slots reach this shape.
    location: z.array(z.string().regex(/^[A-Za-z0-9:_\[\].=,-]{1,160}$/u)).max(8),
});
const issues = z.array(Issue).max(80);
const dimensions = z.array(z.enum(targetDimensions)).max(targetDimensions.length);
const sha = z.string().regex(/^[a-f0-9]{64}$/u);
const integer = z.number().int().nonnegative();
const recoveryRejection = z.enum([
    'source-missing', 'source-binding', 'candidate-digest', 'analysis-missing', 'analysis-digest',
    'source-evidence', 'computation-inputs', 'unauthored', 'current-validation', 'current-applicability',
    'site-config', 'knowledge', 'date', 'weather-expired', 'deadline-expired',
]);
export type RecoveryRejection = z.infer<typeof recoveryRejection>;
const call = { phase: z.enum(phases), call: z.number().int().min(1).max(3), purpose: z.enum(['journal-analysis', 'journal-editorial']) };
const usage = z.strictObject({ inputTokens: integer.nullable(), outputTokens: integer.nullable(), totalTokens: integer.nullable() });
const provider = z.enum(['codex-subscription', 'openai-compatible']);
const Event = z.discriminatedUnion('step', [
    z.strictObject({ step: z.enum(['claimed', 'generating', 'validating', 'publication-started']) }),
    z.strictObject({ step: z.literal('check-completed'), evidenceId: sha, checkSequence: integer }),
    z.strictObject({ step: z.literal('call-prepared'), ...call, inputBytes: integer, generationDeadline: InstantSchema }),
    z.strictObject({ step: z.literal('call-budget'), ...call, provider, deadline: InstantSchema }),
    z.strictObject({ step: z.literal('call-returned'), ...call, provider: provider.nullable(), durationMs: z.number().nonnegative(), usage: usage.nullable(), receipt: SiteModelReceiptSchema.optional() }),
    z.strictObject({ step: z.literal('call-failed'), ...call, provider: provider.nullable(), durationMs: z.number().nonnegative(), usage: usage.nullable(), code: z.enum(errorCodes), receipt: SiteModelReceiptSchema.optional() }),
    z.strictObject({ step: z.literal('v3-call-failed'), stage: z.enum(['director', 'authoring', 'chief-editor', 'assembly']),
        purpose: z.enum(['v3-director', 'v3-author', 'v3-polish-repair', 'v3-chief-editor']),
        dispatchState: z.enum(['dispatched', 'not-dispatched', 'unknown']), code: GenerationFailureCodeSchema,
        retryClass: z.enum(['transport', 'format', 'none']).nullable(), retrying: z.boolean(), durationMs: z.number().nonnegative().nullable() }),
    z.strictObject({ step: z.literal('dispatch-rejected'), ...call, code: z.enum(errorCodes), dimensions }),
    z.strictObject({ step: z.enum(['analysis-checked', 'editorial-checked', 'semantics-checked']), call: integer, passed: z.boolean(), issues }),
    z.strictObject({ step: z.literal('correction-started'), phase: z.enum(['analysis-correction', 'editorial-correction']), afterCall: integer }),
    z.strictObject({ step: z.literal('generation-failed'), reason: z.enum(failures), causeCode: GenerationFailureCodeSchema.optional() }),
    z.strictObject({ step: z.literal('audit-saved'), auditDigest: sha }),
    z.strictObject({ step: z.literal('candidate-saved'), candidateDigest: sha, auditDigest: sha.nullable() }),
    z.strictObject({ step: z.literal('candidate-validated'), candidateDigest: sha, passed: z.boolean() }),
    z.strictObject({ step: z.literal('candidate-recovery-rejected'), sourceFence: integer.nullable(), reason: recoveryRejection, issues }),
    z.strictObject({ step: z.literal('candidate-recovered'), sourceJobId: z.uuid(), sourceFence: integer, sourceCandidateDigest: sha, sourceAnalysisDigest: sha, candidateDigest: sha, auditDigest: sha, checkSequence: integer, evidenceId: sha }),
    z.strictObject({ step: z.literal('applicability-checked'), passed: z.boolean(), issues }),
    z.strictObject({ step: z.literal('target-changed'), dimensions }),
    z.strictObject({ step: z.literal('publication-rejected'), code: z.enum(errorCodes), dimensions, issues }),
    z.strictObject({ step: z.literal('published'), candidateDigest: sha, editionId: z.uuid(), edition: integer }),
    z.strictObject({ step: z.literal('attempt-finished'), outcome: z.enum(['completed', 'published', 'failed', 'retry_wait', 'lease_expired', 'superseded', 'restored']), reason: z.enum(failures).nullable(), dimensions }),
]);
export type DiagnosticEvent = z.infer<typeof Event>;
export const AttemptDiagnostics = z.array(z.strictObject({ at: InstantSchema, event: Event })).max(64);

export function diagnosticFailure(reason: unknown) {
    const parsed = z.enum(failures).safeParse(reason);
    return parsed.success ? parsed.data : null;
}

export function diagnosticCode(error: unknown) {
    const code = (error as { code?: unknown } | null)?.code ?? (error instanceof Error ? error.message : null);
    const parsed = GenerationFailureCodeSchema.safeParse(code === 'JOURNAL_V2_DEADLINE' ? 'JOURNAL_V2_DEADLINE_EXCEEDED' : code);
    return parsed.success ? parsed.data : 'WORKER_ERROR' as const;
}

export function diagnosticIssues(values: readonly string[], known: ReadonlySet<string> = new Set()) {
    const unique = new Map<string, z.infer<typeof Issue>>();
    for (const value of values) {
        const separator = value.indexOf(':');
        const parsed = issueCode.safeParse(separator < 0 ? value : value.slice(0, separator));
        const code = parsed.success ? parsed.data : 'unclassified-issue';
        const location = parsed.success && separator >= 0 ? value.slice(separator + 1).split('/').slice(0, 8).map(part => {
            const variant = part.match(/^(.*):(short|full)$/u);
            if ((known.has(part) || variant && known.has(variant[1])) && /^[A-Za-z0-9:_\[\].-]{1,160}$/u.test(part))
                return part;
            return 'unresolved';
        }) : [];
        unique.set(JSON.stringify([code, location]), { code, location });
        if (unique.size === 80) break;
    }
    return [...unique.values()];
}

export class JournalTargetChangedError extends JournalStoreError {
    constructor(readonly dimensions: TargetDimension[]) { super('TARGET_CHANGED'); }
}

export function targetVersionChanges(original: GenerationVersions, current: GenerationVersions): TargetDimension[] {
    const changes: TargetDimension[] = [];
    if (original.siteConfig !== current.siteConfig) changes.push('site-config');
    if (original.knowledge !== current.knowledge) changes.push('knowledge');
    if (original.prompt !== current.prompt) changes.push('prompt-version');
    if (original.fusion !== current.fusion) changes.push('fusion-version');
    for (const [key, dimension] of [['parameters', 'parameter-versions'], ['models', 'model-versions']] as const) {
        if (Object.keys(original[key]).length !== Object.keys(current[key]).length ||
            Object.entries(original[key]).some(([name, version]) => current[key][name] !== version))
            changes.push(dimension);
    }
    return changes;
}

/** Call inside the existing transaction for state transitions. Progress also
 * allows the exact historical attempt to receive a late cancellation receipt. */
export async function appendAttemptDiagnostic(
    client: Pick<PoolClient, 'query'>,
    jobId: string,
    fence: number | string,
    event: DiagnosticEvent,
    at: Date,
) {
    const entry = { event: parsePublic(Event, event), at: at.toISOString() };
    await client.query(
        `UPDATE journal_attempts SET diagnostics=COALESCE(diagnostics,'[]'::jsonb)||$3::jsonb
         WHERE job_id=$1 AND fence=$2 AND COALESCE(jsonb_array_length(diagnostics),0)<64`,
        [jobId, fence, JSON.stringify([entry])],
    );
}
