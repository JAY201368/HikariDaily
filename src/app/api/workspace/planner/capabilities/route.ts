/**
 * 文件作用：提供账户计划本的结构化读取与操作接口，支持按计划 ID 查询。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 分派 GET 和 POST /api/workspace/planner/capabilities。
 * - 下游依赖：server/workspace/planner/routes 的 handleCapabilities 校验账户并分派查询与操作。
 */

import { handleCapabilities } from '@/server/workspace/planner/routes';
export const runtime = 'nodejs';
export const GET = handleCapabilities;
export const POST = handleCapabilities;
