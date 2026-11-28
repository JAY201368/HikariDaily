import { GenreSchema } from "../domain/schemas";
import { getBriefing, briefingFailure } from "../server/briefing-service";
import { headers } from "next/headers";
import { registerBriefingNavigation } from "../server/briefing-service/navigation";
import { BriefingClient } from "../components/prototype-frontend";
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
    ? briefingFailure("INVALID_LOCATION") : await getBriefing(params.place);
  return <>
    <BriefingClient initialPlace={params.place === undefined ? null : typeof params.place === "string" ? params.place : ""} initialGenre={genre.success ? genre.data : "landscape"} initialResult={result} initialVisitRegistered={initialVisitRegistered} localPlannerOnly={publicDemoEnabled()} />
    {typeof params.place === "string" && result?.journal && <noscript><p className="empty-state"><a href={`/?${new URLSearchParams({ place: params.place, genre: genre.success ? genre.data : "landscape" })}`}>重新读取日刊</a></p></noscript>}
  </>;
}
