import type { NormalizedHour, SourceRiskInput } from "../normalization";
import type { RiskNote } from "../types";
import { present, unique } from "./shared";

const DISCLAIMER = "产品保守筛选，非官方预警；未触发阈值也不代表安全。";
const THUNDER_CODES = new Set([95, 96, 97, 99]);
type Range = Pick<NormalizedHour, "start" | "end">;

/** P6.2: assess a source before combining; merged primary values never veto backup hazards. */
export function assessSourceRisks(input: SourceRiskInput, range: Range): RiskNote[] {
  if (input.source.status !== "ok" && input.source.status !== "stale") return [];
  const { weather: w, air } = input;
  const results: RiskNote[] = [];
  // Callers may pass a full hour; TypeScript's Pick does not strip runtime keys.
  const add = (code: RiskNote["code"], message: string) => results.push({
    start: range.start, end: range.end, code, message: `${message} ${DISCLAIMER}`, sourceIds: [input.source.id],
  });
  if (present(w.weatherCode) && THUNDER_CODES.has(w.weatherCode.value)) add("thunderstorm", "来源提示雷暴，排除常规户外拍摄窗口。");
  if (present(w.precipitation) && w.precipitation.value >= 5) add("heavy-rain", `小时降水 ${w.precipitation.value} mm，排除常规户外拍摄窗口。`);
  if ((present(w.windSpeed) && w.windSpeed.value >= 17.2) || (present(w.windGust) && w.windGust.value >= 17.2)) {
    add("strong-wind", "平均风或已知阵风达到 17.2 m/s，排除常规户外拍摄窗口。");
  }
  if (present(air.referenceAqi) && air.referenceAqi.value >= 151) {
    add("air-quality", `参考 AQI ${air.referenceAqi.value}（美国 EPA / US_EPA 口径，CAMS 模型预报）提示户外活动限制，宜缩短停留并复核环境。`);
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
      message: `${unique(matches.map((risk) => risk.message)).join(" ")}${disagreement ? " 来源风险判断有分歧，保留危险来源的筛选结果。" : ""}` };
  });
}
export const excludesOutdoor = (risks: RiskNote[]) => risks.some((risk) => risk.code !== "air-quality");
