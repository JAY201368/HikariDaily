/**
 * 文件作用：接收日刊后台调度触发请求，经授权后通知工作进程。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 分派 POST /api/internal/journal/tick，scripts/journal-worker-cron.ts 发出调度请求。
 * - 下游依赖：server/journal/runtime/http 的 tick 处理器负责鉴权、发出信号与应答。
 */

import { createJournalHttp } from '../../../../../server/journal/runtime/http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const POST = createJournalHttp().tick;
