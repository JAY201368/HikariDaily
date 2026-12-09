/**
 * 文件作用：对账户已保存的模型配置独立探测文本、图像和工具能力。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 分派 POST /api/workspace/model/probe。
 * - 下游依赖：server/workspace/model-routes 的 handleModel 以 probe 操作调用模型探测流程。
 */

import { handleModel } from "@/server/workspace/model-routes";
export const runtime = "nodejs";
export const POST = (request: Request) => handleModel("probe", request);
