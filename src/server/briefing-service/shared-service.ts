import 'server-only';
import { LocationSchema } from '../../domain/schemas';
import { shanghaiDate } from '../../domain/time';
import { fuseJournalAnalysis } from '../../domain/photography/fusion';
import { createDataOnlyContent } from '../../content/journal';
import { SharedJournalReadSchema, SharedJournalModelDetailsSchema, type SharedJournalRead } from '../../shared/journal-read';
import { LocationError } from '../http/errors';
import { parseLocationId } from '../providers/geocoding/adapter';
import { emptyJournalModels, type JournalReader } from '../journal/reader';
import { projectJournalModels } from '../journal/generation/service';
import { databaseUnavailable } from '../journal/store';
import { projectSharedBriefing } from './shared-projection';
import { briefingFailure } from './result';
import type { BriefingDependencies, BriefingResult } from './contracts';
import { isWeatherOnlyPlace } from '../public-demo';

export type SharedBriefingDependencies = Pick<BriefingDependencies, 'clock' | 'resolveLocation'> & { reader: Pick<JournalReader, 'read'> };
/** Public reads never execute the old weather graph or an account model. */
export function createSharedBriefingService(deps: SharedBriefingDependencies) {
  return async function getSharedBriefing(place: unknown): Promise<BriefingResult> {
    let id: string;
    try { id = parseLocationId(place); } catch { return briefingFailure('INVALID_LOCATION'); }
    let location;
    try {
      location = LocationSchema.parse(await deps.resolveLocation(id));
      if (location.id !== id) return briefingFailure('LOCATION_UNAVAILABLE');
    } catch (error) { return briefingFailure(error instanceof LocationError ? error.code : 'LOCATION_UNAVAILABLE'); }
    // A read crossing midnight is discarded as a whole; one new-day retry is
    // enough to avoid mixing a previous day's edition with current astronomy.
    for (let attempt = 0; attempt < 2; attempt++) {
      const localDate = shanghaiDate(deps.clock());
      try {
        const read = await deps.reader.read({ placeId: id, localDate });
        if (shanghaiDate(deps.clock()) !== localDate) continue;
        const now = read.projectedAt;
        if (read.status === 'storage-unavailable') {
          const journal = SharedJournalReadSchema.parse({ schemaVersion: 'shared-journal-read-v1', status: read.status, backgroundUpdating: false, location, localDate, projectedAt: now,
            body: null, projection: null, modelDetails: null, edition: null, recordedEdition: null, latest: null, contentGeneratedAt: null, weatherCheckedAt: null, invalidationReasons: ['storage-unavailable'], observer: null });
          return { ...briefingFailure('SHARED_STORAGE_UNAVAILABLE'), journal };
        }
        const target = { locationId: id, latitude: location.latitude, longitude: location.longitude, localDate };
        const models = 'models' in read && read.models ? read.models : emptyJournalModels(target, now);
        const viewLocation = { ...location, latitude: models.evidence.target.latitude, longitude: models.evidence.target.longitude };
        const fallbackFusion = fuseJournalAnalysis(models.photography, models.sunset, null);
        const body = read.body ?? createDataOnlyContent(models, fallbackFusion, [], 'empty');
        const projection = 'projection' in read && read.projection ? read.projection : projectJournalModels(models, body.fusion);
        const pointId = models.sunset.input.pointId;
        const observerSeries = models.evidence.series.filter(s => s.pointId === pointId);
        const ids = new Set(observerSeries.map(s => s.id));
        const journal: SharedJournalRead = SharedJournalReadSchema.parse({
          schemaVersion: 'shared-journal-read-v1', status: read.status === 'place-not-registered' ? 'preparing' : read.status,
          backgroundUpdating: read.status === 'place-not-registered' || ('backgroundUpdating' in read && read.backgroundUpdating),
          ...('editorialDisabled' in read && read.editorialDisabled ? { editorialDisabled: true } : {}),
          ...(isWeatherOnlyPlace(id) ? { weatherOnly: true } : {}),
          location: viewLocation, localDate, projectedAt: now, body, projection, modelDetails: projectModelDetails(models),
          edition: read.edition, recordedEdition: 'recordedEdition' in read ? read.recordedEdition : null,
          latest: 'latest' in read ? read.latest : null,
          contentGeneratedAt: 'contentGeneratedAt' in read ? read.contentGeneratedAt : null,
          weatherCheckedAt: 'weatherCheckedAt' in read ? read.weatherCheckedAt : null,
          invalidationReasons: 'invalidationReasons' in read ? read.invalidationReasons : [],
          observer: { pointId, series: observerSeries,
            comparisons: models.evidence.comparisons.filter(c => c.evidenceIds.every(id => ids.has(id))),
            failures: models.evidence.failures.filter(f => f.pointId === null || f.pointId === pointId), solar: models.solar },
        });
        const data = projectSharedBriefing(viewLocation, models, journal);
        // No first weather check yet is a preparation state. A completed check
        // with no usable weather is a distinct whole-weather failure.
        return data.state === 'unavailable' && journal.latest
          ? { ...briefingFailure('WEATHER_UNAVAILABLE', data), journal }
          : { status: 200, data, error: null, journal };
      } catch (error) {
        if (databaseUnavailable(error)) {
          const journal = SharedJournalReadSchema.parse({ schemaVersion: 'shared-journal-read-v1', status: 'storage-unavailable', backgroundUpdating: false, location, localDate,
            projectedAt: new Date(deps.clock()).toISOString(), body: null, projection: null, modelDetails: null, edition: null, recordedEdition: null, latest: null,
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
  return SharedJournalModelDetailsSchema.parse({
    photography: select(models.photography, SharedJournalModelDetailsSchema.shape.photography.shape),
    sunset: { ...select(models.sunset, SharedJournalModelDetailsSchema.shape.sunset.shape),
      sequence: models.sunset.sequence.map(frame => ({ ...select(frame, SharedJournalModelDetailsSchema.shape.sunset.shape.sequence.element.shape),
        directions: frame.directions.map(direction => select(direction, SharedJournalModelDetailsSchema.shape.sunset.shape.sequence.element.shape.directions.element.shape)),
      })),
    },
  });
}
