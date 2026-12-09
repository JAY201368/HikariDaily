/**
 * 文件作用：构造增强气象证据的固定供应商请求，并对同一来源的进程内并发实施排队与取消控制。
 *
 * 模块调用关系：
 * - 上游调用方：source-loader/evidence、evidence-service 和 metadata。
 * - 下游依赖：fields 提供请求字段映射，domain/time 计算上海日期，cache/evidence-key 提供请求身份类型。
 */
import "server-only";
import type { EvidenceRequestIdentity } from "../../cache/evidence-key";
import { EVIDENCE_PROFILES, evidenceFields, type EvidenceField, type EvidenceProfile } from "./fields";
import { shanghaiDate } from "../../../domain/time";

export type ProviderRequest = { endpoint: "air" | "weather" | "singleRun"; params: URLSearchParams };
export function weatherEvidenceRequest(profile: EvidenceProfile, request: EvidenceRequestIdentity): ProviderRequest;
export function weatherEvidenceRequest(profile: EvidenceProfile, request: EvidenceRequestIdentity, now: number, selectedFields?: EvidenceField[]): ProviderRequest | null;
export function weatherEvidenceRequest(profile: EvidenceProfile, request: EvidenceRequestIdentity, now?: number, selectedFields?: EvidenceField[]): ProviderRequest | null {
  const fields = selectedFields ?? evidenceFields(profile, request.samplingPlan.pressureLevelsHpa);
  const params = new URLSearchParams({
    latitude: request.samplingPlan.points.map((p) => String(p.latitude)).join(","),
    longitude: request.samplingPlan.points.map((p) => String(p.longitude)).join(","),
    hourly: fields.map((f) => f.upstream).join(","), timezone: "Asia/Shanghai", timeformat: "unixtime", cell_selection: "nearest",
    start_date: shanghaiDate(Date.parse(request.range.start)),
    // Preceding-hour fields need the next boundary, including next-day 00:00.
    end_date: shanghaiDate(Date.parse(request.range.end)),
  });
  if (now !== undefined && (profile === "cams" || request.run.kind === "latest-composite")) {
    const day = Date.parse(`${shanghaiDate(now)}T00:00:00+08:00`);
    const horizonDays = profile === "cams" ? 7 : profile === "ecmwf" ? 15 : 16;
    const availableEnd = day + horizonDays * 86_400_000;
    if (Date.parse(request.range.end) <= day || Date.parse(request.range.start) >= availableEnd) return null;
    params.set("start_date", shanghaiDate(Math.max(day, Date.parse(request.range.start))));
    params.set("end_date", shanghaiDate(Math.min(availableEnd - 1, Date.parse(request.range.end))));
  }
  if (profile === "cams") {
    params.set("domains", "cams_global");
    return { endpoint: "air" as const, params };
  }
  params.set("models", EVIDENCE_PROFILES[profile].model);
  params.set("wind_speed_unit", "ms");
  if (request.run.kind === "exact-run") {
    // Single-runs rejects calendar-date bounds: select the UTC run, then align/filter its actual time axis.
    params.delete("start_date"); params.delete("end_date");
    params.set("run", new Date(request.run.issuedAt).toISOString().slice(0, 16));
    params.set("forecast_days", String(Math.min(16, Math.max(1, Math.ceil((Date.parse(request.range.end) - Date.parse(request.run.issuedAt)) / 86_400_000) + 1))));
    return { endpoint: "singleRun" as const, params };
  }
  return { endpoint: "weather" as const, params };
}

/** Process-wide per-origin limiter; queued work is cancelled before it starts. */
const origins = new Map<string, { active: number; queue: (() => void)[] }>();
export async function withEvidenceOrigin<T>(origin: string, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  let state = origins.get(origin);
  if (!state) { state = { active: 0, queue: [] }; origins.set(origin, state); }
  const selected = state;
  await new Promise<void>((resolve, reject) => {
    const abort = () => { const i = selected.queue.indexOf(start); if (i >= 0) selected.queue.splice(i, 1); reject(new Error("ABORTED")); };
    const start = () => { signal.removeEventListener("abort", abort); selected.active++; resolve(); };
    if (signal.aborted) return reject(new Error("ABORTED"));
    if (selected.active < 2) start();
    else { selected.queue.push(start); signal.addEventListener("abort", abort, { once: true }); }
  });
  try { if (signal.aborted) throw new Error("ABORTED"); return await work(); }
  finally { selected.active--; selected.queue.shift()?.(); }
}
