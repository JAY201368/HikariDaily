/**
 * 文件作用：按供应商配置计算采样点与参考坐标的距离，识别缺失、超距或错配的返回位置。
 *
 * 模块调用关系：
 * - 上游调用方：weather-evidence/adapter 解析批次时调用。
 * - 下游依赖：fields 提供供应商配置类型，距离由本模块计算。
 */
import "server-only";
import type { EvidenceProfile } from "./fields";

type Coordinates = { latitude: number; longitude: number };
/** Conservative full-cell-diagonal bounds, not claims about the returned native cell.
 * GFS uses up to 0.25° globally, CAMS Global 0.4°, IFS HRES an O1280 ~9km grid.
 * Sources: each profile's official Open-Meteo documentation in fields.ts.
 */
export const REFERENCE_DISTANCE_LIMIT_KM: Record<EvidenceProfile, number> = { gfs: 40, cams: 65, ecmwf: 20 };
export function referenceDistanceKm(a: Coordinates, b: Coordinates): number {
  const rad = Math.PI / 180;
  const lat = (b.latitude - a.latitude) * rad, lon = (b.longitude - a.longitude) * rad;
  const haversine = Math.sin(lat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(lon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(haversine)));
}
export function referencePositionFailure(profile: EvidenceProfile, requested: Coordinates, reference: Coordinates | null,
  otherReferences: Coordinates[]): string | null {
  if (!reference) return "RESPONSE_REFERENCE_MISSING";
  const distance = referenceDistanceKm(requested, reference);
  if (distance > REFERENCE_DISTANCE_LIMIT_KM[profile]) return "RESPONSE_REFERENCE_OUT_OF_RANGE";
  // nearest selection must not assign a farther returned reference while a closer one is available.
  // Equal references are valid for multiple points sharing a coarse cell. One km absorbs reference rounding.
  if (otherReferences.some((other) => referenceDistanceKm(requested, other) + 1 < distance)) return "RESPONSE_POINT_MISMATCH";
  return null;
}
