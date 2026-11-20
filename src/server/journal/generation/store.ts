import 'server-only';
import type { Pool } from 'pg';
import { createJournalStore, type Lease, type SavedCandidateSource, digest, JournalStoreError } from '../store';
import { JOURNAL_PROMPT_VERSION, JOURNAL_VALIDATOR_VERSION, JournalContentSchema, JournalAnalysisSchema, JournalProjectionSchema, JournalGenerationAuditSchema, generationAudit, type JournalContent, type JournalGenerationAudit, type JournalGenerationResult } from './contracts';
import { createGenerationServices, JournalGenerationError, type GenerationDependencies, type JournalGenerationInput } from './service';
import { createJournalGenerator } from './graph';
import { checkJournal, validateAIAnalysis } from './validation';
import { journalAnalysisStorageCodec, journalComputationInputs, restoreJournalAnalysis } from './persistence';
import { checkSiteConfigVersion } from '../model';
import { createJournalKnowledge, knowledgeReferences, type PreparedKnowledge } from './knowledge';
import type { DiagnosticEvent } from '../store/diagnostics';
import { MAX_ATTEMPTS } from '../jobs/policy';
import { computationInputs } from '../store/runtime';
export function createGenerationStore(options: {
    pool?: Pool | null;
    now: () => Date;
}) {
    return createJournalStore({
        ...options, bodySchema: JournalContentSchema, analysisSchema: JournalAnalysisSchema, projectionSchema: JournalProjectionSchema, generationAnalysisSchema: JournalGenerationAuditSchema, analysisStorageCodec: journalAnalysisStorageCodec,
        candidateRecoveryValidator: JOURNAL_VALIDATOR_VERSION,
    });
}
export type GenerationStore = ReturnType<typeof createGenerationStore>;
export function checkSavedJournalCandidate(
    candidate: SavedCandidateSource<JournalContent,JournalGenerationAudit>,
    stored: NonNullable<Awaited<ReturnType<GenerationStore['getEvidence']>>>,
) {
    const audit = candidate.analysis, body = candidate.payload.body, models = stored.analysis.models;
    const analysis = restoreJournalAnalysis(audit,models);
    const sourceMatches = stored.evidenceId === candidate.source.evidenceId &&
        audit.storedEvidenceId === stored.evidenceId &&
        audit.evidenceIdentity.weatherId === models.evidence.id &&
        audit.evidenceIdentity.photographyInputHash === models.photography.inputHash &&
        audit.evidenceIdentity.sunsetInputHash === models.sunset.input.hash &&
        digest(stored.weather) === digest(models.evidence);
    const authored = body.mode === 'ai' && !!analysis.ai && audit.failure === null &&
        audit.checks.passed && audit.analysisChecks?.passed !== false && !audit.recovery && !audit.handoff &&
        audit.calls === audit.attempts.length &&
        digest(candidate.payload.runs) === digest(audit.runs) &&
        digest(audit.knowledgeSnapshot ?? null) === digest(stored.analysis.knowledgeSnapshot ?? null) &&
        digest(audit.knowledge) === digest(stored.analysis.knowledge) &&
        digest(knowledgeReferences(audit.knowledge)) === digest(candidate.payload.versions.knowledgeReferences) &&
        ['journal-analysis','journal-editorial'].every(purpose =>
            audit.prompts.some(p => p.purpose === purpose) &&
            audit.attempts.some(a => a.purpose === purpose && a.outcome === 'succeeded' && a.execution) &&
            audit.outputs.some(o => o.purpose === purpose && o.output !== null));
    const checks = checkJournal(body,models,analysis.fusion,analysis.ai,analysis.knowledge);
    const analysisIssues = analysis.ai ? validateAIAnalysis(analysis.ai,models,analysis.knowledge,analysis.supportIndex) : ['missing-published-analysis'];
    return {analysis,sourceMatches,authored,issues:[...new Set([...checks.issues,...analysisIssues])],
        bodyIssues:checks.issues,analysisIssues,validator:checks.version};
}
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
    if (digest(stored.analysis.knowledge) !== digest(analysis.knowledge) ||
        digest(stored.analysis.knowledgeSnapshot ?? null) !== digest(analysis.knowledgeSnapshot ?? null))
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
export const GENERATION_LEASE_MS = 60000;
export const GENERATION_HEARTBEAT_MS = 15000;
export function maintainGenerationLease(store: GenerationStore, lease: Lease, dependencies: GenerationDependencies, signal?: AbortSignal) {
    const controller = new AbortController(), abort = () => controller.abort();
    signal?.addEventListener('abort',abort,{once:true});
    if (signal?.aborted) abort();
    let error: unknown = null, refreshing = Promise.resolve(), busy = false;
    const authority = (dependencies.knowledge ?? createJournalKnowledge(() => store.pool(), work => store.transaction(work))).authority;
    const timer = setInterval(() => {
        if (controller.signal.aborted || busy) return;
        busy = true;
        refreshing = (async () => {
            try {
                await store.heartbeat(lease,GENERATION_LEASE_MS);
                await (dependencies.checkConfig ?? checkSiteConfigVersion)(lease.versions!.siteConfig);
                await authority.assert(lease.versions!.knowledgeReferences);
            } catch (cause) {
                error = cause;
                abort();
            } finally { busy = false; }
        })();
    },GENERATION_HEARTBEAT_MS);
    return {
        signal:controller.signal,
        get error() { return error; },
        async drained() { await refreshing; },
        async stop() {
            clearInterval(timer);
            signal?.removeEventListener('abort',abort);
            await refreshing;
        },
    };
}
type LeasedExecutionDependencies = GenerationDependencies & {
    onError?: (error: unknown, lease: Lease) => void;
    leaseWatch?: ReturnType<typeof maintainGenerationLease>;
};
export async function executeLeasedJournalGeneration(store: GenerationStore, lease: Lease, input: JournalGenerationInput, dependencies: LeasedExecutionDependencies = {}) {
    if (lease.kind !== 'generate' || lease.versions?.siteConfig !== input.configVersion || lease.attempt > MAX_ATTEMPTS)
        throw new JournalStoreError('TARGET_CHANGED');
    const report = async (event: DiagnosticEvent) => {
        try { await store.recordDiagnostic(lease, event); }
        catch (error) { dependencies.onError?.(error, lease); }
    };
    const active = lease;
    const target = lease.evidenceId && await store.getEvidence(lease.evidenceId);
    if (!target) throw new JournalStoreError('TARGET_CHANGED');
    const inputs = await computationInputs(store, target.evidenceId);
    if (inputs && digest(journalComputationInputs(input, target.analysis.knowledge, inputs.goals)) !== digest(inputs))
        throw new JournalStoreError('TARGET_CHANGED');
    const knowledge = dependencies.knowledge ?? createJournalKnowledge(() => store.pool(), work => store.transaction(work));
    const watch = dependencies.leaseWatch ?? maintainGenerationLease(store,lease,dependencies,input.signal);
    try {
        await store.transition(active, 'generating');
        const generate = createJournalGenerator({
            ...dependencies, knowledge,
            clock: dependencies.clock ?? (() => store.instant().getTime()),
        });
        const result = await generate({
            ...input, generationRunId: active.jobId, signal: watch.signal, recordDiagnostic: report, expectedKnowledgeVersion: lease.versions!.knowledge,
            preparedKnowledge: {
                knowledge: target.analysis.knowledge,
                knowledgeSnapshot: target.analysis.knowledgeSnapshot,
            },
            authorize: async (client) => {
                if (watch.error) throw watch.error;
                await store.assertGenerationDispatch(client, active);
                await input.authorize?.(client);
            }
        });
        await watch.drained();
        const heartbeatError = watch.error;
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
                if (!['TARGET_CHANGED', 'LEASE_LOST', 'SITE_CONFIG_CHANGED', 'KNOWLEDGE_CHANGED'].includes((error as { code?: string }).code ?? ''))
                    throw error;
                await store.saveRetiredGenerationAnalysis(active, audit);
            }
            throw heartbeatError;
        }
        try {
            return await saveJournalGenerationResult(store, active, result);
        } catch (error) {
            const code = (error as { code?: string }).code;
            if (['TARGET_CHANGED', 'LEASE_LOST', 'SITE_CONFIG_CHANGED', 'KNOWLEDGE_CHANGED'].includes(code ?? '')) {
                const analysis = result.status === 'foundation' ? result.analysis : result.candidate.analysis;
                const reason = result.status === 'foundation' ? result.reason : code === 'SITE_CONFIG_CHANGED' ? 'configuration-changed' : code === 'KNOWLEDGE_CHANGED' ? 'knowledge-changed' : 'lease-lost';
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
        if (!dependencies.leaseWatch) await watch.stop();
    }
}
/** Prepare strict immutable model evidence before completeCheck. No AI request. */
export async function prepareJournalCheck(input: JournalGenerationInput, dependencies: GenerationDependencies = {}, previous?: PreparedKnowledge) {
    const services = createGenerationServices(dependencies), execution = await services.prepare(input);
    await services.retrieve(execution, previous);
    if (execution.failure)
        throw new JournalGenerationError(execution.failure, undefined, execution.knowledgeFailure);
    const projection = (await import('./service')).projectJournalModels(execution.models, execution.fusion);
    const analysis = JournalAnalysisSchema.parse({
        schemaVersion: 'journal-analysis-v1', models: execution.models, ai: null, fusion: execution.fusion, knowledge: execution.knowledge,
        knowledgeSnapshot: execution.knowledgeSnapshot,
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
