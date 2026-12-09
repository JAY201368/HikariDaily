/**
 * 文件作用：定义旧版日刊正文的归档模式，供历史备份与恢复流程读取。
 *
 * 模块调用关系：
 * - 上游调用方：generation/store 注册归档正文模式。
 * - 下游依赖：generation/model-schemas 校验摄影分析片段，shared/journal-read 与 domain/schemas、domain/workspace/knowledge 定义旧版结构所需的字段。
 */
import 'server-only';
import { z } from 'zod';
import { GenreSchema, InstantSchema, RiskNoteSchema, SourceTargetSchema, TimeRangeSchema } from '../../../domain/schemas';
import { knowledgeChunkSchema, knowledgeSourceSchema } from '../../../domain/workspace/knowledge';
import { PublicFusionSchema } from '../../../shared/journal-read';
import { EvidenceOpportunitySchema, EvidenceWindowSchema, PhotographyAnalysisSchema, PhysicalSunsetSchema, SunsetWindowSchema } from './model-schemas';

const text = z.string().min(1), ids = z.array(text), range = TimeRangeSchema;
const copy = z.strictObject({ id: text, short: text.max(1200), full: text.max(5000), factIds: ids, knowledgeKeys: ids });
/** Deployed V1 editions remain valid backup records after the public cutover. */
export const ArchivalJournalContentSchema = z.strictObject({
  schemaVersion: z.literal('journal-content-v1'), mode: z.enum(['ai', 'foundation']), target: SourceTargetSchema, asOf: InstantSchema, evidenceId: text,
  fusion: PublicFusionSchema, headline: copy, lead: copy, light: copy, lightSequence: PhotographyAnalysisSchema.shape.components,
  genres: z.array(z.strictObject({
    genre: GenreSchema, state: PhotographyAnalysisSchema.shape.genres.shape.landscape, advice: copy,
    goals: z.array(z.strictObject({ goal: EvidenceOpportunitySchema.shape.goal, copy, opportunities: z.array(EvidenceOpportunitySchema), windowIds: ids })),
    manual: z.strictObject({ timing: copy, light: copy, composition: copy, operation: copy, film: copy, alternative: copy }),
  })).length(3),
  timeline: z.strictObject({ introduction: copy, windows: z.array(EvidenceWindowSchema), mainWindowIds: ids, waitingWindowIds: ids, recordWindowIds: ids }),
  sunset: z.strictObject({ copy, state: PhysicalSunsetSchema.shape.state, overall: PhysicalSunsetSchema.shape.overall, peak: PhysicalSunsetSchema.shape.peak, evaluationRanges: z.array(range), windows: z.array(SunsetWindowSchema), selection: PhysicalSunsetSchema.shape.selection, fusedPhysicalLevel: z.number().nullable() }),
  facts: z.array(z.strictObject({ id: text, kind: z.enum(['forecast', 'calculation', 'inference', 'data-state']), text, evidenceIds: ids, range: range.nullable() })),
  risks: z.array(RiskNoteSchema), unknowns: ids,
  sources: z.array(z.strictObject({ id: text, provider: text, dataset: text, model: text, attributionUrl: text, issuedAt: InstantSchema.nullable(), fetchedAt: InstantSchema })),
  knowledge: z.array(z.strictObject({ key: text, entry: knowledgeChunkSchema.extend({ source: knowledgeSourceSchema }), genre: GenreSchema, opportunityIds: ids, windowIds: ids })),
  knowledgeCoverage: z.enum(['available', 'empty', 'unavailable']),
});
