/**
 * 文件作用：提供账户注销验证码的发送入口。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 的 POST /api/workspace/auth/delete-code，由 account/settings.tsx 经 account/api.ts 发起。
 * - 下游依赖：server/workspace/auth-routes 的 handleAuth 处理身份校验、限流和发送。
 */

import { handleAuth } from "@/server/workspace/auth-routes";
export const runtime = "nodejs";
export const POST = (request: Request) => handleAuth("delete-code", request);
