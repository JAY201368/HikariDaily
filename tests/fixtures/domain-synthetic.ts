import { LocationSchema, OpportunitySchema, SourceSchema } from "../../src/domain/schemas";

/** Artificial rule inputs for isolated domain tests. */
export function missingMetric() {
  return { value: null, state: "missing" as const, sourceIds: [], notes: ["人工合成：无天气数据"] };
}

export const syntheticLocation = LocationSchema.parse({
  id: "geonames:1796236", name: "人工合成上海样例", administrativePath: ["上海市"],
  granularity: "city", latitude: 31.2304, longitude: 121.4737, timezone: "Asia/Shanghai",
});

export const syntheticSource = SourceSchema.parse({
  id: "synthetic-weather", provider: "人工合成", dataset: "无数据契约样例", model: null, kind: "forecast",
  fetchedAt: null, issuedAt: null, validFrom: null, validTo: null, nativeResolution: null,
  attributionUrl: "https://example.com/synthetic", status: "failed",
});

export const unknownOpportunity = OpportunitySchema.parse({
  status: "unknown", level: null, label: "暂无法判断", targetTime: null,
  confidence: null, reasons: [], limitations: ["人工合成：缺少必要条件"], sourceIds: [],
});
