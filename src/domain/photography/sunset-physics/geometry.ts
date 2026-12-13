/**
 * 文件作用：提供球形地球上的坐标、向量、地平与射线计算，以及从位势高度到几何高度的转换。在球心投影平面上用 Delaunay 三角网求空间插值权重。
 *
 * 模块调用关系：
 * - 上游调用方：sunset-physics/index 布设采样点，evidence 定位天气柱，optics 和 sky 构造、追踪光路。
 * - 下游依赖：仅从本目录 types 引入坐标类型，运行时使用纯数学运算。
 */
import type { Coordinates } from "./types";
export type Vec3 = [number, number, number];
export const rad = (x: number) => x * Math.PI / 180;
export const deg = (x: number) => x * 180 / Math.PI;
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const subtract = (a: Vec3, b: Vec3): Vec3 => add(a, scale(b, -1));
export const norm = (a: Vec3) => Math.sqrt(dot(a, a));
export const unit = (a: Vec3) => scale(a, 1 / norm(a));
export function axes(c: Coordinates) {
  const a = rad(c.latitude), b = rad(c.longitude);
  return { up: [Math.cos(a) * Math.cos(b), Math.cos(a) * Math.sin(b), Math.sin(a)] as Vec3,
    north: [-Math.sin(a) * Math.cos(b), -Math.sin(a) * Math.sin(b), Math.cos(a)] as Vec3,
    east: [-Math.sin(b), Math.cos(b), 0] as Vec3 };
}
export const position = (c: Coordinates, heightM: number, radiusM: number) => scale(axes(c).up, radiusM + heightM);
export function coordinates(v: Vec3): Coordinates {
  return { latitude: deg(Math.asin(v[2] / norm(v))), longitude: deg(Math.atan2(v[1], v[0])) };
}
export function direction(c: Coordinates, azimuth: number, altitude: number): Vec3 {
  const a = axes(c), az = rad(azimuth), alt = rad(altitude);
  return add(scale(a.up, Math.sin(alt)), add(scale(a.north, Math.cos(alt) * Math.cos(az)), scale(a.east, Math.cos(alt) * Math.sin(az))));
}
/** Positive exit distance along a unit ray, in metres. */
export function sphereExit(origin: Vec3, ray: Vec3, radiusM: number) {
  const b = dot(origin, ray), discriminant = b * b + radiusM * radiusM - dot(origin, origin);
  return discriminant < 0 ? null : -b + Math.sqrt(discriminant);
}
export function minimumRadius(origin: Vec3, ray: Vec3, lengthM: number) {
  return norm(add(origin, scale(ray, Math.max(0, Math.min(lengthM, -dot(origin, ray))))));
}
/** Geopotential metres (MSL) -> geometric spherical height (MSL), not height AGL. */
export const geometricHeight = (geopotentialM: number, earthRadiusM: number) => earthRadiusM * geopotentialM / (earthRadiusM - geopotentialM);
export function destination(c: Coordinates, bearing: number, distanceKm: number, radiusM: number): Coordinates {
  const v = add(scale(axes(c).up, Math.cos(distanceKm * 1000 / radiusM)), scale(direction(c, bearing, 0), Math.sin(distanceKm * 1000 / radiusM)));
  return coordinates(v);
}

export type Stencil = { index: number; weight: number }[];
export type SpatialLookupReason = "ok" | "antipode" | "insufficient-points" | "outside-hull" | "vertex-distance-exceeded";
export type SpatialLookupResult = { stencil: Stencil | null; reason: SpatialLookupReason };

type Point2 = { x: number; y: number };
type Vertex = Point2 & { index: number };
type Triangle = [number, number, number];
const distanceSquared = ({ x, y }: Point2, qx: number, qy: number) => (x - qx) ** 2 + (y - qy) ** 2;
const orientation = (a: Point2, b: Point2, c: Point2) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

function inCircumcircle(a: Point2, b: Point2, c: Point2, p: Point2) {
  const ax = a.x - p.x, ay = a.y - p.y;
  const bx = b.x - p.x, by = b.y - p.y;
  const cx = c.x - p.x, cy = c.y - p.y;
  const det = (ax * ax + ay * ay) * (bx * cy - cx * by)
    - (bx * bx + by * by) * (ax * cy - cx * ay)
    + (cx * cx + cy * cy) * (ax * by - bx * ay);
  // Leave co-circular triangles in place so insertion order resolves ties.
  return det > 1e-12;
}

function delaunay(verts: Vertex[]) {
  if (verts.length < 3) return [];
  const xs = verts.map((v) => v.x), ys = verts.map((v) => v.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const midX = (minX + maxX) / 2, midY = (minY + maxY) / 2;
  const width = Math.max(maxX - minX, maxY - minY, 1);
  const points = verts.map(({ x, y }) => ({ x: (x - midX) / width, y: (y - midY) / width }));
  const count = points.length;
  points.push({ x: -20, y: -20 }, { x: 40, y: -20 }, { x: -20, y: 40 });
  let triangles: Triangle[] = [[count, count + 1, count + 2]];
  for (let i = 0; i < count; i++) {
    const boundary = new Map<string, [number, number]>();
    triangles = triangles.filter(([a, b, c]) => {
      if (!inCircumcircle(points[a], points[b], points[c], points[i])) return true;
      // Edges shared by two removed triangles are inside the cavity.
      for (const [u, v] of [[a, b], [b, c], [c, a]]) {
        const key = `${Math.min(u, v)}/${Math.max(u, v)}`;
        if (!boundary.delete(key)) boundary.set(key, [u, v]);
      }
      return false;
    });
    for (const [u, v] of boundary.values()) {
      const turn = orientation(points[u], points[v], points[i]);
      if (turn > 0) triangles.push([u, v, i]);
      if (turn < 0) triangles.push([v, u, i]);
    }
  }
  return triangles.filter((t) => t.every((i) => i < count)).flatMap(([i, j, k]) => {
    const [a, b, c] = [verts[i], verts[j], verts[k]];
    const den = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
    if (Math.abs(den) < 0.01) return [];
    return [{ a, b, c, den,
      minX: Math.min(a.x, b.x, c.x) - 1e-3, maxX: Math.max(a.x, b.x, c.x) + 1e-3,
      minY: Math.min(a.y, b.y, c.y) - 1e-3, maxY: Math.max(a.y, b.y, c.y) + 1e-3 }];
  });
}

/** Gnomonic coordinates preserve great-circle triangle edges. Build the mesh
 * once so each lookup can find its containing triangle without extrapolation. */
export function createSpatialLocator(points: Coordinates[], center: Coordinates, maximumKm: number, radiusM: number): (c: Coordinates) => SpatialLookupResult {
  const a = axes(center);
  const project = (c: Coordinates): [number, number] | null => {
    const v = axes(c).up, z = dot(v, a.up);
    return z <= 0 ? null : [radiusM * dot(v, a.east) / z, radiusM * dot(v, a.north) / z];
  };
  const verts: Vertex[] = [];
  points.map(project).forEach((point, index) => {
    if (!point) return;
    const [x, y] = point;
    if (!verts.some((v) => distanceSquared(v, x, y) < 0.01)) verts.push({ index, x, y });
  });
  const triangles = delaunay(verts);
  const maxD2 = (maximumKm * 1000) ** 2;
  return (c) => {
    const q = project(c);
    if (!q) return { stencil: null, reason: "antipode" };
    const [x, y] = q;
    const exact = verts.find((v) => distanceSquared(v, x, y) < 0.01);
    if (exact) return { stencil: [{ index: exact.index, weight: 1 }], reason: "ok" };
    if (verts.length < 3) return { stencil: null, reason: "insufficient-points" };
    for (const { a, b, c, den, minX, maxX, minY, maxY } of triangles) {
      if (x < minX || x > maxX || y < minY || y > maxY) continue;
      const wa = ((b.y - c.y) * (x - c.x) + (c.x - b.x) * (y - c.y)) / den;
      const wb = ((c.y - a.y) * (x - c.x) + (a.x - c.x) * (y - c.y)) / den;
      const wc = 1 - wa - wb;
      if (Math.min(wa, wb, wc) < -1e-9) continue;
      const parts = [{ vertex: a, weight: wa }, { vertex: b, weight: wb }, { vertex: c, weight: wc }]
        .filter(({ weight }) => weight > 1e-9);
      if (!parts.every(({ vertex }) => distanceSquared(vertex, x, y) <= maxD2))
        return { stencil: null, reason: "vertex-distance-exceeded" };
      const sum = parts.reduce((total, { weight }) => total + weight, 0);
      return { stencil: parts.map(({ vertex, weight }) => ({ index: vertex.index, weight: weight / sum })), reason: "ok" };
    }
    return { stencil: null, reason: "outside-hull" };
  };
}

export function createSpatialInterpolator(points: Coordinates[], center: Coordinates, maximumKm: number, radiusM: number): (c: Coordinates) => Stencil | null {
  const locate = createSpatialLocator(points, center, maximumKm, radiusM);
  return (c) => locate(c).stencil;
}
