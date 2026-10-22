import { GenreSchema } from "../domain/schemas";
import { getBriefing, briefingFailure } from "../server/briefing-service";
import { BriefingClient } from "../components/briefing-client";
import styles from "./page.module.css";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
type SearchParams = Record<string, string | string[] | undefined>;
export default async function HomePage({ searchParams }: { searchParams?: Promise<SearchParams> }) {
  const params = await searchParams ?? {};
  const genre = GenreSchema.safeParse(params.genre);
  const result = params.place === undefined ? null : typeof params.place !== "string"
    ? briefingFailure("INVALID_LOCATION") : await getBriefing(params.place);
  return <main className={styles.paper}>
    <header className={styles.masthead}>
      <p className={styles.eyebrow}>HIKARIDAILY · 摄影与天气</p><h1>逐光日刊</h1><p>为每一次出发，留意天气与光线。</p>
    </header>
    <BriefingClient initialPlace={params.place === undefined ? null : typeof params.place === "string" ? params.place : ""} initialGenre={genre.success ? genre.data : "landscape"} initialResult={result} />
    <footer className={styles.footer}>天气概览 · 随身仪表 · 摄影手册</footer>
  </main>;
}
