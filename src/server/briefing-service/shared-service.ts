/**
 * 文件作用：从一次当期日刊读取组装已发布简报或纯数据版，按公开契约裁剪模型详情。
 *
 * 模块调用关系：
 * - 上游调用方：briefing-service/index 创建服务。
 * - 下游依赖：geocoding/adapter 校验地点 ID，journal/reader 读取版面，generation/service 和 domain/photography/fusion 投影并融合模型结果，content/journal 组装纯数据正文，weather-view 与 result 生成天气视图和失败响应。
 */
import 'server-only';
import { timedRead } from '../operations/telemetry';
import { LocationSchema } from '../../domain/schemas';
import { shanghaiDate } from '../../domain/time';
import { fuseJournalAnalysis } from '../../domain/photography/fusion';
import { createDataOnlyContent } from '../../content/journal';
import { SharedJournalReadSchema, SharedJournalModelDetailsSchema, type SharedJournalRead, type JournalReadResult } from '../../shared/journal-read';
import { LocationError } from '../http/errors';
import { parseLocationId } from '../providers/geocoding/adapter';
import { emptyJournalModels, type JournalReader } from '../journal/reader';
import { projectJournalModels } from '../journal/generation/service';
import { databaseUnavailable } from '../journal/store';
import { projectJournalWeather } from './weather-view';
import { briefingFailure } from './result';
import { isWeatherOnlyPlace } from '../public-demo';

export type SharedBriefingDependencies = { clock: () => number; resolveLocation: (id: string) => Promise<import('../../domain/types').Location>; reader: Pick<JournalReader, 'read'> };
/** Assemble the current published or data-only journal from a single read. */
export function createSharedBriefingService(deps: SharedBriefingDependencies) {
  return async function getSharedBriefing(place: unknown): Promise<JournalReadResult> {
    let id: string;
    try { id = parseLocationId(place); } catch { return briefingFailure('INVALID_LOCATION'); }
    let location;
    try {
      location = LocationSchema.parse(await timedRead('lookupMs', () => deps.resolveLocation(id)));
      if (location.id !== id) return briefingFailure('LOCATION_UNAVAILABLE');
    } catch (error) { return briefingFailure(error instanceof LocationError ? error.code : 'LOCATION_UNAVAILABLE'); }
    // A read crossing midnight is discarded as a whole; one new-day retry is
    // enough to avoid mixing a previous day's edition with current astronomy.
    for (let attempt = 0; attempt < 2; attempt++) {
      const localDate = shanghaiDate(deps.clock());
      try {
        const read = await timedRead('readMs', () => deps.reader.read({ placeId: id, localDate }));
        if (shanghaiDate(deps.clock()) !== localDate) continue;
        const now = read.projectedAt;
        if (read.status === 'storage-unavailable') {
          const journal = SharedJournalReadSchema.parse({ schemaVersion: 'shared-journal-read-v2', status: read.status, backgroundUpdating: false, location, localDate, projectedAt: now,
            body: null, projection: null, modelDetails: null, weather: null, edition: null, recordedEdition: null, latest: null, contentGeneratedAt: null, weatherCheckedAt: null, invalidationReasons: ['storage-unavailable'], observer: null });
          return { ...briefingFailure('SHARED_STORAGE_UNAVAILABLE'), journal };
        }
        const target = { locationId: id, latitude: location.latitude, longitude: location.longitude, localDate };
        const models = 'models' in read && read.models ? read.models : emptyJournalModels(target, now);
        const viewLocation = { ...location, latitude: models.evidence.target.latitude, longitude: models.evidence.target.longitude };
        const body = read.body ?? createDataOnlyContent(models,
          fuseJournalAnalysis(models.photography, models.sunset, null), [], 'empty');
        const projection = 'projection' in read && read.projection ? read.projection : projectJournalModels(models, body.fusion);
        const pointId = models.sunset.input.pointId;
        const observerSeries = models.evidence.series.filter(s => s.pointId === pointId);
        const ids = new Set(observerSeries.map(s => s.id));
        const weather = projectJournalWeather(models, { localDate, projectedAt: now, body, projection });
        const journal: SharedJournalRead = SharedJournalReadSchema.parse({
          schemaVersion: 'shared-journal-read-v2', status: read.status === 'place-not-registered' ? 'preparing' : read.status,
          backgroundUpdating: read.status === 'place-not-registered' || ('backgroundUpdating' in read && read.backgroundUpdating),
          ...('editorialDisabled' in read && read.editorialDisabled ? { editorialDisabled: true } : {}),
          ...(isWeatherOnlyPlace(id) ? { weatherOnly: true } : {}),
          location: viewLocation, localDate, projectedAt: now, body, projection, weather, modelDetails: projectModelDetails(models),
          edition: read.edition, recordedEdition: 'recordedEdition' in read ? read.recordedEdition : null,
          latest: 'latest' in read ? read.latest : null,
          contentGeneratedAt: 'contentGeneratedAt' in read ? read.contentGeneratedAt : null,
          weatherCheckedAt: 'weatherCheckedAt' in read ? read.weatherCheckedAt : null,
          invalidationReasons: 'invalidationReasons' in read ? read.invalidationReasons : [],
          observer: { pointId, series: observerSeries,
            comparisons: models.evidence.comparisons.filter(c => c.evidenceIds.every(id => ids.has(id))),
            failures: models.evidence.failures.filter(f => f.pointId === null || f.pointId === pointId), solar: models.solar },
        });
        // A completed check with no weather is distinct from first-visit preparation.
        return weather.state === 'unavailable' && journal.latest
          ? briefingFailure('WEATHER_UNAVAILABLE', journal)
          : { status: 200, error: null, journal };
      } catch (error) {
        if (databaseUnavailable(error)) {
          const journal = SharedJournalReadSchema.parse({ schemaVersion: 'shared-journal-read-v2', status: 'storage-unavailable', backgroundUpdating: false, location, localDate,
            projectedAt: new Date(deps.clock()).toISOString(), body: null, projection: null, modelDetails: null, weather: null, edition: null, recordedEdition: null, latest: null,
            contentGeneratedAt: null, weatherCheckedAt: null, invalidationReasons: ['storage-unavailable'], observer: null });
          return { ...briefingFailure('SHARED_STORAGE_UNAVAILABLE'), journal };
        }
        return briefingFailure('BRIEFING_UNAVAILABLE');
      }
    }
    return briefingFailure('BRIEFING_UNAVAILABLE');
  };
}

/** Select by the public strict schema; never serialize an internal model wholesale. */
function projectModelDetails(models: import('../journal/generation/contracts').ModelArtifact) {
  const select = (value: object, shape: object) => Object.fromEntries(Object.keys(shape).map(key => [key, (value as Record<string, unknown>)[key]]));
  // SharedJournalReadSchema validates the selected fields with the full snapshot.
  return {
    photography: select(models.photography, SharedJournalModelDetailsSchema.shape.photography.shape),
    sunset: { ...select(models.sunset, SharedJournalModelDetailsSchema.shape.sunset.shape),
      sequence: models.sunset.sequence.map(frame => ({ ...select(frame, SharedJournalModelDetailsSchema.shape.sunset.shape.sequence.element.shape),
        directions: frame.directions.map(direction => select(direction, SharedJournalModelDetailsSchema.shape.sunset.shape.sequence.element.shape.directions.element.shape)),
      })),
    },
  };
}
