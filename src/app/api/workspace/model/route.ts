/**
 * 文件作用：提供账户模型配置的读取、校验保存和删除入口。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 分派 GET、PUT 和 DELETE /api/workspace/model，account/account.tsx 与 settings.tsx 经 account/api.ts 使用。
 * - 下游依赖：server/workspace/model-routes 的 handleModel 处理权限、配置版本与对应读写操作。
 */

import { handleModel } from "@/server/workspace/model-routes";
export const runtime = "nodejs";
export const GET = (request: Request) => handleModel("get", request);
export const PUT = (request: Request) => handleModel("put", request);
export const DELETE = (request: Request) => handleModel("delete", request);
