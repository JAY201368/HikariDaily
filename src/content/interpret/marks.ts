import type { Genre, GenreAdvice, Hour, RiskNote } from "../../domain/types";
import { windowStatus } from "../../domain/time";
import { GENRE_NAMES, rainy } from "./genres";

const GENRES: Genre[] = ["landscape", "portrait", "street"];
const RISK_LABELS: Record<RiskNote["code"], string> = {
  thunderstorm: "可能有雷雨", "heavy-rain": "雨势较大",
  "strong-wind": "风很大", "air-quality": "空气较差，户外别久留",
};
const overlaps = (hour: Hour, range: { start: string; end: string }) =>
  Math.max(Date.parse(hour.start), Date.parse(range.start)) < Math.min(Date.parse(hour.end), Date.parse(range.end));

/** Marks only existing recommendations and risks; never scores or infers new conditions. */
export function hourMarks(hour: Hour, advice: Record<Genre, GenreAdvice>, now: string | number): { timing: "past" | "current" | "future"; recommendation: string | null; risks: string[] } {
  const genres = GENRES.filter((genre) => advice[genre].recommendedWindows.some((range) => !rainy(range) && overlaps(hour, range)));
  return {
    timing: windowStatus(hour.start, hour.end, now),
    recommendation: genres.length ? `好时段 · ${genres.map((genre) => GENRE_NAMES[genre]).join("、")}` : null,
    risks: (Object.keys(RISK_LABELS) as RiskNote["code"][])
      .filter((code) => hour.risks.some((risk) => risk.code === code && overlaps(hour, risk)))
      .map((code) => RISK_LABELS[code]),
  };
}
