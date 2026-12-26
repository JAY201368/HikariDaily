/**
 * 文件作用：服务端解析首页地点和题材，登记初始访问并读取日刊，将首屏快照交给客户端。
 *
 * 模块调用关系：
 * - 上游调用方：Next.js App Router 渲染 /。
 * - 下游依赖：domain/schemas 校验题材，server/briefing-service 及其 navigation 子模块读取简报和登记访问，daily-journal/index.tsx 接管展示。
 */

import { observeBriefing } from "../server/operations/telemetry";
import { GenreSchema } from "../domain/schemas";
import { getBriefing, briefingFailure } from "../server/briefing-service";
import { headers } from "next/headers";
import { registerBriefingNavigation } from "../server/briefing-service/navigation";
import { BriefingClient } from "../components/daily-journal";
import { publicDemoEnabled } from "../server/public-demo";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
type SearchParams = Record<string, string | string[] | undefined>;
export default async function HomePage({ searchParams }: { searchParams?: Promise<SearchParams> }) {
  const params = await searchParams ?? {};
  const genre = GenreSchema.safeParse(params.genre);
  let navigationHeaders = new Headers();
  try { navigationHeaders = new Headers(await headers()); } catch { /* Direct component tests have no request. */ }
  const initialVisitRegistered = typeof params.place === "string" && await registerBriefingNavigation(params.place, navigationHeaders);
  const result = params.place === undefined ? null : typeof params.place !== "string"
    ? briefingFailure("INVALID_LOCATION") : await observeBriefing("ssr", params.place, () => getBriefing(params.place));
  return <>
    <BriefingClient initialPlace={params.place === undefined ? null : typeof params.place === "string" ? params.place : ""} initialGenre={genre.success ? genre.data : "landscape"} initialResult={result} initialVisitRegistered={initialVisitRegistered} localPlannerOnly={publicDemoEnabled()} />
    {typeof params.place === "string" && result?.journal && <noscript><p className="empty-state"><a href={`/?${new URLSearchParams({ place: params.place, genre: genre.success ? genre.data : "landscape" })}`}>重新读取日刊</a></p></noscript>}
  </>;
}
