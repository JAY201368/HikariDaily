/**
 * 文件作用：从天气证据计算摄影条件和晚霞物理分析，生成版本标识，并投影可在读版时更新的拍摄结果。
 *
 * 模块调用关系：
 * - 上游调用方：generation/store、简报和摄影能力服务、读版器、调度器与 runtime/preparation。
 * - 下游依赖：domain/photography 的 evidence-analysis、sunset-physics 和 fusion 计算与投影结果，generation/contracts 校验分析产物，generation/knowledge 提供知识引用。
 */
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

import { JournalProjectionSchema, ModelArtifactSchema, JOURNAL_PROMPT_VERSION, type ModelArtifact, type GenerationFailure, type KnowledgeSelection } from './contracts';
import { knowledgeReferences, type KnowledgeGateway, type KnowledgeUnavailable } from './knowledge';
import type { JournalV3Options } from './v3';
type ModelProfile = JournalV3Options['model'];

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
    modelProfile?: ModelProfile;
    resolveModelProfile?: (version: number) => Promise<ModelProfile>;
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
        ...models.photography.windows.map(window => window.id),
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
