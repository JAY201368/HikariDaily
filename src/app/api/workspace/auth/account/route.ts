/**
 * 文件作用：提供账户注销入口，首次提交验证码，已开始的注销可续办。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 的 DELETE /api/workspace/auth/account，由 account/settings.tsx 经 account/api.ts 发起。
 * - 下游依赖：server/workspace/auth-routes 的 handleAuth 执行 account 操作。
 */

import { handleAuth } from "@/server/workspace/auth-routes";
export const runtime = "nodejs";
export const DELETE = (request: Request) => handleAuth("account", request);
