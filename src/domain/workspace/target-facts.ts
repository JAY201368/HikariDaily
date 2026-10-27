import { z } from "zod";
import type { NormalizedHour, SourceSnapshot, SourceTarget } from "../normalization";
import type { SunsetCloudField } from "../photography/sunset-input";
import type { LightAssessment, RiskNote, SolarEvents } from "../types";
import { planFieldsSchema } from "./plans";

/** Seven intersected Shanghai dates cap source calls and downstream model context; never truncate. */
export const MAX_TARGET_FACT_DAYS = 7;
export const TARGET_FACTS_VERSION = "target-facts-v1" as const;
export const targetFactsInputSchema = planFieldsSchema.pick({ location: true, shootStart: true, shootEnd: true, timezone: true }).strict();
export type TargetFactsInput = z.infer<typeof targetFactsInputSchema>;
export type FactsCoverage = "available" | "partial" | "known-not-covered" | "execution-unavailable";
export type FactsReason = "LOCATION_UNRESOLVED" | "TIME_UNRESOLVED" | "INVALID_INTERVAL" | "SPAN_TOO_LARGE"
  | "OUTSIDE_FORECAST_COVERAGE" | "SOURCE_EXECUTION_UNAVAILABLE" | "SOURCE_DISABLED" | "MISSING_FIELDS" | "STALE_VALUES" | "SOURCE_CONFLICT";
export type TargetFactsHour = NormalizedHour & {
  /** Original hour bounds/metrics remain intact. Never prorate cumulative rain or gusts. */
  overlap: { start: string; end: string };
  light: LightAssessment;
  risks: RiskNote[];
};
export interface TargetFactsDay {
  target: SourceTarget;
  coverage: FactsCoverage;
  reasons: FactsReason[];
  solar: SolarEvents;
  hours: TargetFactsHour[];
  /** Complete source snapshots retain exact per-field coverage, semantics, grid and fetch/issue time. */
  snapshots: SourceSnapshot[];
  sunset: SunsetCloudField | null;
  mode: "live" | "fixture" | "not-requested" | "unavailable";
  cacheStatus: "shared-configured" | "degraded" | "unused";
  warnings: string[];
}
export interface TargetFacts {
  version: typeof TARGET_FACTS_VERSION;
  rulesVersion: string;
  generatedAt: string;
  timezone: "Asia/Shanghai";
  request: TargetFactsInput;
  status: FactsCoverage | "unresolved" | "too-large";
  reasons: FactsReason[];
  /** Known hazards outrank missing fields, including hazards from a disagreeing backup source. */
  priority: "risk" | "unknown" | "clear";
  days: TargetFactsDay[];
  hours: TargetFactsHour[];
}
