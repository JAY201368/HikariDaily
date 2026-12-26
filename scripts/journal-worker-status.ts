import { createGenerationStore } from '../src/server/journal/generation/store';
import { queueMetrics } from '../src/server/journal/scheduler/queue';
import { closeDatabase } from '../src/server/workspace/db';
import { countStaleRuns, readStorageTelemetry } from '../src/server/cache/maintenance';
import { observeDemoEditions } from '../src/server/journal/monitoring/readership';
import { readRuntimeReport, workerResponding } from '../src/server/operations/runtime';
import { buildRevision } from '../next.config';

const store = createGenerationStore({ now: () => new Date(), cacheEntries: 1 });
async function snapshot(now: Date, probe: boolean) {
    const storage = probe ? null : await readStorageTelemetry(store.pool(), now.getTime());
    return {
        buildRevision,
        ...(!probe && {queue: await queueMetrics(store), storage}),
        staleRunningV3Runs: storage ? storage.staleRunningV3Runs : await countStaleRuns(store.pool(), now.getTime()),
        runtime: await readRuntimeReport(store.pool(), now),
        ...(process.env.HIKARI_PUBLIC_DEMO === '1'
            ? await observeDemoEditions(store, now)
            : { readership: null, missingEligibleEditions: null }),
    };
}

// Distinguish an unresponsive worker from a failed DB or status query. Never
// send raw exceptions or unfiltered queue entries to the host monitor.
async function probe(now: Date) {
    const worker = await workerResponding();
    const database = await store.pool().query('SELECT 1').then(() => true, () => false);
    const status = database ? await snapshot(now, true).catch(() => null) : null;
    return { worker, database, status };
}

try {
    const args = process.argv.slice(2);
    const now = store.instant();
    let details;
    if (!args.length) details = await snapshot(now, false);
    else if (args.length === 2 && args[0] === '--job') details = { job: await store.inspectJob(args[1]) };
    else if (args.length === 1 && args[0] === '--probe') details = await probe(now);
    else throw new Error('USAGE: journal-worker-status.ts [--job <uuid> | --probe]');
    console.log(JSON.stringify({asOf: now.toISOString(), ...details}, null, 2));
} finally {
    await closeDatabase();
}
