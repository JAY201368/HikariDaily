import 'server-only';
import { createConnection } from 'node:net';
import { getPool } from '../../workspace/db';
export const journalSocketPath = () =>
    process.env.HIKARI_JOURNAL_SOCKET ?? '/data/journal/wake.sock';
/** Commit the wake request first. A missing/cold process cannot lose the work. */
export async function wakeJournalWorker() {
    await getPool().query(
        `INSERT INTO journal_runtime_control(id,wake_requested_at) VALUES('worker',now()) ON CONFLICT(id) DO UPDATE SET wake_requested_at=EXCLUDED.wake_requested_at`,
    );
    return new Promise<boolean>((resolve) => {
        const socket = createConnection(journalSocketPath());
        let settled = false;
        const done = (ok: boolean) => {
            if (settled) return;
            settled = true;
            socket.destroy();
            resolve(ok);
        };
        socket.setTimeout(1000, () => done(false));
        socket.once('error', () => done(false));
        socket.once('connect', () => {
            socket.end('wake\n', () => done(true));
        });
    });
}
