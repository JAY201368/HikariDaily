import type { SamplingPlan, WeatherEvidence } from "../../schemas/evidence";
import type { SolarEvents } from "../../types";
import type { EvidenceRange } from "../evidence-types";
import type { qualifyEvidenceWindow } from "../evidence-windows";

export const PHYSICAL_SUNSET_SCHEMA_VERSION = "physical-sunset-v1" as const;
export const PHYSICAL_SUNSET_MODEL_VERSION = "spherical-single-scattering-v1" as const;
export const PHYSICAL_SUNSET_METHOD_VERSION = "sunset-physics-methods-v2" as const;
export type SunsetLevel = 1 | 2 | 3 | 4 | 5;
export type Spectrum = [number, number, number]; // 450, 550, 650 nm
export type Coordinates = { latitude: number; longitude: number };
export type PhysicalSunsetParameters = {
  parameterVersion: string;
  calibration: "uncalibrated" | "calibrated";
  calibrationReference: string | null;
  earthRadiusM: number;
  observerElevationM: number | null;
  pressureLevelsHpa: number[];
  samplingRadiiKm: number[];
  azimuthStepDegrees: number;
  elevationEdgesDegrees: number[];
  maximumInterpolationKm: number;
  geometryStepMinutes: number;
  beforeSunsetMinutes: number;
  afterSunsetMinutes: number;
  pathStepM: number;
  verticalStepM: number;
  atmosphereTopM: number;
  cloudTopM: number;
  aerosolTopM: number;
  rayleighScaleHeightM: number;
  rayleighSeaLevel550PerM: number;
  aerosolScaleHeightM: number;
  angstromExponent: number;
  cloudConditionalExtinctionPerM: number;
  cloudCorrelationLengthM: number;
  cloudSingleScatteringAlbedo: number;
  minimumCoverage: number;
  brightnessReference: number;
  opportunityCellScore: number;
  persistenceReferenceMinutes: number;
  minimumWindowMinutes: number;
  levelThresholds: [number, number, number, number];
};
export type PhysicalSunsetInput = {
  evidence: WeatherEvidence; solar: SolarEvents; now: string | number; pointId: string;
  parameters?: PhysicalSunsetParameters;
};
/** One unmodified input sample. Instantaneous values may be held over supportRange;
 * validRange is never invented for them or shortened for interval statistics. */
export type PhysicalWeatherSupport = {
  id: string; evidenceId: string; sourceId: string; model: string;
  provider: string; dataset: string; upstreamLineage: string[]; fetchedAt: string; checkedAt: string;
  derivation: WeatherEvidence["series"][number]["derivation"]; attributionUrl: string;
  issuedAt: string | null; runIdentity: string; pointId: string; field: string;
  pressureHpa: number | null; unit: string; value: number | null; state: string;
  grid: WeatherEvidence["series"][number]["grid"];
  validTime: string; validRange: EvidenceRange | null; supportRange: EvidenceRange;
  nativeStepSeconds: number | null; outputStepSeconds: number | null;
};
export type PhysicalColumnSupport = {
  id: string; pointId: string; cloudFamily: string | null; aerosolFamily: string | null;
  weatherSupportIds: string[];
};
export type PhysicalPath = {
  state: "assessed" | "partial" | "unknown";
  geometricBlocked: boolean;
  lengthM: number;
  rayleighOpticalDepth: Spectrum | null;
  aerosolOpticalDepth: Spectrum | null;
  cloudOpticalDepth: number | null;
  transmission: Spectrum | null;
  /** Independently available terms survive a missing aerosol/cloud path. */
  rayleighTransmission: Spectrum | null;
  coverageFraction: number;
  columnSupportIds: string[];
  unknowns: string[];
};
export type PhysicalLayer = {
  pressureHpa: number;
  state: "assessed" | "partial" | "unknown" | "underground";
  heightM: number | null;
  cloudFraction: number | null;
  receiver: Coordinates | null;
  sunAltitudeDegrees: number | null;
  sunPath: PhysicalPath | null;
  viewPath: PhysicalPath | null;
  radiance: Spectrum | null;
  score: number | null;
  columnSupportIds: string[];
  unknowns: string[];
};
export type PhysicalSkyCell = {
  azimuthRange: [number, number]; elevationRange: [number, number]; solidAngleSr: number;
  layers: PhysicalLayer[];
  state: "assessed" | "partial" | "unknown";
  score: number | null;
  knownScoreLowerBound: number;
  radiance: Spectrum;
  colour: "none" | "gold" | "orange-red" | "red" | null;
};
export type PhysicalDirection = {
  azimuthRange: [number, number]; cells: PhysicalSkyCell[];
  score: number | null; coverageFraction: number; solidAngleSr: number;
};
export type SunsetExtent = {
  solidAngleSr: number; skyFraction: number;
  sectors: { azimuthRange: [number, number]; elevationRange: [number, number] }[];
};
export type PhysicalFrame = {
  id: string; range: EvidenceRange; at: string; sunsetTime: string;
  observerSolar: { altitudeDegrees: number | null; azimuthDegrees: number | null };
  directions: PhysicalDirection[];
  state: "assessed" | "partial" | "unknown";
  score: number | null; knownScoreLowerBound: number; level: SunsetLevel | null;
  coverageFraction: number; extent: SunsetExtent;
  peak: { score: number; azimuthRange: [number, number]; elevationRange: [number, number]; pressureHpa: number } | null;
  qualification: "eligible" | "blocked" | "unknown";
  blockers: string[]; unknowns: string[]; riskEvidenceIds: string[];
  riskWeatherSupportIds: string[]; reasons: string[];
};
export type PhysicalSunsetWindow = {
  id: string; range: EvidenceRange; frameIds: string[]; level: SunsetLevel;
  qualification: PhysicalFrame["qualification"]; blockers: string[];
  status: "future" | "ongoing" | "past";
  remainingRange: EvidenceRange | null; remainingMinutes: number;
  waitingValue: "worthwhile" | "nearby" | "none" | "unknown" | "blocked";
  extent: SunsetExtent;
  remainingLevel: SunsetLevel | null; remainingExtent: SunsetExtent;
};
export type PhysicalSunsetAssessment = {
  schemaVersion: typeof PHYSICAL_SUNSET_SCHEMA_VERSION;
  modelVersion: typeof PHYSICAL_SUNSET_MODEL_VERSION;
  methodVersion: "sunset-physics-methods-v1" | typeof PHYSICAL_SUNSET_METHOD_VERSION;
  parameterVersion: string; parameters: PhysicalSunsetParameters;
  input: { evidenceId: string; evidenceSchemaVersion: string; samplingPlanId: string; samplingPlanVersion: string;
    pointId: string; evidenceHash: string; solarHash: string; parameterHash: string; hash: string };
  assessedAt: string; evaluationRanges: EvidenceRange[]; astronomicalRanges: EvidenceRange[];
  sunsetTimes: string[];
  state: "assessed" | "partial" | "unknown";
  overall: { score: number | null; level: SunsetLevel | null; coverageFraction: number;
    meanScoreLowerBound: number; colouredAreaMinutes: number; activeMinutes: number;
    persistenceFactor: number; extent: SunsetExtent;
    peakRelation: "no-colour" | "sustained" | "local-or-brief" | "unknown" };
  peak: { frameId: string; at: string; score: number; level: SunsetLevel; frameScore: number | null;
    azimuthRange: [number, number]; elevationRange: [number, number]; pressureHpa: number } | null;
  sequence: PhysicalFrame[]; windows: PhysicalSunsetWindow[];
  selection: { state: "available" | "nearby" | "no-opportunity" | "unknown" | "blocked" | "past";
    windowIds: string[]; waitingWindowIds: string[]; activeWindowIds: string[]; recordWindowIds: string[] };
  weatherSupport: PhysicalWeatherSupport[]; columnSupport: PhysicalColumnSupport[];
  evidenceIds: string[]; coverage: WeatherEvidence["actualCoverage"];
  dataStates: { failures: WeatherEvidence["failures"]; comparisons: WeatherEvidence["comparisons"];
    staleEvidenceIds: string[]; unresolvedEvidenceIds: string[];
    missingSamples: { evidenceId: string; pointId: string; field: string; pressureHpa: number | null;
      validTime: string; validRange: EvidenceRange | null; reasonCode: string | null }[] };
  risks: ReturnType<typeof qualifyEvidenceWindow>["risks"];
  unknowns: string[]; reasons: string[];
  approximations: { id: string; description: string; referenceIds: string[] }[];
  references: { id: string; url: string; use: string }[];
};
export type PhysicalSunsetSamplingInput = { target: Coordinates; pointId?: string; parameters?: PhysicalSunsetParameters };
export type PhysicalSunsetSamplingPlan = SamplingPlan;
