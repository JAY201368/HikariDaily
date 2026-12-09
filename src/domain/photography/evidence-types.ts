/**
 * 文件作用：定义证据版摄影推断的版本、默认参数和数据契约，涵盖光线分项、题材机会、风险资格、窗口与各题材的时态状态。
 *
 * 模块调用关系：
 * - 上游调用方：evidence-analysis、evidence-light、evidence-opportunities、evidence-windows、fusion 和 sunset-physics 复用契约，content/interpret/evidence 解读结果。
 *   server/journal 的 generation、reader/applicability 和 store/reuse 读取类型，domain/photography/index 转导出契约。
 * - 下游依赖：domain/schemas/evidence 提供天气证据类型，domain/types 提供题材、风险与太阳事件类型。
 */
import type { WeatherEvidence } from "../schemas/evidence";
import type { Genre, RiskNote, SolarEvents } from "../types";

export type EvidenceRange = { start: string; end: string };
export type PhotographyGoal = "distant-layers" | "low-angle-relief" | "fog-layers" | "soft-portrait" |
  "hard-light-portrait" | "rim-light-portrait" | "street-shadows" | "rain-reflections" | "street-colour" | "blue-city";
export type EvidencePhotographyParameters = {
  parameterVersion: string;
  directFraction: number; diffuseFraction: number; clearCloudPercent: number; thickCloudPercent: number;
  lowLayerHeightM: number; clearVisibilityM: number; distantVisibilityM: number; fogVisibilityM: number;
  fogHumidityPercent: number; clearAod: number; hazyAod: number; cloudChangePercent: number;
  fractionChange: number; lowSunDegrees: number; hardSunDegrees: number; minimumMinutes: number;
};
/** Interpretable engineering rules retained after T09's eight-case goal/threshold
 * sensitivity review. Eye2Sky has no subject/image-value truth for a statistical
 * fit; see research/interpretation/evaluation/photography-case-review.json.
 * Hazard thresholds live in risks.ts and are separate from aesthetic parameters. */
export const DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS: Readonly<EvidencePhotographyParameters> = Object.freeze({
  parameterVersion: "photo-opportunity-parameters-v1-uncalibrated",
  directFraction: 0.65, diffuseFraction: 0.35, clearCloudPercent: 25, thickCloudPercent: 75,
  lowLayerHeightM: 3000, clearVisibilityM: 20000, distantVisibilityM: 10000, fogVisibilityM: 5000,
  fogHumidityPercent: 90, clearAod: 0.15, hazyAod: 0.4, cloudChangePercent: 30,
  fractionChange: 0.25, lowSunDegrees: 30, hardSunDegrees: 20, minimumMinutes: 15,
});
export const EVIDENCE_PHOTOGRAPHY_MODEL_VERSION = "evidence-photography-v2";
export type EvidencePhotographyModelVersion = "evidence-photography-v1" | "evidence-photography-v2";
export const EVIDENCE_PHOTOGRAPHY_SCHEMA_VERSION = "photography-analysis-v1";
export type LightComponent<T extends string> = {
  state: "assessed" | "unknown"; value: T | null; reasons: string[]; evidenceIds: string[];
};
export type EvidenceLight = {
  kind: "inference"; range: EvidenceRange; altitude: number | null; azimuth: number | null;
  phase: "night" | "blue" | "golden" | "day" | "twilight" | "unknown";
  directDiffuse: LightComponent<"direct" | "diffuse" | "mixed" | "twilight">;
  contrast: LightComponent<"strong" | "soft" | "moderate">;
  transparency: LightComponent<"clear" | "hazy" | "mixed">;
  change: LightComponent<"changing" | "steady">;
  reasons: string[]; evidenceIds: string[]; unknowns: string[]; approximations: string[];
};
export type EvidenceWindowSegment = {
  range: EvidenceRange;
  level: 1 | 2 | 3 | 4 | 5;
  phase: EvidenceLight["phase"];
  directDiffuse: EvidenceLight["directDiffuse"]["value"];
  contrast: EvidenceLight["contrast"]["value"];
  transparency: EvidenceLight["transparency"]["value"];
  change: EvidenceLight["change"]["value"];
  reasons: string[];
  unknowns: string[];
};
export type EvidenceWindowRiskInterval = {
  range: EvidenceRange;
  code: RiskNote["code"];
  blocking: boolean;
  messages: string[];
  sourceIds: string[];
};
export type EvidenceWindow = {
  segments?: EvidenceWindowSegment[];
  riskIntervals?: EvidenceWindowRiskInterval[];
  id: string; opportunityId: string; genre: Genre; range: EvidenceRange;
  status: "future" | "ongoing" | "past"; remainingRange: EvidenceRange | null; remainingMinutes: number;
  qualification: "eligible" | "blocked" | "unknown";
  selection: "main" | "waiting" | "candidate" | "record";
  short: boolean; level: 1 | 2 | 3 | 4 | 5; reasons: string[]; blockers: string[]; evidenceIds: string[];
  /** Unmodified forecast intervals and granularity remain traceable through these IDs. */
  weatherCoverage: { evidenceId: string; validTime: string; validRange: EvidenceRange | null;
    nativeStepSeconds: number | null; outputStepSeconds: number | null }[];
  astronomicalRanges: { phase: "blue" | "golden"; range: EvidenceRange }[];
};
export type EvidenceOpportunity = {
  id: string; genre: Genre; goal: PhotographyGoal; title: string; action: string; alternative: string;
  kind: "inference"; level: 1 | 2 | 3 | 4 | 5; windowIds: string[]; reasons: string[];
  evidenceIds: string[]; unknowns: string[]; approximations: string[];
};
export type EvidencePhotographyInput = {
  evidence: WeatherEvidence;
  /** Same-target single-day solar contract; validated against calculateSolarEvents. */
  solar: SolarEvents; now: string | number; pointId: string; goals?: PhotographyGoal[];
  parameters?: EvidencePhotographyParameters;
};
export type EvidencePhotographyAnalysis = {
  schemaVersion: typeof EVIDENCE_PHOTOGRAPHY_SCHEMA_VERSION; modelVersion: EvidencePhotographyModelVersion;
  parameterVersion: string; inputHash: string; assessedAt: string; assessedRange: EvidenceRange;
  coverage: WeatherEvidence["actualCoverage"]; state: "assessed" | "partial" | "unknown";
  components: EvidenceLight[]; reasons: string[]; evidenceIds: string[]; opportunities: EvidenceOpportunity[]; windows: EvidenceWindow[];
  risks: RiskNote[]; unknowns: string[]; approximations: string[];
  eligibility: { range: EvidenceRange; qualification: EvidenceWindow["qualification"]; blockers: string[];
    unknowns: string[]; evidenceIds: string[] }[];
  astronomicalRanges: { phase: "blue" | "golden"; range: EvidenceRange }[];
  selection: { main: string[]; next: string[]; waiting: string[]; records: string[]; state: "available" | "short-only" | "blocked" | "unknown" | "no-opportunity" };
  genres: Record<Genre, { state: "available" | "blocked" | "short-only" | "no-opportunity" | "unknown"; opportunityIds: string[];
    mainWindowIds: string[]; waitingWindowIds: string[]; nextWindowId: string | null }>;
};
