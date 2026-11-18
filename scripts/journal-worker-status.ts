import { createGenerationStore } from '../src/server/journal/generation/store';
import { queueMetrics } from '../src/server/journal/scheduler/queue';
import { closeDatabase } from '../src/server/workspace/db';
const store = createGenerationStore({ now: () => new Date() });
try {
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 2 || args[0] !== '--job'))
        throw new Error('USAGE: journal-worker-status.ts [--job <uuid>]');
    const details = args.length ? { job: await store.inspectJob(args[1]) } : { queue: await queueMetrics(store) };
    console.log(
        JSON.stringify(
            { asOf: store.instant().toISOString(), ...details },
            null,
            2,
        ),
    );
} finally {
    await closeDatabase();
}
