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

/** Rebuild the normalized current fetch result without changing original model artifacts. */
export function reconstructVerifiedWeather(original: WeatherEvidence, verificationInput: WeatherValidation): WeatherEvidence {
  const verification = parsePublic(WeatherValidationSchema,verificationInput), weather = parsePublic(WeatherEvidenceSchema,original);
  if (weatherEvidenceId(weather) !== verification.weatherContentIdentity) fail('INVALID_PUBLIC_PAYLOAD');
  const clocks = new Map(verification.observedSeriesClocks.map(c=>[c.seriesId,c]));
  if (clocks.size !== verification.observedSeriesClocks.length || clocks.size !== weather.series.length || new Set(weather.series.map(s=>s.id)).size !== weather.series.length) fail('INVALID_PUBLIC_PAYLOAD');
  return {...weather,id:verification.weatherContentIdentity,series:weather.series.map(series=>{
    const clock = clocks.get(series.id); if (!clock) return fail('INVALID_PUBLIC_PAYLOAD');
    return {...series,fetchedAt:clock.fetchedAt,checkedAt:clock.checkedAt};
  })};
}
export function validateReuseContext(weather: WeatherEvidence, input: ReuseContext): ReuseContext {
  // Weather has already passed WeatherEvidenceSchema at the store boundary.
  const context = parsePublic(ReuseContextSchema,input), identity = weatherEvidenceId(weather);
  if (context.computationInputs.weatherContentIdentity !== identity || context.verification.weatherContentIdentity !== identity || !weather.samplingPlan.points.some(p=>p.id===context.computationInputs.observerPointId)) fail('INVALID_PUBLIC_PAYLOAD');
  const clocks=new Map(context.verification.observedSeriesClocks.map(c=>[c.seriesId,c]));
  if (clocks.size !== context.verification.observedSeriesClocks.length || clocks.size !== weather.series.length || new Set(weather.series.map(s=>s.id)).size !== weather.series.length ||
    weather.series.some(s=>{const c=clocks.get(s.id);return !c || c.fetchedAt !== s.fetchedAt || c.checkedAt !== s.checkedAt;})) fail('INVALID_PUBLIC_PAYLOAD');
  return context;
}
/** Bind the receipt to its immutable evidence and independent hourly projection. */
export function checkVerificationDigest(input: {checkId:string;placeId:string;localDate:string;checkSequence:number;weatherCheckedAt:string;evidenceId:string;projection:unknown;computationIdentity:string;verification:WeatherValidation}) {
  return digest(input);
}
