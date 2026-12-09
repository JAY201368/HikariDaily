/**
 * 文件作用：用统一的分档和词表把逐时天气、能见度、空气和光线转成标签与详情，也提供风向、风力和雨量格式化。
 *
 * 模块调用关系：
 * - 上游调用方：components/daily-journal/journal/instruments、light-sunset、window-detail 与 content/advice、interpret 的逐时及时段模块使用读数，domain/photography/windows 使用风力分档。
 * - 下游依赖：domain/photography/risks 提供大雨阈值，domain/photography/shared 识别缺项和冻雨，domain/time 处理北京时间，hazard-words 提供风险词表。
 */
import { HAZARD_WORDS } from "./hazard-words";
import type { Hour, LightAssessment, Metric } from "../../domain/types";
import { HEAVY_RAIN_MM } from "../../domain/photography/risks";
import { freezingRain, present } from "../../domain/photography/shared";
import { shanghaiIso } from "../../domain/time";

export type Reading = { label: string; detail: string; key: string };
export type ShortReading = Reading & { short: string };

const round1 = (value: number) => Math.round(value * 10) / 10;
const trimZero = (value: number) => String(round1(value)).replace(/\.0$/, "");

export function distanceText(meters: number): string {
  if (meters >= 10000) return `${Math.round(meters / 1000)} 公里`;
  if (meters >= 1000) return `${trimZero(meters / 1000)} 公里`;
  if (meters < 100) return "不到 100 米";
  return `${Math.round(meters / 100) * 100} 米`;
}
export function rainAmountText(mm: number): string {
  return mm > 0 && mm < 0.1 ? "不到 0.1 毫米/小时" : `约 ${trimZero(mm)} 毫米/小时`;
}
export const BEARINGS = ["北", "东北", "东", "东南", "南", "西南", "西", "西北"] as const;
export function bearingName(degrees: number): string {
  return BEARINGS[Math.round((((degrees % 360) + 360) % 360) / 45) % 8];
}

/** GB/T 28591-2012 Beaufort upper bounds in m/s, compared after rounding to 0.1. */
const WIND_UPPER = [0.2, 1.5, 3.3, 5.4, 7.9, 10.7, 13.8, 17.1, 20.7, 24.4, 28.4, 32.6];
export function windLevel(speed: number): number {
  const value = round1(speed);
  const index = WIND_UPPER.findIndex((upper) => value <= upper);
  return index === -1 ? 12 : index;
}
const WIND_EFFECT = [
  "风几乎停着，水面如镜，慢门和倒影都很稳",
  "风几乎停着，水面如镜，慢门和倒影都很稳",
  "微风拂过枝叶，手持与长曝光都从容",
  "风拂过树梢，拍人像时发丝和衣角会飘动",
  "风势渐起，树影轻晃，脚架上的长焦和慢门也容易拍虚",
  "风力偏强，枝叶明显摇摆，脚架要挂重物，手持长焦容易糊",
  "大风刮过，树枝剧烈晃动、撑伞吃力，脚架和灯架注意防倒",
  "迎风站立吃力，不适合架三脚架",
];
export function windEffect(level: number): string {
  return level >= 8 ? "户外有危险，别在空旷处、海边或高处拍" : WIND_EFFECT[level];
}
export function windLevels(speed: Metric<number>, gust: Metric<number>) {
  const average = present(speed) ? windLevel(speed.value) : null;
  const peak = present(gust) ? windLevel(gust.value) : null;
  const strongerGust = peak !== null && peak >= 2 && (average === null || peak > average) ? peak : null;
  return { average, strongerGust };
}
export function windReading(speed: Metric<number>, gust: Metric<number>, from: Metric<number>,
  temperature?: Metric<number>, humidity?: Metric<number>): ShortReading {
  const { average: level, strongerGust } = windLevels(speed, gust);
  const short = [strongerGust !== null ? `阵风 ${strongerGust} 级` : "",
    temperature && present(temperature) ? `${Math.round(temperature.value)}°C` : "",
    humidity && present(humidity) ? `湿度 ${Math.round(humidity.value)}%` : ""].filter(Boolean).join(" · ");
  if (level === null) return { label: "风力不明", detail: "这一小时没有平均风预报。", key: "unknown", short };
  const direction = present(from) && level >= 2 ? `${bearingName(from.value)}风 ` : "";
  return { label: level <= 1 ? "几乎无风" : `${direction}${level} 级`, key: `w${level}`,
    detail: `${windEffect(level)}。`, short };
}

/** GB/T 28592-2012 one-hour classes. */
export type RainClass = "none" | "trace" | "light" | "moderate" | "heavy" | "storm";
export const RAIN_ORDER: RainClass[] = ["none", "trace", "light", "moderate", "heavy", "storm"];
export function rainClass(mm: number): RainClass {
  if (mm <= 0) return "none";
  if (mm < 0.1) return "trace";
  const value = round1(mm);
  return value <= 1.5 ? "light" : value <= 6.9 ? "moderate" : value <= 14.9 ? "heavy" : "storm";
}
export const RAIN_NAMES: Record<RainClass, string> = {
  none: "无雨", trace: "零星雨点", light: "小雨", moderate: "中雨", heavy: "大雨", storm: "暴雨",
};
const RAIN_EFFECT: Record<RainClass, string> = {
  none: "", trace: "偶有零星雨点，地面微湿", light: "细雨微落，撑把伞就能拍，镜头前记得擦水",
  moderate: "雨点偏密，相机需套防雨罩，地面积水正好借来拍倒影",
  heavy: "雨势偏大，别安排户外拍摄，别在低洼处停留", storm: "暴雨，别出门拍摄",
};
const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86]);
const SNOW_ACTION = "注意防滑和电池保暖";
export const MISSING_PRECIPITATION = "这一小时没有降水预报。";
export function rainEffect(mm: number): string {
  const kind = rainClass(mm);
  if (kind === "moderate" && mm >= HEAVY_RAIN_MM) {
    return `${HAZARD_WORDS["heavy-rain"].label}，${HAZARD_WORDS["heavy-rain"].action}`;
  }
  return RAIN_EFFECT[kind];
}
export function rainReading(amount: Metric<number>, chance: Metric<number>, code: Metric<number>): Reading {
  const freeze = freezingRain(code);
  const snow = present(code) && SNOW_CODES.has(code.value);
  if (!present(amount)) return { label: "雨情不明", key: "unknown",
    detail: freeze ? `${MISSING_PRECIPITATION}${HAZARD_WORDS.sleet.detail}。` : MISSING_PRECIPITATION };
  const kind = rainClass(amount.value);
  if (freeze) return { label: RAIN_NAMES[kind], key: kind, detail: `预报降水${rainAmountText(amount.value)}，天气类型为冻雨；${HAZARD_WORDS.sleet.detail}。` };
  if (snow) {
    return { label: kind === "none" ? RAIN_NAMES.none : "下雪", key: kind === "none" ? kind : "snow",
      detail: `降水${rainAmountText(amount.value)}（按融化后的水量算），${SNOW_ACTION}。` };
  }
  if (kind === "none") {
    const detail = !present(chance) ? "预报雨量为 0，没有降水概率预报。" : chance.value < 20 ? "降水几无可能。"
      : chance.value < 40 ? `降雨可能不大（${Math.round(chance.value)}%）。`
      : chance.value < 70 ? `有 ${Math.round(chance.value)}% 概率下雨，出门顺手带把伞。` : `很可能转雨（${Math.round(chance.value)}%），带好雨具。`;
    return { label: "无雨", key: kind, detail };
  }
  const chanceText = present(chance) ? `（降水概率 ${Math.round(chance.value)}%）` : "";
  return { label: RAIN_NAMES[kind], key: kind,
    detail: `${rainAmountText(amount.value)}，${rainEffect(amount.value)}${chanceText}。` };
}

export type SkyKey = "clear" | "partly" | "cloudy" | "overcast" | "fog" | "drizzle" | "rain" | "showers" | "snow" | "sleet" | "thunder" | "unknown";
/** Ordered from most to least weather-significant, for picking a period's dominant sky. */
export const SKY_SEVERITY: SkyKey[] = ["thunder", "snow", "sleet", "rain", "showers", "drizzle", "fog", "overcast", "cloudy", "partly", "clear", "unknown"];
export const SKY_NAMES: Record<SkyKey, string> = {
  clear: "晴", partly: "少云", cloudy: "多云", overcast: "阴", fog: "雾", drizzle: "毛毛雨",
  rain: "雨", showers: "阵雨", snow: "雪", sleet: HAZARD_WORDS.sleet.label, thunder: "雷雨", unknown: "天气不明",
};
export function skyKey(code: Metric<number>, cloud: Metric<number>): SkyKey {
  if (present(code)) {
    const c = code.value;
    if ([95, 96, 97, 99].includes(c)) return "thunder";
    if (SNOW_CODES.has(c)) return "snow";
    if (freezingRain(code)) return "sleet";
    if ([80, 81, 82].includes(c)) return "showers";
    if ([61, 63, 65].includes(c)) return "rain";
    if ([51, 53, 55].includes(c)) return "drizzle";
    if ([45, 48].includes(c)) return "fog";
    if (!present(cloud)) {
      if (c === 3) return "overcast";
      if (c === 2) return "cloudy";
      if (c === 1) return "partly";
      if (c === 0) return "clear";
    }
  }
  if (!present(cloud)) return "unknown";
  return cloud.value <= 20 ? "clear" : cloud.value <= 50 ? "partly" : cloud.value < 85 ? "cloudy" : "overcast";
}
const SKY_EFFECT: Record<SkyKey, string> = {
  clear: "晴空干净，几乎不见云影", partly: "蓝天占大半，零星浮云点缀天际",
  cloudy: "云层渐厚，偶有蓝天从云隙透出", overcast: "厚云铺满天幕，天色匀净发灰",
  fog: "远景隐在雾气里，画面自带柔和留白", drizzle: "细雨绵绵，街面泛起水光，镜头前要勤擦",
  rain: "雨势明显，拍雨景记得给相机做好防水", showers: "阵雨来去匆匆，可以守候雨歇后的湿润反光",
  snow: `雪花正落，场景线条被悄悄简化，${SNOW_ACTION}`, sleet: HAZARD_WORDS.sleet.detail,
  thunder: `${HAZARD_WORDS.thunderstorm.label}，${HAZARD_WORDS.thunderstorm.action}`, unknown: "这一小时没有天气类型和云量预报",
};
export function skyReading(code: Metric<number>, cloud: Metric<number>): Reading {
  const key = skyKey(code, cloud);
  return { label: SKY_NAMES[key], key, detail: `${SKY_EFFECT[key]}。` };
}

const VISIBILITY_LEVELS = {
  "clear-far": { label: "很清晰", effect: "远景极清，远山与城市天际线轮廓分明" },
  clear: { label: "清晰", effect: "远景清楚，城市与山体的前后层次拉得开" },
  hazy: { label: "远处发灰", effect: "远处开始发灰，远景层次变浅，更适合中近景构图" },
  misty: { label: "朦胧", effect: "远处一片灰蒙，适合收窄视野拍近景或朦胧氛围" },
  fog: { label: "有雾", effect: "浓雾漫开，适合拍隐在雾里的树影与建筑轮廓" },
  "low-visibility": { label: "很难看远", effect: "画面只看得到近处景物，雾、霾或沙尘都能遮住远景" },
};
function visibilityKey(meters: number, humidity?: Metric<number>, code?: Metric<number>): keyof typeof VISIBILITY_LEVELS {
  if (meters >= 20000) return "clear-far";
  if (meters >= 10000) return "clear";
  if (meters >= 5000) return "hazy";
  if (meters >= 1000) return "misty";
  return (humidity && present(humidity) && humidity.value >= 90) || (code && present(code) && [45, 48].includes(code.value))
    ? "fog" : "low-visibility";
}
export function visibilityEffect(visibility: Metric<number>, humidity?: Metric<number>, code?: Metric<number>): string | null {
  return present(visibility) ? VISIBILITY_LEVELS[visibilityKey(visibility.value, humidity, code)].effect : null;
}
export function visibilityReading(visibility: Metric<number>, humidity?: Metric<number>, code?: Metric<number>): Reading {
  if (!present(visibility)) return { label: "远景不明", key: "unknown", detail: "这一小时没有能见度预报。" };
  const key = visibilityKey(visibility.value, humidity, code);
  const { label, effect } = VISIBILITY_LEVELS[key];
  const far = distanceText(visibility.value);
  const distance = far.startsWith("不到") ? far : `${visibility.value < 1000 ? "只有" : ""}约 ${far}`;
  return { label, key, detail: `能见度${distance}，${effect}。` };
}

/** US EPA AQI categories in Chinese; never mixed with China's AQI names or colours. */
const AIR_LEVELS = [
  { upper: 50, label: "良好", key: "good", effect: "空气洁净，户外拍摄轻松" },
  { upper: 100, label: "中等", key: "moderate", effect: "空气尚可，日常外拍照常" },
  { upper: 150, label: "对敏感人群不健康", key: "sensitive", effect: "老人、孩子和呼吸道敏感者少在户外停留" },
  { upper: 200, label: "不健康", key: "unhealthy", effect: "空气偏重，户外尽量缩短停留，可以戴口罩" },
  { upper: 300, label: "非常不健康", key: "very-unhealthy", effect: "空气很差，别在户外久留" },
  { upper: Infinity, label: "有害", key: "hazardous", effect: "空气有害，尽量待在室内" },
] as const;
export function airLevel(aqi: number) { return AIR_LEVELS.find((level) => Math.round(aqi) <= level.upper)!; }
export function airEffect(aqi: number): string { return airLevel(aqi).effect; }
export function adverseAir(key: string): boolean {
  return key === "sensitive" || key === "unhealthy" || key === "very-unhealthy" || key === "hazardous";
}
export function airReading(aqi: Metric<number>): Reading {
  if (!present(aqi)) return { label: "空气不明", key: "unknown", detail: "这一小时没有空气质量预报。" };
  const level = airLevel(aqi.value);
  return { label: `空气${level.label}`, key: level.key,
    detail: `美国标准 AQI ${Math.round(aqi.value)}，${level.effect}。` };
}

function lightDescription(light: LightAssessment, cloud?: Metric<number>): Reading {
  const unknownLight = cloud && present(cloud) ? "这一小时缺少判断光质的预报。" : "没有云量预报。";
  const morning = light.azimuth !== null && light.azimuth < 180;
  if (light.phase === "night") return { label: "天黑", key: "night", detail: "太阳在地平线下，适合借街灯、橱窗和车流拍夜景。" };
  if (light.phase === "blue") return { label: "蓝调时刻", key: "blue",
    detail: `${morning ? "晨光微露，天幕呈深蓝，城市灯火尚未熄灭" : "日落余韵未散，天色渐入深蓝，街灯刚亮起"}；环境光暗，慢门要稳住机身。` };
  if (light.phase === "golden") return { label: "黄金时刻", key: "golden",
    detail: light.altitude !== null && light.altitude < 0 ? `${morning ? "太阳尚在地平线下，天际已泛起微光" : "太阳刚隐去，西天还留着一抹余晖"}。`
      : light.character === "diffuse" ? "太阳压得很低，但厚云挡路，天边暖色难以透出。"
      : light.character === "unknown" ? `太阳贴近地平线，${cloud && present(cloud) ? "光质未明。" : "缺少云量预报。"}`
      : light.character === "variable" ? "太阳贴近地平线，暖光从云隙斜洒，影子拉得修长。"
      : "太阳贴近地平线，暖光斜洒，影子拉得修长。" };
  if (light.phase === "day") {
    if (light.character === "direct") return light.altitude !== null && light.altitude > 30
      ? { label: "硬光", key: "hard", detail: "阳光直落，明暗切面利落，人脸与建筑下方会压出浓重阴影。" }
      : { label: "斜射阳光", key: "low-sun", detail: "阳光斜照过来，建筑立面与物体边缘立体感很足，投影偏长。" };
    if (light.character === "diffuse") return { label: "柔光", key: "soft", detail: "云层像一块天然柔光布，光线铺得均匀、影子很淡，适合人像与小景。" };
    if (light.character === "variable") return { label: "忽明忽暗", key: "mixed", detail: "云影时开时合，明暗交替得快，适合守候云缝漏下的一束光。" };
    return { label: "白天", key: "day", detail: unknownLight };
  }
  return { label: "光线不明", key: "unknown", detail: "这一小时的太阳位置暂时算不出来。" };
}

export function lightReading(light: LightAssessment, cloud?: Metric<number>): ShortReading {
  const reading = lightDescription(light, cloud);
  return { ...reading, short: reading.detail.match(/^[^。！？]*[。！？]?/)![0] };
}

/** Hour context is explicitly Beijing time, independent of the host timezone. */
export function sunPositionReading(light: LightAssessment, hourStart?: string | number): Reading {
  if (light.azimuth === null || light.altitude === null) {
    return { label: "太阳位置算不出来", detail: "这一小时的太阳位置暂时算不出来。", key: "unknown" };
  }
  const morning = hourStart === undefined ? light.azimuth < 180 : Number(shanghaiIso(hourStart).slice(11, 13)) < 12;
  const position = light.altitude >= 0 ? `离地平线 ${trimZero(light.altitude)}°`
    : light.altitude >= -6 ? morning ? "快日出了" : "刚落山，天还亮"
      : morning ? "还没出来" : "已落山";
  return { label: `${bearingName(light.azimuth)} · ${position}`,
    detail: `方位 ${trimZero(light.azimuth)}°，高度 ${trimZero(light.altitude)}°。`,
    key: light.altitude >= 0 ? "above-horizon" : morning ? "before-sunrise" : "after-sunset" };
}

export function temperatureReading(temperature: Metric<number>, humidity: Metric<number>): Reading {
  if (!present(temperature)) return { label: "气温不明", key: "unknown",
    detail: present(humidity) ? `湿度 ${Math.round(humidity.value)}%，没有气温预报。` : "这一小时没有气温预报。" };
  const humid = present(humidity) ? humidity.value >= 90 ? `湿度 ${Math.round(humidity.value)}%，空气很潮，从冷处进暖处镜头容易起雾。`
    : `湿度 ${Math.round(humidity.value)}%。` : "没有湿度预报。";
  return { label: `${Math.round(temperature.value)}°C`, key: "temperature", detail: humid };
}

export function hourReadings(hour: Hour) {
  const w = hour.weather;
  return { sky: skyReading(w.weatherCode, w.cloudTotal), rain: rainReading(w.precipitation, w.precipitationProbability, w.weatherCode),
    wind: windReading(w.windSpeed, w.windGust, w.windFrom, w.temperature, w.humidity), visibility: visibilityReading(w.visibility, w.humidity, w.weatherCode),
    air: airReading(hour.air.referenceAqi), light: lightReading(hour.light, w.cloudTotal), sun: sunPositionReading(hour.light, hour.start),
    temperature: temperatureReading(w.temperature, w.humidity) };
}
export type HourReadings = ReturnType<typeof hourReadings>;
