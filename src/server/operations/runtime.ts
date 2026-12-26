import 'server-only';
import { createConnection } from 'node:net';
import type { Pool } from 'pg';
import demoCities from '../../../scripts/operations/demo-cities.json' with { type: 'json' };
import { slotStartMs } from '../../shared/journal-schedule';
import { quotaWindows } from '../cache/weather-runtime';
import { journalSocketPath } from '../journal/runtime/wake';
import { CURRENT_JOB_ELIGIBILITY_SQL, CURRENT_REFRESH_ELIGIBILITY_SQL } from '../journal/scheduler/eligibility';
import { shanghaiDay } from '../journal/store/contracts';
import { readEvidenceRuntimeConfig } from '../source-loader/config';

// The worker closes the connection after reading a message. Only "wake"
// requests work. Waiting for EOF also tests responsiveness of its event loop.
export function workerResponding(path = journalSocketPath()) {
    return new Promise<boolean>(resolve => {
        const socket = createConnection(path);
        function finish(ok: boolean) {
            socket.destroy();
            resolve(ok);
        }
        socket.setTimeout(2000, () => finish(false));
        socket.on('error', () => finish(false));
        socket.once('connect', () => socket.write('ping\n'));
        socket.once('end', () => finish(true));
        socket.resume();
    });
}

// Reuse dispatch eligibility without synchronizeQueue(), which would write.
// Count only runnable work. Scheduled backoff time is not queue delay.
const waiting = `
    SELECT count(*)::int AS ready,
           EXTRACT(epoch FROM ($1::timestamptz - min(due)))::float8 AS "oldestReadySeconds"
    FROM (
        SELECT CASE WHEN j.status IN ('queued','retry_wait') THEN j.available_at ELSE j.lease_expires_at END AS due
        FROM journal_jobs j JOIN journal_places p ON p.id=j.place_id
        JOIN journal_days d ON d.place_id=j.place_id AND d.local_date=j.local_date
        LEFT JOIN journal_checks c ON c.id=j.check_id LEFT JOIN journal_runtime_queue q ON q.place_id=p.id
        WHERE ${CURRENT_JOB_ELIGIBILITY_SQL}
          AND j.status IN ('queued','retry_wait','leased','generating','validating','ready')
        UNION ALL
        SELECT r.requested_at FROM journal_refresh_requests r JOIN journal_places p ON p.id=r.place_id
        JOIN journal_days d ON d.place_id=r.place_id AND d.local_date=r.local_date
        LEFT JOIN journal_runtime_queue q ON q.place_id=p.id WHERE ${CURRENT_REFRESH_ELIGIBILITY_SQL}
    ) pending WHERE due <= $1`;

export async function readRuntimeReport(pool: Pool, now: Date) {
    const day = shanghaiDay(now);
    const { accountBucket, limits } = readEvidenceRuntimeConfig();
    const windows = quotaWindows(now.getTime(), 1, 'weather');
    const { rows: usage } = await pool.query<{ period: keyof typeof limits; used: number; window_start: Date }>(
        'SELECT period,window_start,used::float8 FROM weather_runtime_usage WHERE account_bucket=$1 AND window_start=ANY($2::timestamptz[])',
        [accountBucket, Object.values(windows).map(w => w.start)]);
    // Windows can coincide at midnight. Match on both period and start.
    const quota = Object.entries(limits).map(([period, limit]) => ({
        period, limit, used: usage.find(r => r.period === period && windows[r.period].start === r.window_start.toISOString())?.used ?? 0,
    }));
    const { rows: [database] } = await pool.query(`
        SELECT count(*)::int AS connections, count(*) FILTER (WHERE wait_event_type='Lock')::int AS "lockWaiters",
            max(EXTRACT(epoch FROM (clock_timestamp()-query_start))) FILTER (WHERE wait_event_type='Lock')::float8 AS "longestWaitingQuerySeconds"
        FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()`);
    const { rows: [queue] } = await pool.query(waiting, [now, day]);
    // Project fixed fields only. Raw failures, checkpoint payloads, prompts and
    // provider responses are never included in this operational snapshot.
    const { rows: jobs } = await pool.query(`
        SELECT j.place_id AS "placeId", j.id AS "jobId", j.kind, j.status, j.created_at AS "createdAt",
            j.failure->>'code' AS failure, j.updated_at AS "updatedAt", j.attempt, a.started AS "startedAt", a.finished AS "finishedAt",
            a.retries, r.run_id AS "runId", r.technical_retries_used AS "technicalRetries", (r.usage_summary->>'calls')::int AS calls,
            (r.usage_summary->>'inputTokens')::bigint::float8 AS "inputTokens",
            (r.usage_summary->>'outputTokens')::bigint::float8 AS "outputTokens",
            (r.usage_summary->>'unknownUsageCalls')::int AS "unknownUsageCalls",
            (r.usage_summary->>'providerMs')::float8 AS "providerMs",
            (SELECT jsonb_object_agg(i.item_key,i.state) FROM journal_v2_items i WHERE i.run_id=r.run_id
                AND i.item_key IN ('chief-editor','director','unit:front-page','unit:landscape','unit:portrait','unit:street')) AS steps
        FROM journal_jobs j
        LEFT JOIN LATERAL (
            SELECT min(started_at) AS started,max(finished_at) AS finished,
                count(*) FILTER (WHERE outcome IN ('retry_wait','lease_expired'))::int AS retries
            FROM journal_attempts WHERE job_id=j.id
        ) a ON true
        LEFT JOIN journal_v2_runs r ON r.job_id=j.id AND r.protocol_version='journal-pipeline-v3'
        WHERE j.local_date=$1 AND j.created_at >= $2 AND j.place_id=ANY($3::text[])
        ORDER BY j.created_at DESC LIMIT 100`, [day, new Date(slotStartMs(now)), demoCities]);
    return { database, queue, quota, jobs };
}
