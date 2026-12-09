/**
 * 文件作用：为仪表选中的小时合成一条拍摄解读，并附该小时的字段提示。综合天空与光线、降水、空气、能见度和建议，避免重复叙述同一影响。
 *
 * 模块调用关系：
 * - 上游调用方：components/daily-journal/journal/instruments 调用 hourDetail 展示选中小时。
 * - 下游依赖：hour-conditions 提供天气和风险短句，hazard-words 提供统一风险词，levels 提供风力、降水和空气分档，domain/photography/shared 检查缺项。
 */
import type { Hour } from "../../domain/types";
import { present } from "../../domain/photography/shared";
import { HAZARD_WORDS } from "./hazard-words";
import { activeRiskCodes, clause, joinClauses, precipitationNote, precipitationSky, rainChanceNote, riskClause, skyMeaning, windNote } from "./hour-conditions";
import { adverseAir, airEffect, rainAmountText, visibilityEffect, windLevels, type HourReadings } from "./levels";

type DetailReading = HourReadings & {
  marks: { recommendation: string | null; risks: string[] };
  sentences: string[];
  devices: Record<string, { notices: string[] }>;
};

function skyAndLight(hour: Hour, r: HourReadings): string {
  const sky = skyMeaning(hour, r);
  const { light } = r;
  if (light.key === "day" && !present(hour.weather.cloudTotal)) return sky;
  if (light.key === "day" || light.key === "unknown") return joinClauses([sky, light.detail]);
  if (r.sky.key === "fog") return sky;
  if (light.key === "night") {
    return r.sky.key === "clear" ? "晴朗夜空下，适合借街灯、橱窗和车流拍夜景。"
      : joinClauses([sky, "夜里适合借街灯、橱窗和车流取景"]);
  }
  if (light.key === "golden" && hour.light.altitude !== null && hour.light.altitude >= 0) {
    if (r.sky.key === "clear" && hour.light.character === "direct") return "晴空迎着低角度暖光，影子拉得修长。";
    if (r.sky.key === "clear" && hour.light.character === "variable") return "晴空下，低角度暖光时隐时现，长影也跟着时深时浅。";
    if (hour.light.character !== "unknown" && r.sky.key !== "unknown") return light.detail;
  }
  if (light.key === "soft") {
    if (r.sky.key === "overcast") return "厚云铺满天幕，像一块天然柔光布，光线铺得均匀、影子很淡，适合人像与小景。";
    if (r.sky.key === "clear") return "晴空下光线铺得均匀，影子很淡，适合人像与小景。";
    if (r.sky.key !== "unknown") return "浮云间光线柔和，影子很淡，适合人像与小景。";
  }
  if (light.key === "mixed" && r.sky.key !== "unknown") {
    return r.sky.key === "overcast" ? "厚云铺满天幕，明暗仍有起伏，先对亮处测光。"
      : "云影时开时合，明暗交替得快，适合守候落在主体上的一束光。";
  }
  if (r.sky.key === "clear" && (light.key === "hard" || light.key === "low-sun")) return `晴空下，${light.detail}`;
  return joinClauses([sky, light.detail]);
}

function viewAndAir(hour: Hour, r: HourReadings, airRisk: boolean, fogAlreadyCovered: boolean): string {
  const { visibility, humidity, weatherCode } = hour.weather;
  const view = fogAlreadyCovered && r.visibility.key === "fog" ? null : visibilityEffect(visibility, humidity, weatherCode);
  const aqi = hour.air.referenceAqi;
  if (present(aqi) && adverseAir(r.air.key)) {
    if (r.visibility.key === "clear" || r.visibility.key === "clear-far") {
      const aqiLabel = `美国标准 AQI ${Math.round(aqi.value)}`;
      const air = airEffect(aqi.value);
      return r.air.key === "sensitive" ? `远景虽清，但${aqiLabel} 对敏感人群不健康，${air}。`
        : `远景虽清，但${aqiLabel} 显示${air}。`;
    }
    return view ? joinClauses([view, r.air.detail]) : r.air.detail;
  }
  if (airRisk) {
    const air = riskClause("air-quality");
    return view ? joinClauses([view, air]) : `${air}。`;
  }
  return view ? `${view}。` : "";
}

function mainRecommendation({ marks, sentences }: DetailReading): string | null {
  for (const sentence of sentences) {
    const title = sentence.match(/(?:^|。)这一小时(?:主推|的主推画面：)([^。]+)/u)?.[1].trim();
    if (title) return `主推：${title}`;
  }
  return marks.recommendation;
}

/** Compose one note from the selected hour and keep field provenance below it. */
export function hourDetail(hour: Hour, r: DetailReading) {
  const w = hour.weather;
  const levels = windLevels(w.windSpeed, w.windGust);
  const risks = activeRiskCodes(hour, hour.risks, r.marks.risks);
  const thunder = r.sky.key === "thunder" || risks.includes("thunderstorm");
  const heavyRain = risks.includes("heavy-rain");
  const strongWind = risks.includes("strong-wind");
  const freezing = r.sky.key === "sleet";
  const snow = r.sky.key === "snow" || r.rain.key === "snow";
  const wind = windNote(levels, snow);
  const windLevel = levels.strongerGust ?? levels.average ?? 0;
  const outdoorWind = strongWind || windLevel >= 8;
  const precipitation = precipitationNote(hour, r);
  const scene = [];
  if (thunder) scene.push(riskClause("thunderstorm"));
  if (freezing || snow) scene.push(r.sky.key === "snow" || freezing ? r.sky.detail : r.rain.detail);
  if (heavyRain) {
    if (thunder) scene.push(HAZARD_WORDS["heavy-rain"].label);
    else if (r.rain.key === "storm" && !snow && !freezing) scene.push("暴雨，别出门拍摄");
    else scene.push(riskClause("heavy-rain"));
  }
  if (!scene.length) {
    if (outdoorWind) {
      if (precipitation) scene.push(precipitationSky(r.sky.key) ? r.sky.label : r.rain.label);
      else if (r.sky.key !== "unknown") scene.push(skyMeaning(hour, r));
    } else scene.push(precipitation ?? skyAndLight(hour, r));
  }

  if (strongWind) scene.push(riskClause("strong-wind"));
  else if (wind) scene.push(wind);

  const chance = w.precipitationProbability.value;
  if (r.rain.key === "none" && !precipitationSky(r.sky.key) && chance !== null && chance >= 20 && !thunder && !heavyRain) {
    scene.push(strongWind ? `降水概率 ${Math.round(chance)}%` : rainChanceNote(r.rain, chance, windLevel));
  }

  const fogAlreadyCovered = r.sky.key === "fog" && !precipitation && !thunder && !heavyRain;
  const view = viewAndAir(hour, r, risks.includes("air-quality"), fogAlreadyCovered);
  const humidity = present(w.humidity) && w.humidity.value >= 90 ? "空气潮湿，从冷处进暖处镜头容易起雾。" : "";
  const narrative = [joinClauses(scene), view, humidity].join("");
  const meta = [
    present(w.cloudTotal) ? `云量 ${Math.round(w.cloudTotal.value)}%` : null,
    present(w.humidity) ? `湿度 ${Math.round(w.humidity.value)}%` : null,
    levels.strongerGust !== null ? `阵风 ${levels.strongerGust} 级` : null,
    present(w.precipitation) && w.precipitation.value > 0 ? `${snow || freezing ? "降水量" : "雨量"} ${rainAmountText(w.precipitation.value)}${snow ? "（融水）" : ""}` : null,
    mainRecommendation(r),
  ].filter(Boolean).join(" · ");
  const displayedRiskMarks = new Set<string>(risks.flatMap(code => [HAZARD_WORDS[code].label, riskClause(code)]));
  if (freezing) displayedRiskMarks.add(HAZARD_WORDS.sleet.label);
  const notices = [...new Set([
    ...Object.values(r.devices).flatMap(device => device.notices),
    ...r.marks.risks.filter(mark => !displayedRiskMarks.has(mark)),
  ])].filter(notice => !narrative.includes(clause(notice))).join(" ");
  return { narrative, meta, notices };
}
