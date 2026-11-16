import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
const dependencies = vi.hoisted(() => ({ resolve: vi.fn(), load: vi.fn() }));
vi.mock('../../src/server/providers/geocoding', () => ({ resolveLocation: dependencies.resolve }));
vi.mock('../../src/server/source-loader/place-evidence', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/server/source-loader/place-evidence')>(), loadPlaceWeatherEvidence: dependencies.load,
}));
import { POST as weatherPOST } from '../../src/app/api/capabilities/weather/route';
import { POST as analysisPOST } from '../../src/app/api/capabilities/analysis/route';
import { createPhotographyCapabilities } from '../../src/server/capabilities/service';
import { AnalysisCapabilityResultSchema, WeatherCapabilityResultSchema } from '../../src/server/capabilities/contracts';
import { generationFixture } from '../fixtures/journal-generation/synthetic';
import { createWeatherValidation } from '../../src/server/source-loader/validation';
import { prepareJournalModels } from '../../src/server/journal/generation/service';
import { calculateSolarEvents } from '../../src/domain/solar';
import { LocationError } from '../../src/server/http/errors';
import { weatherAvailability } from '../../src/server/source-loader/place-evidence';

const input = { placeId: 'geonames:1792947', localDate: '2026-11-17' };
const fixedNow = Date.parse('2026-11-17T08:00:00+08:00');
function syntheticEvidence() {
  // Explicit synthetic weather only. No research labels, network, model calls or database.
  const evidence = generationFixture('synthetic-public-capability').evidence;
  evidence.samplingPlan.points[0].id = 'observer';
  evidence.series.forEach(series => { series.pointId = 'observer'; });
  return evidence;
}
function receipt(evidence = syntheticEvidence()) {
  const validation = createWeatherValidation(evidence, fixedNow, []);
  return { evidence, validation, checkedAt: validation.checkedAt, availability: weatherAvailability(evidence) };
}
function request(body: unknown = input, signal?: AbortSignal) {
  return new Request('http://localhost/api/capabilities/weather', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' }, signal });
}
beforeEach(() => {
  dependencies.resolve.mockReset().mockResolvedValue({ id: input.placeId, latitude: 31.23, longitude: 121.47 });
  dependencies.load.mockReset().mockImplementation(async () => receipt());
});
describe('public photography capabilities: explicit synthetic provider and server clock', () => {
  it('calls actual weather route and service through the shared trusted loader, preserving evidence and source clocks', async () => {
    const response = await weatherPOST(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = WeatherCapabilityResultSchema.parse(await response.json());
    expect(body.error).toBeNull();
    expect(body.data?.evidence).toEqual(syntheticEvidence());
    expect(body.data?.validation.observedSeriesClocks[0].fetchedAt).toBe(syntheticEvidence().series[0].fetchedAt);
    expect(body.data?.input.range).toEqual({ start: '2026-11-16T16:00:00.000Z', end: '2026-11-17T16:00:00.000Z' });
    expect(dependencies.load.mock.calls[0][0]).toEqual({ location: { locationId: input.placeId, latitude: 31.23, longitude: 121.47, localDate: input.localDate }, range: body.data?.input.range, signal: expect.any(AbortSignal) });
    const service = createPhotographyCapabilities({ clock: () => fixedNow });
    expect(await service.weather(input)).toEqual(body);
    await weatherPOST(request());
    expect(dependencies.resolve).toHaveBeenCalledWith(input.placeId);
    // Every repeated request reaches the shared loader: it owns persistence, coalescing and metering.
    expect(dependencies.load).toHaveBeenCalledTimes(3);
  });
  it('calls actual analysis route and matches prepareJournalModels with default actual parameters', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(fixedNow);
    try {
      const response = await analysisPOST(request());
      expect(response.status).toBe(200);
      const body = AnalysisCapabilityResultSchema.parse(await response.json());
      const service = createPhotographyCapabilities({ clock: () => fixedNow });
      expect(await service.analysis(input)).toEqual(body);
      expect(body.data?.models).toEqual(prepareJournalModels({ evidence: syntheticEvidence(), solar: calculateSolarEvents(input.localDate, syntheticEvidence().target), now: new Date(fixedNow).toISOString(), pointId: 'observer' }));
      expect(body.data?.versions.parameters).toEqual({ photography: body.data?.models.photography.parameterVersion, sunset: body.data?.models.sunset.parameterVersion });
      expect(body.data?.weather).not.toHaveProperty('evidence');
      expect(body.data?.models.evidence.series).toHaveLength(syntheticEvidence().series.length);
    } finally { vi.restoreAllMocks(); }
  });
  it.each([
    [{}, 'INVALID_INPUT'], [{ place: '上海', date: '明天' }, 'INVALID_INPUT'],
    [{ ...input, placeId: 'Shanghai' }, 'INVALID_INPUT'], [{ ...input, localDate: '2026-02-30' }, 'INVALID_INPUT'],
    [{ ...input, range: { start: '2026-11-17T10:00:00', end: '2026-11-17T11:00:00' } }, 'INVALID_INPUT'],
    [{ ...input, range: { start: '2026-11-17T10:00:00+08:00', end: '2026-11-17T10:00:00+08:00' } }, 'INVALID_INPUT'],
    [{ ...input, range: { start: '2026-11-17T11:00:00+08:00', end: '2026-11-17T10:00:00+08:00' } }, 'INVALID_INPUT'],
    [{ ...input, range: { start: '2026-11-17T23:00:00+08:00', end: '2026-11-18T01:00:00+08:00' } }, 'RANGE_OUTSIDE_LOCAL_DATE'],
    [{ ...input, range: { start: '2026-11-16T23:00:00+08:00', end: '2026-11-17T01:00:00+08:00' } }, 'RANGE_OUTSIDE_LOCAL_DATE'],
    ...['source', 'samplingPlan', 'model', 'clock', 'endpoint', 'prompt', 'account', 'now'].map(key => [{ ...input, [key]: 'override' }, 'INVALID_INPUT'] as [unknown, string]),
  ])('rejects missing, unstructured, invalid, out-of-day and boundary overrides %j', async (body, code) => {
    const response = await weatherPOST(request(body));
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe(code);
    expect(dependencies.resolve).not.toHaveBeenCalled();
    expect(dependencies.load).not.toHaveBeenCalled();
  });
  it('passes an explicit absolute subrange unchanged to the shared loader', async () => {
    const range = { start: '2026-11-17T09:00:00+08:00', end: '2026-11-17T10:00:00+08:00' };
    dependencies.load.mockImplementation(async ({ range }) => {
      const evidence = syntheticEvidence(); evidence.requestedRange = range;
      evidence.actualCoverage = evidence.actualCoverage.map(item => ({ ...item, ranges: [range] }));
      return receipt(evidence);
    });
    const result = await createPhotographyCapabilities().weather({ ...input, range });
    expect(result.error).toBeNull();
    expect(result.data?.input.range).toEqual(range);
    expect(dependencies.load.mock.calls[0][0].range).toEqual(range);
  });
  it('reports required fields, malformed JSON and the half-open split date range without echoing untrusted values', async () => {
    expect((await (await weatherPOST(request({ prompt: 'private text' }))).json()).error.missingFields).toEqual(['placeId', 'localDate']);
    expect((await (await weatherPOST(new Request('http://localhost', { method: 'POST', body: '{' }))).json()).error.code).toBe('INVALID_INPUT');
    const body = { ...input, range: { start: '2026-11-16T22:00:00+08:00', end: '2026-11-18T00:00:00+08:00' } };
    expect((await (await weatherPOST(request(body))).json()).error.splitDateRange).toEqual({ startDate: '2026-11-16', endDate: '2026-11-17' });
  });
  it('rejects a declared body over 16KiB before resolver or loader calls', async () => {
    for (const route of [weatherPOST, analysisPOST]) {
      const oversized = new Request('http://localhost/api/capabilities/weather', {
        method: 'POST', body: JSON.stringify(input),
        headers: { 'Content-Type': 'application/json', 'Content-Length': String(16 * 1024 + 1) },
      });
      const response = await route(oversized);
      expect(response.status).toBe(400);
      expect((await response.json()).error.code).toBe('INVALID_INPUT');
    }
    expect(dependencies.resolve).not.toHaveBeenCalled();
    expect(dependencies.load).not.toHaveBeenCalled();
  });
  it('cancels an oversized streamed body without Content-Length before resolver or loader calls', async () => {
    for (const route of [weatherPOST, analysisPOST]) {
      const cancel = vi.fn();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(8 * 1024));
          controller.enqueue(new Uint8Array(8 * 1024 + 1));
        },
        cancel,
      });
      const streamed = new Request('http://localhost/api/capabilities/weather', {
        method: 'POST', body, duplex: 'half', headers: { 'Content-Type': 'application/json' },
      } as RequestInit & { duplex: 'half' });
      expect(streamed.headers.has('content-length')).toBe(false);
      const response = await route(streamed);
      expect(response.status).toBe(400);
      expect((await response.json()).error.code).toBe('INVALID_INPUT');
      expect(cancel).toHaveBeenCalledOnce();
    }
    expect(dependencies.resolve).not.toHaveBeenCalled();
    expect(dependencies.load).not.toHaveBeenCalled();
  });
  it.each(['QUOTA_EXHAUSTED', 'OUTSIDE_FORECAST_COVERAGE', 'NETWORK_ERROR', 'PERSISTENCE_UNAVAILABLE'])('preserves unavailable %s evidence without invented coverage', async code => {
    const evidence = syntheticEvidence();
    evidence.series = []; evidence.actualCoverage = [];
    evidence.failures = [{ code, sourceId: 'synthetic-gfs', field: null, pointId: null, range: evidence.requestedRange, message: `天气证据：${code}` }];
    dependencies.load.mockResolvedValue(receipt(evidence));
    for (const route of [weatherPOST, analysisPOST]) {
      const response = await route(request());
      expect(response.status).toBe(200);
      const result = await response.json();
      const weather = result.data.weather ?? result.data;
      expect(weather.availability).toMatchObject({ status: 'unavailable', actualCoverage: [], failures: [{ code }] });
      expect(weather.validation.checkedAt).toBe(new Date(fixedNow).toISOString());
    }
  });
  it('preserves partial coverage, missing and stale samples and source attribution', async () => {
    const evidence = syntheticEvidence();
    evidence.series[0].samples[0] = { ...evidence.series[0].samples[0], state: 'missing', value: null, reasonCode: 'NO_VALID_SAMPLES' };
    evidence.series[1].samples[1].state = 'stale';
    evidence.actualCoverage[0].ranges = [];
    dependencies.load.mockResolvedValue(receipt(evidence));
    const result = await createPhotographyCapabilities().weather(input);
    expect(result.data?.availability.status).toBe('partial');
    expect(result.data?.evidence).toEqual(evidence);
    expect(result.data?.evidence.series[0].attributionUrl).toBe('https://example.org/synthetic');
  });
  it('propagates cancellation and returns stable aborted responses before and during the loader', async () => {
    const controller = new AbortController(); controller.abort();
    expect((await weatherPOST(request(input, controller.signal))).status).toBe(499);
    expect(dependencies.load).not.toHaveBeenCalled();
    const during = new AbortController();
    dependencies.load.mockImplementation(async ({ signal }) => { expect(signal).toBeInstanceOf(AbortSignal); during.abort(); throw new Error('raw abort detail'); });
    const response = await analysisPOST(request(input, during.signal));
    expect(response.status).toBe(499);
    expect((await response.json()).error.code).toBe('ABORTED');
  });
  it.each(['INVALID_LOCATION', 'LOCATION_NOT_FOUND', 'LOCATION_UNAVAILABLE'] as const)('maps resolver %s without raw details', async code => {
    dependencies.resolve.mockRejectedValue(new LocationError(code));
    expect((await (await weatherPOST(request())).json()).error.code).toBe(code);
  });
  it('hides raw exceptions and fails closed on credentials in returned upstream data', async () => {
    dependencies.load.mockRejectedValue(new Error('postgres password=secret https://user:password@example.org/?apikey=secret'));
    let response = await weatherPOST(request());
    expect(response.status).toBe(503);
    expect(await response.text()).not.toMatch(/postgres|password|apikey|secret/);
    dependencies.load.mockRejectedValue({ data: null, error: { code: 'INVALID_INPUT', message: 'raw private upstream detail', missingFields: [], issues: [], splitDateRange: null } });
    expect(await (await weatherPOST(request())).text()).not.toContain('private upstream');
    for (const leaked of ['Bearer secret-token', 'https://example.org/source?api_key=secret', 'provider failed: https://user:password@example.org/source']) {
      const evidence = syntheticEvidence(); evidence.series[0].notes.push(leaked);
      dependencies.load.mockResolvedValue(receipt(evidence));
      response = await analysisPOST(request());
      expect(response.status).toBe(503);
      expect((await response.json()).error.code).toBe('CAPABILITY_UNAVAILABLE');
    }
  });
});
