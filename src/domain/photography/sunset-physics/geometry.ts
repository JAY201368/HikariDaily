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
/** Gnomonic coordinates preserve great-circle triangle edges. Interpolation is
 * allowed only INSIDE a triangle of real requested points, never beyond its hull.
 * A bounded nearest-neighbour search is conservative on unusual sparse plans. */
export function createSpatialInterpolator(points: Coordinates[], center: Coordinates, maximumKm: number, radiusM: number) {
  const a = axes(center);
  const project = (c: Coordinates): [number, number] | null => {
    const v = axes(c).up, z = dot(v, a.up);
    return z <= 0 ? null : [radiusM * dot(v, a.east) / z, radiusM * dot(v, a.north) / z];
  };
  const projected = points.map(project);
  return (c: Coordinates): Stencil | null => {
    const q = project(c); if (!q) return null;
    const near = projected.flatMap((pt, index) => pt ? [{ index, pt, d2: (pt[0] - q[0]) ** 2 + (pt[1] - q[1]) ** 2 }] : [])
      .filter((v) => v.d2 <= (maximumKm * 1000) ** 2).sort((x, y) => x.d2 - y.d2 || x.index - y.index).slice(0, 8);
    if (near[0]?.d2 < 0.01) return [{ index: near[0].index, weight: 1 }];
    for (let i = 0; i < near.length; i++) for (let j = i + 1; j < near.length; j++) for (let k = j + 1; k < near.length; k++) {
      const [x, y, z] = [near[i], near[j], near[k]], [ax, ay] = x.pt, [bx, by] = y.pt, [cx, cy] = z.pt;
      const denominator = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(denominator) < 0.01) continue;
      const wa = ((by - cy) * (q[0] - cx) + (cx - bx) * (q[1] - cy)) / denominator;
      const wb = ((cy - ay) * (q[0] - cx) + (ax - cx) * (q[1] - cy)) / denominator, wc = 1 - wa - wb;
      if (Math.min(wa, wb, wc) >= -1e-9) {
        const parts = [{ index: x.index, weight: Math.max(0, wa) }, { index: y.index, weight: Math.max(0, wb) }, { index: z.index, weight: Math.max(0, wc) }].filter((v) => v.weight > 1e-9);
        const sum = parts.reduce((s, v) => s + v.weight, 0);
        return parts.map((v) => ({ ...v, weight: v.weight / sum }));
      }
    }
    return null;
  };
}
