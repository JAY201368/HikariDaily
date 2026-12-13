/**
 * 文件作用：为气象请求及证据内容生成稳定的缓存键和摘要。采集或检查时钟本身不改变分析身份，证据内容和陈旧状态会影响身份。
 *
 * 模块调用关系：
 * - 上游调用方：source-loader 的证据加载、元数据和校验模块，weather-evidence 供应商适配，以及 journal 的读版、调度与持久化模块。
 * - 下游依赖：weather-evidence/fields 提供供应商字段定义，domain/schemas/evidence 与 domain/normalization/snapshot 提供类型。
 */
import "server-only";
import { createHash } from "node:crypto";
import type { EvidenceSeries, EvidenceRun, SamplingPlan, WeatherEvidence } from "../../domain/schemas/evidence";
import type { SourceTarget } from "../../domain/normalization/snapshot";
import type { EvidenceProfile } from "../providers/weather-evidence/fields";
import { EVIDENCE_ADAPTER_VERSION, EVIDENCE_PROFILES, evidenceFields } from "../providers/weather-evidence/fields";

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, canonical(v)]));
  return value;
}
export function evidenceDigest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}
export type EvidenceRequestIdentity = { target: SourceTarget; range: { start: string; end: string }; samplingPlan: SamplingPlan; run: EvidenceRun };
export function evidenceCacheKey(profile: EvidenceProfile, request: EvidenceRequestIdentity): string {
  const effectiveRun = profile === "cams" ? { kind: "latest-composite" } : request.run;
  return `weather-evidence-v1:${evidenceDigest({ adapter: EVIDENCE_ADAPTER_VERSION, profile,
    endpoint: profile === "cams" ? "air" : effectiveRun.kind === "exact-run" ? "singleRun" : "weather",
    ...request, run: effectiveRun, model: EVIDENCE_PROFILES[profile].model,
    fields: evidenceFields(profile, request.samplingPlan.pressureLevelsHpa), timezone: "Asia/Shanghai", units: "metric", cellSelection: "nearest" })}`;
}
export function seriesContent({ fetchedAt: _f, checkedAt: _c, ...series }: EvidenceSeries) {
  if (series.sourceId !== "met-norway") return series;
  return { ...series, samples: series.samples.map(sample => {
    if (!sample.metCapture) return sample;
    const { fetchedAt: _download, validatedAt: _validation, ...facts } = sample.metCapture;
    return { ...sample, metCapture: facts };
  }) };
}
/** Fetch/check clocks never cause a new analysis identity. Staleness and evidence content do. */
export function weatherEvidenceId(evidence: Omit<WeatherEvidence, "id">): string {
  const { id: _id, ...content } = evidence as WeatherEvidence;
  return `weather:${evidenceDigest({ ...content,
    series: evidence.series.map(seriesContent),
  })}`;
}
