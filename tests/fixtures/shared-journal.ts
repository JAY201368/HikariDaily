import { generationFixture } from './journal-generation/synthetic';
import { prepareJournalModels, projectJournalModels } from '../../src/server/journal/generation/service';
import { fuseJournalAnalysis } from '../../src/domain/photography/fusion';
import { createFoundation } from '../../src/content/journal';
import { syntheticBriefing } from './domain-synthetic';
import type { JournalReader } from '../../src/server/journal/reader';
import { createSharedBriefingService } from '../../src/server/briefing-service/shared-service';

/** Explicit synthetic evidence; never calls a provider, account model or DB. */
export function sharedJournalFixture(options: { now?: string; edition?: number; status?: 'published' | 'preparing' | 'foundation' | 'updating'; missing?: boolean; backgroundUpdating?: boolean } = {}) {
  const input = generationFixture();
  const temperature = structuredClone(input.evidence.series[0]);
  Object.assign(temperature, { id: 'synthetic:temperature:surface', field: 'temperature', unit: '°C', rawUnit: '°C' });
  temperature.samples.forEach(s => { s.value = 22; });
  input.evidence.series.push(temperature);
  if (options.missing) for (const s of input.evidence.series) for (const sample of s.samples) Object.assign(sample, { value: null, state: 'missing', reasonCode: 'SYNTHETIC_MISSING' });
  const models = prepareJournalModels({ ...input, now: options.now ?? input.now });
  const fusion = fuseJournalAnalysis(models.photography, models.sunset, null);
  const body = createFoundation(models, fusion, [], 'empty');
  const number = options.edition ?? 1;
  const status = options.status ?? 'published';
  const edition = { id: `synthetic-edition-${number}`, edition: number, digest: `synthetic-digest-${number}`, evidenceId: models.evidence.id, contentGeneratedAt: input.now, publishedAt: input.now };
  const read = { status, backgroundUpdating: options.backgroundUpdating ?? (status === 'preparing' || status === 'updating'), models, body, projection: projectJournalModels(models, fusion),
    edition: status === 'published' ? edition : null, recordedEdition: { id: edition.id, edition: number, contentGeneratedAt: input.now, publishedAt: input.now }, projectedAt: options.now ?? input.now,
    latest: { evidenceId: models.evidence.id, checkSequence: 1, weatherCheckedAt: input.now },
    contentGeneratedAt: status === 'published' ? input.now : null, weatherCheckedAt: input.now,
    weatherRefresh: null, refreshEventId: null, auditId: null, invalidationReasons: [], versions: null,
  } as Awaited<ReturnType<JournalReader['read']>>;
  const location = { ...syntheticBriefing().location, id: input.evidence.target.locationId, latitude: input.evidence.target.latitude, longitude: input.evidence.target.longitude, name: '人工合成共享地点' };
  const service = createSharedBriefingService({ clock: () => Date.parse(options.now ?? input.now), resolveLocation: async () => location, reader: { read: async () => read } });
  return { input, models, read, body, location, service };
}
