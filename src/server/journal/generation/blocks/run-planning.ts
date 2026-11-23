import { z } from 'zod';
import { createFoundation } from '../../../../content/journal';
import { fuseJournalAnalysis, type FusionParameters } from '../../../../domain/photography/fusion';
import { SITE_MODEL_BUDGET } from '../../model/profile-settings';
import { digest } from '../../store/contracts';
import type { CompilerInputs } from './compiler';
import { createGroupContexts, type GroupContext } from './context';
import type { AnalysisFactSheet, EditorialPlan } from './editorial-plan';
import { configurationIdentity, type CallEnvelope, type ConfigurationEvidence, type TimelineInput } from './budget';
import { packBlockBatches, planEditionBatches, remainingPackedBatches, type PackedBatches, type PackingOptions } from './packing';
import type { BlockKey, BlockManifest } from './manifest';
import { journalReviewPlanningShape } from './review';
import { planReviewRounds, type ReviewMeasurement } from './review-contract';

const BUILD_KIND = ['opportunity', 'window', 'sunset', 'preferences', 'section'] as const;
const CALL_KINDS = ['analysis', 'editorial', 'analysis-repair', 'editorial-repair', 'review', 'review-followup'] as const;

const natural = z.number().int().nonnegative();
const positive = z.number().int().positive();
const sourceText = z.string().min(1).max(300);
const modelIdentity = z.strictObject({version: natural, profileId: z.uuid(), profileRevision: natural,
    provider: z.enum(['codex-subscription', 'openai-compatible']), model: z.string().min(1), effortOrMode: z.string().min(1)});
const evidenceSchema = z.strictObject({
    identity: modelIdentity, basis: z.enum(['isolated-measurement', 'controlled-clock']), source: sourceText,
    capacity: z.strictObject({
        maxContextTokens: positive, maxOutputTokens: positive, maxHttpBodyBytes: positive.nullable(),
        responseOverheadBytes: natural, inputTokensPerByte: z.number().positive(), outputTokensPerByte: z.number().positive(),
        fixedInputTokens: natural, verifiedParallelism: positive.max(2),
    }),
    durations: z.array(z.strictObject({kind: z.enum(CALL_KINDS), maxPromptBytes: positive, maxOutputBytes: positive,
        providerMs: positive, sampleCount: positive, timedOut: z.boolean(), source: sourceText})).max(120),
    lockWaitMs: natural,
});
const reviewSchema = z.strictObject({
    identity: modelIdentity, source: sourceText, copy: z.record(z.string(), z.strictObject({short: positive, full: positive})),
    reservedAuthorityBytes: natural,
    reasons: z.strictObject({
        text: z.strictObject({opportunity: positive, window: positive, sunset: positive}),
        reservedAuthorityBytes: natural,
    }).optional(),
});
export const BlockRunMeasurementsSchema = z.strictObject({
    mode: z.enum(['acceptance', 'calibration', 'test']),
    evidence: evidenceSchema, review: reviewSchema,
    batch: z.strictObject({source: sourceText, outputPerBlock: z.record(z.enum(BUILD_KIND), positive),
        unbornEditorialBytesPerBlock: natural, unbornRepairBytesPerBlock: natural,
        promptLimit: positive.max(SITE_MODEL_BUDGET.inputBytes).optional()}),
    local: z.strictObject({source: sourceText, fusionMs: natural, compilePerCallMs: natural, finalizationMs: natural, commitMs: positive}),
});
export type BlockRunMeasurements = z.infer<typeof BlockRunMeasurementsSchema>;
export type PackedRunBatch = ReturnType<typeof packBlockBatches>['batches'][number];
type Work = TimelineInput['work'];

export function bindRunMeasurements(measurements: BlockRunMeasurements, manifest: BlockManifest) {
    const value = BlockRunMeasurementsSchema.parse(measurements);
    const {evidence, review, mode} = value;
    const identity = digest(configurationIdentity(manifest.configuration));
    if (digest(evidence.identity) !== identity || digest(review.identity) !== identity ||
        (mode === 'test') !== (evidence.basis === 'controlled-clock'))
        throw new Error('block-run-measurement-identity');
    return value;
}

export class RunPlanUnavailable extends Error {
    constructor(readonly code: string, readonly detail: unknown) { super(code); }
}

function packingMeasurements(measurements: BlockRunMeasurements, config: BlockManifest['configuration']): PackingOptions['buildCallEnvelope'] {
    return (batch, size) => {
        const {outputPerBlock, unbornEditorialBytesPerBlock, unbornRepairBytesPerBlock} = measurements.batch;
        const outputBytes = Math.min(size.outputBytes, 2 + batch.slots.reduce((sum, {block}) => sum + outputPerBlock[block.kind], 0));
        const reserve = batch.planningOnly ? batch.slots.length *
            ((batch.stage === 'editorial' ? unbornEditorialBytesPerBlock : 0) + (batch.operation === 'repair' ? unbornRepairBytesPerBlock : 0)) : 0;
        return {...size, outputBytes, promptBytes: size.promptBytes + reserve,
            httpBodyBytes: config.provider === 'openai-compatible' ? size.httpBodyBytes! + 2 * reserve : null};
    };
}

type PlanningInputs = {
    manifest: BlockManifest; measurements: BlockRunMeasurements; inputs: CompilerInputs; facts: AnalysisFactSheet;
    preview: EditorialPlan;
    reviewBounds: readonly [CallEnvelope, CallEnvelope];
    representativeRepair: CallEnvelope;
    initialPacking: Map<string, PackedBatches>;
};
export function createRunPlanning(manifest: BlockManifest, measurements: BlockRunMeasurements, inputs: CompilerInputs,
    facts: AnalysisFactSheet, preview: EditorialPlan, parameters: FusionParameters): PlanningInputs {
    const {models, knowledge} = inputs, {configuration: config} = manifest;
    const foundation = createFoundation(models, previewFusion(inputs, parameters), knowledge, manifest.knowledge.coverage);
    const shape = journalReviewPlanningShape(foundation, manifest, preview);
    const rounds = planReviewRounds(shape, config, measurements.evidence, measurements.review satisfies ReviewMeasurement);
    if (rounds.state !== 'fits' || !rounds.rounds) throw new RunPlanUnavailable(rounds.reason ?? 'review-capacity', rounds);
    const keys = manifest.blocks.filter(block => block.kind === 'section').map(block => block.blockKey);
    const selected = keys.includes('section:headline') ? 'section:headline' : keys[0];
    const dummy = {parentDigest: '0'.repeat(64), original: null,
        issues: [{code: 'representative-content-repair', fieldPath: ['full']}]};
    const groups = createGroupContexts(manifest, inputs.catalogs, facts, [selected],
        {plan: preview, planningOnly: true, repairs: {[selected]: dummy}});
    const packed = packBlockBatches(groups, packingOptions({manifest, measurements}));
    if (!packed.batches.length) throw new RunPlanUnavailable('representative-repair-envelope', packed.oversized);
    return {manifest, measurements, inputs, facts, preview, reviewBounds: rounds.rounds, initialPacking: new Map(),
        representativeRepair: {...packed.batches[0].size, id: 'representative-content-repair'}};
}

export function previewFusion({models}: CompilerInputs, parameters?: FusionParameters) {
    return fuseJournalAnalysis(models.photography, models.sunset, null, parameters);
}

function packingOptions({manifest, measurements}: Pick<PlanningInputs, 'manifest' | 'measurements'>, evidence: ConfigurationEvidence = measurements.evidence) {
    return {config: manifest.configuration, evidence, promptLimit: measurements.batch.promptLimit,
        buildCallEnvelope: packingMeasurements(measurements, manifest.configuration)};
}

export function packRepairs(planning: PlanningInputs, partitions: GroupContext[][], evidence: ConfigurationEvidence) {
    return partitions.flatMap(groups => {
        const packed = packBlockBatches(groups, {...packingOptions(planning, evidence), policy: 'compact'});
        if (packed.oversized.length) throw new RunPlanUnavailable('repair-envelope', packed.oversized);
        return packed.batches;
    });
}

type PlanWork = {
    analysis: GroupContext[]; editorial: GroupContext[];
    repairs: PackedRunBatch[];
    fixed: CallEnvelope[];
    reviews: Work['reviews'];
    initial: boolean;
    phase: TimelineInput['phase'];
    keepRepairReserve: boolean;
    waitMs: number;
};

export function planRunWork(planning: PlanningInputs, nowMs: number, evidence: ConfigurationEvidence, work: PlanWork) {
    const {manifest, measurements, representativeRepair} = planning;
    const {configuration: config, deadlineMs, run} = manifest;
    const {fusionMs, compilePerCallMs, finalizationMs, commitMs} = measurements.local;
    const fixedAnalysis = work.fixed.filter(call => call.kind === 'analysis');
    const fixedEditorial = work.fixed.filter(call => call.kind === 'editorial');
    const analysisRepairs = [...work.repairs.map(batch => batch.size), ...work.fixed].filter(call => call.kind === 'analysis-repair');
    const editorialRepairs = [...work.repairs.map(batch => batch.size), ...work.fixed].filter(call => call.kind === 'editorial-repair');
    const options = packingOptions(planning, evidence);
    function pack(groups: readonly GroupContext[], options: PackingOptions) {
        if (!groups.length) return packBlockBatches(groups, options);
        const cacheKey = `${options.policy}:${groups[0].stage}:${groups[0].planningOnly}`;
        const prior = planning.initialPacking.get(cacheKey);
        const reused = prior && remainingPackedBatches(prior, groups, config);
        if (reused) return reused;
        const packed = packBlockBatches(groups, options);
        planning.initialPacking.set(cacheKey, packed);
        return packed;
    }
    const base = {config, evidence, claimedAtMs: run.claimedAtMs, nowMs, deadlineMs, phase: work.phase,
        planningStage: work.initial ? 'initial' as const : 'remaining' as const, waitMs: work.waitMs,
        scheduling: 'waves' as const,
        preparationMs: 0, fusionMs: work.phase === 'before-editorial' || work.phase === 'analysis-revision' ? fusionMs : 0,
        compilationMs: compilePerCallMs * (work.repairs.length + work.fixed.length + work.reviews.length + Number(work.keepRepairReserve)),
        compilationPerCallMs: compilePerCallMs, fixedAnalysis, fixedEditorial, pack,
        finalizationMs, commitMs,
        work: {reviews: work.reviews, analysisRepairs, editorialRepairs, representativeRepair: work.keepRepairReserve ? representativeRepair : undefined}};
    return planEditionBatches(work.analysis, work.editorial, base, options);
}

export function operationOrder<T extends {size: CallEnvelope}>(queue: T[],
    perCall: {call: CallEnvelope; ms: number}[]): T[] {
    const estimate = new Map(perCall.map(row => [row.call.id, row.ms]));
    return [...queue].sort((a, b) => (estimate.get(b.size.id) ?? 0) - (estimate.get(a.size.id) ?? 0));
}

export function stageKeys(manifest: BlockManifest, stage: 'analysis' | 'editorial'): BlockKey[] {
    return manifest.blocks.filter(block => block.stage === stage).map(block => block.blockKey);
}
