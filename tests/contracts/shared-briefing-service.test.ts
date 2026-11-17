import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { createSharedBriefingService } from '../../src/server/briefing-service/shared-service';
import { projectSharedBriefing } from '../../src/server/briefing-service/shared-projection';
import { SharedJournalReadSchema, BriefingEnvelopeSchema } from '../../src/shared/journal-read';
import { BriefingSchema } from '../../src/domain/schemas';
import { LocationError } from '../../src/server/http/errors';
import { sharedJournalFixture } from '../fixtures/shared-journal';
import { filmIllustrationHtml, filmLabel } from '../../src/components/prototype-frontend/film-illustration';

const f = sharedJournalFixture();
describe('shared journal public reading service', () => {
  it('projects one reader snapshot, keeping raw cadence and public identity without audits or spatial grids', async () => {
    const result = await f.service(f.location.id);
    expect(result.status).toBe(200);
    expect(result.error).toBeNull();
    const journal = SharedJournalReadSchema.parse(result.journal);
    BriefingEnvelopeSchema.parse({ data: result.data, error: result.error, journal });
    BriefingSchema.parse(result.data);
    expect(journal.edition?.id).toBe('synthetic-edition-1'); expect(journal.backgroundUpdating).toBe(false);
    expect(journal.body).toEqual(f.body);
    expect(journal.projection?.windows).toEqual(f.body.timeline.windows);
    expect(journal.observer?.series.every(s => s.pointId === f.models.sunset.input.pointId)).toBe(true);
    expect(journal.observer?.series).toEqual(f.models.evidence.series.filter(s => s.pointId === f.models.sunset.input.pointId));
    expect(result.data?.generatedAt).toBe(journal.projectedAt);
    expect(result.data?.summary.headline).toBe(journal.body?.headline.short);
    expect(result.data?.sunsetOpportunity).toMatchObject({ status: 'unknown', level: null, confidence: null });
    expect(result.data?.interpretation.sunset.line).toBe(journal.body?.sunset.copy.full);
    for (const key of ['models', 'refreshEventId', 'weatherRefresh', 'auditId', 'versions', 'runs', 'prompts']) expect(journal).not.toHaveProperty(key);
  });
  it('publishes every original frame and direction summary with exact model identities, excluding cell/layer grids', async () => {
    const result = await f.service(f.location.id), details = result.journal!.modelDetails!;
    expect(details.photography.inputHash).toBe(f.models.photography.inputHash);
    expect(details.photography.assessedAt).toBe(f.models.photography.assessedAt);
    expect(details.sunset.input).toEqual(f.models.sunset.input);
    expect(details.sunset.parameters).toEqual(f.models.sunset.parameters);
    expect(details.sunset.sequence).toHaveLength(f.models.sunset.sequence.length);
    for (const [i, frame] of details.sunset.sequence.entries()) {
      const original = f.models.sunset.sequence[i];
      expect(frame.directions).toHaveLength(original.directions.length);
      const { directions, ...withoutDirections } = original;
      expect(frame).toEqual({ ...withoutDirections, directions: directions.map(({ cells: _cells, ...summary }) => summary) });
      for (const direction of frame.directions) expect(direction).not.toHaveProperty('cells');
    }
    expect(details.sunset).not.toHaveProperty('weatherSupport');
    expect(details.sunset).not.toHaveProperty('columnSupport');
    expect(details.sunset).not.toHaveProperty('dataStates');
  });
  it('reuses an effective old edition while keeping its content clock independent of the latest read and check', async () => {
    const now = new Date(Date.parse(f.input.now) + 60000).toISOString();
    const fixture = sharedJournalFixture({ now });
    const result = await fixture.service(fixture.location.id);
    expect(result.journal?.status).toBe('published');
    expect(result.journal?.edition?.id).toBe('synthetic-edition-1');
    expect(result.journal?.contentGeneratedAt).toBe(f.input.now);
    expect(result.journal?.weatherCheckedAt).toBe(f.input.now);
    expect(result.journal?.projectedAt).toBe(now);
    expect(result.data?.generatedAt).toBe(now);
  });
  it('exposes background work separately from an effective published edition without changing prose or either source clock', async () => {
    const inactive = sharedJournalFixture(), active = sharedJournalFixture({ backgroundUpdating: true });
    const before = await inactive.service(inactive.location.id), during = await active.service(active.location.id);
    expect(before.journal?.backgroundUpdating).toBe(false);
    expect(during.journal).toMatchObject({ status: 'published', backgroundUpdating: true });
    expect(during.journal?.edition).toEqual(before.journal?.edition);
    expect(during.journal?.body).toEqual(before.journal?.body);
    expect(during.journal?.contentGeneratedAt).toBe(before.journal?.contentGeneratedAt);
    expect(during.journal?.weatherCheckedAt).toBe(before.journal?.weatherCheckedAt);
    expect(during.data).toEqual(before.data);
  });
  it('discards a midnight-spanning read and retries the new day without mixing targets', async () => {
    let now = Date.parse('2026-11-17T23:59:59.999+08:00');
    const read = vi.fn(async () => {
      const projectedAt = new Date(now).toISOString();
      if (read.mock.calls.length === 1) now++;
      return { status: 'place-not-registered' as const, body: null, edition: null, projectedAt };
    });
    const result = await createSharedBriefingService({ clock: () => now, resolveLocation: async () => f.location, reader: { read } })(f.location.id);
    expect(read.mock.calls).toEqual([[{ placeId: f.location.id, localDate: '2026-11-17' }], [{ placeId: f.location.id, localDate: '2026-11-18' }]]);
    expect(result.journal?.localDate).toBe('2026-11-18'); expect(result.data?.localDate).toBe('2026-11-18');
  });
  it.each(['preparing', 'foundation', 'updating'] as const)('retains factual weather in %s and exposes recorded edition metadata only', async status => {
    const fixture = sharedJournalFixture({ status });
    const result = await fixture.service(fixture.location.id);
    expect(result.status).toBe(200); expect(result.data?.hours.some(h => h.weather.temperature.value !== null)).toBe(true);
    expect(result.journal).toMatchObject({ status, edition: null, recordedEdition: { id: 'synthetic-edition-1' }, contentGeneratedAt: null });
    expect(result.journal?.recordedEdition).not.toHaveProperty('body');
  });
  it('first unregistered place has unknown weather, same-day astronomy and preparation, never legacy fetches', async () => {
    const read = vi.fn(async () => ({ status: 'place-not-registered' as const, body: null, edition: null, projectedAt: f.input.now }));
    const service = createSharedBriefingService({ clock: () => Date.parse(f.input.now), resolveLocation: async () => f.location, reader: { read } });
    const result = await service(f.location.id);
    expect(result).toMatchObject({ status: 200, data: { state: 'unavailable' }, journal: { status: 'preparing', backgroundUpdating: true, edition: null, latest: null } });
    expect(result.data?.solar).toEqual(f.models.solar); expect(result.journal?.observer?.series).toEqual([]);
    expect(result.data?.hours.every(h => Object.values(h.weather).every(m => m.value === null))).toBe(true);
    BriefingEnvelopeSchema.parse({ data: result.data, error: result.error, journal: result.journal });
  });
  it.each(['result', 'exception'])('storage %s is explicit 503 and never silently falls back to the old graph', async mode => {
    const read = vi.fn(async () => { if (mode === 'exception') throw Object.assign(Error('private database address'), { code: 'ECONNREFUSED' }); return { status: 'storage-unavailable' as const, body: null, edition: null, projectedAt: f.input.now }; });
    const result = await createSharedBriefingService({ clock: () => Date.parse(f.input.now), resolveLocation: async () => f.location, reader: { read } })(f.location.id);
    expect(result).toMatchObject({ status: 503, data: null, error: { code: 'SHARED_STORAGE_UNAVAILABLE' }, journal: { status: 'storage-unavailable', backgroundUpdating: false, body: null } });
    expect(JSON.stringify(result)).not.toContain('private database address');
  });
  it('completed weather failure is distinct from first preparation', async () => {
    const fixture = sharedJournalFixture({ status: 'foundation', missing: true });
    const result = await fixture.service(fixture.location.id);
    expect(result).toMatchObject({ status: 503, error: { code: 'WEATHER_UNAVAILABLE' }, journal: { status: 'foundation', latest: { checkSequence: 1 } } });
    expect(result.data?.solar.sunset).toBeTruthy();
  });
  it('does not invent hourly amounts for a longer accumulation or a mismatched unit', async () => {
    const result = await f.service(f.location.id), models = structuredClone(f.models);
    const rain = models.evidence.series.find(s => s.field === 'precipitation' && s.pointId === models.sunset.input.pointId)!;
    rain.temporalSemantics = 'interval-sum';
    rain.samples = [{ validTime: '2026-11-17T03:00:00+08:00', validRange: { start: '2026-11-17T00:00:00+08:00', end: '2026-11-17T03:00:00+08:00' }, value: 9, state: 'ok', reasonCode: null }];
    for (const s of models.evidence.series.filter(s => s.field === 'temperature')) s.unit = 'K';
    const data = projectSharedBriefing(f.location, models, result.journal!);
    expect(data.hours.slice(0, 3).every(h => h.weather.precipitation.value === null)).toBe(true);
    expect(data.hours.every(h => h.weather.temperature.value === null)).toBe(true);
  });
  it('preserves unknown film attributes and old explicit catalogue values', async () => {
    const result = await f.service(f.location.id), film = result.data!.advice.landscape.film;
    expect(film.type).toBeNull(); expect(film.sensitivity).toBeNull(); expect(filmLabel(film)).toBe('胶片建议'); expect(filmIllustrationHtml(film)).toBe('');
    const explicit = { ...film, type: '黑白负片' as const, sensitivity: '较高感' as const };
    expect(filmLabel(explicit)).toBe('黑白负片 · 较高感'); expect(filmIllustrationHtml(explicit)).toContain('ilford-delta-3200');
  });
  it('validates locations before reading and sanitizes other failures', async () => {
    const read = vi.fn(f.service), resolveLocation = vi.fn(async () => f.location);
    const service = createSharedBriefingService({ clock: () => Date.parse(f.input.now), resolveLocation, reader: { read: read as never } });
    expect((await service(null)).error?.code).toBe('INVALID_LOCATION'); expect(read).not.toHaveBeenCalled(); expect(resolveLocation).not.toHaveBeenCalled();
    const unavailable = createSharedBriefingService({ clock: () => Date.parse(f.input.now), resolveLocation: async () => { throw new LocationError('LOCATION_NOT_FOUND'); }, reader: { read: read as never } });
    expect((await unavailable(f.location.id)).status).toBe(404);
  });
  it('rejects a split envelope or unknown internal fields at the browser boundary', async () => {
    const result = await f.service(f.location.id);
    const data = structuredClone(result.data!); data.generatedAt = '2026-11-17T01:00:00+08:00';
    expect(BriefingEnvelopeSchema.safeParse({ data, error: null, journal: result.journal }).success).toBe(false);
    expect(SharedJournalReadSchema.safeParse({ ...result.journal, prompts: [] }).success).toBe(false);
  });
});
