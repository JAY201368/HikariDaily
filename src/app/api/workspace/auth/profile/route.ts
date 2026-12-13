/**
 * 文件作用：验证当前账户并将浏览器重定向到 Authing 个人中心。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 的 GET /api/workspace/auth/profile，由 account/settings.tsx 的资料管理链接打开。
 * - 下游依赖：server/workspace/auth 校验账户，identity 提供 Authing 主机，http 封装路由错误。
 */

import { requireAccount } from "@/server/workspace/auth";
import { identityConfig } from "@/server/workspace/identity";
import { route } from "@/server/workspace/http";
export const GET = (request: Request) => route(async () => {
  await requireAccount(request);
  return new Response(null, { status: 302, headers: { Location: `${identityConfig().host}/u`, "Cache-Control": "no-store" } });
});
