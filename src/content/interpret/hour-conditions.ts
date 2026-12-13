/**
 * 文件作用：根据逐时读数整理天空、降水概率、风、远景和有效风险的说明片段，供多处逐时解读复用。
 *
 * 模块调用关系：
 * - 上游调用方：components/daily-journal/journal/instruments 使用天气说明，interpret/devices、hour-detail 和 sentences 用于拼装各自文案。
 * - 下游依赖：levels 格式化天气影响和风力，hazard-words 提供风险用语，domain/photography/shared 检查读数是否可用。
 */
import type { Hour, RiskNote } from "../../domain/types";
import { present } from "../../domain/photography/shared";
import { HAZARD_WORDS } from "./hazard-words";
import { rainEffect, visibilityEffect, windEffect, windLevels, type HourReadings } from "./levels";

const PRECIPITATION_SKIES = ["drizzle", "rain", "showers", "snow", "sleet", "thunder"];
const RISK_ORDER: RiskNote["code"][] = ["thunderstorm", "heavy-rain", "strong-wind", "air-quality"];

export const precipitationSky = (key: string) => PRECIPITATION_SKIES.includes(key);
export const clause = (sentence: string) => sentence.replace(/。$/u, "");
export const joinClauses = (clauses: string[]) => `${clauses.map(clause).join("；")}。`;

export function activeRiskCodes(hour: Hour, risks = hour.risks, marks: string[] = []) {
  const active = risks.filter(risk => Date.parse(risk.start) < Date.parse(hour.end) && Date.parse(hour.start) < Date.parse(risk.end));
  return RISK_ORDER.filter(code => active.some(risk => risk.code === code) ||
    marks.includes(HAZARD_WORDS[code].label) || marks.includes(riskClause(code)));
}
export const riskClause = (code: RiskNote["code"]) => `${HAZARD_WORDS[code].label}，${HAZARD_WORDS[code].action}`;

/** Amount is an hourly total, while the weather type can still describe snow or rain with a zero total. */
export function precipitationNote(hour: Hour, { sky, rain }: HourReadings): string | null {
  if (["snow", "sleet", "thunder"].includes(sky.key)) return sky.detail;
  if (rain.key === "snow") return rain.detail;
  const amount = hour.weather.precipitation;
  if (present(amount) && amount.value > 0) {
    const { average, strongerGust } = windLevels(hour.weather.windSpeed, hour.weather.windGust);
    const level = strongerGust ?? average ?? 0;
    if (level >= 8) return `${rain.label}。`;
    if (sky.key === "showers" && (rain.key === "trace" || rain.key === "light")) return sky.detail;
    if (rain.key === "light" && level >= 5) {
      return "细雨落在街面，可在屋檐下取景，镜头前记得擦水。";
    }
    return `${rainEffect(amount.value)}。`;
  }
  return precipitationSky(sky.key) ? sky.detail : null;
}

export function rainChanceNote(rain: HourReadings["rain"], chance: number, level: number): string {
  if (chance >= 40 && level >= 6) {
    const preparation = level < 8 ? "，给相机备好防雨罩" : "";
    return `降水概率 ${Math.round(chance)}%${preparation}。`;
  }
  return rain.detail;
}

export function distantViewMeaning(hour: Hour, reading: HourReadings["visibility"]): string {
  const { visibility, humidity, weatherCode } = hour.weather;
  const effect = visibilityEffect(visibility, humidity, weatherCode);
  return effect ? `${effect}。` : reading.detail;
}

export function skyMeaning(hour: Hour, { sky }: HourReadings): string {
  if (hour.light.phase === "night") {
    if (sky.key === "partly") return "夜空只浮着几片云。";
    if (sky.key === "cloudy") return "夜里云层渐厚，偶尔露出一线天色。";
    if (sky.key === "overcast") return "厚云铺满夜空。";
  }
  const visibility = hour.weather.visibility;
  return sky.key === "fog" && present(visibility) && visibility.value >= 1000
    ? "天气类型报雾。" : sky.detail;
}

export function windNote({ average, strongerGust }: ReturnType<typeof windLevels>, snow: boolean): string | null {
  const gust = strongerGust !== null && strongerGust >= 3 ? strongerGust : null;
  const level = gust ?? average ?? 0;
  if (level < 3) return null;
  const effect = snow && level === 6 ? "大风刮过，树枝剧烈晃动，脚架和灯架注意防倒" : windEffect(level);
  return gust === null ? `${effect}。` : `阵风可达 ${gust} 级，${effect}。`;
}
