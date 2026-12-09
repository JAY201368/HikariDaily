/**
 * 文件作用：从同源同区间辐射配对、垂直云场、太阳位置、能见度和气溶胶推断直射漫射、反差、通透度与变化趋势，记录依据、近似和缺项。
 *
 * 模块调用关系：
 * - 上游调用方：evidence-analysis 按分析片段调用 assessEvidenceLight。
 * - 下游依赖：domain/solar 计算太阳位置，evidence-sampling 按字段和单位筛选读数，evidence-types 与 domain/types 提供参数、光线分项和太阳事件类型。
 */
import { calculateSolarPosition } from "../solar";
import type { SolarEvents } from "../types";
import type { EvidenceRange, EvidenceLight, EvidencePhotographyParameters, LightComponent } from "./evidence-types";
import { chooseReading, fieldReadings, uniqueStrings, type EvidenceReading } from "./evidence-sampling";

const value = (r: EvidenceReading | undefined) => r?.sample.value ?? null;
const ids = (rs: EvidenceReading[]) => uniqueStrings(rs.map((r) => r.series.id));
const component = <T extends string>(v: T | null, reasons: string[], rs: EvidenceReading[]): LightComponent<T> =>
  ({ state: v === null ? "unknown" : "assessed", value: v, reasons, evidenceIds: ids(rs) });
const contains = (range: EvidenceRange | null, t: number) => range !== null && Date.parse(range.start) <= t && t < Date.parse(range.end);
const sameRadiationContext = (a: EvidenceReading, b: EvidenceReading) =>
  a.series.sourceId === b.series.sourceId && a.series.model === b.series.model &&
  a.series.issuedAt === b.series.issuedAt && a.series.runIdentity === b.series.runIdentity &&
  a.sample.validRange !== null && b.sample.validRange !== null &&
  Date.parse(a.sample.validRange.start) === Date.parse(b.sample.validRange.start) &&
  Date.parse(a.sample.validRange.end) === Date.parse(b.sample.validRange.end);

/** Cloud fractions describe coverage; maximum-overlap is an explicit fallback,
 * not an optical-depth conversion. Radiation ratios use horizontal components
 * from one model and the same actual mean interval. NOAA/Open-Meteo field
 * semantics are carried by each evidence series' derivation.references. */
export function assessEvidenceLight(range: EvidenceRange, readings: EvidenceReading[], next: EvidenceReading[],
  solar: SolarEvents, coordinates: { latitude: number; longitude: number }, p: EvidencePhotographyParameters): EvidenceLight {
  const position = calculateSolarPosition((Date.parse(range.start) + Date.parse(range.end)) / 2, coordinates);
  const t = (Date.parse(range.start) + Date.parse(range.end)) / 2;
  const phase = position.altitude === null ? "unknown" : position.altitude < -6 ? "night"
    : (solar.occurrences ? [...solar.occurrences.morningBlue, ...solar.occurrences.eveningBlue] : [solar.morningBlue, solar.eveningBlue]).some((r) => contains(r, t)) ? "blue"
      : (solar.occurrences ? [...solar.occurrences.morningGolden, ...solar.occurrences.eveningGolden] : [solar.morningGolden, solar.eveningGolden]).some((r) => contains(r, t)) ? "golden"
        : position.altitude >= 0 ? "day" : "twilight";
  const unknowns: string[] = [], approximations: string[] = [];
  const used: EvidenceReading[] = [];
  const radiationReadings = readings.filter((r) => ["preceding-hour-mean", "interval-mean"].includes(r.series.temporalSemantics) && r.sample.validRange !== null);
  const pairedDirects = fieldReadings(radiationReadings, "directRadiationHorizontal", "W/m2")
    .filter((d) => fieldReadings(radiationReadings, "diffuseRadiation", "W/m2").some((r) => sameRadiationContext(d, r)));
  const direct = chooseReading(pairedDirects.length ? pairedDirects : radiationReadings, "directRadiationHorizontal", "W/m2");
  const diffuse = direct && fieldReadings(radiationReadings, "diffuseRadiation", "W/m2").find((r) => sameRadiationContext(direct, r));
  const paired = !!direct && !!diffuse;
  const matchingTotals = paired ? radiationReadings.filter((r) => sameRadiationContext(direct, r)) : [];
  const total = chooseReading(paired ? matchingTotals : radiationReadings, "shortwaveRadiation", "W/m2");
  const cloud = chooseReading(readings, "cloudTotal", "%");
  const layers = fieldReadings(readings, "cloudCoverPressure", "%").flatMap((r) => {
    const height = fieldReadings(readings, "geopotentialHeight", "m").find((h) =>
      h.series.sourceId === r.series.sourceId && h.series.model === r.series.model && h.series.pressureHpa === r.series.pressureHpa && h.series.issuedAt === r.series.issuedAt && h.series.runIdentity === r.series.runIdentity);
    if (!height || height.sample.reasonCode === "BELOW_GROUND_PRESSURE_LEVEL") return [];
    const elevation = height.series.grid.elevationM;
    if (elevation === null) return [];
    const agl = height.sample.value! - elevation;
    return agl < 0 ? [] : [{ cloud: r, height, agl }];
  });
  const lowLayers = layers.filter((l) => l.agl <= p.lowLayerHeightM);
  const lowCloud = lowLayers.length ? Math.max(...lowLayers.map((l) => l.cloud.sample.value!)) : null;
  if (layers.length) {
    used.push(...layers.flatMap((l) => [l.cloud, l.height]));
    approximations.push("压力层云量按有效高度分层，以层间最大覆盖量近似重叠遮挡；云量与云光学厚度分别处理。");
  } else unknowns.push("缺少配对的压力层云量、有效高度或地面高度。");
  if (lowCloud === null) unknowns.push("低层垂直云场缺失。");
  let character: EvidenceLight["directDiffuse"]["value"] = null;
  const directReasons: string[] = [];
  const ratio = direct && diffuse && direct.sample.value! + diffuse.sample.value! > 0
    ? direct.sample.value! / (direct.sample.value! + diffuse.sample.value!) : null;
  if (position.altitude !== null && position.altitude < 0 && position.altitude >= -6) {
    character = "twilight"; directReasons.push("太阳在地平线下，使用晨昏天光。");
  } else if (position.altitude !== null && position.altitude >= 0 && ratio !== null) {
    character = ratio >= p.directFraction ? "direct" : ratio <= p.diffuseFraction ? "diffuse" : "mixed";
    used.push(direct!, diffuse!);
    directReasons.push(`同一预报区间的水平直射占直射与散射之和约${Math.round(ratio * 100)}%。`);
    if (lowCloud !== null) directReasons.push(`低层最大云覆盖约${Math.round(lowCloud)}%。`);
    // Native radiations and instantaneous cloud can disagree at coarse cadence.
    if (lowCloud !== null && character === "direct" && lowCloud >= p.thickCloudPercent) {
      character = "mixed";
      directReasons.push("辐射区间与低层云场指向不同的遮挡条件。");
    }
  } else if (position.altitude !== null && position.altitude >= 0) {
    const cover = lowCloud === null ? value(cloud) : Math.max(lowCloud, value(cloud) ?? 0);
    if (cover !== null) {
      character = cover <= p.clearCloudPercent ? "direct" : cover >= p.thickCloudPercent ? "diffuse" : "mixed";
      if (cloud) used.push(cloud);
      directReasons.push(`有效云覆盖约${Math.round(cover)}%，据云场推断受光倾向。`);
      approximations.push("直射与散射辐射配对缺失，受光倾向采用云覆盖近似。");
    }
  }
  if (ratio === null) unknowns.push("缺少同源同区间的水平直射与散射辐射配对。");
  if (total) {
    used.push(total);
    directReasons.push(`对应预报区间总短波辐射约${Math.round(total.sample.value!)}瓦/平方米。`);
    if (paired && total.sample.value === 0 && position.altitude !== null && position.altitude >= 0) {
      character = null; directReasons.push("白昼区间总短波辐射为0，受光分项缺少一致证据。");
    }
  }
  const otherZeroTotals = paired && ratio !== null ? fieldReadings(radiationReadings, "shortwaveRadiation", "W/m2")
    .filter((r) => !sameRadiationContext(direct, r) && r.sample.value === 0) : [];
  if (otherZeroTotals.length) {
    used.push(...otherZeroTotals);
    unknowns.push("其他来源、模式、起报或区间的总短波辐射为0，与当前辐射配对有分歧。");
  }
  const contrast = character === "direct" ? "strong" : character === "diffuse" || character === "twilight" ? "soft" : character === "mixed" ? "moderate" : null;
  const lightReadings = [...used];
  const visibility = chooseReading(readings, "visibility", "m"), aod = chooseReading(readings, "aerosolOpticalDepth550", "1");
  const atmospheric = [visibility, aod].filter((r): r is EvidenceReading => !!r);
  used.push(...atmospheric);
  const v = value(visibility), a = value(aod);
  const transparency = v === null && a === null ? null : (v !== null && v < p.distantVisibilityM) || (a !== null && a >= p.hazyAod) ? "hazy"
    : (v === null || v >= p.clearVisibilityM) && (a === null || a <= p.clearAod) ? "clear" : "mixed";
  if (v === null) unknowns.push("能见度预报缺失。");
  if (a === null) unknowns.push("550纳米气溶胶光学厚度缺失。");
  if (aod) approximations.push("AOD采用550纳米整柱量表征气溶胶消光趋势，高度分布未展开。");
  const nextCloud = chooseReading(next, "cloudTotal", "%");
  const nextDirect = direct && fieldReadings(next, "directRadiationHorizontal", "W/m2").find((r) => r.series.id === direct.series.id);
  const nextDiffuse = nextDirect && diffuse && fieldReadings(next, "diffuseRadiation", "W/m2").find((r) => r.series.id === diffuse.series.id && sameRadiationContext(nextDirect, r));
  const nextRatio = nextDirect && nextDiffuse && nextDirect.sample.value! + nextDiffuse.sample.value! > 0
    ? nextDirect.sample.value! / (nextDirect.sample.value! + nextDiffuse.sample.value!) : null;
  const canCloudCompare = cloud && nextCloud && cloud.series.id === nextCloud.series.id && cloud.sample !== nextCloud.sample;
  const span = (r: EvidenceReading) => Date.parse(r.sample.validRange!.end) - Date.parse(r.sample.validRange!.start);
  const canRadiationCompare = ratio !== null && nextRatio !== null && direct && nextDirect &&
    Date.parse(direct.sample.validRange!.end) === Date.parse(nextDirect.sample.validRange!.start) && span(direct) === span(nextDirect);
  const changing = !!((canCloudCompare && Math.abs(cloud.sample.value! - nextCloud.sample.value!) >= p.cloudChangePercent) ||
    (canRadiationCompare && Math.abs(ratio! - nextRatio!) >= p.fractionChange));
  const changeReadings = [...(canCloudCompare ? [cloud, nextCloud] : []), ...(canRadiationCompare ? [direct!, diffuse!, nextDirect!, nextDiffuse!] : [])];
  const changeValue = canCloudCompare || canRadiationCompare ? changing ? "changing" : "steady" : null;
  if (changeValue === null) unknowns.push("缺少相邻的同源时段，光线变化未知。");
  used.push(...changeReadings);
  if (used.some((r) => r.series.derivation.status === "unresolved")) approximations.push("部分辐射字段的托管实现未绑定，推导方式未核定。");
  if (used.some((r) => r.sample.state === "stale")) unknowns.push("部分分项使用旧预报。");
  if (used.some((r) => r.series.nativeStepSeconds !== r.series.outputStepSeconds)) approximations.push("部分字段的API输出粒度与模型原生粒度不同。");
  return { kind: "inference", range, ...position, phase,
    directDiffuse: component(character, directReasons, lightReadings),
    contrast: component(contrast, contrast === null ? [] : [contrast === "strong" ? "直射倾向形成鲜明的明暗切面。" : contrast === "soft" ? "漫射或晨昏天光使明暗过渡柔和。" : "直射与漫射共同形成中等反差。"], lightReadings),
    transparency: component(transparency, [...(v === null ? [] : [`能见度预报约${Math.round(v / 100) / 10}公里。`]), ...(a === null ? [] : [`550纳米整柱AOD为${a.toFixed(2)}。`])], atmospheric),
    change: component(changeValue, changeValue === null ? [] : [changing ? "相邻预报时段云覆盖或直射比例变化明显。" : "相邻预报时段云覆盖或直射比例变化较小。"], changeReadings),
    reasons: directReasons, evidenceIds: ids(used), unknowns: uniqueStrings(unknowns), approximations: uniqueStrings(approximations) };
}
