import type { Genre, GenreAdvice, Hour, RiskNote } from "../../domain/types";
import { present } from "../../domain/photography/shared";
import { GENRE_NAMES, rainy } from "./genres";
import { windEffect, windLevel, type HourReadings } from "./levels";

const RISK_TEXT: Record<RiskNote["code"], string> = {
  thunderstorm: "可能有雷雨，别在空旷处和高处停留",
  "heavy-rain": "雨势较大，别安排户外拍摄",
  "strong-wind": "风很大，别架三脚架，注意高处坠物",
  "air-quality": "空气较差，户外别久留",
};
const RISK_ORDER: RiskNote["code"][] = ["thunderstorm", "heavy-rain", "strong-wind", "air-quality"];
const GENRES: Genre[] = ["landscape", "portrait", "street"];

function overlaps(hour: Hour, range: { start: string; end: string }): boolean {
  return Date.parse(range.start) < Date.parse(hour.end) && Date.parse(hour.start) < Date.parse(range.end);
}

/** Describes existing readings and rule results; does not score or create recommendations. */
export function hourSentence(readings: HourReadings, hour: Hour, risks: RiskNote[] = hour.risks,
  advice?: Record<Genre, GenreAdvice>): string[] {
  const { sky, rain, temperature, wind, visibility, light } = readings;
  const missingWeather = sky.key === "unknown" && rain.key === "unknown";
  const precipitationSky = ["rain", "drizzle", "showers", "snow", "sleet", "thunder"].includes(sky.key);
  const weather = missingWeather ? "这一小时没有天气和降水预报"
    // Weather type and hourly accumulation have different sampling contexts.
    : precipitationSky && rain.key === "none" ? sky.label
    : rain.key !== "none" && rain.key !== "unknown" && ["rain", "drizzle", "snow"].includes(sky.key) ? rain.label
    : sky.label === rain.label ? sky.label : `${sky.label}，${rain.label}`;
  const first = `${weather}，${temperature.key === "unknown" ? "气温也没有预报" : `${missingWeather ? "气温 " : ""}${temperature.label}`}。`;
  const w = hour.weather;
  const average = present(w.windSpeed) ? windLevel(w.windSpeed.value) : null;
  const gust = present(w.windGust) ? windLevel(w.windGust.value) : null;
  const windy = (average !== null && average >= 3) || (gust !== null && gust >= 3);
  const windDetail = gust !== null && gust >= 3 && (average === null || gust > average)
    ? `阵风 ${gust} 级，${windEffect(gust)}。` : wind.detail;
  const second = windy ? windDetail
    : present(w.visibility) && w.visibility.value < 10000 ? visibility.detail : light.short;
  const sentences = [first, second];
  const active = risks.filter((risk) => overlaps(hour, risk));
  const codes = RISK_ORDER.filter((code) => active.some((risk) => risk.code === code));
  if (codes.length) sentences.push(`这一小时${codes.map((code) => RISK_TEXT[code]).join("；")}。`);
  else if (advice) {
    const genres = GENRES.filter((genre) => advice[genre].recommendedWindows.some((range) => !rainy(range) && overlaps(hour, range)));
    if (genres.length) sentences.push(`这是今天最值得拍${genres.map((genre) => GENRE_NAMES[genre]).join("、")}的时间。`);
  }
  return sentences;
}
