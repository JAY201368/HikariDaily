import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import corpus from '../../src/content/knowledge/original-fieldcraft.v1.json';
import { createJournalKnowledge } from '../../src/server/journal/generation/knowledge';
import { createGenerationStore } from '../../src/server/journal/generation/store';
import * as persistence from '../../src/server/journal/generation/persistence';
import * as validation from '../../src/server/journal/generation/validation';
import { createJournalReader } from '../../src/server/journal/reader';
import { createJournalScheduler } from '../../src/server/journal/scheduler';
import { unavailableWeatherRecovery } from '../../src/server/journal/runtime/weather-recovery';
import * as artifacts from '../../src/server/journal/store/artifacts';
import { assertPublicJson, digest, parsePublic } from '../../src/server/journal/store/contracts';
import { z } from 'zod';
import { LruCache } from '../../src/server/journal/store/lru';
import * as reuse from '../../src/server/journal/store/reuse';
import { weatherAvailability } from '../../src/server/source-loader/place-evidence';
import { createWeatherValidation } from '../../src/server/source-loader/validation';
import { seedJournalSiteConfig } from '../fixtures/journal-generation/site-config';
import { fixtureModelProfile, generationFixture, syntheticModel } from '../fixtures/journal-generation/synthetic';

it('recovers transient gaps only when the observer has no usable core weather', () => {
    const {evidence, now} = generationFixture();
    const series = evidence.series.find(s => s.field === 'precipitation')!;
    const failure = {sourceId: 'weather', field: null, pointId: null, range: evidence.requestedRange, code: 'TIMEOUT', message: 'timeout'};
    evidence.series = [series];
    evidence.failures = [failure];
    const recovery = () => unavailableWeatherRecovery(evidence, series.pointId, Date.parse(now));
    expect(recovery()).toEqual({recoverable: false});
    series.field = 'relativeHumidity';
    expect(recovery()).toEqual({recoverable: true, retryAfterMs: 60_000});
    evidence.failures = [{...failure, pointId: 'distant-point'}];
    expect(recovery()).toEqual({recoverable: false});
    evidence.failures = [failure, {...failure, code: 'SOURCE_DISABLED'}];
    expect(recovery()).toEqual({recoverable: false});
    evidence.failures = [{...failure, code: 'QUOTA_EXHAUSTED'}];
    expect(recovery()).toEqual({recoverable: false});
});

describe('public artifact traversal', () => {
    it('accepts shared values but rejects cycles, non-data fields and sparse arrays without invoking getters', () => {
        const data = {labels: ['上午', null, true, 0]};
        expect(digest([data, data])).toEqual(digest([structuredClone(data), structuredClone(data)]));
        const cyclic: unknown[] = [];
        cyclic.push(cyclic);
        const get = vi.fn(() => 'unexpected');
        const invalid = [cyclic, new Array(1), Object.assign([1], {extra: true}),
            Object.defineProperty({}, 'nested', {get}), Object.defineProperty([0], '0', {get}),
            {[Symbol('hidden')]: 'value'}, Object.create({inherited: true}), {bad: Infinity},
            {inner: [{api_key: 'private'}]}, JSON.parse('{"__proto__":null}')];
        for (const value of invalid) expect(() => assertPublicJson(value)).toThrow('INVALID_PUBLIC_PAYLOAD');
        expect(get).not.toHaveBeenCalled();
    });
    it('checks both stripped inputs and transformed outputs', () => {
        expect(() => parsePublic(z.object({}), {accountId: 'private'})).toThrow('INVALID_PUBLIC_PAYLOAD');
        expect(() => parsePublic(z.string().transform(() => ({token: 'private'})), 'ok')).toThrow('INVALID_PUBLIC_PAYLOAD');
    });
});

describe('LruCache', () => {
    it('refreshes reads and writes, evicts the oldest entry, and stays bounded', () => {
        const cache = new LruCache<string, number>(2);
        cache.set('a', 1);
        cache.set('b', 2);
        expect(cache.get('a')).toBe(1);
        cache.set('c', 3);
        expect(cache.get('b')).toBeUndefined();
        cache.set('a', 4);
        cache.set('d', 5);
        expect(cache.get('c')).toBeUndefined();
        expect(cache.get('a')).toBe(4);
        expect(cache.size).toBe(2);
        expect(cache.delete('a')).toBe(true);
        expect(cache.get('a')).toBeUndefined();
        expect(cache.size).toBe(1);
        cache.clear();
        expect(cache.size).toBe(0);
        expect(() => new LruCache(0)).toThrow(RangeError);
    });
});

const url = process.env.HIKARI_TEST_DATABASE_URL;
describe.runIf(!!url)('journal artifact caches in isolated PostgreSQL', () => {
    const schema = `journal_cache_test_${randomUUID().replaceAll('-', '')}`;
    let admin: Pool;
    let pool: Pool;
    beforeAll(async () => {
        if (!url || process.env.HIKARI_DATABASE_URL !== url || !/test/i.test(new URL(url).pathname))
            throw new Error('Explicit isolated test database required');
        admin = new Pool({connectionString: url});
        await admin.query(`CREATE SCHEMA ${schema}`);
        pool = new Pool({connectionString: url, options: `-c search_path=${schema}`});
        const dir = new URL('../../src/server/workspace/migrations/', import.meta.url);
        for (const file of (await readdir(dir)).filter(f => /^\d+_[\w-]+\.sql$/.test(f)).sort())
            await pool.query(await readFile(new URL(file, dir), 'utf8'));
        await seedJournalSiteConfig(pool);
        await pool.query('INSERT INTO knowledge_sources(id,current_version) VALUES($1,$2)', [corpus.source.id, corpus.source.version]);
        await pool.query('INSERT INTO knowledge_versions(source_id,version,metadata) VALUES($1,$2,$3)',
            [corpus.source.id, corpus.source.version, JSON.stringify(corpus.source)]);
        for (const chunk of corpus.chunks)
            await pool.query('INSERT INTO knowledge_chunks(source_id,version,id,data) VALUES($1,$2,$3,$4)',
                [corpus.source.id, corpus.source.version, chunk.id, JSON.stringify(chunk)]);
    });
    afterAll(async () => {
        await pool?.end();
        await admin?.query(`DROP SCHEMA ${schema} CASCADE`);
        await admin?.end();
    });

    it('reuses verified artifacts per instance while honoring changed checks, revoked authority and missing rows', async () => {
        const fixture = generationFixture();
        let clock = Date.parse(fixture.now);
        const now = () => new Date(clock);
        const writer = createGenerationStore({pool, now});
        const parameters = {sunsetParameters: fixture.sunsetParameters};
        const scheduler = createJournalScheduler({
            store: writer, synchronizePins: false, parameters,
            knowledge: createJournalKnowledge(() => pool, work => writer.transaction(work), {mode: 'sql'}),
            callModel: syntheticModel().model, modelProfile: fixtureModelProfile,
            checkConfig: async () => {},
            onError: error => { throw error; },
            load: async () => {
                const {evidence} = generationFixture();
                const checkedAt = now().toISOString();
                evidence.samplingPlan.points[0].id = 'observer';
                for (const series of evidence.series) {
                    series.pointId = 'observer';
                    series.fetchedAt = checkedAt;
                    series.checkedAt = checkedAt;
                }
                return {evidence, checkedAt, availability: weatherAvailability(evidence), validation: createWeatherValidation(evidence, clock, [])};
            },
        });
        const key = {placeId: fixture.evidence.target.locationId, localDate: fixture.evidence.target.localDate};
        await writer.visit(fixture.evidence.target);
        await writer.enqueueCurrentCheck(key.placeId);
        expect(await scheduler.checkOne()).toBe(true);
        expect(await scheduler.generateOne()).toMatchObject({acquired: true, result: true});
        const state = await writer.read(key);
        if (state.status !== 'available' || !state.latest || !state.edition?.generationAnalysisDigest)
            throw new Error('Expected a published V2 edition');
        const {evidenceId, checkSequence} = state.latest;
        const {generationAnalysisDigest} = state.edition;
        const store = createGenerationStore({pool, now, cacheEntries: 2});
        const reader = createJournalReader(store, {parameters});
        const materialize = vi.spyOn(artifacts, 'readEvidence');
        const reconstruct = vi.spyOn(reuse, 'reconstructVerifiedWeather');
        const originalRead = vi.spyOn(persistence, 'readPublishedOriginal');
        const check = vi.spyOn(validation, 'checkJournal');
        try {
            materialize.mockRejectedValueOnce(new Error('transient evidence read'));
            const failed = await Promise.allSettled([store.getEvidence(evidenceId), store.getEvidence(evidenceId)]);
            expect(failed.map(result => result.status)).toEqual(['rejected', 'rejected']);
            expect(materialize).toHaveBeenCalledTimes(1);
            materialize.mockClear();

            const [evidence, concurrent] = await Promise.all([store.getEvidence(evidenceId), store.getEvidence(evidenceId)]);
            expect(evidence).toBeTruthy();
            expect(concurrent).toBe(evidence);
            expect(await store.getEvidence(evidenceId)).toBe(evidence);
            expect(materialize).toHaveBeenCalledTimes(1);
            expect(await writer.getEvidence(evidenceId)).not.toBe(evidence);

            const completed = await store.getCompletedCheck(key, checkSequence);
            expect(completed?.verification).toBeTruthy();
            expect(await store.getCompletedCheck(key, checkSequence)).toBe(completed);
            expect(reconstruct).toHaveBeenCalledTimes(1);

            const audit = await store.getGenerationAnalysis(generationAnalysisDigest);
            expect(audit).toBeTruthy();
            expect(await store.getGenerationAnalysis(generationAnalysisDigest)).toBe(audit);
            expect(await writer.getGenerationAnalysis(generationAnalysisDigest)).not.toBe(audit);

            const read = () => reader.read(key, {registerRefresh: false});
            const first = await read();
            expect(first).toMatchObject({status: 'published', body: {mode: 'ai'}});
            expect(first.body?.knowledge.length).toBeGreaterThan(0);
            expect(await read()).toEqual(first);
            expect(materialize).toHaveBeenCalledTimes(1);
            expect(reconstruct).toHaveBeenCalledTimes(1);
            expect(originalRead).toHaveBeenCalledTimes(1);
            expect(check).toHaveBeenCalledTimes(1);

            await pool.query("UPDATE site_inference_configs SET version=2 WHERE id='site'");
            expect(await read()).toMatchObject({edition: null, invalidationReasons: ['authority-changed']});
            await pool.query("UPDATE site_inference_configs SET version=1 WHERE id='site'");
            await pool.query('UPDATE knowledge_sources SET active=false WHERE id=$1', [corpus.source.id]);
            expect(await read()).toMatchObject({edition: null, invalidationReasons: ['authority-changed']});
            await pool.query('UPDATE knowledge_sources SET active=true WHERE id=$1', [corpus.source.id]);
            expect(await read()).toEqual(first);

            clock += 60_000;
            await writer.requestWeatherRecheck(key, state.latest, '1'.repeat(64));
            expect(await scheduler.checkOne()).toBe(true);
            materialize.mockClear();
            reconstruct.mockClear();
            originalRead.mockClear();
            const refreshed = await read();
            expect(refreshed).toMatchObject({status: 'published', edition: {id: first.edition!.id},
                weatherCheckedAt: now().toISOString(), latest: {evidenceId}});
            const latest = 'latest' in refreshed ? refreshed.latest! : null;
            expect(latest?.checkSequence).toBeGreaterThan(checkSequence);
            expect(reconstruct).toHaveBeenCalledTimes(1);
            expect(materialize).not.toHaveBeenCalled();
            expect(originalRead).not.toHaveBeenCalled();

            await pool.query(`UPDATE journal_checks SET verification=jsonb_set(verification,'{weatherContentIdentity}',to_jsonb($3::text))
                WHERE place_id=$1 AND sequence=$2`, [key.placeId, latest!.checkSequence, `weather:${'0'.repeat(64)}`]);
            await expect(store.getCompletedCheck(key, latest!.checkSequence)).rejects.toMatchObject({code: 'INVALID_PUBLIC_PAYLOAD'});

            await pool.query('TRUNCATE journal_days, journal_evidence CASCADE');
            expect(await store.getEvidence(evidenceId)).toBeNull();
            expect(await store.getCompletedCheck(key, checkSequence)).toBeNull();
            expect(await store.getGenerationAnalysis(generationAnalysisDigest)).toBeNull();
        } finally {
            materialize.mockRestore();
            reconstruct.mockRestore();
            originalRead.mockRestore();
            check.mockRestore();
        }
    }, 30_000);
});
