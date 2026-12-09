/**
 * 文件作用：为每帧选定一致的云场与气溶胶来源和起报族，配对压力层证据并构建可插值的天气柱，登记所用证据。还计算云层边界及亚网格云量的等效消光。
 *
 * 模块调用关系：
 * - 上游调用方：sunset-physics/index 构建天气场，sky 和 optics 用于云层取样与传播路径积分。
 * - 下游依赖：geometry 转换位势高度并定位空间插值，../evidence-sampling 提取读数及证据标识，domain/schemas/evidence 和本目录 types 定义输入与证据结构。
 */
import type { EvidenceSeries, WeatherEvidence } from "../../schemas/evidence";
import { readingRange, readingsAt, stableIdentity, uniqueStrings, type EvidenceReading } from "../evidence-sampling";
import { geometricHeight, createSpatialLocator, type SpatialLookupReason, type Stencil } from "./geometry";
import type { Coordinates, PhysicalColumnSupport, PhysicalSunsetParameters, PhysicalWeatherSupport } from "./types";

const rangeIdentity = (range: EvidenceReading["sample"]["validRange"]) => range ? [Date.parse(range.start), Date.parse(range.end)] : null;
const family = (s: EvidenceSeries) => JSON.stringify([s.sourceId, s.provider, s.dataset, s.model, s.runIdentity, s.issuedAt === null ? null : Date.parse(s.issuedAt)]);
const pairing = (r: EvidenceReading) => JSON.stringify([family(r.series), r.series.pointId, r.series.pressureHpa,
  r.series.temporalSemantics, Date.parse(r.sample.validTime), rangeIdentity(r.sample.validRange), r.series.grid]);
type LayerValue = { pressureHpa: number; heightM: number | null; fraction: number | null; supportKey: string | null; unknowns: string[] };
export type Column = { supportIds: string[]; terrainM: number | null; aerosol: number | null; aerosolSupportKey: string | null; layers: LayerValue[]; unknowns: string[] };
export type Registry = { weather: Map<string, PhysicalWeatherSupport>; columns: Map<string, PhysicalColumnSupport> };
export const createRegistry = (): Registry => ({ weather: new Map(), columns: new Map() });
export type FieldContext = ReturnType<typeof createFieldContext>;
export function rememberReading(r: EvidenceReading, registry: Registry) {
  const supportRange = readingRange(r.series, r.sample)!;
  const id = `weather:${stableIdentity([r.series.id, r.sample.validTime, r.sample.validRange])}`;
  registry.weather.set(id, { id, evidenceId: r.series.id, sourceId: r.series.sourceId, model: r.series.model,
    provider: r.series.provider, dataset: r.series.dataset, upstreamLineage: r.series.upstreamLineage,
    fetchedAt: r.series.fetchedAt, checkedAt: r.series.checkedAt, derivation: r.series.derivation, attributionUrl: r.series.attributionUrl,
    issuedAt: r.series.issuedAt, runIdentity: r.series.runIdentity, pointId: r.series.pointId, field: r.series.field,
    pressureHpa: r.series.pressureHpa, unit: r.series.unit, value: r.sample.value, state: r.sample.state, grid: r.series.grid,
    validTime: r.sample.validTime, validRange: r.sample.validRange, supportRange,
    nativeStepSeconds: r.series.nativeStepSeconds, outputStepSeconds: r.series.outputStepSeconds });
  return id;
}

/** Select a model/run family ONCE for the frame, not separately at each point or
 * pressure. A missing part never borrows a different run to complete a path. */
export function createFieldContext(e: WeatherEvidence, epoch: number, observer: Coordinates, p: PhysicalSunsetParameters, registry: Registry) {
  const levels = [...p.pressureLevelsHpa].sort((a, b) => b - a);
  const points = [...e.samplingPlan.points].sort((a, b) => a.id.localeCompare(b.id));
  const pointReadings = points.map((pt) => readingsAt(e, pt.id, epoch));
  const all = pointReadings.flat();
  const usability = (r: EvidenceReading) => r.sample.state === "ok" && r.series.derivation.status !== "unresolved" && r.series.runIdentity !== "unavailable" &&
    (r.series.issuedAt === null || Date.parse(r.series.issuedAt) <= epoch);
  const chooseFamily = (field: string, unit: string) => {
    const choices = all.filter((r) => r.series.field === field && r.series.unit === unit &&
      (r.series.pressureHpa === null || levels.includes(r.series.pressureHpa) && e.samplingPlan.pressureLevelsHpa.includes(r.series.pressureHpa)));
    return [...new Set(choices.map((r) => family(r.series)))].sort((a, b) =>
      choices.filter((r) => family(r.series) === b && usability(r)).length - choices.filter((r) => family(r.series) === a && usability(r)).length || a.localeCompare(b))[0] ?? null;
  };
  const cloudFamily = chooseFamily("cloudCoverPressure", "%"), aerosolFamily = chooseFamily("aerosolOpticalDepth550", "1");
  const issues = (r: EvidenceReading) => {
    const out: string[] = [];
    const pt = points.find((pt) => pt.id === r.series.pointId)!;
    if (r.series.grid.requested.latitude !== pt.latitude || r.series.grid.requested.longitude !== pt.longitude) out.push("证据坐标与采样点身份不一致。");
    if (r.sample.state === "stale") out.push("路径含旧预报值。");
    if (r.series.derivation.status === "unresolved") out.push("路径字段的推导方式未核定。");
    if (r.series.runIdentity === "unavailable") out.push("来源未提供可配对的起报身份。");
    if (r.series.issuedAt !== null && Date.parse(r.series.issuedAt) > epoch) out.push("预报起报晚于所评时刻。");
    const comparisons = e.comparisons.filter((c) => c.evidenceIds.includes(r.series.id) &&
      (c.validRange ? Date.parse(c.validRange.start) <= epoch && epoch < Date.parse(c.validRange.end) : Date.parse(c.validTime) === Date.parse(r.sample.validTime)));
    if (comparisons.some((c) => c.diverged === true)) out.push("路径字段存在达到阈值的来源分歧。");
    return out;
  };
  const columns = pointReadings.map((rs, i): Column => {
    const used: EvidenceReading[] = [];
    const get = (field: string, unit: string, selected: string | null, pressure: number | null) =>
      rs.filter((r) => r.series.field === field && r.series.unit === unit && r.series.pressureHpa === pressure &&
        (pressure === null || e.samplingPlan.pressureLevelsHpa.includes(pressure)) && family(r.series) === selected)
        .sort((a, b) => Number(!usability(a)) - Number(!usability(b)) || a.series.id.localeCompare(b.series.id))[0];
    const timeKey = (r: EvidenceReading) => JSON.stringify([r.series.temporalSemantics, Date.parse(r.sample.validTime), rangeIdentity(r.sample.validRange), r.series.outputStepSeconds]);
    const referenceGrid = rs.find((r) => r.series.field === "geopotentialHeight" && family(r.series) === cloudFamily)?.series.grid;
    const layerValues = levels.map((pressureHpa): LayerValue => {
      const cloud = get("cloudCoverPressure", "%", cloudFamily, pressureHpa), height = get("geopotentialHeight", "m", cloudFamily, pressureHpa);
      if (cloud) used.push(cloud); if (height) used.push(height);
      const unknowns = [...(cloud ? issues(cloud) : [e.samplingPlan.pressureLevelsHpa.includes(pressureHpa) ? "请求压力层缺少云量。" : "参数要求的压力层没有请求。"]),
        ...(height ? issues(height) : ["参数要求的压力层缺少位势高度。"])];
      if (cloud && height && pairing(cloud) !== pairing(height)) unknowns.push("同层云量与高度的来源、起报、格点或有效区间没有配对。");
      if (height && referenceGrid && JSON.stringify(height.series.grid) !== JSON.stringify(referenceGrid)) unknowns.push("该压力层与所用三维云场格点不一致。");
      const validHeight = height && !issues(height).length && height.sample.value! >= -1000 && height.sample.value! < p.cloudTopM * 2;
      if (height && !validHeight && !unknowns.length) unknowns.push("压力层高度超出物理范围。");
      if (cloud && (cloud.sample.value! < 0 || cloud.sample.value! > 100)) unknowns.push("压力层云量超出百分比范围。");
      return { pressureHpa, heightM: validHeight ? geometricHeight(height.sample.value!, p.earthRadiusM) : null,
        fraction: cloud && height && !unknowns.length ? cloud.sample.value! / 100 : null, supportKey: cloud && height ? timeKey(cloud) : null, unknowns: uniqueStrings(unknowns) };
    });
    const aerosol = get("aerosolOpticalDepth550", "1", aerosolFamily, null);
    if (aerosol) used.push(aerosol);
    const aerosolIssues = aerosol ? issues(aerosol) : ["气溶胶整柱光学厚度缺失。"];
    if (aerosol && aerosol.sample.value! < 0) aerosolIssues.push("气溶胶光学厚度为负值。");
    const elevationReadings = used.filter((r) => family(r.series) === cloudFamily && r.series.grid.elevationM !== null);
    const elevations = [...new Set(elevationReadings.map((r) => r.series.grid.elevationM!))];
    const terrainM = elevations.length === 1 ? elevations[0] : null;
    const unknowns = [...aerosolIssues, ...(terrainM === null ? ["路径地面海拔缺失或不一致。"] : [])];
    for (let l = 1; l < layerValues.length; l++) {
      const low = layerValues[l - 1], high = layerValues[l];
      if (low.heightM !== null && high.heightM !== null && high.heightM <= low.heightM) {
        low.fraction = high.fraction = null;
        low.unknowns.push("压力层高度顺序倒置。"); high.unknowns.push("压力层高度顺序倒置。");
      }
    }
    const weatherSupportIds = uniqueStrings(used.map((r) => rememberReading(r, registry)));
    const id = `column:${stableIdentity([points[i].id, cloudFamily, aerosolFamily, weatherSupportIds])}`;
    registry.columns.set(id, { id, pointId: points[i].id, cloudFamily, aerosolFamily, weatherSupportIds });
    return { supportIds: [id], terrainM, aerosol: aerosol && !aerosolIssues.length ? aerosol.sample.value : null,
      aerosolSupportKey: aerosol ? timeKey(aerosol) : null,
      layers: layerValues, unknowns: uniqueStrings(unknowns) };
  });
  const actualCoordinates = (i: number, selected: string | null, field: string) => {
    const reading = pointReadings[i].find((r) => family(r.series) === selected && r.series.field === field);
    return reading?.series.grid.nativeCell ?? reading?.series.grid.responseReference ?? points[i];
  };
  const locateCloud = createSpatialLocator(points.map((_, i) => actualCoordinates(i, cloudFamily, "geopotentialHeight")), observer, p.maximumInterpolationKm, p.earthRadiusM);
  const locateAerosol = createSpatialLocator(points.map((_, i) => actualCoordinates(i, aerosolFamily, "aerosolOpticalDepth550")), observer, p.maximumInterpolationKm, p.earthRadiusM);
  const blend = (stencil: Stencil): Column => {
    const selected = stencil.map(({ index, weight }) => ({ column: columns[index], weight }));
    const sum = (get: (column: Column) => number | null) => selected.every(({ column }) => get(column) !== null)
      ? selected.reduce((v, { column, weight }) => v + get(column)! * weight, 0) : null;
    const aerosolKeys = new Set(selected.map(({ column }) => column.aerosolSupportKey)), aerosolAligned = aerosolKeys.size === 1 && !aerosolKeys.has(null);
    return { supportIds: uniqueStrings(selected.flatMap(({ column }) => column.supportIds)),
      terrainM: sum((c) => c.terrainM), aerosol: aerosolAligned ? sum((c) => c.aerosol) : null, aerosolSupportKey: aerosolAligned ? [...aerosolKeys][0] : null,
      layers: levels.map((pressureHpa, i) => {
        const keys = new Set(selected.map(({ column }) => column.layers[i].supportKey)), aligned = keys.size === 1 && !keys.has(null);
        return { pressureHpa, heightM: aligned ? sum((c) => c.layers[i].heightM) : null, fraction: aligned ? sum((c) => c.layers[i].fraction) : null,
          supportKey: aligned ? [...keys][0] : null,
          unknowns: uniqueStrings([...selected.flatMap(({ column }) => column.layers[i].unknowns), ...(aligned ? [] : ["空间云场顶点的原始有效区间不一致。"])]) };
      }),
      unknowns: uniqueStrings([...selected.flatMap(({ column }) => column.unknowns), ...(aerosolAligned ? [] : ["空间气溶胶顶点的原始有效区间不一致。"])]) };
  };
  const locateAt = (c: Coordinates): { column: Column | null; cloudReason: SpatialLookupReason } => {
    const { stencil, reason: cloudReason } = locateCloud(c);
    if (!stencil) return { column: null, cloudReason };
    const cloud = blend(stencil), aerosolLookup = locateAerosol(c);
    const aerosol = aerosolLookup.stencil ? blend(aerosolLookup.stencil) : null;
    const aerosolUnknowns = aerosol?.unknowns ?? [aerosolLookup.reason === "vertex-distance-exceeded"
      ? "气溶胶光路所经网格间距超出插值上限。" : "气溶胶光路超出其真实网格支持。"];
    return { cloudReason, column: { ...cloud, aerosol: aerosol?.aerosol ?? null,
      aerosolSupportKey: aerosol?.aerosolSupportKey ?? null,
      supportIds: uniqueStrings([...cloud.supportIds, ...(aerosol?.supportIds ?? [])]),
      unknowns: uniqueStrings([...cloud.unknowns, ...aerosolUnknowns]) } };
  };
  return { levels, columns, points, cloudFamily, aerosolFamily, locateAt, at: (c: Coordinates) => locateAt(c).column };
}

/** Pressure samples describe cells bounded by neighbouring height midpoints.
 * Missing neighbours make that boundary unknown; below-ground samples are excluded. */
export function layerBounds(column: Column, index: number, p: PhysicalSunsetParameters): [number, number] | null {
  const layer = column.layers[index], ground = column.terrainM;
  if (!layer || layer.heightM === null || ground === null) return null;
  const aboveGround = column.layers.map((l, i) => ({ l, i })).filter(({ l }) => l.heightM === null || l.heightM > ground);
  const position = aboveGround.findIndex(({ i }) => i === index);
  if (position < 0 || layer.heightM >= p.cloudTopM) return null;
  const previous = aboveGround[position - 1]?.l, next = aboveGround[position + 1]?.l;
  if (previous?.heightM === null || next?.heightM === null) return null;
  return [previous ? (previous.heightM! + layer.heightM) / 2 : ground,
    next ? Math.min(p.cloudTopM, (next.heightM! + layer.heightM) / 2) : p.cloudTopM];
}

/** Independent subgrid patches of length L have mean T=(1-f)+f exp(-b L).
 * The effective homogeneous beta=-ln(T)/L is a MODEL approximation, not measured
 * cloud optical depth and not an identity between cloud fraction and tau. */
export function cloudExtinction(fraction: number, p: PhysicalSunsetParameters) {
  if (fraction >= 1) return p.cloudConditionalExtinctionPerM;
  return -Math.log1p(-fraction * -Math.expm1(-p.cloudConditionalExtinctionPerM * p.cloudCorrelationLengthM)) / p.cloudCorrelationLengthM;
}
