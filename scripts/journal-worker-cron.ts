import { Pool } from 'pg';
import { scheduledCheckHour } from '../src/shared/journal-schedule';
import { pinnedPlaceIds } from '../src/server/journal/places';
import {
    CURRENT_JOB_ELIGIBILITY_SQL,
    CURRENT_REFRESH_ELIGIBILITY_SQL,
} from '../src/server/journal/scheduler/eligibility';
import { shanghaiDay } from '../src/server/journal/store/contracts';

export async function hasDueJournalWork(pool: Pool, now: Date, desiredPins = pinnedPlaceIds()): Promise<boolean> {
    const slotCheckHour = scheduledCheckHour(now);
    const { rows } = await pool.query(
        `SELECT EXISTS(
      SELECT 1 FROM unnest($3::text[]) desired(id) WHERE NOT EXISTS(SELECT 1 FROM journal_places p WHERE p.id=desired.id AND p.pinned)
      UNION ALL SELECT 1 FROM journal_places p WHERE p.pinned AND NOT(p.id=ANY($3::text[]))
      UNION ALL SELECT 1 FROM journal_places p WHERE $4::integer IS NOT NULL AND (p.pinned OR p.active_until>$1) AND NOT EXISTS(SELECT 1 FROM journal_checks c WHERE c.place_id=p.id AND c.local_date=$2 AND c.check_hour=$4 AND c.check_revision=0)
      UNION ALL SELECT 1 FROM journal_jobs j
        JOIN journal_places p ON p.id=j.place_id
        JOIN journal_days d ON d.place_id=j.place_id AND d.local_date=j.local_date
        LEFT JOIN journal_checks c ON c.id=j.check_id
        LEFT JOIN journal_runtime_queue q ON q.place_id=j.place_id
        WHERE ${CURRENT_JOB_ELIGIBILITY_SQL} AND ((j.status IN('queued','retry_wait') AND j.available_at<=$1) OR (j.status IN('leased','generating','validating','ready') AND j.lease_expires_at<=$1))
      UNION ALL SELECT 1 FROM journal_refresh_requests r
        JOIN journal_places p ON p.id=r.place_id
        JOIN journal_days d ON d.place_id=r.place_id AND d.local_date=r.local_date
        LEFT JOIN journal_runtime_queue q ON q.place_id=r.place_id
        WHERE ${CURRENT_REFRESH_ELIGIBILITY_SQL}
      UNION ALL SELECT 1 FROM journal_runtime_control WHERE acknowledged_at IS NULL OR wake_requested_at>acknowledged_at
    ) AS due`,
        [now, shanghaiDay(now), desiredPins, slotCheckHour],
    );
    return rows[0].due;
}

async function runCron() {
    const connectionString = process.env.HIKARI_DATABASE_URL;
    if (!connectionString) throw Error('HIKARI_DATABASE_URL required');
    const pool = new Pool({
        connectionString,
        max: 1,
        connectionTimeoutMillis: 5000,
        statement_timeout: 10000,
    });
    try {
        if (await hasDueJournalWork(pool, new Date())) {
            const origin = process.env.HIKARI_JOURNAL_APP_ORIGIN;
            const secret = process.env.HIKARI_JOURNAL_TICK_SECRET;
            if (!origin || !secret || secret.length < 32)
                throw Error('Journal cron origin/secret required');
            const url = new URL('/api/internal/journal/tick', origin);
            if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname))
                throw Error('HTTPS journal origin required');
            const response = await fetch(url, {
                method: 'POST',
                headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
                body: '{}',
                redirect: 'error',
                signal: AbortSignal.timeout(45000),
            });
            if (!response.ok) throw Error(`Tick rejected ${response.status}`);
            console.log(
                JSON.stringify({
                    event: 'journal-cron',
                    due: true,
                    status: response.status,
                }),
            );
        } else console.log(JSON.stringify({ event: 'journal-cron', due: false }));
    } finally {
        await pool.end();
    }
}

if (import.meta.main) await runCron();
