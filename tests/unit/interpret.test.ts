import { describe, expect, it } from "vitest";
import { analyzePhotography } from "../../src/domain/photography";
import { InterpretationSchema } from "../../src/domain/schemas";
import { calculateSolarEvents } from "../../src/domain/solar";
import { SOURCE_IDS } from "../../src/domain/normalization";
import type { Metric } from "../../src/domain/types";
import {
  HEADLINE_MAX, airLevel, airReading, rainClass, visibilityReading, windLevel, windReading,
} from "../../src/content/interpret";
import { periodBoundaries } from "../../src/content/interpret/periods";
import { PHOTO_DATE, photoDay, photoLocation, photoMetric, photoSolar } from "../fixtures/photography-synthetic";

const at = (hour: number, minute = 0) => `${PHOTO_DATE}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00+08:00`;
const missing = (): Metric<number> => ({ value: null, state: "missing", sourceIds: [], notes: [] });
const BANNED = /窗口|本版|模型提示|US_EPA|依据置信度|暂无数据|不适用|漫射|金调|主推荐|medium/;

function run(now: string, edit: (day: ReturnType<typeof photoDay>) => void = () => {}) {
  const day = photoDay(now);
  edit(day);
  const result = analyzePhotography(day, photoSolar, photoLocation, now);
  return { ...result, interpretation: InterpretationSchema.parse(result.interpretation) };
}
function setAll(day: ReturnType<typeof photoDay>, values: Record<string, number | null>, hours = day.hours.map((_, index) => index)) {
  for (const index of hours) for (const [name, value] of Object.entries(values)) {
    const metric = value === null ? missing() : photoMetric(value);
    Object.assign(day.hours[index].weather, { [name]: metric });
    Object.assign(day.hours[index].primaryWeather, { [name]: metric });
    day.hours[index].riskInputs.forEach((input) => Object.assign(input.weather, { [name]: metric }));
  }
}
function visibleText(interpretation: ReturnType<typeof run>["interpretation"]) {
  const { headline, lead, weatherLine, nextUp, risks, periods, hours, genres, sunset, dataNote } = interpretation;
  return [headline, lead, weatherLine, ...nextUp, ...risks.map((risk) => risk.text),
    ...periods.flatMap((period) => [period.summary, period.sky.label, period.sky.detail]),
    ...hours.flatMap((hour) => Object.values(hour).flatMap((reading) => [reading.label, reading.detail])),
    ...Object.values(genres).flatMap((genre) => [genre.when, genre.line]), sunset.title, sunset.line, dataNote ?? ""].join("\n");
}

describe("plain-language levels", () => {
  it.each([[0.2, 0], [0.3, 1], [3.3, 2], [3.4, 3], [5.4, 3], [5.5, 4], [17.1, 7], [17.2, 8], [32.6, 11], [32.7, 12]])(
    "wind %s m/s is level %s (GB/T 28591)", (speed, level) => expect(windLevel(speed)).toBe(level));
  it.each([[0, "none"], [0.04, "trace"], [0.1, "light"], [1.5, "light"], [1.6, "moderate"], [6.9, "moderate"], [7, "heavy"], [14.9, "heavy"], [15, "storm"]] as const)(
    "rain %s mm/h is %s (GB/T 28592)", (mm, name) => expect(rainClass(mm)).toBe(name));
  it.each([[25000, "很通透"], [20000, "很通透"], [19999, "通透"], [10000, "通透"], [9999, "远处发灰"], [5000, "远处发灰"], [4220, "朦胧"], [999, "有雾"]])(
    "visibility %s m reads %s", (meters, label) => expect(visibilityReading(photoMetric(meters)).label).toBe(label));
  it.each([[50, "良好"], [51, "中等"], [100, "中等"], [101, "对敏感人群不健康"], [151, "不健康"], [201, "非常不健康"], [301, "有害"]])(
    "US AQI %s is %s", (aqi, label) => expect(airLevel(aqi).label).toBe(label));
  it("labels air with the US standard and never derives distance from it", () => {
    expect(airReading(photoMetric(73)).detail).toContain("美国标准 AQI 73");
    expect(airReading(photoMetric(73)).detail).toContain("两回事");
    expect(visibilityReading(missing()).detail).toContain("没有能见度预报");
  });
  it("does not copy the average wind into a missing gust", () => {
    const reading = windReading(photoMetric(4.26), missing(), photoMetric(90));
    expect(reading.label).toBe("东风 3 级");
    expect(reading.detail).not.toContain("阵风");
    expect(windReading(photoMetric(4.26), photoMetric(10.7), photoMetric(90)).detail).toContain("阵风可到 5 级");
  });
});

describe("periods follow the sun", () => {
  it("names evening after the local sunset hour in Urumqi, not at a fixed clock time", () => {
    const urumqi = calculateSolarEvents(PHOTO_DATE, { latitude: 43.8, longitude: 87.6 });
    const dayStart = Date.parse(at(0));
    const shanghai = periodBoundaries(dayStart, photoSolar), west = periodBoundaries(dayStart, urumqi);
    expect(shanghai[4]).toBeLessThan(west[4]);
    expect(west[4]).toBeGreaterThanOrEqual(18);
    expect(shanghai[4]).toBeLessThanOrEqual(16);
    expect(periodBoundaries(dayStart, { ...photoSolar, sunrise: null, sunset: null })).toEqual([0, 5, 8, 12, 17, 19, 24]);
  });
});

describe("whole-day verdict", () => {
  it("clear daytime: goes out, names a time, and fits the headline", () => {
    const { interpretation } = run(at(9));
    expect(interpretation.tone).toBe("go");
    expect(interpretation.headline).toMatch(/现在出门正好|前后最值得出门/);
    expect(interpretation.weatherLine).toBe("全天少云");
    expect(Object.values(interpretation.genres).some((genre) => genre.status === "now" || genre.status === "upcoming")).toBe(true);
  });
  it("all-day rain: describes the rain and does not recommend going out", () => {
    const { interpretation } = run(at(9), (day) => setAll(day, { precipitation: 2.4, weatherCode: 63, cloudTotal: 100 }));
    expect(interpretation.headline).toMatch(/^阴雨一整天/);
    expect(interpretation.tone).not.toBe("go");
    expect(interpretation.lead).toMatch(/柔光|雨/);
  });
  it("after dark: says natural light is over instead of showing empty genres", () => {
    const { interpretation } = run(at(22));
    expect(interpretation.tone).toBe("done");
    expect(interpretation.headline).toContain("天黑了");
    for (const genre of Object.values(interpretation.genres)) expect(genre.status).toBe("passed");
  });
  it("an upcoming hazard leads the headline, the risk list and next-up", () => {
    const { interpretation } = run(at(9), (day) => setAll(day, { windSpeed: 18, windGust: 22 }, [14, 15]));
    expect(interpretation.tone).toBe("poor");
    expect(interpretation.headline).toBe("14–15 时风很大，户外拍摄注意安全");
    expect(interpretation.risks[0]).toMatchObject({ code: "strong-wind", status: "future" });
    expect(interpretation.risks[0].text).toContain("最大 9 级");
    expect(interpretation.nextUp[0]).toBe(interpretation.risks[0].text);
  });
  it("a passed hazard is marked as past and does not drive the tone", () => {
    const { interpretation } = run(at(18), (day) => setAll(day, { precipitation: 6 }, [7]));
    expect(interpretation.risks[0].text).toMatch(/已经过去$/);
    expect(interpretation.tone).not.toBe("poor");
  });
  it("missing forecast: says what is missing and keeps solar facts usable", () => {
    const { interpretation } = run(at(9), (day) => setAll(day, { precipitation: null, cloudTotal: null, weatherCode: null, windSpeed: null, visibility: null, temperature: null }));
    expect(interpretation.tone).toBe("unknown");
    expect(interpretation.headline).toBe("今天的天气预报暂时拿不到");
    expect(interpretation.lead).toContain("日出日落");
    expect(interpretation.dataNote).toContain("缺");
  });
  it("snow is called snow, not rain", () => {
    const { interpretation } = run(at(9), (day) => setAll(day, { precipitation: 0.4, weatherCode: 73, cloudTotal: 100 }, [12, 13, 14]));
    const change = interpretation.nextUp.find((item) => item.includes("12 时"));
    expect(change).toBe("12 时起开始下雪");
    expect(interpretation.nextUp.join("")).not.toContain("小雨");
  });
  it("crosscheck failure becomes one plain sentence", () => {
    const { interpretation } = run(at(9), (day) => day.sources.push({ ...day.sources[0], id: SOURCE_IDS.crosscheck, status: "failed" }));
    expect(interpretation.dataNote).toContain("没有经过第二家核对");
  });
});

describe("copy review", () => {
  const scenes = {
    clear: run(at(9)),
    rain: run(at(9), (day) => setAll(day, { precipitation: 2.4, weatherCode: 63, cloudTotal: 100 })),
    night: run(at(22)),
    wind: run(at(9), (day) => setAll(day, { windSpeed: 18, windGust: 22 }, [14, 15])),
    missing: run(at(9), (day) => setAll(day, { precipitation: null, cloudTotal: null, weatherCode: null })),
  };
  it.each(Object.entries(scenes))("%s: headline fits and user-facing text has no jargon", (_, scene) => {
    expect(Array.from(scene.interpretation.headline).length).toBeLessThanOrEqual(HEADLINE_MAX);
    expect(visibleText(scene.interpretation)).not.toMatch(BANNED);
    const advice = Object.values(scene.advice).flatMap((item) => [item.timing, item.light, ...item.opportunities,
      ...item.limitations, ...item.alternatives, item.film.reason, item.film.caveat,
      ...item.allWindows.flatMap((window) => [...window.reasons, ...window.limitations])]);
    expect([scene.summary.headline, ...scene.summary.changes, ...scene.summary.opportunities, ...scene.summary.limitations,
      ...scene.sunsetOpportunity.reasons, ...scene.sunsetOpportunity.limitations, scene.sunsetOpportunity.label, ...advice,
      ...scene.hours.flatMap((hour) => [hour.light.description, ...hour.light.reasons, ...hour.light.limitations, ...hour.risks.map((risk) => risk.message)]),
    ].join("\n")).not.toMatch(BANNED);
  });
  it("reads as plain sentences (review snapshot)", () => {
    const pick = ({ interpretation: it }: ReturnType<typeof run>) => ({ headline: it.headline, lead: it.lead, weatherLine: it.weatherLine,
      nextUp: it.nextUp, genres: Object.values(it.genres).map((genre) => `${genre.when}｜${genre.line}`), sunset: `${it.sunset.title}｜${it.sunset.line}` });
    expect(Object.fromEntries(Object.entries(scenes).map(([name, scene]) => [name, pick(scene)]))).toMatchSnapshot();
  });
});
