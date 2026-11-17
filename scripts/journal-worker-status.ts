import { createGenerationStore } from '../src/server/journal/generation/store';
import { queueMetrics } from '../src/server/journal/scheduler/queue';
import { closeDatabase } from '../src/server/workspace/db';
const store = createGenerationStore({ now: () => new Date() });
try {
    console.log(
        JSON.stringify(
            { asOf: store.instant().toISOString(), queue: await queueMetrics(store) },
            null,
            2,
        ),
    );
} finally {
    await closeDatabase();
}
