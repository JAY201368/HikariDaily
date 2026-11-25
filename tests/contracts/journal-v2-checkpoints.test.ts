import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { Pool, type PoolClient } from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGenerationStore, prepareJournalModels } from '../../src/server/journal/generation';
import { buildStablePrefix, compileCompactAnalysis, digestStablePrefix } from '../../src/server/journal/generation/v2/analysis';
import { buildCompactBrief } from '../../src/server/journal/generation/v2/brief';
import type {
    JournalV2CheckpointMutation, JournalV2Item, JournalV2RunIdentity,
} from '../../src/server/journal/generation/v2/checkpoint-port';
import { JOURNAL_V2_PROTOCOL } from '../../src/server/journal/generation/v2/contracts';
import { buildV2Foundation, fallbackDraft } from '../../src/server/journal/generation/v2/fallback';
import { migrateSiteModelProfiles } from '../../src/server/journal/model/profile-migration';
import { digest, fail, type Lease } from '../../src/server/journal/store/contracts';
import { createPgJournalCheckpointStore } from '../../src/server/journal/store/v2-checkpoints';
import { closeDatabase } from '../../src/server/workspace/db';
import { migrate } from '../../src/server/workspace/migrate';
import { generationFixture } from '../fixtures/journal-generation/synthetic';

vi.mock('server-only', () => ({}));

const testUrl = process.env.HIKARI_TEST_DATABASE_URL;
const database = testUrl ? describe : describe.skip;
const migrations = new URL('../../src/server/workspace/migrations/', import.meta.url);
const migration28 = '028_site_inference_profiles.sql';
const migration29 = '029_journal_v2_checkpoints.sql';
const startedAt = Date.parse('2026-11-17T00:00:00.000Z');
const instant = (minutes: number) => new Date(startedAt + minutes * 60_000).toISOString();
const evidence = generationFixture('journal-v2-checkpoint-fixture').evidence;
const meta = {repairCount: 0, contentDigest: null, issues: [], lastModel: null, lastUsage: null};
type Claim = {identity: JournalV2RunIdentity; lease: Lease};

function section(id: string, short = '沿窗光拍摄人物轮廓。'): Extract<JournalV2Item, {kind: 'section'}> {
    const payload = {short, full: '先从窗边取一张环境画面，再靠近拍摄主体的侧脸。', knowledgeKeys: []};
    return {...meta, kind: 'section', itemKey: `section:${id}`, groupId: 'overview', state: 'ACCEPTED',
        revision: 1, payload, contentDigest: digest(payload)};
}

const insert = (...items: JournalV2Item[]): JournalV2CheckpointMutation => ({items: items.map(next => ({expectedVersion: null, next}))});
const targetDigest = ({placeId, localDate, evidenceId, configVersion, knowledgeDigest}: JournalV2RunIdentity) =>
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
        knowledge: 'fixture-knowledge', prompt: JOURNAL_V2_PROTOCOL, siteConfig: configVersion,
        knowledgeReferences: [{sourceId: 'reference', version: 1, chunkId: 'window'}],
    };
    const knowledgeDigest = digest(versions.knowledgeReferences);
    const identity: JournalV2RunIdentity = {jobId, placeId, localDate, generationVersion, evidenceId, configVersion,
        knowledgeDigest, protocolVersion: JOURNAL_V2_PROTOCOL};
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

async function reclaim(pool: Pool, prior: Claim): Promise<Claim> {
    const token = randomUUID();
    const {rows: [row]} = await pool.query<{fence: string}>(`UPDATE journal_jobs SET fence=nextval('journal_fence_seq'),
        lease_token=$2, attempt=attempt+1 WHERE id=$1 RETURNING fence`, [prior.lease.jobId, token]);
    return {identity: prior.identity, lease: {...prior.lease, fence: Number(row.fence), token, attempt: prior.lease.attempt + 1}};
}

// Hold job and generation constant to exercise each authority dimension independently.
async function retarget(pool: Pool, previous: Claim, configVersion: number, knowledgeVersion: number): Promise<Claim> {
    const knowledgeReferences = [{sourceId: 'reference', version: knowledgeVersion, chunkId: 'window'}];
    const identity = {...previous.identity, configVersion, knowledgeDigest: digest(knowledgeReferences)};
    const versions = {...previous.lease.versions!, siteConfig: configVersion, knowledgeReferences};
    await pool.query(`WITH updated AS (UPDATE journal_jobs SET target_identity=$2, versions=$3 WHERE id=$1 RETURNING place_id, local_date)
        UPDATE journal_days d SET desired_identity=$2 FROM updated WHERE d.place_id=updated.place_id AND d.local_date=updated.local_date`,
    [identity.jobId, targetDigest(identity), versions]);
    return reclaim(pool, {identity, lease: {...previous.lease, versions}});
}

function bind(pool: Pool, claimed: Claim, now = () => startedAt, verified?: (client: PoolClient) => Promise<void>) {
    const generation = createGenerationStore({pool, now: () => new Date(now())});
    const store = createPgJournalCheckpointStore({pool, identity: claimed.identity, now, async assertLeaseAndAuthority(client, expected) {
        expect(expected).toEqual(claimed.identity);
        const result = await client.query(`SELECT 1 FROM journal_days WHERE place_id=$1 AND local_date=$2 AND generation_version=$3
            AND generation_evidence_id=$4 AND desired_identity=$5 FOR SHARE`,
        [expected.placeId, expected.localDate, expected.generationVersion, expected.evidenceId, targetDigest(expected)]);
        if (!result.rowCount) fail('TARGET_CHANGED');
        await generation.assertGenerationDispatch(client, claimed.lease);
        await verified?.(client);
    }});
    return {store, open: (deadlineAt = instant(15)) => store.open({identity: claimed.identity, proposedRunId: randomUUID(), deadlineAt})};
}

async function installThrough028(pool: Pool) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query('CREATE TABLE workspace_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
        for (const file of (await readdir(migrations)).filter(name => /^\d+_[\w-]+\.sql$/.test(name) && name <= migration28).sort()) {
            await client.query(await readFile(new URL(file, migrations), 'utf8'));
            if (file === migration28) await migrateSiteModelProfiles(client);
            await client.query('INSERT INTO workspace_migrations (version) VALUES ($1)', [file]);
        }
        await client.query('COMMIT');
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

database('journal V2 checkpoints on isolated PostgreSQL', () => {
    let admin: Pool | undefined;
    let pool: Pool;
    let second: Pool;
    let schema: string;

    async function setup(from028 = false) {
        if (!testUrl || process.env.HIKARI_DATABASE_URL !== testUrl) throw new Error('Explicit isolated test database required');
        const url = new URL(testUrl);
        if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !url.pathname.endsWith('_test'))
            throw new Error('Loopback PostgreSQL *_test database required');
        admin = new Pool({connectionString: testUrl});
        schema = `checkpoint_${randomUUID().replaceAll('-', '')}`;
        await admin.query(`CREATE SCHEMA ${schema}`);
        url.searchParams.set('options', `-c search_path=${schema} -c statement_timeout=5000`);
        pool = new Pool({connectionString: url.href, max: 2});
        second = new Pool({connectionString: url.href, max: 1});
        vi.stubEnv('HIKARI_DATABASE_URL', url.href);
        if (from028) await installThrough028(pool);
        else await migrate();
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

    it('applies 029 in a fresh schema and cascades item deletion without affecting its job', async () => {
        await setup();
        expect((await pool.query('SELECT 1 FROM workspace_migrations WHERE version=$1', [migration29])).rowCount).toBe(1);
        const first = await claim(pool);
        const {store, open} = bind(pool, first);
        const {run} = await open();
        expect(await store.compareAndSwap(run.runId, insert(section('headline')))).toBe('written');
        await pool.query('DELETE FROM journal_v2_runs WHERE run_id=$1', [run.runId]);
        expect((await pool.query('SELECT 1 FROM journal_v2_items WHERE run_id=$1', [run.runId])).rowCount).toBe(0);
        expect((await pool.query('SELECT 1 FROM journal_jobs WHERE id=$1', [first.identity.jobId])).rowCount).toBe(1);
    });

    it('upgrades a 028 schema without changing old data and replays both the runner and SQL safely', async () => {
        await setup(true);
        const first = await claim(pool);
        const oldRows = `SELECT to_jsonb(j) AS job, (SELECT to_jsonb(s) FROM site_inference_configs s) AS config,
            (SELECT to_jsonb(p) FROM site_inference_profiles p) AS profile, (SELECT to_jsonb(e) FROM journal_evidence e) AS evidence
            FROM journal_jobs j WHERE j.id=$1`;
        const {rows: before} = await pool.query(oldRows, [first.identity.jobId]);
        expect((await pool.query("SELECT to_regclass('journal_v2_runs') AS relation")).rows[0].relation).toBeNull();
        await migrate();
        const {store, open} = bind(pool, first);
        const {run} = await open();
        await store.compareAndSwap(run.runId, insert(section('headline')));
        const checkpoint = await store.load(run.runId);
        await migrate();
        await pool.query(await readFile(new URL(migration29, migrations), 'utf8'));
        expect((await pool.query(oldRows, [first.identity.jobId])).rows).toEqual(before);
        expect((await pool.query('SELECT 1 FROM workspace_migrations WHERE version=$1', [migration29])).rowCount).toBe(1);
        expect(await store.load(run.runId)).toEqual(checkpoint);
    });

    it('opens a single exact run on two sessions and lets disjoint same-group rows write independently', async () => {
        await setup();
        const first = await claim(pool);
        const left = bind(pool, first);
        const right = bind(second, first);
        const [a, b] = await Promise.all([left.open(), right.open()]);
        expect(a).toEqual(b);
        const runId = a.run.runId;
        const headline = section('headline');
        expect(await left.store.compareAndSwap(runId, insert(headline))).toBe('written');
        const light = insert(section('light'));
        expect((await Promise.all([left.store.compareAndSwap(runId, light), right.store.compareAndSwap(runId, light)])).sort())
            .toEqual(['already-applied', 'written']);

        const blocker = await pool.connect();
        let blocked: ReturnType<typeof left.store.compareAndSwap> | undefined;
        try {
            await blocker.query('BEGIN');
            await blocker.query("SELECT 1 FROM journal_v2_items WHERE run_id=$1 AND item_key='section:headline' FOR UPDATE", [runId]);
            const {rows: [owner]} = await blocker.query<{pid: number}>('SELECT pg_backend_pid() AS pid');
            const ready = Promise.withResolvers<number>();
            const writer = bind(pool, first, undefined, async client => {
                const {rows: [connection]} = await client.query<{pid: number}>('SELECT pg_backend_pid() AS pid');
                ready.resolve(connection.pid);
            });
            blocked = writer.store.compareAndSwap(runId, {items: [{expectedVersion: 1, next: {...headline, state: 'REPAIR_PENDING'}}]});
            const pid = await Promise.race([ready.promise, blocked.then(() => { throw new Error('Expected the headline write to wait'); })]);
            await expect.poll(async () => (await second.query('SELECT pg_blocking_pids($1) AS pids', [pid])).rows[0].pids)
                .toContain(owner.pid);
            expect(await right.store.compareAndSwap(runId, insert(section('lead')))).toBe('written');
        } finally {
            await blocker.query('ROLLBACK');
            blocker.release();
            expect(await blocked).toBe('written');
        }
        expect(await right.store.load(runId)).toMatchObject({run: {version: 1}, items: [
            {itemKey: headline.itemKey, revision: 1, version: 2, state: 'REPAIR_PENDING'},
            {itemKey: 'section:lead', revision: 1, version: 1, state: 'ACCEPTED'},
            {itemKey: 'section:light', revision: 1, version: 1, state: 'ACCEPTED'},
        ]});
    });

    it('enforces all CAS versions, exact concurrent receipts, and the new fence on every write', async () => {
        await setup();
        const first = await claim(pool);
        const left = bind(pool, first);
        const right = bind(second, first);
        const {run} = await left.open();
        const runId = run.runId;
        const headline = section('headline');
        const commit: JournalV2CheckpointMutation = {run: {expectedVersion: 1, next: {...run.progress, technicalRetriesUsed: 1}}, ...insert(headline)};
        expect((await Promise.all([left.store.compareAndSwap(runId, commit), right.store.compareAndSwap(runId, commit)])).sort())
            .toEqual(['already-applied', 'written']);
        expect(await right.store.compareAndSwap(runId, {...commit, ...insert(section('headline', '把人物放在窗帘边缘。'))})).toBe('conflict');
        expect(await left.store.compareAndSwap(runId, {...commit, ...insert(headline, section('lead'))})).toBe('conflict');

        const newLease = await reclaim(second, first);
        const resumed = bind(second, newLease);
        await expect(left.open()).rejects.toMatchObject({code: 'LEASE_LOST'});
        await expect(left.store.compareAndSwap(runId, commit)).rejects.toMatchObject({code: 'LEASE_LOST'});
        const repair = {...section('headline', '让人物面向一侧的散射光。'), revision: 2, repairCount: 1};
        expect(await resumed.store.compareAndSwap(runId, {items: [{expectedVersion: 1, next: repair}]})).toBe('written');
        expect(await resumed.store.compareAndSwap(runId, {items: [{expectedVersion: 2, next: headline}]})).toBe('conflict');
        expect(await resumed.store.compareAndSwap(runId, {
            run: {expectedVersion: 2, next: {...run.progress, technicalRetriesUsed: 2}},
            items: [{expectedVersion: 1, next: {...headline, state: 'REPAIR_PENDING'}}, {expectedVersion: null, next: section('lead')}],
        })).toBe('conflict');
        expect(await resumed.store.load(runId)).toMatchObject({run: {version: 2, progress: {technicalRetriesUsed: 1}}, items: [
            {itemKey: headline.itemKey, revision: 2, version: 2, payload: repair.payload},
        ]});
    });

    it('recovers the frozen analysis, reviewed and fallback versions, spend and the first deadline on reclaim', async () => {
        await setup();
        const first = await claim(pool);
        const left = bind(pool, first);
        const {run} = await left.open();
        const models = prepareJournalModels(generationFixture(evidence.id));
        const brief = buildCompactBrief(models, []);
        const {analysis, editorialPlan, briefDigest, stablePrefixDigest} = compileCompactAnalysis({
            editionAngle: '沿着一天的光线变化安排主体和背景的位置。',
            goals: brief.goals.filter(goal => goal.candidateWindowKeys.length).map(goal => ({goal: goal.goal, physicalLevel: null,
                imageLevel: 3, reason: '在合格时段用明暗分界安排前景和背景。', knowledgeKeys: []})),
            preferredWindowIds: [], windowNotes: [], sunset: {physicalLevel: null, reason: '先安排西侧低空的构图和等待窗口。', knowledgeKeys: []},
        }, brief, models, []);
        const frozenAnalysis = {analysis, editorialPlan, briefDigest, stablePrefixDigest};
        const foundation = buildV2Foundation(models, analysis, [], 'empty');
        const fallback = editorialPlan.sections.find(entry => entry.id === 'portrait:timing')!;
        const payload = fallbackDraft(foundation, fallback, editorialPlan);
        const headline = section('headline');
        const subject = {sectionId: 'headline', revision: headline.revision, contentDigest: headline.contentDigest!};
        const priorFinding = {sectionId: 'headline', field: 'short', category: 'factual-contradiction',
            reason: '标题时段与简报有冲突。', fixHint: '按简报时段重写标题。'} as const;
        const progress = {...run.progress, frozenAnalysis, technicalRetriesUsed: 2, retryNotBeforeAt: instant(8),
            fallbackSectionIds: [fallback.id], usage: {calls: 8, inputTokens: 10800, cachedInputTokens: 5700, outputTokens: 505,
                providerMs: 48120, unknownUsageCalls: 1}};
        const mutation: JournalV2CheckpointMutation = {run: {expectedVersion: 1, next: progress}, ...insert(
            {...meta, itemKey: 'analysis', kind: 'analysis', groupId: null, state: 'ACCEPTED', payload: null, revision: 1, contentDigest: digest(analysis)},
            {...meta, itemKey: 'analysis:sunset', kind: 'analysis', groupId: null, state: 'REPAIR_PENDING',
                payload: {text: analysis.sunset.reason}, contentDigest: digest(editorialPlan.authoredRationales.find(entry => entry.id === 'analysis:sunset')!),
                revision: 0, repairCount: 1, issues: [{code: 'REPAIR_RESERVED', fieldPath: [], finding: null}]},
            headline,
            {...meta, itemKey: 'section:portrait:timing', kind: 'section', groupId: 'portrait:manual', state: 'FALLBACK_READY',
                revision: 2, repairCount: 3, payload, contentDigest: digest(payload), lastModel: 'fixture-model',
                lastUsage: {inputTokens: 850, cachedInputTokens: 800, outputTokens: 100, providerMs: 910}},
            {...meta, itemKey: 'review:overview', kind: 'review', groupId: 'overview', state: 'ACCEPTED', revision: 0,
                payload: {roundsUsed: 1, pending: null, rounds: [{round: 1, covered: [{...subject, passed: true}]}]}},
            {...meta, itemKey: 'review:cross-group', kind: 'review', groupId: null, state: 'PENDING', revision: 0,
                payload: {roundsUsed: 4, pending: {round: 4, subjects: [subject], priorFindings: [priorFinding]},
                    rounds: [1, 2, 3].map(round => ({round, covered: []}))}},
        )};
        expect(await left.store.compareAndSwap(run.runId, mutation)).toBe('written');
        expect(await left.store.compareAndSwap(run.runId, mutation)).toBe('already-applied');
        const saved = await left.store.load(run.runId);
        expect(saved?.run.progress).toEqual(progress);
        expect(saved?.items).toHaveLength(6);
        expect(saved?.items.find(item => item.itemKey === 'section:portrait:timing')).toMatchObject({repairCount: 3, issues: []});
        expect(saved?.items.find(item => item.itemKey === 'review:cross-group')).toMatchObject({
            payload: {roundsUsed: 4, pending: {round: 4, priorFindings: [priorFinding]}},
        });
        expect(digestStablePrefix(buildStablePrefix(brief, saved!.run.progress.frozenAnalysis!.editorialPlan))).toBe(stablePrefixDigest);
        const claimedAgain = await reclaim(second, first);
        const resumed = bind(second, claimedAgain, () => startedAt + 4 * 60_000);
        expect(await resumed.open(instant(19))).toEqual(saved);
        await expect(resumed.store.compareAndSwap(run.runId, {run: {expectedVersion: 2, next: {...progress, frozenAnalysis: null}}}))
            .rejects.toMatchObject({code: 'INVALID_TRANSITION'});
        await expect(resumed.store.compareAndSwap(run.runId, {run: {expectedVersion: 2, next: {...progress, technicalRetriesUsed: 0}}}))
            .rejects.toMatchObject({code: 'INVALID_TRANSITION'});
        const expired = bind(second, claimedAgain, () => startedAt + 16 * 60_000);
        expect(await expired.open(instant(31))).toEqual(saved);
        await expect(expired.store.compareAndSwap(run.runId, insert(section('lead')))).rejects.toThrow('JOURNAL_V2_DEADLINE');
    });

    it('keeps a failed exact run closed and rejects checkpoint access across configuration and knowledge claims', async () => {
        await setup();
        const first = await claim(pool);
        const seed = bind(pool, first);
        const {run} = await seed.open();
        const failRun = {run: {expectedVersion: run.version, next: {...run.progress, status: 'failed' as const, technicalRetriesUsed: 3}}};
        expect(await seed.store.compareAndSwap(run.runId, failRun)).toBe('written');
        const recovered = await reclaim(second, first);
        const same = bind(second, recovered);
        expect(await same.open(instant(19))).toMatchObject({run: {runId: run.runId, deadlineAt: instant(15), progress: {status: 'failed', technicalRetriesUsed: 3}}});
        expect(await same.store.compareAndSwap(run.runId, failRun)).toBe('already-applied');
        expect(await same.store.compareAndSwap(run.runId, insert(section('headline')))).toBe('conflict');

        await pool.query("UPDATE site_inference_configs SET version=8 WHERE id='site'");
        await expect(same.open()).rejects.toMatchObject({code: 'SITE_CONFIG_CHANGED'});
        await expect(same.store.compareAndSwap(run.runId, failRun)).rejects.toMatchObject({code: 'SITE_CONFIG_CHANGED'});
        const reconfigured = await retarget(second, recovered, 8, 1);
        const v8 = bind(second, reconfigured);
        const next = (await v8.open()).run;
        expect(next).toMatchObject({identity: reconfigured.identity, version: 1, progress: {status: 'running', technicalRetriesUsed: 0}});
        expect(next.runId).not.toBe(run.runId);
        await expect(v8.store.open({identity: first.identity, proposedRunId: randomUUID(), deadlineAt: instant(15)}))
            .rejects.toMatchObject({code: 'TARGET_CHANGED'});
        expect(await v8.store.load(run.runId)).toBeNull();
        expect(await v8.store.compareAndSwap(run.runId, insert(section('headline')))).toBe('conflict');

        await pool.query("UPDATE knowledge_sources SET current_version=2 WHERE id='reference'");
        await expect(v8.open()).rejects.toMatchObject({code: 'KNOWLEDGE_CHANGED'});
        await expect(v8.store.compareAndSwap(next.runId, insert(section('headline')))).rejects.toMatchObject({code: 'KNOWLEDGE_CHANGED'});
        const revised = await retarget(second, reconfigured, 8, 2);
        const current = bind(second, revised);
        expect((await current.open()).run).toMatchObject({identity: revised.identity, version: 1});
        expect(await current.store.load(next.runId)).toBeNull();
        expect(await current.store.compareAndSwap(next.runId, insert(section('headline')))).toBe('conflict');
    });

    it('rejects unknown private and malformed payloads and strictly parses stored checkpoint JSON', async () => {
        await setup();
        const {store, open} = bind(pool, await claim(pool));
        const {run} = await open();
        const headline = section('headline');
        const privateItem = {...headline, payload: {...headline.payload!, apiKey: 'private-fixture-value'}};
        await expect(store.compareAndSwap(run.runId, insert(privateItem))).rejects.toMatchObject({code: 'INVALID_PUBLIC_PAYLOAD'});
        const extra = {...run.progress, stablePrefix: {system: 'internal instruction text', user: 'internal prompt text'}};
        await expect(store.compareAndSwap(run.runId, {run: {expectedVersion: 1, next: extra}})).rejects.toMatchObject({code: 'INVALID_PUBLIC_PAYLOAD'});
        expect(await store.load(run.runId)).toMatchObject({run: {version: 1}, items: []});
        expect(await store.compareAndSwap(run.runId, insert(headline))).toBe('written');
        await pool.query(`UPDATE journal_v2_items SET payload_json=payload_json || '{"unrecognized":true}'::jsonb WHERE run_id=$1`, [run.runId]);
        await expect(store.load(run.runId)).rejects.toMatchObject({code: 'INVALID_PUBLIC_PAYLOAD'});
        await expect(open()).rejects.toMatchObject({code: 'INVALID_PUBLIC_PAYLOAD'});
    });
});
