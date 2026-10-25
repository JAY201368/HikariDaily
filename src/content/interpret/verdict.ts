import type { Genre, GenreAdvice, Hour, Opportunity, RecommendedWindow, SolarEvents, Source } from "../../domain/types";
import { SOURCE_IDS } from "../../domain/normalization";
import { present, timeLabel } from "../../domain/photography/shared";
import { toEpoch } from "../../domain/time";
import type { HourReadings, RainClass, SkyKey } from "./levels";
import { RAIN_NAMES, RAIN_ORDER, rainAmountText } from "./levels";
import type { Period, PeriodName } from "./periods";
import type { RainState } from "./periods";
import { WET_SKIES, dayHour, dominantSky, hourRain, maxRain, wet } from "./periods";
import type { InterpretedRisk } from "./risks";
import { hourSpan } from "./risks";
import { GENRE_NAMES, eveningOver, rainy, showery, whenText, windowLightKey } from "./genres";

export type Tone = "go" | "maybe" | "poor" | "done" | "unknown";
export const HEADLINE_MAX = 28;
const GENRES: Genre[] = ["landscape", "portrait", "street"];

type Context = {
  hours: Hour[]; readings: HourReadings[]; periods: Period[]; risks: InterpretedRisk[];
  advice: Record<Genre, GenreAdvice>; sunset: Opportunity; solar: SolarEvents; sources: Source[]; now: string | number;
};

const hasWeather = (readings: HourReadings[]) => readings.some((reading) => reading.sky.key !== "unknown" || reading.rain.key !== "unknown");
const nowIndex = (hours: Hour[], now: string | number) =>
  Math.min(24, Math.max(0, Math.floor(dayHour(Date.parse(hours[0].start), new Date(toEpoch(now)).toISOString()))));

function joinNames(names: PeriodName[], all: Period[]): string {
  const order = all.map((period) => period.name);
  const groups: PeriodName[][] = [];
  names.forEach((name) => {
    const last = groups.at(-1);
    if (last && order.indexOf(last.at(-1)!) === order.indexOf(name) - 1) last.push(name);
    else groups.push([name]);
  });
  return groups.map((group) => group.length === 1 ? group[0] : `${group[0]}到${group.at(-1)}`).join("和");
}
function periodHours(period: Period, hours: Hour[]): Hour[] {
  return hours.filter((hour) => Date.parse(hour.start) >= Date.parse(period.start) && Date.parse(hour.end) <= Date.parse(period.end));
}

/** "阴雨一整天，傍晚雨最大" — the shortest honest description of the whole day. */
export function dayLine(hours: Hour[], readings: HourReadings[], periods: Period[], done = false): string {
  if (!hasWeather(readings)) return "天气预报暂缺";
  const daytime = periods.filter((period) => period.name !== "天亮前" && period.name !== "入夜").flatMap((period) => periodHours(period, hours));
  const known = (daytime.length ? daytime : hours).map(hourRain).filter((state) => state !== "unknown");
  const rainyShare = known.length ? known.filter(wet).length / known.length : 0;
  const thunder = readings.some((reading) => reading.sky.key === "thunder");
  const snow = readings.some((reading) => reading.sky.key === "snow");
  const peak = maxRain(hours);
  const wetPeriods = periods.filter((period) => wet(maxRain(periodHours(period, hours))));
  const peakPeriod = RAIN_ORDER.indexOf(peak as RainClass) >= RAIN_ORDER.indexOf("moderate") && wetPeriods.length > 1
    && periods.filter((period) => maxRain(periodHours(period, hours)) === peak).length === 1
    ? periods.find((period) => maxRain(periodHours(period, hours)) === peak) : undefined;
  const peakText = peakPeriod ? `，${peakPeriod.name}雨最大` : "";
  const wetWord = snow ? "雪" : thunder ? "雷雨" : "雨";
  if (rainyShare >= 0.7) return `${snow ? "雨雪" : thunder ? "雷雨" : "阴雨"}一整天${peakText}`;
  const drySky = dominantSky(readings.filter((reading) => !WET_SKIES.includes(reading.sky.key as SkyKey)));
  const dryText: Partial<Record<SkyKey, string>> = { clear: "天气晴好", partly: "晴到少云", cloudy: "多云", overcast: "阴天", fog: "有雾" };
  if (wetPeriods.length) return `${dryText[drySky] ?? "云多"}，${joinNames(wetPeriods.map((period) => period.name), periods)}有${wetWord}${peakText}`;
  return drySky === "overcast" ? done ? "阴了一整天" : "全天阴" : dryText[drySky] ?? "天气平稳";
}

function upcomingWindows(advice: Record<Genre, GenreAdvice>): { window: RecommendedWindow; genres: Genre[] }[] {
  const list = GENRES.flatMap((genre) => advice[genre].recommendedWindows.filter((window) => !rainy(window)).map((window) => ({ window, genre })));
  const byStart = new Map<string, { window: RecommendedWindow; genres: Genre[] }>();
  list.sort((a, b) => Date.parse(a.window.start) - Date.parse(b.window.start)).forEach(({ window, genre }) => {
    const overlap = [...byStart.values()].find((item) => Date.parse(item.window.start) < Date.parse(window.end) &&
      Date.parse(window.start) < Date.parse(item.window.end));
    if (overlap) { if (!overlap.genres.includes(genre)) overlap.genres.push(genre); }
    else byStart.set(window.start, { window, genres: [genre] });
  });
  return [...byStart.values()];
}
const genreList = (genres: Genre[]) => genres.length === 3 ? "风光、人像、街拍" : genres.map((genre) => GENRE_NAMES[genre]).join("和");

export function decideTone(context: Context): Tone {
  const { readings, risks, advice, solar, now } = context;
  if (!hasWeather(readings)) return "unknown";
  if (risks.some((risk) => risk.status !== "past" && risk.code !== "air-quality")) return "poor";
  if (eveningOver(solar, now)) return "done";
  if (upcomingWindows(advice).length) return "go";
  const current = toEpoch(now);
  if (GENRES.some((genre) => advice[genre].allWindows.some((window) => Date.parse(window.end) > current))) return "maybe";
  return "poor";
}

const fit = (prefix: string, rest: string) => `${prefix}${rest}`.length <= HEADLINE_MAX ? `${prefix}${rest}` : rest.replace(/^[，；]/, "");

export function headline(tone: Tone, context: Context, line: string): string {
  const { risks, advice } = context;
  if (tone === "unknown") return "今天的天气预报暂时拿不到";
  const risk = risks.find((item) => item.status !== "past" && item.code !== "air-quality");
  if (risk) {
    const span = hourSpan(Date.parse(context.hours[0].start), risk.start, risk.end);
    return risk.code === "thunderstorm" ? `${span}有雷雨，户外拍摄先放一放`
      : risk.code === "heavy-rain" ? `${span}雨势较大，别安排户外拍摄` : `${span}风很大，户外拍摄注意安全`;
  }
  if (tone === "done") return `${line}；天黑了，自然光拍摄告一段落`.length <= HEADLINE_MAX
    ? `${line}；天黑了，自然光拍摄告一段落` : "天黑了，今天的自然光拍摄告一段落";
  if (tone === "go") {
    const first = upcomingWindows(advice)[0].window;
    if (showery(first)) return fit(line, first.status === "current" ? "，带上伞现在就能拍" : `，带上伞，${timeLabel(first.start)} 前后可以拍`);
    return fit(line, first.status === "current" ? "，现在出门正好" : `，${timeLabel(first.start)} 前后最值得出门`);
  }
  if (tone === "maybe") return fit(line, "，条件一般，可以挑时间试试");
  return fit(line, "，今天不太适合在户外久拍");
}

function lightPhrase(readings: HourReadings[], hours: Hour[]): string {
  const day = readings.filter((reading) => ["soft", "hard", "low-sun", "mixed"].includes(reading.light.key));
  if (!day.length) return "";
  const counts = new Map<string, number>();
  day.forEach((reading) => counts.set(reading.light.key, (counts.get(reading.light.key) ?? 0) + 1));
  const key = [...counts].sort((a, b) => b[1] - a[1])[0][0];
  if (key === "soft") {
    const clouds = hours.filter((_, index) => readings[index].light.key === "soft").map((hour) => hour.weather.cloudTotal)
      .filter(present).map((metric) => metric.value);
    const thick = clouds.length && clouds.reduce((a, b) => a + b, 0) / clouds.length >= 90;
    return thick ? "云很厚，白天是灰白的平光" : "云比较多，白天光线柔和、影子淡";
  }
  return key === "mixed" ? "云时多时少，白天光线忽明忽暗" : "阳光充足，白天光线硬、影子清楚";
}
function sunsetPhrase(sunset: Opportunity, now: string | number): string {
  if (sunset.status === "unknown" || sunset.level === null) return "晚霞暂时判断不了";
  const passed = sunset.targetTime !== null && toEpoch(now) >= Date.parse(sunset.targetTime);
  if (passed) return sunset.level >= 4 ? "傍晚本来很有出晚霞的条件" : sunset.level === 3 ? "傍晚有一点出晚霞的条件" : "傍晚没什么出晚霞的条件";
  return sunset.level >= 4 ? "傍晚有机会出晚霞" : sunset.level === 3 ? "晚霞有一点机会" : sunset.level === 2 ? "晚霞机会不大" : "晚霞基本没戏";
}
const LIGHT_GLOSS: Record<string, string> = {
  golden: "，那时太阳低、光偏暖", blue: "，那时天空深蓝、灯刚亮", soft: "，光线柔和均匀",
  hard: "，阳光足、明暗分明", "low-sun": "，阳光斜照、有立体感", mixed: "，云缝里会漏下光来", day: "",
};
const RISK_TIP: Record<string, string> = {
  thunderstorm: "打雷时别在空旷处、水边和高处停留，器材也别架在高处。",
  "heavy-rain": "雨大的时候待在室内，等雨小了再出门。",
  "strong-wind": "风大时别架三脚架，远离广告牌和大树。",
};

export function lead(tone: Tone, context: Context): string {
  const { hours, readings, risks, advice, sunset, now } = context;
  if (tone === "unknown") return "暂时拿不到天气预报，云、雨、风都没法判断。日出日落和光线时刻是算出来的，照常可用；天气部分请稍后刷新。";
  const first = [lightPhrase(readings, hours), sunsetPhrase(sunset, now)].filter(Boolean).join("，");
  const current = toEpoch(now);
  const ahead = hours.filter((hour) => Date.parse(hour.end) > current);
  const rainAhead = maxRain(ahead.filter((hour) => wet(hourRain(hour))));
  const risk = risks.find((item) => item.status !== "past" && item.code !== "air-quality");
  let action: string;
  if (risk) action = RISK_TIP[risk.code];
  else if (tone === "go") {
    const { window, genres } = upcomingWindows(advice)[0];
    action = `${whenText(window)}，拍${genreList(genres)}都合适${LIGHT_GLOSS[windowLightKey(window, readings, hours)]}${showery(window) ? "，可能飘点雨，带上伞" : ""}。`;
  } else if (tone === "maybe") action = wet(rainAhead) ? "接下来还有雨，想拍就挑雨小的时候，找有遮挡的地方拍近景和雨天的细节。"
    : "今天剩下的时间条件一般，可以挑个时段试试，但别抱太大期望。";
  else if (tone === "done") action = ahead.some((hour) => wet(hourRain(hour)) && snowing(hour))
    ? "夜里还会下雪，想拍可以去路灯下拍飘雪，注意防滑和电池保暖。"
    : wet(rainAhead) ? `夜里还有${RAIN_NAMES[rainAhead as RainClass]}，想拍可以去有遮挡的街边，拍灯光和湿地面的倒影。`
    : "夜里天气平稳，可以拍城市灯光和夜景。";
  else action = wet(rainAhead) ? "想拍可以找有遮挡的地方，拍近景和雨天的细节。" : "想拍可以找有遮挡的地方，拍近景和细节。";
  return `${first ? `${first}。` : ""}${action}`;
}

const SNOW = new Set([71, 73, 75, 77, 85, 86]);
const snowing = (hour: Hour) => present(hour.weather.weatherCode) && SNOW.has(hour.weather.weatherCode.value);
/** Snow is named as snow; its amount is melted water, so the rain classes stay out of it. */
function fall(hour: Hour, state: RainState) { return snowing(hour) ? "雪" : RAIN_NAMES[state as RainClass]; }
function rainChange(hours: Hour[], start: number): string | null {
  if (start >= 24) return null;
  const states = hours.map(hourRain);
  const now = states[start];
  if (now === "unknown") return null;
  for (let index = start + 1; index < 24; index += 1) {
    const next = states[index];
    if (next === "unknown") continue;
    const amount = hours[index].weather.precipitation.value ?? 0;
    if (!wet(now) && wet(next)) return snowing(hours[index]) ? `${index} 时起开始下雪` : `${index} 时起开始下${RAIN_NAMES[next as RainClass]}（${rainAmountText(amount)}）`;
    if (wet(now) && !wet(next)) return `${index} 时前后${snowing(hours[start]) ? "雪" : "雨"}停`;
    if (wet(now) && !snowing(hours[index]) && RAIN_ORDER.indexOf(next) > RAIN_ORDER.indexOf(now) && RAIN_ORDER.indexOf(next) >= RAIN_ORDER.indexOf("moderate")) {
      return `${index} 时前后雨变大，转${RAIN_NAMES[next as RainClass]}（${rainAmountText(amount)}）`;
    }
  }
  return wet(now) ? `${fall(hours[start], now)}会一直下到午夜，出门${snowing(hours[start]) ? "注意防滑" : "带伞"}` : null;
}

export function nextUp(tone: Tone, context: Context): string[] {
  const { hours, risks, advice, sunset, now } = context;
  if (tone === "unknown") return ["天气预报恢复后，这里会列出接下来要留意的变化。"];
  const items = risks.filter((risk) => risk.status !== "past").slice(0, 2).map((risk) => risk.text);
  const rain = rainChange(hours, nowIndex(hours, now));
  if (rain) items.push(rain);
  const window = upcomingWindows(advice)[0];
  if (window) items.push(`${whenText(window.window)} 适合拍${genreList(window.genres)}`);
  if (sunset.targetTime && toEpoch(now) < Date.parse(sunset.targetTime)) {
    items.push(`日落 ${timeLabel(sunset.targetTime)}，${sunset.level === null ? "晚霞暂时判断不了" : `晚霞机会${sunset.label}`}`);
  }
  if (items.length) return items.slice(0, 3);
  const ahead = hours.filter((hour) => Date.parse(hour.end) > toEpoch(now));
  if (!ahead.length) return ["今天的逐小时预报时段已结束。"];
  if (ahead.some((hour) => hourRain(hour) === "unknown")) return ["接下来没有需要特别留意的变化（部分小时缺降水预报）。"];
  return [ahead.every((hour) => hourRain(hour) === "none")
    ? "剩余时段预报雨量为 0，暂未见明显变化。"
    : maxRain(ahead) === "trace" ? "剩余时段有零星雨点，暂未见明显变化。" : "接下来没有需要特别留意的变化。"];
}

const FIELD_NAMES: [keyof Hour["weather"], string][] = [
  ["temperature", "气温"], ["precipitation", "降水"], ["cloudTotal", "云量"], ["windSpeed", "风"], ["visibility", "能见度"], ["weatherCode", "天气类型"],
];
/** One plain sentence about what is missing or weaker than usual; null when nothing is. */
export function dataNote(context: Context): string | null {
  const { hours, sources, now } = context;
  const status = (id: string) => sources.find((source) => source.id === id)?.status;
  const notes: string[] = [];
  if (status(SOURCE_IDS.weather) === "failed") notes.push("主要天气预报暂时连不上");
  const crosscheck = status(SOURCE_IDS.crosscheck);
  if (crosscheck === "failed" || crosscheck === "disabled") notes.push("这份预报只来自一家天气模型，没有经过第二家核对");
  const air = status(SOURCE_IDS.air);
  if (air === "failed" || air === "disabled") notes.push("空气质量预报暂时拿不到");
  if (sources.some((source) => source.status === "stale")) notes.push("部分数据是早些时候存下的");
  const current = toEpoch(now);
  const ahead = hours.filter((hour) => Date.parse(hour.end) > current);
  const missing = FIELD_NAMES.filter(([name]) => ahead.some((hour) => !present(hour.weather[name] as Hour["weather"]["temperature"])))
    .map(([, label]) => label);
  if (missing.length && status(SOURCE_IDS.weather) !== "failed") notes.push(`接下来有几个小时缺${missing.join("、")}预报`);
  return notes.length ? notes.join("；") : null;
}
