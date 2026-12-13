/**
 * 文件作用：执行日刊运行态的目标核验、刷新请求登记、版面适用性记录与不活跃任务过期处理。
 *
 * 模块调用关系：
 * - 上游调用方：generation/store 与 persistence、journal/reader、journal/scheduler，以及旧版恢复探查脚本。
 * - 下游依赖：store/reuse 校验计算输入，store/contracts 与 diagnostics 处理状态、日期和诊断，generation/store 提供数据库访问接口。
 */
import 'server-only';
import type { PoolClient } from 'pg';
import type { GenerationStore } from '../generation/store';
import { digest, fail, shanghaiDay, type DayKey } from './contracts';
import { ComputationInputsSchema, type ComputationInputs } from './reuse';
import { appendAttemptDiagnostic, JournalTargetChangedError, type TargetDimension } from './diagnostics';
import type { Applicability } from '../reader/applicability';
export type CurrentTarget = {
    evidenceId: string;
    checkSequence: number;
    generationVersion: number;
    identity: string | null;
    generationEvidenceId: string | null;
};
export async function computationInputs(
    store: GenerationStore,
    evidenceId: string,
): Promise<ComputationInputs | null> {
    const row = (
        await store
            .pool()
            .query(
                'SELECT computation_inputs,computation_identity FROM journal_evidence WHERE id=$1',
                [evidenceId],
            )
    ).rows[0];
    if (!row?.computation_inputs) return null;
    const inputs = ComputationInputsSchema.parse(row.computation_inputs);
    if (digest(inputs) !== row.computation_identity) fail('INVALID_PUBLIC_PAYLOAD');
    return inputs;
}
export async function assertCurrentTarget(
    client: PoolClient,
    key: DayKey,
    expected: CurrentTarget,
    now: Date,
) {
    const row = (
        await client.query(
            `SELECT d.*, (p.pinned OR p.active_until>$3) AS active
             FROM journal_days d JOIN journal_places p ON p.id=d.place_id
             WHERE d.place_id=$1 AND d.local_date=$2 FOR SHARE OF d,p`,
            [key.placeId, key.localDate, now],
        )
    ).rows[0];
    const dimensions: TargetDimension[] = [];
    if (shanghaiDay(now) !== key.localDate) dimensions.push('date');
    if (!row) dimensions.push('day-missing');
    else {
        if (!row.active) dimensions.push('place-inactive');
        if (row.latest_evidence_id !== expected.evidenceId) dimensions.push('latest-evidence');
        if (Number(row.latest_check_sequence) !== expected.checkSequence) dimensions.push('check-sequence');
        if (Number(row.generation_version) !== expected.generationVersion) dimensions.push('generation-version');
        if (row.desired_identity !== expected.identity) dimensions.push('target-identity');
        if (row.generation_evidence_id !== expected.generationEvidenceId) dimensions.push('generation-evidence');
    }
    if (dimensions.length) throw new JournalTargetChangedError(dimensions);
}
export async function requestRefresh(
    store: GenerationStore,
    key: DayKey,
    expected: CurrentTarget,
    originalIdentity: string,
    event: string,
    reason: 'time' | 'authority',
) {
    // An hourly check is an explicit recovery boundary. Repeated reads in that
    // boundary never restart a completed request or an exhausted retry cycle.
    return store.transaction(async (client) => {
        if (reason === 'authority')
            await client.query(
                'SELECT 1 FROM journal_days WHERE place_id=$1 AND local_date=$2 FOR UPDATE',
                [key.placeId, key.localDate],
            );
        await assertCurrentTarget(client, key, expected, store.instant());
        let effective = expected;
        if (reason === 'authority' && expected.identity !== null) {
            const retired = (
                await client.query(
                    `UPDATE journal_jobs SET status='superseded',lease_token=NULL,lease_expires_at=NULL,updated_at=$3 WHERE place_id=$1 AND local_date=$2 AND kind='generate' AND status NOT IN('published','superseded') RETURNING id,fence`,
                    [key.placeId, key.localDate, store.instant()],
                )
            ).rows;
            for (const job of retired) {
                const at = store.instant();
                const closed = await client.query(
                    "UPDATE journal_attempts SET finished_at=$2,outcome='superseded' WHERE job_id=$1 AND finished_at IS NULL",
                    [job.id, at],
                );
                const dimensions: TargetDimension[] = ['authority-refresh', 'target-identity', 'generation-evidence'];
                if (closed.rowCount) await appendAttemptDiagnostic(client, job.id, job.fence, {
                    step: 'attempt-finished', outcome: 'superseded', reason: 'authority-changed', dimensions,
                }, at);
                else if (Number(job.fence) > 0) await appendAttemptDiagnostic(client, job.id, job.fence, {
                    step: 'target-changed', dimensions,
                }, at);
            }
            await client.query(
                'UPDATE journal_days SET desired_identity=NULL,generation_evidence_id=NULL WHERE place_id=$1 AND local_date=$2',
                [key.placeId, key.localDate],
            );
            effective = {
                ...expected,
                identity: null,
                generationEvidenceId: null,
            };
        }
        const eventId = digest({
            key,
            originalIdentity,
            event,
            reason,
            expected: effective,
        });
        await client.query(
            `INSERT INTO journal_refresh_requests(event_id,place_id,local_date,reason,event_key,original_identity,latest_evidence_id,check_sequence,generation_version,generation_identity,generation_evidence_id,requested_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT(event_id) DO NOTHING`,
            [
                eventId,
                key.placeId,
                key.localDate,
                reason,
                event,
                originalIdentity,
                effective.evidenceId,
                effective.checkSequence,
                effective.generationVersion,
                effective.identity,
                effective.generationEvidenceId,
                store.instant(),
            ],
        );
        return eventId;
    });
}
export async function recordApplicability(
    store: GenerationStore,
    key: DayKey,
    expected: CurrentTarget,
    originalIdentity: string,
    result: Applicability,
) {
    const id = digest({
        key,
        originalIdentity,
        checkSequence: expected.checkSequence,
        evidenceId: expected.evidenceId,
        event: result.event,
        reasons: result.reasons,
        references: result.references,
    });
    await store.pool().query(
        `INSERT INTO journal_reuse_audits(id,place_id,local_date,original_identity,check_sequence,evidence_id,projected_event,version,applicable,reasons,references_map,assessed_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,'journal-applicability-v1',$8,$9,$10,$11) ON CONFLICT DO NOTHING`,
        [
            id,
            key.placeId,
            key.localDate,
            originalIdentity,
            expected.checkSequence,
            expected.evidenceId,
            result.event,
            result.applicable,
            JSON.stringify(result.reasons),
            JSON.stringify(result.references),
            store.instant(),
        ],
    );
    return id;
}
export async function expireInactiveJobs(store: GenerationStore) {
    return store.transaction(async (client) => {
        const now = store.instant();
        const day = shanghaiDay(now);
        const days = (
            await client.query(
                `SELECT d.place_id,to_char(d.local_date,'YYYY-MM-DD') AS local_date,(p.pinned OR p.active_until>$2) AS active
      FROM journal_days d JOIN journal_places p ON p.id=d.place_id
      WHERE (d.local_date<>$1 OR NOT(p.pinned OR p.active_until>$2)) AND EXISTS(SELECT 1 FROM journal_jobs j WHERE j.place_id=d.place_id AND j.local_date=d.local_date AND j.status NOT IN('completed','published','superseded','failed')) FOR UPDATE OF d SKIP LOCKED`,
                [day, now],
            )
        ).rows;
        for (const key of days) {
            const jobs = (
                await client.query(
                    `UPDATE journal_jobs SET status='superseded',lease_token=NULL,lease_expires_at=NULL,updated_at=$3 WHERE place_id=$1 AND local_date=$2 AND status NOT IN('completed','published','superseded','failed') RETURNING id,retry_cycle,attempt,fence`,
                    [key.place_id, key.local_date, now],
                )
            ).rows;
            for (const job of jobs) {
                const closed = await client.query(
                    "UPDATE journal_attempts SET finished_at=$4,outcome='superseded' WHERE job_id=$1 AND retry_cycle=$2 AND attempt=$3 AND finished_at IS NULL",
                    [job.id, job.retry_cycle, job.attempt, now],
                );
                const dimensions: TargetDimension[] = [];
                if (key.local_date !== day) dimensions.push('date');
                if (!key.active) dimensions.push('place-inactive');
                if (closed.rowCount) await appendAttemptDiagnostic(client, job.id, job.fence, {
                    step: 'attempt-finished', outcome: 'superseded', reason: null, dimensions,
                }, now);
                else if (Number(job.fence) > 0) await appendAttemptDiagnostic(client, job.id, job.fence, {
                    step: 'target-changed', dimensions,
                }, now);
            }
            await client.query(
                'UPDATE journal_refresh_requests SET consumed_at=$3 WHERE place_id=$1 AND local_date=$2 AND consumed_at IS NULL',
                [key.place_id, key.local_date, now],
            );
        }
        await client.query(
            `UPDATE journal_refresh_requests r SET consumed_at=$1 FROM journal_days d WHERE r.place_id=d.place_id AND r.local_date=d.local_date AND r.consumed_at IS NULL AND
      (r.latest_evidence_id<>d.latest_evidence_id OR r.check_sequence<>d.latest_check_sequence OR r.generation_version<>d.generation_version OR r.generation_identity IS DISTINCT FROM d.desired_identity OR r.generation_evidence_id IS DISTINCT FROM d.generation_evidence_id)`,
            [now],
        );
        return days.length;
    });
}
