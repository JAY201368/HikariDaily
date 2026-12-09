/**
 * 文件作用：维护基础晚霞规则的等级、时态和行动词表，并把物理模型的等级、可见方向、有效窗口和风险资格转成读者文案。
 *
 * 模块调用关系：
 * - 上游调用方：domain/photography/sunset 与 content/advice、interpret/index、interpret/verdict 使用基础词表。
 *   components/daily-journal/journal/light-sunset 和 server/journal/generation/v3/truth-packet 使用物理模型措辞。
 * - 下游依赖：domain/photography/sunset-physics 提供晚霞评估和天空覆盖范围的类型。
 */
import type { PhysicalSunsetAssessment, SunsetExtent } from "../../domain/photography/sunset-physics";

/** Frozen baseline wording. New physics uses its own range/qualification below. */
export const SUNSET_WORDS = {
  5: { label: "很高", prospect: "晚霞机会很大", retrospective: "当时的云况很有利", action: "日落前 20 分钟到位，看西边" },
  4: { label: "较高", prospect: "有机会出晚霞", retrospective: "当时的云况不错", action: "日落前后留意西边的天空" },
  3: { label: "一般", prospect: "晚霞有一点机会", retrospective: "当时的条件一般", action: "顺路的话看一眼西边" },
  2: { label: "偏低", prospect: "晚霞机会不大", retrospective: "当时的条件不太好", action: "不必专门等" },
  1: { label: "很低", prospect: "晚霞基本没戏", retrospective: "当时的条件很差", action: "不必专门等" },
  unknown: { label: "暂时判断不了", prospect: "晚霞暂时判断不了", retrospective: "当时的晚霞条件暂时判断不了", action: "不建议专门为它等" },
} as const;

export const SUNSET_NEAR_ACTION = "现在留意西边的天空";

export const PHYSICAL_SUNSET_WORDS = {
  5: "霞色鲜明、铺展条件强", 4: "霞色较强、可见范围较好", 3: "霞色中等、有可拍云层",
  2: "霞色偏弱或范围较小", 1: "可着色条件很少", unknown: "晚霞条件缺少完整证据",
} as const;
const clock = (t: string) => new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(t));
const period = (range: { start: string; end: string }) => `${clock(range.start)}–${clock(range.end)}`;
function sunsetDirections(extent: SunsetExtent) {
  const names = ["北", "东北", "东", "东南", "南", "西南", "西", "西北"];
  return [...new Set(extent.sectors.map((s) => names[Math.round((s.azimuthRange[0] + s.azimuthRange[1]) / 2 / 45) % 8]))].join("、");
}
/** Wording is a projection of exact model windows, never a second opportunity
 * decision or a fixed due-west invitation. No raw scores are shown to readers. */
export function createPhysicalSunsetInterpretation(a: PhysicalSunsetAssessment) {
  const title = a.overall.level === null ? PHYSICAL_SUNSET_WORDS.unknown : PHYSICAL_SUNSET_WORDS[a.overall.level];
  const directions = sunsetDirections(a.overall.extent);
  const selectedSectors = a.windows.filter((w) => a.selection.windowIds.includes(w.id)).flatMap((w) => w.remainingExtent.sectors);
  const actionDirections = sunsetDirections({ sectors: selectedSectors, solidAngleSr: 0, skyFraction: 0 });
  const dataStates = a.unknowns.map((s) => s.replaceAll("weatherCode", "天气现象").replaceAll("windSpeed", "风速").replaceAll("referenceAqi", "空气质量指数"));
  const windows = a.windows.map((w) => ({ id: w.id, range: w.range, status: w.status, qualification: w.qualification,
    line: `${period(w.range)}，${w.status === "past" ? "已结束" : w.status === "ongoing" ? `正在进行，剩余约${Math.ceil(w.remainingMinutes)}分钟` : "接下来"}。${PHYSICAL_SUNSET_WORDS[w.remainingLevel ?? w.level]}。` +
      ((w.status === "past" ? w.extent : w.remainingExtent).sectors.length ? `云色方向为${sunsetDirections(w.status === "past" ? w.extent : w.remainingExtent)}侧。` : "") +
      (w.waitingValue === "blocked" ? w.blockers.join("") : w.waitingValue === "unknown" ? "这一时段的天气风险资格缺项。" : w.waitingValue === "worthwhile" ? "这段时间值得等待。" : w.waitingValue === "nearby" ? "经过附近时留意这段天空。" : "") }));
  const action = a.selection.state === "past" ? "评价窗口已经结束，这里保留对应时段的预报分析。"
    : a.selection.state === "blocked" ? a.sequence.flatMap((f) => f.blockers)[0] ?? "评价时段存在户外拍摄风险。"
      : a.selection.state === "unknown" ? dataStates[0] ?? "云层光路证据缺失。"
        : a.selection.state === "available" ? `按等待窗口安排机位，留出${actionDirections || "对应方向"}侧的天空。`
          : a.selection.state === "nearby" ? `经过附近时留意${actionDirections || "对应方向"}侧的云色。` : "可着色云层或光路条件较少。";
  return { title, action, evaluation: a.evaluationRanges.map(period).join("、"),
    strength: a.overall.level, directions: directions || null, skyFraction: a.overall.extent.skyFraction,
    peak: a.peak ? `局部较佳条件在${clock(a.peak.at)}，对应${sunsetDirections({ sectors: [{ azimuthRange: a.peak.azimuthRange, elevationRange: a.peak.elevationRange }], solidAngleSr: 0, skyFraction: 0 })}侧云层。` : null,
    relationship: a.overall.peakRelation === "local-or-brief" ? "局部较强条件只占部分天空或部分时段，整体表现较弱。"
      : a.overall.peakRelation === "sustained" ? "较强条件覆盖多个时段和可见方向。" : null,
    windows, dataStates };
}
