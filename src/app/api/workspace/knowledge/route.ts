/**
 * 文件作用：为已登录账户提供公开摄影知识查询，返回匹配证据和覆盖状态。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 分派 GET /api/workspace/knowledge。
 * - 下游依赖：server/workspace/advice-routes 的 handleKnowledge 校验账户及查询参数并检索知识。
 */

import { handleKnowledge } from "../../../../server/workspace/advice-routes";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (request: Request) => handleKnowledge(request);
