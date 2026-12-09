/**
 * 文件作用：把逐时天气、太阳和光线转成日刊仪表读数，包括带单位的数值、缺项或来源分歧提示，以及拍摄影响说明。
 *
 * 模块调用关系：
 * - 上游调用方：content/interpret/index 组装逐时解读并转导出仪表读数和云层用语。
 * - 下游依赖：levels 格式化读数并划分风力等档位，hour-conditions 解释风险和天气影响，domain/photography/shared 判断指标可用性和分歧。
 */
import type { Hour, Metric, SolarEvents } from "../../domain/types";
import { hasConflict, present } from "../../domain/photography/shared";
import { airEffect, bearingName, MISSING_PRECIPITATION, rainAmountText, skyReading, windLevel, windLevels, type HourReadings } from "./levels";
import { activeRiskCodes, distantViewMeaning, joinClauses, precipitationNote, rainChanceNote, riskClause, skyMeaning } from "./hour-conditions";

const number = (value: number) => String(Math.round(value * 10) / 10);
const degrees = (value: number) => `${number(value)}°`;
const percent = (value: number) => `${number(value)}%`;
const temperature = (value: number) => `${number(value)}°C`;
const wind = (value: number) => `${windLevel(value)} 级`;
const direction = (value: number) => `${bearingName(value)}风`;
const distance = (value: number) => value > 0 && value < 100 ? "不到 0.1 公里" : `${number(value / 1000)} 公里`;
const pollution = (value: number) => `${number(value)} μg/m³`;
const aqi = (value: number) => `美国标准 AQI ${number(value)}`;

/** Wording only: these bands never feed photography scores or weather classification. */
export function cloudLayerText(name: string, value: number): string {
  return `${name}${value < 25 ? "少" : value <= 75 ? "有一些" : "很多"}（${percent(value)}）`;
}

type Entry = { name: string; metric: Metric<number>; format: (value: number) => string; missing: string };
function entry(name: string, metric: Metric<number>, format: Entry["format"], missing = `这一小时没有${name}预报。`): Entry {
  return { name, metric, format, missing };
}
function fields(entries: Entry[]) {
  return entries.map(({ name, metric, format }) => ({ name, value: present(metric) ? format(metric.value) : "—" }));
}
function notices(entries: Entry[]) {
  return entries.flatMap(({ name, metric, format, missing }) => {
    const result: string[] = [];
    if (!present(metric)) result.push(missing);
    if (metric.state === "stale") result.push(`${name}：这一项用的是早些时候存下的数据。`);
    if (hasConflict(metric) || (metric.alternatives?.length ?? 0) > 0) {
      const values = present(metric) ? [format(metric.value), ...(metric.alternatives ?? []).map((other) => format(other.value))] : [];
      const comparison = values.length > 1 ? `（一家说 ${values[0]}，另一家说 ${values.slice(1).join("、")}）` : "";
      result.push(`${name}：两家预报对这一项说法不一${comparison}。`);
    }
    return result;
  });
}

function directionMeaning(light: Hour["light"], sun: HourReadings["sun"]): string {
  const { altitude, azimuth } = light;
  if (altitude === null || azimuth === null) return sun.detail;
  const morning = sun.key === "before-sunrise";
  if (altitude < -6) return morning
    ? "太阳尚未升起，天色仍暗，适合借助城市灯光或等待清晨蓝调。"
    : "太阳已落到地平线下，适合用街灯和橱窗照亮主体，或拍城市夜景。";
  if (altitude < 0) return morning
    ? "太阳接近地平线，适合用天边渐亮的晨光衬托建筑剪影和天际线。"
    : "太阳刚落入地平线下，西边仍有余光，适合拍剪影与蓝调衔接。";
  if (altitude <= 15) return "太阳高度很低，斜射的阳光拉长投影，适合拍侧逆光轮廓与建筑立面质感。";
  if (altitude <= 35) return "太阳处于中低角度，拍摄时把受光面与阴影一起纳入画面，可以突出物体的立体感。";
  return "太阳位置偏高，直射顶光会留下短而硬的影子，拍人像可借屋檐或树荫柔化面部阴影。";
}

const twilightReference = "晨昏参考：天色亮度变化快，曝光优先保住天空高光层次。";
const lightReferences: Partial<Record<string, string>> = {
  blue: twilightReference,
  golden: twilightReference,
  soft: "柔光参考：高光不易过曝，适合细腻肤色、花卉与静物质感。",
  hard: "硬光参考：高反差下可借建筑投影构图，拍人像可退进屋檐或树荫。",
  "low-sun": "硬光参考：低角度斜射最显材质纹理，留意把长投影收入画面。",
  mixed: "忽明忽暗参考：提前测好亮部曝光，等云缝光落到主体上再按快门。",
};

const gustMeanings: Record<number, string> = {
  3: "阵风起时树梢轻晃，拍人像时发丝和衣角会飘动。",
  4: "阵风起时树影轻晃，长焦和慢门容易拍虚，拍摄时压低重心或避开风口。",
  5: "阵风偏强，枝叶明显摇摆，脚架要挂重物，手持长焦容易糊。",
  6: "阵风刮过时树枝剧烈晃动、撑伞吃力，脚架和灯架注意防倒。",
  7: "阵风迎面吹来时站立吃力，不适合架三脚架。",
  8: "强阵风下户外有危险，别在空旷处、海边或高处拍。",
};

function weatherMeaning(hour: Hour, r: HourReadings, level: number): string {
  const precipitation = precipitationNote(hour, r);
  const risks = activeRiskCodes(hour);
  const rainRisks = risks.filter(code => (code === "thunderstorm" && r.sky.key !== "thunder") || code === "heavy-rain");
  if (rainRisks.length) {
    const hazard = joinClauses(rainRisks.map(riskClause));
    return ["thunder", "snow", "sleet"].includes(r.sky.key) && precipitation ? precipitation + hazard : hazard;
  }
  if (precipitation) return precipitation;

  const chance = hour.weather.precipitationProbability;
  const dry = r.rain.key === "none" && (!present(chance) || chance.value < 20);
  const clearDry = dry && r.sky.key === "clear";
  const sky = clearDry && hour.light.phase === "night" ? "晴空干净，夜里几乎不见云影。"
    : clearDry && ["hard", "low-sun"].includes(r.light.key) ? "晴空干净、几乎不见云影，直射光影拉开画面明暗。"
    : skyMeaning(hour, r);
  if (dry) return sky;
  const rain = r.rain.key === "none" && present(chance) ? rainChanceNote(r.rain, chance.value, level) : r.rain.detail;
  return sky + rain;
}

function viewAndAirMeaning(hour: Hour, r: HourReadings): string {
  const view = distantViewMeaning(hour, r.visibility);
  if (!present(hour.air.referenceAqi)) return view + r.air.detail;
  const exposed = activeRiskCodes(hour).some(code => code !== "air-quality") || ["thunder", "sleet"].includes(r.sky.key);
  const air = exposed && (r.air.key === "good" || r.air.key === "moderate") ? r.air.label : airEffect(hour.air.referenceAqi.value);
  return r.visibility.key === "unknown" ? `${view}${air}。` : joinClauses([view, air]);
}

/** Pure device explanations: independent fields keep AQI, distance and PM separate. */
export function deviceReadings(hour: Hour, readings: HourReadings, solar?: SolarEvents) {
  const w = hour.weather, a = hour.air, r = readings;
  const windEntries = [entry("平均风", w.windSpeed, wind, r.wind.detail), entry("阵风", w.windGust, wind),
    entry("风向", w.windFrom, direction), entry("气温", w.temperature, temperature, r.temperature.key === "unknown" ? "这一小时没有气温预报。" : r.temperature.detail),
    entry("湿度", w.humidity, percent)];
  const cloudEntries = ([['总云', w.cloudTotal], ['低云', w.cloudLow], ['中云', w.cloudMid], ['高云', w.cloudHigh]] as const)
    .map(([name, metric]) => entry(name, metric, (value) => cloudLayerText(name, value)));
  const weatherEntries = [entry("天色", w.weatherCode, (value) => skyReading({ ...w.weatherCode, value }, w.cloudTotal).label, r.sky.detail),
    entry("雨量", w.precipitation, rainAmountText, MISSING_PRECIPITATION), entry("降水概率", w.precipitationProbability, percent),
    entry("能见度", w.visibility, distance, r.visibility.detail), entry("空气", a.referenceAqi, aqi, r.air.detail),
    entry("PM2.5", a.pm25, pollution), entry("PM10", a.pm10, pollution)];
  const { average, strongerGust } = windLevels(w.windSpeed, w.windGust);
  const windMeaning = strongerGust !== null && strongerGust >= 3
    ? gustMeanings[Math.min(strongerGust, 8)] : r.wind.detail;
  const sunMissing = r.sun.key === "unknown" ? [r.sun.detail] : [];
  const lightReference = lightReferences[r.light.key];
  if (solar) {
    const events = [["sunrise", "日出"], ["sunset", "日落"], ["morningGolden", "清晨黄金时刻"],
      ["eveningGolden", "傍晚黄金时刻"], ["morningBlue", "清晨蓝调时刻"], ["eveningBlue", "傍晚蓝调时刻"]] as const;
    const absent = events.filter(([key]) => solar[key] === null).map(([, name]) => name);
    if (absent.length) sunMissing.push(`今天的${absent.join("、")}暂时算不出来，时间先空着。`);
  }
  const skyNotices = notices(weatherEntries.slice(0, 1));
  // A cloud-based sky remains useful when weather codes are missing, but its own
  // cloud provenance (including simultaneous stale/conflict) still matters.
  if (!present(w.weatherCode)) {
    skyNotices.splice(0, skyNotices.length, ...notices([present(w.cloudTotal) ? entry("总云", w.cloudTotal, percent) : entry("天色", w.cloudTotal, percent, r.sky.detail)]));
  } else if (present(w.cloudTotal)) {
    skyNotices.push(...notices([entry("总云", w.cloudTotal, percent)]));
  }
  return {
    wind: {
      fields: fields(windEntries.slice(1)), meaning: [windMeaning], notices: notices(windEntries),
      reference: ["风级参考 · 3 级乱发丝 / 4 级脚架易抖 / 5 级起挂重物"],
      trend: { value: average, key: r.wind.key, label: r.wind.label },
    },
    direction: {
      fields: [{ name: "方位", value: hour.light.azimuth === null ? "—" : degrees(hour.light.azimuth) },
        { name: "高度", value: hour.light.altitude === null ? "—" : degrees(hour.light.altitude) }],
      meaning: [directionMeaning(hour.light, r.sun)], notices: sunMissing,
      reference: ["方位北 0° 顺时针计算，高度 0° 即地平线。"],
      trend: { value: hour.light.altitude, key: hour.light.altitude === null ? "unknown" : hour.light.altitude >= 0 ? "above" : "below", label: r.sun.label },
    },
    light: {
      fields: fields(cloudEntries), meaning: [r.light.detail], notices: [...(r.light.key === "unknown" ? [r.light.detail] : []), ...notices([entry("总云", w.cloudTotal, percent), ...cloudEntries.slice(1)])],
      reference: lightReference ? [lightReference] : [],
      trend: { value: r.light.key === "unknown" ? null : 1, key: r.light.key, label: r.light.label },
    },
    weather: {
      fields: [{ name: "天色", value: r.sky.label }, { name: "雨", value: `${r.rain.label} · ${present(w.precipitation) ? rainAmountText(w.precipitation.value) : "—"}` },
        ...fields(weatherEntries.slice(2)).map((field) => field.name === "能见度" ? { ...field, value: `${r.visibility.label} · ${field.value}` }
          : field.name === "空气" ? { ...field, value: `${r.air.label} · ${field.value}` } : field)],
      meaning: [weatherMeaning(hour, r, strongerGust ?? average ?? 0), viewAndAirMeaning(hour, r)],
      notices: [...skyNotices, ...notices(weatherEntries.slice(1))],
      reference: [],
      trend: { value: r.sky.key === "unknown" ? null : 1, key: r.sky.key, label: r.sky.label },
    },
  };
}
