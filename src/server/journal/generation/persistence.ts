import 'server-only';
import { JournalAnalysisSchema, JOURNAL_PROMPT_VERSION, type JournalAnalysis, type JournalGenerationAudit } from './contracts';
import type { JournalGenerationInput } from './service';
import { knowledgeReferences } from './knowledge';
import { DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS, EVIDENCE_PHOTOGRAPHY_MODEL_VERSION, type PhotographyGoal } from '../../../domain/photography/evidence-types';
import { PHOTOGRAPHY_GOALS } from '../../../domain/photography/evidence-opportunities';
import { DEFAULT_PHYSICAL_SUNSET_PARAMETERS } from '../../../domain/photography/sunset-physics/parameters';
import { PHYSICAL_SUNSET_MODEL_VERSION } from '../../../domain/photography/sunset-physics/types';
import { DEFAULT_FUSION_PARAMETERS } from '../../../domain/photography/fusion';
import { weatherEvidenceId } from '../../cache/evidence-key';
import { digest, fail, parsePublic } from '../store/contracts';
import type { AnalysisStorageCodec } from '../store/artifacts';
import { ComputationInputsSchema, type ComputationInputs } from '../store/reuse';

const reference = Object.freeze({$journalWeather:'external-weather-v1'});
export function restoreJournalAnalysis(audit: JournalGenerationAudit, models: JournalAnalysis['models']): JournalAnalysis {
  const {evidenceIdentity: _identity, storedEvidenceId: _stored, failure: _failure, recovery: _recovery, ...raw} = audit;
  return parsePublic(JournalAnalysisSchema,{...raw,schemaVersion:'journal-analysis-v1',models});
}
/** The one registered production codec only removes the proven duplicate weather. */
export const journalAnalysisStorageCodec: AnalysisStorageCodec<JournalAnalysis> = {
  id:'journal-analysis-external-weather-v1',
  encode(analysis,weather) {
    if (digest(analysis.models.evidence) !== digest(weather)) fail('INVALID_PUBLIC_PAYLOAD');
    return {...analysis,models:{...analysis.models,evidence:reference}};
  },
  decode(stored,weather) {
    const value = stored as {models?:{evidence?:unknown}};
    if (!value || typeof value !== 'object' || !value.models || digest(value.models.evidence) !== digest(reference)) fail('INVALID_PUBLIC_PAYLOAD');
    return parsePublic(JournalAnalysisSchema,{...value,models:{...value.models,evidence:weather}});
  },
};
/** Trusted preparation inputs, with complete effective defaults, excluding only now.
 * Pass parameters from the exact normal preparation invocation, not version labels.
 * Knowledge selection is the same public selection used by that preparation. */
export function journalComputationInputs(input: Pick<JournalGenerationInput,'evidence'|'solar'|'pointId'|'configVersion'|'photographyParameters'|'sunsetParameters'|'fusionParameters'>,
  knowledge: JournalAnalysis['knowledge'], goals: PhotographyGoal[] = Object.keys(PHOTOGRAPHY_GOALS) as PhotographyGoal[]): ComputationInputs {
  return parsePublic(ComputationInputsSchema,{
    weatherContentIdentity:weatherEvidenceId(input.evidence),solar:input.solar,observerPointId:input.pointId,goals:[...new Set(goals)].sort(),
    models:{photography:EVIDENCE_PHOTOGRAPHY_MODEL_VERSION,sunset:PHYSICAL_SUNSET_MODEL_VERSION},
    parameters:{photography:structuredClone(input.photographyParameters ?? DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS),sunset:structuredClone(input.sunsetParameters ?? DEFAULT_PHYSICAL_SUNSET_PARAMETERS),fusion:structuredClone(input.fusionParameters ?? DEFAULT_FUSION_PARAMETERS)},
    promptVersion:JOURNAL_PROMPT_VERSION,siteConfigVersion:input.configVersion,knowledgeReferences:knowledgeReferences(knowledge),knowledgeContentDigest:digest(knowledge),
  });
}
