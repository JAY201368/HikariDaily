/**
 * 文件作用：基础摄影规则的组合入口，按显式时刻组织逐时光线、风险、题材建议、晚霞和摘要，返回公开简报字段。也转导出证据版摄影与物理晚霞能力。
 *
 * 模块调用关系：
 * - 上游调用方：src 内暂无直接引用。tests/unit/photography.test.ts 和 tests/fixtures/interpret-helpers.ts 等测试模块使用该入口。
 * - 下游依赖：context 校验输入，hour-light、hour-risks、hours、genre、sunset 和 windows 提供规则与题材编排。
 *   content/interpret 和 content/summary 生成解读与摘要，并转导出 evidence-analysis、evidence-windows、evidence-sampling、evidence-types 和 sunset-physics 等能力。
 */
import type { NormalizedDay } from "../normalization";
import type { GenreAdvice, Location, SolarEvents } from "../types";
import { RULES_VERSION } from "../schemas";
import { createSummary } from "../../content/summary";
import { createInterpretation } from "../../content/interpret";
import { validatePhotographyContext } from "./context";
import { analyzeHourlyLight } from "./hour-light";
import { analyzeHourlyRisks } from "./hour-risks";
import { assemblePhotographyHours } from "./hours";
import { analyzeGenreAdvice } from "./genre";
import { assessSunsetOpportunity } from "./sunset";
import { GENRES } from "./windows";
import type { SunsetCloudField } from "./sunset-input";

export { assessLight, assessLightAtPosition } from "./light";
export { assessHourRisks, assessSourceRisks, excludesOutdoor } from "./risks";
export { assessSunsetOpportunity } from "./sunset";
export { validatePhotographyContext } from "./context";
export { analyzeHourlyLight } from "./hour-light";
export { analyzeHourlyRisks } from "./hour-risks";
export { assemblePhotographyHours } from "./hours";
export { analyzeGenreAdvice } from "./genre";
export { analyzeEvidencePhotography, validateEvidencePhotographyParameters } from "./evidence-analysis";
export { projectEvidenceWindows, qualifyEvidenceWindow } from "./evidence-windows";
export { readingsAt, type EvidenceReading } from "./evidence-sampling";
export { assessRecommendationEligibility } from "./risks";
export * from "./evidence-types";
export * from "./sunset-physics";

/** T07 entry: no IO/implicit clock; returns existing Briefing fields, no internal scores. */
export function analyzePhotography(day: NormalizedDay, solar: SolarEvents, location: Location, now: string | number, sunset?: SunsetCloudField) {
  validatePhotographyContext(day, location, now);
  const hours = assemblePhotographyHours(day, analyzeHourlyLight(day, solar, location), analyzeHourlyRisks(day));
  const sunsetOpportunity = assessSunsetOpportunity(day, solar, now, sunset);
  const advice = Object.fromEntries(GENRES.map((genre) => [genre,
    analyzeGenreAdvice(day, solar, location, genre, now, sunsetOpportunity)])) as Record<typeof GENRES[number], GenreAdvice>;
  const sources = sunset ? [...day.sources, sunset.source] : day.sources;
  const interpretation = createInterpretation({ hours, solar, advice, sunsetOpportunity, sources, now, location });
  return { rulesVersion: RULES_VERSION, hours, sunsetOpportunity, advice,
    summary: createSummary(hours, advice, interpretation), interpretation };
}
