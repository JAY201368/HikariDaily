/**
 * 文件作用：把物理晚霞帧聚合成稳定标识的等待窗口，合并天空方向范围，并按查询时刻重算剩余时长、等级和等待价值。
 *
 * 模块调用关系：
 * - 上游调用方：sunset-physics/index 构造初次评估窗口，server/journal/reader/applicability 用阅读时刻刷新既有评估。
 * - 下游依赖：domain/time 处理时刻，../evidence-sampling 生成稳定标识，parameters 映射剩余等级，types 定义帧、范围和窗口结构。
 */
import { shanghaiIso, toEpoch } from "../../time";
import { stableIdentity } from "../evidence-sampling";
import { physicalSunsetLevel } from "./parameters";
import type { PhysicalFrame, PhysicalSunsetAssessment, PhysicalSunsetParameters, PhysicalSunsetWindow, SunsetExtent } from "./types";

export function unionExtent(extents: SunsetExtent[]): SunsetExtent {
  const sectors = [...new Map(extents.flatMap((e) => e.sectors).map((s) => [JSON.stringify(s), s])).values()]
    .sort((a, b) => a.azimuthRange[0] - b.azimuthRange[0] || a.elevationRange[0] - b.elevationRange[0]);
  const solidAngleSr = sectors.reduce((sum, s) => sum + (s.azimuthRange[1] - s.azimuthRange[0]) * Math.PI / 180 *
    (Math.sin(s.elevationRange[1] * Math.PI / 180) - Math.sin(s.elevationRange[0] * Math.PI / 180)), 0);
  return { sectors, solidAngleSr, skyFraction: solidAngleSr / (2 * Math.PI) };
}
export function projectPhysicalSunsetWindows(frames: PhysicalFrame[], now: number, evidenceHash: string, p: PhysicalSunsetParameters): PhysicalSunsetWindow[] {
  const groups: PhysicalFrame[][] = [];
  for (const frame of frames) {
    if (frame.score === null || !frame.extent.sectors.length) continue;
    const previous = groups.at(-1)?.at(-1);
    if (previous && previous.range.end === frame.range.start && previous.sunsetTime === frame.sunsetTime && previous.qualification === frame.qualification &&
      JSON.stringify(previous.blockers) === JSON.stringify(frame.blockers)) groups.at(-1)!.push(frame);
    else groups.push([frame]);
  }
  return groups.map((group) => {
    const range = { start: group[0].range.start, end: group.at(-1)!.range.end };
    const minutes = (Date.parse(range.end) - Date.parse(range.start)) / 60000;
    const mean = group.reduce((sum, f) => sum + f.score! * (Date.parse(f.range.end) - Date.parse(f.range.start)) / 60000, 0) / minutes;
    const level = physicalSunsetLevel(mean, p), qualification = group[0].qualification;
    return projectPhysicalWindow({ id: `sunset-window:${stableIdentity([evidenceHash, p, range, qualification])}`, range, frameIds: group.map((f) => f.id), level,
      qualification, blockers: group[0].blockers, extent: unionExtent(group.map((f) => f.extent)) }, group, now, p);
  });
}
function projectPhysicalWindow(window: Omit<PhysicalSunsetWindow, "status" | "remainingRange" | "remainingMinutes" | "waitingValue" | "remainingLevel" | "remainingExtent">, group: PhysicalFrame[], now: number, p: PhysicalSunsetParameters): PhysicalSunsetWindow {
    const { range, qualification } = window;
    const status = now >= Date.parse(range.end) ? "past" as const : now < Date.parse(range.start) ? "future" as const : "ongoing" as const;
    const remainingRange = status === "past" ? null : { start: shanghaiIso(Math.max(now, Date.parse(range.start))), end: range.end };
    const remainingMinutes = remainingRange ? (Date.parse(range.end) - Date.parse(remainingRange.start)) / 60000 : 0;
    const remainingFrames = group.filter((f) => Date.parse(f.range.end) > now);
    const remainingMean = remainingMinutes ? remainingFrames.reduce((sum, f) => sum + f.score! *
      (Date.parse(f.range.end) - Math.max(now, Date.parse(f.range.start))) / 60000, 0) / remainingMinutes : null;
    const remainingLevel = remainingMean === null ? null : physicalSunsetLevel(remainingMean, p);
    const waitingValue = status === "past" ? "none" : qualification === "blocked" ? "blocked" : qualification === "unknown" ? "unknown"
      : remainingLevel !== null && remainingLevel >= 3 && remainingMinutes >= p.minimumWindowMinutes ? "worthwhile" : "nearby";
    return { ...window, status, remainingRange, remainingMinutes, waitingValue, remainingLevel, remainingExtent: unionExtent(remainingFrames.map((f) => f.extent)) };
}

export function physicalSunsetTimeSelection(sequence: PhysicalFrame[], windows: PhysicalSunsetWindow[], score: number | null, now: number): PhysicalSunsetAssessment["selection"] {
  const actionable = windows.filter((w) => w.waitingValue === "worthwhile" || w.waitingValue === "nearby");
  const remaining = sequence.filter((f) => Date.parse(f.range.end) > now);
  const selectionState = actionable.some((w) => w.waitingValue === "worthwhile") ? "available" : actionable.length ? "nearby"
    : sequence.length && !remaining.length ? "past" : remaining.length && remaining.every((f) => f.qualification === "blocked") ? "blocked"
      : score === null || remaining.some((f) => f.score === null || f.qualification === "unknown") ? "unknown" : "no-opportunity";
  return { state: selectionState, windowIds: actionable.map((w) => w.id),
      waitingWindowIds: actionable.filter((w) => w.status === "future").map((w) => w.id), activeWindowIds: actionable.filter((w) => w.status === "ongoing").map((w) => w.id),
      recordWindowIds: windows.filter((w) => w.status === "past").map((w) => w.id) };
}

/** Preserve original window IDs, assessedAt and input identity as the clock advances. */
export function projectPhysicalSunset(assessment: PhysicalSunsetAssessment, now: string | number) {
  const epoch = toEpoch(now);
  const frames = new Map(assessment.sequence.map(frame => [frame.id, frame]));
  const windows = assessment.windows.map(window => projectPhysicalWindow(window, window.frameIds.map(id => {
    const frame = frames.get(id); if (!frame) throw new RangeError("晚霞窗口缺少原始计算帧"); return frame;
  }), epoch, assessment.parameters));
  return { ...assessment, windows, selection: physicalSunsetTimeSelection(assessment.sequence, windows, assessment.overall.score, epoch), projectedAt: shanghaiIso(epoch) };
}
