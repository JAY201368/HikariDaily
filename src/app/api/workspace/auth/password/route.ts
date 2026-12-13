/**
 * 文件作用：保留旧版工作区密码修改路径，并统一返回接口已停用的状态。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 分派 PUT /api/workspace/auth/password，供旧客户端收到迁移提示。
 * - 下游依赖：server/workspace/auth-routes 的 handleAuth 对 password 操作返回 410。
 */

import { handleAuth } from "@/server/workspace/auth-routes";
export const runtime = "nodejs";
export const PUT = (request: Request) => handleAuth("password", request);
