/**
 * 文件作用：按源识别雷雨、大雨、大风和空气质量风险，再汇总到小时。户外推荐资格还检查冻雨与更严格的阵风条件，并保留触发来源。
 *
 * 模块调用关系：
 * - 上游调用方：hour-risks、windows、evidence-windows 和 content/advice 评估风险或推荐资格，domain/photography/index 转导出规则，content/interpret/levels 与 components/daily-journal/journal/window-detail 复用阈值。
 * - 下游依赖：content/interpret/hazard-words 提供风险标记文案，shared 提供读数、冻雨和去重工具，domain/normalization 与 domain/types 提供逐源输入及风险类型。
 */
import { HAZARD_WORDS } from "../../content/interpret/hazard-words";
import type { NormalizedHour, SourceRiskInput } from "../normalization";
import type { RiskNote } from "../types";
import { freezingRain, present, unique } from "./shared";

const round1 = (value: number) => String(Math.round(value * 10) / 10).replace(/\.0$/, "");

export const HEAVY_RAIN_MM = 5;
export const OUTDOOR_GUST_LIMIT_MS = 10.7;

const THUNDER_CODES = new Set([95, 96, 97, 99]);
type Range = Pick<NormalizedHour, "start" | "end">;

/** P6.2: assess a source before combining; merged primary values never veto backup hazards. */
export function assessSourceRisks(input: SourceRiskInput, range: Range): RiskNote[] {
  if (input.source.status !== "ok" && input.source.status !== "stale") return [];
  const { weather: w, air } = input;
  const results: RiskNote[] = [];
  // Callers may pass a full hour; TypeScript's Pick does not strip runtime keys.
  const add = (code: RiskNote["code"], message: string) => results.push({
    start: range.start, end: range.end, code, message, sourceIds: [input.source.id],
  });
  if (present(w.weatherCode) && THUNDER_CODES.has(w.weatherCode.value)) add("thunderstorm", `${HAZARD_WORDS.thunderstorm.label}，${HAZARD_WORDS.thunderstorm.detail}。`);
  if (present(w.precipitation) && w.precipitation.value >= HEAVY_RAIN_MM) add("heavy-rain", `${HAZARD_WORDS["heavy-rain"].label}（约 ${round1(w.precipitation.value)} 毫米/小时），${HAZARD_WORDS["heavy-rain"].action}。`);
  if ((present(w.windSpeed) && w.windSpeed.value >= 17.2) || (present(w.windGust) && w.windGust.value >= 17.2)) {
    add("strong-wind", `${HAZARD_WORDS["strong-wind"].label}（8 级或以上），${HAZARD_WORDS["strong-wind"].detail}。`);
  }
  if (present(air.referenceAqi) && air.referenceAqi.value >= 151) {
    add("air-quality", `空气不健康（美国标准 AQI ${Math.round(air.referenceAqi.value)}），${HAZARD_WORDS["air-quality"].action}。`);
  }
  return results;
}

export function assessHourRisks(hour: NormalizedHour): RiskNote[] {
  const perSource = hour.riskInputs.map((input) => assessSourceRisks(input, hour));
  return unique(perSource.flat().map((risk) => risk.code)).map((code) => {
    const matches = perSource.flat().filter((risk) => risk.code === code);
    const sourceIds = unique(matches.flatMap((risk) => risk.sourceIds));
    // Only compare sources that actually supply this hazard's inputs.
    const evaluable = hour.riskInputs.filter((input) => (input.source.status === "ok" || input.source.status === "stale") &&
      (code === "thunderstorm" ? present(input.weather.weatherCode)
        : code === "heavy-rain" ? present(input.weather.precipitation)
        : code === "strong-wind" ? present(input.weather.windSpeed) || present(input.weather.windGust)
        : present(input.air.referenceAqi)));
    const disagreement = evaluable.some((input) => !sourceIds.includes(input.source.id));
    return { ...matches[0], sourceIds,
      message: `${unique(matches.map((risk) => risk.message)).join(" ")}${disagreement ? " 两家预报对这一点有分歧，按更危险的一家算。" : ""}` };
  });
}
export const excludesOutdoor = (risks: RiskNote[]) => risks.some((risk) => risk.code !== "air-quality");

/** One qualification gate for legacy windows and evidence opportunities. Check every
 * usable source before merging, including the stricter main-recommendation limits. */
export function assessRecommendationEligibility(hour: NormalizedHour) {
  const risks = assessHourRisks(hour);
  const sources = hour.riskInputs.filter(({ source }) => source.status === "ok" || source.status === "stale");
  const weather = [{ readings: hour.weather, sourceId: null }, ...sources.map(({ weather, source }) => ({ readings: weather, sourceId: source.id }))];
  const extraBlockerRisks: RiskNote[] = [];
  const addBlocker = (code: RiskNote["code"], message: string,
    field: "weatherCode" | "windGust", matches: (reading: NormalizedHour["weather"][typeof field]) => boolean) => {
    const triggering = weather.filter(({ readings }) => matches(readings[field]));
    if (!triggering.length) return;
    const sourceIds = unique(triggering.flatMap(({ readings, sourceId }) => sourceId === null ? readings[field].sourceIds : [sourceId]));
    extraBlockerRisks.push({ start: hour.start, end: hour.end, code, message, sourceIds });
  };
  addBlocker("heavy-rain", "预报有冻雨，取消常规户外拍摄安排。", "weatherCode", freezingRain);
  addBlocker("strong-wind", "预报阵风超过10.7米/秒，暂停推荐该时段。", "windGust",
    (gust) => present(gust) && gust.value > OUTDOOR_GUST_LIMIT_MS);
  const blockers = unique([
    ...risks.filter((risk) => risk.code !== "air-quality").map((risk) => risk.message),
    ...extraBlockerRisks.map((risk) => risk.message),
  ]);
  return { eligible: blockers.length === 0, excluded: excludesOutdoor(risks), risks, blockers, extraBlockerRisks };
}
