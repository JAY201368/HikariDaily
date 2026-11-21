import { z } from 'zod';
import { CopySchema } from '../contracts';
import { BLOCK_VERSIONS, type BlockManifest, type PlanningConfig } from './manifest';
import { checkCallCapacity, configurationIdentity, type CallEnvelope, type ConfigurationEvidence, type CapacityResult } from './budget';
import { measureModelPrompt, type ModelPrompt } from './context';

export const REVIEW_RULES = ['contradiction', 'risk-conflict', 'missing-content'] as const;
const styleRuleCodes = new Set([
    'edition-style', 'style', 'copy-policy', 'defensive-disclaimer', 'punctuation', 'incomplete-sentence',
    'word-count', 'short-full-duplicate', 'semantic-duplicate', 'repetition', 'section-scope',
]);
export function isReviewStyleNote(value: unknown) {
    return typeof value === 'object' && value !== null && 'ruleCode' in value &&
        typeof value.ruleCode === 'string' && styleRuleCodes.has(value.ruleCode);
}
export const REVIEW_ROUNDS = 2;
export const REVIEW_VARIANTS = ['short', 'full'] as const;
const variant = z.enum(REVIEW_VARIANTS);
const sectionAlias = z.string().regex(/^s[0-9]{1,3}$/u);
const authorityAlias = z.string().regex(/^a[0-9]{1,5}$/u);
const plain = (limit: number) => z.string().min(1).max(limit).regex(/^[^\p{Cc}\p{Cf}\p{Cs}]+$/u);
const quoteLimit = 40, instructionLimit = 52;
const sha = z.string().regex(/^[a-f0-9]{64}$/u);
export const ReviewBindingSchema = z.strictObject({
    reviewId: z.string().min(1), editionDraftDigest: sha, blockRevisionDigests: z.record(z.string(), sha),
    planDigest: sha, reviewerVersion: z.literal(BLOCK_VERSIONS.review),
});
export type ReviewBinding = z.infer<typeof ReviewBindingSchema>;
export const ReviewProofSchema = z.strictObject({
    binding: ReviewBindingSchema, requestDigest: sha, rawDigest: sha, proofDigest: sha,
});
export type ReviewProof = z.infer<typeof ReviewProofSchema>;

export function reviewSectionGrants(manifest: BlockManifest) {
    return Object.fromEntries(manifest.blocks.filter(block => block.kind === 'section')
        .sort((a, b) => a.rank - b.rank).map((block, index) => [`s${index}`, block.blockKey]));
}

export const ReviewIssueSchema = z.strictObject({
    ruleCode: z.enum(REVIEW_RULES),
    responsibleKeys: z.tuple([sectionAlias]),
    relatedKeys: z.array(sectionAlias).max(2),
    fieldPath: z.tuple([sectionAlias, variant]),
    quote: plain(quoteLimit),
    authorityRefs: z.array(authorityAlias).max(2),
    repairInstruction: plain(instructionLimit),
});
export type ReviewIssue = z.infer<typeof ReviewIssueSchema>;
export const reviewIssueCapacity = (sectionCount: number) => sectionCount * REVIEW_VARIANTS.length * REVIEW_RULES.length;
export function reviewOutputSchema(sectionCount: number) {
    if (!Number.isSafeInteger(sectionCount) || sectionCount < 1 || sectionCount > 1000) throw new Error('review-section-count');
    return z.strictObject({issues: z.array(ReviewIssueSchema).max(reviewIssueCapacity(sectionCount))});
}
const SectionSchema = CopySchema.pick({short: true, full: true}).extend({
    key: sectionAlias, duty: z.string(), authorityRefs: z.array(authorityAlias), ownedBy: z.array(sectionAlias),
});
const change = z.strictObject({
    fieldPath: ReviewIssueSchema.shape.fieldPath, before: sha, after: sha, changedFrom: z.number().int().nonnegative(),
    removedLength: z.number().int().nonnegative(), insertedLength: z.number().int().nonnegative(),
});
export const ReviewInputSchema = z.strictObject({
    version: z.literal(BLOCK_VERSIONS.review), round: z.union([z.literal(1), z.literal(2)]), editionDraftDigest: sha, planDigest: sha,
    authority: z.record(authorityAlias, z.string()),
    sections: z.array(SectionSchema).min(1),
    previous: z.strictObject({
        issues: z.array(ReviewIssueSchema), changes: z.array(change),
        protocolIssue: plain(instructionLimit).nullable(),
    }).nullable(),
});
export type ReviewInput = z.infer<typeof ReviewInputSchema>;
export type ReviewAuthorityShape = Omit<ReviewInput, 'round' | 'sections' | 'previous'> & {
    sections: (Omit<ReviewInput['sections'][number], 'short' | 'full'> & {sectionType: string})[];
};
export type ReviewCopyEnvelope = Record<string, {short: number; full: number}>;
export const reviewSectionType = (id: string) => id.startsWith('goal:') ? 'goal' : id.split(':').at(-1)!;

export const REVIEW_INSTRUCTIONS = '逐栏审查全部短文和全文，只报告三类可定位的缺陷：contradiction 是与本栏 fact 或 claim 冲突的事实或时态；risk-conflict 是与本栏的明确风险或停拍主张冲突的行动；missing-content 是本栏没有提供 duty 明确要求的实质信息。逐项引用对应依据键与责任栏目原文；缺项引用应承载该内容的原文。相关栏目仅作定位，以本栏依据归责。同类同字段归并。标点、字数、措辞、同文和免责措辞均属写作建议，终审不报告。无上述问题返回空列表。';

export function reviewPrompt(input: ReviewInput): ModelPrompt {
    return {purpose: 'journal-block-review', promptVersion: BLOCK_VERSIONS.review, instructions: REVIEW_INSTRUCTIONS,
        input, responseSchema: z.toJSONSchema(reviewOutputSchema(input.sections.length)) as Record<string, unknown>};
}
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const largestIssue: ReviewIssue = {
    ruleCode: 'missing-content', responsibleKeys: ['s999'], relatedKeys: ['s998', 's999'], fieldPath: ['s999', 'short'],
    quote: '界'.repeat(quoteLimit), authorityRefs: ['a99999', 'a99998'], repairInstruction: '界'.repeat(instructionLimit),
};
export function reviewOutputBound(count: number) {
    reviewOutputSchema(count);
    return bytes({issues: Array.from({length: reviewIssueCapacity(count)}, () => largestIssue)});
}
export function reviewWireOutputBound(count: number) {
    reviewOutputSchema(count);
    const escaped = {...largestIssue, quote: '\\'.repeat(quoteLimit), repairInstruction: '\\'.repeat(instructionLimit)};
    return bytes(JSON.stringify({issues: Array.from({length: reviewIssueCapacity(count)}, () => escaped)})) - 2;
}

export type ReviewSize = ReturnType<typeof measureReviewRequest>;
export function measureReviewRequest(input: ReviewInput, configuration: PlanningConfig) {
    const modelPrompt = reviewPrompt(input);
    return {...measureModelPrompt(modelPrompt, configuration), outputBytes: reviewOutputBound(input.sections.length), outputWireContentBytes: reviewWireOutputBound(input.sections.length)};
}

export function reviewHardBounds(shape: ReviewAuthorityShape, configuration: PlanningConfig) {
    return reviewBounds(shape, configuration, null);
}
export function reviewPlanningBounds(shape: ReviewAuthorityShape, configuration: PlanningConfig, copy: ReviewCopyEnvelope) {
    return reviewBounds(shape, configuration, copy);
}
function reviewBounds(shape: ReviewAuthorityShape, configuration: PlanningConfig, copy: ReviewCopyEnvelope | null) {
    const {sections, ...authority} = shape;
    reviewOutputSchema(sections.length);
    const copyValues = sections.map(({sectionType, ...section}) => {
        if (!copy) return {...section, short: '\u0000'.repeat(CopySchema.shape.short.maxLength!), full: '\u0000'.repeat(CopySchema.shape.full.maxLength!)};
        const envelope = copy[sectionType];
        if (!envelope || !REVIEW_VARIANTS.every(variant => Number.isSafeInteger(envelope[variant]) && envelope[variant] > 0))
            throw new Error('review-copy-measurement-required');
        return {...section, short: '', full: ''};
    });
    const initial = {...authority, round: 1 as const, sections: copyValues, previous: null};
    const previous = {
        issues: Array.from({length: reviewIssueCapacity(sections.length)}, () => largestIssue),
        changes: copyValues.flatMap(({key}) => REVIEW_VARIANTS.map(field => ({fieldPath: [key, field] as [string, typeof field],
            before: 'a'.repeat(64), after: 'b'.repeat(64), changedFrom: 5000, removedLength: 5000, insertedLength: 5000}))),
        protocolIssue: '界'.repeat(instructionLimit),
    };
    const sized = [measureReviewRequest(initial, configuration),
        measureReviewRequest({...initial, round: 2, previous}, configuration)] as const;
    if (!copy) return sized;
    // The measured plan supplies serialized content bytes (inside the JSON
    // quotes), not code points. Escaping for outer HTTP adds at most one byte
    // per byte of this already serialized content.
    const plannedBytes = sections.reduce((sum, {sectionType}) => sum + copy[sectionType].short + copy[sectionType].full, 0);
    const addCopy = (size: ReviewSize) => ({...size, promptBytes: size.promptBytes + plannedBytes,
        httpBodyBytes: size.httpBodyBytes === null ? null : size.httpBodyBytes + 2 * plannedBytes});
    return [addCopy(sized[0]), addCopy(sized[1])] as const;
}


export type ReviewMeasurement = {
    identity: ConfigurationEvidence['identity'];
    source: string;
    copy: ReviewCopyEnvelope;
    /** Additional envelope bytes for authority that will be finalized after
     * fusion. Includes any resulting section, authority or version metadata. */
    reservedAuthorityBytes: number;
};
export function planReviewRounds(shape: ReviewAuthorityShape, config: PlanningConfig,
    evidence: ConfigurationEvidence | null, measurement: ReviewMeasurement | null) {
    const hardBounds = reviewHardBounds(shape, config);
    const outputProbe: CallEnvelope = {kind: 'review', id: 'review-output-capacity', promptBytes: 0,
        httpBodyBytes: config.provider === 'openai-compatible' ? 0 : null, outputBytes: hardBounds[0].outputBytes,
        outputWireContentBytes: hardBounds[0].outputWireContentBytes};
    const outputCapacity = checkCallCapacity(outputProbe, config, evidence);
    if (outputCapacity.state === 'infeasible') return {state: outputCapacity.state, reason: outputCapacity.reason, hardBounds, outputCapacity};
    const noMeasurement = !measurement?.source || Object.entries(configurationIdentity(config)).some(([key, value]) =>
        measurement.identity[key as keyof ReviewMeasurement['identity']] !== value);
    if (noMeasurement || !measurement) return {state: 'measurement-required' as const, reason: 'review-copy-envelope', hardBounds};
    const {reservedAuthorityBytes, copy} = measurement;
    if (!Number.isSafeInteger(reservedAuthorityBytes) || reservedAuthorityBytes < 0) throw new Error('review-authority-envelope');
    if (shape.sections.some(section => !copy[section.sectionType])) return {state: 'measurement-required' as const, reason: 'review-copy-envelope', hardBounds};
    const [first, second] = reviewPlanningBounds(shape, config, copy);
    const make = (size: ReviewSize, kind: 'review' | 'review-followup'): CallEnvelope => ({...size, id: kind, kind,
        promptBytes: size.promptBytes + reservedAuthorityBytes,
        httpBodyBytes: size.httpBodyBytes === null ? null : size.httpBodyBytes + 2 * reservedAuthorityBytes,
    });
    const rounds = [make(first, 'review'), make(second, 'review-followup')] as const;
    const capacities = rounds.map(call => checkCallCapacity(call, config, evidence));
    const failed = capacities.find(result => result.state === 'infeasible') ?? capacities.find(result => result.state === 'measurement-required');
    return {state: failed?.state ?? 'fits', reason: failed?.reason ?? null, hardBounds, rounds, capacities, measurementSource: measurement.source};
}

export function checkActualReview(input: ReviewInput, expectedSectionKeys: readonly string[], config: PlanningConfig,
    evidence: ConfigurationEvidence | null, planned?: CallEnvelope):
    {call: CallEnvelope; capacity: CapacityResult; exceededPlan: boolean} {
    const exact = ReviewInputSchema.parse(input);
    const kind: CallEnvelope['kind'] = input.round === 1 ? 'review' : 'review-followup';
    if ((exact.round === 1) !== (exact.previous === null) ||
        exact.sections.length !== expectedSectionKeys.length || new Set(exact.sections.map(section => section.key)).size !== exact.sections.length ||
        exact.sections.some(section => !expectedSectionKeys.includes(section.key)) ||
        exact.previous && (exact.previous.issues.length > reviewIssueCapacity(exact.sections.length) || exact.previous.changes.length > 2 * exact.sections.length))
        throw new Error('review-round-shape');
    const call = {...measureReviewRequest(exact, config), id: kind, kind};
    const exceededPlan = !!planned && (call.kind !== planned.kind || call.promptBytes > planned.promptBytes ||
        (call.httpBodyBytes ?? 0) > (planned.httpBodyBytes ?? 0) || call.outputBytes > planned.outputBytes);
    return {call, capacity: checkCallCapacity(call, config, evidence), exceededPlan};
}
