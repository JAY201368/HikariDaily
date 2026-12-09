/**
 * 文件作用：编排地点解析、天气证据加载和确定性摄影分析，并校验对外数据。
 *
 * 模块调用关系：
 * - 上游调用方：capabilities/routes 的天气与分析处理器。
 * - 下游依赖：geocoding 解析地点，source-loader/place-evidence 加载证据，generation/service 计算摄影模型，domain/solar 计算太阳时刻，contracts 校验公开结果。
 */
import 'server-only';
import { PhotographyCapabilityInputSchema, WeatherCapabilityResultSchema, AnalysisCapabilityResultSchema, type CapabilityError, type PhotographyCapabilityInput, type WeatherCapabilityResult, type AnalysisCapabilityResult } from './contracts';
import { resolveLocation } from '../providers/geocoding';
import { loadPlaceWeatherEvidence, weatherAvailability } from '../source-loader/place-evidence';
import { prepareJournalModels } from '../journal/generation/service';
import { calculateSolarEvents } from '../../domain/solar';
import { shanghaiDate } from '../../domain/time';
import { assertPublicJson } from '../journal/store/contracts';
import { LocationError } from '../http/errors';

/** Injection is server-only: the HTTP input never includes dependencies or model options. */
export type PhotographyCapabilityDependencies = {
  resolve?: typeof resolveLocation;
  load?: typeof loadPlaceWeatherEvidence;
  clock?: () => number;
};
export type CapabilityContext = { signal?: AbortSignal };
const messages = {
  INVALID_INPUT: '请补充有效的地点 ID、日期和时段。', RANGE_OUTSIDE_LOCAL_DATE: '请按北京时间日期拆分时段后分别请求。',
  INVALID_LOCATION: '地点 ID 无效。', LOCATION_NOT_FOUND: '地点不存在或不在服务范围内。', LOCATION_UNAVAILABLE: '地点服务暂时不可用。',
  ABORTED: '请求已取消。', CAPABILITY_UNAVAILABLE: '能力服务暂时不可用。',
} as const;
function failure(code: CapabilityError['code'], detail: Partial<Omit<CapabilityError, 'code' | 'message'>> = {}): { data: null; error: CapabilityError } {
  return { data: null, error: { code, message: messages[code], missingFields: [], issues: [], splitDateRange: null, ...detail } };
}
class CapabilityFailure extends Error {
  constructor(readonly result: ReturnType<typeof failure>) { super(result.error.code); }
}
function parseInput(raw: unknown): PhotographyCapabilityInput & { range: NonNullable<PhotographyCapabilityInput['range']> } {
  const parsed = PhotographyCapabilityInputSchema.safeParse(raw);
  if (!parsed.success) {
    const object = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
    throw new CapabilityFailure(failure('INVALID_INPUT', { missingFields: (['placeId', 'localDate'] as const).filter(key => object[key] === undefined || object[key] === null || object[key] === ''), issues: parsed.error.issues.map(issue => ({ path: issue.path.join('.'), code: issue.code })) }));
  }
  const start = Date.parse(`${parsed.data.localDate}T00:00:00+08:00`), end = start + 86400000;
  const range = parsed.data.range ?? { start: new Date(start).toISOString(), end: new Date(end).toISOString() };
  if (Date.parse(range.start) < start || Date.parse(range.end) > end) {
    throw new CapabilityFailure(failure('RANGE_OUTSIDE_LOCAL_DATE', { splitDateRange: { startDate: shanghaiDate(range.start), endDate: shanghaiDate(Date.parse(range.end) - 1) } }));
  }
  return { ...parsed.data, range };
}
function checkCancelled(signal?: AbortSignal) { if (signal?.aborted) throw new CapabilityFailure(failure('ABORTED')); }
/** Fail closed on credentials, including authenticated URLs embedded in upstream prose. */
function publicOutput<T>(value: T): T {
  assertPublicJson(value);
  const visit = (item: unknown): void => {
    if (typeof item === 'string') { for (const match of item.matchAll(/https?:\/\/[^\s<>"']+/g)) assertPublicJson(match[0]); }
    else if (Array.isArray(item)) item.forEach(visit);
    else if (item && typeof item === 'object') Object.values(item).forEach(visit);
  };
  visit(value);
  return value;
}
function errorResult(error: unknown, signal?: AbortSignal) {
  if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) return failure('ABORTED');
  if (error instanceof CapabilityFailure) return error.result;
  if (error instanceof LocationError) return failure(error.code);
  return failure('CAPABILITY_UNAVAILABLE');
}
export function createPhotographyCapabilities(deps: PhotographyCapabilityDependencies = {}) {
  const resolve = deps.resolve ?? resolveLocation, load = deps.load ?? loadPlaceWeatherEvidence, clock = deps.clock ?? (() => Date.now());
  async function weatherData(raw: unknown, context: CapabilityContext) {
    const input = parseInput(raw);
    checkCancelled(context.signal);
    const location = await resolve(input.placeId);
    checkCancelled(context.signal);
    const result = await load({ location: { locationId: location.id, latitude: location.latitude, longitude: location.longitude, localDate: input.localDate }, range: input.range, signal: context.signal });
    checkCancelled(context.signal);
    return { schemaVersion: 'photography-weather-capability-v1' as const, timezone: 'Asia/Shanghai' as const, input,
      checkedAt: result.checkedAt, evidence: result.evidence, availability: weatherAvailability(result.evidence,result.checkedAt), validation: result.validation };
  }
  return {
    async weather(raw: unknown, context: CapabilityContext = {}): Promise<WeatherCapabilityResult> {
      try { return publicOutput(WeatherCapabilityResultSchema.parse({ data: await weatherData(raw, context), error: null })); }
      catch (error) { return errorResult(error, context.signal); }
    },
    async analysis(raw: unknown, context: CapabilityContext = {}): Promise<AnalysisCapabilityResult> {
      try {
        const weather = await weatherData(raw, context), now = new Date(clock()).toISOString();
        checkCancelled(context.signal);
        const models = prepareJournalModels({ evidence: weather.evidence, solar: calculateSolarEvents(weather.input.localDate, weather.evidence.target), now, pointId: 'observer' });
        const { evidence: _evidence, ...weatherMetadata } = weather;
        return publicOutput(AnalysisCapabilityResultSchema.parse({ data: { schemaVersion: 'photography-analysis-capability-v1', timezone: 'Asia/Shanghai', weather: weatherMetadata, assessedAt: now, models,
          versions: { evidence: models.evidence.schemaVersion, models: { photography: models.photography.modelVersion, sunset: models.sunset.modelVersion }, parameters: { photography: models.photography.parameterVersion, sunset: models.sunset.parameterVersion } } }, error: null }));
      } catch (error) { return errorResult(error, context.signal); }
    },
  };
}
export const photographyCapabilities = createPhotographyCapabilities();
