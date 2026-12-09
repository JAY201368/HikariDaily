/**
 * 文件作用：用 PostgreSQL 持久化 V3 运行与单元检查点，限制写入必须具备有效租约，并提供账目读取。
 *
 * 模块调用关系：
 * - 上游调用方：generation/store 创建检查点实现并读取运行账目。
 * - 下游依赖：generation/v3/checkpoint 定义持久化协议，store/contracts 与 domain/schemas/primitives 校验记录。
 */
import 'server-only';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { InstantSchema } from '../../../domain/schemas/primitives';
import { V3CloseStatusSchema, V3IdentitySchema, V3ItemSchema, V3ProgressSchema, type V3Checkpoint, type V3CheckpointStore, type V3Identity, type V3Item, V3UsageSchema } from '../generation/v3/checkpoint';
import { digest, fail, parsePublic } from './contracts';

type Options = {pool: Pool; identity: V3Identity; assertLeaseAndAuthority: (client: PoolClient, identity: V3Identity) => Promise<void>; now?: () => number};
const columns = 'place_id,local_date,generation_version,evidence_id,config_version,knowledge_digest,protocol_version,job_id';
const args = '$1,$2,$3,$4,$5,$6,$7,$8';
const openStates = "status IN ('running','assembled','failed')";
type Row = {run_id: string; deadline_at: Date; technical_retries_used: number; retry_not_before_at: Date | null; status: string; usage_summary: unknown};

export function createPgJournalV3CheckpointStore({pool, identity: input, assertLeaseAndAuthority, now = Date.now}: Options): V3CheckpointStore {
    const id = Object.freeze(parsePublic(V3IdentitySchema, input));
    const values = [id.placeId,id.localDate,id.generationVersion,id.evidenceId,id.configVersion,id.knowledgeDigest,id.protocolVersion,id.jobId];
    async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            await assertLeaseAndAuthority(client, id);
            const result = await work(client);
            await client.query('COMMIT');
            return result;
        } catch (e) { await client.query('ROLLBACK'); throw e; }
        finally { client.release(); }
    }
    async function load(client: PoolClient, runId?: string): Promise<V3Checkpoint | null> {
        const {rows: [row]} = await client.query<Row>(`SELECT * FROM journal_v2_runs WHERE (${columns})=(${args}) AND ${openStates}
            ${runId ? 'AND run_id=$9' : ''} FOR UPDATE`, runId ? [...values,runId] : values);
        if (!row) return null;
        const {rows} = await client.query<{item_key:string; payload_json:unknown}>('SELECT item_key,payload_json FROM journal_v2_items WHERE run_id=$1', [row.run_id]);
        const items: V3Checkpoint['items'] = {};
        for (const data of rows) {
            const item = parsePublic(V3ItemSchema, data.payload_json);
            if (item.key !== data.item_key) return fail('INVALID_PUBLIC_PAYLOAD');
            items[item.key] = item;
        }
        return {runId: row.run_id, deadlineAt: row.deadline_at.toISOString(), items,
            progress: parsePublic(V3ProgressSchema, {status: row.status, technicalRetriesUsed: row.technical_retries_used,
                retryNotBeforeAt: row.retry_not_before_at?.toISOString() ?? null, usage: row.usage_summary})};
    }
    return {
        async open(identity, runId, deadlineAt) {
            if (digest(identity) !== digest(id)) return fail('TARGET_CHANGED');
            parsePublic(z.uuid(), runId);
            parsePublic(InstantSchema, deadlineAt);
            return transaction(async client => {
                await client.query(`INSERT INTO journal_v2_runs (${columns},run_id,deadline_at) VALUES (${args},$9,$10)
                    ON CONFLICT (${columns}) WHERE ${openStates} DO NOTHING`, [...values,runId,deadlineAt]);
                return await load(client) ?? fail('TARGET_CHANGED');
            });
        },
        async change(runId, update) {
            return transaction(async client => {
                const snapshot = await load(client, runId);
                if (!snapshot) return fail('TARGET_CHANGED');
                if (now() >= Date.parse(snapshot.deadlineAt)) throw Error('JOURNAL_V3_DEADLINE');
                if (snapshot.progress.status === 'failed') throw Error('JOURNAL_V3_RUN_CLOSED');
                const oldProgress = digest(snapshot.progress);
                const oldItems = new Map(Object.values(snapshot.items).map(item => [item.key, digest(item)]));
                const result = update(snapshot);
                const p = parsePublic(V3ProgressSchema, snapshot.progress);
                if (oldProgress !== digest(p)) await client.query(`UPDATE journal_v2_runs SET status=$2, technical_retries_used=$3,
                    retry_not_before_at=$4, usage_summary=$5, version=version+1, updated_at=now() WHERE run_id=$1`,
                [runId,p.status,p.technicalRetriesUsed,p.retryNotBeforeAt,p.usage]);
                for (const item of Object.values(snapshot.items)) {
                    if (oldItems.get(item.key) === digest(item)) continue;
                    await saveItem(client, runId, parsePublic(V3ItemSchema, item));
                }
                return result;
            });
        },
        async close(runId, status) {
            await transaction(async client => {
                const snapshot = await load(client, runId);
                if (snapshot?.progress.status !== 'running' && snapshot?.progress.status !== 'assembled') return;
                await client.query('UPDATE journal_v2_runs SET status=$2,version=version+1,updated_at=now() WHERE run_id=$1',
                    [runId, V3CloseStatusSchema.parse(status)]);
            });
        },
    };
}
async function saveItem(client: PoolClient, runId: string, item: V3Item) {
    const kind = item.key === 'director' ? 'analysis' : item.key === 'chief-editor' ? 'review' : 'section';
    const state = 'state' in item ? item.state : item.plan ? 'VERIFIED' : 'PENDING';
    const physicalState = state === 'VERIFIED' || state === 'DRAFT' ? 'ACCEPTED' : state === 'CORRECTION' ? 'REPAIR_PENDING' : state;
    const repairCount = 'attempts' in item ? Math.min(2, Math.max(0, item.attempts - 1)) : 0;
    const issues = 'issues' in item ? item.issues.slice(0, 16) : [];
    await client.query(`INSERT INTO journal_v2_items(run_id,item_key,kind,state,payload_json,content_digest,repair_count,issues_json,revision)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1) ON CONFLICT(run_id,item_key) DO UPDATE SET state=EXCLUDED.state,
        repair_count=EXCLUDED.repair_count,issues_json=EXCLUDED.issues_json,
        payload_json=EXCLUDED.payload_json,content_digest=EXCLUDED.content_digest,revision=journal_v2_items.revision+1,
        version=journal_v2_items.version+1,updated_at=now()`, [runId,item.key,kind,physicalState,item,digest(item),repairCount,JSON.stringify(issues)]);
}

/** Read accounting even after the lease or deadline has expired. The immutable
 * job/run identity identifies the attempt without granting checkpoint access. */
export async function readV3Accounting(pool: Pool, identity: V3Identity, runId: string) {
    const {rows: [run]} = await pool.query<Row>(`SELECT deadline_at,usage_summary,technical_retries_used FROM journal_v2_runs
        WHERE (${columns})=(${args}) AND run_id=$9`,
    [identity.placeId, identity.localDate, identity.generationVersion, identity.evidenceId, identity.configVersion,
        identity.knowledgeDigest, identity.protocolVersion, identity.jobId, runId]);
    return run && {runId, deadlineAt: run.deadline_at.toISOString(), usage: parsePublic(V3UsageSchema, run.usage_summary),
        technicalRetriesUsed: run.technical_retries_used};
}
