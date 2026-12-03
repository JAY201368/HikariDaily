import { createGenerationStore } from '../src/server/journal/generation/store';
import { queueMetrics } from '../src/server/journal/scheduler/queue';
import { closeDatabase } from '../src/server/workspace/db';
import { readStorageTelemetry } from '../src/server/cache/maintenance';
import { pinnedPlaceIds } from '../src/server/journal/places';
import { shanghaiDay } from '../src/server/journal/store/contracts';
import { scheduledEditionSlot, slotStartMs } from '../src/shared/journal-schedule';
import { buildRevision } from '../next.config';
const store = createGenerationStore({ now: () => new Date() });
async function missingDemoEditions(now: Date) {
    if (process.env.HIKARI_PUBLIC_DEMO !== '1') return null;
    if (!scheduledEditionSlot(now)) return [];
    const ids = pinnedPlaceIds();
    // Observe the committed head's assessment slot. A late morning publication cannot fill the afternoon slot.
    const { rows } = await store.pool().query<{ place_id: string; assessed_at: string }>(
        `SELECT d.place_id,e.payload #>> '{body,asOf}' AS assessed_at
         FROM journal_days d JOIN journal_editions e ON e.id=d.head_id
         JOIN site_inference_configs s ON s.id='site' AND s.enabled AND e.payload #>> '{versions,siteConfig}'=s.version::text
         WHERE d.place_id=ANY($1::text[]) AND d.local_date=$2 AND e.payload #>> '{body,mode}'='ai'
           AND e.payload #>> '{body,schemaVersion}'='journal-content-v2'
           AND jsonb_typeof(e.payload #> '{body,editorial,frontPage}')='object'`, [ids, shanghaiDay(now)]);
    const start = slotStartMs(now);
    const issued = new Set(rows.filter(row => {
        const assessed = Date.parse(row.assessed_at);
        return assessed >= start && assessed <= now.getTime();
    }).map(row => row.place_id));
    return ids.filter(id => !issued.has(id));
}
try {
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 2 || args[0] !== '--job'))
        throw new Error('USAGE: journal-worker-status.ts [--job <uuid>]');
    const now = store.instant();
    const details = args.length ? { job: await store.inspectJob(args[1]) } : {
        buildRevision, queue: await queueMetrics(store), storage: await readStorageTelemetry(store.pool(), now.getTime()),
        missingEligibleEditions: await missingDemoEditions(now),
    };
    console.log(
        JSON.stringify(
            { asOf: now.toISOString(), ...details },
            null,
            2,
        ),
    );
} finally {
    await closeDatabase();
}
