import type { Genre, GenreAdvice, Hour, RecommendedWindow, SolarEvents } from "../../domain/types";
import { present, timeLabel } from "../../domain/photography/shared";
import { toEpoch } from "../../domain/time";
import type { HourReadings } from "./levels";
import { hourRain, wet } from "./periods";

export const GENRE_NAMES: Record<Genre, string> = { landscape: "风光", portrait: "人像", street: "街拍" };
export type GenreStatus = "now" | "upcoming" | "maybe" | "passed" | "none";
export type GenreLine = { status: GenreStatus; when: string; line: string };

const LINES: Record<Genre, Record<string, string>> = {
  landscape: { golden: "太阳低，云和远山有层次", blue: "天空深蓝，适合拍城市天际线", hard: "阳光足，远景清楚",
    "low-sun": "斜射阳光让地形有立体感", soft: "光线平，适合拍近景细节和色彩", mixed: "云影在地面移动，可以等光漏下来",
    day: "到现场看看光再决定拍远还是拍近" },
  portrait: { golden: "暖光从侧后方照来，轮廓好看", blue: "天色好看，人物要靠补光", hard: "光很硬，找树荫或楼影拍",
    "low-sun": "斜射光有立体感，注意别让人眯眼", soft: "柔光均匀，肤色干净", mixed: "光说变就变，抓云缝透光的瞬间",
    day: "到现场看看光向再安排人物朝向" },
  street: { golden: "长影子和暖光，街景有戏", blue: "灯刚亮，天还是蓝的", hard: "楼影切出强烈明暗",
    "low-sun": "斜阳拉长行人的影子", soft: "光线平和，多留意色彩和人物关系", mixed: "街面忽明忽暗，等人走进光里",
    day: "边走边看，留意光和人的关系" },
};

export const rangeText = (window: Pick<RecommendedWindow, "start" | "end">) => `${timeLabel(window.start)}–${timeLabel(window.end)}`;
export function whenText(window: RecommendedWindow): string {
  return window.status === "current" ? `现在到 ${timeLabel(window.end)}` : rangeText(window);
}

function hourOf(hours: Hour[], instant: string) {
  const epoch = Date.parse(instant);
  return hours.findIndex((hour) => Date.parse(hour.start) <= epoch && epoch < Date.parse(hour.end));
}
/** The window's own phase code wins over the hour midpoint, so a 17:00–17:20 golden slice is still called golden. */
export function windowLightKey(window: RecommendedWindow, readings: HourReadings[], hours: Hour[]): string {
  const phase = window.reasonCodes.find((code) => code.startsWith("phase:"))?.slice(6);
  if (phase === "golden" || phase === "blue") return phase;
  const index = hourOf(hours, window.start);
  const key = index >= 0 ? readings[index].light.key : "day";
  return ["hard", "low-sun", "soft", "mixed"].includes(key) ? key : "day";
}

function limitingFactors(window: RecommendedWindow, genre: Genre): string {
  const codes = new Set(window.reasonCodes);
  const factors = [codes.has("D0") ? "有雨" : codes.has("D1") ? "可能下雨" : "",
    codes.has("W0") ? "风大" : codes.has("W1") && genre !== "street" ? "有风" : "",
    codes.has("V0") ? "远处发灰" : "",
    codes.has(`${genre}:L0`) ? "光线不讨喜" : codes.has(`${genre}:L1`) && genre === "landscape" ? "光线一般" : ""].filter(Boolean);
  return factors.length ? factors.slice(0, 2).join("、") : "条件一般";
}

/** A slot the rules kept despite expected rain is worth a try, not worth heading out for. */
export const rainy = (window: RecommendedWindow) => window.reasonCodes.includes("D0");
export const overlappingHours = (window: Pick<RecommendedWindow, "start" | "end">, hours: Hour[]) => hours.filter(hour =>
  Date.parse(hour.start) < Date.parse(window.end) && Date.parse(window.start) < Date.parse(hour.end));
export const snowing = (hour: Pick<Hour, "weather">) => present(hour.weather.weatherCode) && [71, 73, 75, 77, 85, 86].includes(hour.weather.weatherCode.value);
/** D1 also includes absent probability; only actual rain evidence justifies preparation. */
export const showery = (window: RecommendedWindow, hours: Hour[]) => overlappingHours(window, hours).some(({ weather: w }) =>
  (present(w.precipitation) && w.precipitation.value > 0) || (present(w.precipitationProbability) && w.precipitationProbability.value >= 40));
export const snowy = (window: RecommendedWindow, hours: Hour[]) => overlappingHours(window, hours).some(snowing);

export function eveningOver(solar: SolarEvents, now: string | number): boolean {
  const current = toEpoch(now);
  const end = solar.eveningBlue?.end ?? (solar.sunset ? new Date(Date.parse(solar.sunset) + 1800000).toISOString() : null);
  return end !== null && current >= Date.parse(end);
}

function nightLine(genre: Genre, rainAhead: boolean): string {
  if (genre === "landscape") return rainAhead ? "雨夜远景发灰，不如明早再看" : "可以拍城市夜景，记得带三脚架";
  if (genre === "portrait") return "天黑了，要靠路灯、橱窗或补光灯";
  return rainAhead ? "雨夜的灯光倒影值得一拍" : "夜里可以拍街灯和霓虹";
}

export function genreLine(genre: Genre, advice: GenreAdvice, hours: Hour[], readings: HourReadings[],
  solar: SolarEvents, now: string | number): GenreLine {
  const current = toEpoch(now);
  const best = [...advice.recommendedWindows].filter((window) => !rainy(window))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0];
  if (best) return { status: best.status === "current" ? "now" : "upcoming", when: whenText(best),
    line: LINES[genre][windowLightKey(best, readings, hours)] };
  const future = advice.allWindows.filter((window) => Date.parse(window.end) > current);
  if (future.length) {
    const next = future[0];
    return { status: "maybe", when: whenText(next), line: `${limitingFactors(next, genre)}，可以试试，别抱太大期望` };
  }
  const rainAhead = hours.some((hour) => Date.parse(hour.end) > current && wet(hourRain(hour)));
  if (advice.allWindows.length) return { status: "passed", when: "今天已过",
    line: eveningOver(solar, now) ? nightLine(genre, rainAhead) : "今天剩下的时间不太适合" };
  const required = [["cloudTotal", "云量"], ["windSpeed", "风"], ["precipitation", "降水"], ["weatherCode", "天气类型"],
    ...(genre === "landscape" ? [["visibility", "能见度"]] : [])] as [keyof Hour["weather"], string][];
  const missing = required.filter(([name]) => hours.some(hour => Date.parse(hour.end) > current && !present(hour.weather[name])))
    .map(([, label]) => label);
  const risky = hours.some((hour) => hour.risks.some((risk) => risk.code !== "air-quality"));
  return { status: "none", when: missing.length ? "暂时排不出" : "今天不推荐",
    line: missing.length ? `缺${missing.join("、")}预报，排不出时间` : risky ? "白天有风雨风险，户外先放一放"
      : eveningOver(solar, now) ? nightLine(genre, rainAhead) : "今天没有合适的自然光" };
}
