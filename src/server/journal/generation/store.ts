import 'server-only';
import type { Pool } from 'pg';
import { createJournalStore, type Lease, digest, JournalStoreError } from '../store';
import { JOURNAL_PROMPT_VERSION, JournalContentSchema, JournalAnalysisSchema, JournalProjectionSchema, JournalGenerationAuditSchema, generationAudit, type JournalGenerationResult } from './contracts';
import { createGenerationServices, type GenerationDependencies, type JournalGenerationInput } from './service';
import { createJournalGenerator } from './graph';
import { checkJournal, validateAIAnalysis } from './validation';
import { journalAnalysisStorageCodec } from './persistence';
import { checkSiteConfigVersion } from '../model';
import { publicKnowledge } from './knowledge';
import type { DiagnosticEvent } from '../store/diagnostics';
export function createGenerationStore(options: {
    pool?: Pool | null;
    now: () => Date;
}) {
    return createJournalStore({
        ...options, bodySchema: JournalContentSchema, analysisSchema: JournalAnalysisSchema, projectionSchema: JournalProjectionSchema, generationAnalysisSchema: JournalGenerationAuditSchema, analysisStorageCodec: journalAnalysisStorageCodec
    });
}
export type GenerationStore = ReturnType<typeof createGenerationStore>;
/** Persist a completed trusted generation without another model call. The stored
 * evidence and lease identity are checked before either successful or failed audit.
 * Publication remains a separate T10 operation. */
export async function saveJournalGenerationResult(store: GenerationStore, lease: Lease, result: JournalGenerationResult) {
    const analysis = result.status === 'generated' ? result.candidate.analysis : result.analysis;
    const models = analysis.models;
    if (lease.kind !== 'generate' || !lease.evidenceId || lease.placeId !== models.evidence.target.locationId || lease.localDate !== models.evidence.target.localDate)
        throw new JournalStoreError('TARGET_CHANGED');
    const stored = await store.getEvidence(lease.evidenceId);
    if (!stored || digest(stored.weather) !== digest(models.evidence) || stored.analysis.models.photography.inputHash !== models.photography.inputHash || stored.analysis.models.sunset.input.hash !== models.sunset.input.hash)
        throw new JournalStoreError('TARGET_CHANGED');
    if (result.status === 'foundation') {
        await store.saveGenerationAnalysis(lease, generationAudit(result.analysis, lease.evidenceId, result.reason));
        return {
            result, candidate: null
        };
    }
    if (digest(result.candidate.versions) !== digest(lease.versions))
        throw new JournalStoreError('TARGET_CHANGED');
    const checked = checkJournal(result.candidate.body, models, analysis.fusion, analysis.ai, analysis.knowledge);
    const analysisIssues = analysis.ai ? validateAIAnalysis(analysis.ai, models, analysis.knowledge, analysis.supportIndex) : [];
    if (!checked.passed || !result.candidate.checks.passed || analysisIssues.length)
        throw new JournalStoreError('INVALID_PUBLIC_PAYLOAD');
    const saved = await store.saveCandidate(lease, result.candidate.body, {
        generatedAt: result.candidate.generatedAt, runs: result.candidate.runs
    }, generationAudit(analysis, lease.evidenceId));
    await store.transition(lease, 'validating');
    await store.validateCandidate(lease, {
        passed: true, version: checked.version
    });
    return {
        result, candidate: {
            lease, digest: saved.digest
        }
    };
}
/** Called by T10 outside all store transactions. The lease is refreshed through
 * the full long call; dispatch authorization checks that exact token/fence. */
export async function executeLeasedJournalGeneration(store: GenerationStore, lease: Lease, input: JournalGenerationInput, dependencies: GenerationDependencies & { onError?: (error: unknown, lease: Lease) => void } = {}) {
    if (lease.kind !== 'generate' || lease.versions?.siteConfig !== input.configVersion)
        throw new JournalStoreError('TARGET_CHANGED');
    const report = async (event: DiagnosticEvent) => {
        try { await store.recordDiagnostic(lease, event); }
        catch (error) { dependencies.onError?.(error, lease); }
    };
    let active = lease, heartbeatError: unknown = null;
    const controller = new AbortController(), onAbort = () => controller.abort();
    input.signal?.addEventListener('abort', onAbort, {
        once: true
    });
    if (input.signal?.aborted)
        controller.abort();
    const leaseMs = 60000;
    let refreshing: Promise<void> = Promise.resolve();
    const refresh = () => refreshing = refreshing.then(async () => {
        try {
            active = await store.heartbeat(active, leaseMs);
            await (dependencies.checkConfig ?? checkSiteConfigVersion)(active.versions!.siteConfig);
            await (dependencies.knowledge ?? publicKnowledge).assert(active.versions!.knowledgeReferences);
        }
        catch (error) {
            heartbeatError = error;
            controller.abort();
        }
    });
    const timer = setInterval(() => { void refresh(); }, 15000);
    try {
        await store.transition(active, 'generating');
        const generate = createJournalGenerator({
            ...dependencies,
            clock: dependencies.clock ?? (() => store.instant().getTime()),
        });
        const result = await generate({
            ...input, signal: controller.signal, recordDiagnostic: report, expectedKnowledgeVersion: lease.versions!.knowledge,
            authorize: async (client) => {
                if (heartbeatError)
                    throw heartbeatError;
                const { rows } = await client.query(`SELECT id FROM journal_jobs WHERE id=$1 AND lease_token=$2 AND fence=$3 AND lease_expires_at>$4 AND status='generating' FOR SHARE`, [active.jobId, active.token, active.fence, store.instant()]);
                if (!rows.length)
                    throw new JournalStoreError('LEASE_LOST');
                await input.authorize?.(client);
            }
        });
        await refreshing;
        if (heartbeatError) {
            // Cross-instance revocation can abort the call at heartbeat rather
            // than through the local scheduler's controller. Preserve its spent
            // call audit before rejecting all candidate/publication rights.
            const code = (heartbeatError as { code?: string }).code;
            const failure = code === 'SITE_CONFIG_CHANGED'
                ? 'configuration-changed'
                : code === 'KNOWLEDGE_CHANGED'
                  ? 'knowledge-changed'
                  : 'lease-lost';
            await report({ step: 'generation-failed', reason: failure });
            const analysis = result.status === 'foundation' ? result.analysis : result.candidate.analysis;
            const audit = generationAudit(analysis, active.evidenceId, failure);
            try {
                await store.saveGenerationAnalysis(active, audit);
            } catch (error) {
                if (!['TARGET_CHANGED', 'LEASE_LOST'].includes((error as { code?: string }).code ?? ''))
                    throw error;
                await store.saveRetiredGenerationAnalysis(active, audit);
            }
            throw heartbeatError;
        }
        try {
            return await saveJournalGenerationResult(store, active, result);
        } catch (error) {
            if (['TARGET_CHANGED', 'LEASE_LOST'].includes((error as { code?: string }).code ?? '')) {
                const analysis = result.status === 'foundation' ? result.analysis : result.candidate.analysis;
                const reason = result.status === 'foundation' ? result.reason : 'lease-lost';
                try {
                    await store.saveRetiredGenerationAnalysis(active, generationAudit(analysis, active.evidenceId, reason));
                } catch (retiredError) {
                    // A candidate/audit may already have committed before the lease
                    // was lost at validation. Its original artifact is authoritative.
                    if (result.status === 'foundation') throw retiredError;
                    dependencies.onError?.(retiredError, lease);
                }
            }
            throw error;
        }
    }
    finally {
        clearInterval(timer);
        input.signal?.removeEventListener('abort', onAbort);
        await refreshing;
    }
}
/** Prepare strict immutable model evidence before completeCheck. No AI request. */
export async function prepareJournalCheck(input: JournalGenerationInput, dependencies: GenerationDependencies = {}) {
    const services = createGenerationServices(dependencies), execution = await services.prepare(input);
    await services.retrieve(execution);
    if (execution.failure)
        throw new Error(execution.failure);
    const projection = (await import('./service')).projectJournalModels(execution.models, execution.fusion);
    const analysis = JournalAnalysisSchema.parse({
        schemaVersion: 'journal-analysis-v1', models: execution.models, ai: null, fusion: execution.fusion, knowledge: execution.knowledge,
        supportIndex: execution.supportIndex, attempts: [], promptVersion: JOURNAL_PROMPT_VERSION, prompts: [], calls: 0, runs: [], trace: execution.trace, checks: execution.checks
    });
    return {
        weather: execution.models.evidence, analysis, projection, generation: execution.versions
    };
}
export type LeasedGenerationResult = {
    result: JournalGenerationResult;
    candidate: {
        lease: Lease;
        digest: string;
    } | null;
};
