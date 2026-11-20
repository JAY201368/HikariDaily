import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { WeatherEvidenceSchema, type WeatherEvidence } from '../../../domain/schemas/evidence';
import { SolarEventsSchema } from '../../../domain/schemas';
import type { SolarEvents } from '../../../domain/types';
import { analyzeEvidencePhotography } from '../../../domain/photography/evidence-analysis';
import { assessPhysicalSunset } from '../../../domain/photography/sunset-physics';
import type { EvidencePhotographyParameters } from '../../../domain/photography/evidence-types';
import type { PhysicalSunsetParameters } from '../../../domain/photography/sunset-physics/types';
import { DEFAULT_FUSION_PARAMETERS, fuseJournalAnalysis, projectFusedWindows, type FusionParameters } from '../../../domain/photography/fusion';
import { generateStructured, checkSiteConfigVersion, SITE_MODEL_BUDGET, type StructuredResult, type StructuredRequest } from '../model';
import { JournalAnalysisSchema, JournalContentSchema, JournalProjectionSchema, ModelArtifactSchema, ScopedAIAnalysisWireSchema, EditorialSchema,GenerationOutputSchema, JOURNAL_GENERATION_BUDGET, JOURNAL_PROMPT_VERSION, JOURNAL_VALIDATOR_VERSION, generationAudit, type GenerationPhase, type JournalAnalysis, type JournalGenerationAudit, type ModelArtifact, type AIAnalysis, type GenerationFailure, type JournalContent, type KnowledgeSelection, type JournalGenerationResult } from './contracts';
import {assertPublicJson,digest as canonicalDigest,type GenerationVersions,type RunMetadata} from '../store/contracts';
import { diagnosticCode, diagnosticIssues, JournalTargetChangedError, type DiagnosticEvent } from '../store/diagnostics';
import { createFoundation, factsFor, sectionPlan, allCopies, applyEditorial } from '../../../content/journal';
import { ANALYSIS_INSTRUCTIONS, ANALYSIS_PATCH_INSTRUCTIONS, EDITORIAL_INSTRUCTIONS, EDITORIAL_PATCH_INSTRUCTIONS } from '../../../content/journal/prompts';
import { summarizeModels, analysisModelProjection, scopedWeatherSummary, type SupportIndex } from './evidence';
import { publicKnowledge, selectKnowledge, canReuseKnowledge, readPreparedKnowledge, knowledgeReferences, assertSafeExternal, type KnowledgeGateway, type PreparedKnowledge, type KnowledgeUnavailable } from './knowledge';
import { validateAIAnalysis, validateEditorial, checkJournal } from './validation';
import { promptAliases } from './aliases';
import {finalizeReaderSections,READER_FINALIZATION_VERSION} from '../../../content/journal/editorial';
import {cleanPublicData} from '../../../content/journal/copy-policy';
import { quantityDigest } from './quantity-protocol';
import { compileScopedAnalysis, scopedQuantityCatalog } from './scoped-quantities';
import { scopedReferenceCatalog } from './reference-scopes';
import { draftBlocks, type CorrectionDraft } from './correction';
import { analysisRepairInput, correctionIssueCodes, editorialRepairInput, inspectAnalysisDraft, inspectEditorialDraft } from './correction-context';
export type JournalGenerationInput = {
    evidence: WeatherEvidence;
    solar: SolarEvents;
    now: string;
    pointId: string;
    configVersion: number;
    requestId: string;
    /** Stable across existing leases for the same generation job. */
    generationRunId?: string;
    signal?: AbortSignal;
    deadline?: number;
    photographyParameters?: EvidencePhotographyParameters;
    sunsetParameters?: PhysicalSunsetParameters;
    fusionParameters?: FusionParameters;
    /** Trusted lease guard only, never accepted from public input. */
    authorize?: (client: PoolClient) => Promise<void>;
    /** Scheduler target identity, checked before and after every external call. */
    expectedKnowledgeVersion?: string;
    /** Immutable selections loaded by the trusted leased entry point. */
    preparedKnowledge?: PreparedKnowledge;
    /** Trusted worker observer. The generation result and audit digests are independent of it. */
    recordDiagnostic?: (event: DiagnosticEvent) => Promise<void>;
};
export type GenerationDependencies = {
    model?: typeof generateStructured;
    checkConfig?: (version: number) => Promise<void>;
    knowledge?: KnowledgeGateway;
    clock?: () => number;
};
export class JournalGenerationError extends Error {
    constructor(readonly code: GenerationFailure, readonly audit?: JournalGenerationAudit, readonly knowledgeFailure?: KnowledgeUnavailable) {
        super(code);
        this.name = 'JournalGenerationError';
    }
}
export type GenerationExecution = {
    input: JournalGenerationInput;
    models: ModelArtifact;
    knowledge: KnowledgeSelection[];
    knowledgeSnapshot?: JournalAnalysis['knowledgeSnapshot'];
    knowledgeFailure?: KnowledgeUnavailable;
    knowledgeCoverage: JournalContent['knowledgeCoverage'];
    versions: GenerationVersions;
    supportIndex: SupportIndex;
    summary: ReturnType<typeof summarizeModels>['input'];
    ai: AIAnalysis | null;
    fusion: ReturnType<typeof fuseJournalAnalysis>;
    body: JournalContent;
    calls: number;
    corrections: number;
    runs: RunMetadata[];
    attempts: z.infer<typeof JournalAnalysisSchema>['attempts'];
    prompts: z.infer<typeof JournalAnalysisSchema>['prompts'];
    outputs:z.infer<typeof JournalAnalysisSchema>['outputs'];
    trace: string[];
    failure: GenerationFailure | null;
    checks: ReturnType<typeof checkJournal>;
    analysisChecks?: JournalAnalysis['analysisChecks'];
    result?: JournalGenerationResult;
    deadline: number;
    editorialReserveMs: number;
    lastIssues: string[];
    editorialDraft?: CorrectionDraft;
    revalidation?: JournalAnalysis['revalidation'];
    finalization?: JournalAnalysis['finalization'];
};
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
// T10A: 19 completed analyses took 238782–598770ms, and four completed
// edits took 132725–184956ms. Reserve 270s for editing and local validation
// (85s beyond the slowest observed edit). The provider retains its own cap.
export const JOURNAL_EDITORIAL_RESERVE_MS = 270000;
export function finalizeJournalBody(models:ModelArtifact,fusion:GenerationExecution['fusion'],knowledge:KnowledgeSelection[],coverage:JournalContent['knowledgeCoverage'],sections:ReturnType<typeof allCopies>,ai:AIAnalysis|null,context:{actualPromptVersion:string;now:string;sourceCandidateDigest?:string;sourceBodyDigest?:string}) {
    const edited=finalizeReaderSections(sections);
    const changes=[...edited.changes];
    for(const opportunity of fusion.opportunities) {
        const original=ai?.opportunities.find(proposal=>proposal.id===opportunity.id)?.reason;
        if(original&&original!==opportunity.reason)changes.push({path:`fusion.opportunities.${opportunity.id}.reason`,rule:'astronomical-phase-label-v1',before:original,after:opportunity.reason});
    }
    for(const decision of fusion.windowDecisions??[]) {
        const original=ai?.tradeoffs.find(tradeoff=>tradeoff.windowId===decision.windowId)?.reason;
        if(original&&original!==decision.reason)changes.push({path:`fusion.windows.${decision.windowId}.reason`,rule:'astronomical-phase-label-v1',before:original,after:decision.reason});
    }
    for(const [index,value] of [...models.photography.unknowns,...models.sunset.unknowns].entries()) {
        const readable=cleanPublicData(value);
        if(value!==readable)changes.push({path:`sourceStates.${index}`,rule:'public-source-status-zh-v1',before:value,after:readable});
    }
    const body=applyEditorial(createFoundation(models,fusion,knowledge,coverage),edited.sections);
    const finalization:NonNullable<JournalAnalysis['finalization']>={version:READER_FINALIZATION_VERSION,actualPromptVersion:context.actualPromptVersion,fusionVersion:fusion.parameters.version,sourceCandidateDigest:context.sourceCandidateDigest??null,sourceBodyDigest:context.sourceBodyDigest??null,finalBodyDigest:hash(body),rules:[...new Set(changes.map(change=>change.rule))],changes:changes.map(change=>({path:change.path,rule:change.rule,beforeDigest:hash(change.before),afterDigest:hash(change.after)})),finalizedAt:context.now};
    return {body,sections:edited.sections,finalization};
}
export const knowledgeVersion = (k: KnowledgeSelection[]) => `knowledge:${hash(knowledgeReferences(k).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))))}`;
export function prepareJournalModels(input: Pick<JournalGenerationInput, 'evidence' | 'solar' | 'now' | 'pointId' | 'photographyParameters' | 'sunsetParameters'>): ModelArtifact {
    const evidence = WeatherEvidenceSchema.parse(input.evidence), solar = SolarEventsSchema.parse(input.solar);
    if (!Number.isFinite(Date.parse(input.now)))
        throw new JournalGenerationError('invalid-input');
    const args = {
        evidence, solar, now: input.now, pointId: input.pointId
    };
    return ModelArtifactSchema.parse({
        schemaVersion: 'journal-model-artifact-v1', evidence, solar,
        photography: analyzeEvidencePhotography({
            ...args, parameters: input.photographyParameters
        }), sunset: assessPhysicalSunset({
            ...args, parameters: input.sunsetParameters
        })
    });
}
export function generationVersions(models: ModelArtifact, configVersion: number, knowledge: KnowledgeSelection[], fusionParameters: FusionParameters = {
    ...DEFAULT_FUSION_PARAMETERS
}): GenerationVersions {
    return {
        evidence: models.evidence.schemaVersion, models: {
            photography: models.photography.modelVersion, sunset: models.sunset.modelVersion
        },
        parameters: {
            photography: models.photography.parameterVersion, sunset: models.sunset.parameterVersion
        }, fusion: fusionParameters.version,
        knowledge: knowledgeVersion(knowledge), prompt: JOURNAL_PROMPT_VERSION, siteConfig: configVersion, knowledgeReferences: knowledgeReferences(knowledge)
    };
}
export function runMetadata(result: Pick<StructuredResult<unknown>, 'requested' | 'observed' | 'runtimeVersion' | 'usage' | 'durationMs'>): RunMetadata {
    return {
        requested: {
            model: result.requested.model, effort: result.requested.effort
        }, observed: result.observed, runtimeVersion: result.runtimeVersion,
        usage: {
            inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens, totalTokens: result.usage.totalTokens
        }, durationMs: result.durationMs
    };
}
function failureOf(error: unknown): GenerationFailure {
    if (error instanceof JournalGenerationError)
        return error.code;
    const code = (error as {
        code?: string;
    })?.code ?? (error as Error)?.message;
    if (code === 'EXTERNAL_INJECTION')
        return 'external-injection';
    if (code === 'KNOWLEDGE_CHANGED')
        return 'knowledge-changed';
    if (code === 'SITE_CONFIG_CHANGED' || code === 'SITE_MODEL_DISABLED' || code === 'SITE_CONFIG_CONFLICT')
        return 'configuration-changed';
    if (code === 'SITE_MODEL_CANCELLED' || (error as Error)?.name === 'AbortError')
        return 'cancelled';
    if (code === 'SITE_MODEL_BUDGET_EXCEEDED' || code === 'SITE_MODEL_OUTPUT_LIMIT')
        return 'budget-exceeded';
    if (code === 'SITE_MODEL_TIMEOUT')
        return 'deadline-exceeded';
    if (code === 'LEASE_LOST' || code === 'TARGET_CHANGED')
        return 'lease-lost';
    return 'model-unavailable';
}
export function diagnoseJournalIssues(issues: readonly string[], models: ModelArtifact, knowledge: KnowledgeSelection[], support: SupportIndex) {
    return diagnosticIssues(issues, new Set([
        ...factsFor(models).map(fact => fact.id), ...sectionPlan(models).map(section => section.id),
        ...knowledge.map(entry => entry.key), ...Object.keys(support), 'portrait', 'landscape', 'street',
    ]));
}
export function createGenerationServices(dependencies: GenerationDependencies = {}) {
    const model = dependencies.model ?? generateStructured, checkConfig = dependencies.checkConfig ?? checkSiteConfigVersion;
    const knowledge = dependencies.knowledge ?? publicKnowledge, clock = dependencies.clock ?? Date.now;
    async function guard(x: GenerationExecution) {
        if (x.input.signal?.aborted)
            throw new JournalGenerationError('cancelled');
        if (clock() >= x.deadline)
            throw new JournalGenerationError('deadline-exceeded');
        await checkConfig(x.input.configVersion);
        await knowledge.authority.assert(knowledgeReferences(x.knowledge));
        if (x.input.expectedKnowledgeVersion && x.input.expectedKnowledgeVersion !== knowledgeVersion(x.knowledge))
            throw new JournalGenerationError('knowledge-changed');
    }
    async function invoke<T>(
        x: GenerationExecution, phase: GenerationPhase, input: unknown, schema: z.ZodType<T>, instructions: string,
    ): Promise<unknown> {
        await guard(x);
        if (x.calls >= JOURNAL_GENERATION_BUDGET.calls)
            throw new JournalGenerationError('budget-exceeded');
        const purpose = phase.startsWith('analysis') ? 'journal-analysis' : 'journal-editorial';
        const deadline = purpose === 'journal-analysis' ? x.deadline - x.editorialReserveMs : x.deadline;
        const assertTime = () => {
            if (clock() >= deadline) throw new JournalGenerationError('deadline-exceeded');
        };
        const aliases = promptAliases(x);
        if (!phase.endsWith('-correction')) input = aliases.encode(input);
        const envelope = {purpose, promptVersion: JOURNAL_PROMPT_VERSION, instructions, input, outputSchema: z.toJSONSchema(schema)};
        const serialized = JSON.stringify(envelope);
        const serializedBytes = Buffer.byteLength(serialized);
        const prompt: JournalAnalysis['prompts'][number] = {
            purpose, phase, input: JSON.parse(serialized).input, instructions, serializedBytes,
            phaseDeadline: new Date(deadline).toISOString(),
            ...(phase.endsWith('-correction') ? {
                correctionIssues: [...x.lastIssues], correctionSchemaDigest: canonicalDigest(envelope.outputSchema),
            } : {}),
        };
        x.prompts.push(prompt);
        const call = {phase, call: x.calls + 1, purpose} as const;
        const report = x.input.recordDiagnostic;
        await report?.({step: 'call-prepared', ...call, inputBytes: serializedBytes, generationDeadline: new Date(x.deadline).toISOString()});
        if (serializedBytes > JOURNAL_GENERATION_BUDGET.inputBytes) throw new JournalGenerationError('budget-exceeded');
        assertTime();
        const number = ++x.calls, started = clock();
        let provider: StructuredResult<unknown>['requested']['provider'] | null = null;
        let dispatchRejection: Extract<DiagnosticEvent, {step: 'dispatch-rejected'}> | null = null;
        let invalidOutput: unknown;
        function recordOutput(raw: unknown, schemaRejected: boolean) {
            const serialized = JSON.stringify(raw);
            const digest = hash(raw);
            try {
                assertPublicJson(raw);
                if (Buffer.byteLength(serialized) > SITE_MODEL_BUDGET.outputBytes) throw new Error('output-size');
                if (schemaRejected) {
                    x.outputs.push(GenerationOutputSchema.parse({purpose, phase, output: null, digest: canonicalDigest(raw), invalidWire: raw}));
                } else {
                    const decoded = aliases.decode(raw);
                    assertPublicJson(decoded);
                    x.outputs.push(GenerationOutputSchema.parse({purpose, phase, output: decoded, digest, wire: raw, decodedDigest: hash(decoded)}));
                }
                return raw;
            } catch {
                x.outputs.push(GenerationOutputSchema.parse({purpose, phase, output: null, digest}));
                return null;
            }
        }
        const request: StructuredRequest<T> = {
            configVersion: x.input.configVersion, requestId: `${x.input.requestId}:${number}`, purpose, promptVersion: JOURNAL_PROMPT_VERSION,
            generationRunId: x.input.generationRunId ?? x.input.requestId, operation: phase.endsWith('-correction') ? 'repair' : 'generation',
            input: structuredClone(prompt.input), outputSchema: schema, instructions, signal: x.input.signal, deadline,
            authorize: x.input.authorize && (async client => {
                try { await x.input.authorize!(client); }
                catch (error) {
                    dispatchRejection = {step: 'dispatch-rejected', ...call, code: diagnosticCode(error),
                        dimensions: error instanceof JournalTargetChangedError ? error.dimensions : []};
                    throw error;
                }
            }),
            onCallBudget: async budget => {
                provider = budget.provider;
                prompt.providerDeadline = new Date(budget.deadline).toISOString();
                await report?.({step: 'call-budget', ...call, provider, deadline: prompt.providerDeadline});
            },
            onSchemaRejected: value => { invalidOutput = value; },
        };
        try {
            const result = await model(request);
            const execution = runMetadata(result);
            const receipt = result.receipt ? {receipt: result.receipt} : {};
            const raw = recordOutput(result.output, !schema.safeParse(result.output).success);
            x.runs.push(execution);
            x.attempts.push({
                purpose, phase, outcome: 'succeeded', code: null, durationMs: result.durationMs, execution,
                provider: result.requested.provider ?? provider, cachedInputTokens: result.usage.cachedInputTokens, ...receipt,
            });
            await report?.({step: 'call-returned', ...call, provider: result.requested.provider ?? provider, durationMs: result.durationMs, usage: execution.usage, ...receipt});
            await guard(x);
            assertTime();
            return raw;
        } catch (error) {
            const code = (error as {code?: string})?.code;
            if (x.attempts.length >= number) throw error;
            // The provider can report execution metadata even when JSON parsing
            // or schema validation failed. Raw non-JSON replies never reach here.
            const metadata = (error as {execution?: Omit<StructuredResult<unknown>, 'output'> | null})?.execution;
            const execution = metadata ? runMetadata(metadata) : null;
            const receipt = metadata?.receipt ? {receipt: metadata.receipt} : {};
            if (execution && metadata?.receipt?.dispatchState !== 'not-dispatched') x.runs.push(execution);
            const durationMs = metadata?.durationMs ?? Math.max(0, clock() - started);
            x.attempts.push({
                purpose, phase, outcome: 'failed', code: code ?? 'generation-failed', durationMs, execution,
                provider: metadata?.requested.provider ?? provider, cachedInputTokens: metadata?.usage.cachedInputTokens ?? null, ...receipt,
            });
            if (dispatchRejection) await report?.(dispatchRejection);
            await report?.({step: 'call-failed', ...call, provider: metadata?.requested.provider ?? provider,
                code: diagnosticCode(error), durationMs, usage: execution?.usage ?? null, ...receipt});
            if (code !== 'SITE_MODEL_INVALID_OUTPUT' && code !== 'SITE_MODEL_INVALID_JSON' && !(error instanceof z.ZodError)) throw error;
            await guard(x);
            assertTime();
            return invalidOutput === undefined ? null : recordOutput(invalidOutput, true);
        }
    }
    async function prepare(input: JournalGenerationInput, editorialReserveMs = JOURNAL_EDITORIAL_RESERVE_MS): Promise<GenerationExecution> {
        if (!/^[A-Za-z0-9:_-]{1,100}$/.test(input.requestId) || !Number.isSafeInteger(input.configVersion) || input.configVersion < 0 || input.deadline !== undefined && !Number.isFinite(input.deadline))
            throw new JournalGenerationError('invalid-input');
        const started = clock();
        const models = prepareJournalModels(input), fusion = fuseJournalAnalysis(models.photography, models.sunset, null, input.fusionParameters);
        const summary = summarizeModels(models), body = createFoundation(models, fusion);
        const x: GenerationExecution = {
            input, models, knowledge: [], knowledgeCoverage: 'empty', versions: generationVersions(models, input.configVersion, [], fusion.parameters), supportIndex: summary.supportIndex, summary: summary.input,
            ai: null, fusion, body, calls: 0, corrections: 0, runs: [], attempts: [], prompts: [],outputs:[], trace: ['prepare_evidence_models'], failure: null,
            checks: checkJournal(body, models, fusion, null, []), deadline: Math.min(started + JOURNAL_GENERATION_BUDGET.durationMs, input.deadline ?? Infinity), editorialReserveMs, lastIssues: []
        };
        return x;
    }
    async function retrieve(x: GenerationExecution, previous?: PreparedKnowledge) {
        x.trace.push('select_public_knowledge');
        if (x.input.configVersion === 0) {
            x.failure = 'model-unavailable';
            return;
        }
        try {
            await checkConfig(x.input.configVersion);
            assertSafeExternal(x.models, []);
            const prepared = x.input.preparedKnowledge ??
                (previous && await canReuseKnowledge(x.models, knowledge, previous) ? previous : undefined);
            if (prepared) {
                x.knowledge = await readPreparedKnowledge(x.models, prepared, knowledge.authority, undefined, true);
                x.knowledgeSnapshot = prepared.knowledgeSnapshot;
            } else {
                const selection = await selectKnowledge(x.models, knowledge, x.input.signal);
                if (selection.coverage === 'unavailable') {
                    x.knowledgeFailure = selection;
                    x.knowledgeCoverage = 'unavailable';
                    throw new JournalGenerationError(selection.reason === 'external-instruction' ? 'external-injection' : 'knowledge-unavailable');
                }
                x.knowledge = selection.knowledge;
                x.knowledgeSnapshot = selection.knowledgeSnapshot;
            }
            x.knowledgeCoverage = x.knowledge.length ? 'available' : 'empty';
            x.versions = generationVersions(x.models, x.input.configVersion, x.knowledge, x.fusion.parameters);
            await guard(x);
        }
        catch (error) {
            x.failure = failureOf(error);
            if (x.failure === 'model-unavailable') {
                x.failure = 'knowledge-unavailable';
            }
            if (x.failure === 'knowledge-unavailable') x.knowledgeCoverage = 'unavailable';
        }
        x.body = createFoundation(x.models, x.fusion, x.failure ? [] : x.knowledge, x.knowledgeCoverage);
    }
    function analysisInput(x: GenerationExecution, references: ReturnType<typeof scopedQuantityCatalog>['prompt']) {
        const { opportunities, windows, ...photography } = x.summary.photography;
        const projection = analysisModelProjection(x.models, x.supportIndex);
        return {
            summary: {
                ...x.summary, ...scopedWeatherSummary(x.summary), photography
            },
            opportunities: projection.opportunities.map((item, index) => {
                const {reasons, unknowns, ...projected} = item;
                void reasons;
                void unknowns;
                return {...projected, reasonTextIndices: opportunities[index][5], unknownTextIndices: opportunities[index][7]};
            }),
            windows: projection.windows.map((item, index) => {
                const {blockers, ...projected} = item;
                void blockers;
                return {...projected, reasonTextIndices: windows[index][8], blockerTextIndices: windows[index][9]};
            }),
            knowledge: promptKnowledge(x.knowledge), references
        };
    }
    async function checked(x: GenerationExecution, step: 'analysis-checked' | 'editorial-checked' | 'semantics-checked', issues: string[]) {
        if (x.input.recordDiagnostic)
            await x.input.recordDiagnostic({ step, call: x.calls, passed: issues.length === 0,
                issues: diagnoseJournalIssues(issues, x.models, x.knowledge, x.supportIndex) });
    }
    async function startCorrection(x: GenerationExecution, phase: 'analysis-correction' | 'editorial-correction') {
        if (x.corrections >= JOURNAL_GENERATION_BUDGET.corrections || x.calls >= JOURNAL_GENERATION_BUDGET.calls) return false;
        x.corrections++;
        x.trace.push(phase === 'analysis-correction' ? 'repair_analysis' : 'repair_editorial');
        await x.input.recordDiagnostic?.({step: 'correction-started', phase, afterCall: x.calls});
        return true;
    }
    async function analyze(x: GenerationExecution) {
        if (x.failure) return;
        x.trace.push('ai_analysis');
        try {
            const aliases = promptAliases(x);
            const references = scopedReferenceCatalog(x.models, x.knowledge, x.supportIndex);
            const quantities = scopedQuantityCatalog(x.models, x.supportIndex, references);
            let raw = await invoke(x, 'analysis', analysisInput(x, quantities.prompt), ScopedAIAnalysisWireSchema, ANALYSIS_INSTRUCTIONS);
            let draft = draftBlocks('analysis', raw, x.models, aliases.id);
            if (!draft) {
                x.failure = 'invalid-analysis';
                await checked(x, 'analysis-checked', ['invalid-analysis-format']);
                return;
            }
            for (;;) {
                inspectAnalysisDraft(x, draft, aliases, references, quantities);
                const issues = correctionIssueCodes(draft, x.supportIndex);
                const parsed = ScopedAIAnalysisWireSchema.safeParse(aliases.decode(raw));
                let analysis: AIAnalysis | null = null;
                if (parsed.success) {
                    try {
                        analysis = compileScopedAnalysis(parsed.data, x.models, x.supportIndex, quantities);
                        assertPublicJson(analysis);
                        const output = x.outputs.at(-1)!;
                        output.rendered = analysis;
                        output.renderedDigest = quantityDigest(analysis);
                        for (const issue of validateAIAnalysis(analysis, x.models, x.knowledge, x.supportIndex, references))
                            if (!issues.includes(issue)) issues.push(issue);
                    } catch {
                        if (!issues.some(issue => issue.startsWith('quantity-'))) issues.push('quantity-compilation');
                    }
                }
                if (!parsed.success && !issues.length) issues.push('invalid-analysis-format');
                x.lastIssues = issues;
                x.analysisChecks = {version: JOURNAL_VALIDATOR_VERSION, passed: !issues.length, issues};
                await checked(x, 'analysis-checked', issues);
                if (!issues.length && analysis) {
                    x.ai = analysis;
                    return;
                }
                const correction = draft.correction();
                if (!correction || !await startCorrection(x, 'analysis-correction')) {
                    x.failure = 'invalid-analysis';
                    return;
                }
                const patch = await invoke(x, 'analysis-correction',
                    analysisRepairInput(x, correction, aliases, references, quantities), correction.schema, ANALYSIS_PATCH_INSTRUCTIONS);
                const applied = correction.merge(patch);
                if (!applied) {
                    x.failure = 'invalid-analysis';
                    x.lastIssues = ['invalid-analysis-patch'];
                    x.analysisChecks = {...x.analysisChecks, issues: x.lastIssues};
                    await checked(x, 'analysis-checked', x.lastIssues);
                    return;
                }
                const {merged, ...receipt} = applied;
                x.outputs.at(-1)!.appliedPatch = receipt;
                raw = merged;
                draft = draftBlocks('analysis', raw, x.models, aliases.id)!;
            }
        } catch (error) {
            x.failure = failureOf(error);
        }
    }
    function fuse(x: GenerationExecution) {
        x.trace.push('program_fusion');
        x.fusion = fuseJournalAnalysis(x.models.photography, x.models.sunset, x.failure ? null : x.ai, x.input.fusionParameters);
        x.body = createFoundation(x.models, x.fusion, x.failure ? [] : x.knowledge, x.knowledgeCoverage);
    }
    async function checkEditorial(x: GenerationExecution, raw: unknown) {
        const aliases = promptAliases(x);
        const draft = draftBlocks('editorial', raw, x.models, aliases.id);
        if (!draft) {
            x.failure = 'invalid-editorial';
            x.lastIssues = ['invalid-editorial-format'];
            await checked(x, 'editorial-checked', x.lastIssues);
            return;
        }
        inspectEditorialDraft(x, draft, aliases);
        x.editorialDraft = draft;
        const issues = correctionIssueCodes(draft, x.supportIndex);
        const parsed = EditorialSchema.safeParse(aliases.decode(raw));
        if (parsed.success) {
            const plan = sectionPlan(x.models);
            const complete = parsed.data.sections.map(section => ({
                ...section, factIds: plan.find(p => p.id === section.id)?.factIds ?? [],
            }));
            const finalized = finalizeJournalBody(x.models, x.fusion, x.knowledge, x.knowledgeCoverage, complete, x.ai, {
                actualPromptVersion: JOURNAL_PROMPT_VERSION, now: new Date(clock()).toISOString(),
            });
            issues.push(...validateEditorial({sections: finalized.sections}, x.models, x.knowledge));
            x.body = finalized.body;
            x.finalization = finalized.finalization;
        } else if (!issues.length) issues.push('invalid-editorial-format');
        x.lastIssues = [...new Set(issues)];
        await checked(x, 'editorial-checked', x.lastIssues);
    }
    async function edit(x: GenerationExecution) {
        if (x.failure) return;
        x.trace.push('edit_issue');
        try {
            const input = {
                target: x.models.evidence.target, fusion: x.fusion, sectionPlan: sectionPlan(x.models), facts: factsFor(x.models).map(f => ({
                    id: f.id, kind: f.kind, text: f.text, range: f.range,
                })), knowledge: promptKnowledge(x.knowledge),
                risks: x.models.photography.risks, unknowns: x.body.unknowns,
            };
            await checkEditorial(x, await invoke(x, 'editorial', input, EditorialSchema, EDITORIAL_INSTRUCTIONS));
        } catch (error) {
            x.failure = failureOf(error);
        }
    }
    async function validate(x: GenerationExecution) {
        x.trace.push('check_facts_semantics');
        x.checks = checkJournal(x.body, x.models, x.fusion, x.ai, x.failure ? [] : x.knowledge);
        if (x.lastIssues.length)
            x.checks = {...x.checks, passed: false, issues: [...new Set([...x.lastIssues, ...x.checks.issues])]};
        if (!x.failure) await checked(x, 'semantics-checked', x.checks.issues);
    }
    async function repair(x: GenerationExecution) {
        if (x.failure || x.checks.passed) return;
        const correction = x.editorialDraft?.correction();
        if (!correction || !await startCorrection(x, 'editorial-correction')) {
            x.failure = 'semantic-check-failed';
            return;
        }
        try {
            const patch = await invoke(x, 'editorial-correction',
                editorialRepairInput(x, correction, promptAliases(x)), correction.schema, EDITORIAL_PATCH_INSTRUCTIONS);
            const applied = correction.merge(patch);
            if (!applied) {
                x.failure = 'invalid-editorial';
                x.lastIssues = ['invalid-editorial-patch'];
                await checked(x, 'editorial-checked', x.lastIssues);
                return;
            }
            const {merged, ...receipt} = applied;
            x.outputs.at(-1)!.appliedPatch = receipt;
            await checkEditorial(x, merged);
        } catch (error) {
            x.failure = failureOf(error);
        }
    }
    async function encapsulate(x: GenerationExecution) {
        x.trace.push('encapsulate_candidate');
        if (!x.failure && !x.checks.passed)
            x.failure = 'semantic-check-failed';
        if (!x.failure)
            try {
                await guard(x);
            }
            catch (error) {
                x.failure = failureOf(error);
            }
        if (x.failure) {
            await x.input.recordDiagnostic?.({ step: 'generation-failed', reason: x.failure });
            // An invalidated knowledge reference must not survive in a fallback.
            x.fusion = fuseJournalAnalysis(x.models.photography, x.models.sunset, null, x.input.fusionParameters);
            x.body = createFoundation(x.models, x.fusion, [], x.knowledgeCoverage === 'unavailable' ? 'unavailable' : 'empty');
        }
        const analysis = JournalAnalysisSchema.parse({
            schemaVersion: 'journal-analysis-v1', models: x.models, ai: x.ai, fusion: x.fusion, knowledge: x.knowledge,
            ...(x.knowledgeSnapshot ? {knowledgeSnapshot: x.knowledgeSnapshot} : {}),
            supportIndex: x.supportIndex, attempts: x.attempts,outputs:x.outputs, promptVersion: JOURNAL_PROMPT_VERSION, prompts: x.prompts, calls: x.calls, runs: x.runs, trace: x.trace, checks: x.checks,
            ...(x.analysisChecks ? {analysisChecks: x.analysisChecks} : {}),
            ...(x.revalidation ? {revalidation: x.revalidation} : {}), ...(x.finalization ? {finalization:x.finalization} : {})
        });
        const projection = projectJournalModels(x.models, x.fusion);
        if (x.failure)
            x.result = {
                status: 'foundation', reason: x.failure, body: JournalContentSchema.parse(x.body), analysis, projection, candidate: null
            };
        else
            x.result = {
                status: 'generated', candidate: {
                    body: JournalContentSchema.parse(x.body), analysis, projection, versions: x.versions, generatedAt: new Date(clock()).toISOString(), checks: x.checks, runs: x.runs
                }
            };
    }
    return {
        prepare, retrieve, analyze, fuse, edit, validate, repair, encapsulate, guard
    };
}
function promptKnowledge(knowledge: KnowledgeSelection[]) {
    return knowledge.map(k => ({
        key: k.key, genre: k.genre, opportunityIds: k.opportunityIds, windowIds: k.windowIds, title: k.entry.title, text: k.entry.text, topics: k.entry.topics,
        conditions: k.entry.conditions, sourceId: k.entry.source.id, version: k.entry.source.version, permission: k.entry.source.permission, locator: k.entry.locator
    }));
}
export function projectJournalModels(models: ModelArtifact, fusion: ReturnType<typeof fuseJournalAnalysis>) {
    return JournalProjectionSchema.parse({
        schemaVersion: 'journal-projection-v1', target: models.evidence.target, asOf: models.photography.assessedAt, evidenceId: models.evidence.id,
        windows: projectFusedWindows(models.photography, fusion), mainWindowIds: fusion.mainWindowIds, waitingWindowIds: fusion.waitingWindowIds, recordWindowIds: fusion.recordWindowIds, eligibility: models.photography.eligibility,
        sunset: {
            state: models.sunset.state, evaluationRanges: models.sunset.evaluationRanges, windows: models.sunset.windows, selection: models.sunset.selection
        },
        risks: models.photography.risks, unknowns: [...new Set([...models.photography.unknowns, ...models.sunset.unknowns])]
    });
}
/** Fixed trusted analysis boundary for T09: no labels, arbitrary prompt/schema,
 * account materials or editor call. Persist result.ai, then re-run pure fusion. */
export async function analyzeJournalEvidence(input: JournalGenerationInput, dependencies: GenerationDependencies = {}) {
    const services = createGenerationServices(dependencies), x = await services.prepare(input, 0);
    await services.retrieve(x);
    await services.analyze(x);
    services.fuse(x);
    if (x.failure) {
        await services.encapsulate(x);
        if (x.result?.status === 'foundation')
            throw new JournalGenerationError(x.failure, generationAudit(x.result.analysis, null, x.failure));
    }
    try {
        await services.guard(x);
    }
    catch (error) {
        x.failure = failureOf(error);
        await services.encapsulate(x);
        if (x.result?.status === 'foundation')
            throw new JournalGenerationError(x.failure, generationAudit(x.result.analysis, null, x.failure));
        throw error;
    }
    return {
        analysis: x.ai!, models: x.models, knowledge: x.knowledge, versions: x.versions, supportIndex: x.supportIndex, prompts: x.prompts, outputs:x.outputs, analysisChecks:x.analysisChecks, runs: x.runs, attempts: x.attempts, calls: x.calls
    };
}
