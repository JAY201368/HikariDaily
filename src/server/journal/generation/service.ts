import 'server-only';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { WeatherEvidenceSchema, type WeatherEvidence } from '../../../domain/schemas/evidence';
import { SolarEventsSchema } from '../../../domain/schemas';
import type { SolarEvents } from '../../../domain/types';
import { analyzeEvidencePhotography } from '../../../domain/photography/evidence-analysis';
import { assessPhysicalSunset } from '../../../domain/photography/sunset-physics';
import type { EvidencePhotographyParameters } from '../../../domain/photography/evidence-types';
import type { PhysicalSunsetParameters } from '../../../domain/photography/sunset-physics/types';
import { DEFAULT_FUSION_PARAMETERS, projectFusedWindows, type FusionParameters, type FusionResult } from '../../../domain/photography/fusion';
import { type callSiteModel } from '../model';
import type { GenerationVersions } from '../store/contracts';
import { diagnosticIssues } from '../store/diagnostics';
import { factsFor, sectionPlan } from '../../../content/journal';
import { JournalProjectionSchema, ModelArtifactSchema, JOURNAL_PROMPT_VERSION, type ModelArtifact, type GenerationFailure, type KnowledgeSelection } from './contracts';
import { knowledgeReferences, type KnowledgeGateway, type KnowledgeUnavailable } from './knowledge';
import type { JournalV2ModelProfile } from './v2/engine';

export type JournalGenerationInput = {
    evidence: WeatherEvidence;
    solar: SolarEvents;
    now: string;
    pointId: string;
    configVersion: number;
    requestId: string;
    signal?: AbortSignal;
    photographyParameters?: EvidencePhotographyParameters;
    sunsetParameters?: PhysicalSunsetParameters;
    fusionParameters?: FusionParameters;
    authorize?: (client: PoolClient) => Promise<void>;
};
export type GenerationDependencies = {
    callModel?: typeof callSiteModel;
    modelProfile?: JournalV2ModelProfile;
    resolveModelProfile?: (version: number) => Promise<JournalV2ModelProfile>;
    checkConfig?: (version: number) => Promise<void>;
    knowledge?: KnowledgeGateway;
    clock?: () => number;
};
export class JournalGenerationError extends Error {
    constructor(readonly code: GenerationFailure, readonly knowledgeFailure?: KnowledgeUnavailable) {
        super(code);
        this.name = 'JournalGenerationError';
    }
}

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const knowledgeVersion = (k: KnowledgeSelection[]) => `knowledge:${hash(knowledgeReferences(k).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))))}`;
export function prepareJournalModels(input: Pick<JournalGenerationInput, 'evidence' | 'solar' | 'now' | 'pointId' | 'photographyParameters' | 'sunsetParameters'>): ModelArtifact {
    const evidence = WeatherEvidenceSchema.parse(input.evidence), solar = SolarEventsSchema.parse(input.solar);
    if (!Number.isFinite(Date.parse(input.now)))
        throw new JournalGenerationError('invalid-input');
    const args = {
        evidence, solar, now: input.now, pointId: input.pointId
    };
    return ModelArtifactSchema.parse({
        schemaVersion: 'journal-model-artifact-v1', evidence, solar,
        photography: analyzeEvidencePhotography({
            ...args, parameters: input.photographyParameters
        }), sunset: assessPhysicalSunset({
            ...args, parameters: input.sunsetParameters
        })
    });
}
export function generationVersions(models: ModelArtifact, configVersion: number, knowledge: KnowledgeSelection[], fusionParameters: FusionParameters = {
    ...DEFAULT_FUSION_PARAMETERS
}): GenerationVersions {
    return {
        evidence: models.evidence.schemaVersion, models: {
            photography: models.photography.modelVersion, sunset: models.sunset.modelVersion
        },
        parameters: {
            photography: models.photography.parameterVersion, sunset: models.sunset.parameterVersion
        }, fusion: fusionParameters.version,
        knowledge: knowledgeVersion(knowledge), prompt: JOURNAL_PROMPT_VERSION, siteConfig: configVersion, knowledgeReferences: knowledgeReferences(knowledge)
    };
}
export function diagnoseJournalIssues(issues: readonly string[], models: ModelArtifact, knowledge: KnowledgeSelection[]) {
    return diagnosticIssues(issues, new Set([
        ...factsFor(models).map(fact => fact.id), ...sectionPlan(models).map(section => section.id),
        ...knowledge.map(entry => entry.key),
    ]));
}

export function projectJournalModels(models: ModelArtifact, fusion: FusionResult) {
    return JournalProjectionSchema.parse({
        schemaVersion: 'journal-projection-v1', target: models.evidence.target, asOf: models.photography.assessedAt, evidenceId: models.evidence.id,
        windows: projectFusedWindows(models.photography, fusion), mainWindowIds: fusion.mainWindowIds, waitingWindowIds: fusion.waitingWindowIds, recordWindowIds: fusion.recordWindowIds, eligibility: models.photography.eligibility,
        sunset: {
            state: models.sunset.state, evaluationRanges: models.sunset.evaluationRanges, windows: models.sunset.windows, selection: models.sunset.selection
        },
        risks: models.photography.risks, unknowns: [...new Set([...models.photography.unknowns, ...models.sunset.unknowns])]
    });
}
