import { SUNSET_REVIEW_NOTE, SUNSET_WORDS } from "../../content/interpret/sunset-words";
import type { NormalizedDay } from "../normalization";
import { SOURCE_IDS } from "../normalization";
import { toEpoch } from "../time";
import type { Opportunity, SolarEvents } from "../types";
import { hasConflict, metricLimitations, present, unique } from "./shared";

export const SUNSET_LIMITATION = "只看了头顶附近的云，西边远处有没有云缝、地平线有没有遮挡，要到现场看。";
/** Internal uncalibrated components, exposed for threshold regression tests only. */
export function scoreSunsetConditions(low: number, mid: number, high: number, visibility: number, rain: number) {
  const T = Math.max(mid, high);
  const cloudScore = T < 10 ? 0 : T < 30 ? 15 : T <= 70 ? 35 : T <= 90 ? 25 : 10;
  const lowScore = low <= 20 ? 35 : low <= 40 ? 25 : low <= 65 ? 10 : 0;
  const visibilityScore = visibility >= 20000 ? 20 : visibility >= 10000 ? 15 : visibility >= 5000 ? 5 : 0;
  const rainScore = rain <= 0.1 ? 10 : rain <= 0.5 ? 5 : 0;
  const score = cloudScore + lowScore + visibilityScore + rainScore;
  const level = (score < 20 ? 1 : score < 40 ? 2 : score < 60 ? 3 : score < 80 ? 4 : 5) as 1 | 2 | 3 | 4 | 5;
  return { T, cloudScore, lowScore, visibilityScore, rainScore, score, level };
}
function sunsetSummary(T: number, low: number, rain: number, level: NonNullable<Opportunity["level"]>, passed: boolean): string {
  const words = SUNSET_WORDS[level];
  if (passed) {
    const cause = rain >= 1 ? "当时日落前后有雨，" : low >= 80 ? "当时低云很厚，" : T < 10 ? "当时缺少能被染色的云，" : "";
    return `${cause}${words.retrospective}；${SUNSET_REVIEW_NOTE}`;
  }
  const cause = rain >= 1 ? "日落前后在下雨，" : low >= 80 ? "低云很厚，夕阳照不进来，"
    : T < 10 ? "天很干净，但没有能被染色的云，" : T > 90 ? level >= 3 ? "高处的云几乎铺满，西边地平线的云缝会影响颜色，" : "天上几乎全是厚云，夕阳照不进来，"
    : level >= 4 ? "高处有云、低处不挡光，" : "";
  return `${cause}${words.prospect}。`;
}
/** P6.4: strict primary inputs, ordered caps, independent unknown state. */
export function assessSunsetOpportunity(day: NormalizedDay, solar: SolarEvents, now: string | number): Opportunity {
  const current = toEpoch(now);
  const targetTime = solar.sunset;
  const limitations = [SUNSET_LIMITATION,
    ...(targetTime && current >= Date.parse(targetTime) ? ["今天的日落已经过去，这里是当时的条件。"] : [])];
  const unknown = (reason: string): Opportunity => ({ status: "unknown", level: null, confidence: null,
    label: SUNSET_WORDS.unknown.label, targetTime, reasons: [reason], limitations, sourceIds: [] });
  if (!targetTime || !Number.isFinite(Date.parse(targetTime))) return unknown("今天的日落时间算不出来。");
  const sunset = Date.parse(targetTime);
  const hour = day.hours.find((item) => Date.parse(item.start) <= sunset && sunset < Date.parse(item.end));
  const primary = day.sources.find((source) => source.id === SOURCE_IDS.weather);
  if (!hour || !primary || !["ok", "stale"].includes(primary.status) || primary.fetchedAt === null ||
    current - Date.parse(primary.fetchedAt) > 3 * 3600000 || primary.validFrom === null || primary.validTo === null ||
    Date.parse(primary.validFrom) > Date.parse(hour.start) || Date.parse(primary.validTo) < Date.parse(hour.end)) {
    return unknown("日落那一小时的天气预报太旧或没有覆盖到，暂时判断不了。");
  }
  const w = hour.primaryWeather;
  const metrics = [w.cloudLow, w.cloudMid, w.cloudHigh, w.visibility, w.precipitation];
  if (metrics.some((metric) => !present(metric))) return unknown("日落那一小时缺少云、能见度或降水的预报，暂时判断不了。");
  const [low, mid, high, visibility, rain] = metrics.map((metric) => metric.value!);
  const { T, cloudScore, lowScore, visibilityScore, level: baseLevel } = scoreSunsetConditions(low, mid, high, visibility, rain);
  let level = baseLevel;
  const reasons = [
    T < 10 ? "高处几乎没有云，天上没有能被夕阳染色的云。" : T > 90 ? `高处的云几乎铺满（约 ${T}%），${low <= 40 ? "要靠西边地平线的缝把光漏进来" : "光不容易透过来"}。`
      : `高处有约 ${T}% 的云，${cloudScore >= 25 ? "有足够的云能被夕阳染色" : "能被染色的云不多"}。`,
    low >= 80 ? `低云很厚（约 ${low}%），夕阳多半照不进来。` : `低云约 ${low}%，${lowScore >= 25 ? "不太挡光" : "可能挡住夕阳"}。`,
    `能见度约 ${(visibility / 1000).toFixed(visibility >= 10000 ? 0 : 1)} 公里，${visibilityScore >= 15 ? "远处通透" : "远处偏灰，颜色会淡一些"}。`,
    rain > 0.1 ? `日落前后有雨（约 ${Math.round(rain * 10) / 10} 毫米/小时），颜色会被冲淡。` : "日落前后基本不下雨。"];
  if (T < 10 || low >= 80 || rain >= 1) {
    level = Math.min(level, 2) as typeof level;
  }
  // A stale enum can conceal conflict: normalization keeps the latter in notes.
  const conflict = [hour.weather.cloudTotal, hour.weather.precipitation].some(hasConflict);
  const stale = primary.status === "stale" || metrics.some((metric) => metric.state === "stale");
  if (conflict || stale) {
    level = Math.min(level, 3) as typeof level;
    reasons.push(...(conflict ? ["两家天气预报对日落时的云和雨说法不一，这个判断要打折扣。"] : []),
      ...(stale ? ["日落时的预报是早些时候存下的，这个判断要打折扣。"] : []));
  }
  reasons.unshift(sunsetSummary(T, low, rain, level, current >= sunset));
  return { status: "assessed", level, label: SUNSET_WORDS[level].label,
    targetTime, confidence: conflict || stale ? "low" : "medium", reasons,
    limitations: unique([...limitations, ...metricLimitations([...metrics, hour.weather.cloudTotal, hour.weather.precipitation])]),
    sourceIds: unique([...metrics.flatMap((metric) => metric.sourceIds),
      ...(conflict ? [hour.weather.cloudTotal, hour.weather.precipitation].flatMap((metric) =>
        [...metric.sourceIds, ...(metric.alternatives ?? []).map((alternative) => alternative.sourceId)]) : [])]) };
}
