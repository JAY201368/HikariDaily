/**
 * 文件作用：将日刊 worker 的唤醒请求先落库，再尝试通过本地 Unix 套接字通知运行进程。
 *
 * 模块调用关系：
 * - 上游调用方：简报入口与导航登记、日刊 HTTP 处理器；scripts/journal-worker.ts 使用套接字路径。
 * - 下游依赖：workspace/db 写入运行控制表，Node.js net 建立套接字连接。
 */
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
