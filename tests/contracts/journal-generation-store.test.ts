import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { createGenerationStore, executeLeasedJournalGeneration, prepareJournalCheck } from '../../src/server/journal/generation/store';
import { SiteModelError } from '../../src/server/journal/model';
import { generationFixture, syntheticModel } from '../fixtures/journal-generation/synthetic';
const testUrl = process.env.HIKARI_TEST_DATABASE_URL;
const database = testUrl ? describe : describe.skip;
database('strict generation adapter and immutable audit in isolated PostgreSQL', () => {
    let admin: Pool;
    let pool: Pool;
    const schema = `journal_generation_test_${randomUUID().replaceAll('-', '')}`;
    const now = () => new Date('2026-11-17T02:00:00Z');
    let store: ReturnType<typeof createGenerationStore>;
    let counter = 890000000;
    const knowledge = {
        retrieve: async () => [], assert: async () => { }
    };
    beforeAll(async () => {
        if (!testUrl || process.env.HIKARI_DATABASE_URL !== testUrl || !/test/i.test(new URL(testUrl).pathname))
            throw new Error('Explicit isolated test database required');
        admin = new Pool({
            connectionString: testUrl
        });
        console.log(`Generation adapter PostgreSQL ${(await admin.query('SHOW server_version')).rows[0].server_version}; Node ${process.version}; isolated schema only`);
        await admin.query(`CREATE SCHEMA ${schema}`);
        pool = new Pool({
            connectionString: testUrl, options: `-c search_path=${schema}`
        });
        const directory = new URL('../../src/server/workspace/migrations/', import.meta.url);
        for (const file of (await readdir(directory)).filter(f => /^\d+_[\w-]+\.sql$/.test(f)).sort())
            await pool.query(await readFile(new URL(file, directory), 'utf8'));
        await pool.query("UPDATE site_inference_configs SET version=1,enabled=true,provider='codex-subscription',model='gpt-6-luna',settings='{}' WHERE id='site'");
        store = createGenerationStore({
            pool, now
        });
    });
    afterAll(async () => {
        await pool?.end();
        await admin?.query(`DROP SCHEMA ${schema} CASCADE`);
        await admin?.end();
    });
    async function target(id: string) {
        const input = generationFixture(id);
        input.evidence.target.locationId = `geonames:${++counter}`;
        const dependencies = {
            knowledge, checkConfig: async () => { }
        };
        const checked = await prepareJournalCheck(input, dependencies);
        await store.visit(input.evidence.target);
        await store.enqueueCheck({
            placeId: input.evidence.target.locationId, localDate: input.evidence.target.localDate
        }, 10);
        const checkLease = (await store.claim({
            kind: 'check', leaseMs: 60000
        }))!;
        const saved = await store.completeCheck(checkLease, checked);
        const lease = (await store.claim({
            kind: 'generate', leaseMs: 60000
        }))!;
        return {
            input, saved, lease, dependencies
        };
    }
    it('runs normal generation, persists complete models and final audit, leaves publication to caller', async () => {
        const prepared = await target('pg-success');
        const model = syntheticModel(async (request) => {
            const client = await pool.connect();
            try {
                await client.query('BEGIN');
                await request.authorize?.(client);
                await client.query('COMMIT');
            }
            finally {
                client.release();
            }
        });
        const result = await executeLeasedJournalGeneration(store, prepared.lease, prepared.input, {
            ...prepared.dependencies, model: model.model
        });
        expect(result.result.status).toBe('generated');
        expect(result.candidate).not.toBeNull();
        const job = await store.inspectJob(prepared.lease.jobId);
        expect(job?.status).toBe('ready');
        const candidate = await pool.query('SELECT generation_analysis_digest FROM journal_candidates WHERE job_id=$1', [prepared.lease.jobId]);
        const audit = await store.getGenerationAnalysis(candidate.rows[0].generation_analysis_digest);
        expect(audit?.analysis.calls).toBe(2);
        expect(audit?.analysis.storedEvidenceId).toBe(prepared.saved.evidenceId);
        expect(audit?.analysis.failure).toBeNull();
        expect(audit?.analysis).not.toHaveProperty('models');
        expect(audit?.candidateDigest).toBe(result.candidate!.digest);
        const evidence = await store.getEvidence(prepared.saved.evidenceId);
        expect(evidence?.analysis.models.sunset.sequence.length).toBeGreaterThan(0);
        const edition = await store.publish(result.candidate!.lease, {
            operationId: randomUUID(), expectedDigest: result.candidate!.digest
        });
        expect(edition.generationAnalysisDigest).toBe(audit?.digest);
        const read = await store.read({
            placeId: prepared.input.evidence.target.locationId, localDate: prepared.input.evidence.target.localDate
        });
        expect(read.status === 'available' && read.edition?.generationAnalysisDigest).toBe(audit?.digest);
    });
    it('persists failed generation usage without candidate or head', async () => {
        const prepared = await target('pg-failure');
        const model = syntheticModel();
        const metadata = await model.model({
            configVersion: 1, requestId: 'metadata-only', purpose: 'journal-analysis', promptVersion: 'test', input: {
                opportunities: [], windows: []
            }, outputSchema: (await import('zod')).z.unknown()
        });
        const { output, ...execution } = metadata;
        const error = new SiteModelError('SITE_MODEL_INVALID_OUTPUT', undefined, execution);
        const result = await executeLeasedJournalGeneration(store, prepared.lease, prepared.input, {
            ...prepared.dependencies, model: async () => { throw error; }
        });
        expect(result.result.status).toBe('foundation');
        expect(result.candidate).toBeNull();
        expect((await pool.query('SELECT 1 FROM journal_candidates WHERE job_id=$1', [prepared.lease.jobId])).rowCount).toBe(0);
        const row = (await pool.query('SELECT digest FROM journal_generation_analysis WHERE job_id=$1', [prepared.lease.jobId])).rows[0];
        const audit = await store.getGenerationAnalysis(row.digest);
        expect(audit?.candidateDigest).toBeNull();
        expect(audit?.analysis.calls).toBe(2);
        expect(audit?.analysis.runs).toHaveLength(2);
        expect(audit?.analysis.failure).toBe('invalid-analysis');
        expect(audit?.analysis.attempts.every(a => a.execution?.usage.totalTokens === 30)).toBe(true);
    });
});
