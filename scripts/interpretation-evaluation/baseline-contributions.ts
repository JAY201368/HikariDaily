/** Instrumented frozen baseline kernel; only candidate-contribution tracing added.
 * Changes: export private assessFrame; imports point to original domain. Source
 * guards/presentation and five-frame aggregation live in the production wrapper.
 */
import { calculateSolarPosition } from "../../src/domain/solar";
import type { SunsetCloudHour, SunsetSamplePoint } from "../../src/domain/photography/sunset-input";
const HOUR_MS = 3600000;
const EARTH_KM = 6371;
const MAX_AGE_MS = 3 * HOUR_MS;
const WINDOW_OFFSETS_MS = [-30, -15, 0, 15, 30].map(minutes => minutes * 60_000);
const layers = [
  { field: "cloudLow", height: 1.5, bottom: 0, top: 3, weight: 0.55 },
  { field: "cloudMid", height: 5, bottom: 3, top: 8, weight: 1 },
  { field: "cloudHigh", height: 10, bottom: 8, top: 15, weight: 1 },
] as const;
const clamp = (value: number) => Math.max(0, Math.min(1, value));
const radians = (value: number) => value * Math.PI / 180;
const sameCoordinate = (a: number, b: number) => Math.abs(a - b) < 0.000_001;
type CompleteCloudHour = SunsetCloudHour & { cloudLow: number; cloudMid: number; cloudHigh: number };
type Sample = { point: SunsetSamplePoint; hour: CompleteCloudHour };

/** Samples of one layer are correlated: maximum obstruction avoids a sampling-density penalty. */
function openness(samples: Sample[], rayHeight: (distanceKm: number) => number) {
  const blocked = layers.map(() => 0);
  for (const { point, hour } of samples) {
    const height = rayHeight(point.distanceKm);
    if (height < 0) return 0;
    layers.forEach((layer, index) => {
      if (height >= layer.bottom && height < layer.top) blocked[index] = Math.max(blocked[index], hour[layer.field] / 100);
    });
  }
  return blocked.reduce((open, fraction) => open * (1 - fraction), 1);
}
function cloudSuitability(fraction: number) {
  return Math.min(1, fraction / 0.3) * (1 - 0.45 * clamp((fraction - 0.75) / 0.25));
}
function localAir(hour: SunsetCloudHour) {
  const visibility = Math.min(1, hour.visibility! / 20_000);
  const rain = hour.precipitation! >= 1 ? 0.15 : hour.precipitation! > 0.5 ? 0.4 : hour.precipitation! > 0.1 ? 0.75 : 1;
  return visibility * rain;
}

/** Coarse spherical-Earth light paths; coefficients describe conditions, never occurrence probability. */
export function baselineContributions(samples: Sample[], instant: number) {
  const contributions: {point: SunsetSamplePoint; heightKm: number; quality: number}[] = [];
  const center = samples.find(sample => sample.point.distanceKm === 0)!;
  const qualities: number[] = [];
  let maximumCarrier = 0;
  let bestSunOpen = 0;
  let bestViewOpen = 0;
  let bestQuality = 0;
  const localAltitude = calculateSolarPosition(instant, center.point).altitude!;
  const colorWindow = localAltitude > 1 ? clamp(1 - (localAltitude - 1) / 6)
    : localAltitude < -3 ? clamp(1 - (-localAltitude - 3) / 4) : 1;
  for (const receiver of samples) {
    const distance = receiver.point.distanceKm;
    const radial = samples.filter(sample => sample.point.distanceKm === 0 || sameCoordinate(sample.point.bearing, receiver.point.bearing));
    const solarAltitude = calculateSolarPosition(instant, receiver.point).altitude!;
    for (const layer of layers) {
      const fraction = receiver.hour[layer.field] / 100;
      if (distance > 0 && (EARTH_KM + layer.height) * Math.cos(distance / EARTH_KM) <= EARTH_KM) { contributions.push({point:receiver.point,heightKm:layer.height,quality:0}); continue; }
      const horizonDip = Math.acos(EARTH_KM / (EARTH_KM + layer.height)) * 180 / Math.PI;
      const sunVisible = solarAltitude + horizonDip > 0;
      const sunOpen = sunVisible ? openness(radial.filter(sample => sample.point.distanceKm > distance), nextDistance => {
        const gap = nextDistance - distance;
        return layer.height + gap * Math.tan(radians(solarAltitude)) + gap * gap / (2 * EARTH_KM);
      }) : 0;
      const viewOpen = distance === 0 ? layers.filter(other => other.height < layer.height)
        .reduce((open, other) => open * (1 - center.hour[other.field] / 100), 1)
        : openness(radial.filter(sample => sample.point.distanceKm < distance), previousDistance =>
          layer.height * previousDistance / distance - previousDistance * (distance - previousDistance) / (2 * EARTH_KM));
      const quality = cloudSuitability(fraction) * sunOpen * viewOpen * layer.weight * localAir(center.hour) * colorWindow;
      contributions.push({point: receiver.point, heightKm: layer.height, quality});
      maximumCarrier = Math.max(maximumCarrier, fraction * layer.weight);
      qualities.push(quality);
      if (quality > bestQuality) { bestQuality = quality; bestSunOpen = sunOpen; bestViewOpen = viewOpen; }
    }
  }
  qualities.sort((a, b) => b - a);
  const strongest = qualities.slice(0, 3);
  const quality = 0.8 * (strongest[0] ?? 0) + 0.2 * strongest.reduce((sum, value) => sum + value, 0) / Math.max(1, strongest.length);
  return { quality, maximumCarrier, sunOpen: bestSunOpen, viewOpen: bestViewOpen, contributions };
}
