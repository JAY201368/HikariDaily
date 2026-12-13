/**
 * 文件作用：提供按地点生成私有摄影建议的接口，返回建议及其所依据的权威简报。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 分派 POST /api/workspace/advice。
 * - 下游依赖：server/workspace/advice-routes 的 handleAdvice 负责鉴权、读取简报并生成建议。
 */

import { handleAdvice } from "../../../../server/workspace/advice-routes";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const POST = (request: Request) => handleAdvice(request);
