/**
 * 文件作用：定义摄影条件、拍摄机会、窗口与晚霞物理分析的结构化模式。
 *
 * 模块调用关系：
 * - 上游调用方：generation/contracts、archival、v3/contracts 和 shared/journal-read。
 * - 下游依赖：domain/schemas 提供证据、时间和基础字段模式。
 */
import { z } from 'zod';
import { WeatherEvidenceSchema, EvidenceSeriesSchema } from '../../../domain/schemas/evidence';
import { RiskNoteSchema } from '../../../domain/schemas';
import { TimeRangeSchema as range, InstantSchema as instant } from '../../../domain/schemas/primitives';
const text = z.string(), texts = z.array(text), num = z.number().finite(), nullable = num.nullable();
const state = z.enum(['assessed', 'partial', 'unknown']);
const qualification = z.enum(['eligible', 'blocked', 'unknown']);
const status = z.enum(['future', 'ongoing', 'past']);
const level = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]);
const genre = z.enum(['landscape', 'portrait', 'street']);
const phase = z.enum(['night', 'blue', 'golden', 'day', 'twilight', 'unknown']);
const directDiffuse = z.enum(['direct', 'diffuse', 'mixed', 'twilight']).nullable();
const contrast = z.enum(['strong', 'soft', 'moderate']).nullable();
const transparency = z.enum(['clear', 'hazy', 'mixed']).nullable();
const change = z.enum(['changing', 'steady']).nullable();
const component = <T extends z.ZodType>(value: T) => z.strictObject({
    state: z.enum(['assessed', 'unknown']), value, reasons: texts, evidenceIds: texts
});
export const EvidenceOpportunitySchema = z.strictObject({
    id: text, genre, goal: z.enum(['distant-layers', 'low-angle-relief', 'fog-layers', 'soft-portrait', 'hard-light-portrait', 'rim-light-portrait', 'street-shadows', 'rain-reflections', 'street-colour', 'blue-city']),
    title: text, action: text, alternative: text, kind: z.literal('inference'), level, windowIds: texts,
    reasons: texts, evidenceIds: texts, unknowns: texts, approximations: texts,
});
export const EvidenceWindowSchema = z.strictObject({
    id: text, opportunityId: text, genre, range, status,
    remainingRange: range.nullable(), remainingMinutes: num, qualification, selection: z.enum(['main', 'waiting', 'candidate', 'record']),
    short: z.boolean(), level, reasons: texts, blockers: texts, evidenceIds: texts,
    segments: z.array(z.strictObject({ range, level, phase, directDiffuse, contrast, transparency, change, reasons: texts, unknowns: texts })).optional(),
    riskIntervals: z.array(z.strictObject({ range, code: RiskNoteSchema.shape.code, blocking: z.boolean(), messages: texts, sourceIds: texts })).optional(),
    weatherCoverage: z.array(z.strictObject({
        evidenceId: text, validTime: instant, validRange: range.nullable(), nativeStepSeconds: nullable, outputStepSeconds: nullable
    })),
    astronomicalRanges: z.array(z.strictObject({
        phase: z.enum(['blue', 'golden']), range
    })),
});
const genreState = z.enum(['available', 'blocked', 'short-only', 'no-opportunity', 'unknown']);
const genreAnalysis = z.strictObject({
    state: genreState, opportunityIds: texts, mainWindowIds: texts, waitingWindowIds: texts, nextWindowId: text.nullable()
});
export const PhotographyAnalysisSchema = z.strictObject({
    schemaVersion: z.literal('photography-analysis-v1'), modelVersion: z.enum(['evidence-photography-v1', 'evidence-photography-v2']), parameterVersion: text,
    inputHash: text, assessedAt: instant, assessedRange: range, coverage: WeatherEvidenceSchema.shape.actualCoverage,
    state, components: z.array(z.strictObject({
        kind: z.literal('inference'), range, altitude: nullable, azimuth: nullable,
        phase, directDiffuse: component(directDiffuse), contrast: component(contrast), transparency: component(transparency), change: component(change),
        reasons: texts, evidenceIds: texts, unknowns: texts, approximations: texts, notes: texts.optional()
    })),
    reasons: texts, evidenceIds: texts, opportunities: z.array(EvidenceOpportunitySchema), windows: z.array(EvidenceWindowSchema),
    risks: z.array(RiskNoteSchema), unknowns: texts, approximations: texts,
    eligibility: z.array(z.strictObject({
        range, qualification, blockers: texts, unknowns: texts, evidenceIds: texts
    })),
    astronomicalRanges: z.array(z.strictObject({
        phase: z.enum(['blue', 'golden']), range
    })),
    selection: z.strictObject({
        main: texts, next: texts, waiting: texts, records: texts, state: z.enum(['available', 'short-only', 'blocked', 'unknown', 'no-opportunity'])
    }),
    genres: z.strictObject({
        landscape: genreAnalysis, portrait: genreAnalysis, street: genreAnalysis
    }),
});
const spectrum = z.tuple([num, num, num]), pair = z.tuple([num, num]);
const extent = z.strictObject({
    solidAngleSr: num, skyFraction: num, sectors: z.array(z.strictObject({
        azimuthRange: pair, elevationRange: pair
    }))
});
const path = z.strictObject({
    state, geometricBlocked: z.boolean(), lengthM: num, rayleighOpticalDepth: spectrum.nullable(), aerosolOpticalDepth: spectrum.nullable(),
    cloudOpticalDepth: nullable, transmission: spectrum.nullable(), rayleighTransmission: spectrum.nullable(), coverageFraction: num, columnSupportIds: texts, unknowns: texts
});
const layer = z.strictObject({
    pressureHpa: num, state: z.enum(['assessed', 'partial', 'unknown', 'underground']), heightM: nullable, cloudFraction: nullable,
    receiver: z.strictObject({
        latitude: num, longitude: num
    }).nullable(), sunAltitudeDegrees: nullable, sunPath: path.nullable(), viewPath: path.nullable(), radiance: spectrum.nullable(),
    score: nullable, columnSupportIds: texts, unknowns: texts
});
const cell = z.strictObject({
    azimuthRange: pair, elevationRange: pair, solidAngleSr: num, layers: z.array(layer), state, score: nullable, knownScoreLowerBound: num,
    radiance: spectrum, colour: z.enum(['none', 'gold', 'orange-red', 'red']).nullable()
});
const direction = z.strictObject({
    azimuthRange: pair, cells: z.array(cell), score: nullable, coverageFraction: num, solidAngleSr: num
});
const peak = z.strictObject({
    score: num, azimuthRange: pair, elevationRange: pair, pressureHpa: num
});
const frame = z.strictObject({
    id: text, range, at: instant, sunsetTime: instant, observerSolar: z.strictObject({
        altitudeDegrees: nullable, azimuthDegrees: nullable
    }),
    directions: z.array(direction), state, score: nullable, knownScoreLowerBound: num, level: level.nullable(), coverageFraction: num, extent, peak: peak.nullable(), qualification,
    blockers: texts, unknowns: texts, riskEvidenceIds: texts, riskWeatherSupportIds: texts, reasons: texts
});
export const SunsetWindowSchema = z.strictObject({
    id: text, range, frameIds: texts, level, qualification, blockers: texts, status, remainingRange: range.nullable(),
    remainingMinutes: num, waitingValue: z.enum(['worthwhile', 'nearby', 'none', 'unknown', 'blocked']), extent, remainingLevel: level.nullable(), remainingExtent: extent
});
export const PhysicalParametersSchema = z.strictObject({
    parameterVersion: text, calibration: z.enum(['uncalibrated', 'calibrated']), calibrationReference: text.nullable(),
    earthRadiusM: num, observerElevationM: nullable, pressureLevelsHpa: z.array(num), samplingRadiiKm: z.array(num), azimuthStepDegrees: num, elevationEdgesDegrees: z.array(num),
    maximumInterpolationKm: num, geometryStepMinutes: num, beforeSunsetMinutes: num, afterSunsetMinutes: num, pathStepM: num, verticalStepM: num, atmosphereTopM: num,
    cloudTopM: num, aerosolTopM: num, rayleighScaleHeightM: num, rayleighSeaLevel550PerM: num, aerosolScaleHeightM: num, angstromExponent: num,
    cloudConditionalExtinctionPerM: num, cloudCorrelationLengthM: num, cloudSingleScatteringAlbedo: num, minimumCoverage: num, brightnessReference: num,
    opportunityCellScore: num, persistenceReferenceMinutes: num, minimumWindowMinutes: num, levelThresholds: z.tuple([num, num, num, num]),
});
export const PhysicalSunsetSchema = z.strictObject({
    schemaVersion: z.literal('physical-sunset-v1'), modelVersion: z.literal('spherical-single-scattering-v1'), methodVersion: z.enum(['sunset-physics-methods-v1', 'sunset-physics-methods-v2']),
    parameterVersion: text, parameters: PhysicalParametersSchema,
    input: z.strictObject({
        evidenceId: text, evidenceSchemaVersion: text, samplingPlanId: text, samplingPlanVersion: text, pointId: text, evidenceHash: text, solarHash: text, parameterHash: text, hash: text
    }),
    assessedAt: instant, evaluationRanges: z.array(range), astronomicalRanges: z.array(range), sunsetTimes: z.array(instant), state,
    overall: z.strictObject({
        score: nullable, level: level.nullable(), coverageFraction: num, meanScoreLowerBound: num, colouredAreaMinutes: num, activeMinutes: num,
        persistenceFactor: num, extent, peakRelation: z.enum(['no-colour', 'sustained', 'local-or-brief', 'unknown'])
    }),
    peak: peak.extend({
        frameId: text, at: instant, level, frameScore: nullable
    }).nullable(), sequence: z.array(frame), windows: z.array(SunsetWindowSchema),
    selection: z.strictObject({
        state: z.enum(['available', 'nearby', 'no-opportunity', 'unknown', 'blocked', 'past']), windowIds: texts, waitingWindowIds: texts, activeWindowIds: texts, recordWindowIds: texts
    }),
    weatherSupport: z.array(z.strictObject({
        id: text, evidenceId: text, sourceId: text, model: text, provider: text, dataset: text, upstreamLineage: texts, fetchedAt: instant, checkedAt: instant,
        derivation: EvidenceSeriesSchema.shape.derivation, attributionUrl: text, issuedAt: instant.nullable(), runIdentity: text, pointId: text, field: text, pressureHpa: nullable, unit: text,
        value: nullable, state: text, grid: EvidenceSeriesSchema.shape.grid, validTime: instant, validRange: range.nullable(), supportRange: range, nativeStepSeconds: nullable, outputStepSeconds: nullable
    })),
    columnSupport: z.array(z.strictObject({
        id: text, pointId: text, cloudFamily: text.nullable(), aerosolFamily: text.nullable(), weatherSupportIds: texts
    })),
    evidenceIds: texts, coverage: WeatherEvidenceSchema.shape.actualCoverage,
    dataStates: z.strictObject({
        failures: WeatherEvidenceSchema.shape.failures, comparisons: WeatherEvidenceSchema.shape.comparisons, staleEvidenceIds: texts, unresolvedEvidenceIds: texts,
        missingSamples: z.array(z.strictObject({
            evidenceId: text, pointId: text, field: text, pressureHpa: nullable, validTime: instant, validRange: range.nullable(), reasonCode: text.nullable()
        }))
    }),
    risks: z.array(RiskNoteSchema), unknowns: texts, reasons: texts, approximations: z.array(z.strictObject({
        id: text, description: text, referenceIds: texts
    })),
    references: z.array(z.strictObject({
        id: text, url: text, use: text
    })),
});
