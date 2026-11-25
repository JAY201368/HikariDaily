import { fork } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bindSampleCheckpoint, claimFrozenSample, prepareFrozenSample } from '../../scripts/journal-v2-sample';
import type { JournalV2ItemCheckpoint } from '../../src/server/journal/generation/v2/checkpoint-port';
import { JOURNAL_V2_LIMITS } from '../../src/server/journal/generation/v2/contracts';
import { wrapProfileCredential } from '../../src/server/journal/model/profile-settings';
import { closeDatabase, query, transaction } from '../../src/server/workspace/db';
import { migrate } from '../../src/server/workspace/migrate';
import type { WorkerMessage } from '../fixtures/journal-generation/v2-checkpoint-worker';

vi.mock('server-only', () => ({}));

const testUrl = process.env.HIKARI_TEST_DATABASE_URL;
const database = testUrl ? describe : describe.skip;
const childPath = fileURLToPath(new URL('../fixtures/journal-generation/v2-checkpoint-worker.ts', import.meta.url));
type Dispatch = Extract<WorkerMessage, {kind: 'dispatch'}>;
type Terminal = Extract<WorkerMessage, {kind: 'assembled' | 'failed'}>;
type Paused = Extract<WorkerMessage, {kind: 'paused'}>;
const sectionId = (item: JournalV2ItemCheckpoint) => item.itemKey.slice('section:'.length);

function worker(url: string, runId: string, caseId: string, scenario: string, pause = false) {
    const child = fork(childPath, [runId, caseId, scenario, ...(pause ? ['pause'] : [])], {
        execArgv: ['--conditions=react-server', '--import', 'tsx'],
        env: {NODE_ENV: 'test', PATH: process.env.PATH, HIKARI_DATABASE_URL: url, HIKARI_CREDENTIAL_KEYS: process.env.HIKARI_CREDENTIAL_KEYS},
        stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    const calls: Dispatch[] = [];
    let terminal: Terminal | undefined;
    let stderr = '';
    child.stderr?.setEncoding('utf8').on('data', text => { stderr += text; });
    let reachedPause!: (message: Paused) => void;
    const paused = new Promise<Paused>(resolve => { reachedPause = resolve; });
    child.on('message', (message: WorkerMessage) => {
        if (message.kind === 'dispatch') calls.push(message);
        else if (message.kind === 'paused') reachedPause(message);
        else terminal = message;
    });
    const exited = new Promise<{code: number | null; signal: NodeJS.Signals | null}>((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code, signal) => resolve({code, signal}));
    });
    const fail = () => { throw new Error(`Checkpoint worker failed. ${stderr}`); };
    return {
        child, calls, exited,
        get paused() { return Promise.race([paused, exited.then(fail)]); },
        async finished() {
            if ((await exited).code !== 0 || !terminal) return fail();
            return terminal;
        },
    };
}

const reviews = (items: readonly JournalV2ItemCheckpoint[]) => items.flatMap(item => item.kind === 'review' ? [item] : []);

database('isolated V2 checkpoint execution', () => {
    const schema = `checkpoint_run_${randomUUID().replaceAll('-', '')}`;
    let admin: Pool | undefined;
    let isolatedUrl: string;
    beforeAll(async () => {
        if (!testUrl || process.env.HIKARI_DATABASE_URL !== testUrl) throw new Error('Explicit isolated test database required');
        const url = new URL(testUrl);
        if (!['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) || !url.pathname.endsWith('_test'))
            throw new Error('Loopback PostgreSQL *_test database required');
        admin = new Pool({connectionString: testUrl});
        await admin.query(`CREATE SCHEMA ${schema}`);
        url.searchParams.set('options', `-c search_path=${schema}`);
        isolatedUrl = url.href;
        vi.stubEnv('HIKARI_DATABASE_URL', isolatedUrl);
        vi.stubEnv('HIKARI_CREDENTIAL_KEYS', JSON.stringify({fixture: randomBytes(32).toString('base64')}));
        await migrate();
        const profile = randomUUID();
        const settings = {settingsVersion: 1, endpoint: 'https://fixture.example/v1/chat/completions', outputMode: 'json_object',
            maxInFlightPerRun: 4, timeoutMs: 180_000, escalationModel: 'fixture-strong-model'};
        await query(`INSERT INTO site_inference_profiles (id,name,revision,provider,model,settings,credential)
            VALUES ($1,'t05-fixture',1,'openai-compatible','fixture-main-model',$2,$3)`,
        [profile, settings, wrapProfileCredential(profile, 1, 'fixture-protocol-key')]);
        await query(`UPDATE site_inference_configs SET version=1,enabled=true,provider='openai-compatible',
            model='fixture-main-model',settings=$2,active_profile_id=$1,active_profile_revision=1 WHERE id='site'`, [profile, settings]);
    }, 15_000);

    afterAll(async () => {
        await closeDatabase();
        if (admin) {
            await admin.query(`DROP SCHEMA ${schema} CASCADE`);
            await admin.end();
        }
        vi.unstubAllEnvs();
    });

    it('preserves reviewed revisions and original 900s deadline after killing and replacing the process', async () => {
        const runId = randomUUID();
        const first = worker(isolatedUrl, runId, 'multi-window', 'repair', true);
        try {
            const {claim} = await first.paused;
            const prepared = await prepareFrozenSample('multi-window');
            await expect(claimFrozenSample(prepared, randomUUID(), 1, 'competing-run')).rejects.toThrow('SAMPLE_DAY_BUSY');
            await expect(claimFrozenSample(prepared, runId, 1, 'fixture', {signal: AbortSignal.timeout(350), leaseMs: 1200}))
                .rejects.toMatchObject({name: 'AbortError'});
            const stale = bindSampleCheckpoint(prepared, claim);
            const before = (await stale.store.load(runId))!;
            const accepted = before.items.filter(item => item.kind === 'section' && item.state === 'ACCEPTED');
            const priorReviews = reviews(before.items);
            expect(accepted).toHaveLength(30);
            expect(before.items.find(item => item.itemKey === 'section:headline')).toMatchObject({state: 'REPAIR_PENDING', revision: 1});
            expect(priorReviews).toHaveLength(4);
            expect(priorReviews.some(row => row.itemKey === 'review:cross-group')).toBe(false);
            expect(priorReviews.every(row => row.payload.roundsUsed === 1 && row.payload.pending === null)).toBe(true);
            for (const row of accepted) {
                expect(priorReviews.flatMap(review => review.payload.rounds[0].covered)).toContainEqual({
                    sectionId: sectionId(row), revision: row.revision, contentDigest: row.contentDigest, passed: true,
                });
            }
            expect(Date.parse(before.run.deadlineAt) - claim.claimedAt).toBe(JOURNAL_V2_LIMITS.durationMs);
            expect(before.run.progress.usage).toMatchObject({calls: 9, inputTokens: 225, outputTokens: 45, cachedInputTokens: 108, unknownUsageCalls: 0});
            expect(first.calls.every(call => call.stream)).toBe(true);
            first.child.kill('SIGKILL');
            expect(await first.exited).toEqual({code: null, signal: 'SIGKILL'});

            const second = worker(isolatedUrl, runId, 'multi-window', 'repair');
            try {
                const result = await second.finished();
                expect(result.kind).toBe('assembled');
                if (result.kind !== 'assembled') throw new Error(result.code);
                expect(second.child.pid).not.toBe(first.child.pid);
                expect(result.claim.fence).toBeGreaterThan(claim.fence);
                expect(result.claim.originalClaimedAt).toBe(claim.claimedAt);
                expect(result.sectionIds).toHaveLength(31);
                expect(result.readable).toBe(true);
                expect(second.calls.map(call => call.purpose)).not.toContain('v2-analysis');
                expect(second.calls.filter(call => call.purpose.startsWith('v2-edit:'))).toHaveLength(0);
                const [cross] = second.calls.slice(-1);
                expect(cross.purpose).toBe('v2-review:cross-group');
                expect(cross.subjects).toHaveLength(8);
                const retriedSections = new Set(second.calls.slice(0, -1).flatMap(call => [...call.sectionIds, ...call.subjects]));
                expect([...retriedSections]).toEqual(['headline']);
                expect(accepted.filter(row => retriedSections.has(sectionId(row)))).toHaveLength(0);
                const repairs = second.calls.filter(call => call.purpose === 'v2-section-repair');
                expect(repairs.map(call => call.model)).toEqual(['fixture-main-model', 'fixture-strong-model', 'fixture-strong-model']);

                const resumed = bindSampleCheckpoint(prepared, result.claim);
                const after = (await resumed.store.load(runId))!;
                expect(after.run.deadlineAt).toBe(before.run.deadlineAt);
                expect(new Set([...first.calls, ...second.calls].map(call => call.deadline)))
                    .toEqual(new Set([Date.parse(before.run.deadlineAt)]));
                expect(after.run.progress.frozenAnalysis).toEqual(before.run.progress.frozenAnalysis);
                expect(after.run.progress.status).toBe('assembled');
                expect(after.run.progress.usage).toMatchObject({
                    calls: 16, inputTokens: 400, outputTokens: 80, cachedInputTokens: 192, unknownUsageCalls: 0,
                });
                for (const row of accepted) expect(after.items.find(item => item.itemKey === row.itemKey)).toEqual(row);
                for (const prior of priorReviews) {
                    const final = reviews(after.items).find(item => item.itemKey === prior.itemKey)!;
                    expect(final.payload.rounds[0]).toEqual(prior.payload.rounds[0]);
                    if (prior.groupId !== 'overview') expect(final).toEqual(prior);
                    else {
                        expect(final.payload.roundsUsed).toBe(4);
                        expect(final.payload.rounds.slice(1).map(round => round.covered.map(entry => [entry.sectionId, entry.revision])))
                            .toEqual([[['headline', 2]], [['headline', 3]], [['headline', 4]]]);
                        expect(final.payload.rounds[3].covered[0].passed).toBe(true);
                    }
                }
                const crossReview = reviews(after.items).find(item => item.itemKey === 'review:cross-group')!;
                expect(crossReview.payload.roundsUsed).toBe(1);
                expect(crossReview.payload.rounds[0].covered.find(entry => entry.sectionId === 'headline'))
                    .toMatchObject({revision: 4, passed: true});
                expect(after.items.find(item => item.itemKey === 'section:headline')).toMatchObject({
                    state: 'ACCEPTED', revision: 4, repairCount: 3, lastModel: 'fixture-strong-model', issues: [],
                });
                await expect(stale.store.compareAndSwap(runId, {})).rejects.toMatchObject({code: 'LEASE_LOST'});
                await expect(transaction(stale.authorizeDispatch)).rejects.toMatchObject({code: 'LEASE_LOST'});
            } finally {
                second.child.kill('SIGKILL');
                await second.exited;
            }
        } finally {
            first.child.kill('SIGKILL');
            await first.exited;
        }
    }, 20_000);

    it('resumes a reserved rationale attempt after SIGKILL and keeps every editorial section unchanged', async () => {
        const runId = randomUUID(), rationaleId = 'analysis:sunset';
        const first = worker(isolatedUrl, runId, 'multi-window', 'rationale', true);
        try {
            const {claim} = await first.paused;
            const prepared = await prepareFrozenSample('multi-window');
            const stale = bindSampleCheckpoint(prepared, claim);
            const before = (await stale.store.load(runId))!;
            const accepted = before.items.filter(row => row.kind === 'section');
            expect(accepted).toHaveLength(31);
            expect(accepted.every(row => row.state === 'ACCEPTED')).toBe(true);
            expect(before.items.find(row => row.itemKey === rationaleId)).toMatchObject({
                state: 'REPAIR_PENDING', repairCount: 3, revision: 2,
                issues: expect.arrayContaining([expect.objectContaining({code: 'REPAIR_RESERVED'})]),
            });
            expect(first.calls.filter(call => call.purpose === 'v2-rationale-repair').map(call => call.model))
                .toEqual(['fixture-main-model', 'fixture-strong-model']);
            first.child.kill('SIGKILL');
            expect(await first.exited).toEqual({code: null, signal: 'SIGKILL'});

            const second = worker(isolatedUrl, runId, 'multi-window', 'rationale');
            try {
                const result = await second.finished();
                if (result.kind !== 'assembled') throw new Error(result.code);
                expect(result.readable).toBe(true);
                expect(result.claim.fence).toBeGreaterThan(claim.fence);
                expect(second.calls.map(call => [call.purpose, call.sectionIds, call.subjects, call.model])).toEqual([
                    ['v2-rationale-repair', [rationaleId], [], 'fixture-strong-model'],
                    ['v2-review:overview', [], [rationaleId], 'fixture-main-model'],
                    ['v2-review:cross-group', [], ['headline', 'lead', 'light', 'timeline', 'sunset', 'landscape:advice', 'portrait:advice', 'street:advice'], 'fixture-main-model'],
                ]);
                const after = (await bindSampleCheckpoint(prepared, result.claim).store.load(runId))!;
                expect(after.run.deadlineAt).toBe(before.run.deadlineAt);
                expect(after.run.progress.frozenAnalysis).toEqual(before.run.progress.frozenAnalysis);
                expect(after.items.filter(row => row.kind === 'section')).toEqual(accepted);
                for (const prior of reviews(before.items)) {
                    const final = reviews(after.items).find(review => review.itemKey === prior.itemKey)!;
                    expect(final.payload.rounds.slice(0, prior.payload.rounds.length)).toEqual(prior.payload.rounds);
                    if (prior.itemKey !== 'review:overview') expect(final).toEqual(prior);
                }
                const rationale = after.items.find(row => row.itemKey === rationaleId);
                expect(rationale).toMatchObject({state: 'ACCEPTED', repairCount: 3, revision: 3, issues: []});
                expect(reviews(after.items).find(review => review.itemKey === 'review:overview')?.payload.rounds.at(-1)?.covered)
                    .toEqual([{sectionId: rationaleId, revision: 3, contentDigest: rationale?.contentDigest, passed: true}]);
                await expect(stale.store.compareAndSwap(runId, {})).rejects.toMatchObject({code: 'LEASE_LOST'});
            } finally {
                second.child.kill('SIGKILL');
                await second.exited;
            }
        } finally {
            first.child.kill('SIGKILL');
            await first.exited;
        }
    }, 20_000);

    it('resumes a persisted first review format failure with its original subjects and four sibling proofs', async () => {
        const runId = randomUUID();
        const first = worker(isolatedUrl, runId, 'multi-window', 'format', true);
        try {
            const {claim} = await first.paused;
            const prepared = await prepareFrozenSample('multi-window');
            const stale = bindSampleCheckpoint(prepared, claim);
            const before = (await stale.store.load(runId))!;
            const pending = reviews(before.items).find(row => row.itemKey === 'review:cross-group')!;
            const peers = reviews(before.items).filter(row => row !== pending);
            const assigned = pending.payload.pending!.subjects;
            expect(pending).toMatchObject({
                state: 'PENDING', repairCount: 0,
                payload: {roundsUsed: 1, rounds: [], pending: {round: 1, formatCorrection: 'all-findings-invalid'}},
            });
            expect(pending.issues).toEqual([
                {code: 'IGNORED_REVIEW_FINDING', fieldPath: ['findings', 0], finding: null,
                    reviewDiagnostic: {round: 1, attempt: 1, cause: 'unassigned-section', index: 0}},
                {code: 'REVIEW_FORMAT_FAILURE', fieldPath: [], finding: null,
                    reviewDiagnostic: {round: 1, attempt: 1, cause: 'all-findings-invalid'}},
            ]);
            expect(peers).toHaveLength(4);
            expect(peers.every(row => row.state === 'ACCEPTED' && row.payload.roundsUsed === 1)).toBe(true);
            expect(before.run.progress.usage).toMatchObject({calls: 10, inputTokens: 250});
            first.child.kill('SIGKILL');
            expect(await first.exited).toEqual({code: null, signal: 'SIGKILL'});

            const second = worker(isolatedUrl, runId, 'multi-window', 'format');
            try {
                const result = await second.finished();
                if (result.kind !== 'assembled') throw new Error(result.code);
                expect(second.calls).toHaveLength(1);
                expect(second.calls[0]).toMatchObject({
                    purpose: 'v2-review:cross-group', sectionIds: [], subjects: assigned.map(subject => subject.sectionId),
                    deadline: Date.parse(before.run.deadlineAt),
                });
                const after = (await bindSampleCheckpoint(prepared, result.claim).store.load(runId))!;
                expect(after.run.progress).toMatchObject({status: 'assembled', usage: {calls: 11, inputTokens: 275}});
                expect(after.run.deadlineAt).toBe(before.run.deadlineAt);
                expect(after.run.progress.frozenAnalysis).toEqual(before.run.progress.frozenAnalysis);
                expect(after.items.filter(row => row.kind === 'section')).toEqual(before.items.filter(row => row.kind === 'section'));
                expect(reviews(after.items).filter(row => row.itemKey !== 'review:cross-group')).toEqual(peers);
                const completed = reviews(after.items).find(row => row.itemKey === pending.itemKey)!;
                expect(completed.issues).toEqual(pending.issues);
                expect(completed.payload).toEqual({
                    roundsUsed: 1, pending: null, rounds: [{round: 1, covered: assigned.map(subject => ({...subject, passed: true}))}],
                });
                expect((await query('SELECT COUNT(*)::int AS count FROM journal_editions')).rows[0].count).toBe(0);
            } finally {
                second.child.kill('SIGKILL');
                await second.exited;
            }
        } finally {
            first.child.kill('SIGKILL');
            await first.exited;
        }
    }, 20_000);

    it.each([
        ['ordinary', 'edge', 'portrait:film', 'FALLBACK_READY'],
        ['missing', 'core', 'lead', 'FAILED'],
    ])('applies the %s frozen case %s decision in PostgreSQL', async (caseId, scenario, id, state) => {
        const runId = randomUUID();
        const run = worker(isolatedUrl, runId, caseId, scenario);
        try {
            const result = await run.finished();
            const {rows: [row]} = await query(`SELECT r.status,r.fallback_section_ids,i.state,i.repair_count,i.issues_json,i.content_digest
                FROM journal_v2_runs r JOIN journal_v2_items i USING(run_id) WHERE r.run_id=$1 AND i.item_key=$2`, [runId, `section:${id}`]);
            expect(row).toMatchObject({state, repair_count: 2, issues_json: {repairCount: 3}});
            expect(run.calls.filter(call => call.purpose === 'v2-section-repair').map(call => [call.sectionIds, call.model]))
                .toEqual([[[id], 'fixture-main-model'], [[id], 'fixture-strong-model'], [[id], 'fixture-strong-model']]);
            expect(run.calls.flatMap(call => call.subjects)).not.toContain(id);
            if (scenario === 'edge') {
                expect(result).toMatchObject({kind: 'assembled', readable: true});
                expect(result.kind === 'assembled' && result.sectionIds).toHaveLength(30);
                expect(row).toMatchObject({status: 'assembled', fallback_section_ids: [id], content_digest: expect.any(String)});
            } else {
                expect(result).toEqual({kind: 'failed', code: 'JOURNAL_V2_CORE_SECTION_EXHAUSTED', sectionIds: [id]});
                expect(row).toMatchObject({status: 'failed', fallback_section_ids: [], content_digest: null});
            }
            expect((await query('SELECT COUNT(*)::int AS count FROM journal_editions')).rows[0].count).toBe(0);
        } finally {
            run.child.kill('SIGKILL');
            await run.exited;
        }
    }, 20_000);
});
