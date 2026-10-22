import { calculateSolarPosition } from "../solar";
import { toEpoch } from "../time";
import type { LightAssessment, Location, Metric, SolarEvents } from "../types";
import { metricLimitations, present } from "./shared";

type Position = ReturnType<typeof calculateSolarPosition>;
const inRange = (epoch: number, range: { start: string; end: string } | null) =>
  range !== null && epoch >= Date.parse(range.start) && epoch < Date.parse(range.end);

/** P6.2: a condition assessment, never a light-meter measurement. */
export function assessLightAtPosition(instant: string | number, position: Position,
  cloud: Metric<number>, solar: SolarEvents): LightAssessment {
  const epoch = toEpoch(instant);
  const { altitude, azimuth } = position;
  const phase: LightAssessment["phase"] = altitude === null ? "unknown" : altitude < -6 ? "night"
    : [solar.morningBlue, solar.eveningBlue].some((range) => inRange(epoch, range)) ? "blue"
    : [solar.morningGolden, solar.eveningGolden].some((range) => inRange(epoch, range)) ? "golden"
    : altitude >= 0 ? "day" : "unknown";
  const cloudKnown = present(cloud);
  const character: LightAssessment["character"] = altitude === null || altitude < 0 || !cloudKnown ? "unknown"
    : cloud.value <= 25 ? "direct" : cloud.value >= 75 ? "diffuse" : "variable";
  const phaseText = { night: "夜间，本版不生成常规自然光窗口。", blue: "蓝调时段，环境亮度偏低。",
    golden: "金调时段，太阳处于低角度阶段。", day: "白天太阳阶段。", unknown: "太阳阶段暂无法完整判断。" }[phase];
  const characterText = character === "direct" ? `可能以直射光为主${altitude! > 30 ? "，明暗反差较强" : "，光线角度较低"}。`
    : character === "diffuse" ? "可能以漫射光为主，不保证明亮。"
    : character === "variable" ? "间歇直射或变化光线，关注云隙变化。"
    : !cloudKnown ? "云量缺失，光照性质暂无法判断。" : altitude === null ? "太阳位置缺失，光照性质暂无法判断。"
    : "太阳在地平线下，不把天文时段当作直射光。";
  return { phase, character, altitude, azimuth, description: `${phaseText}${characterText}`,
    reasons: ["P6.2：太阳位置为天文计算，天气采用所属小时的模型预报。",
      ...(cloudKnown ? [`总云量 ${cloud.value}%。`, ...(["blue", "golden"].includes(phase)
        ? [cloud.value >= 75 ? "较多云层可能遮挡预期蓝调／金调效果。" : "云层仍可能改变预期蓝调／金调效果。"] : [])] : [])],
    limitations: [...position.notes, ...metricLimitations([cloud]), "光照为条件性解释；天气变化及现场遮挡需实地复核。"],
    sourceIds: cloud.sourceIds };
}
export function assessLight(instant: string | number, location: Pick<Location, "latitude" | "longitude">,
  cloud: Metric<number>, solar: SolarEvents): LightAssessment {
  return assessLightAtPosition(instant, calculateSolarPosition(instant, location), cloud, solar);
}
