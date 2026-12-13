"use client";
/**
 * 文件作用：处理地点搜索输入、延迟请求、结果和错误状态，并将选中的地点反馈给投递场景。
 *
 * 模块调用关系：
 * - 上游调用方：delivery.tsx 将其渲染在登记单中。
 * - 下游依赖：briefing-client/controller 的 fetchLocations 查询地点，domain/types 提供地点数据类型。
 */

import { useEffect,useRef,useState } from "react";
import type { Location } from "../../../domain/types";
import { fetchLocations } from "../../briefing-client/controller";
export function LocationPicker({ onSelect }: { onSelect: (id: string, name: string) => void }) {
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [results, setResults] = useState<Location[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const generation = useRef(0);
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const current = ++generation.current, request = new AbortController();
    const value = query.trim();
    if ([...value].length < 2 || [...value].length > 40) return () => request.abort();
    const timer = window.setTimeout(async () => {
      setStatus("loading");
      try {
        const data = await fetchLocations(window.fetch.bind(window), value, request.signal);
        if (generation.current === current && !request.signal.aborted) { setResults(data); setStatus("ready"); }
      } catch { if (generation.current === current && !request.signal.aborted) setStatus("error"); }
    }, attempt ? 0 : 300);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [query, attempt]);
  function change(value: string) { generation.current++; setQuery(value); setAttempt(0); setResults([]); setStatus("idle"); }
  function retry() { setStatus("loading"); setAttempt(value => value + 1); searchInput.current?.focus(); }
  return <section className="picker" aria-labelledby="delivery-picker-heading">
    <div className="picker-search"><h2 id="delivery-picker-heading">日刊投递登记单</h2>
    <label htmlFor="delivery-query">投递地点</label>
    <input ref={searchInput} id="delivery-query" type="search" placeholder="输入城市或区县" maxLength={40} value={query} autoComplete="off" aria-describedby="delivery-search-help" onChange={(event) => change(event.target.value)} onKeyDown={event => {
      if (event.key === "Enter" && !event.nativeEvent.isComposing && status === "error") { event.preventDefault(); retry(); }
    }} />
    <p id="delivery-search-help">输入至少两个字，选择拍摄地领取今日日刊。</p></div>
    <div className="picker-search-status">
      <p role="status">{status === "loading" ? "正在搜索地点…" : status === "error" ? "地点搜索暂不可用。" : status === "ready" ? results.length ? `找到 ${results.length} 个地点，请选择所在地区。` : "没有找到城市或区县，请尝试所属城市名称。" : ""}</p>
      {status === "error" && <button type="button" className="picker-retry text-button" onClick={retry}>重试</button>}
    </div>
    {results.length > 0 && <ul className="results" aria-label="地点搜索结果">{results.map((location) => <li key={location.id}>
      <button type="button" onClick={() => { onSelect(location.id, location.name); change(""); }}><strong>{location.name}</strong><span>{location.administrativePath.join(" / ")} · {location.granularity === "city" ? "城市级" : "区县级"}</span></button>
    </li>)}</ul>}
    <p className="hint">地点：Open-Meteo Geocoding / GeoNames。仅在此浏览器记住最近地点与题材。</p>
  </section>;
}
