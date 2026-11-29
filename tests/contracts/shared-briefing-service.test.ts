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
    expect(result.data?.sources.map(source => source.id)).toEqual(['synthetic-gfs', 'synthetic-cams']);
    expect(result.data?.hours[8].weather.temperature.sourceIds).toEqual(['synthetic-gfs']);
    expect(result.data?.hours[8].light.sourceIds).toEqual(expect.arrayContaining(['synthetic-gfs', 'synthetic-cams']));
    expect(result.data?.hours[8].light.sourceIds).toHaveLength(2);
    expect(result.data?.generatedAt).toBe(journal.projectedAt);
    expect(result.data?.summary.headline).toBe(journal.body?.editorial?.frontPage.headline);
    expect(result.data?.sunsetOpportunity).toMatchObject({ status: 'unknown', level: null, confidence: null });
    expect(result.data?.interpretation.sunset.line).toBe(f.models.sunset.reasons.join('') || result.data!.sunsetOpportunity.label);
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
      expect(frame).toEqual({ ...withoutDirections, directions: directions.map(direction => Object.fromEntries(Object.entries(direction).filter(([key]) => key !== 'cells'))) });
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
  it.each(['preparing', 'data-only', 'updating'] as const)('retains factual weather in %s and exposes recorded edition metadata only', async status => {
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
    const fixture = sharedJournalFixture({ status: 'data-only', missing: true });
    const result = await fixture.service(fixture.location.id);
    expect(result).toMatchObject({ status: 503, error: { code: 'WEATHER_UNAVAILABLE' }, journal: { status: 'data-only', latest: { checkSequence: 1 } } });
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
  it('projects wind direction in degrees and represents due north as zero', async () => {
    const result = await f.service(f.location.id), models = structuredClone(f.models);
    const wind = models.evidence.series.find(s => s.field === 'windSpeed' && s.pointId === models.sunset.input.pointId)!;
    models.evidence.series.push({
      ...wind, id: 'wind-bearing', field: 'windFrom', unit: '°', rawUnit: '°',
      samples: wind.samples.map((sample, index) => ({ ...sample, value: index === 0 ? 360 : 270 })),
    });
    const data = projectSharedBriefing(f.location, models, result.journal!);
    expect(data.hours.map(hour => hour.weather.windFrom.value)).toEqual([0, ...Array(23).fill(270)]);
  });
  it('aggregates observer provenance and maps metrics, comparison values, light and windows to canonical sources', async () => {
    const result = await f.service(f.location.id), models = structuredClone(f.models), journal = structuredClone(result.journal!);
    const { series, comparisons } = models.evidence;
    const temperature = series.find(s => s.field === 'temperature')!;
    const secondary = structuredClone(temperature);
    Object.assign(secondary, {
      id: `evidence:${'a'.repeat(64)}`, model: 'second', dataset: 'second dataset', provider: 'second provider',
      fetchedAt: '2026-11-17T09:00:00+08:00', issuedAt: '2026-11-17T02:00:00+08:00', runIdentity: 'exact-run',
      notes: ['secondary note'], samples: temperature.samples.map(sample => ({ ...sample, value: 15 })),
    });
    // Primary's id sorts first for metric selection.
    temperature.id = 'canonical-temperature';
    const coordinateNote = '响应参考坐标按ecmwf_ifs邻近格距校验，距离上限20km；原生格点未核实';
    temperature.notes = [
      coordinateNote, ` ${coordinateNote} `, ' ',
      'IFS HRES 9km原生1小时，提前量90小时后3小时、144小时后6小时；跨步长或未绑定起报时nativeStepSeconds为null',
      '  custom note  ',
    ];
    const duplicate = structuredClone(secondary);
    Object.assign(duplicate, {
      id: `evidence:${'b'.repeat(64)}`, fetchedAt: '2026-11-17T02:00:00Z', issuedAt: '2026-11-16T20:00:00Z',
      provider: 'later series provider', nativeStepSeconds: 1800, grid: { ...secondary.grid, nativeResolutionDegrees: null },
      notes: ['secondary note', 'extra note', ' '],
    });
    Object.assign(duplicate.samples[2], { state: 'stale' });
    duplicate.samples.unshift({
      ...duplicate.samples[0], validTime: '2026-11-16T14:00:00Z',
      validRange: { start: '2026-11-16T13:00:00Z', end: '2026-11-16T14:00:00Z' },
    });
    duplicate.samples.push({ ...duplicate.samples.at(-1)!, validTime: '2026-11-17T18:00:00Z' });
    series.push(secondary, duplicate,
      { ...secondary, id: 'away', pointId: 'away', model: 'away' },
      { ...secondary, id: 'failed', sourceId: 'failed', samples: secondary.samples.map(s => ({ ...s, value: null, state: 'missing' })) },
      { ...secondary, id: 'empty', sourceId: 'empty', issuedAt: null, samples: [] });
    for (const other of [secondary, duplicate]) comparisons.push({
      id: other.id, evidenceIds: [temperature.id, other.id], field: 'temperature', pointId: temperature.pointId,
      validTime: temperature.samples[0].validTime, validRange: null, difference: 7, threshold: 3,
      independent: true, commonUpstream: [], diverged: true,
    });
    const window = journal.projection!.windows[0];
    window.evidenceIds = [temperature.id, secondary.id, duplicate.id];
    const hourMidpoint = Date.parse(result.data!.hours[8].start) + 30 * 60_000;
    const light = journal.body!.lightSequence.find(c => Date.parse(c.range.start) <= hourMidpoint && Date.parse(c.range.end) > hourMidpoint)!;
    light.evidenceIds = [secondary.id, temperature.id, duplicate.id];

    const data = projectSharedBriefing(f.location, models, journal);
    expect(data.sources.map(source => source.id)).toEqual(['synthetic-gfs:synthetic', 'synthetic-cams', 'synthetic-gfs:second', 'failed', 'empty']);
    expect(data.sources[2]).toMatchObject({
      provider: 'second provider', dataset: 'second dataset', model: 'second', kind: 'forecast', status: 'stale',
      fetchedAt: duplicate.fetchedAt, issuedAt: duplicate.issuedAt, validFrom: duplicate.samples[0].validRange!.start,
      validTo: '2026-11-17T19:00:00.000Z', nativeResolution: '0.25° 网格（部分字段未标注）；原生步长 1 小时 / 30 分钟',
    });
    expect(data.sources[3].status).toBe('failed');
    expect(data.sources[4]).toMatchObject({ status: 'failed', issuedAt: null, validFrom: null, validTo: null });
    expect(data.hours[0].weather.temperature).toMatchObject({
      value: 22, sourceIds: ['synthetic-gfs:synthetic'], state: 'conflict',
      alternatives: [{ sourceId: 'synthetic-gfs:second', value: 15 }],
      notes: [
        '按邻近网格匹配地点坐标（校验距离上限 20 km），未核实原始格点编号',
        'IFS HRES 9km 原生步长随预报提前量变化：90 小时内为 1 小时，90–144 小时为 3 小时，144 小时后为 6 小时',
        'custom note',
        '采样口径：瞬时值（覆盖 2026-11-17 00:00–01:00 北京时间）',
      ],
    });
    expect(data.hours[8].light.sourceIds).toEqual(['synthetic-gfs:second', 'synthetic-gfs:synthetic']);
    expect(data.advice[window.genre].allWindows.find(w => w.reasonCodes[0] === window.id)?.sourceIds)
      .toEqual(['synthetic-gfs:synthetic', 'synthetic-gfs:second']);
    expect(journal.observer?.series).toEqual(result.journal?.observer?.series);
  });
  it('preserves unknown film attributes and old explicit catalogue values', async () => {
    const dataOnly = sharedJournalFixture({status:'data-only'});
    const result = await dataOnly.service(dataOnly.location.id), film = result.data!.advice.landscape.film;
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
