/**
 * 文件作用：返回当前登录账户的基本资料和适用的注销阶段。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 的 GET /api/workspace/auth/session，由 account/account.tsx 经 account/api.ts 读取。
 * - 下游依赖：server/workspace/auth-routes 的 handleAuth 查询会话与注销状态。
 */

import { handleAuth } from "@/server/workspace/auth-routes";
export const runtime = "nodejs";
export const GET = (request: Request) => handleAuth("session", request);
