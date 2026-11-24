import { z } from 'zod';
import { EditionSlotSchema } from './journal-schedule';
export { EditionSlotSchema, type JournalEditionSlot } from './journal-schedule';
import { BriefingSchema, GenreSchema, InstantSchema, LocationSchema, RiskNoteSchema, SolarEventsSchema, SourceTargetSchema, TimeRangeSchema } from '../domain/schemas';
import { EvidenceSeriesSchema, WeatherEvidenceSchema } from '../domain/schemas/evidence';
import { knowledgeChunkSchema, knowledgeSourceSchema } from '../domain/workspace/knowledge';
import { FusionParametersSchema } from '../domain/photography/fusion';
// These model schemas are pure. Do not import generation/contracts here: its
// persistence identities use node:crypto, which must stay outside the browser.
import { EvidenceOpportunitySchema, EvidenceWindowSchema, PhotographyAnalysisSchema, PhysicalSunsetSchema, SunsetWindowSchema } from '../server/journal/generation/model-schemas';

const text = z.string().min(1), ids = z.array(text), range = TimeRangeSchema;
const copy = z.strictObject({ id: text, short: text.max(1200), full: text.max(5000), factIds: ids, knowledgeKeys: ids });
const fusion = z.strictObject({
  schemaVersion: z.literal('journal-fusion-v1'), parameters: FusionParametersSchema,
  opportunities: z.array(z.strictObject({ id: text, modelLevel: z.number(), aiPhysicalLevel: z.number().nullable(), aiImageLevel: z.number(), physicalScore: z.number(), imageScore: z.number(), rankingScore: z.number(), reason: z.string(), evidenceIds: ids, knowledgeKeys: ids })),
  sunset: z.strictObject({ modelLevel: z.number().nullable(), aiLevel: z.number().nullable(), physicalScore: z.number().nullable(), reason: z.string(), evidenceIds: ids, knowledgeKeys: ids }),
  mainWindowIds: ids, waitingWindowIds: ids, recordWindowIds: ids,
  windowSelectionVersion: z.literal('journal-window-selection-v1').optional(),
  windowDecisions: z.array(z.strictObject({ windowId: text, preferred: z.boolean(), reason: z.string() })).optional(),
});
/** Explicit browser-safe serialization of the public content, excluding audits. */
export const PublicJournalContentSchema = z.strictObject({
  schemaVersion: z.literal('journal-content-v1'), mode: z.enum(['ai', 'foundation']), target: SourceTargetSchema, asOf: InstantSchema, evidenceId: text,
  fusion, headline: copy, lead: copy, light: copy, lightSequence: PhotographyAnalysisSchema.shape.components,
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
export const PublicJournalProjectionSchema = z.strictObject({
  schemaVersion: z.literal('journal-projection-v1'), target: SourceTargetSchema, asOf: InstantSchema, evidenceId: text,
  windows: z.array(EvidenceWindowSchema), mainWindowIds: ids, waitingWindowIds: ids, recordWindowIds: ids,
  eligibility: PhotographyAnalysisSchema.shape.eligibility, risks: z.array(RiskNoteSchema), unknowns: ids,
  sunset: z.strictObject({ state: PhysicalSunsetSchema.shape.state, evaluationRanges: z.array(range), windows: z.array(SunsetWindowSchema), selection: PhysicalSunsetSchema.shape.selection }),
});
export const SharedJournalModelDetailsSchema = z.strictObject({
  photography: PhotographyAnalysisSchema.pick({ schemaVersion: true, modelVersion: true, parameterVersion: true, inputHash: true, assessedAt: true, state: true, reasons: true, unknowns: true, approximations: true }),
  sunset: PhysicalSunsetSchema.pick({ schemaVersion: true, modelVersion: true, methodVersion: true, parameterVersion: true, input: true, parameters: true, assessedAt: true, reasons: true, unknowns: true, approximations: true, references: true }).extend({
    sequence: z.array(PhysicalSunsetSchema.shape.sequence.element.omit({ directions: true }).extend({
      directions: z.array(PhysicalSunsetSchema.shape.sequence.element.shape.directions.element.omit({ cells: true })),
    })),
  }),
});
const recordedEdition = z.strictObject({ id: text, edition: z.number().int().positive(), slot: EditionSlotSchema, contentGeneratedAt: InstantSchema, publishedAt: InstantSchema });
export const SharedJournalReadSchema = z.strictObject({
  schemaVersion: z.literal('shared-journal-read-v1'),
  status: z.enum(['published', 'preparing', 'foundation', 'updating', 'storage-unavailable']), backgroundUpdating: z.boolean(),
  location: LocationSchema, localDate: SourceTargetSchema.shape.localDate, projectedAt: InstantSchema,
  body: PublicJournalContentSchema.nullable(), projection: PublicJournalProjectionSchema.nullable(), modelDetails: SharedJournalModelDetailsSchema.nullable(),
  edition: recordedEdition.extend({ digest: text, evidenceId: text }).nullable(), recordedEdition: recordedEdition.nullable(),
  latest: z.strictObject({ evidenceId: text, checkSequence: z.number().int().nonnegative(), weatherCheckedAt: InstantSchema }).nullable(),
  contentGeneratedAt: InstantSchema.nullable(), weatherCheckedAt: InstantSchema.nullable(), invalidationReasons: ids,
  // Only the observer's original series are public here; retain actual ranges,
  // cadence and source clocks. Full spatial evidence and execution stay private.
  observer: z.strictObject({ pointId: text, series: z.array(EvidenceSeriesSchema), comparisons: WeatherEvidenceSchema.shape.comparisons, failures: WeatherEvidenceSchema.shape.failures, solar: SolarEventsSchema }).nullable(),
}).superRefine((view, ctx) => {
  if (view.status === 'storage-unavailable' ? view.body !== null || view.projection !== null || view.observer !== null || view.modelDetails !== null : !view.body || !view.projection || !view.observer || !view.modelDetails)
    ctx.addIssue({ code: 'custom', message: '读取状态与公共内容不一致' });
  if (view.status === 'storage-unavailable' && view.backgroundUpdating) ctx.addIssue({ code: 'custom', message: '存储不可用时无法声明后台工作状态' });
  if ((view.status === 'published') !== (view.edition !== null)) ctx.addIssue({ code: 'custom', message: '仅有效发布期可关联正文' });
  if (view.edition && view.contentGeneratedAt !== view.edition.contentGeneratedAt) ctx.addIssue({ code: 'custom', message: '正文时间必须来自有效期次' });
  for (const value of [view.body, view.projection]) if (value && (value.target.locationId !== view.location.id || value.target.localDate !== view.localDate || value.target.latitude !== view.location.latitude || value.target.longitude !== view.location.longitude))
    ctx.addIssue({ code: 'custom', message: '共享内容地点或日期不匹配' });
  if (view.body && view.projection && (view.body.evidenceId !== view.projection.evidenceId || JSON.stringify(view.body.timeline.windows) !== JSON.stringify(view.projection.windows)))
    ctx.addIssue({ code: 'custom', message: '正文与窗口投影必须属于同一读取快照' });
  if (view.body && view.projection) {
    for (const key of ['mainWindowIds', 'waitingWindowIds', 'recordWindowIds'] as const) if (JSON.stringify(view.body.timeline[key]) !== JSON.stringify(view.projection[key]) || JSON.stringify(view.body.fusion[key]) !== JSON.stringify(view.projection[key]))
      ctx.addIssue({ code: 'custom', message: '正文、融合与投影必须使用同一时段选择' });
    if (JSON.stringify(view.body.sunset.windows) !== JSON.stringify(view.projection.sunset.windows) || JSON.stringify(view.body.risks) !== JSON.stringify(view.projection.risks))
      ctx.addIssue({ code: 'custom', message: '正文与投影的晚霞窗口或风险不一致' });
  }

});
export type SharedJournalRead = z.infer<typeof SharedJournalReadSchema>;
export const BriefingEnvelopeSchema = z.strictObject({
  data: BriefingSchema.nullable(), error: z.strictObject({ code: text, message: text }).nullable(), journal: SharedJournalReadSchema.optional(),
}).superRefine((envelope, ctx) => {
  const { data, journal } = envelope;
  if (data && journal && (data.location.id !== journal.location.id || data.localDate !== journal.localDate || Date.parse(data.generatedAt) !== Date.parse(journal.projectedAt)))
    ctx.addIssue({ code: 'custom', message: '兼容数据与共享期次必须原子读取' });
});
