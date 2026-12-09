/**
 * 文件作用：返回当前账户是否可使用私有摄影建议及对应配置版本。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 分派 GET /api/workspace/advice/context。
 * - 下游依赖：server/workspace/home-advice 的 handleAdviceContext 负责读取账户和建议资格。
 */

import { handleAdviceContext } from "../../../../../server/workspace/home-advice";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (request: Request) => handleAdviceContext(request);
