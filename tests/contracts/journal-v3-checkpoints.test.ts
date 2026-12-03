import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGenerationStore } from '../../src/server/journal/generation';
import type { V3Identity } from '../../src/server/journal/generation/v3/checkpoint';
import { digest, type Lease } from '../../src/server/journal/store/contracts';
import { createPgJournalV3CheckpointStore } from '../../src/server/journal/store/v3-checkpoints';
import { JOURNAL_V3_PROTOCOL } from '../../src/server/journal/generation/v3/contracts';
import { closeDatabase } from '../../src/server/workspace/db';
import { migrate } from '../../src/server/workspace/migrate';
import { generationFixture } from '../fixtures/journal-generation/synthetic';
import { chapter } from '../fixtures/journal-generation/v3';

vi.mock('server-only', () => ({}));

const testUrl = process.env.HIKARI_TEST_DATABASE_URL;
const database = testUrl ? describe : describe.skip;
const startedAt = Date.parse('2026-11-17T00:00:00.000Z');
const instant = (minutes: number) => new Date(startedAt + minutes * 60_000).toISOString();
const evidence = generationFixture('journal-v2-checkpoint-fixture').evidence;
type Claim = {identity: V3Identity; lease: Lease};
const targetDigest = ({placeId, localDate, evidenceId, configVersion, knowledgeDigest}: V3Identity) =>
    digest({placeId, localDate, evidenceId, configVersion, knowledgeDigest});

async function setupConfig(pool: Pool) {
    const profileId = randomUUID();
    await pool.query(`INSERT INTO site_inference_profiles (id, name, revision, provider, model, settings)
        VALUES ($1, 'checkpoint-fixture', 1, 'codex-subscription', 'fixture-model', '{}')`, [profileId]);
    await pool.query(`UPDATE site_inference_configs SET version=7, enabled=true, provider='codex-subscription', model='fixture-model',
        active_profile_id=$1, active_profile_revision=1 WHERE id='site'`, [profileId]);
}

async function setupKnowledge(pool: Pool) {
    await pool.query(`INSERT INTO knowledge_sources (id, current_version) VALUES ('reference', 1);
        INSERT INTO knowledge_versions (source_id, version, metadata) VALUES ('reference', 1, '{}'), ('reference', 2, '{}');
        INSERT INTO knowledge_chunks (source_id, version, id, data) VALUES ('reference', 1, 'window', '{}'), ('reference', 2, 'window', '{}');`);
}

async function claim(pool: Pool): Promise<Claim> {
    const jobId = randomUUID();
    const token = randomUUID();
    const {locationId: placeId, localDate} = evidence.target;
    const evidenceId = evidence.id;
    const generationVersion = 1;
    const configVersion = 7;
    const versions = {
        evidence: 'fixture-evidence', models: {fixture: '1'}, parameters: {fixture: '1'}, fusion: 'fixture-fusion',
        knowledge: 'fixture-knowledge', prompt: JOURNAL_V3_PROTOCOL, siteConfig: configVersion,
        knowledgeReferences: [{sourceId: 'reference', version: 1, chunkId: 'window'}],
    };
    const knowledgeDigest = digest(versions.knowledgeReferences);
    const identity: V3Identity = {jobId, placeId, localDate, generationVersion, evidenceId, configVersion,
        knowledgeDigest, protocolVersion: JOURNAL_V3_PROTOCOL};
    const targetIdentity = targetDigest(identity);
    const expiresAt = instant(20);
    await pool.query('INSERT INTO journal_places (id, target, pinned) VALUES ($1, $2, true) ON CONFLICT DO NOTHING', [placeId, evidence.target]);
    await pool.query('INSERT INTO journal_days (place_id, local_date) VALUES ($1, $2) ON CONFLICT DO NOTHING', [placeId, localDate]);
    await pool.query(`INSERT INTO journal_evidence (id, place_id, local_date, source_identity, weather, analysis, projection, captured_at)
        VALUES ($1, $2, $3, 'checkpoint-fixture', $4, '{}', '{}', $5) ON CONFLICT DO NOTHING`, [evidenceId, placeId, localDate, evidence, instant(0)]);
    const {rows: [job]} = await pool.query<{fence: string}>(`INSERT INTO journal_jobs (id, place_id, local_date, kind, dedupe_key,
        target_identity, generation_version, evidence_id, versions, status, attempt, fence, lease_token, lease_expires_at, available_at, created_at, updated_at)
        VALUES ($1, $2, $3, 'generate', $1::uuid::text, $4, $5, $6, $7, 'generating', 1, nextval('journal_fence_seq'), $8, $9, $10, $10, $10)
        RETURNING fence`, [jobId, placeId, localDate, targetIdentity, generationVersion, evidenceId, versions, token, expiresAt, instant(0)]);
    await pool.query(`UPDATE journal_days SET generation_version=$3, desired_identity=$4, generation_evidence_id=$5
        WHERE place_id=$1 AND local_date=$2`, [placeId, localDate, generationVersion, targetIdentity, evidenceId]);
    return {
        identity,
        lease: {jobId, placeId, localDate, generationVersion, evidenceId, versions, token, kind: 'generate',
            fence: Number(job.fence), attempt: 1, expiresAt},
    };
}

database('journal V3 checkpoints on isolated PostgreSQL', () => {
    let admin: Pool | undefined;
    let pool: Pool;
    let second: Pool;
    let schema: string;

    async function setup() {
        if (!testUrl || process.env.HIKARI_DATABASE_URL !== testUrl) throw new Error('Explicit isolated test database required');
        const url = new URL(testUrl);
        if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
            !(url.pathname.endsWith('_test') || url.pathname === '/hikari_test_v3_fix'))
            throw new Error('Loopback PostgreSQL test database required');
        admin = new Pool({connectionString: testUrl});
        schema = `checkpoint_${randomUUID().replaceAll('-', '')}`;
        await admin.query(`CREATE SCHEMA ${schema}`);
        url.searchParams.set('options', `-c search_path=${schema} -c statement_timeout=5000`);
        pool = new Pool({connectionString: url.href, max: 2});
        second = new Pool({connectionString: url.href, max: 1});
        vi.stubEnv('HIKARI_DATABASE_URL', url.href);
        await migrate();
        await setupConfig(pool);
        await setupKnowledge(pool);
    }

    afterEach(async () => {
        await closeDatabase();
        if (admin) {
            await pool?.end();
            await second?.end();
            await admin.query(`DROP SCHEMA ${schema} CASCADE`);
            await admin.end();
            admin = undefined;
        }
        vi.unstubAllEnvs();
    });

    it('opens separate V2 and V3 identities and restores V3 items on a second connection', async () => {
        await setup();
        const claimed = await claim(pool);
        const legacy = randomUUID(), i = claimed.identity;
        await pool.query(`INSERT INTO journal_v2_runs(run_id,job_id,place_id,local_date,generation_version,evidence_id,
            config_version,knowledge_digest,protocol_version,deadline_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'journal-pipeline-v2',$9)`,
            [legacy,i.jobId,i.placeId,i.localDate,i.generationVersion,i.evidenceId,i.configVersion,i.knowledgeDigest,instant(10)]);
        const identity = {...claimed.identity, protocolVersion: JOURNAL_V3_PROTOCOL} as const;
        const openStore = (db: Pool) => createPgJournalV3CheckpointStore({pool: db, identity, now: () => startedAt,
            assertLeaseAndAuthority: client => createGenerationStore({pool: db, now: () => new Date(startedAt)}).assertGenerationDispatch(client, claimed.lease)});
        const left = openStore(pool), right = openStore(second);
        const [a,b] = await Promise.all([left.open(identity,randomUUID(),instant(10)),right.open(identity,randomUUID(),instant(10))]);
        expect(a.runId).toEqual(b.runId);
        expect(a.runId).not.toEqual(legacy);
        await left.change(a.runId, s => {
            s.items.director = {key:'director', attempts:1, issues:['DIRECTOR_GOAL_COVERAGE'],plan:null,scopeDigest:digest({})};
        });
        await right.change(a.runId, s => {
            s.items['unit:portrait'] = {key:'unit:portrait',state:'FAILED',attempts:3,issues:['length'],draft:null,revision:null};
            s.items['chief-editor'] = {key:'chief-editor',state:'VERIFIED'};
        });
        const resumed = await right.open(identity,randomUUID(),instant(20));
        expect(resumed.deadlineAt).toBe(a.deadlineAt);
        expect(Object.keys(resumed.items).sort()).toEqual(['chief-editor','director','unit:portrait']);
        const physicalRows = async () => (await pool.query('SELECT item_key,state,repair_count,issues_json FROM journal_v2_items WHERE run_id=$1 ORDER BY item_key', [a.runId])).rows;
        expect(await physicalRows()).toEqual([
            {item_key:'chief-editor', state:'ACCEPTED', repair_count:0, issues_json:[]},
            {item_key:'director', state:'PENDING', repair_count:0, issues_json:['DIRECTOR_GOAL_COVERAGE']},
            {item_key:'unit:portrait', state:'FAILED', repair_count:2, issues_json:['length']},
        ]);
        const issues = Array.from({length:18}, (_, i) => 'issue-' + i);
        await left.change(a.runId, s => {
            s.items.director = {key:'director', attempts:2, issues, plan:null, scopeDigest:digest({})};
            s.items['unit:street'] = {key:'unit:street', state:'DRAFT', attempts:1, issues:[], draft:chapter, revision:null};
        });
        expect(await physicalRows()).toEqual(expect.arrayContaining([
            {item_key:'director', state:'PENDING', repair_count:1, issues_json:issues.slice(0, 16)},
            {item_key:'unit:street', state:'ACCEPTED', repair_count:0, issues_json:[]},
        ]));
        await right.change(a.runId, s => {
            s.items['unit:street'] = {key:'unit:street', state:'CORRECTION', attempts:2, issues:['length'], draft:chapter, revision:null};
        });
        expect(await physicalRows()).toContainEqual({item_key:'unit:street', state:'REPAIR_PENDING', repair_count:1, issues_json:['length']});
    });

    it('allows fenced terminal bookkeeping after expiry while rejecting item and assembly writes', async () => {
        await setup();
        const {identity, lease} = await claim(pool);
        let wallTime = startedAt;
        const authority = createGenerationStore({pool, now:() => new Date(wallTime)});
        const store = createPgJournalV3CheckpointStore({pool, identity, now:() => wallTime,
            assertLeaseAndAuthority: client => authority.assertGenerationDispatch(client, lease)});
        const {runId} = await store.open(identity, randomUUID(), instant(10));
        await store.change(runId, s => { s.items.director = {key:'director', attempts:0, issues:[], plan:null, scopeDigest:digest({})}; });
        wallTime = Date.parse(instant(10));
        const mutate = vi.fn();
        await expect(store.change(runId, mutate)).rejects.toThrow('JOURNAL_V3_DEADLINE');
        expect(mutate).not.toHaveBeenCalled();
        await store.close(runId, 'failed');
        await store.close(runId, 'superseded');
        const snapshot = await store.open(identity, randomUUID(), instant(20));
        expect(snapshot).toMatchObject({runId, deadlineAt:instant(10), progress:{status:'failed'}});
        expect((await pool.query('SELECT state,revision FROM journal_v2_items WHERE run_id=$1', [runId])).rows)
            .toEqual([{state:'PENDING', revision:1}]);
    });
});
