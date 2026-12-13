/**
 * 文件作用：维护生成队列、全站执行互斥、重试时点与发布时间，核验发布目标仍然有效。
 *
 * 模块调用关系：
 * - 上游调用方：journal/scheduler、scripts/journal-worker.ts 与 scripts/journal-worker-status.ts。
 * - 下游依赖：eligibility 提供任务筛选条件，jobs/policy 提供退避规则，store/contracts 与 diagnostics 处理状态和故障，generation/store 提供访问接口。
 */
import 'server-only';
import type { PoolClient } from 'pg';
import { CURRENT_JOB_ELIGIBILITY_SQL, CURRENT_REFRESH_ELIGIBILITY_SQL } from './eligibility';
import type { GenerationStore } from '../generation/store';
import { LEASED_STATES } from '../jobs/policy';
import { shanghaiDay, type Lease } from '../store/contracts';
import { JournalTargetChangedError } from '../store/diagnostics';
import { PUBLIC_DEMO_AI_PLACES, publicDemoEnabled } from '../../public-demo';
// Authentication-wide slot, deliberately independent of HTTP workers/instances.
const GENERATION_LOCK = 74190110;
export async function withGenerationSlot<T>(
    store: GenerationStore,
    work: (signal: AbortSignal) => Promise<T>,
): Promise<
    | {
          acquired: false;
      }
    | {
          acquired: true;
          result: T;
      }
> {
    const client = await store.pool().connect();
    let locked = false;
    const controller = new AbortController();
    const lost = () => controller.abort();
    client.on('error', lost);
    client.on('end', lost);
    try {
        locked = (
            await client.query('SELECT pg_try_advisory_lock($1) AS locked', [GENERATION_LOCK])
        ).rows[0].locked;
        if (!locked) return { acquired: false };
        return { acquired: true, result: await work(controller.signal) };
    } finally {
        if (locked)
            await client.query('SELECT pg_advisory_unlock($1)', [GENERATION_LOCK]).catch(() => {});
        client.removeListener('error', lost);
        client.removeListener('end', lost);
        client.release();
    }
}
export async function synchronizeQueue(store: GenerationStore) {
    const now = store.instant();
    const day = shanghaiDay(now);
    await store.pool().query(
        `INSERT INTO journal_runtime_queue(place_id,first_waiting_at)
    SELECT j.place_id,MIN(j.created_at) FROM journal_jobs j JOIN journal_places p ON p.id=j.place_id
    WHERE j.local_date=$1 AND j.kind='generate' AND j.status NOT IN('published','superseded') AND (p.pinned OR p.active_until>$2)
    GROUP BY j.place_id ON CONFLICT(place_id) DO UPDATE SET first_waiting_at=COALESCE(journal_runtime_queue.first_waiting_at,EXCLUDED.first_waiting_at)`,
        [day, now],
    );
}
export async function nextQueuedPlace(store: GenerationStore, visitedSince?: Date): Promise<string | null> {
    await synchronizeQueue(store);
    const now = store.instant();
    await store.pool()
        .query(`INSERT INTO journal_runtime_queue(place_id,first_waiting_at) SELECT place_id,MIN(requested_at) FROM journal_refresh_requests WHERE consumed_at IS NULL GROUP BY place_id
    ON CONFLICT(place_id) DO UPDATE SET first_waiting_at=COALESCE(journal_runtime_queue.first_waiting_at,EXCLUDED.first_waiting_at)`);
    const row = (
        await store.pool().query(
            `SELECT q.place_id FROM journal_runtime_queue q JOIN journal_places p ON p.id=q.place_id
      WHERE ($3::timestamptz IS NULL OR (p.last_visited_at>=$3 AND p.active_until>$1))
      AND ($4::text[] IS NULL OR q.place_id=ANY($4::text[]))
      AND (EXISTS(
        SELECT 1 FROM journal_jobs j
        JOIN journal_days d ON d.place_id=j.place_id AND d.local_date=j.local_date
        LEFT JOIN journal_checks c ON c.id=j.check_id
        WHERE j.place_id=q.place_id AND j.kind='generate' AND ${CURRENT_JOB_ELIGIBILITY_SQL}
          AND ((j.status IN('queued','retry_wait') AND j.available_at<=$1) OR (j.status IN('leased','generating','validating','ready') AND j.lease_expires_at<=$1))
      ) OR EXISTS(
        SELECT 1 FROM journal_refresh_requests r JOIN journal_days d ON d.place_id=r.place_id AND d.local_date=r.local_date
        WHERE r.place_id=q.place_id AND ${CURRENT_REFRESH_ELIGIBILITY_SQL}
      ))
      ORDER BY q.last_turn,q.first_waiting_at,q.place_id LIMIT 1`,
            [now, shanghaiDay(now), visitedSince ?? null, publicDemoEnabled() ? PUBLIC_DEMO_AI_PLACES : null],
        )
    ).rows[0];
    return row?.place_id ?? null;
}
export async function recordAttempt(store: GenerationStore, lease: Lease) {
    await store
        .pool()
        .query(
            "UPDATE journal_runtime_queue SET last_turn=nextval('journal_runtime_turn_seq'),last_attempt_at=$2 WHERE place_id=$1",
            [lease.placeId, store.instant()],
        );
}
export async function recordPublication(client: PoolClient, lease: Lease, now: Date) {
    await client.query(
            `UPDATE journal_runtime_queue SET longest_success_gap_ms=GREATEST(longest_success_gap_ms,CASE WHEN last_published_at IS NULL THEN 0 ELSE EXTRACT(EPOCH FROM ($2::timestamptz-last_published_at))*1000 END),last_published_at=$2,first_waiting_at=NULL,successful_editions=successful_editions+1,blocked_config_version=NULL WHERE place_id=$1`,
            [lease.placeId, now],
        );
}
export async function queueMetrics(store: GenerationStore) {
    return (
        await store.pool().query(
            `SELECT place_id,last_turn,first_waiting_at,last_attempt_at,last_published_at,longest_success_gap_ms,cancelled_ms,successful_editions,blocked_config_version,
    CASE WHEN first_waiting_at IS NULL THEN NULL ELSE EXTRACT(EPOCH FROM ($1::timestamptz-first_waiting_at))*1000 END AS queue_age_ms FROM journal_runtime_queue ORDER BY last_turn,place_id`,
            [store.instant()],
        )
    ).rows;
}
/** Same transaction as publish, after all content checking outside the lock. */
export async function assertActivePublication(
    client: PoolClient,
    store: GenerationStore,
    lease: Lease,
) {
    const now = store.instant();
    if (lease.localDate !== shanghaiDay(now))
        throw new JournalTargetChangedError(['date']);
    if (!(
            await client.query(
                'SELECT 1 FROM journal_places WHERE id=$1 AND (pinned OR active_until>$2) FOR SHARE',
                [lease.placeId, now],
            )
        ).rowCount
    )
        throw new JournalTargetChangedError(['place-inactive']);
}

/** No timer for disabled, inactive, stale or authentication-blocked model work.
 * Current check retries remain eligible independently of model configuration. */
export async function nextRetryAt(store: GenerationStore, visitedSince?: Date, paceWeatherChecks = false): Promise<Date | null> {
    const now = store.instant();
    const row = (
        await store.pool().query(
            `SELECT MIN(GREATEST(
        CASE WHEN j.status IN ('queued','retry_wait') THEN j.available_at ELSE j.lease_expires_at END,
        CASE WHEN $6::boolean AND j.kind='check' THEN control.next_weather_check_at END
      )) AS due
      FROM journal_jobs j
      JOIN journal_places p ON p.id=j.place_id
      JOIN journal_days d ON d.place_id=j.place_id AND d.local_date=j.local_date
      LEFT JOIN journal_checks c ON c.id=j.check_id
      LEFT JOIN journal_runtime_queue q ON q.place_id=j.place_id
      LEFT JOIN journal_runtime_control control ON control.id='worker'
      WHERE (j.status='retry_wait' OR ($6::boolean AND j.kind='check' AND j.status='queued') OR (j.status=ANY($4::text[]) AND j.lease_expires_at IS NOT NULL))
        AND ${CURRENT_JOB_ELIGIBILITY_SQL}
        AND (j.kind='check' OR $5::text[] IS NULL OR j.place_id=ANY($5::text[]))
        AND ($3::timestamptz IS NULL OR (p.last_visited_at>=$3 AND p.active_until>$1))`,
            [now, shanghaiDay(now), visitedSince ?? null, LEASED_STATES, publicDemoEnabled() ? PUBLIC_DEMO_AI_PLACES : null, paceWeatherChecks],
        )
    ).rows[0];
    return row?.due ? new Date(row.due) : null;
}
