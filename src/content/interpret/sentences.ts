/**
 * 文件作用：把逐时天气、已有推荐和风险拼成短句，供日刊逐小时浏览。
 *
 * 模块调用关系：
 * - 上游调用方：content/interpret/index 调用并转导出 hourSentence。
 * - 下游依赖：hour-conditions 提供降水、风和风险短句，genres 提供题材名与降水窗口判断，levels 提供风力分档，domain/photography/shared 提供读数和时间格式化。
 */
import type { Genre, GenreAdvice, Hour, RiskNote } from "../../domain/types";
import { present, timeLabel } from "../../domain/photography/shared";
import { GENRE_NAMES, rainy } from "./genres";
import { windLevels, type HourReadings } from "./levels";
import { activeRiskCodes, joinClauses, precipitationNote, rainChanceNote, riskClause, windNote } from "./hour-conditions";

const GENRES: Genre[] = ["landscape", "portrait", "street"];

function overlaps(hour: Hour, range: { start: string; end: string }): boolean {
  return Date.parse(range.start) < Date.parse(hour.end) && Date.parse(hour.start) < Date.parse(range.end);
}

/** Describes existing readings and rule results; does not score or create recommendations. */
export function hourSentence(readings: HourReadings, hour: Hour, risks: RiskNote[] = hour.risks,
  advice?: Record<Genre, GenreAdvice>): string[] {
  const { sky, rain, temperature, visibility, light } = readings;
  const precipitation = precipitationNote(hour, readings);
  const w = hour.weather;
  const levels = windLevels(w.windSpeed, w.windGust);
  const snow = sky.key === "snow" || rain.key === "snow";
  const wind = windNote(levels, snow);
  const codes = activeRiskCodes(hour, risks);
  const outdoorRisk = codes.find(code => code !== "air-quality");
  const weather = outdoorRisk === "thunderstorm" || sky.key === "thunder" ? "有雷雨预报"
    : sky.key === "sleet" || sky.key === "snow" ? sky.label
    : outdoorRisk === "heavy-rain" ? "有降雨"
    : precipitation ? rain.key === "none" || rain.key === "unknown" || sky.key === "showers" ? sky.label : rain.label
    : sky.key === "unknown" && rain.key === "unknown" ? "这一小时没有天气和降水预报" : sky.label;
  const first = `${weather}，${temperature.key === "unknown" ? "气温没有预报" : `气温 ${temperature.label}`}。`;
  const leadHazard = sky.key === "thunder" ? "thunderstorm" : sky.key === "sleet" || snow ? undefined : outdoorRisk;
  const second = leadHazard ? `${riskClause(leadHazard)}。`
    : precipitation ?? wind ?? (present(w.visibility) && w.visibility.value < 10000 ? visibility.detail : light.short);
  const sentences = [first, second];
  const remaining = codes.filter(code => code !== leadHazard);
  if (remaining.length) sentences.push(`这一小时${joinClauses(remaining.map(riskClause))}`);
  else if (wind && precipitation && !leadHazard && sky.key !== "sleet") sentences.push(wind);
  else if (!codes.length && !precipitation && rain.key === "none" &&
    present(w.precipitationProbability) && w.precipitationProbability.value >= 20) {
    sentences.push(rainChanceNote(rain, w.precipitationProbability.value, levels.strongerGust ?? levels.average ?? 0));
  }
  if (!codes.length && advice && !precipitation) {
    const genres = GENRES.filter((genre) => advice[genre].recommendedWindows.some((range) => !rainy(range) && overlaps(hour, range)));
    const best = genres.filter(genre => advice[genre].recommendedWindows[0] && overlaps(hour, advice[genre].recommendedWindows[0]));
    const suitable = genres.filter(genre => !best.includes(genre));
    if (best.length) {
      const groups = new Map<string, Genre[]>();
      for (const genre of best) {
        const window = advice[genre].recommendedWindows[0];
        const start = Math.max(Date.parse(hour.start), Date.parse(window.start)), end = Math.min(Date.parse(hour.end), Date.parse(window.end));
        const partial = start !== Date.parse(hour.start) || end !== Date.parse(hour.end);
        const span = partial ? `${timeLabel(new Date(start).toISOString())}–${timeLabel(new Date(end).toISOString())}` : "";
        groups.set(span, [...(groups.get(span) ?? []), genre]);
      }
      const text = [...groups].map(([span, names]) => `${span ? `${span}是` : "这是"}今天拍${names.map(genre => GENRE_NAMES[genre]).join("、")}最好的时段。`).join("");
      if (sentences.length < 3) sentences.push(text);
      else sentences[2] += text;
    }
    if (suitable.length) {
      const text = `这一小时适合拍${suitable.map(genre => GENRE_NAMES[genre]).join("、")}。`;
      if (sentences.length < 3) sentences.push(text);
      else sentences[1] += text;
    }
  }
  return sentences;
}
