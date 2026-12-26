import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { createGenerationStore } from '../../src/server/journal/generation/store';
import { observeDemoEditions } from '../../src/server/journal/monitoring/readership';
import type { JournalReader } from '../../src/server/journal/reader';
import { sharedJournalFixture } from '../fixtures/shared-journal';

vi.mock('server-only', () => ({}));
const now = new Date('2026-11-17T15:30:00+08:00');
const placeId = 'geonames:1796236';

describe('six-city edition observations', () => {
    it('excludes the pre-morning window without fetching anything', async () => {
        const date = new Date('2026-11-17T07:59:59+08:00');
        const store = createGenerationStore({ now: () => date });
        const read = vi.fn();
        const query = vi.spyOn(store, 'pool');
        expect(await observeDemoEditions(store, date, { read })).toEqual({
            readership: { localDate: '2026-11-17', slot: null, cities: [] }, missingEligibleEditions: [],
        });
        expect(read).not.toHaveBeenCalled();
        expect(query).not.toHaveBeenCalled();
    });

    it('isolates one failed city, rejects a late morning head and ignores validation time for freshness', async () => {
        const pool = { query: async () => ({ rows: [{
            place_id: placeId, assessed_at: '2026-11-17T13:59:00+08:00', published_at: now, eligible_head: true,
        }] }) } as unknown as Pool;
        const store = createGenerationStore({ pool, now: () => now });
        const f = sharedJournalFixture({ now: now.toISOString(), status: 'data-only' });
        const series = f.models.evidence.series[0];
        series.sourceId = 'met-norway';
        const capture = {
            validatedAt: now.toISOString(), providerUpdatedAt: null, responseReference: null,
        };
        series.samples[0].metCapture = { ...capture, fetchedAt: '2026-11-16T23:00:00+08:00' };
        series.samples[16].metCapture = { ...capture, fetchedAt: '2026-11-17T05:30:00+08:00' };
        const read = vi.fn<JournalReader['read']>(async key => {
            if (key.placeId === 'geonames:1816670') throw Error('private upstream response');
            if (key.placeId === 'geonames:1809858') return { ...f.read, projectedAt: '2026-11-18T00:00:00+08:00' };
            return f.read;
        });

        const report = await observeDemoEditions(store, now, { read });
        expect(read).toHaveBeenCalledTimes(6);
        expect(read.mock.calls.every(([, options]) => options?.readOnly)).toBe(true);
        expect(report.readership).toMatchObject({ localDate: '2026-11-17', slot: 'afternoon' });
        expect(report.missingEligibleEditions).toHaveLength(6);
        expect(report.readership.cities).toContainEqual({
            placeId, state: 'data-only', firstPublishedAt: null, weatherAgeMs: 10 * 3600_000, reason: 'data-only',
        });
        expect(report.readership.cities).toEqual(expect.arrayContaining([
            expect.objectContaining({ state: 'unknown', reason: 'probe-failed' }),
            expect.objectContaining({ state: 'unknown', reason: 'slot-changed' }),
        ]));
        expect(JSON.stringify(report)).not.toContain('private upstream response');
    });
});
