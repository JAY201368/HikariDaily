"use client";
import { useEffect, useRef, useState } from "react";
import type { Location } from "@/domain/types";
import { fetchLocations } from "../briefing-client/controller";
import { usePlanner } from "./context";

export function PlanLocationSearch({ onSelect }: { onSelect: () => void }) {
  const { state, editor } = usePlanner();
  const [query, setQuery] = useState(() => (state?.draft.location?.name || "").slice(0, 40));
  const [results, setResults] = useState<Location[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);
  useEffect(() => {
    const current = ++generation.current, request = new AbortController(), value = query.trim();
    if ([...value].length < 2 || [...value].length > 40) return () => request.abort();
    const timer = window.setTimeout(async () => {
      setStatus("loading");
      try {
        const data = await fetchLocations(window.fetch.bind(window), value, request.signal);
        if (current === generation.current && !request.signal.aborted) { setResults(data); setStatus("ready"); }
      } catch {
        if (current === generation.current && !request.signal.aborted) setStatus("error");
      }
    }, 300);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [query, attempt]);

  function choose(location: Location) {
    if (!editor) return;
    editor.edit(draft => { draft.location = { name: location.name, latitude: location.latitude, longitude: location.longitude, placeId: null, spotId: null }; });
    onSelect();
  }
  return <section className="planner-location-search" aria-label="地点名称搜索">
    <label>查找拍摄地点<input type="search" aria-label="查找拍摄地点" value={query} maxLength={40} placeholder="输入城市或区县名称" autoComplete="off" onChange={event => { generation.current++; setQuery(event.target.value); setResults([]); setStatus("idle"); }} /></label>
    <p role="status" aria-live="polite">{status === "loading" ? "正在查找地点…" : status === "error" ? "地点搜索暂不可用。" : status === "ready" ? results.length ? "选择地点后自动记录位置。" : "没有找到地点，试试所属城市名称。" : "输入至少两个字，查找城市或区县。"}</p>
    {status === "error" && <button type="button" onClick={() => setAttempt(value => value + 1)}>重试地点搜索</button>}
    {results.length > 0 && <ul className="planner-location-results" aria-label="地点名称搜索结果">{results.map(location => <li key={location.id}><button type="button" className="planner-search-result" onClick={() => choose(location)}><span className="planner-search-result-copy"><b>{location.name}</b><small>{location.administrativePath.join(" / ")} · {location.granularity === "city" ? "城市" : "区县"}</small></span><span className="planner-search-result-open">选用地点 ↗</span></button></li>)}</ul>}
    <small className="planner-location-source">地点：Open-Meteo / GeoNames</small>
  </section>;
}
