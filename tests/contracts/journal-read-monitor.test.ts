import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readRuntimeReport } from '../../src/server/operations/runtime';
import { createGenerationStore } from '../../src/server/journal/generation/store';
import { observeDemoEditions } from '../../src/server/journal/monitoring/readership';
import { createJournalReader } from '../../src/server/journal/reader';
import { createJournalScheduler } from '../../src/server/journal/scheduler';
import { weatherAvailability } from '../../src/server/source-loader/place-evidence';
import { createWeatherValidation } from '../../src/server/source-loader/validation';
import { seedJournalSiteConfig } from '../fixtures/journal-generation/site-config';
import { emptyKnowledge, fixtureModelProfile, generationFixture, syntheticModel } from '../fixtures/journal-generation/synthetic';

vi.mock('server-only', () => ({}));
const url = process.env.HIKARI_TEST_DATABASE_URL;
describe.skipIf(!url)('read-only demo inspection in an isolated journal schema', { timeout: 30_000 }, () => {
    const schema = 'monitor_test_' + randomUUID().replaceAll('-', '');
    let admin: Pool;
    let pool: Pool;
    beforeAll(async () => {
        if (!url || process.env.HIKARI_DATABASE_URL !== url || !/test/i.test(new URL(url).pathname))
            throw Error('Explicit isolated test database required');
        admin = new Pool({ connectionString: url });
        await admin.query(`CREATE SCHEMA ${schema}`);
        pool = new Pool({ connectionString: url, options: `-c search_path=${schema}` });
        const dir = new URL('../../src/server/workspace/migrations/', import.meta.url);
        for (const file of (await readdir(dir)).filter(f => /^\d+_[\w-]+\.sql$/.test(f)).sort())
            await pool.query(await readFile(new URL(file, dir), 'utf8'));
        await seedJournalSiteConfig(pool);
    });
    afterAll(async () => {
        await pool?.end();
        await admin?.query(`DROP SCHEMA ${schema} CASCADE`);
        await admin?.end();
    });

    it('distinguishes published, readable and reprinted states without auditing, renewing a visit or waking jobs', async () => {
        const fixture = generationFixture();
        const placeId = 'geonames:1796236';
        fixture.evidence.target.locationId = placeId;
        let clock = Date.parse(fixture.now);
        const now = () => new Date(clock);
        const store = createGenerationStore({ pool, now });
        let broken = true;
        const model = syntheticModel(request => broken && request.allowedWriteKeys[0] === 'chapter:portrait' ? {} : undefined);
        const parameters = { sunsetParameters: fixture.sunsetParameters };
        const scheduler = createJournalScheduler({
            store, parameters, synchronizePins: false, knowledge: emptyKnowledge,
            callModel: model.model, modelProfile: fixtureModelProfile,
            checkConfig: async () => {},
            onError: error => { throw error; },
            load: async () => {
                const { evidence } = fixture;
                evidence.samplingPlan.points[0].id = 'observer';
                for (const series of evidence.series) series.pointId = 'observer';
                return {
                    evidence, checkedAt: now().toISOString(), availability: weatherAvailability(evidence),
                    validation: createWeatherValidation(evidence, clock, []),
                };
            },
        });
        const wake = vi.fn();
        const reader = createJournalReader(store, { parameters, wake, knowledgeAuthority: emptyKnowledge.authority });
        const activity = async () => (await pool.query(`SELECT
            (SELECT count(*) FROM journal_jobs) AS jobs,
            (SELECT count(*) FROM journal_refresh_requests) AS refreshes,
            (SELECT count(*) FROM journal_reuse_audits) AS audits,
            (SELECT active_until FROM journal_places WHERE id=$1) AS active_until`, [placeId])).rows[0];
        const inspect = async (probe = reader) => {
            const before = await activity();
            const { readership, missingEligibleEditions } = await observeDemoEditions(store, now(), probe);
            expect(readership.cities).toHaveLength(6);
            expect(await activity()).toEqual(before);
            expect(wake).not.toHaveBeenCalled();
            return { ...readership.cities.find(row => row.placeId === placeId), missing: missingEligibleEditions.includes(placeId) };
        };

        await store.visit(fixture.evidence.target);
        await store.enqueueCurrentCheck(placeId);
        expect((await readRuntimeReport(pool, now())).queue.ready).toBe(1);
        expect(await scheduler.checkOne()).toBe(true);
        expect(await inspect()).toMatchObject({ state: 'data-only', missing: true, firstPublishedAt: null });
        expect(await scheduler.generateOne()).toMatchObject({ acquired: true, result: true });
        const runtime = await readRuntimeReport(pool, now());
        expect(runtime.jobs).toContainEqual(expect.objectContaining({
            placeId, kind: 'generate', status: 'published', calls: expect.any(Number), steps: expect.objectContaining({director: 'ACCEPTED'}),
        }));
        expect(runtime.jobs).toContainEqual(expect.objectContaining({placeId, kind: 'check', status: 'completed'}));
        expect(runtime.quota).toHaveLength(4);
        expect(JSON.stringify(runtime)).not.toContain('payload_json');
        const firstPublishedAt = now().toISOString();
        expect(await inspect()).toMatchObject({ state: 'partial', missing: false, firstPublishedAt });
        broken = false;
        clock += 60_000;
        expect(await scheduler.generateOne()).toMatchObject({ acquired: true, result: true });
        expect(await inspect()).toMatchObject({ state: 'complete', missing: false, firstPublishedAt, weatherAgeMs: 121 * 60_000 });
        // The stored head and its active model version still exist, but the
        // reader rejects it after the authority for its inputs changes.
        const authorityChanged = createJournalReader(store, {
            parameters, wake, knowledgeAuthority: { ...emptyKnowledge.authority, assert: async () => { throw Error('revoked'); } },
        });
        expect(await inspect(authorityChanged)).toMatchObject({ state: 'data-only', reason: 'authority-changed', missing: false, firstPublishedAt });
        await pool.query("UPDATE site_inference_configs SET version=2 WHERE id='site'");
        expect(await inspect()).toMatchObject({ state: 'data-only', reason: 'authority-changed', missing: true, firstPublishedAt });
        clock = Date.parse('2026-11-17T14:00:00+08:00');
        expect(await inspect()).toMatchObject({ state: 'data-only', missing: true, firstPublishedAt: null });
        clock = Date.parse('2026-11-17T19:00:00+08:00');
        expect(await inspect()).toMatchObject({ state: 'unavailable', weatherAgeMs: null });
    });
});
