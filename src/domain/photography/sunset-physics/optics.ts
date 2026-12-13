/**
 * 文件作用：沿太阳或观测方向追踪球形大气光路，累积瑞利散射、气溶胶和云的分波段消光，并检查地形与地球遮挡。将三波段相对辐亮度转成颜色及着色分值。
 *
 * 模块调用关系：
 * - 上游调用方：sky 评估云层受光至观测者的路径和相对辐亮度。
 * - 下游依赖：geometry 提供射线、坐标及最近半径计算，evidence 提供层界与云消光，../evidence-sampling 去重证据标识，types 定义路径和光谱结构。
 */
import { uniqueStrings } from "../evidence-sampling";
import { cloudExtinction, layerBounds, type FieldContext } from "./evidence";
import { add, coordinates, dot, minimumRadius, norm, scale, type Vec3 } from "./geometry";
import type { PhysicalPath, PhysicalSunsetParameters, Spectrum } from "./types";

export const WAVELENGTHS_NM = [450, 550, 650] as const;
const expSpectrum = (tau: Spectrum): Spectrum => tau.map((t) => Math.exp(-t)) as Spectrum;
export const zeroSpectrum = (): Spectrum => [0, 0, 0];
/** beta_R = beta_R,550(550/lambda)^4 exp(-h/H_R), units m^-1.
 * beta_A = AOD550 exp(-(h-z_ground)/H_A)/(H_A * normalization).
 * The latter integrates to the original COLUMN AOD, not AOD at cloud height.
 * Both paths use tau=int beta ds and T=exp(-tau); no plane-parallel sec(z)
 * singularity is used at or below the horizon. See methods.md, R1/R2/R3. */
export function traceAtmosphericPath(origin: Vec3, ray: Vec3, lengthM: number, ctx: FieldContext,
  p: PhysicalSunsetParameters, receiverPressureHpa: number): PhysicalPath {
  const rTau = zeroSpectrum(), aTau = zeroSpectrum();
  const support = new Set<string>(), unknowns = new Set<string>();
  let cloudTau = 0, aerosolKnown = true, cloudKnown = true, geometricBlocked = false;
  let requiredM = 0, knownM = 0, skippingReceiverCell = true;
  // The smallest known terrain radius gives an exact early spherical shadow
  // bound, including sites below MSL. Finer terrain is checked along the ray.
  const minimumGround = Math.min(0, ...ctx.columns.flatMap((c) => c.terrainM === null ? [] : [c.terrainM]));
  if (minimumRadius(origin, ray, lengthM) < p.earthRadiusM + minimumGround - 1) geometricBlocked = true;
  if (geometricBlocked) return { state: "assessed", geometricBlocked: true, lengthM,
    rayleighOpticalDepth: null, aerosolOpticalDepth: null, cloudOpticalDepth: null, transmission: zeroSpectrum(),
    rayleighTransmission: null, coverageFraction: 1, columnSupportIds: [], unknowns: [] };
  let distance = 0;
  while (distance < lengthM) {
    const here = add(origin, scale(ray, distance));
    const slope = Math.abs(dot(here, ray) / norm(here));
    const endpointRemainder = distance < p.cloudCorrelationLengthM ? p.cloudCorrelationLengthM - distance : Infinity;
    const step = Math.min(p.pathStepM, p.verticalStepM / Math.max(0.02, slope), lengthM - distance, endpointRemainder);
    const v = add(origin, scale(ray, distance + step / 2)), h = norm(v) - p.earthRadiusM;
    for (let i = 0; i < 3; i++) rTau[i] += p.rayleighSeaLevel550PerM * (550 / WAVELENGTHS_NM[i]) ** 4 * Math.exp(-h / p.rayleighScaleHeightM) * step;
    if (h < p.aerosolTopM) {
      requiredM += step;
      const { column, cloudReason } = ctx.locateAt(coordinates(v));
      if (!column) {
        aerosolKnown = false; if (h < p.cloudTopM) cloudKnown = false;
        unknowns.add(cloudReason === "vertex-distance-exceeded"
          ? "部分光路所经空间网格间距超出插值上限。" : "部分光路超出真实空间采样支持。");
      } else {
        column.supportIds.forEach((id) => support.add(id));
        let segmentKnown = true;
        if (column.terrainM === null) {
          aerosolKnown = false; cloudKnown = false; segmentKnown = false;
          unknowns.add("光路地面海拔缺失或不一致。");
        } else if (h < column.terrainM - 1) {
          geometricBlocked = true;
        } else {
          if (column.aerosol === null) { aerosolKnown = false; segmentKnown = false; column.unknowns.forEach((s) => unknowns.add(s)); }
          else {
            const normalization = -Math.expm1(-(p.aerosolTopM - column.terrainM) / p.aerosolScaleHeightM);
            const beta550 = column.aerosol * Math.exp(-(h - column.terrainM) / p.aerosolScaleHeightM) / (p.aerosolScaleHeightM * normalization);
            for (let i = 0; i < 3; i++) aTau[i] += beta550 * (550 / WAVELENGTHS_NM[i]) ** p.angstromExponent * step;
          }
          if (h < p.cloudTopM) {
            const intersecting = column.layers.map((layer, index) => ({ layer, bounds: layerBounds(column, index, p) }))
              .find(({ bounds }) => bounds !== null && h >= bounds[0] && h < bounds[1]);
            if (!intersecting || intersecting.layer.fraction === null) {
              cloudKnown = false; segmentKnown = false;
              unknowns.add("光路所经压力层的云量、高度或层边界缺失。");
              intersecting?.layer.unknowns.forEach((s) => unknowns.add(s));
            } else if (skippingReceiverCell && distance + step / 2 <= p.cloudCorrelationLengthM && intersecting.layer.pressureHpa === receiverPressureHpa) {
              // One unresolved source volume supplies single scattering at its
              // exposed boundary. Exclude at most ONE correlation length;
              // a later re-entry into the same pressure layer still attenuates.
            } else {
              skippingReceiverCell = false;
              cloudTau += cloudExtinction(intersecting.layer.fraction, p) * step;
            }
          } else skippingReceiverCell = false;
        }
        if (segmentKnown) knownM += step;
      }
    }
    distance += step;
  }
  const transmission = geometricBlocked ? zeroSpectrum() : aerosolKnown && cloudKnown
    ? rTau.map((r, i) => Math.exp(-r - aTau[i] - cloudTau)) as Spectrum : null;
  return { state: transmission !== null ? "assessed" : knownM > 0 ? "partial" : "unknown", geometricBlocked, lengthM,
    rayleighOpticalDepth: rTau, aerosolOpticalDepth: aerosolKnown ? aTau : null, cloudOpticalDepth: cloudKnown ? cloudTau : null,
    transmission, rayleighTransmission: expSpectrum(rTau), coverageFraction: requiredM ? knownM / requiredM : 1,
    columnSupportIds: [...support].sort(), unknowns: uniqueStrings([...unknowns]) };
}

/** Relative three-band single-scattered radiance, not camera RGB or photometric
 * luminance. Equal incident bands and isotropic scattering are explicit proxies.
 * Saturation alone cannot win: a red but extinguished ray has a small brightness. */
export function radianceScore(spectrum: Spectrum, p: PhysicalSunsetParameters) {
  const red = spectrum[2], blue = spectrum[0];
  const chroma = red > 0 ? Math.max(0, Math.min(1, (red - blue) / red)) : 0;
  const brightness = -Math.expm1(-red / p.brightnessReference);
  return chroma * brightness;
}
export function radianceColour(spectrum: Spectrum): "none" | "gold" | "orange-red" | "red" {
  const [blue, green, red] = spectrum;
  return red < 1e-8 || red <= blue * 1.05 ? "none" : green / red > 0.8 ? "gold" : green / red > 0.45 ? "orange-red" : "red";
}
