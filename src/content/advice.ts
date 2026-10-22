import type { NormalizedDay } from "../domain/normalization";
import type { Genre, GenreAdvice, Location, Opportunity, SolarEvents } from "../domain/types";
import { assessLight } from "../domain/photography/light";
import { createScoredSlices, mergeScoredWindows, publicWindow, selectRecommendedWindows } from "../domain/photography/windows";
import { assessHourRisks } from "../domain/photography/risks";
import { hasConflict, metricLimitations, present, rangeLabel, unique } from "../domain/photography/shared";
import { toEpoch } from "../domain/time";
import { suggestFilm } from "./film-types";

/** P6.3/P6.5: copy is derived from this genre's actual windows and field availability. */
export function createGenreAdvice(day: NormalizedDay, solar: SolarEvents, location: Location,
  genre: Genre, now: string | number, sunset: Opportunity): GenreAdvice {
  const current = toEpoch(now);
  const all = mergeScoredWindows(createScoredSlices(day, solar, location, genre, now), now);
  const recommended = selectRecommendedWindows(all, now);
  const future = all.filter((window) => Date.parse(window.end) > current);
  const representative = recommended[0] ?? future[0];
  const hour = representative ? day.hours.find((item) => Date.parse(item.start) <= Date.parse(representative.start) &&
    Date.parse(representative.start) < Date.parse(item.end)) : undefined;
  const light = hour && representative ? assessLight(Date.parse(representative.start), location, hour.weather.cloudTotal, solar) : null;
  const placeDate = `${location.name} ${day.target.localDate}`;
  const timing = recommended.length ? `${placeDate}，可优先关注 ${rangeLabel(recommended[0])}；${genre === "landscape" ? "先观察远景与云层层次" : genre === "portrait" ? "结合人物朝向选择受光位置" : "等待行人与光影进入画面"}。`
    : future.length ? `${placeDate}，没有达到优先推荐条件的剩余窗口；仅在现场条件允许时参考自然光时段。`
    : all.length ? `${placeDate}，全天候选窗口已过或剩余不足 15 分钟，今天暂无可用主推荐；已过模型窗口可回看。`
    : `${placeDate}，因必要天气／太阳依据不足或风险筛选，暂无可确定排名的窗口；不强行推荐。`;
  const risks = unique(day.hours.flatMap((item) => assessHourRisks(item).map((risk) =>
    `${rangeLabel(risk)}：${Date.parse(risk.end) <= current ? "已过时段的模型提示" : "模型提示"}，${risk.message}`)));
  const upcoming = day.hours.filter((item) => Date.parse(item.end) > current);
  const missingFields = ["cloudTotal", "windSpeed", "precipitation", "weatherCode", ...(genre === "landscape" ? ["visibility"] : [])]
    .filter((name) => upcoming.some((item) => !present(item.weather[name as keyof typeof item.weather])));
  const limitations = unique([...risks, ...all.flatMap((window) => window.limitations),
    ...(missingFields.length ? [`部分剩余小时缺少必要排序字段：${missingFields.join("、")}，相应片段未参与排名。`] : []),
    ...(upcoming.some((item) => !present(item.air.referenceAqi)) ? ["部分时段空气质量未知，不能判断空气安全；AQI 与能见度分别判断。"] : []),
    ...(recommended.length === 0 ? ["当前无优先推荐；太阳时段存在不代表天气允许预期光效。"] : []),
    "建议来自模型预报与启发式规则，不替代现场判断和官方安全信息。"]);
  const visibility = hour?.weather.visibility;
  const rain = hour?.weather.precipitation;
  const wind = hour?.weather.windSpeed;
  const opportunities = genre === "landscape" ? [
    visibility && present(visibility) ? visibility.value >= 10000 ? "结合能见度选择远景叠层，用云层与地形组织前后关系。" : "能见度偏低，可关注近景轮廓和雾感层次，远景细节可能受限。" : "能见度未知，先在现场检查远景清晰度，再决定画面尺度。",
    sunset.status === "assessed" ? `日落本地条件机会为「${sunset.label}」；${solar.sunset && Date.parse(solar.sunset) <= current ? "该日落时刻已过，仅供模型回看" : "可作为是否观察天空的辅助依据，仍需复核西向云场"}。` : "晚霞必要依据不足，暂不据此安排等待。",
  ] : genre === "portrait" ? [
    light?.character === "diffuse" ? "漫射光可让面部受光较均匀，选择简洁背景并检查眼部亮度。" : light?.phase === "golden" ? "低角度光可尝试侧逆光轮廓，注意面部与背景的明暗差。" : "根据实际光向安排人物朝向；强光时可寻找开放阴影，蓝调需留意人物稳定。",
    wind && present(wind) && wind.value > 3 ? "风会影响发丝、衣物与人物舒适度，缩短暴露和等待时间。" : "人物舒适度仍需结合现场温度、风和空气条件判断。",
  ] : [
    light?.character === "direct" ? "利用街头建筑投影与行人剪影组织明暗结构，等待主体进入光带。" : light?.character === "variable" ? "观察云隙使街面明暗变化，等待人物与光斑形成关系。" : "柔光或蓝调可关注招牌、人物关系与街头色彩，现场检查手持稳定。",
    rain && present(rain) && rain.value > 0.1 ? "预报有降水；仅在风险允许且有遮蔽时观察街头雨意，地面反光需现场确认。" : "若现场雨后已停且确有湿地面，可利用反光；不假定今天已有积水。",
  ];
  const alternatives = genre === "landscape" ? ["若远景不清晰，可缩小景别拍近处纹理或雾感；若有雷暴、强风或强降水，放弃常规户外安排。"]
    : genre === "portrait" ? ["若直射过硬，可转到有开放天空的阴影；若环境限制明显，改到有遮蔽且允许拍摄的室内或改期。"]
    : ["若天气不适合长时间走拍，可选择允许拍摄的有遮蔽空间；仅在雨停且现场确认路面条件后考虑反光画面。"];
  const stable = Boolean(hour && ![hour.weather.cloudTotal, hour.weather.precipitation, hour.weather.windSpeed]
    .some((metric) => metric.state === "stale" || hasConflict(metric)) && present(hour.weather.precipitation) && hour.weather.precipitation.value <= 0.1);
  return { genre, allWindows: all.map(publicWindow), recommendedWindows: recommended.map(publicWindow), timing,
    light: light ? `${rangeLabel(representative!)}：${light.description}` : "当前没有足够依据给出题材光线判断；仍可查看天文太阳时段，实际光效待现场复核。",
    opportunities, limitations: unique([...limitations, ...(hour ? metricLimitations(Object.values(hour.weather)) : [])]),
    alternatives, film: suggestFilm(genre, light, stable) };
}
