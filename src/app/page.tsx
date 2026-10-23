import { GenreSchema } from "../domain/schemas";
import { getBriefing, briefingFailure } from "../server/briefing-service";
import { BriefingClient } from "../components/prototype-frontend";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
type SearchParams = Record<string, string | string[] | undefined>;
export default async function HomePage({ searchParams }: { searchParams?: Promise<SearchParams> }) {
  const params = await searchParams ?? {};
  const genre = GenreSchema.safeParse(params.genre);
  const result = params.place === undefined ? null : typeof params.place !== "string"
    ? briefingFailure("INVALID_LOCATION") : await getBriefing(params.place);
  return <>
    <BriefingClient initialPlace={params.place === undefined ? null : typeof params.place === "string" ? params.place : ""} initialGenre={genre.success ? genre.data : "landscape"} initialResult={result} />
  </>;
}
