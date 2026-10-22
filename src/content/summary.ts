import type { Hour, Location, GenreAdvice, Summary } from "../domain/types";
import { toEpoch, windowStatus } from "../domain/time";
import { present, rangeLabel, unique } from "../domain/photography/shared";

function weatherText(hour: Hour): string {
  const code = hour.weather.weatherCode;
  if (!present(code)) return "天气类型未知";
  return [95, 96, 97, 99].includes(code.value) ? "雷暴类天气" : code.value <= 1 ? "晴或少云"
    : code.value <= 3 ? "多云或阴天" : [45, 48].includes(code.value) ? "雾类天气"
    : [71, 73, 75, 77, 85, 86].includes(code.value) ? "降雪类天气" : "降水类天气";
}
function conditionText(hour: Hour): string {
  const w = hour.weather;
  return `${weatherText(hour)}；${present(w.precipitation) ? `小时降水 ${w.precipitation.value} mm` : "降水未知"}；${present(w.windSpeed) ? `平均风 ${w.windSpeed.value} m/s` : "平均风未知"}；${hour.light.description}`;
}
/** P6.5: explicit date/now, risk-first, model terminology even after a time has passed. */
export function createSummary(hours: Hour[], location: Location, localDate: string,
  advice: Record<"landscape" | "portrait" | "street", GenreAdvice>, now: string | number): Summary {
  const current = toEpoch(now);
  const temperatures = hours.map((hour) => hour.weather.temperature).filter(present).map((metric) => metric.value);
  const risks = hours.flatMap((hour) => hour.risks);
  const orderedRisks = [...risks].sort((a, b) => Number(a.code === "air-quality") - Number(b.code === "air-quality") ||
    Number(Date.parse(a.end) <= current) - Number(Date.parse(b.end) <= current) || Date.parse(a.start) - Date.parse(b.start));
  const firstRisk = orderedRisks[0];
  const changes: string[] = [];
  let previous = "";
  for (const hour of hours) {
    // Weather/wind/cloud categories are changes, not noisy every-hour numeric churn.
    const w = hour.weather;
    const signature = [weatherText(hour), present(w.precipitation) ? w.precipitation.value >= 5 ? "heavy" : w.precipitation.value > 0.1 ? "wet" : "dry" : "unknown",
      present(w.windSpeed) ? w.windSpeed.value <= 3 ? "calm" : w.windSpeed.value <= 6 ? "breeze" : "wind" : "unknown", hour.light.phase, hour.light.character].join("/");
    if (signature !== previous) {
      const status = windowStatus(hour.start, hour.end, now);
      changes.push(`${rangeLabel(hour)}，${status === "past" ? "已过时段的模型预报" : status === "current" ? "当前小时模型预报" : "随后预报"}：${conditionText(hour)}`);
      previous = signature;
    }
  }
  const temperatureText = temperatures.length ? `温度模型范围 ${Math.min(...temperatures)}–${Math.max(...temperatures)}°C（覆盖 ${temperatures.length}/24 小时）。`
    : "温度数据暂无有效覆盖（0/24 小时）。";
  const primaryHour = hours.find((hour) => Date.parse(hour.end) > current) ?? hours.at(-1);
  const weather = primaryHour ? conditionText(primaryHour) : "气象依据不足。";
  const riskHeadline = firstRisk ? `${rangeLabel(firstRisk)}${Date.parse(firstRisk.end) <= current ? "已过时段模型提示" : "模型风险提示"}：${firstRisk.message} ` : "";
  const opportunities = Object.values(advice).map((item) => item.timing);
  const limitations = unique([
    ...(temperatures.length < 24 ? [`温度范围覆盖不足：${temperatures.length}/24 小时，不能视为完整全天极值。`] : []),
    ...(hours.some((hour) => !present(hour.air.referenceAqi)) ? ["部分小时空气质量未知，不据此判断空气安全。"] : []),
    ...(hours.some((hour) => !present(hour.weather.visibility)) ? ["部分小时能见度未知，不用 AQI 推导远景清晰度。"] : []),
    ...hours.flatMap((hour) => [...Object.values(hour.weather), ...Object.values(hour.air)]).flatMap((metric) =>
      metric.state === "stale" || metric.state === "conflict" || metric.notes.some((note) => /分歧|冲突/.test(note)) ? metric.notes : []),
    "天气与空气为模型预报；太阳为天文计算；拍摄建议为启发式推断。未触发风险不代表安全。",
  ]);
  return { headline: `${riskHeadline}${location.name} ${localDate}（北京时间）：${temperatureText}${weather}`,
    changes, opportunities, limitations,
    temperatureRange: { min: temperatures.length ? Math.min(...temperatures) : null,
      max: temperatures.length ? Math.max(...temperatures) : null, coveredHours: temperatures.length, totalHours: 24 } };
}
