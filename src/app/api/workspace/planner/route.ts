/**
 * 文件作用：提供账户计划本快照的读取和同步写入入口。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 的 GET 和 PUT /api/workspace/planner，由 shooting-planner/storage.ts 请求。
 * - 下游依赖：server/workspace/planner/routes 的 handleNotebook 处理账户校验、快照读取和版本化写入。
 */

import { handleNotebook } from '@/server/workspace/planner/routes';
export const runtime = 'nodejs';
export const GET = handleNotebook;
export const PUT = handleNotebook;
