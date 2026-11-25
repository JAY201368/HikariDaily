import 'server-only';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { GenreSchema } from '../../../domain/schemas';
import { InstantSchema, LocalDateSchema } from '../../../domain/schemas/primitives';
import type {
    JournalCheckpointStore, JournalV2Checkpoint, JournalV2ItemCheckpoint, JournalV2RunCheckpoint, JournalV2RunIdentity,
} from '../generation/v2/checkpoint-port';
import {
    AIAnalysisV2Schema, EditorialPlanSchema, JOURNAL_V2_LIMITS, JOURNAL_V2_PROTOCOL, JournalV2ReviewProgressSchema,
    JournalV2UsageSchema, RationaleIdSchema, RationalePayloadSchema, ReviewDiagnosticSchema, ReviewFindingSchema, SectionDraftSchema, rationaleTextLimits,
} from '../generation/v2/contracts';
import { digest, fail, parsePublic } from './contracts';

const id = z.string().min(1);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/u);
const version = z.number().int().positive();
const count = z.number().int().nonnegative();
const instant = InstantSchema.transform(value => new Date(value).toISOString());
const Identity = z.strictObject({
    jobId: z.uuid(), placeId: id, localDate: LocalDateSchema, generationVersion: version,
    evidenceId: id, configVersion: version, knowledgeDigest: id, protocolVersion: z.literal(JOURNAL_V2_PROTOCOL),
});
const Open = z.strictObject({identity: Identity, proposedRunId: z.uuid(), deadlineAt: instant});
const RunProgress = z.strictObject({
    status: z.enum(['running', 'assembled', 'completed', 'failed', 'superseded']),
    frozenAnalysis: z.strictObject({
        briefDigest: sha256, analysis: AIAnalysisV2Schema, editorialPlan: EditorialPlanSchema, stablePrefixDigest: sha256,
    }).nullable(),
    technicalRetriesUsed: count.max(JOURNAL_V2_LIMITS.technicalRetries),
    retryNotBeforeAt: instant.nullable(),
    fallbackSectionIds: z.array(id).max(JOURNAL_V2_LIMITS.fallbackSections).refine(ids => new Set(ids).size === ids.length),
    usage: JournalV2UsageSchema,
});

const GroupId = z.union([z.literal('overview'), GenreSchema, z.templateLiteral([GenreSchema, z.enum([':core', ':manual'])])]);
const ItemMeta = z.strictObject({
    state: z.enum(['PENDING', 'ACCEPTED', 'REPAIR_PENDING', 'FALLBACK_READY', 'FAILED']),
    revision: count,
    repairCount: count.max(JOURNAL_V2_LIMITS.contentRepairs),
    contentDigest: sha256.nullable(),
    issues: z.array(z.strictObject({
        code: id, fieldPath: z.array(z.union([z.string(), count])), finding: ReviewFindingSchema.nullable(),
        reviewDiagnostic: ReviewDiagnosticSchema.optional(),
    })),
    lastModel: id.nullable(),
    lastUsage: JournalV2UsageSchema.omit({calls: true, unknownUsageCalls: true}).nullable(),
});
// Migration 029 bounds the physical column at 2. Store the third attempt and
// its issues together in JSONB so reservations and CAS replay recover the same count.
const REPAIR_COLUMN_LIMIT = 2;
const StoredThirdRepair = z.strictObject({repairCount: z.literal(3), issues: ItemMeta.shape.issues});
const Item = z.union([
    ItemMeta.extend({kind: z.literal('analysis'), itemKey: z.literal('analysis'), groupId: z.null(), payload: z.null()}),
    ItemMeta.extend({kind: z.literal('analysis'), itemKey: RationaleIdSchema, groupId: z.null(), payload: RationalePayloadSchema})
        .refine(item => {
            const {min, max} = rationaleTextLimits(item.itemKey);
            return !!item.contentDigest && item.state !== 'PENDING' && item.payload.text.trim().length >= (item.revision === 0 ? 1 : min) && item.payload.text.length <= max &&
                (item.state === 'FALLBACK_READY' ? item.itemKey !== 'analysis:edition-angle' && item.repairCount === JOURNAL_V2_LIMITS.contentRepairs &&
                    item.itemKey.startsWith('analysis:goal:') === !!item.payload.opportunities : item.payload.opportunities === undefined);
        }),
    ItemMeta.extend({
        kind: z.literal('section'), itemKey: z.templateLiteral(['section:', z.string()]).refine(key => key.length > 'section:'.length),
        groupId: GroupId, payload: SectionDraftSchema.extend({knowledgeKeys: SectionDraftSchema.shape.knowledgeKeys.unwrap()}).nullable(),
    }),
    ItemMeta.extend({
        kind: z.literal('review'), itemKey: z.templateLiteral(['review:', GroupId.or(z.literal('cross-group'))]),
        groupId: GroupId.nullable(), payload: JournalV2ReviewProgressSchema,
    }),
]).refine(item => item.kind !== 'review' || item.itemKey === `review:${item.groupId ?? 'cross-group'}`);
const Mutation = z.strictObject({
    run: z.strictObject({expectedVersion: version, next: RunProgress}).optional(),
    items: z.array(z.strictObject({expectedVersion: version.nullable(), next: Item})).optional(),
});

type RunRow = {
    run_id: string; job_id: string; place_id: string; local_date: string; generation_version: string; evidence_id: string;
    config_version: number; knowledge_digest: string; protocol_version: string; deadline_at: Date; status: string; version: number;
    brief_digest: string | null; analysis_json: unknown; editorial_plan_json: unknown; stable_prefix_digest: string | null;
    technical_retries_used: number; retry_not_before_at: Date | null; fallback_section_ids: string[]; usage_summary: unknown;
};
type ItemRow = {
    item_key: string; kind: string; group_id: string | null; state: string; revision: number; version: number; repair_count: number;
    payload_json: unknown; issues_json: unknown; content_digest: string | null; last_model: string | null; last_usage: unknown;
};
type CheckpointRow = RunRow & {items: ItemRow[]};

function decodeRun(row: RunRow): JournalV2RunCheckpoint {
    const frozen = [row.brief_digest, row.analysis_json, row.editorial_plan_json, row.stable_prefix_digest];
    return {
        runId: parsePublic(z.uuid(), row.run_id),
        identity: parsePublic(Identity, {
            jobId: row.job_id, placeId: row.place_id, localDate: row.local_date, generationVersion: Number(row.generation_version),
            evidenceId: row.evidence_id, configVersion: row.config_version, knowledgeDigest: row.knowledge_digest,
            protocolVersion: row.protocol_version,
        }),
        deadlineAt: parsePublic(instant, row.deadline_at.toISOString()),
        version: parsePublic(version, row.version),
        progress: parsePublic(RunProgress, {
            status: row.status,
            frozenAnalysis: frozen.every(value => value === null) ? null : {
                briefDigest: row.brief_digest, analysis: row.analysis_json, editorialPlan: row.editorial_plan_json,
                stablePrefixDigest: row.stable_prefix_digest,
            },
            technicalRetriesUsed: row.technical_retries_used, retryNotBeforeAt: row.retry_not_before_at?.toISOString() ?? null,
            fallbackSectionIds: row.fallback_section_ids, usage: row.usage_summary,
        }),
    };
}

function decodeItem(row: ItemRow): JournalV2ItemCheckpoint {
    const overflow = row.repair_count === REPAIR_COLUMN_LIMIT && !Array.isArray(row.issues_json)
        ? parsePublic(StoredThirdRepair, row.issues_json) : null;
    return {...parsePublic(Item, {
        itemKey: row.item_key, kind: row.kind, groupId: row.group_id, state: row.state, revision: row.revision,
        repairCount: overflow?.repairCount ?? row.repair_count, payload: row.payload_json,
        issues: overflow?.issues ?? row.issues_json, contentDigest: row.content_digest,
        lastModel: row.last_model, lastUsage: row.last_usage,
    }), version: parsePublic(version, row.version)};
}

function checkpoint(row: CheckpointRow): JournalV2Checkpoint {
    return {run: decodeRun(row), items: row.items.map(decodeItem)};
}

const identityColumns = 'place_id, local_date, generation_version, evidence_id, config_version, knowledge_digest, protocol_version, job_id';
const identityArguments = '$1, $2, $3, $4, $5, $6, $7, $8';
const boundRun = `(${identityColumns}) = (${identityArguments})`;
const resumable = "status IN ('running','assembled','failed')";
const selectCheckpoint = `SELECT r.*, COALESCE((
    SELECT jsonb_agg(to_jsonb(i) ORDER BY i.item_key) FROM journal_v2_items i WHERE i.run_id=r.run_id
), '[]'::jsonb) AS items FROM journal_v2_runs r`;

type Options = {
    pool: Pool;
    identity: JournalV2RunIdentity;
    /** Verify the bound job/fence, target and authority using this transaction's client.
     * Take any day/job/config/knowledge locks here, before the checkpoint run and item locks.
     */
    assertLeaseAndAuthority: (client: PoolClient, identity: JournalV2RunIdentity) => Promise<void>;
    now?: () => number;
};

export function createPgJournalCheckpointStore({pool, identity: inputIdentity, assertLeaseAndAuthority, now = Date.now}: Options): JournalCheckpointStore {
    const identity = Object.freeze(parsePublic(Identity, inputIdentity));
    const identityValues = [identity.placeId, identity.localDate, identity.generationVersion, identity.evidenceId,
        identity.configVersion, identity.knowledgeDigest, identity.protocolVersion, identity.jobId];
    const identityDigest = digest(identity);

    // Existing journal operations take day/job and authority locks before writing artifacts.
    // Preserve that ordering here, then acquire the run lock, followed by ordered item locks.
    async function write<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            await assertLeaseAndAuthority(client, identity);
            const result = await work(client);
            await client.query('COMMIT');
            return result;
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    return {
        async open(input) {
            const proposed = parsePublic(Open, input);
            if (digest(proposed.identity) !== identityDigest) return fail('TARGET_CHANGED');
            return write(async client => {
                for (;;) {
                    const {rows: [current]} = await client.query<CheckpointRow>(
                        `${selectCheckpoint} WHERE ${boundRun} AND ${resumable}`, identityValues,
                    );
                    if (current) return checkpoint(current);
                    const {rows: [created]} = await client.query<RunRow>(`INSERT INTO journal_v2_runs
                        (${identityColumns}, run_id, deadline_at) VALUES (${identityArguments}, $9, $10)
                        ON CONFLICT (${identityColumns}) WHERE ${resumable} DO NOTHING RETURNING *`,
                        [...identityValues, proposed.proposedRunId, proposed.deadlineAt],
                    );
                    if (created) return {run: decodeRun(created), items: []};
                    // A racing insert committed. Reread the identity and its items in one snapshot.
                }
            });
        },
        async load(runId) {
            const {rows: [found]} = await pool.query<CheckpointRow>(`${selectCheckpoint} WHERE ${boundRun} AND run_id=$9`,
                [...identityValues, parsePublic(z.uuid(), runId)]);
            return found ? checkpoint(found) : null;
        },
        async compareAndSwap(inputRunId, input) {
            const runId = parsePublic(z.uuid(), inputRunId);
            const mutation = {...input};
            // The engine may explicitly omit either top-level change with undefined.
            if (mutation.run === undefined) delete mutation.run;
            if (mutation.items === undefined) delete mutation.items;
            const {run, items = []} = parsePublic(Mutation, mutation);
            const keys = items.map(change => change.next.itemKey);
            if (new Set(keys).size !== keys.length) return 'conflict';

            return write(async client => {
                const {rows: [row]} = await client.query<RunRow>(`SELECT * FROM journal_v2_runs WHERE ${boundRun} AND run_id=$9
                    FOR ${run ? 'UPDATE' : 'SHARE'}`, [...identityValues, runId]);
                if (!row) return 'conflict';
                const current = decodeRun(row);
                const existing = await lockItems(client, runId, keys);
                if (now() >= Date.parse(current.deadlineAt)) throw Object.assign(new Error('JOURNAL_V2_DEADLINE'), {code: 'JOURNAL_V2_DEADLINE'});

                const writes = items.map(({expectedVersion, next}) => ({
                    expectedVersion, previous: existing.get(next.itemKey), next: {...next, version: (expectedVersion ?? 0) + 1},
                }));
                if ((run && run.expectedVersion !== current.version) || writes.some(w => (w.previous?.version ?? null) !== w.expectedVersion)) {
                    const replay = (!run || current.version === run.expectedVersion + 1 && digest(current.progress) === digest(run.next)) &&
                        writes.every(w => w.previous?.version === w.next.version && digest(w.previous) === digest(w.next));
                    return replay ? 'already-applied' : 'conflict';
                }

                const previous = current.progress;
                if (previous.status !== 'running' && previous.status !== 'assembled') return 'conflict';
                for (const {previous: old, next} of writes) {
                    if (!old) continue;
                    if (old.kind !== next.kind || old.groupId !== next.groupId) return fail('INVALID_TRANSITION');
                    if (next.revision < old.revision || next.repairCount < old.repairCount ||
                        next.revision === old.revision && next.kind !== 'review' &&
                        (next.contentDigest !== old.contentDigest || digest(next.payload) !== digest(old.payload))) return 'conflict';
                }
                if (run) {
                    if (previous.frozenAnalysis && digest(previous.frozenAnalysis) !== digest(run.next.frozenAnalysis) ||
                        run.next.technicalRetriesUsed < previous.technicalRetriesUsed) return fail('INVALID_TRANSITION');
                    await saveRun(client, runId, run.next);
                }
                if (writes.length) await saveItems(client, runId, writes.map(write => write.next));
                return 'written';
            });
        },
    };
}

async function lockItems(client: PoolClient, runId: string, keys: string[]) {
    if (!keys.length) return new Map<string, JournalV2ItemCheckpoint>();
    // Lock keys even before their rows exist. Sorting actual lock IDs avoids lock-order cycles.
    await client.query(`SELECT pg_advisory_xact_lock(lock_id) FROM (
        SELECT DISTINCT hashtextextended('journal-v2-item:' || $1::text || ':' || item_key, 0) AS lock_id
        FROM unnest($2::text[]) keys(item_key) ORDER BY lock_id
    ) ordered`, [runId, keys]);
    const {rows} = await client.query<ItemRow>('SELECT * FROM journal_v2_items WHERE run_id=$1 AND item_key=ANY($2::text[]) FOR UPDATE', [runId, keys]);
    return new Map(rows.map(row => [row.item_key, decodeItem(row)]));
}

async function saveRun(client: PoolClient, runId: string, next: z.output<typeof RunProgress>) {
    const frozen = next.frozenAnalysis;
    await client.query(`UPDATE journal_v2_runs SET version=version+1, status=$2, brief_digest=$3, analysis_json=$4, editorial_plan_json=$5,
        stable_prefix_digest=$6, technical_retries_used=$7, retry_not_before_at=$8, fallback_section_ids=$9,
        usage_summary=$10, updated_at=now() WHERE run_id=$1`,
    [runId, next.status, frozen?.briefDigest ?? null, frozen?.analysis ?? null, frozen?.editorialPlan ?? null, frozen?.stablePrefixDigest ?? null,
        next.technicalRetriesUsed, next.retryNotBeforeAt, next.fallbackSectionIds, next.usage]);
}

async function saveItems(client: PoolClient, runId: string, items: JournalV2ItemCheckpoint[]) {
    const rows = items.map(item => ({
        item_key: item.itemKey, kind: item.kind, group_id: item.groupId, state: item.state, revision: item.revision, version: item.version,
        repair_count: Math.min(item.repairCount, REPAIR_COLUMN_LIMIT), payload_json: item.payload,
        issues_json: item.repairCount > REPAIR_COLUMN_LIMIT ? {repairCount: item.repairCount, issues: item.issues} : item.issues,
        content_digest: item.contentDigest,
        last_model: item.lastModel, last_usage: item.lastUsage,
    }));
    await client.query(`INSERT INTO journal_v2_items (run_id, item_key, kind, group_id, state, revision, version,
        repair_count, payload_json, issues_json, content_digest, last_model, last_usage)
        SELECT $1, item_key, kind, group_id, state, revision, version, repair_count, payload_json, issues_json, content_digest,
            last_model, last_usage FROM jsonb_to_recordset($2::jsonb) AS i(item_key text, kind text, group_id text, state text,
            revision integer, version integer, repair_count integer, payload_json jsonb, issues_json jsonb, content_digest text,
            last_model text, last_usage jsonb)
        ON CONFLICT (run_id, item_key) DO UPDATE SET state=EXCLUDED.state, revision=EXCLUDED.revision, version=EXCLUDED.version,
            repair_count=EXCLUDED.repair_count, payload_json=EXCLUDED.payload_json, issues_json=EXCLUDED.issues_json,
            content_digest=EXCLUDED.content_digest, last_model=EXCLUDED.last_model, last_usage=EXCLUDED.last_usage, updated_at=now()`,
    [runId, JSON.stringify(rows)]);
}
