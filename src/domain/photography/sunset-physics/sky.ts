/**
 * 文件作用：将可见天空按方位与仰角分区，在每格的立体角中点取样，沿观测与太阳光路评估各云层的单次散射。按天空格和方向汇总辐亮度及已知覆盖。
 *
 * 模块调用关系：
 * - 上游调用方：sunset-physics/index 逐帧调用 assessSky。
 * - 下游依赖：domain/solar 计算云层位置的太阳方向，geometry 构造空间光路，evidence 提供云层边界，optics 追踪消光和估计辐亮度，types 与 ../evidence-sampling 提供输出类型及去重。
 */
import { calculateSolarPosition } from "../../solar";
import { uniqueStrings } from "../evidence-sampling";
import { layerBounds, type FieldContext } from "./evidence";
import { add, coordinates, direction, norm, position, rad, scale, sphereExit, subtract, unit } from "./geometry";
import { radianceColour, radianceScore, traceAtmosphericPath, zeroSpectrum } from "./optics";
import type { Coordinates, PhysicalDirection, PhysicalLayer, PhysicalSkyCell, PhysicalSunsetParameters, Spectrum } from "./types";

function assessLayer(ctx: FieldContext, observer: Coordinates, elevationM: number | null, azimuth: number, altitude: number,
  epoch: number, pressureHpa: number, p: PhysicalSunsetParameters): PhysicalLayer {
  const result: PhysicalLayer = { pressureHpa, state: "unknown", heightM: null, cloudFraction: null, receiver: null,
    sunAltitudeDegrees: null, sunPath: null, viewPath: null, radiance: null, score: null, columnSupportIds: [], unknowns: [] };
  if (elevationM === null) { result.unknowns.push("观察者海拔缺失，无法计算云层视线。"); return result; }
  const index = ctx.levels.indexOf(pressureHpa), local = ctx.at(observer), initial = local?.layers[index];
  if (!initial || initial.heightM === null) { result.unknowns.push(...(initial?.unknowns ?? []), "本地压力层高度缺失，无法定位受光云。"); return result; }
  if (initial.heightM <= elevationM) return { ...result, heightM: initial.heightM, state: "underground", radiance: zeroSpectrum(), score: 0 };
  if (initial.heightM >= p.cloudTopM) { result.unknowns.push("压力层超出版本化云层上界。"); return result; }
  const origin = position(observer, elevationM, p.earthRadiusM), ray = direction(observer, azimuth, altitude);
  let height = initial.heightM, distance = 0;
  let column: ReturnType<FieldContext["at"]> = local;
  for (let iteration = 0; iteration < 6; iteration++) {
    const intersection = sphereExit(origin, ray, p.earthRadiusM + height);
    if (intersection === null || intersection <= 0) { result.unknowns.push("受光云没有有效视线交点。"); return result; }
    distance = intersection;
    const receiver = coordinates(add(origin, scale(ray, distance)));
    const located = ctx.locateAt(receiver);
    column = located.column;
    result.receiver = receiver;
    if (!column) {
      result.unknowns.push(located.cloudReason === "vertex-distance-exceeded"
        ? "受光云位置所在高空网格间距超出插值上限。" : "受光云位置超出高度场空间支持。");
      return result;
    }
    const { heightM: nextHeight, unknowns } = column.layers[index];
    if (nextHeight === null) {
      result.unknowns.push(...unknowns, "受光云位置缺少该压力层位势高度。");
      return result;
    }
    if (Math.abs(nextHeight - height) <= 1) break;
    height = nextHeight;
    if (iteration === 5) { result.unknowns.push("变化高度场的云层视线交点未收敛。"); return result; }
  }
  if (!column) return result;
  const layer = column.layers[index], bounds = layerBounds(column, index, p);
  result.heightM = height; result.cloudFraction = layer.fraction; result.columnSupportIds = column.supportIds;
  if (column.terrainM === null || height <= column.terrainM) {
    if (column.terrainM !== null) return { ...result, state: "underground", radiance: zeroSpectrum(), score: 0 };
    result.unknowns.push("受光云下方海拔缺失。"); return result;
  }
  if (layer.fraction === null || !bounds) { result.unknowns.push(...layer.unknowns, "受光云的云量或厚度边界缺失。"); return result; }
  if (layer.fraction === 0) return { ...result, state: "assessed", radiance: zeroSpectrum(), score: 0 };
  const solar = calculateSolarPosition(epoch, result.receiver!);
  result.sunAltitudeDegrees = solar.altitude;
  if (solar.altitude === null || solar.azimuth === null) { result.unknowns.push("受光云处太阳几何无效。"); return result; }
  const receiver = add(origin, scale(ray, distance)), sunRay = direction(result.receiver!, solar.azimuth, solar.altitude);
  const sunLength = sphereExit(receiver, sunRay, p.earthRadiusM + p.atmosphereTopM);
  if (sunLength === null || sunLength <= 0) { result.unknowns.push("太阳光路没有有效大气交点。"); return result; }
  result.sunPath = traceAtmosphericPath(receiver, sunRay, sunLength, ctx, p, pressureHpa);
  result.viewPath = traceAtmosphericPath(receiver, unit(subtract(origin, receiver)), norm(subtract(origin, receiver)), ctx, p, pressureHpa);
  result.columnSupportIds = uniqueStrings([...result.columnSupportIds, ...result.sunPath.columnSupportIds, ...result.viewPath.columnSupportIds]);
  result.unknowns = uniqueStrings([...result.sunPath.unknowns, ...result.viewPath.unknowns]);
  if (result.sunPath.geometricBlocked || result.viewPath.geometricBlocked) return { ...result, state: "assessed", radiance: zeroSpectrum(), score: 0 };
  if (result.sunPath.transmission === null || result.viewPath.transmission === null) return { ...result, state: "partial" };
  const carrier = layer.fraction * -Math.expm1(-p.cloudConditionalExtinctionPerM * (bounds[1] - bounds[0])) * p.cloudSingleScatteringAlbedo;
  const radiance = result.sunPath.transmission.map((value, i) => carrier * value * result.viewPath!.transmission![i]) as Spectrum;
  return { ...result, state: "assessed", radiance, score: radianceScore(radiance, p) };
}

export function assessSky(ctx: FieldContext, observer: Coordinates, elevationM: number | null, epoch: number, p: PhysicalSunsetParameters): PhysicalDirection[] {
  return Array.from({ length: 360 / p.azimuthStepDegrees }, (_, directionIndex): PhysicalDirection => {
    const azimuthRange: [number, number] = [directionIndex * p.azimuthStepDegrees, (directionIndex + 1) * p.azimuthStepDegrees];
    const azimuth = (azimuthRange[0] + azimuthRange[1]) / 2;
    const cells = p.elevationEdgesDegrees.slice(0, -1).map((low, i): PhysicalSkyCell => {
      const high = p.elevationEdgesDegrees[i + 1], elevationRange: [number, number] = [low, high];
      // Equal-solid-angle quadrature midpoint, not arithmetic angle midpoint.
      const altitude = Math.asin((Math.sin(rad(low)) + Math.sin(rad(high))) / 2) * 180 / Math.PI;
      const solidAngleSr = rad(p.azimuthStepDegrees) * (Math.sin(rad(high)) - Math.sin(rad(low)));
      const layers = ctx.levels.map((level) => assessLayer(ctx, observer, elevationM, azimuth, altitude, epoch, level, p));
      const radiance = layers.reduce((sum, l) => sum.map((v, b) => v + (l.radiance?.[b] ?? 0)) as Spectrum, zeroSpectrum());
      const complete = layers.length >= 2 && layers.some((l) => l.state === "assessed") && layers.every((l) => l.score !== null);
      return { azimuthRange, elevationRange, solidAngleSr, layers, radiance,
        state: complete ? "assessed" : layers.some((l) => l.radiance !== null) ? "partial" : "unknown",
        score: complete ? 1 - layers.reduce((open, l) => open * (1 - (l.score ?? 0)), 1) : null,
        knownScoreLowerBound: 1 - layers.reduce((open, l) => open * (1 - (l.score ?? 0)), 1), colour: complete ? radianceColour(radiance) : null };
    });
    const solidAngleSr = cells.reduce((sum, c) => sum + c.solidAngleSr, 0);
    const known = cells.filter((c) => c.score !== null).reduce((sum, c) => sum + c.solidAngleSr, 0);
    return { azimuthRange, cells, solidAngleSr, coverageFraction: known / solidAngleSr,
      score: known / solidAngleSr >= p.minimumCoverage ? cells.reduce((sum, c) => sum + c.knownScoreLowerBound * c.solidAngleSr, 0) / solidAngleSr : null };
  });
}
