/**
 * 文件作用：按地点坐标计算北京时间日内的日出日落、蓝调与黄金时段，以及指定时刻的太阳高度与从正北顺时针计算的方位。
 *
 * 模块调用关系：
 * - 上游调用方：domain/photography 的窗口、光线与晚霞模型，content/interpret/light-context 及日刊 editorial、light-sunset、schedule 复用。
 *   server/capabilities/service 和 server/journal 的 reader、scheduler 查询天文事件。
 * - 下游依赖：domain/schemas/primitives 校验坐标和日期，domain/time 确定北京时间日界和正午，domain/types 定义太阳事件类型，外部 SunCalc 提供天文计算。
 */
import SunCalc from "suncalc";
import { CoordinatesSchema, LocalDateSchema } from "../schemas/primitives";
import type { SolarEvents } from "../types";
import { shanghaiDayBounds, shanghaiIso, shanghaiNoon, toEpoch } from "../time";

const MORNING_MINUS_FOUR = "hikariMorningMinusFour";
const EVENING_MINUS_FOUR = "hikariEveningMinusFour";
// SunCalc 1.9.0 exposes its event table; checking it also protects module reloads.
const times = (SunCalc as typeof SunCalc & { times: [number, string, string][] }).times;
if (!times.some(([angle, morning, evening]) => angle === -4 &&
  morning === MORNING_MINUS_FOUR && evening === EVENING_MINUS_FOUR)) {
  SunCalc.addTime(-4, MORNING_MINUS_FOUR, EVENING_MINUS_FOUR);
}

const LIMITATION = "太阳事件按地点坐标与北京时间日期计算。";
const EVENT_KEYS = ["dawn", MORNING_MINUS_FOUR, "sunrise", "goldenHourEnd",
  "goldenHour", "sunset", EVENING_MINUS_FOUR, "dusk"] as const;
const EVENT_NAMES: Record<string, string> = {
  dawn: "晨光开始", [MORNING_MINUS_FOUR]: "晨间蓝调结束", sunrise: "日出",
  goldenHourEnd: "晨间黄金时段结束", goldenHour: "傍晚黄金时段开始",
  sunset: "日落", [EVENING_MINUS_FOUR]: "傍晚蓝调开始", dusk: "暮光结束",
};

function emptyEvents(reason: string): SolarEvents {
  return { sunrise: null, sunset: null, morningBlue: null, morningGolden: null,
    eveningGolden: null, eveningBlue: null, notes: [reason, LIMITATION] };
}

/** Adjacent solar cycles cover the Shanghai day even when local sunset precedes
 * local sunrise in that product day. SunCalc uses observer height 0; research
 * camera-height ephemerides (for example Astral at 36 m) are a separate method. */
export function calculateSolarEvents(
  localDate: string,
  coordinates: { latitude: number; longitude: number },
): SolarEvents {
  if (!LocalDateSchema.safeParse(localDate).success) return emptyEvents("目标日期无效，无法计算太阳事件。");
  if (!CoordinatesSchema.safeParse(coordinates).success) return emptyEvents("地点坐标无效，无法计算太阳事件。");
  const { start: dayStart, end: dayEnd } = shanghaiDayBounds(localDate);
  const notes = [LIMITATION];
  const cycles = [-1, 0, 1].map((offset) => {
    const raw = SunCalc.getTimes(new Date(shanghaiNoon(localDate) + offset * 86400000),
      coordinates.latitude, coordinates.longitude, 0) as unknown as Record<string, Date>;
    const events: Record<string, number | null> = {};
    for (const key of EVENT_KEYS) {
      const value = raw[key];
      events[key] = value instanceof Date && Number.isFinite(value.getTime()) ? value.getTime() : null;
    }
    // Only compare within one morning/evening of one cycle. The Shanghai day
    // may legitimately contain the previous cycle's sunset before sunrise.
    for (const keys of [EVENT_KEYS.slice(0, 4), EVENT_KEYS.slice(4)]) {
      const valid = keys.filter((key) => events[key] !== null);
      const invalid = new Set<string>();
      for (let i = 1; i < valid.length; i++) {
        if (events[valid[i - 1]]! >= events[valid[i]]!) {
          invalid.add(valid[i - 1]); invalid.add(valid[i]);
          notes.push(`${EVENT_NAMES[valid[i - 1]]}与${EVENT_NAMES[valid[i]]}的事件顺序异常，已标为缺失。`);
        }
      }
      invalid.forEach((key) => { events[key] = null; });
    }
    return events;
  });
  const instants = (key: string) => [...new Set(cycles.flatMap((cycle) => {
    const value = cycle[key];
    return value !== null && value >= dayStart && value < dayEnd ? [value] : [];
  }))].sort((a, b) => a - b).map(shanghaiIso);
  const ranges = (startKey: string, endKey: string) => cycles.flatMap((cycle) => {
    const start = cycle[startKey], end = cycle[endKey];
    return start !== null && end !== null && start < end && start < dayEnd && end > dayStart
      ? [{ start: shanghaiIso(start), end: shanghaiIso(end) }] : [];
  }).filter((range, i, all) => all.findIndex((r) => r.start === range.start && r.end === range.end) === i)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const occurrences = {
    sunrise: instants("sunrise"), sunset: instants("sunset"),
    morningBlue: ranges("dawn", MORNING_MINUS_FOUR),
    morningGolden: ranges(MORNING_MINUS_FOUR, "goldenHourEnd"),
    eveningGolden: ranges("goldenHour", EVENING_MINUS_FOUR),
    eveningBlue: ranges(EVENING_MINUS_FOUR, "dusk"),
  };
  const occurrenceNames = {
    sunrise: "日出", sunset: "日落", morningBlue: "晨间蓝调时段",
    morningGolden: "晨间黄金时段", eveningGolden: "傍晚黄金时段", eveningBlue: "傍晚蓝调时段",
  };
  for (const key of Object.keys(occurrences) as (keyof typeof occurrences)[]) {
    const values = occurrences[key], name = occurrenceNames[key];
    if (!values.length) notes.push(`目标北京时间日期内无有效${name}。`);
    if (values.length > 1) notes.push(`该日有${values.length}${key === "sunrise" || key === "sunset" ? "次" : "段"}${name}。`);
  }
  const primaryRange = (key: "morningBlue" | "morningGolden" | "eveningGolden" | "eveningBlue",
    startKey: string, endKey: string, anchor: "sunrise" | "sunset") => {
    const primary = occurrences[anchor][0];
    const cycle = primary ? cycles.find((c) => c[anchor] === Date.parse(primary)) : undefined;
    return occurrences[key].find((r) => cycle && Date.parse(r.start) === cycle[startKey] && Date.parse(r.end) === cycle[endKey])
      ?? occurrences[key][0] ?? null;
  };
  return {
    sunrise: occurrences.sunrise[0] ?? null, sunset: occurrences.sunset[0] ?? null,
    morningBlue: primaryRange("morningBlue", "dawn", MORNING_MINUS_FOUR, "sunrise"),
    morningGolden: primaryRange("morningGolden", MORNING_MINUS_FOUR, "goldenHourEnd", "sunrise"),
    eveningGolden: primaryRange("eveningGolden", "goldenHour", EVENING_MINUS_FOUR, "sunset"),
    eveningBlue: primaryRange("eveningBlue", EVENING_MINUS_FOUR, "dusk", "sunset"),
    occurrences, notes: [...new Set(notes)],
  };
}

/** SunCalc: south=0 toward west; public bearing: north=0 clockwise. */
export function toNorthClockwiseDegrees(radians: number): number | null {
  if (!Number.isFinite(radians)) return null;
  const degrees = (radians * 180 / Math.PI + 180) % 360;
  return (degrees + 360) % 360;
}

export function calculateSolarPosition(instant: string | number, coordinates: { latitude: number; longitude: number }) {
  const missing = { altitude: null, azimuth: null, notes: ["无效时刻、坐标或太阳位置，暂无法计算。"] };
  if (!CoordinatesSchema.safeParse(coordinates).success) return missing;
  let epoch: number;
  try { epoch = toEpoch(instant); } catch { return missing; }
  const position = SunCalc.getPosition(new Date(epoch), coordinates.latitude, coordinates.longitude);
  const altitude = position.altitude * 180 / Math.PI;
  const azimuth = toNorthClockwiseDegrees(position.azimuth);
  if (!Number.isFinite(altitude) || altitude < -90 || altitude > 90 || azimuth === null) return missing;
  return { altitude, azimuth, notes: [LIMITATION] };
}
