/**
 * 文件作用：定义天气与计算输入的复用契约，验证加载凭据并重建当前天气证据，保留原始模型产物。
 *
 * 模块调用关系：
 * - 上游调用方：journal/store、store/recovery、store/runtime 和 generation/persistence，调度与适用性模块也引用类型。
 * - 下游依赖：source-loader/validation 校验加载凭据，cache/evidence-key 重算证据标识，domain/photography 提供模型参数约束。
 */
import 'server-only';
import { z } from 'zod';
import { SolarEventsSchema } from '../../../domain/schemas';
import { WeatherEvidenceSchema, type WeatherEvidence } from '../../../domain/schemas/evidence';
import { validateEvidencePhotographyParameters } from '../../../domain/photography/evidence-analysis';
import type { EvidencePhotographyParameters } from '../../../domain/photography/evidence-types';
import { validatePhysicalSunsetParameters } from '../../../domain/photography/sunset-physics/parameters';
import type { PhysicalSunsetParameters } from '../../../domain/photography/sunset-physics/types';
import { FusionParametersSchema } from '../../../domain/photography/fusion';
import { WeatherValidationSchema, type WeatherValidation } from '../../source-loader/validation';
import { weatherEvidenceId } from '../../cache/evidence-key';
import { KnowledgeReferenceSchema, digest, fail, parsePublic } from './contracts';

const validParameters = <T>(validate:(value:T)=>void) => z.custom<T>(value => { try { validate(value as T); return true; } catch { return false; } });
export const ComputationInputsSchema = z.strictObject({
  weatherContentIdentity: z.string().regex(/^weather:[a-f0-9]{64}$/), solar: SolarEventsSchema,
  observerPointId: z.string().min(1),
  goals: z.array(z.enum(['distant-layers','low-angle-relief','fog-layers','soft-portrait','hard-light-portrait','rim-light-portrait','street-shadows','rain-reflections','street-colour','blue-city']))
    .refine(values => new Set(values).size === values.length),
  models: z.strictObject({photography:z.string().min(1),sunset:z.string().min(1)}),
  parameters: z.strictObject({photography:validParameters<EvidencePhotographyParameters>(validateEvidencePhotographyParameters),sunset:validParameters<PhysicalSunsetParameters>(validatePhysicalSunsetParameters),fusion:FusionParametersSchema}),
  promptVersion: z.string().min(1), siteConfigVersion: z.number().int().positive(),
  knowledgeReferences: z.array(KnowledgeReferenceSchema), knowledgeContentDigest: z.string().regex(/^[a-f0-9]{64}$/),
});
export type ComputationInputs = z.infer<typeof ComputationInputsSchema>;
export const ReuseContextSchema = z.strictObject({computationInputs:ComputationInputsSchema,verification:WeatherValidationSchema});
export type ReuseContext = z.infer<typeof ReuseContextSchema>;
export { WeatherValidationSchema };
export type { WeatherValidation };

function restoreSeriesClocks(weather: WeatherEvidence, verification: WeatherValidation, requireMatch: boolean) {
  const clocks = new Map(verification.observedSeriesClocks.map(c => [c.seriesId,c]));
  if (clocks.size !== verification.observedSeriesClocks.length || clocks.size !== weather.series.length ||
      new Set(weather.series.map(s => s.id)).size !== weather.series.length) fail('INVALID_PUBLIC_PAYLOAD');
  return weather.series.map(series => {
    const clock = clocks.get(series.id);
    if (!clock || requireMatch && (clock.fetchedAt !== series.fetchedAt || clock.checkedAt !== series.checkedAt)) return fail('INVALID_PUBLIC_PAYLOAD');
    const entries = clock.metSamples ?? [];
    const samplesByTime = new Map(entries.map(entry => [Date.parse(entry.validTime),entry]));
    if (entries.length && Date.parse(clock.fetchedAt) > Date.parse(clock.checkedAt)) fail('INVALID_PUBLIC_PAYLOAD');
    if (entries.length !== samplesByTime.size || entries.length !== series.samples.filter(s => s.metCapture).length) fail('INVALID_PUBLIC_PAYLOAD');
    const samples = series.samples.map(sample => {
      if (!sample.metCapture) return sample;
      const entry = samplesByTime.get(Date.parse(sample.validTime));
      if (!entry || Date.parse(entry.fetchedAt) > Date.parse(entry.validatedAt) || Date.parse(entry.validatedAt) > Date.parse(clock.checkedAt) ||
          Date.parse(clock.checkedAt) > Date.parse(verification.checkedAt) || Date.parse(entry.fetchedAt) > Date.parse(clock.fetchedAt) ||
          requireMatch && (entry.fetchedAt !== sample.metCapture.fetchedAt || entry.validatedAt !== sample.metCapture.validatedAt)) return fail('INVALID_PUBLIC_PAYLOAD');
      return {...sample,metCapture:{...sample.metCapture,fetchedAt:entry.fetchedAt,validatedAt:entry.validatedAt}};
    });
    return {...series,samples,fetchedAt:clock.fetchedAt,checkedAt:clock.checkedAt};
  });
}
/** Rebuild the normalized current fetch result without changing original model artifacts. */
export function reconstructVerifiedWeather(original: WeatherEvidence, verificationInput: WeatherValidation): WeatherEvidence {
  const verification = parsePublic(WeatherValidationSchema,verificationInput), weather = parsePublic(WeatherEvidenceSchema,original);
  const restored = {...weather,id:verification.weatherContentIdentity,series:restoreSeriesClocks(weather,verification,false)};
  if (weatherEvidenceId(restored) !== verification.weatherContentIdentity) fail('INVALID_PUBLIC_PAYLOAD');
  return restored;
}
export function validateReuseContext(weather: WeatherEvidence, input: ReuseContext): ReuseContext {
  const context = parsePublic(ReuseContextSchema,input);
  validateWeatherReceipt(weather,context.verification);
  if (context.computationInputs.weatherContentIdentity !== context.verification.weatherContentIdentity || !weather.samplingPlan.points.some(p=>p.id===context.computationInputs.observerPointId)) fail('INVALID_PUBLIC_PAYLOAD');
  return context;
}
/** Verify a parsed loader receipt against the actual series and MET capture clocks. */
export function validateWeatherReceipt(weather: WeatherEvidence, verification: WeatherValidation) {
  const series = restoreSeriesClocks(weather,verification,true);
  if (weatherEvidenceId({...weather,series}) !== verification.weatherContentIdentity) fail('INVALID_PUBLIC_PAYLOAD');
}
/** Bind the receipt to its immutable evidence and independent hourly projection. */
export function checkVerificationDigest(input: {checkId:string;placeId:string;localDate:string;checkSequence:number;weatherCheckedAt:string;evidenceId:string;projection:unknown;computationIdentity:string|null;verification:WeatherValidation}) {
  return digest(input);
}
