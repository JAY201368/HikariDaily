import type { NormalizedDay } from "../normalization";
import { SOURCE_IDS } from "../normalization";
import { toEpoch } from "../time";
import type { Opportunity, SolarEvents } from "../types";
import { hasConflict, metricLimitations, present, unique } from "./shared";

export const SUNSET_LIMITATION = "仅基于本地预报条件，未验证西向远方云场与现场遮挡";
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
/** P6.4: strict primary inputs, ordered caps, independent unknown state. */
export function assessSunsetOpportunity(day: NormalizedDay, solar: SolarEvents, now: string | number): Opportunity {
  const current = toEpoch(now);
  const targetTime = solar.sunset;
  const limitations = [SUNSET_LIMITATION, "初版启发式未经统计校准，等级不是发生概率，也不保证出现晚霞。",
    ...(targetTime && current >= Date.parse(targetTime) ? ["对应日落时段的模型推断，非实况；今天该日落时刻已过。"] : [])];
  const unknown = (reason: string): Opportunity => ({ status: "unknown", level: null, confidence: null,
    label: "暂无法判断", targetTime, reasons: [reason], limitations, sourceIds: [] });
  if (!targetTime || !Number.isFinite(Date.parse(targetTime))) return unknown("缺少有效日落时间。");
  const sunset = Date.parse(targetTime);
  const hour = day.hours.find((item) => Date.parse(item.start) <= sunset && sunset < Date.parse(item.end));
  const primary = day.sources.find((source) => source.id === SOURCE_IDS.weather);
  if (!hour || !primary || !["ok", "stale"].includes(primary.status) || primary.fetchedAt === null ||
    current - Date.parse(primary.fetchedAt) > 3 * 3600000 || primary.validFrom === null || primary.validTo === null ||
    Date.parse(primary.validFrom) > Date.parse(hour.start) || Date.parse(primary.validTo) < Date.parse(hour.end)) {
    return unknown("日落小时的主源不在允许缓存年龄／有效范围内。");
  }
  const w = hour.primaryWeather;
  const metrics = [w.cloudLow, w.cloudMid, w.cloudHigh, w.visibility, w.precipitation];
  if (metrics.some((metric) => !present(metric))) return unknown("主源日落小时的低／中／高云、能见度或降水缺失，不能跨源拼补。");
  const [low, mid, high, visibility, rain] = metrics.map((metric) => metric.value!);
  const { T, cloudScore, lowScore, visibilityScore, rainScore, level: baseLevel } = scoreSunsetConditions(low, mid, high, visibility, rain);
  let level = baseLevel;
  const reasons = [`中高云最大覆盖 ${T}%，可着色云层支持${cloudScore >= 25 ? "较多" : "有限"}。`,
    `低云 ${low}%，${lowScore >= 25 ? "本地遮挡相对较少" : "可能遮挡日落光路"}。`,
    `能见度 ${(visibility / 1000).toFixed(1)} km，${visibilityScore >= 15 ? "支持本地通透条件" : "通透条件受限"}。`,
    `小时降水 ${rain} mm，${rainScore === 10 ? "本地降水限制较少" : "存在降水限制"}。`];
  if (T < 10 || low >= 80 || rain >= 1) {
    level = Math.min(level, 2) as typeof level;
    reasons.push(...(T < 10 ? ["中高云不足，可着色云层少，等级上限为偏低。"] : []),
      ...(low >= 80 ? ["低云明显遮挡，等级上限为偏低。"] : []), ...(rain >= 1 ? ["降水达到 1 mm，等级上限为偏低。"] : []));
  }
  // A stale enum can conceal conflict: normalization keeps the latter in notes.
  const conflict = [hour.weather.cloudTotal, hour.weather.precipitation].some(hasConflict);
  const stale = primary.status === "stale" || metrics.some((metric) => metric.state === "stale");
  if (conflict || stale) {
    level = Math.min(level, 3) as typeof level;
    reasons.push(...(conflict ? ["日落小时总云量／降水存在多源显著分歧，等级最多一般，依据置信度低。"] : []),
      ...(stale ? ["必要输入使用允许展示的旧缓存，等级最多一般，依据置信度低。"] : []));
  }
  return { status: "assessed", level, label: ["很低", "偏低", "一般", "较高", "很高"][level - 1],
    targetTime, confidence: conflict || stale ? "low" : "medium", reasons,
    limitations: unique([...limitations, ...metricLimitations([...metrics, hour.weather.cloudTotal, hour.weather.precipitation])]),
    sourceIds: unique([...metrics.flatMap((metric) => metric.sourceIds),
      ...(conflict ? [hour.weather.cloudTotal, hour.weather.precipitation].flatMap((metric) =>
        [...metric.sourceIds, ...(metric.alternatives ?? []).map((alternative) => alternative.sourceId)]) : [])]) };
}
