/**
 * 文件作用：定义服务端和浏览器共用的公开日刊响应，校验天气、正文、刊期与读取状态的一致性，并提供可读快照的类型守卫。
 *
 * 模块调用关系：
 * - 上游调用方：server/briefing-service、日刊生成及 workspace 建议模块构建或验证响应。briefing-client、daily-journal 和 shooting-planner 消费快照。
 * - 下游依赖：journal-editorial、journal-schedule 与 domain 的模式、天气证据、知识、时间和融合模块提供字段定义，server/journal/generation/model-schemas 提供可在浏览器使用的纯模型模式。
 */

import { z } from 'zod';
import { JournalEditorialSchema } from './journal-editorial';
import { EditionSlotSchema } from './journal-schedule';
export { EditionSlotSchema, type JournalEditionSlot } from './journal-schedule';
import { GenreSchema, HourSchema, InstantSchema, InterpretationSchema, LocationSchema, NotesSchema, RiskNoteSchema, SolarEventsSchema, SourceSchema, SourceTargetSchema, TimeRangeSchema } from '../domain/schemas';
import { EvidenceSeriesSchema, WeatherEvidenceSchema } from '../domain/schemas/evidence';
import { knowledgeChunkSchema, knowledgeSourceSchema } from '../domain/workspace/knowledge';
import { createDayHours, shanghaiDayBounds } from '../domain/time';
import { FusionParametersSchema } from '../domain/photography/fusion';
// These model schemas are pure. Do not import generation/contracts here: its
// persistence identities use node:crypto, which must stay outside the browser.
import { EvidenceOpportunitySchema, EvidenceWindowSchema, PhotographyAnalysisSchema, PhysicalSunsetSchema, SunsetWindowSchema } from '../server/journal/generation/model-schemas';

const text = z.string().min(1), ids = z.array(text), range = TimeRangeSchema;
export const PublicFusionSchema = z.strictObject({
  schemaVersion: z.literal('journal-fusion-v1'), parameters: FusionParametersSchema,
  opportunities: z.array(z.strictObject({ id: text, modelLevel: z.number(), aiPhysicalLevel: z.number().nullable(), aiImageLevel: z.number(), physicalScore: z.number(), imageScore: z.number(), rankingScore: z.number(), reason: z.string(), evidenceIds: ids, knowledgeKeys: ids })),
  sunset: z.strictObject({ modelLevel: z.number().nullable(), aiLevel: z.number().nullable(), physicalScore: z.number().nullable(), reason: z.string(), evidenceIds: ids, knowledgeKeys: ids }),
  mainWindowIds: ids, waitingWindowIds: ids, recordWindowIds: ids,
  windowSelectionVersion: z.literal('journal-window-selection-v1').optional(),
  windowDecisions: z.array(z.strictObject({ windowId: text, preferred: z.boolean(), reason: z.string() })).optional(),
});
/** Explicit browser-safe serialization of the public content, excluding audits. */
export const PublicJournalContentSchema = z.strictObject({
  schemaVersion: z.literal('journal-content-v2'), mode: z.enum(['ai', 'data-only']), target: SourceTargetSchema, asOf: InstantSchema, evidenceId: text,
  fusion: PublicFusionSchema, editorial: JournalEditorialSchema.nullable(), lightSequence: PhotographyAnalysisSchema.shape.components,
  genres: z.array(z.strictObject({
    genre: GenreSchema, state: PhotographyAnalysisSchema.shape.genres.shape.landscape,
    goals: z.array(z.strictObject({ goal: EvidenceOpportunitySchema.shape.goal, opportunities: z.array(EvidenceOpportunitySchema), windowIds: ids })),
  })).length(3),
  timeline: z.strictObject({ windows: z.array(EvidenceWindowSchema), mainWindowIds: ids, waitingWindowIds: ids, recordWindowIds: ids }),
  sunset: z.strictObject({ state: PhysicalSunsetSchema.shape.state, overall: PhysicalSunsetSchema.shape.overall, peak: PhysicalSunsetSchema.shape.peak, evaluationRanges: z.array(range), windows: z.array(SunsetWindowSchema), selection: PhysicalSunsetSchema.shape.selection, fusedPhysicalLevel: z.number().nullable() }),
  risks: z.array(RiskNoteSchema), unknowns: ids,
  sources: z.array(z.strictObject({ id: text, provider: text, dataset: text, model: text, attributionUrl: text, issuedAt: InstantSchema.nullable(), fetchedAt: InstantSchema })),
  knowledge: z.array(z.strictObject({ key: text, entry: knowledgeChunkSchema.extend({ source: knowledgeSourceSchema }), genre: GenreSchema, opportunityIds: ids, windowIds: ids })),
  knowledgeCoverage: z.enum(['available', 'empty', 'unavailable']),
}).refine(body => (body.mode === 'ai') === (body.editorial !== null), 'mode 与 editorial 不一致')
  .refine(body => new Set(body.genres.map(item => item.genre)).size === 3, '题材重复');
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
export const JournalWeatherSchema = z.strictObject({
  state: z.enum(['ready', 'partial', 'stale', 'unavailable']),
  hours: z.array(HourSchema).length(24),
  sources: z.array(SourceSchema),
  interpretation: InterpretationSchema.pick({ weatherLine: true, periods: true, hours: true, risks: true, genres: true, dataNote: true }),
  warnings: NotesSchema,
});
export type JournalWeather = z.infer<typeof JournalWeatherSchema>;

const recordedEdition = z.strictObject({ id: text, edition: z.number().int().positive(), slot: EditionSlotSchema, contentGeneratedAt: InstantSchema, publishedAt: InstantSchema });
export const SharedJournalReadSchema = z.strictObject({
  schemaVersion: z.literal('shared-journal-read-v2'),
  status: z.enum(['published', 'preparing', 'data-only', 'updating', 'storage-unavailable']), backgroundUpdating: z.boolean(), editorialDisabled: z.literal(true).optional(), weatherOnly: z.literal(true).optional(),
  location: LocationSchema, localDate: SourceTargetSchema.shape.localDate, projectedAt: InstantSchema,
  body: PublicJournalContentSchema.nullable(), projection: PublicJournalProjectionSchema.nullable(), modelDetails: SharedJournalModelDetailsSchema.nullable(),
  weather: JournalWeatherSchema.nullable(),
  edition: recordedEdition.extend({ digest: text, evidenceId: text }).nullable(), recordedEdition: recordedEdition.nullable(),
  latest: z.strictObject({ evidenceId: text, checkSequence: z.number().int().nonnegative(), weatherCheckedAt: InstantSchema }).nullable(),
  contentGeneratedAt: InstantSchema.nullable(), weatherCheckedAt: InstantSchema.nullable(), invalidationReasons: ids,
  // Only the observer's original series are public here; retain actual ranges,
  // cadence and source clocks. Full spatial evidence and execution stay private.
  observer: z.strictObject({ pointId: text, series: z.array(EvidenceSeriesSchema), comparisons: WeatherEvidenceSchema.shape.comparisons, failures: WeatherEvidenceSchema.shape.failures, solar: SolarEventsSchema }).nullable(),
}).superRefine((view, ctx) => {
  const detail = [view.body, view.projection, view.observer, view.modelDetails, view.weather];
  if (view.status === 'storage-unavailable' ? detail.some(Boolean) : detail.some(value => value === null))
    ctx.addIssue({ code: 'custom', message: '读取状态与公共内容不一致' });
  if (view.weather && SourceTargetSchema.shape.localDate.safeParse(view.localDate).success) {
    const expected = createDayHours(view.localDate);
    const validHours = view.weather.hours.every((hour, index) => expected[index] &&
      Date.parse(hour.start) === Date.parse(expected[index].start) && Date.parse(hour.end) === Date.parse(expected[index].end));
    if (!validHours) ctx.addIssue({ code: 'custom', message: '天气必须覆盖目标北京时间日期的 24 个连续小时', path: ['weather', 'hours'] });
    const hasValues = view.weather.hours.some(hour => [...Object.values(hour.weather), ...Object.values(hour.air)].some(metric => metric.value !== null));
    if (hasValues === (view.weather.state === 'unavailable'))
      ctx.addIssue({ code: 'custom', message: '天气状态与逐时数据不一致', path: ['weather', 'state'] });
    const upcomingStale = view.weather.hours.some(hour => Date.parse(hour.end) > Date.parse(view.projectedAt) &&
      [...Object.values(hour.weather), ...Object.values(hour.air)].some(metric => metric.state === 'stale'));
    if (upcomingStale && view.weather.state !== 'stale' ||
      view.weather.state === 'ready' && view.weather.sources.some(source => source.status === 'failed' || source.status === 'disabled'))
      ctx.addIssue({ code: 'custom', message: '天气状态必须反映旧预报或来源故障', path: ['weather', 'state'] });
  }
  if (view.observer && SourceTargetSchema.shape.localDate.safeParse(view.localDate).success) {
    const { start, end } = shanghaiDayBounds(view.localDate);
    const belongs = (event: string | { start: string; end: string }) => {
      if (typeof event !== 'string') return Date.parse(event.start) < end && Date.parse(event.end) > start;
      const time = Date.parse(event);
      return time >= start && time < end;
    };
    const { solar } = view.observer;
    for (const key of ['sunrise', 'sunset', 'morningBlue', 'morningGolden', 'eveningGolden', 'eveningBlue'] as const) {
      const event = solar[key];
      if (event !== null && !belongs(event) || solar.occurrences?.[key].some(occurrence => !belongs(occurrence)))
        ctx.addIssue({ code: 'custom', message: '天文时段必须与目标北京时间日期相交', path: ['observer', 'solar', key] });
    }
  }
  if (view.status === 'storage-unavailable' && view.backgroundUpdating) ctx.addIssue({ code: 'custom', message: '存储不可用时无法声明后台工作状态' });
  if (view.body && (view.status === 'published') !== (view.body.mode === 'ai')) ctx.addIssue({code: 'custom', message: '发布状态与正文不一致'});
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
type ReadableFields = 'weather' | 'observer' | 'body' | 'projection' | 'modelDetails';
export type ReadableJournal = SharedJournalRead & { [K in ReadableFields]: NonNullable<SharedJournalRead[K]> };
export function isReadableJournal(journal: SharedJournalRead | null | undefined): journal is ReadableJournal {
  return !!(journal?.weather && journal.observer && journal.body && journal.projection && journal.modelDetails);
}

export const JournalReadEnvelopeSchema = z.strictObject({
  journal: SharedJournalReadSchema.nullable(),
  error: z.strictObject({ code: text, message: text }).nullable(),
});
export type JournalReadResult = z.infer<typeof JournalReadEnvelopeSchema> & { status: 200 | 400 | 404 | 503 };
