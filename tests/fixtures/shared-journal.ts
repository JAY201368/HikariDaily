import { editionSlotFromInstant, type JournalEditionSlot } from '../../src/shared/journal-schedule';
import { calculateSolarEvents } from '../../src/domain/solar';
import { shanghaiIso } from '../../src/domain/time';
import { generationFixture } from './journal-generation/synthetic';
import { prepareJournalModels, projectJournalModels } from '../../src/server/journal/generation/service';
import { fuseJournalAnalysis } from '../../src/domain/photography/fusion';
import { createDataOnlyContent } from '../../src/content/journal';
import { front, chapter } from './journal-generation/v3';
import { isReadableJournal } from '../../src/shared/journal-read';
import type { JournalReader } from '../../src/server/journal/reader';
import { createSharedBriefingService } from '../../src/server/briefing-service/shared-service';

/** Explicit synthetic evidence; never calls a provider, account model or DB. */
export function sharedJournalFixture(options: { now?: string; edition?: number; slot?: JournalEditionSlot; status?: 'published' | 'preparing' | 'data-only' | 'updating'; missing?: boolean; partial?: boolean; noOpportunity?: boolean; date?: string; backgroundUpdating?: boolean; variedWeather?: boolean; editorialDisabled?: boolean; aqiByHour?: Readonly<Record<number, number>> } = {}) {
  let input = generationFixture();
  if(options.date){
    const shift=Date.parse(options.date)-Date.parse(input.evidence.target.localDate);
    input=JSON.parse(JSON.stringify(input,(key,value)=>key==='localDate'?options.date:typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(value)?new Date(Date.parse(value)+shift).toISOString():value));
  }
  if(options.noOpportunity)for(const series of input.evidence.series.filter(s=>s.field==='windSpeed'))for(const sample of series.samples)sample.value=25;
  if(options.partial)for(const series of input.evidence.series.filter(s=>s.field==='visibility'))for(const sample of series.samples)Object.assign(sample,{value:null,state:'missing',reasonCode:'SYNTHETIC_MISSING'});
  if(options.date)input.solar=calculateSolarEvents(options.date,input.evidence.target);
  const temperature = structuredClone(input.evidence.series[0]);
  Object.assign(temperature, { id: 'synthetic:temperature:surface', field: 'temperature', unit: '°C', rawUnit: '°C' });
  temperature.samples.forEach(s => {
    const hour = Number(shanghaiIso(s.validTime).slice(11, 13));
    s.value = options.variedWeather ? Math.round(17 + 7 * Math.cos((hour - 14) * Math.PI / 12)) : 22;
  });
  input.evidence.series.push(temperature);
  if (options.variedWeather || options.aqiByHour) {
    const air = structuredClone(temperature);
    Object.assign(air, { id: 'synthetic:air:surface', field: 'referenceAqi', unit: 'USAQI', rawUnit: 'USAQI' });
    air.samples.forEach((sample, hour) => { sample.value = options.aqiByHour?.[hour] ?? 123; });
    input.evidence.series.push(air);
  }
  if (options.missing) for (const s of input.evidence.series) for (const sample of s.samples) Object.assign(sample, { value: null, state: 'missing', reasonCode: 'SYNTHETIC_MISSING' });
  const models = prepareJournalModels({ ...input, now: options.now ?? input.now });
  const fusion = fuseJournalAnalysis(models.photography, models.sunset, null);
  const body = createDataOnlyContent(models, fusion, [], 'empty');
  const number = options.edition ?? 1;
  const status = options.status ?? 'published';
  if (status === 'published') {
    body.mode = 'ai';
    body.editorial = structuredClone({frontPage:front,chapters:{landscape:chapter,portrait:chapter,street:chapter},pendingGenres:[]});
  }
  const slot = options.slot ?? editionSlotFromInstant(options.now ?? input.now);
  const edition = { id: `synthetic-edition-${number}`, edition: number, slot, digest: `synthetic-digest-${number}`, evidenceId: models.evidence.id, contentGeneratedAt: input.now, publishedAt: input.now };
  const read = { status, editorialDisabled: options.editorialDisabled ?? false, backgroundUpdating: options.backgroundUpdating ?? (status === 'preparing' || status === 'updating'), models, body, projection: projectJournalModels(models, fusion),
    edition: status === 'published' ? edition : null, recordedEdition: { id: edition.id, edition: number, slot: edition.slot, contentGeneratedAt: input.now, publishedAt: input.now }, projectedAt: options.now ?? input.now,
    latest: { evidenceId: models.evidence.id, checkSequence: 1, weatherCheckedAt: input.now },
    contentGeneratedAt: status === 'published' ? input.now : null, weatherCheckedAt: input.now,
    weatherRefresh: null, refreshEventId: null, auditId: null, invalidationReasons: [], versions: null,
  } as Awaited<ReturnType<JournalReader['read']>>;
  const location = { timezone: 'Asia/Shanghai' as const, granularity: 'city' as const, administrativePath: ['人工合成行政区'], id: input.evidence.target.locationId, latitude: input.evidence.target.latitude, longitude: input.evidence.target.longitude, name: '人工合成共享地点' };
  const service = createSharedBriefingService({ clock: () => Date.parse(options.now ?? input.now), resolveLocation: async () => location, reader: { read: async () => read } });
  const readable = async () => {
    const result = await service(location.id);
    if (!isReadableJournal(result.journal)) throw new Error(`Synthetic journal unavailable: ${result.error?.code}`);
    return result.journal;
  };
  return { input, models, read, body, location, service, readable };
}
