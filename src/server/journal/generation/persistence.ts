/**
 * 文件作用：持久化并还原日刊分析的证据引用，读取已发布版本的原始分析并重建复用计算输入。
 *
 * 模块调用关系：
 * - 上游调用方：generation/store、journal/reader 和 journal/scheduler。
 * - 下游依赖：generation/contracts 校验分析，journal/store 的 artifacts、reuse 和 runtime 定义存储与复用输入，cache/evidence-key 为天气内容计算标识。
 */
import 'server-only';
import { JournalAnalysisSchema, JournalContentSchema, JOURNAL_PROMPT_VERSION, type JournalAnalysis, type JournalContent, type JournalGenerationAudit } from './contracts';
import type { GenerationStore } from './store';
import type { JournalGenerationInput } from './service';
import { knowledgeReferences } from './knowledge';
import { DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS, EVIDENCE_PHOTOGRAPHY_MODEL_VERSION, type PhotographyGoal } from '../../../domain/photography/evidence-types';
import { PHOTOGRAPHY_GOALS } from '../../../domain/photography/evidence-opportunities';
import { DEFAULT_PHYSICAL_SUNSET_PARAMETERS } from '../../../domain/photography/sunset-physics/parameters';
import { PHYSICAL_SUNSET_MODEL_VERSION } from '../../../domain/photography/sunset-physics/types';
import { DEFAULT_FUSION_PARAMETERS } from '../../../domain/photography/fusion';
import { weatherEvidenceId } from '../../cache/evidence-key';
import { digest, fail, parsePublic, JournalStoreError } from '../store/contracts';
import type { AnalysisStorageCodec } from '../store/artifacts';
import { ComputationInputsSchema, type ComputationInputs } from '../store/reuse';
import { computationInputs } from '../store/runtime';


const reference = Object.freeze({$journalWeather:'external-weather-v1'});
export function restoreJournalAnalysis(audit: JournalGenerationAudit, models: JournalAnalysis['models']): JournalAnalysis {
  const raw = Object.fromEntries(Object.entries(audit).filter(([key]) => Object.hasOwn(JournalAnalysisSchema.shape, key)));
  return parsePublic(JournalAnalysisSchema,{...raw,schemaVersion:'journal-analysis-v1',models});
}
/** Reuse always starts with the generator's assertion and reference namespace. */
export async function readPublishedOriginal(store: GenerationStore, edition: {
  evidenceId: string;
  generationAnalysisDigest: string | null;
  payload: {body: JournalContent};
}) {
  if (!edition.generationAnalysisDigest) return null;
  const record = await store.getGenerationAnalysis(edition.generationAnalysisDigest).catch(error => {
    if (error instanceof JournalStoreError && ['INVALID_PUBLIC_PAYLOAD', 'PUBLISH_CONFLICT'].includes(error.code))
      return null;
    throw error;
  });
  if (!record || record.evidenceId !== edition.evidenceId || record.analysis.failure ||
      !record.analysis.v3Audit) return null;
  let evidenceId = edition.evidenceId, body = edition.payload.body;
  if (record.analysis.handoff) {
    const reference = record.analysis.handoff.source;
    const original = await store.candidateSource(reference.jobId,reference.fence);
    if (!('candidate' in original) || digest(original.candidate.source) !== digest(reference)) return null;
    evidenceId = reference.evidenceId;
    body = original.candidate.payload.body;
  }
  if (!JournalContentSchema.safeParse(body).success) return null;
  const [stored, inputs] = await Promise.all([store.getEvidence(evidenceId),computationInputs(store,evidenceId)]);
  if (!stored || !inputs ||
      record.analysis.storedEvidenceId !== evidenceId || record.analysis.v3Audit.plan.evidenceId !== evidenceId ||
      record.analysis.v3Audit.plan.configVersion !== inputs.siteConfigVersion ||
      record.analysis.v3Audit.plan.knowledgeDigest !== digest(stored.analysis.knowledge) ||
      digest(record.analysis.evidenceIdentity) !== digest({
        weatherId: stored.weather.id, photographyInputHash: stored.analysis.models.photography.inputHash,
        sunsetInputHash: stored.analysis.models.sunset.input.hash,
      }) ||
      digest(record.analysis.knowledgeSnapshot ?? null) !== digest(stored.analysis.knowledgeSnapshot ?? null) ||
      digest(record.analysis.knowledge) !== digest(stored.analysis.knowledge))
    return null;
  return {body,analysis:restoreJournalAnalysis(record.analysis,stored.analysis.models),inputs};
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
    // materializeEvidence validates the reconstructed analysis with the registered
    // strict schema immediately after decoding, including the restored weather.
    return {...value,models:{...value.models,evidence:weather}};
  },
};
type RecipeInput = Pick<JournalGenerationInput,'solar'|'pointId'|'photographyParameters'|'sunsetParameters'|'fusionParameters'>;

/** A recipe comparison needs no weather digest or knowledge lookup. */
export function journalRecipe(input: RecipeInput, goals: PhotographyGoal[] = Object.keys(PHOTOGRAPHY_GOALS) as PhotographyGoal[]) {
  return {
    solar:input.solar,observerPointId:input.pointId,goals:[...new Set(goals)].sort(),
    models:{photography:EVIDENCE_PHOTOGRAPHY_MODEL_VERSION,sunset:PHYSICAL_SUNSET_MODEL_VERSION},
    parameters:{photography:structuredClone(input.photographyParameters ?? DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS),sunset:structuredClone(input.sunsetParameters ?? DEFAULT_PHYSICAL_SUNSET_PARAMETERS),fusion:structuredClone(input.fusionParameters ?? DEFAULT_FUSION_PARAMETERS)},
  };
}
/** Trusted preparation inputs, with complete effective defaults, excluding only now.
 * Pass parameters from the exact normal preparation invocation, not version labels.
 * Knowledge selection is the same public selection used by that preparation. */
export function journalComputationInputs(input: RecipeInput & Pick<JournalGenerationInput,'evidence'|'configVersion'>,
  knowledge: JournalAnalysis['knowledge'], goals?: PhotographyGoal[]): ComputationInputs {
  return parsePublic(ComputationInputsSchema,{
    ...journalRecipe(input, goals), weatherContentIdentity:weatherEvidenceId(input.evidence),
    promptVersion:JOURNAL_PROMPT_VERSION,siteConfigVersion:input.configVersion,knowledgeReferences:knowledgeReferences(knowledge),knowledgeContentDigest:digest(knowledge),
  });
}
