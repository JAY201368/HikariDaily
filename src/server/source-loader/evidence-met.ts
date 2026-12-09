/**
 * 文件作用：将保留的 MET 逐日快照转换为标准天气证据，保留实际覆盖、采集时钟和 ECMWF 来源谱系。
 *
 * 模块调用关系：
 * - 上游调用方：source-loader/met-retention 组装跨日证据时调用。
 * - 下游依赖：domain/normalization/evidence 提供采样时刻，cache/evidence-key 生成序列内容摘要，snapshot 与 evidence 模块提供类型。
 */
import "server-only";
import type { SourceSnapshot } from "../../domain/normalization/snapshot";
import type { EvidenceSeries, EvidenceFailure } from "../../domain/schemas/evidence";
import { evidenceSampleTimes } from "../../domain/normalization/evidence";
import { evidenceDigest, seriesContent, type EvidenceRequestIdentity } from "../cache/evidence-key";
/** Preserve MET's actual coverage and shared ECMWF lineage; never infer a model run from updated_at. */
export function metSnapshotEvidence(snapshot: SourceSnapshot, request: EvidenceRequestIdentity, checkedAt?: number | null, hours = snapshot.hours) {
  const series: EvidenceSeries[] = [], failures: EvidenceFailure[] = [];
  const point = request.samplingPlan.points.find((p) => p.latitude === request.target.latitude && p.longitude === request.target.longitude);
  if (!point) return { series, failures };
  if (!snapshot.source.fetchedAt) {
    failures.push({ sourceId: snapshot.source.id, field: null, pointId: point.id, range: request.range,
      code: snapshot.notes.at(-1) ?? "SOURCE_UNAVAILABLE", message: snapshot.notes.at(-1) ?? "MET无可用数据" });
    return { series, failures };
  }
  const byTime = new Map(hours.map(h => [Date.parse(h.start),h]));
  for (const [field, semantics] of Object.entries(snapshot.semantics)) {
    const samples = evidenceSampleTimes(request.range, false).map((time) => {
      const hour = byTime.get(time);
      const metric = hour?.weather[field as keyof typeof hour.weather];
      const capture = semantics.timing === "following-hour" ? hour?.metPeriodCapture ?? hour?.metCapture : hour?.metCapture;
      return { ...(capture ? {metCapture: capture} : {}), validTime: new Date(time).toISOString(), validRange: semantics.timing === "following-hour" ? { start: new Date(time).toISOString(), end: new Date(time + 3_600_000).toISOString() } : null,
        value: metric?.value ?? null, state: metric?.value == null ? "missing" as const : metric.state === "stale" ? "stale" as const : "ok" as const,
        reasonCode: metric?.value == null ? metric?.notes[0] ?? "OUTSIDE_RESPONSE_COVERAGE_OR_MISSING" : metric.state === "stale" ? "STALE_CACHE" : null };
    });
    const s: EvidenceSeries = { id: "pending", sourceId: snapshot.source.id, provider: snapshot.source.provider, dataset: snapshot.source.dataset,
      model: snapshot.source.model ?? "unknown", upstreamLineage: ["ecmwf-ifs"], field, pressureHpa: null,
      unit: field === "weatherCode" ? "wmo code" : field === "temperature" ? "°C" : field === "windFrom" ? "°" : semantics.unit, rawUnit: semantics.unit, pointId: point.id,
      grid: { requested: { latitude: point.latitude, longitude: point.longitude }, responseReference: snapshot.grid,
        nativeCell: null, nativeCellStatus: "unavailable", nativeResolutionDegrees: null, selection: "nearest", elevationM: null },
      issuedAt: null, runIdentity: "unavailable", fetchedAt: snapshot.source.fetchedAt, checkedAt: checkedAt == null ? snapshot.source.fetchedAt : new Date(checkedAt).toISOString(),
      nativeStepSeconds: null, outputStepSeconds: 3600, temporalSemantics: field === "weatherCode" ? "following-hour-category" : semantics.timing === "following-hour" ? "following-hour-sum" : "instant",
      derivation: { status: "derived", method: "MET Locationforecast后处理；分层云采用MET自身定义", inputFields: [semantics.upstreamField], references: ["https://docs.api.met.no/doc/locationforecast/datamodel.html"] },
      attributionUrl: snapshot.source.attributionUrl, notes: [...snapshot.notes,  ...(snapshot.source.issuedAt ? [`MET资料更新时间${snapshot.source.issuedAt}，不作为模式起报`] : [])], samples };
    const { id: _id, ...identity } = seriesContent(s);
    s.id = `evidence:${evidenceDigest({ adapter: snapshot.adapterVersion, ...identity })}`;
    for (const sample of samples) {
      if (sample.value !== null) continue;
      const start = Date.parse(sample.validTime), end = Math.min(start + 3_600_000,Date.parse(request.range.end));
      const code = sample.reasonCode!;
      const previous = failures.at(-1);
      if (previous?.field === field && previous.code === code && Date.parse(previous.range.end) === start) {
        previous.range.end = new Date(end).toISOString();
      } else failures.push({sourceId:s.sourceId,field,pointId:point.id,code,
        range:{start:sample.validTime,end:new Date(end).toISOString()},
        message:code === "MET_NOT_CAPTURED" ? "MET 在该时段尚无留存预报" : "MET 在该时段缺少字段数据"});
    }
    series.push(s);
  }
  return { series, failures };
}
