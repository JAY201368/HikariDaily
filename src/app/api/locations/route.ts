/**
 * 文件作用：接收单个搜索词并返回地点候选，供读者选择日刊地点。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 的 GET /api/locations，由地点选择器通过 briefing-client/controller.ts 搜索。
 * - 下游依赖：server/location-service 查询候选，server/http/errors 将参数或查询错误转为 HTTP 响应。
 */

import { searchLocations } from "../../../server/location-service";
import { LocationError, locationErrorResponse } from "../../../server/http/errors";

export const runtime = "nodejs";
export async function GET(request: Request): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams;
    if ([...params.keys()].some((key) => key !== "q") || params.getAll("q").length !== 1) throw new LocationError("INVALID_LOCATION");
    const data = await searchLocations(params.get("q") ?? "");
    return Response.json({ data, error: null });
  } catch (error) { return locationErrorResponse(error); }
}
