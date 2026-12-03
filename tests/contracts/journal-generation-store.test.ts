import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { seedJournalSiteConfig } from '../fixtures/journal-generation/site-config';
vi.mock('server-only', () => ({}));
import { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { createGenerationStore, executeLeasedJournalGeneration, prepareJournalCheck } from '../../src/server/journal/generation/store';
import { SiteModelError } from '../../src/server/journal/model';
import { emptyKnowledge, fixtureModelProfile, generationFixture, syntheticModel } from '../fixtures/journal-generation/synthetic';
import { decodeArtifact } from '../../src/server/journal/store/artifacts';
import { digest } from '../../src/server/journal/store';
import { exportJournalBackup, restoreJournalBackup } from '../../src/server/journal/store/recovery';
import { journalComputationInputs, restoreJournalAnalysis, journalAnalysisStorageCodec } from '../../src/server/journal/generation/persistence';
import { assessPublishedContent, projectModelsAt } from '../../src/server/journal/reader/applicability';
const testUrl = process.env.HIKARI_TEST_DATABASE_URL;
const database = testUrl ? describe : describe.skip;
database('strict generation adapter and immutable audit in isolated PostgreSQL', () => {
    let admin: Pool;
    let pool: Pool;
    const schema = `journal_generation_test_${randomUUID().replaceAll('-', '')}`;
    const now = () => new Date('2026-11-17T02:00:00Z');
    let store: ReturnType<typeof createGenerationStore>;
    let counter = 890000000;
    const knowledge = emptyKnowledge;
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
        await seedJournalSiteConfig(pool);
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
    it('proves the codec duplicate equals weather and preserves every other analysis field',async()=>{
        const checked=await prepareJournalCheck(generationFixture('codec-proof'),{knowledge,checkConfig:async()=>{}});
        const encoded=journalAnalysisStorageCodec.encode(checked.analysis,checked.weather);
        expect(journalAnalysisStorageCodec.decode(encoded,checked.weather)).toEqual(checked.analysis);
        const different=structuredClone(checked.weather);different.series[0].samples[0].value=37;
        expect(()=>journalAnalysisStorageCodec.encode(checked.analysis,different)).toThrowError('INVALID_PUBLIC_PAYLOAD');
        const wrong=structuredClone(encoded) as {models:{evidence:unknown}};wrong.models.evidence={$journalWeather:'unknown'};
        expect(()=>journalAnalysisStorageCodec.decode(wrong,checked.weather)).toThrowError('INVALID_PUBLIC_PAYLOAD');
    });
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
            ...prepared.dependencies, modelProfile: fixtureModelProfile, callModel: model.model
        });
        expect(result.result.status).toBe('generated');
        expect(result.candidate).not.toBeNull();
        const job = await store.inspectJob(prepared.lease.jobId);
        expect(job?.status).toBe('ready');
        const candidate = await pool.query('SELECT generation_analysis_digest FROM journal_candidates WHERE job_id=$1', [prepared.lease.jobId]);
        const audit = await store.getGenerationAnalysis(candidate.rows[0].generation_analysis_digest);
        expect(audit?.analysis.calls).toBe(model.calls.length);
        expect(audit?.analysis.v3Audit?.usage).toMatchObject({calls: model.calls.length, inputTokens: 25 * model.calls.length});
        expect(audit?.analysis.v3Audit?.plan.protocol).toBe('journal-pipeline-v3');
        expect((await pool.query('SELECT evidence_id,status FROM journal_v2_runs WHERE run_id=$1', [audit?.analysis.v3Audit?.runId])).rows[0])
            .toEqual({evidence_id: prepared.saved.evidenceId, status: 'assembled'});
        expect(audit?.analysis.storedEvidenceId).toBe(prepared.saved.evidenceId);
        expect(audit?.analysis.failure).toBeNull();
        expect(audit?.analysis).not.toHaveProperty('models');
        expect(audit?.candidateDigest).toBe(result.candidate!.digest);
        const evidence = await store.getEvidence(prepared.saved.evidenceId);
        expect(evidence?.analysis.models.sunset.sequence.length).toBeGreaterThan(0);
        expect(evidence?.weather).toEqual(prepared.input.evidence);
        expect(evidence?.analysis.models.evidence).toEqual(prepared.input.evidence);
        expect(digest({weather:evidence!.weather,analysis:evidence!.analysis,projection:evidence!.projection})).toBe(prepared.saved.evidenceId);
        const manifest=(await pool.query('SELECT * FROM journal_evidence WHERE id=$1',[prepared.saved.evidenceId])).rows[0];
        expect(manifest).toMatchObject({storage_format:'objects-v1',weather:null,analysis:null,analysis_codec:'journal-analysis-external-weather-v1'});
        const encoded=(await pool.query('SELECT * FROM journal_artifact_objects WHERE digest=$1',[manifest.analysis_object_digest])).rows[0];
        expect((await decodeArtifact(encoded,'analysis') as {models:{evidence:unknown}}).models.evidence).toEqual({$journalWeather:'external-weather-v1'});
        const edition = await store.publish(result.candidate!.lease, {
            operationId: randomUUID(), expectedDigest: result.candidate!.digest
        });
        expect(edition.generationAnalysisDigest).toBe(audit?.digest);
        const analysis = restoreJournalAnalysis(audit!.analysis, evidence!.analysis.models);
        const inputs = journalComputationInputs(prepared.input, analysis.knowledge);
        const ending = analysis.models.photography.windows.find(window => window.status === 'ongoing')!;
        const later = projectModelsAt(analysis.models, ending.range.end, inputs);
        const projected = assessPublishedContent({body: edition.payload.body, analysis, inputs}, later, inputs);
        expect(projected).toMatchObject({applicable: true, reasons: []});
        expect(projected.body.timeline.recordWindowIds).toContain(ending.id);
        expect(projected.body.editorial).toEqual(edition.payload.body.editorial);
        const tampered = structuredClone(analysis);
        tampered.v3Audit!.editorialDigest = '0'.repeat(64);
        expect(assessPublishedContent({body: edition.payload.body, analysis: tampered, inputs}, later, inputs))
            .toMatchObject({applicable: false, reasons: expect.arrayContaining(['analysis-structure'])});
        const read = await store.read({
            placeId: prepared.input.evidence.target.locationId, localDate: prepared.input.evidence.target.localDate
        });
        expect(read.status === 'available' && read.edition?.generationAnalysisDigest).toBe(audit?.digest);
        const backup=await exportJournalBackup(store),restoreSchema=`${schema}_restore`;
        await admin.query(`CREATE SCHEMA ${restoreSchema}`);
        const restorePool=new Pool({connectionString:testUrl,options:`-c search_path=${restoreSchema}`});
        try {
            const directory=new URL('../../src/server/workspace/migrations/',import.meta.url);
            for(const file of (await readdir(directory)).filter(f=>/^\d+_[\w-]+\.sql$/.test(f)).sort())await restorePool.query(await readFile(new URL(file,directory),'utf8'));
            const restored=createGenerationStore({pool:restorePool,now});
            await restoreJournalBackup(restored,backup,{authority:pool,isolatedTarget:true});
            expect(await restored.getEvidence(prepared.saved.evidenceId)).toEqual(evidence);
            expect(await restored.getGenerationAnalysis(audit!.digest)).toEqual(audit);
            expect((await restored.read({placeId:prepared.input.evidence.target.locationId,localDate:prepared.input.evidence.target.localDate}))).toMatchObject({edition:{digest:edition.digest},generation:{identity:null,evidenceId:null}});
        } finally {await restorePool.end();await admin.query(`DROP SCHEMA ${restoreSchema} CASCADE`);}
    });
    it('rejects an assembled result when the wall clock reaches its deadline before candidate save', async () => {
        const prepared = await target('pg-save-deadline');
        const model = syntheticModel();
        const started = now().getTime();
        let wallTime = started;
        await expect(executeLeasedJournalGeneration(store, prepared.lease, prepared.input, {
            ...prepared.dependencies, modelProfile: fixtureModelProfile, callModel: model.model, clock: () => wallTime,
            leaseWatch: {
                signal: new AbortController().signal,
                error: null,
                async drained() { wallTime = started + 600_000; },
                async stop() {},
            },
        })).rejects.toThrow('JOURNAL_V3_DEADLINE');
        const jobId = prepared.lease.jobId;
        expect((await pool.query('SELECT status FROM journal_v2_runs WHERE job_id=$1', [jobId])).rows)
            .toEqual([{status: 'failed'}]);
        expect((await pool.query('SELECT 1 FROM journal_candidates WHERE job_id=$1', [jobId])).rowCount).toBe(0);
        const [attempt] = (await store.inspectJob(jobId))!.attempts;
        expect(attempt.generationFailure).toBe('JOURNAL_V3_DEADLINE');
        expect(attempt.diagnostics?.map(entry => entry.event)).toEqual(expect.arrayContaining([
            {step: 'generation-failed', reason: 'JOURNAL_V3_DEADLINE'},
            expect.objectContaining({step: 'audit-saved'}),
        ]));
    });
    it.each([
        ['v3-director', 'director', 'not-dispatched', 0],
        ['v3-author', 'authoring', 'dispatched', 2],
    ] as const)('retains the dispatch receipt and cause on exhausted %s transport', async (purpose, stage, dispatchState, expectedCalls) => {
        const prepared = await target('pg-v3-exhausted');
        const jobId = prepared.lease.jobId;
        const model = syntheticModel();
        await expect(executeLeasedJournalGeneration(store, prepared.lease, prepared.input, {
            ...prepared.dependencies, modelProfile:fixtureModelProfile, callModel:async request => {
                const execution = await model.model(request);
                if (request.purpose !== purpose) return execution;
                await pool.query('UPDATE journal_v2_runs SET technical_retries_used=3 WHERE job_id=$1', [jobId]);
                execution.receipt!.dispatchState = dispatchState;
                if (dispatchState === 'not-dispatched') execution.receipt!.usageState = 'not-dispatched';
                throw new SiteModelError('SITE_MODEL_UNAVAILABLE', undefined, execution);
            },
        })).rejects.toThrow('JOURNAL_V3_TECHNICAL_RETRIES_EXHAUSTED');
        const [attempt] = (await store.inspectJob(jobId))!.attempts;
        expect(attempt.diagnostics?.map(entry => entry.event)).toEqual(expect.arrayContaining([
            {step:'v3-call-failed', stage, purpose, code:'SITE_MODEL_UNAVAILABLE', dispatchState,
                retryClass:'transport', retrying:false, durationMs:5},
            {step:'generation-failed', reason:'JOURNAL_V3_TECHNICAL_RETRIES_EXHAUSTED', causeCode:'SITE_MODEL_UNAVAILABLE'},
        ]));
        expect(attempt.generationFailure).toBe('SITE_MODEL_UNAVAILABLE');
        expect((await pool.query('SELECT status,usage_summary FROM journal_v2_runs WHERE job_id=$1', [jobId])).rows)
            .toMatchObject([{status:'failed', usage_summary:{calls:expectedCalls}}]);
    });
    it.each(['SITE_MODEL_INVALID_OUTPUT', 'SITE_MODEL_INVALID_JSON'] as const)('persists failed generation usage for %s without candidate or head', async code => {
        const prepared = await target('pg-failure');
        const receiptModel = syntheticModel();
        const model = syntheticModel(async request => {
            const execution = await receiptModel.model(request);
            throw new SiteModelError(code, undefined, execution);
        });
        await expect(executeLeasedJournalGeneration(store, prepared.lease, prepared.input, {
            ...prepared.dependencies, modelProfile: fixtureModelProfile, callModel: model.model,
        })).rejects.toThrow('JOURNAL_V3_DIRECTOR_EXHAUSTED');
        expect((await pool.query('SELECT 1 FROM journal_candidates WHERE job_id=$1', [prepared.lease.jobId])).rowCount).toBe(0);
        const row = (await pool.query('SELECT digest FROM journal_generation_analysis WHERE job_id=$1', [prepared.lease.jobId])).rows[0];
        const audit = await store.getGenerationAnalysis(row.digest);
        expect(audit?.candidateDigest).toBeNull();
        expect(audit?.analysis).toMatchObject({
            calls: 3, failure: 'JOURNAL_V3_DIRECTOR_EXHAUSTED',
            interruptedRun: {usage: {calls: 3, inputTokens: 75, outputTokens: 15, unknownUsageCalls: 0}},
        });
        const diagnostics = (await store.inspectJob(prepared.lease.jobId))?.attempts[0].diagnostics;
        expect(diagnostics?.map(entry => entry.event)).toContainEqual({step: 'generation-failed', reason: 'JOURNAL_V3_DIRECTOR_EXHAUSTED'});
    });
});
