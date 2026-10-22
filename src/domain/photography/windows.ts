import type { NormalizedDay, NormalizedHour } from "../normalization";
import type { Genre, LightAssessment, Location, RecommendedWindow, RiskNote, SolarEvents } from "../types";
import { shanghaiIso, toEpoch, windowStatus } from "../time";
import { assessLight } from "./light";
import { assessHourRisks, excludesOutdoor } from "./risks";
import { metricLimitations, present, unique } from "./shared";

export type Components = { D: number; W: number; V: number | null; L: number };
/** Internal score only; never included in the public RecommendedWindow. */
export type ScoredWindow = RecommendedWindow & { score: number };
export const GENRES: Genre[] = ["landscape", "portrait", "street"];

/** P6.3 ordered predicates are intentionally explicit, including unknown probability. */
export function scoreConditions(genre: Genre, hour: NormalizedHour, light: LightAssessment):
  { score: number; components: Components; reasonCodes: string[]; reasons: string[] } | null {
  const w = hour.weather;
  if ([w.cloudTotal, w.windSpeed, w.precipitation, w.weatherCode].some((metric) => !present(metric)) ||
    (genre === "landscape" && !present(w.visibility)) || light.altitude === null || light.altitude < -6 ||
    light.phase === "night" || light.phase === "unknown") return null;
  const probability = present(w.precipitationProbability) ? w.precipitationProbability.value : null;
  const rain = w.precipitation.value!;
  const D = rain <= 0.1 && probability !== null && probability < 40 ? 2
    : rain < 1 && (probability === null || probability < 70) ? 1 : 0;
  const W = w.windSpeed.value! <= 3 ? 2 : w.windSpeed.value! <= 6 ? 1 : 0;
  const V = present(w.visibility) ? w.visibility.value >= 20000 ? 2 : w.visibility.value >= 10000 ? 1 : 0 : null;
  const golden = light.phase === "golden" && w.cloudTotal.value! < 75;
  const blue = light.phase === "blue";
  const day = light.phase === "day";
  const lowDirect = light.character === "direct" && light.altitude <= 30;
  const strongDirect = light.character === "direct" && light.altitude > 30;
  const L = genre === "landscape" ? (w.cloudTotal.value! < 75 && (blue || light.phase === "golden") ? 2 : 1)
    : genre === "portrait" ? golden || (day && light.character === "diffuse") ? 2
      : blue || lowDirect || light.character === "variable" ? 1 : 0
    : golden || (day && (strongDirect || light.character === "variable")) ? 2 : 1;
  const score = genre === "landscape" ? 40 * L / 2 + 30 * V! / 2 + 15 * D / 2 + 15 * W / 2
    : genre === "portrait" ? 50 * L / 2 + 25 * D / 2 + 25 * W / 2
    : 60 * L / 2 + 30 * D / 2 + 10 * W / 2;
  const lightReason = genre === "landscape" ? L === 2 ? "蓝调／金调有利于风光层次。" : "可解释自然光可用于观察风光层次。"
    : genre === "portrait" ? L === 2 ? "金调或白天漫射光可用于人像肤色与轮廓。" : L === 1 ? "蓝调、低角度或变化光线需控制人物明暗。" : "当前人像光线优势有限，需谨慎安排。"
    : L === 2 ? "金调、强反差或变化光线可组织街头光影。" : "漫射、蓝调等自然光可关注街头氛围。";
  return { score, components: { D, W, V, L },
    reasonCodes: [`${genre}:L${L}`, `phase:${light.phase}`, `D${D}`, `W${W}`,
      ...(genre === "landscape" ? [`V${V}`] : [])].sort(),
    reasons: [lightReason, D === 2 ? "小时降水及已知概率支持相对干燥条件。" : D === 1 ? "干燥条件支持有限，需复核降水变化。" : "降水条件限制拍摄。",
      W === 2 ? "平均风较平稳。" : W === 1 ? "平均风可能影响人物发丝或植物。" : "风况限制稳定拍摄。",
      ...(genre === "landscape" ? [V === 2 ? "能见度支持远景层次。" : V === 1 ? "远景清晰度支持有限。" : "能见度偏低，可改拍近景或雾感层次。"] : [])] };
}

function windowLimitations(hour: NormalizedHour, risks: RiskNote[]) {
  return unique([...metricLimitations([...Object.values(hour.weather), ...Object.values(hour.air)]),
    ...(!present(hour.weather.precipitationProbability) ? ["降水概率缺失，干燥分量仅按有限依据评估。"] : []),
    ...(!present(hour.air.referenceAqi) ? ["空气质量未知，不能据此判断户外活动安全。"] : []),
    ...risks.map((risk) => risk.message), "小时天气未插值为分钟级预报；窗口为启发式建议。"]);
}

/** Retain even short slices here: adjacent blue slices can form a useful window. */
export function createScoredSlices(day: NormalizedDay, solar: SolarEvents, location: Location,
  genre: Genre, now: string | number): ScoredWindow[] {
  toEpoch(now);
  const boundaries = [solar.morningBlue, solar.morningGolden, solar.eveningGolden, solar.eveningBlue]
    .flatMap((range) => range ? [Date.parse(range.start), Date.parse(range.end)] : []);
  return day.hours.flatMap((hour) => {
    const risks = assessHourRisks(hour);
    if (excludesOutdoor(risks)) return [];
    const start = Date.parse(hour.start), end = Date.parse(hour.end);
    const cuts = unique([start, ...boundaries.filter((epoch) => epoch > start && epoch < end), end]).sort((a, b) => a - b);
    return cuts.slice(0, -1).flatMap((from, index) => {
      const to = cuts[index + 1];
      const light = assessLight((from + to) / 2, location, hour.weather.cloudTotal, solar);
      const scoring = scoreConditions(genre, hour, light);
      if (!scoring) return [];
      return [{ start: shanghaiIso(from), end: shanghaiIso(to), status: windowStatus(from, to, now),
        score: scoring.score, reasons: scoring.reasons, reasonCodes: scoring.reasonCodes,
        limitations: windowLimitations(hour, risks),
        sourceIds: unique([...(genre === "landscape" ? [hour.weather.visibility] : []), hour.weather.cloudTotal,
          hour.weather.precipitation, hour.weather.precipitationProbability, hour.weather.windSpeed,
          hour.weather.windGust, hour.weather.weatherCode, hour.air.referenceAqi].flatMap((metric) => metric.sourceIds)) }];
    });
  });
}

/** P6.3: exact reason SET equality; worst slice score survives merging. */
export function mergeScoredWindows(slices: ScoredWindow[], now: string | number): ScoredWindow[] {
  const merged: ScoredWindow[] = [];
  for (const slice of [...slices].sort((a, b) => Date.parse(a.start) - Date.parse(b.start))) {
    const previous = merged.at(-1);
    const codes = unique(slice.reasonCodes).sort();
    if (previous && Date.parse(previous.end) === Date.parse(slice.start) &&
      Date.parse(slice.end) - Date.parse(previous.start) <= 2 * 3600000 &&
      JSON.stringify(unique(previous.reasonCodes).sort()) === JSON.stringify(codes)) {
      previous.end = slice.end;
      previous.score = Math.min(previous.score, slice.score);
      previous.status = windowStatus(previous.start, previous.end, now);
      previous.reasons = unique([...previous.reasons, ...slice.reasons]);
      previous.limitations = unique([...previous.limitations, ...slice.limitations]);
      previous.sourceIds = unique([...previous.sourceIds, ...slice.sourceIds]);
    } else merged.push({ ...slice, reasonCodes: codes, status: windowStatus(slice.start, slice.end, now),
      reasons: [...slice.reasons], limitations: [...slice.limitations], sourceIds: [...slice.sourceIds] });
  }
  return merged;
}

export function selectRecommendedWindows(windows: ScoredWindow[], now: string | number): ScoredWindow[] {
  const current = toEpoch(now);
  const eligible = windows.filter((window) => window.score >= 50 && Date.parse(window.end) > current)
    .map((window) => ({ ...window, start: shanghaiIso(Math.max(Date.parse(window.start), current)),
      status: windowStatus(window.start, window.end, now) as RecommendedWindow["status"] }))
    .filter((window) => Date.parse(window.end) - Date.parse(window.start) >= 15 * 60000)
    .sort((a, b) => b.score - a.score || Date.parse(a.start) - Date.parse(b.start));
  const selected: ScoredWindow[] = [];
  for (const window of eligible) {
    if (selected.every((other) => Date.parse(window.end) <= Date.parse(other.start) || Date.parse(window.start) >= Date.parse(other.end))) {
      selected.push(window);
      if (selected.length === 3) break;
    }
  }
  return selected;
}
export function publicWindow(window: ScoredWindow): RecommendedWindow {
  return { start: window.start, end: window.end, status: window.status, reasons: window.reasons,
    reasonCodes: window.reasonCodes, limitations: window.limitations, sourceIds: window.sourceIds };
}
