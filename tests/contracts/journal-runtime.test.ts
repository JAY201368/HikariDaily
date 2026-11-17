import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import {
    createGenerationStore,
    executeLeasedJournalGeneration,
    prepareJournalCheck,
} from '../../src/server/journal/generation/store';
import { createJournalScheduler } from '../../src/server/journal/scheduler';
import { createJournalReader, targetSnapshot } from '../../src/server/journal/reader';
import {
    queueMetrics,
    withGenerationSlot,
    nextRetryAt,
} from '../../src/server/journal/scheduler/queue';
import { computationInputs, requestRefresh } from '../../src/server/journal/store/runtime';
import {
    registerJournalVisit,
    synchronizePinnedPlaces,
    PROVINCIAL_CAPITALS,
} from '../../src/server/journal/places';
import {
    generationFixture,
    syntheticModel,
    outputFor,
    syntheticKnowledge,
} from '../fixtures/journal-generation/synthetic';
import { createWeatherValidation } from '../../src/server/source-loader/validation';
import { weatherAvailability } from '../../src/server/source-loader/place-evidence';
import { exportJournalBackup, restoreJournalBackup } from '../../src/server/journal/store/recovery';
import corpus from '../../src/content/knowledge/original-fieldcraft.v1.json';
import { prepareFoundationCheck } from '../../src/server/journal/runtime/preparation';
import { SiteModelError } from '../../src/server/journal/model';
import { digest } from '../../src/server/journal/store/contracts';
import type { Location } from '../../src/domain/types';
const url = process.env.HIKARI_TEST_DATABASE_URL;
const database = url ? describe : describe.skip;
database('shared journal runtime in isolated PostgreSQL', { timeout: 30000 }, () => {
    let admin: Pool;
    let pool: Pool;
    const schema = `journal_runtime_test_${randomUUID().replaceAll('-', '')}`;
    let clock = Date.parse('2026-11-17T00:00:00Z');
    let next = 880000000;
    const now = () => new Date(clock);
    const knowledge = { retrieve: async () => [], assert: async () => {} };
    const location = (id: string): Location => ({
        id,
        name: '人工运行回归',
        administrativePath: ['人工回归'],
        granularity: 'city',
        latitude: 31.23,
        longitude: 121.47,
        timezone: 'Asia/Shanghai',
    });
    const resolver = async (id: string) => location(id);
    beforeAll(async () => {
        if (!url || process.env.HIKARI_DATABASE_URL !== url || !/test/i.test(new URL(url).pathname))
            throw Error('Explicit isolated test database required');
        admin = new Pool({ connectionString: url });
        await admin.query(`CREATE SCHEMA ${schema}`);
        pool = new Pool({
            connectionString: url,
            options: `-c search_path=${schema}`,
            max: 12,
        });
        const dir = new URL('../../src/server/workspace/migrations/', import.meta.url);
        for (const file of (await readdir(dir)).filter((f) => /^\d+_[\w-]+\.sql$/.test(f)).sort())
            await pool.query(await readFile(new URL(file, dir), 'utf8'));
        await pool.query(
            "UPDATE site_inference_configs SET version=1,enabled=true,provider='codex-subscription',model='gpt-6-luna',settings='{}' WHERE id='site'",
        );
        console.log(
            `T10 PostgreSQL ${(await pool.query('SHOW server_version')).rows[0].server_version}; ${process.version}; schema ${schema}`,
        );
    });
    beforeEach(async () => {
        clock = Date.parse('2026-11-17T00:00:00Z');
        await pool.query("UPDATE journal_places SET pinned=false,active_until='epoch'");
        await pool.query(
            "UPDATE site_inference_configs SET version=1,enabled=true WHERE id='site'",
        );
    });
    afterAll(async () => {
        await pool?.end();
        await admin?.query(`DROP SCHEMA ${schema} CASCADE`);
        await admin?.end();
    });
    function setup(
        options: {
            model?: ReturnType<typeof syntheticModel>;
            loadChange?: (e: ReturnType<typeof generationFixture>['evidence']) => void;
            knowledge?: typeof syntheticKnowledge;
            execute?: typeof executeLeasedJournalGeneration;
        } = {},
    ) {
        const errors: unknown[] = [];
        const id = `geonames:${++next}`;
        const model = options.model ?? syntheticModel();
        const store = createGenerationStore({ pool, now });
        let loads = 0;
        const parameters = { sunsetParameters: generationFixture().sunsetParameters };
        const scheduler = createJournalScheduler({
            store,
            synchronizePins: false,
            parameters,
            onError: (error) => errors.push(error),
            knowledge: options.knowledge ?? knowledge,
            execute: options.execute,
            model: model.model,
            clock: () => clock,
            checkConfig: async () => {},
            load: async ({ location: target }) => {
                loads++;
                const e = generationFixture().evidence;
                e.target = target;
                e.samplingPlan.points[0].id = 'observer';
                for (const s of e.series) {
                    s.pointId = 'observer';
                    s.fetchedAt = now().toISOString();
                    s.checkedAt = now().toISOString();
                }
                options.loadChange?.(e);
                return {
                    evidence: e,
                    checkedAt: now().toISOString(),
                    availability: weatherAvailability(e),
                    validation: createWeatherValidation(e, clock, []),
                };
            },
        });
        return {
            id,
            model,
            store,
            scheduler,
            errors,
            parameters,
            get loads() {
                return loads;
            },
            visit: () => registerJournalVisit(store, id, resolver),
            key: { placeId: id, localDate: '2026-11-17' },
        };
    }
    async function drainChecks(s: ReturnType<typeof setup>) {
        while (await s.scheduler.checkOne()) {}
    }
    it('first visit is durable/deduplicated and shares one immutable issue; same weather reuses it without a model call', async () => {
        const s = setup();
        const visits = await Promise.all(Array.from({ length: 12 }, () => s.visit()));
        expect(visits.filter((v) => v.check.created)).toHaveLength(1);
        expect(s.loads).toBe(0);
        await drainChecks(s);
        const initial = await s.store.read(s.key);
        expect(initial.status === 'available' && initial.generation.identity).toBeTruthy();
        expect(await s.scheduler.generateOne()).toMatchObject({ acquired: true, result: true });
        const view = await s.scheduler.reader.read(s.key);
        expect(view.status).toBe('published');
        expect('backgroundUpdating' in view && view.backgroundUpdating).toBe(false);
        expect(view.body?.mode).toBe('ai');
        const calls = s.model.calls.length;
        const generatedAt = 'contentGeneratedAt' in view ? view.contentGeneratedAt : null;
        clock += 3600000;
        await s.scheduler.tick();
        const updating = await s.scheduler.reader.read(s.key);
        expect(updating.status).toBe('published');
        expect('backgroundUpdating' in updating && updating.backgroundUpdating).toBe(true);
        expect(updating.edition?.id).toBe(view.edition?.id);
        await drainChecks(s);
        const reused = await s.scheduler.reader.read(s.key);
        expect(reused.status).toBe('published');
        expect('backgroundUpdating' in reused && reused.backgroundUpdating).toBe(false);
        expect('contentGeneratedAt' in reused && reused.contentGeneratedAt).toBe(generatedAt);
        expect('weatherCheckedAt' in reused && reused.weatherCheckedAt).toBe(now().toISOString());
        expect(s.model.calls).toHaveLength(calls);
        expect(
            (await pool.query('SELECT count(*) FROM journal_editions WHERE place_id=$1', [s.id]))
                .rows[0].count,
        ).toBe('1');
    });
    it('weather numbers can change while valid judgments and prose are reused; changed judgment replaces the target', async () => {
        clock = Date.parse('2026-11-17T00:00:00Z');
        let wind = 2;
        const s = setup({
            loadChange: (e) => {
                for (const series of e.series.filter((v) => v.field === 'windSpeed'))
                    for (const sample of series.samples) sample.value = wind;
            },
        });
        await s.visit();
        await drainChecks(s);
        await s.scheduler.generateOne();
        const first = await s.scheduler.reader.read(s.key);
        expect(first.status).toBe('published');
        const calls = s.model.calls.length;
        clock += 3600000;
        wind = 2.1;
        await s.scheduler.tick();
        await drainChecks(s);
        const second = await s.scheduler.reader.read(s.key);
        expect(second.status).toBe('published');
        expect(s.model.calls).toHaveLength(calls);
        expect('auditId' in second && second.auditId).toBeTruthy();
        clock += 3600000;
        wind = 30;
        await s.scheduler.tick();
        await drainChecks(s);
        const risk = await s.scheduler.reader.read(s.key);
        expect(risk.status).not.toBe('published');
        expect(risk.body?.risks.length).toBeGreaterThan(0);
        expect(risk.body?.timeline.mainWindowIds).toEqual([]);
    });
    it('72h exact boundary pauses, a real revisit resumes and pins survive without visit renewal', async () => {
        clock = Date.parse('2026-11-17T00:00:00Z');
        const s = setup();
        await s.visit();
        clock += 71 * 3600000;
        await s.visit();
        const extended = (await s.store.listActivePlaces()).find((p) => p.placeId === s.id)!;
        expect(extended.activeUntil).toBe(new Date(clock + 72 * 3600000).toISOString());
        clock += 72 * 3600000;
        expect((await s.store.listActivePlaces()).some((p) => p.placeId === s.id)).toBe(false);
        await s.scheduler.tick();
        expect((await s.store.read(s.key)).status).toBe('available');
        await s.visit();
        expect((await s.store.listActivePlaces()).some((p) => p.placeId === s.id)).toBe(true);
        const ids = PROVINCIAL_CAPITALS.map(([, n]) => `geonames:${n}`);
        await synchronizePinnedPlaces(s.store, resolver, ids);
        expect((await s.store.listActivePlaces()).filter((p) => p.pinned)).toHaveLength(23);
        const pinned = (await s.store.listActivePlaces()).find((p) => p.placeId === ids[0])!;
        expect(pinned.lastVisitedAt).toBeNull();
        await synchronizePinnedPlaces(s.store, resolver, []);
        expect((await s.store.listActivePlaces()).filter((p) => p.pinned)).toHaveLength(0);
    });
    it('global generation slot excludes another instance and releases after failure', async () => {
        const s = setup();
        let release!: () => void;
        const held = withGenerationSlot(
            s.store,
            async () =>
                new Promise((resolve) => {
                    release = () => resolve(true);
                }),
        );
        await vi.waitFor(() => expect(release).toBeTypeOf('function'));
        expect(await withGenerationSlot(s.store, async () => false)).toEqual({ acquired: false });
        release();
        await held;
        await expect(
            withGenerationSlot(s.store, async () => {
                throw Error('injected');
            }),
        ).rejects.toThrow('injected');
        expect(await withGenerationSlot(s.store, async () => true)).toEqual({
            acquired: true,
            result: true,
        });
    });
    it('same-hour temporal invalidation is persistently deduplicated, re-evaluated at dequeue, and leaves the real weather clock intact', async () => {
        const model = syntheticModel((request) => {
            if (request.purpose !== 'journal-editorial') return;
            const output = outputFor(request) as {
                sections: {
                    short: string;
                }[];
            };
            output.sections[0].short = '现在先选主体，再整理画面。';
            return output;
        });
        const s = setup({ model });
        clock = Date.parse('2026-11-16T22:20:00Z');
        await s.visit();
        await drainChecks(s);
        await s.scheduler.generateOne();
        const before = await s.store.read(s.key);
        expect(before.status === 'available' && before.edition).toBeTruthy();
        if (before.status !== 'available' || !before.latest || !before.edition)
            throw Error('missing issue');
        const artifact = await s.store.getEvidence(before.latest.evidenceId);
        const boundary = artifact!.analysis.models.photography.windows
            .map((w) => Date.parse(w.range.end))
            .filter((t) => t > clock && t < Math.floor(clock / 3600000) * 3600000 + 3600000)
            .sort()[0];
        expect(boundary).toBeDefined();
        clock = boundary + 1000;
        const views = await Promise.all(
            Array.from({ length: 6 }, () => s.scheduler.reader.read(s.key)),
        );
        expect(views.every((v) => v.body?.mode === 'foundation')).toBe(true);
        expect(
            (
                await pool.query(
                    'SELECT count(*) FROM journal_refresh_requests WHERE place_id=$1',
                    [s.id],
                )
            ).rows[0].count,
        ).toBe('1');
        const waiting = (
            await pool.query(
                'SELECT requested_at FROM journal_refresh_requests WHERE place_id=$1',
                [s.id],
            )
        ).rows[0].requested_at;
        clock += 30000;
        await s.scheduler.refreshBeforeClaim(s.id);
        const after = await s.store.read(s.key);
        if (after.status !== 'available') throw Error('storage');
        expect(after.latest?.weatherCheckedAt).toBe(before.latest.weatherCheckedAt);
        expect(after.generation.identity).not.toBe(before.generation.identity);
        const newEvidence = await s.store.getEvidence(after.generation.evidenceId!);
        expect(newEvidence!.analysis.models.photography.assessedAt).toBe(
            new Date(clock + 8 * 3600000).toISOString().replace('Z', '+08:00'),
        );
        expect(
            (
                await pool.query(
                    'SELECT requested_at FROM journal_refresh_requests WHERE place_id=$1',
                    [s.id],
                )
            ).rows[0].requested_at,
        ).toEqual(waiting);
        const version = after.generation.version;
        await s.scheduler.reader.read(s.key);
        await s.scheduler.refreshBeforeClaim(s.id);
        const final = await s.store.read(s.key);
        expect(final.status === 'available' && final.generation.version).toBe(version);
    });
    it('source expiry, config revocation and cross-day reads produce complete foundations without weather/model calls', async () => {
        const s = setup();
        await s.visit();
        await drainChecks(s);
        await s.scheduler.generateOne();
        const calls = s.model.calls.length;
        const loads = s.loads;
        await pool.query("UPDATE site_inference_configs SET enabled=false WHERE id='site'");
        const revoked = await s.scheduler.reader.read(s.key);
        expect(revoked.body?.mode).toBe('foundation');
        expect(revoked.body?.genres).toHaveLength(3);
        await pool.query("UPDATE site_inference_configs SET enabled=true WHERE id='site'");
        clock += 3 * 3600000 + 1;
        const expired = await s.scheduler.reader.read(s.key);
        expect(expired.body?.mode).toBe('foundation');
        expect(expired.body?.timeline.mainWindowIds).toEqual([]);
        clock = Date.parse('2026-11-17T16:00:00Z');
        const tomorrow = await s.scheduler.reader.read({ placeId: s.id, localDate: '2026-11-18' });
        expect(tomorrow.edition).toBeNull();
        expect(tomorrow.body?.genres).toHaveLength(3);
        expect(s.loads).toBe(loads);
        expect(s.model.calls).toHaveLength(calls);
    });
    it('services every one of 23 fixed places through the real fair queue with synthetic model calls', async () => {
        const start = performance.now();
        const s = setup();
        const ids = PROVINCIAL_CAPITALS.map(([, id]) => `geonames:${id}`);
        await synchronizePinnedPlaces(s.store, resolver, ids);
        await s.scheduler.tick();
        await drainChecks(s);
        for (let i = 0; i < ids.length; i++)
            expect(await s.scheduler.generateOne()).toMatchObject({ acquired: true, result: true });
        const published = (
            await pool.query(
                "SELECT place_id FROM journal_editions WHERE place_id=ANY($1) AND local_date='2026-11-17'",
                [ids],
            )
        ).rows;
        expect(new Set(published.map((p) => p.place_id)).size).toBe(23);
        const metrics = (await queueMetrics(s.store)).filter((q) => ids.includes(q.place_id));
        expect(metrics).toHaveLength(23);
        expect(metrics.every((q) => Number(q.successful_editions) >= 1)).toBe(true);
        console.log(
            JSON.stringify({
                event: 'T10-23-place-synthetic',
                durationMs: performance.now() - start,
                published: published.length,
                providerCalls: 0,
                syntheticModelCalls: s.model.calls.length,
                maximumQueueAgeMs: Math.max(...metrics.map((q) => Number(q.queue_age_ms ?? 0))),
            }),
        );
    }, 120000);
    it('v5 restores refresh provenance and audit while quarantining execution; rehashed orphan and computation tampering are rejected', async () => {
        const s = setup();
        await s.visit();
        await drainChecks(s);
        await s.scheduler.generateOne();
        const state = await s.store.read(s.key);
        if (state.status !== 'available' || !state.latest) throw Error('state');
        const expected = targetSnapshot(state)!;
        await requestRefresh(
            s.store,
            s.key,
            expected,
            state.edition!.digest,
            'test-time-event',
            'time',
        );
        clock += 60000;
        await s.scheduler.refreshBeforeClaim(s.id);
        await s.store.requestWeatherRecheck(
            s.key,
            { evidenceId: state.latest.evidenceId, checkSequence: state.latest.checkSequence },
            digest('backup-supplemental'),
        );
        await s.scheduler.checkOne();
        const backup = await exportJournalBackup(s.store);
        for (const [name, rows] of Object.entries(backup.tables))
            if (name === 'journal_places')
                backup.tables.journal_places = rows.filter((r) => r.id === s.id);
            else if (rows.some((r) => 'place_id' in r))
                (backup.tables as Record<string, Record<string, unknown>[]>)[name] = rows.filter(
                    (r) => r.place_id === s.id,
                );
        const jobs = new Set(backup.tables.journal_jobs.map((j) => j.id));
        for (const name of [
            'journal_attempts',
            'journal_candidates',
            'journal_generation_analysis',
        ] as const)
            backup.tables[name] = backup.tables[name].filter((r) => jobs.has(r.job_id));
        const objects = new Set(
            backup.tables.journal_evidence.flatMap((e) => [
                e.weather_object_digest,
                e.analysis_object_digest,
            ]),
        );
        backup.tables.journal_artifact_objects = backup.tables.journal_artifact_objects.filter(
            (o) => objects.has(o.digest),
        );
        const { checksum: oldChecksum, ...backupContent } = backup;
        void oldChecksum;
        backup.checksum = digest(backupContent);
        expect(backup.schemaVersion).toBe('journal-backup-v5');
        const destination = `journal_runtime_restore_${randomUUID().replaceAll('-', '')}`;
        await admin.query(`CREATE SCHEMA ${destination}`);
        const targetPool = new Pool({
            connectionString: url,
            options: `-c search_path=${destination}`,
        });
        try {
            const dir = new URL('../../src/server/workspace/migrations/', import.meta.url);
            for (const f of (await readdir(dir)).filter((f) => /^\d+_[\w-]+\.sql$/.test(f)).sort())
                await targetPool.query(await readFile(new URL(f, dir), 'utf8'));
            const restored = createGenerationStore({ pool: targetPool, now });
            for (const mutate of [
                (b: typeof backup) => {
                    b.tables.journal_refresh_requests = [];
                },
                (b: typeof backup) => {
                    b.tables.journal_refresh_requests.find(
                        (r) => r.place_id === s.id,
                    )!.check_sequence = 99;
                },
                (b: typeof backup) => {
                    const r = b.tables.journal_refresh_requests.find((r) => r.place_id === s.id)!;
                    r.result_job_id = randomUUID();
                },
                (b: typeof backup) => {
                    const r = b.tables.journal_refresh_requests.find((r) => r.place_id === s.id)!;
                    r.reason = 'authority';
                },
                (b: typeof backup) => {
                    b.tables.journal_checks.find(
                        (c) => c.place_id === s.id && Number(c.check_revision) > 0,
                    )!.recheck_event = '0'.repeat(64);
                },
                (b: typeof backup) => {
                    b.tables.journal_checks.find(
                        (c) => c.place_id === s.id && Number(c.check_revision) > 0,
                    )!.recheck_reason = 'f'.repeat(64);
                },
                (b: typeof backup) => {
                    b.tables.journal_checks.find(
                        (c) => c.place_id === s.id && Number(c.check_revision) > 0,
                    )!.recheck_of_sequence = 99;
                },
            ]) {
                const bad = structuredClone(backup);
                mutate(bad);
                const { checksum, ...body } = bad;
                void checksum;
                bad.checksum = digest(body);
                await expect(
                    restoreJournalBackup(restored, bad, { authority: pool, isolatedTarget: true }),
                ).rejects.toMatchObject({ code: 'RESTORE_INVALID' });
                expect(
                    (await targetPool.query('SELECT count(*) FROM journal_places')).rows[0].count,
                ).toBe('0');
            }
            await restoreJournalBackup(restored, backup, { authority: pool, isolatedTarget: true });
            expect(
                (
                    await targetPool.query(
                        "SELECT count(*) FROM journal_jobs WHERE status<>'superseded' OR lease_token IS NOT NULL",
                    )
                ).rows[0].count,
            ).toBe('0');
            const restoredState = await restored.read(s.key);
            expect(
                restoredState.status === 'available' && restoredState.generation.identity,
            ).toBeNull();
            expect(
                (
                    await targetPool.query(
                        'SELECT count(*) FROM journal_refresh_requests WHERE consumed_at IS NULL',
                    )
                ).rows[0].count,
            ).toBe('0');
            const view = await createJournalReader(restored, {
                knowledge,
                parameters: { sunsetParameters: generationFixture().sunsetParameters },
            }).read(s.key);
            expect(view.body?.genres).toHaveLength(3);
        } finally {
            await targetPool.end();
            await admin.query(`DROP SCHEMA ${destination} CASCADE`);
        }
    });
    it('same-hour expired source recheck retains fresh fields and clocks and is bounded after a completed supplemental check', async () => {
        const s = setup({
            loadChange: (e) => {
                const wind = e.series.find((s) => s.field === 'windSpeed')!;
                const fresh = structuredClone(wind);
                fresh.id = 'fresh-wind';
                fresh.sourceId = 'fresh-weather';
                e.series.push(fresh);
                wind.fetchedAt = new Date(clock - 4 * 3600000).toISOString();
                e.comparisons.push({
                    id: 'expired-comparison',
                    evidenceIds: [wind.id, fresh.id],
                    field: 'windSpeed',
                    pointId: 'observer',
                    validTime: wind.samples[8].validTime,
                    validRange: null,
                    difference: 20,
                    independent: true,
                    commonUpstream: [],
                    diverged: true,
                    threshold: 5,
                });
            },
        });
        await s.visit();
        await drainChecks(s);
        const read = await s.scheduler.reader.read(s.key);
        expect(read.body?.mode).toBe('foundation');
        expect(read.body?.unknowns.some((s) => s.includes('来源分歧'))).toBe(false);
        expect(
            read.body?.facts.some((f) => f.id.includes('visibility') && f.text.includes('25000')),
        ).toBe(true);
        const checks = (
            await pool.query(
                'SELECT check_hour,check_revision,sequence,checked_at FROM journal_checks WHERE place_id=$1 ORDER BY check_revision',
                [s.id],
            )
        ).rows;
        expect(checks).toHaveLength(2);
        expect(checks[0].check_hour).toBe(checks[1].check_hour);
        expect(checks[1].check_revision).toBe(1);
        expect(Number(checks[1].sequence)).toBeGreaterThan(Number(checks[0].sequence));
        const loads = s.loads;
        await Promise.all(Array.from({ length: 4 }, () => s.scheduler.reader.read(s.key)));
        await drainChecks(s);
        expect(s.loads).toBe(loads);
        expect(s.model.calls).toHaveLength(0);
        clock += 3600000;
        await s.scheduler.tick();
        await drainChecks(s);
        const current = await s.store.read(s.key);
        expect(current.status === 'available' && current.latest!.checkSequence).toBeGreaterThan(
            Number(checks[1].sequence),
        );
    });
    it('disabled configuration still refreshes real weather and full deterministic foundations, then re-enabling requests a real check', async () => {
        const s = setup();
        await pool.query("UPDATE site_inference_configs SET enabled=false WHERE id='site'");
        await s.visit();
        await drainChecks(s);
        const disabled = await s.scheduler.reader.read(s.key);
        expect(disabled.body?.genres).toHaveLength(3);
        expect(disabled.body?.mode).toBe('foundation');
        expect(s.loads).toBe(1);
        expect(s.model.calls).toHaveLength(0);
        const state = await s.store.read(s.key);
        expect(state.status === 'available' && state.generation.identity).toBeNull();
        await pool.query("UPDATE site_inference_configs SET enabled=true WHERE id='site'");
        await s.scheduler.reader.read(s.key);
        await drainChecks(s);
        expect(s.loads).toBe(2);
        await s.scheduler.generateOne();
        expect((await s.scheduler.reader.read(s.key)).status).toBe('published');
    });
    it('config revocation between the initial knowledge check and final read guard cannot return stale AI copy', async () => {
        const s = setup();
        await s.visit();
        await drainChecks(s);
        await s.scheduler.generateOne();
        const racingKnowledge = {
            retrieve: async () => [],
            assert: async () => {
                await pool.query("UPDATE site_inference_configs SET enabled=false WHERE id='site'");
            },
        };
        const view = await createJournalReader(s.store, {
            knowledge: racingKnowledge,
            parameters: { sunsetParameters: generationFixture().sunsetParameters },
        }).read(s.key);
        expect(view.body?.mode).toBe('foundation');
        expect(view.edition).toBeNull();
        expect(view).not.toHaveProperty('archivedEdition');
    });
    it('four failures obey 1/5/15-minute retry waits and repeated reads do not restart the exhausted cycle', async () => {
        const model = syntheticModel(() => {
            throw new SiteModelError('SITE_MODEL_UNAVAILABLE');
        });
        const s = setup({ model });
        await s.visit();
        await drainChecks(s);
        const ids = (
            await pool.query("SELECT id FROM journal_jobs WHERE place_id=$1 AND kind='generate'", [
                s.id,
            ])
        ).rows;
        for (const wait of [60000, 300000, 900000, 0]) {
            const started = clock;
            await s.scheduler.generateOne();
            const job = await s.store.inspectJob(ids[0].id);
            expect(job!.status).toBe(wait ? 'retry_wait' : 'failed');
            if (wait) expect(Date.parse(job!.availableAt)).toBe(started + wait);
            clock += wait;
        }
        for (let i = 0; i < 3; i++) await s.scheduler.reader.read(s.key);
        expect((await s.store.inspectJob(ids[0].id))!.attempt).toBe(4);
        expect((await s.store.inspectJob(ids[0].id))!.retryCycle).toBe(0);
        expect(await s.scheduler.generateOne()).toMatchObject({ acquired: true, result: false });
    });
    it('changed weather cancels a long in-flight call, keeps its retired audit, and rejects its old publication rights', async () => {
        let started!: () => void;
        let wind = 2;
        const dispatched = new Promise<void>((resolve) => (started = resolve));
        const model = syntheticModel(async (request) => {
            started();
            return new Promise((_resolve, reject) =>
                request.signal!.addEventListener(
                    'abort',
                    () => reject(new SiteModelError('SITE_MODEL_CANCELLED')),
                    { once: true },
                ),
            );
        });
        const s = setup({
            model,
            loadChange: (e) => {
                for (const series of e.series.filter((s) => s.field === 'windSpeed'))
                    for (const sample of series.samples) sample.value = wind;
            },
        });
        await s.visit();
        await drainChecks(s);
        const old = (
            await pool.query("SELECT id FROM journal_jobs WHERE place_id=$1 AND kind='generate'", [
                s.id,
            ])
        ).rows[0];
        const running = s.scheduler.generateOne();
        await dispatched;
        clock += 3600000;
        wind = 30;
        await s.scheduler.tick();
        await drainChecks(s);
        await running;
        expect((await s.store.inspectJob(old.id))!.status).toBe('superseded');
        const audit = (
            await pool.query('SELECT payload FROM journal_generation_analysis WHERE job_id=$1', [
                old.id,
            ])
        ).rows;
        expect(audit).toHaveLength(1);
        expect(audit[0].payload.failure).toBe('cancelled');
        expect((await s.scheduler.reader.read(s.key)).body?.timeline.mainWindowIds).toEqual([]);
    });
    it('knowledge revocation at the final read boundary returns a foundation and no archived prose', async () => {
        await pool.query(
            'INSERT INTO knowledge_sources(id,current_version,active) VALUES($1,$2,true) ON CONFLICT(id) DO UPDATE SET active=true',
            [corpus.source.id, corpus.source.version],
        );
        await pool.query(
            'INSERT INTO knowledge_versions(source_id,version,metadata) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
            [corpus.source.id, corpus.source.version, JSON.stringify(corpus.source)],
        );
        for (const chunk of corpus.chunks)
            await pool.query(
                'INSERT INTO knowledge_chunks(source_id,version,id,data) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
                [corpus.source.id, corpus.source.version, chunk.id, JSON.stringify(chunk)],
            );
        const s = setup({ knowledge: syntheticKnowledge });
        await s.visit();
        await drainChecks(s);
        await s.scheduler.generateOne();
        const original = await s.store.read(s.key);
        expect(
            original.status === 'available' && original.edition?.payload.body.knowledge.length,
        ).toBeGreaterThan(0);
        const racing = {
            ...syntheticKnowledge,
            assert: async () => {
                await pool.query('UPDATE knowledge_sources SET active=false WHERE id=$1', [
                    corpus.source.id,
                ]);
            },
        };
        const view = await createJournalReader(s.store, {
            knowledge: racing,
            parameters: { sunsetParameters: generationFixture().sunsetParameters },
        }).read(s.key);
        expect(view.body?.mode).toBe('foundation');
        expect(view.body?.knowledge).toEqual([]);
        expect(view.edition).toBeNull();
        expect(view).not.toHaveProperty('archivedEdition');
    });
    it('a late supplemental result cannot overwrite the following hourly check or revive its old target', async () => {
        const s = setup();
        await s.visit();
        await drainChecks(s);
        const before = await s.store.read(s.key);
        if (before.status !== 'available' || !before.latest) throw Error('before');
        await s.store.requestWeatherRecheck(
            s.key,
            { evidenceId: before.latest.evidenceId, checkSequence: before.latest.checkSequence },
            digest('late-source-event'),
        );
        const extra = await s.store.claim({
            kind: 'check',
            placeId: s.id,
            leaseMs: 60000,
            currentActiveOnly: true,
        });
        expect(extra).toBeTruthy();
        const old = await s.store.getEvidence(before.latest.evidenceId);
        clock += 3600000;
        await s.scheduler.tick();
        await drainChecks(s);
        const after = await s.store.read(s.key);
        if (after.status !== 'available' || !after.latest) throw Error('after');
        const input = {
            ...generationFixture(),
            evidence: old!.weather,
            now: now().toISOString(),
            pointId: 'observer',
        };
        await expect(
            s.store.completeCheck(extra!, prepareFoundationCheck(input)),
        ).rejects.toMatchObject({ code: 'LEASE_LOST' });
        expect(await s.store.read(s.key)).toMatchObject({
            latest: {
                evidenceId: after.latest.evidenceId,
                checkSequence: after.latest.checkSequence,
            },
        });
    });
    it('a long call whose current-action prose expires keeps immutable candidates and exhausts one bounded cycle', async () => {
        clock = Date.parse('2026-11-16T22:20:00Z');
        const model = syntheticModel((request) => {
            if (request.purpose !== 'journal-editorial') return;
            clock += 10 * 60000;
            const output = outputFor(request) as {
                sections: {
                    short: string;
                }[];
            };
            output.sections[0].short = '现在先选主体，再整理画面。';
            return output;
        });
        const s = setup({
            model,
            execute: async (store, lease, input, deps) => {
                await store.heartbeat(lease, 30 * 60000);
                return executeLeasedJournalGeneration(store, lease, input, deps);
            },
        });
        await s.visit();
        await drainChecks(s);
        const job = (
            await pool.query("SELECT id FROM journal_jobs WHERE place_id=$1 AND kind='generate'", [
                s.id,
            ])
        ).rows[0];
        for (const wait of [60000, 300000, 900000, 0]) {
            await s.scheduler.generateOne();
            const inspected = await s.store.inspectJob(job.id);
            expect(inspected!.status).toBe(wait ? 'retry_wait' : 'failed');
            if (wait) clock = Date.parse(inspected!.availableAt);
        }
        expect(
            (await pool.query('SELECT count(*) FROM journal_candidates WHERE job_id=$1', [job.id]))
                .rows[0].count,
        ).toBe('4');
        expect(
            (await pool.query('SELECT count(*) FROM journal_editions WHERE place_id=$1', [s.id]))
                .rows[0].count,
        ).toBe('0');
        expect((await s.store.inspectJob(job.id))!.attempt).toBe(4);
        for (let i = 0; i < 3; i++) await s.scheduler.reader.read(s.key);
        expect((await s.store.inspectJob(job.id))!.retryCycle).toBe(0);
    });
    it('same-hour config and full parameter authority refreshes publish successfully against an unchanged real weather check', async () => {
        const s = setup();
        await s.visit();
        await drainChecks(s);
        await s.scheduler.generateOne();
        const initial = await s.store.read(s.key);
        if (initial.status !== 'available' || !initial.latest) throw Error('initial');
        const clockChecked = initial.latest.weatherCheckedAt;
        const loads = s.loads;
        clock += 60000;
        await pool.query("UPDATE site_inference_configs SET version=2 WHERE id='site'");
        await s.scheduler.reader.read(s.key);
        await s.scheduler.generateOne();
        const config = await s.scheduler.reader.read(s.key);
        expect(config.status).toBe('published');
        expect(config.edition?.edition).toBe(2);
        expect('weatherCheckedAt' in config && config.weatherCheckedAt).toBe(clockChecked);
        clock += 60000;
        s.parameters.sunsetParameters!.parameterVersion = 'synthetic-current-parameters-v2';
        s.parameters.sunsetParameters!.minimumWindowMinutes += 1;
        await s.scheduler.reader.read(s.key);
        await s.scheduler.generateOne();
        const parameter = await s.scheduler.reader.read(s.key);
        expect(parameter.status).toBe('published');
        expect(parameter.edition?.edition).toBe(3);
        expect('weatherCheckedAt' in parameter && parameter.weatherCheckedAt).toBe(clockChecked);
        expect(s.loads).toBe(loads);
    });
    it('same-hour knowledge changes publish, and a following time refresh uses the new authority inputs rather than the old weather-check context', async () => {
        let version = 1;
        const gateway = {
            ...syntheticKnowledge,
            retrieve: async (...args: Parameters<typeof syntheticKnowledge.retrieve>) =>
                (await syntheticKnowledge.retrieve(...args)).map((entry) => ({
                    ...entry,
                    source: { ...entry.source, version },
                })),
        };
        await pool.query(
            'INSERT INTO knowledge_sources(id,current_version,active) VALUES($1,1,true) ON CONFLICT(id) DO UPDATE SET current_version=1,active=true',
            [corpus.source.id],
        );
        for (const v of [1, 2]) {
            await pool.query(
                'INSERT INTO knowledge_versions(source_id,version,metadata) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
                [corpus.source.id, v, JSON.stringify({ ...corpus.source, version: v })],
            );
            for (const c of corpus.chunks)
                await pool.query(
                    'INSERT INTO knowledge_chunks(source_id,version,id,data) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
                    [corpus.source.id, v, c.id, JSON.stringify(c)],
                );
        }
        const s = setup({ knowledge: gateway });
        await s.visit();
        await drainChecks(s);
        await s.scheduler.generateOne();
        const initial = await s.store.read(s.key);
        if (initial.status !== 'available' || !initial.latest) throw Error('initial');
        const checkedAt = initial.latest.weatherCheckedAt;
        const loads = s.loads;
        version = 2;
        clock += 60000;
        await pool.query('UPDATE knowledge_sources SET current_version=2 WHERE id=$1', [
            corpus.source.id,
        ]);
        await s.scheduler.reader.read(s.key);
        await s.scheduler.generateOne();
        const changed = await s.scheduler.reader.read(s.key);
        expect(changed.status).toBe('published');
        expect(changed.edition?.edition).toBe(2);
        expect(changed.body?.knowledge.every((k) => k.entry.source.version === 2)).toBe(true);
        const context = await s.store.read(s.key);
        if (context.status !== 'available' || !context.edition) throw Error('context');
        await requestRefresh(
            s.store,
            s.key,
            targetSnapshot(context)!,
            context.edition.digest,
            digest('post-authority-time'),
            'time',
        );
        clock += 60000;
        await s.scheduler.generateOne();
        const afterTime = await s.scheduler.reader.read(s.key);
        expect(afterTime.status).toBe('published');
        expect(afterTime.edition?.edition).toBe(3);
        expect('weatherCheckedAt' in afterTime && afterTime.weatherCheckedAt).toBe(checkedAt);
        expect(s.loads).toBe(loads);
        const backup = await exportJournalBackup(s.store);
        expect(
            backup.tables.journal_refresh_requests.some(
                (r) => r.place_id === s.id && r.reason === 'authority',
            ),
        ).toBe(true);
        expect(
            backup.tables.journal_refresh_requests.some(
                (r) => r.place_id === s.id && r.reason === 'time',
            ),
        ).toBe(true);
    });
    it('time/authority refresh rejects forged weather-content and evidence-schema identities before saving anything', async () => {
        const s = setup();
        await s.visit();
        await drainChecks(s);
        const state = await s.store.read(s.key);
        if (state.status !== 'available' || !state.latest) throw Error('state');
        const expected = targetSnapshot(state)!;
        const eventId = await requestRefresh(
            s.store,
            s.key,
            expected,
            state.generation.identity!,
            digest('invalid-identity'),
            'time',
        );
        const completed = await s.store.getCompletedCheck(s.key, state.latest.checkSequence);
        clock += 60000;
        const input = {
            ...generationFixture(),
            evidence: completed!.weather,
            now: now().toISOString(),
            pointId: 'observer',
        };
        const prepared = await prepareJournalCheck(input, {
            knowledge,
            checkConfig: async () => {},
            clock: () => clock,
        });
        const inputs = (await computationInputs(s.store, state.latest.evidenceId))!;
        const baseline = {
            eventId,
            expected,
            weather: prepared.weather,
            analysis: prepared.analysis,
            projection: prepared.projection,
            versions: prepared.generation,
            computationInputs: inputs,
        };
        for (const poisoned of [
            {
                ...baseline,
                computationInputs: {
                    ...inputs,
                    weatherContentIdentity: `weather:${'0'.repeat(64)}`,
                },
            },
            { ...baseline, versions: { ...prepared.generation, evidence: 'forged-evidence-v9' } },
        ])
            await expect(s.store.refreshTimeTarget(s.key, poisoned)).rejects.toMatchObject({
                code: 'INVALID_PUBLIC_PAYLOAD',
            });
        expect(await s.store.read(s.key)).toMatchObject({
            generation: {
                version: expected.generationVersion,
                identity: expected.identity,
                evidenceId: expected.generationEvidenceId,
            },
        });
        clock += 3600000;
        await s.scheduler.tick();
        await drainChecks(s);
        const current = await s.store.read(s.key);
        const beforeObjects = (await pool.query('SELECT count(*) FROM journal_artifact_objects'))
            .rows[0].count;
        await expect(s.store.refreshTimeTarget(s.key, baseline)).rejects.toMatchObject({
            code: 'TARGET_CHANGED',
        });
        expect(
            (await pool.query('SELECT count(*) FROM journal_artifact_objects')).rows[0].count,
        ).toBe(beforeObjects);
        expect(current.status === 'available' && current.latest!.checkSequence).toBeGreaterThan(
            expected.checkSequence,
        );
    });
    it('a failed fixed-place source resolution leaves ordinary active-place checks executable and retries the full fixed list later', async () => {
        const s = setup();
        await s.visit();
        const sync = vi.fn(async () => {
            throw Object.assign(Error('geocoding unavailable'), { code: 'LOCATION_UNAVAILABLE' });
        });
        const scheduler = createJournalScheduler({ store: s.store, pinSynchronizer: sync });
        expect(await scheduler.tick()).toMatchObject({ activePlaces: 1 });
        expect(sync).toHaveBeenCalledTimes(1);
        await s.scheduler.checkOne();
        expect(await s.store.read(s.key)).toMatchObject({ latest: { checkSequence: 9 } });
        await scheduler.tick();
        expect(sync).toHaveBeenCalledTimes(2);
    });
    it('only current enabled model retries schedule wakeups; disabled model work waits while check retries continue', async () => {
        const s = setup();
        await s.visit();
        await drainChecks(s);
        const generate = await s.store.claim({
            kind: 'generate',
            placeId: s.id,
            currentActiveOnly: true,
            leaseMs: 60000,
        });
        await s.store.failAttempt(generate!, { code: 'upstream-unavailable' });
        clock += 60000;
        expect(await nextRetryAt(s.store)).toEqual(now());
        await pool.query("UPDATE site_inference_configs SET enabled=false WHERE id='site'");
        expect(await nextRetryAt(s.store)).toBeNull();
        await pool.query("UPDATE site_inference_configs SET enabled=true WHERE id='site'");
        expect(await nextRetryAt(s.store)).toEqual(now());
        await pool.query("UPDATE site_inference_configs SET enabled=false WHERE id='site'");
        clock += 3600000;
        await s.store.enqueueCurrentCheck(s.id);
        const check = await s.store.claim({
            kind: 'check',
            placeId: s.id,
            currentActiveOnly: true,
            leaseMs: 60000,
        });
        await s.store.failAttempt(check!, { code: 'upstream-unavailable' });
        expect(await nextRetryAt(s.store)).toEqual(new Date(clock + 60000));
        await pool.query('UPDATE journal_places SET active_until=$2 WHERE id=$1', [
            s.id,
            new Date(clock - 1),
        ]);
        expect(await nextRetryAt(s.store)).toBeNull();
    });
    it('cross-instance heartbeat revocation preserves the cancelled call audit without local cancellation', async () => {
        let dispatched!: () => void;
        const ready = new Promise<void>(resolve => { dispatched = resolve; });
        const model = syntheticModel(async request => {
            dispatched();
            return new Promise((_resolve, reject) => {
                request.signal!.addEventListener('abort', () => reject(new SiteModelError('SITE_MODEL_CANCELLED')), { once: true });
            });
        });
        const s = setup({ model });
        await s.visit();
        await drainChecks(s);
        const original = await s.store.read(s.key);
        if (original.status !== 'available' || !original.generation.versions) throw Error('initial target');
        const job = (await pool.query("SELECT id FROM journal_jobs WHERE place_id=$1 AND kind='generate'", [s.id])).rows[0];
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        try {
            const running = s.scheduler.generateOne();
            await ready;
            await s.store.requireGeneration(s.key, { evidenceId: original.generation.evidenceId!, versions: { ...original.generation.versions, prompt: 'cross-instance-replacement' } });
            await vi.advanceTimersByTimeAsync(15000);
            await running;
            const audits = (await pool.query('SELECT payload,candidate_digest FROM journal_generation_analysis WHERE job_id=$1', [job.id])).rows;
            expect(audits).toHaveLength(1);
            expect(audits[0].payload.failure).toBe('lease-lost');
            expect(audits[0].payload.calls).toBe(1);
            expect(audits[0].candidate_digest).toBeNull();
        } finally {
            vi.useRealTimers();
        }
    });

});
