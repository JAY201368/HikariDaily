import { createServer } from 'node:net';
import { mkdir, chmod, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { nextRetryAt } from '../src/server/journal/scheduler/queue';
import { createJournalScheduler } from '../src/server/journal/scheduler';
import { diagnosticCode } from '../src/server/journal/store/diagnostics';
import { journalSocketPath } from '../src/server/journal/runtime/wake';
import { closeDatabase } from '../src/server/workspace/db';
import { publicDemoEnabled } from '../src/server/public-demo';
import { nextEditionSlotStartMs } from '../src/shared/journal-schedule';
const visitCutoff = process.env.HIKARI_LOCAL_JOURNAL_VISITS_SINCE;
const visitedSince = visitCutoff === undefined ? undefined : new Date(visitCutoff);
if (visitedSince && !Number.isFinite(visitedSince.getTime()))
    throw new Error('Invalid local journal visit cutoff');
const scheduler = createJournalScheduler({
    visitedSince,
    synchronizePins: visitedSince === undefined,
    paceWeatherChecks: true,
    onError: (error, lease) =>
        console.error(JSON.stringify({
            event: 'journal-worker-error',
            code: diagnosticCode(error),
            ...(lease ? { jobId: lease.jobId, placeId: lease.placeId, localDate: lease.localDate, attempt: lease.attempt, fence: lease.fence } : {}),
        })),
});
const stop = new AbortController();
let checkPending = false;
let checking: Promise<void> | null = null;
let generating: Promise<void> | null = null;
let timer: NodeJS.Timeout | null = null;
let timerVersion = 0;
let lastTickStartedAt = Date.now();
const report = (event: string, error: unknown) =>
    console.error(JSON.stringify({ event, code: diagnosticCode(error) }));
async function scheduleRetry() {
    if (stop.signal.aborted) return;
    const version = ++timerVersion;
    try {
        const due = await nextRetryAt(scheduler.store, visitedSince, true);
        if (stop.signal.aborted || version !== timerVersion) return;
        const localSlot = publicDemoEnabled() ? nextEditionSlotStartMs(lastTickStartedAt) : Infinity;
        const wakeAt = Math.min(due?.getTime() ?? Infinity, localSlot);
        if (timer) clearTimeout(timer);
        timer = null;
        if (Number.isFinite(wakeAt)) {
            const delay = Math.min(2_147_483_647, Math.max(1000, wakeAt - Date.now()));
            timer = setTimeout(wake, delay);
        }
    } catch (error) {
        report('journal-retry-schedule-failed', error);
    }
}
function generate() {
    if (generating || stop.signal.aborted) return;
    generating = (async () => {
        while (!stop.signal.aborted) {
            const result = await scheduler.generateOne(stop.signal);
            if (!result.acquired || !result.result) break;
        }
    })()
        .catch((error) => report('journal-generation-drain-failed', error))
        .finally(() => {
            generating = null;
            void scheduleRetry();
        });
}
function wake() {
    checkPending = true;
    if (checking || stop.signal.aborted) return;
    checking = (async () => {
        do {
            checkPending = false;
            lastTickStartedAt = Date.now();
            await scheduler.tick();
            await scheduler.store
                .pool()
                .query(
                    "UPDATE journal_runtime_control SET acknowledged_at=wake_requested_at WHERE id='worker'",
                );
            while (!stop.signal.aborted && (await scheduler.checkOne(stop.signal))) {
                if (publicDemoEnabled()) generate();
            }
        } while (checkPending && !stop.signal.aborted);
    })()
        .catch((error) => report('journal-check-drain-failed', error))
        .finally(() => {
            checking = null;
            generate();
            void scheduleRetry();
        });
}
const path = journalSocketPath();
await mkdir(dirname(path), { recursive: true, mode: 0o700 });
await chmod(dirname(path), 0o700);
await rm(path, { force: true });
const server = createServer((socket) => {
    socket.setTimeout(1000, () => socket.destroy());
    socket.once('data', (chunk) => {
        if (chunk.length <= 32 && chunk.toString().trim() === 'wake') wake();
        socket.end();
    });
});
await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, resolve);
});
await chmod(path, 0o600);
// Checks remain independent throughout a 15-minute call or a six-hour drain.
// The demo's periodic wake also recovers from transient timer-query failures.
const hourly = setInterval(() => {
    if (publicDemoEnabled() || checking || generating) wake();
}, 60000);
wake();
for (const signal of ['SIGTERM', 'SIGINT'] as const)
    process.once(signal, async () => {
        stop.abort();
        clearInterval(hourly);
        if (timer) clearTimeout(timer);
        server.close();
        await Promise.all([checking, generating]);
        await rm(path, { force: true });
        await closeDatabase();
        process.exit(0);
    });
