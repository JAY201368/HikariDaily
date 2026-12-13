/**
 * 文件作用：从动态路由取出图片 ID，提供账户计划本图片的下载和上传入口。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 分派 GET 和 PUT，shooting-planner/storage.ts 在同步和恢复图片时请求。
 * - 下游依赖：server/workspace/planner/routes 的 handleImage 校验归属并处理图片数据。
 */

import { handleImage } from '@/server/workspace/planner/routes';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
export const GET = async (request: Request, context: Context) => handleImage(request, (await context.params).id);
export const PUT = GET;
