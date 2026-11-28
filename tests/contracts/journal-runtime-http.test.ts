import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { createJournalHttp, validTickAuthorization } from '../../src/server/journal/runtime/http';
import { createLocationProvider } from '../../src/server/providers/geocoding/provider';
import { normalizeLocation } from '../../src/server/providers/geocoding/normalization';
import { TAIPEI_GEONAMES_RECORD } from '../../src/server/providers/geocoding/taipei';
const secret = 'x'.repeat(40);
const request = (
    body: unknown = {},
    auth = `Bearer ${secret}`,
    extra: Record<string, string> = {},
) =>
    new Request('http://localhost:3000/api/internal/journal/tick', {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            authorization: auth,
            origin: 'http://localhost:3000',
            ...extra,
        },
        body: JSON.stringify(body),
    });
describe('journal bounded authenticated runtime entries', () => {
    it('requires an exact bearer secret and a configured strong key', () => {
        expect(validTickAuthorization(request(), secret)).toBe(true);
        for (const header of ['', 'x'.repeat(5000), `bearer ${secret}`, `Bearer ${secret}x`])
            expect(validTickAuthorization(request({}, header), secret)).toBe(false);
        expect(validTickAuthorization(request(), '')).toBe(false);
    });
    it('authenticates before reading a bounded empty body, then only wakes a worker', async () => {
        vi.stubEnv('HIKARI_JOURNAL_TICK_SECRET', secret);
        const wake = vi.fn(async () => true);
        const http = createJournalHttp({ wake });
        expect((await http.tick(request({}, 'Bearer bad'))).status).toBe(401);
        expect((await http.tick(request({ now: 'arbitrary' }))).status).toBe(400);
        expect((await http.tick(request({ value: 'x'.repeat(1025) }))).status).toBe(413);
        expect(wake).not.toHaveBeenCalled();
        expect((await http.tick(request())).status).toBe(202);
        expect(wake).toHaveBeenCalledTimes(1);
        vi.unstubAllEnvs();
    });
    it('visit accepts only a same-origin real place mutation; prefetch/config/body overrides do not renew activity', async () => {
        vi.stubEnv('HIKARI_APP_ORIGIN', 'http://localhost:3000');
        const visit = vi.fn(async () => ({
            place: { placeId: 'geonames:1668341', activeUntil: '2026-11-20T00:00:00Z' },
            check: { created: true },
        }));
        const http = createJournalHttp({ wake: async () => true, visit: visit as never });
        for (const req of [
            request({ placeId: 'geonames:1668341' }, '', { origin: 'http://evil.test' }),
            request({ placeId: 'geonames:1668341' }, '', { purpose: 'prefetch' }),
            request({ placeId: 'geonames:1668341', now: 'x' }),
            request({ placeId: 'bad' }),
        ])
            expect((await http.visit(req)).status).toBeGreaterThanOrEqual(400);
        expect(visit).not.toHaveBeenCalled();
        expect((await http.visit(request({ placeId: 'geonames:1668341' }))).status).toBe(202);
        expect(visit).toHaveBeenCalledTimes(1);
        vi.unstubAllEnvs();
    });
    it('binds public-demo visits to the HTTPS tunnel host and browser origin', async () => {
        vi.stubEnv('HIKARI_PUBLIC_DEMO', '1');
        vi.stubEnv('HIKARI_APP_ORIGIN', 'https://demo.example');
        const visit = vi.fn(async () => ({
            place: { placeId: 'geonames:1668341', activeUntil: '2026-11-20T00:00:00Z' },
            check: { created: true },
        }));
        const http = createJournalHttp({ wake: async () => true, visit: visit as never });
        const submit = (extra = {}) => request({ placeId: 'geonames:1668341' }, '', {
            host: 'demo.example', 'x-forwarded-proto': 'https', origin: 'https://demo.example', ...extra,
        });
        try {
            expect((await http.visit(submit({ origin: 'https://other.example' }))).status).toBe(403);
            expect((await http.visit(submit({ host: 'other.example', 'x-forwarded-host': 'demo.example' }))).status).toBe(403);
            expect((await http.visit(submit({ 'x-forwarded-proto': 'http' }))).status).toBe(403);
            expect(visit).not.toHaveBeenCalled();
            expect((await http.visit(submit())).status).toBe(202);
            expect(visit).toHaveBeenCalledOnce();
        } finally {
            vi.unstubAllEnvs();
        }
    });
});
describe('Taipei normal location provider compatibility', () => {
    it('resolves the verified fixed GeoNames record and three aliases without widening the regional boundary', async () => {
        const loader = { resolve: vi.fn(), search: vi.fn() };
        const provider = createLocationProvider(loader);
        const expected = {
            id: 'geonames:1668341',
            name: '台北',
            latitude: 25.05306,
            longitude: 121.52639,
            timezone: 'Asia/Shanghai',
        };
        expect(await provider.resolveLocation('geonames:1668341')).toMatchObject(expected);
        for (const alias of ['台北', '臺北', 'Taipei'])
            expect(await provider.searchLocations(alias)).toMatchObject([expected]);
        expect(loader.resolve).not.toHaveBeenCalled();
        expect(loader.search).not.toHaveBeenCalled();
        expect(TAIPEI_GEONAMES_RECORD).toMatchObject({
            timezone: 'Asia/Taipei',
            country_code: 'TW',
            feature_code: 'PPLC',
            admin1_id: 7280291,
        });
        expect(normalizeLocation({ ...TAIPEI_GEONAMES_RECORD, id: 1 })).toBeNull();
        expect(normalizeLocation({ ...TAIPEI_GEONAMES_RECORD, longitude: 121 })).toBeNull();
    });
});
