/**
 * 文件作用：读取指定地点的逐光日刊，对 place 参数做单值校验并返回不缓存的简报响应。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 的 GET /api/briefing，由 briefing-client/controller.ts 读取和刷新日刊。
 * - 下游依赖：server/briefing-service 提供 getBriefing 和无效地点的错误结果。
 */

import { observeBriefing, serializeBriefing } from "../../../server/operations/telemetry";
import { briefingFailure, getBriefing } from "../../../server/briefing-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  return observeBriefing("api", params.get("place"), async () => {
    const result = [...params.keys()].some((key) => key !== "place") || params.getAll("place").length !== 1
      ? briefingFailure("INVALID_LOCATION") : await getBriefing(params.get("place"));
    return serializeBriefing(() => Response.json({ journal: result.journal, error: result.error }, {
      status: result.status, headers: { "Cache-Control": "no-store" },
    }));
  });
}
