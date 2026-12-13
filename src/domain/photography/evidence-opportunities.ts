/**
 * 文件作用：定义风光、人像和街拍的具体拍摄目标，用光线、云雾、能见度等证据匹配适用目标并给出等级及理由。
 *
 * 模块调用关系：
 * - 上游调用方：evidence-analysis 匹配片段机会，components/daily-journal/journal/advice 和 format、server/journal/generation/persistence 和 v3/truth-packet 复用目标定义。
 * - 下游依赖：evidence-sampling 筛选字段及合格小时降水，evidence-types 和 domain/types 提供分析参数、目标和题材类型。
 */
import type { Genre } from "../types";
import type { EvidenceLight, EvidencePhotographyParameters, PhotographyGoal } from "./evidence-types";
import { chooseReading, hourlyPrecipitationReadings, type EvidenceReading } from "./evidence-sampling";

type GoalDefinition = { genre: Genre; title: string; action: string; alternative: string };
export const PHOTOGRAPHY_GOALS: Record<PhotographyGoal, GoalDefinition> = {
  "distant-layers": { genre: "landscape", title: "远景与天际线", action: "用中长焦排列远近轮廓，让天际线留出呼吸。", alternative: "转向建筑和树木的近景关系。" },
  "low-angle-relief": { genre: "landscape", title: "低角度光下的地形", action: "侧对太阳取景，用长影子突出地形起伏。", alternative: "用近景纹理组织画面。" },
  "fog-layers": { genre: "landscape", title: "雾中近远层次", action: "寻找前景树木或建筑，用深浅轮廓组织雾景。", alternative: "缩短拍摄距离，保留一个清楚的前景。" },
  "soft-portrait": { genre: "portrait", title: "柔光人像", action: "让人物面向开阔天空，用柔和天光照亮面部。", alternative: "靠近明亮窗边拍半身。" },
  "hard-light-portrait": { genre: "portrait", title: "硬光人像", action: "让人物转向侧光，用清晰阴影塑造脸部切面，并按亮部曝光。", alternative: "移入阴影，利用天空补亮脸部。" },
  "rim-light-portrait": { genre: "portrait", title: "低角度轮廓光人像", action: "让太阳落在人物侧后方，给头发和肩线留出亮边。", alternative: "转为侧光，控制脸部明暗比例。" },
  "street-shadows": { genre: "street", title: "街头光影几何", action: "寻找墙面与长影子的交界，等行人进入亮部。", alternative: "靠近橱窗，拍色彩与人物关系。" },
  "rain-reflections": { genre: "street", title: "雨中街面反光", action: "在有顶棚的位置寻找发亮的铺装，用低机位收进灯光和行人。", alternative: "从檐下拍雨线与橱窗。" },
  "street-colour": { genre: "street", title: "柔光街头色彩", action: "用招牌、衣服和建筑色块组织街头人物关系。", alternative: "贴近门窗和店面拍生活细节。" },
  "blue-city": { genre: "street", title: "蓝调城市轮廓", action: "把深蓝天空留在建筑之间，稳住相机记录城市轮廓。", alternative: "靠近明亮店面拍人物剪影。" },
};
export const BLUE_CITY_REASON = '蓝调时段可用偏冷的天光衬出建筑剪影。';

export function goalDirectState(goal: PhotographyGoal, light: EvidenceLight): string {
  switch (goal) {
    case "distant-layers": return light.transparency.value ?? "unknown";
    case "blue-city": return light.phase;
    case "rain-reflections":
      return light.phase === "blue" || light.phase === "twilight" || light.directDiffuse.value === "twilight" ? "twilight" : "daylight";
    default: return light.directDiffuse.value ?? "unknown";
  }
}

const distantReasons = {
  clear: "能见度充足且大气通透，适合表现远景层次。",
  mixed: "能见度支持远景轮廓，大气微朦。",
  hazy: "能见度达到远景门槛，大气偏浑。",
  unknown: "能见度支持远景轮廓。",
};
export type GoalMatch = { goal: PhotographyGoal; level: 1 | 2 | 3 | 4 | 5; reasons: string[]; evidenceIds: string[]; approximations: string[] };
/** Goal-specific predicates: rain/fog/hard light can create opportunities without
 * passing through a generic fair-weather score. Levels are ordinal rule outputs. */
export function matchPhotographyGoals(light: EvidenceLight, readings: EvidenceReading[], goals: PhotographyGoal[], p: EvidencePhotographyParameters): GoalMatch[] {
  if (light.phase === "night" || light.phase === "unknown" || light.altitude === null) return [];
  const get = (field: string, unit: string) => chooseReading(readings, field, unit);
  const vis = get("visibility", "m"), rain = chooseReading(hourlyPrecipitationReadings(readings), "precipitation", "mm"), humidity = get("humidity", "%"), code = get("weatherCode", "wmo code");
  const wet = rain !== undefined && rain.sample.value! > 0.1 && rain.sample.value! < 5 &&
    !!code && [51, 53, 55, 61, 63, 65, 80, 81, 82].includes(code.sample.value!);
  const daylight = light.altitude >= 0;
  const direct = light.directDiffuse.value === "direct", diffuse = light.directDiffuse.value === "diffuse";
  const low = daylight && light.altitude <= p.lowSunDegrees;
  const fog = code && [45, 48].includes(code.sample.value!) && vis && vis.sample.value! > 0 && vis.sample.value! <= p.fogVisibilityM && humidity && humidity.sample.value! >= p.fogHumidityPercent;
  const matches: GoalMatch[] = [];
  const add = (goal: PhotographyGoal, supported: boolean, level: GoalMatch["level"], reasons: string[], extra: (EvidenceReading | undefined)[] = [], approximations: string[] = []) => {
    if (supported && goals.includes(goal)) matches.push({ goal, level, reasons,
      evidenceIds: [...new Set([...light.evidenceIds, ...extra.flatMap((r) => r ? [r.series.id] : [])])].sort(), approximations });
  };
  add("distant-layers", !!vis && vis.sample.value! >= p.distantVisibilityM,
    light.transparency.value === "clear" && low && !!get("aerosolOpticalDepth550", "1") ? 5 : light.transparency.value === "clear" ? 4 : 3,
    [distantReasons[light.transparency.value ?? "unknown"], ...light.transparency.reasons], [vis]);
  add("low-angle-relief", low && direct, 4, ["太阳位置较低且直射占优，地形明暗与投影拉长。"]);
  add("fog-layers", !!fog, 4, ["天气码预报雾，湿度与低能见度共同支持雾景取向。"], [vis, humidity, code], ["雾景机会采用格点雾预报；垂直雾层厚度和地形遮挡缺少观测。"]);
  add("soft-portrait", daylight && diffuse, 4, ["漫射倾向使面部明暗过渡柔和。"]);
  add("hard-light-portrait", daylight && direct && light.altitude >= p.hardSunDegrees, 4, ["直射占优且太阳较高，清楚的面部阴影可用于硬光造型。"]);
  add("rim-light-portrait", low && direct, 4, ["低角度直射适合人物侧后方轮廓光。"]);
  add("street-shadows", daylight && direct && light.altitude >= 5,
    low && !light.unknowns.some((u) => u.includes("辐射配对")) ? 5 : 4,
    ["直射与太阳位置支持街头投影和明暗交界。"]);
  add("rain-reflections", !!wet, 4, ["时段预报有小到中等降水，可寻找雨中街面反光。"], [rain], ["降水量来自预报；地面积水、铺装反光和路灯状态未提供。"]);
  add("street-colour", daylight && diffuse, 3, ["漫射光减弱浓重投影，适合色块与人物关系。"]);
  add("blue-city", light.phase === "blue", 4, [BLUE_CITY_REASON]);
  return matches;
}
