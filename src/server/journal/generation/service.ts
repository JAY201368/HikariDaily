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
import { generateStructured, checkSiteConfigVersion, type StructuredResult, type StructuredRequest } from '../model';
import { JournalAnalysisSchema, JournalContentSchema, JournalProjectionSchema, ModelArtifactSchema, ScopedAIAnalysisWireSchema, EditorialSchema,GenerationOutputSchema, JOURNAL_GENERATION_BUDGET, JOURNAL_PROMPT_VERSION, JOURNAL_VALIDATOR_VERSION, generationAudit, type JournalAnalysis, type JournalGenerationAudit, type ModelArtifact, type AIAnalysis, type GenerationFailure, type JournalContent, type KnowledgeSelection, type JournalGenerationResult } from './contracts';
import {assertPublicJson,type GenerationVersions,type RunMetadata} from '../store/contracts';
import { diagnosticCode, diagnosticIssues, JournalTargetChangedError, type DiagnosticEvent } from '../store/diagnostics';
import { createFoundation, factsFor, sectionPlan, allCopies, applyEditorial } from '../../../content/journal';
import { ANALYSIS_INSTRUCTIONS, EDITORIAL_INSTRUCTIONS } from '../../../content/journal/prompts';
import { summarizeModels, analysisModelProjection, scopedWeatherSummary, type SupportIndex } from './evidence';
import { publicKnowledge, selectKnowledge, knowledgeReferences, assertSafeExternal, type KnowledgeGateway } from './knowledge';
import { validateAIAnalysis, validateEditorial, checkJournal } from './validation';
import { promptAliases } from './aliases';
import {finalizeReaderSections,READER_FINALIZATION_VERSION} from '../../../content/journal/editorial';
import {cleanPublicData} from '../../../content/journal/copy-policy';
import { QuantityUnitError, type QuantityUnitGuidance } from './quantity-contracts';
import { quantityDigest } from './quantity-protocol';
import { compileScopedAnalysis, scopedQuantityCatalog } from './scoped-quantities';
import { scopedReferenceCatalog, validateScopedReferences } from './reference-scopes';
export type JournalGenerationInput = {
    evidence: WeatherEvidence;
    solar: SolarEvents;
    now: string;
    pointId: string;
    configVersion: number;
    requestId: string;
    signal?: AbortSignal;
    deadline?: number;
    photographyParameters?: EvidencePhotographyParameters;
    sunsetParameters?: PhysicalSunsetParameters;
    fusionParameters?: FusionParameters;
    /** Trusted lease guard only, never accepted from public input. */
    authorize?: (client: PoolClient) => Promise<void>;
    /** Scheduler target identity, checked before and after every external call. */
    expectedKnowledgeVersion?: string;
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
    constructor(readonly code: GenerationFailure, readonly audit?: JournalGenerationAudit) { super(code); this.name = 'JournalGenerationError'; }
}
export type GenerationExecution = {
    input: JournalGenerationInput;
    models: ModelArtifact;
    knowledge: KnowledgeSelection[];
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
    lastIssues: string[];
    quantityUnitIssue?: {issue: string; guidance: QuantityUnitGuidance};
    scopedAnalysis?: {references: ReturnType<typeof scopedReferenceCatalog>; quantities: ReturnType<typeof scopedQuantityCatalog>};
    revalidation?: JournalAnalysis['revalidation'];
    finalization?: JournalAnalysis['finalization'];
};
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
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
    if (code === 'SITE_MODEL_BUDGET_EXCEEDED')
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
        await knowledge.assert(knowledgeReferences(x.knowledge));
        if (x.input.expectedKnowledgeVersion && x.input.expectedKnowledgeVersion !== knowledgeVersion(x.knowledge))
            throw new JournalGenerationError('knowledge-changed');
    }
    async function invoke<T>(x: GenerationExecution, phase: Extract<DiagnosticEvent, {step:'call-prepared'}>['phase'], input: unknown, schema: z.ZodType<T>, instructions: string): Promise<{raw: T; decoded: T}> {
        await guard(x);
        if (x.calls >= JOURNAL_GENERATION_BUDGET.calls)
            throw new JournalGenerationError('budget-exceeded');
        const purpose = phase.startsWith('analysis') ? 'journal-analysis' : 'journal-editorial';
        // Exact T06 envelope, including JSON schema and trusted instructions.
        const aliases = promptAliases(x);
        input = aliases.encode(input);
        const envelope = {
            purpose, promptVersion: JOURNAL_PROMPT_VERSION, instructions, input, outputSchema: z.toJSONSchema(schema)
        };
        const serializedBytes = Buffer.byteLength(JSON.stringify(envelope));
        x.prompts.push({
            purpose, input: JSON.parse(JSON.stringify(input)) as z.infer<ReturnType<typeof z.json>>, instructions, serializedBytes,
            ...(x.lastIssues.length ? {correctionIssues: [...x.lastIssues]} : {})
        });
        const call = { phase, call: x.calls + 1, purpose } as const;
        const report = x.input.recordDiagnostic;
        await report?.({ step: 'call-prepared', ...call, inputBytes: serializedBytes, generationDeadline: new Date(x.deadline).toISOString() });
        if (serializedBytes > JOURNAL_GENERATION_BUDGET.inputBytes)
            throw new JournalGenerationError('budget-exceeded');
        const number = ++x.calls, started = clock();
        let provider: StructuredResult<unknown>['requested']['provider'] | null = null;
        let dispatchRejection: Extract<DiagnosticEvent, {step:'dispatch-rejected'}> | null = null;
        const request: StructuredRequest<T> = {
            configVersion: x.input.configVersion, requestId: `${x.input.requestId}:${number}`, purpose, promptVersion: JOURNAL_PROMPT_VERSION, input, outputSchema: schema, instructions, signal: x.input.signal, deadline: x.deadline,
            authorize: x.input.authorize && (async client => {
                try { await x.input.authorize!(client); }
                catch (error) {
                    dispatchRejection = { step: 'dispatch-rejected', ...call, code: diagnosticCode(error),
                        dimensions: error instanceof JournalTargetChangedError ? error.dimensions : [] };
                    throw error;
                }
            }),
            onCallBudget: report && (async budget => {
                provider = budget.provider;
                await report({ step: 'call-budget', ...call, provider, deadline: new Date(budget.deadline).toISOString() });
            }),
        };
        try {
            const result = await model(request);
            const execution = runMetadata(result);
            const decoded=aliases.decode(result.output);
            try {
                assertPublicJson(decoded);
                assertPublicJson(result.output);
                x.outputs.push(GenerationOutputSchema.parse({purpose,output:decoded,digest:hash(result.output),wire:result.output,decodedDigest:hash(decoded)}));
            } catch {
                x.outputs.push(GenerationOutputSchema.parse({purpose,output:null,digest:hash(result.output)}));
            }
            x.runs.push(execution);
            x.attempts.push({
                purpose, outcome: 'succeeded', code: null, durationMs: result.durationMs, execution
            });
            await report?.({ step: 'call-returned', ...call, provider: result.requested.provider ?? provider, durationMs: result.durationMs, usage: execution.usage });
            await guard(x);
            return {raw: schema.parse(result.output), decoded: schema.parse(decoded)};
        }
        catch (error) {
            // T06A supplies safe execution metadata for a provider result that failed
            // parsing. Earlier transport failures remain explicitly unknown.
            if (x.attempts.length < number) {
                const metadata = (error as {
                    execution?: Omit<StructuredResult<unknown>, 'output'> | null;
                })?.execution;
                const execution = metadata ? runMetadata(metadata) : null;
                if (execution)
                    x.runs.push(execution);
                const durationMs = Math.max(0, clock() - started);
                x.attempts.push({
                    purpose, outcome: 'failed', code: String((error as {
                        code?: string;
                    })?.code ?? 'generation-failed'), durationMs, execution
                });
                if (dispatchRejection) await report?.(dispatchRejection);
                await report?.({ step: 'call-failed', ...call, provider: metadata?.requested.provider ?? provider,
                    code: diagnosticCode(error), durationMs: metadata?.durationMs ?? durationMs, usage: execution?.usage ?? null });
            }
            throw error;
        }
    }
    async function prepare(input: JournalGenerationInput): Promise<GenerationExecution> {
        if (!/^[A-Za-z0-9:_-]{1,100}$/.test(input.requestId) || !Number.isSafeInteger(input.configVersion) || input.configVersion < 0 || input.deadline !== undefined && !Number.isFinite(input.deadline))
            throw new JournalGenerationError('invalid-input');
        const models = prepareJournalModels(input), fusion = fuseJournalAnalysis(models.photography, models.sunset, null, input.fusionParameters);
        const summary = summarizeModels(models), body = createFoundation(models, fusion);
        const x: GenerationExecution = {
            input, models, knowledge: [], knowledgeCoverage: 'empty', versions: generationVersions(models, input.configVersion, [], fusion.parameters), supportIndex: summary.supportIndex, summary: summary.input,
            ai: null, fusion, body, calls: 0, corrections: 0, runs: [], attempts: [], prompts: [],outputs:[], trace: ['prepare_evidence_models'], failure: null,
            checks: checkJournal(body, models, fusion, null, []), deadline: Math.min(clock() + JOURNAL_GENERATION_BUDGET.durationMs, input.deadline ?? Infinity), lastIssues: []
        };
        return x;
    }
    async function retrieve(x: GenerationExecution) {
        x.trace.push('select_public_knowledge');
        if (x.input.configVersion === 0) {
            x.failure = 'model-unavailable';
            return;
        }
        try {
            await checkConfig(x.input.configVersion);
            x.knowledge = await selectKnowledge(x.models, knowledge);
            assertSafeExternal(x.models, x.knowledge.map(k => k.entry));
            x.knowledgeCoverage = x.knowledge.length ? 'available' : 'empty';
            x.versions = generationVersions(x.models, x.input.configVersion, x.knowledge, x.fusion.parameters);
            await guard(x);
        }
        catch (error) {
            x.failure = failureOf(error);
            if (x.failure === 'model-unavailable') {
                x.failure = 'knowledge-unavailable';
                x.knowledgeCoverage = 'unavailable';
            }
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
            opportunities: projection.opportunities.map(({reasons: _r, unknowns: _u, ...item}, index) => ({
                ...item, reasonTextIndices: opportunities[index][5], unknownTextIndices: opportunities[index][7],
            })),
            windows: projection.windows.map(({blockers: _b, ...item}, index) => ({
                ...item, reasonTextIndices: windows[index][8], blockerTextIndices: windows[index][9],
            })),
            knowledge: promptKnowledge(x.knowledge), references, correction: promptAliases(x).correction(x.lastIssues, x.quantityUnitIssue)
        };
    }
    async function checked(x: GenerationExecution, step: 'analysis-checked' | 'editorial-checked' | 'semantics-checked', issues: string[]) {
        if (x.input.recordDiagnostic)
            await x.input.recordDiagnostic({ step, call: x.calls, passed: issues.length === 0,
                issues: diagnoseJournalIssues(issues, x.models, x.knowledge, x.supportIndex) });
    }
    async function analyze(x: GenerationExecution) {
        if (x.failure)
            return;
        x.trace.push('ai_analysis');
        try {
            const aliases = promptAliases(x);
            if (!x.scopedAnalysis) {
                const references = scopedReferenceCatalog(x.models, x.knowledge, x.supportIndex);
                x.scopedAnalysis = {references, quantities: scopedQuantityCatalog(x.models, x.supportIndex, references)};
            }
            const {references: referenceCatalog, quantities} = x.scopedAnalysis;
            const {raw, decoded: wire} = await invoke(x, x.corrections ? 'analysis-correction' : 'analysis', analysisInput(x, quantities.prompt), ScopedAIAnalysisWireSchema, ANALYSIS_INSTRUCTIONS);
            const referenceIssues = validateScopedReferences(raw, x.models, x.knowledge, x.supportIndex, aliases.id, referenceCatalog);
            if (referenceIssues.length) {
                x.lastIssues = referenceIssues;
                x.analysisChecks = {version: JOURNAL_VALIDATOR_VERSION, passed: false, issues: x.lastIssues};
                await checked(x, 'analysis-checked', x.lastIssues);
                throw new JournalGenerationError('invalid-analysis');
            }
            let a: AIAnalysis;
            delete x.quantityUnitIssue;
            try {
                a = compileScopedAnalysis(wire, x.models, x.supportIndex, quantities);
                assertPublicJson(a);
            }
            catch(error) {
                x.lastIssues=[error instanceof Error&&/^quantity-[a-z-]+(?::[^\n]*)?$/u.test(error.message)?error.message:'quantity-compilation'];
                if (error instanceof QuantityUnitError)
                    x.quantityUnitIssue = {issue: error.message, guidance: error.guidance};
                x.analysisChecks={version:JOURNAL_VALIDATOR_VERSION,passed:false,issues:x.lastIssues};
                await checked(x, 'analysis-checked', x.lastIssues);
                throw new JournalGenerationError('invalid-analysis');
            }
            x.outputs.at(-1)!.rendered=a;
            x.outputs.at(-1)!.renderedDigest=quantityDigest(a);
            const issues = validateAIAnalysis(a, x.models, x.knowledge, x.supportIndex, referenceCatalog);
            x.analysisChecks = {version: JOURNAL_VALIDATOR_VERSION, passed: issues.length === 0, issues};
            await checked(x, 'analysis-checked', issues);
            if (issues.length) {
                x.lastIssues = issues;
                throw new JournalGenerationError('invalid-analysis');
            }
            x.ai = a;
            x.lastIssues = [];
        }
        catch (error) {
            const invalid = (error as {
                code?: string;
            })?.code === 'SITE_MODEL_INVALID_OUTPUT' || error instanceof z.ZodError || error instanceof JournalGenerationError && error.code === 'invalid-analysis';
            if (invalid && !(error instanceof JournalGenerationError))
                await checked(x, 'analysis-checked', ['invalid-analysis-format']);
            if (invalid && x.corrections < 1 && x.calls < 3) {
                x.corrections++;
                x.trace.push('repair_analysis');
                await x.input.recordDiagnostic?.({ step: 'correction-started', phase: 'analysis-correction', afterCall: x.calls });
                if (!x.lastIssues.length)
                    x.lastIssues = ['invalid-analysis-format'];
                await analyze(x);
            }
            else
                x.failure = invalid ? 'invalid-analysis' : failureOf(error);
        }
    }
    function fuse(x: GenerationExecution) {
        x.trace.push('program_fusion');
        x.fusion = fuseJournalAnalysis(x.models.photography, x.models.sunset, x.failure ? null : x.ai, x.input.fusionParameters);
        x.body = createFoundation(x.models, x.fusion, x.failure ? [] : x.knowledge, x.knowledgeCoverage);
    }
    async function edit(x: GenerationExecution, phase: 'editorial' | 'editorial-correction' = 'editorial') {
        if (x.failure)
            return;
        x.trace.push('edit_issue');
        try {
            const input = {
                target: x.models.evidence.target, fusion: x.fusion, sectionPlan: sectionPlan(x.models), facts: factsFor(x.models).map(f => ({
                    id: f.id, kind: f.kind, text: f.text, range: f.range
                })), knowledge: promptKnowledge(x.knowledge),
                risks: x.models.photography.risks, unknowns: x.body.unknowns, correction: promptAliases(x).correction(x.lastIssues, x.quantityUnitIssue)
            };
            const {decoded: editorial} = await invoke(x, phase, input, EditorialSchema, EDITORIAL_INSTRUCTIONS);
            const plan = sectionPlan(x.models);
            const complete = {
                sections: editorial.sections.map(section => ({
                    ...section, factIds: plan.find(p => p.id === section.id)?.factIds ?? []
                }))
            };
            const finalized=finalizeJournalBody(x.models,x.fusion,x.knowledge,x.knowledgeCoverage,complete.sections,x.ai,{actualPromptVersion:JOURNAL_PROMPT_VERSION,now:new Date(clock()).toISOString()});
            const issues = validateEditorial({sections:finalized.sections}, x.models, x.knowledge);
            await checked(x, 'editorial-checked', issues);
            if (issues.length) {
                x.lastIssues = issues;
                x.body = createFoundation(x.models, x.fusion, x.knowledge, x.knowledgeCoverage);
                return;
            }
            x.body = finalized.body;
            x.finalization = finalized.finalization;
            x.lastIssues = [];
        }
        catch (error) {
            if ((error as {
                code?: string;
            })?.code === 'SITE_MODEL_INVALID_OUTPUT' || error instanceof z.ZodError) {
                x.lastIssues = ['invalid-editorial-format'];
                await checked(x, 'editorial-checked', x.lastIssues);
            } else
                x.failure = failureOf(error);
        }
    }
    async function validate(x: GenerationExecution) {
        x.trace.push('check_facts_semantics');
        x.checks = checkJournal(x.body, x.models, x.fusion, x.ai, x.failure ? [] : x.knowledge);
        if (x.lastIssues.length)
            x.checks = {
                ...x.checks, passed: false, issues: x.lastIssues
            };
        if (!x.failure) await checked(x, 'semantics-checked', x.checks.issues);
    }
    async function repair(x: GenerationExecution) {
        if (x.failure || x.checks.passed)
            return;
        if (x.corrections >= 1 || x.calls >= 3) {
            x.failure = 'semantic-check-failed';
            return;
        }
        x.corrections++;
        x.trace.push('repair_editorial');
        x.lastIssues = x.checks.issues;
        await x.input.recordDiagnostic?.({ step: 'correction-started', phase: 'editorial-correction', afterCall: x.calls });
        await edit(x, 'editorial-correction');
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
    const services = createGenerationServices(dependencies), x = await services.prepare(input);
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
