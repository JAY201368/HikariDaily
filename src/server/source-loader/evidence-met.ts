import "server-only";
import type { SourceSnapshot } from "../../domain/normalization/snapshot";
import type { EvidenceSeries, EvidenceFailure } from "../../domain/schemas/evidence";
import { evidenceSampleTimes } from "../../domain/normalization/evidence";
import { evidenceDigest, type EvidenceRequestIdentity } from "../cache/evidence-key";
/** Preserve MET's actual coverage and shared ECMWF lineage; never infer a model run from updated_at. */
export function metSnapshotEvidence(snapshot: SourceSnapshot, request: EvidenceRequestIdentity, checkedAt?: number | null) {
  const series: EvidenceSeries[] = [], failures: EvidenceFailure[] = [];
  const point = request.samplingPlan.points.find((p) => p.latitude === request.target.latitude && p.longitude === request.target.longitude);
  if (!point) return { series, failures };
  if (!snapshot.source.fetchedAt) {
    failures.push({ sourceId: snapshot.source.id, field: null, pointId: point.id, range: request.range,
      code: snapshot.notes.at(-1) ?? "SOURCE_UNAVAILABLE", message: snapshot.notes.at(-1) ?? "MET无可用数据" });
    return { series, failures };
  }
  for (const [field, semantics] of Object.entries(snapshot.semantics)) {
    // MET symbols are a categorical approximation, not a numeric independent comparator.
    if (field === "weatherCode") continue;
    const samples = evidenceSampleTimes(request.range, false).map((time) => {
      const hour = snapshot.hours.find((h) => Date.parse(h.start) === time);
      const metric = hour?.weather[field as keyof typeof hour.weather];
      return { validTime: new Date(time).toISOString(), validRange: semantics.timing === "following-hour" ? { start: new Date(time).toISOString(), end: new Date(time + 3_600_000).toISOString() } : null,
        value: metric?.value ?? null, state: metric?.value == null ? "missing" as const : metric.state === "stale" ? "stale" as const : "ok" as const,
        reasonCode: metric?.value == null ? "OUTSIDE_RESPONSE_COVERAGE_OR_MISSING" : metric.state === "stale" ? "STALE_CACHE" : null };
    });
    const s: EvidenceSeries = { id: "pending", sourceId: snapshot.source.id, provider: snapshot.source.provider, dataset: snapshot.source.dataset,
      model: snapshot.source.model ?? "unknown", upstreamLineage: ["ecmwf-ifs"], field, pressureHpa: null,
      unit: field === "temperature" ? "°C" : field === "windFrom" ? "°" : semantics.unit, rawUnit: semantics.unit, pointId: point.id,
      grid: { requested: { latitude: point.latitude, longitude: point.longitude }, responseReference: snapshot.grid,
        nativeCell: null, nativeCellStatus: "unavailable", nativeResolutionDegrees: null, selection: "nearest", elevationM: null },
      issuedAt: null, runIdentity: "unavailable", fetchedAt: snapshot.source.fetchedAt, checkedAt: checkedAt == null ? snapshot.source.fetchedAt : new Date(checkedAt).toISOString(),
      nativeStepSeconds: null, outputStepSeconds: 3600, temporalSemantics: semantics.timing === "following-hour" ? "following-hour-sum" : "instant",
      derivation: { status: "derived", method: "MET Locationforecast后处理；分层云采用MET自身定义", inputFields: [semantics.upstreamField], references: ["https://docs.api.met.no/doc/locationforecast/datamodel.html"] },
      attributionUrl: snapshot.source.attributionUrl, notes: [...snapshot.notes,  ...(snapshot.source.issuedAt ? [`MET资料更新时间${snapshot.source.issuedAt}，不作为模式起报`] : [])], samples };
    const { id: _id, fetchedAt: _f, checkedAt: _c, ...identity } = s;
    s.id = `evidence:${evidenceDigest({ adapter: snapshot.adapterVersion, ...identity })}`;
    series.push(s);
  }
  return { series, failures };
}
