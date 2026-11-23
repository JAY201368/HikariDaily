import { z } from 'zod';
import { BlockAIAnalysisSchema, CopySchema } from '../contracts';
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
const reasonAlias = z.string().regex(/^r[0-9]{1,3}$/u);
const reviewAlias = z.union([sectionAlias, reasonAlias]);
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

export function reviewReasonGrants(manifest: BlockManifest) {
    return Object.fromEntries(manifest.blocks.filter(block => block.stage === 'analysis' && block.kind !== 'preferences')
        .map((block, index) => [`r${index}`, block.blockKey]));
}

export const ReviewIssueSchema = z.strictObject({
    ruleCode: z.enum(REVIEW_RULES),
    responsibleKeys: z.tuple([reviewAlias]),
    relatedKeys: z.array(reviewAlias).max(2),
    fieldPath: z.union([z.tuple([sectionAlias, variant]), z.tuple([reasonAlias, z.literal('reason')])]),
    quote: plain(quoteLimit),
    authorityRefs: z.array(authorityAlias).max(2),
    repairInstruction: plain(instructionLimit),
});
export type ReviewIssue = z.infer<typeof ReviewIssueSchema>;
export const reviewIssueCapacity = (sectionCount: number, reasonCount: number) =>
    sectionCount * REVIEW_VARIANTS.length * REVIEW_RULES.length + reasonCount;
export function reviewOutputSchema(sectionCount: number, reasonCount: number) {
    if (!Number.isSafeInteger(sectionCount) || sectionCount < 1 || sectionCount > 1000 ||
        !Number.isSafeInteger(reasonCount) || reasonCount < 1 || reasonCount > 1000) throw new Error('review-row-count');
    return z.strictObject({issues: z.array(ReviewIssueSchema).max(reviewIssueCapacity(sectionCount, reasonCount))});
}
const SectionSchema = CopySchema.pick({short: true, full: true}).extend({
    key: sectionAlias, duty: z.string(), authorityRefs: z.array(authorityAlias), ownedBy: z.array(sectionAlias),
});
export const REVIEW_REASON_TYPES = ['opportunity', 'window', 'sunset'] as const;
const ReasonSchema = z.strictObject({
    key: reasonAlias, duty: z.string(), authorityRefs: z.array(authorityAlias), exports: z.array(sectionAlias).min(1),
    reason: BlockAIAnalysisSchema.shape.opportunities.element.shape.reason,
});
const reasonLimits: Record<typeof REVIEW_REASON_TYPES[number], number> = {
    opportunity: BlockAIAnalysisSchema.shape.opportunities.element.shape.reason.maxLength!,
    window: BlockAIAnalysisSchema.shape.tradeoffs.element.shape.reason.maxLength!,
    sunset: BlockAIAnalysisSchema.shape.sunset.shape.reason.maxLength!,
};
const fieldPath = ReviewIssueSchema.shape.fieldPath;
const offset = z.number().int().nonnegative();
const previousIssue = z.tuple([fieldPath, ReviewIssueSchema.shape.ruleCode, ReviewIssueSchema.shape.quote,
    ReviewIssueSchema.shape.authorityRefs, ReviewIssueSchema.shape.repairInstruction, ReviewIssueSchema.shape.relatedKeys]);
const change = z.tuple([fieldPath, offset, offset, offset]);
export function reviewPreviousIssue(issue: ReviewIssue, authorityRefs: string[]): z.infer<typeof previousIssue> {
    return [issue.fieldPath, issue.ruleCode, issue.quote, authorityRefs, issue.repairInstruction, issue.relatedKeys];
}
export const ReviewInputSchema = z.strictObject({
    version: z.literal(BLOCK_VERSIONS.review), round: z.union([z.literal(1), z.literal(2)]), editionDraftDigest: sha, planDigest: sha,
    authority: z.record(authorityAlias, z.string()),
    sections: z.array(SectionSchema).min(1),
    reasons: z.array(ReasonSchema).min(1),
    previous: z.strictObject({
        issues: z.array(previousIssue), changes: z.array(change),
        protocolIssue: plain(instructionLimit).nullable(),
    }).nullable(),
});
export type ReviewInput = z.infer<typeof ReviewInputSchema>;
export type ReviewField = ReviewIssue['fieldPath'][1];
export type ReviewAuthorityShape = Omit<ReviewInput, 'round' | 'sections' | 'reasons' | 'previous'> & {
    sections: (Omit<ReviewInput['sections'][number], 'short' | 'full'> & {sectionType: string})[];
    reasons: (Omit<ReviewInput['reasons'][number], 'reason'> & {reasonType: typeof REVIEW_REASON_TYPES[number]})[];
};
export type ReviewReasonEnvelope = Record<typeof REVIEW_REASON_TYPES[number], number>;
export type ReviewCopyEnvelope = Record<string, {short: number; full: number}>;
export const reviewSectionType = (id: string) => id.startsWith('goal:') ? 'goal' : id.split(':').at(-1)!;

export const REVIEW_INSTRUCTIONS = [
    '逐一读完 sections 的所有 short/full 和 reasons 的每条公开分析理由。reasons 中每条原文只列一次，exports 指出引用它的全文栏目；问题归到理由原块，不归到引用它的栏目。',
    '只报告三类有依据的缺陷。contradiction 表示与同版依据冲突，或断言了依据没有提供的事实、观测、数值、时间或资格；risk-conflict 表示行动与已知风险、已过或停止推荐时段冲突；missing-content 表示缺少 duty 要求的实质内容。',
    '根据完整句和上下文区分否定、条件、建议、现场观测、预报、天文计算与摄影推断。核对窗口所属范围、时间、风险资格、未知、局部与整体、原值精度、比较和数值来源。预报雨量不能证明地表湿润或已有倒影，可以据此给出条件拍法。',
    '二审 previous.issues 每项依次为路径、类别、原文、仍适用的依据、修正说明、关联行；changes 依次为路径、差异起点、删除长度、插入长度。仍需核对完整新稿。',
    '每项引用责任字段的准确原文和能证明具体冲突或数据缺项的依据键。fieldPath 为 [栏目键,short/full] 或 [理由键,reason]；缺内容时引用承载该内容的原文及 duty。栏目按同类同字段归并。每条理由最多一项，合并修正说明。标点、字数、措辞、同文和免责措辞无需报告。全部核对无问题时给空列表。',
].join('\n');

export function reviewPrompt(input: ReviewInput): ModelPrompt {
    return {purpose: 'journal-block-review', promptVersion: BLOCK_VERSIONS.review, instructions: REVIEW_INSTRUCTIONS,
        input, responseSchema: z.toJSONSchema(reviewOutputSchema(input.sections.length, input.reasons.length)) as Record<string, unknown>};
}
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const largestIssue: ReviewIssue = {
    ruleCode: 'missing-content', responsibleKeys: ['s999'], relatedKeys: ['s998', 's999'], fieldPath: ['s999', 'short'],
    quote: '界'.repeat(quoteLimit), authorityRefs: ['a99999', 'a99998'], repairInstruction: '界'.repeat(instructionLimit),
};
const largestReasonIssue: ReviewIssue = {...largestIssue, responsibleKeys: ['r999'], fieldPath: ['r999', 'reason']};
const worstIssues = (sections: number, reasons: number, encode = (issue: ReviewIssue) => issue) => [
    ...Array.from({length: reviewIssueCapacity(sections, 0)}, () => encode(largestIssue)),
    ...Array.from({length: reasons}, () => encode(largestReasonIssue)),
];
export function reviewOutputBound(sections: number, reasons: number) {
    reviewOutputSchema(sections, reasons);
    return bytes({issues: worstIssues(sections, reasons)});
}
export function reviewWireOutputBound(sections: number, reasons: number) {
    reviewOutputSchema(sections, reasons);
    const escaped = (issue: ReviewIssue) => ({...issue, quote: '\\'.repeat(quoteLimit), repairInstruction: '\\'.repeat(instructionLimit)});
    return bytes(JSON.stringify({issues: worstIssues(sections, reasons, escaped)})) - 2;
}

export type ReviewSize = ReturnType<typeof measureReviewRequest>;
export function measureReviewRequest(input: ReviewInput, configuration: PlanningConfig) {
    const modelPrompt = reviewPrompt(input);
    return {...measureModelPrompt(modelPrompt, configuration), outputBytes: reviewOutputBound(input.sections.length, input.reasons.length), outputWireContentBytes: reviewWireOutputBound(input.sections.length, input.reasons.length)};
}

export function reviewHardBounds(shape: ReviewAuthorityShape, configuration: PlanningConfig) {
    return reviewBounds(shape, configuration, null);
}
export function reviewPlanningBounds(shape: ReviewAuthorityShape, configuration: PlanningConfig, copy: ReviewCopyEnvelope,
    reasons: ReviewReasonEnvelope) {
    return reviewBounds(shape, configuration, copy, reasons);
}
function reviewBounds(shape: ReviewAuthorityShape, configuration: PlanningConfig, copy: ReviewCopyEnvelope | null,
    reasonBytes: ReviewReasonEnvelope = {opportunity: 3 * reasonLimits.opportunity, window: 3 * reasonLimits.window, sunset: 3 * reasonLimits.sunset}) {
    const {sections, reasons, ...authority} = shape;
    reviewOutputSchema(sections.length, reasons.length);
    const reasonValues = reasons.map(({reasonType, ...row}) => ({...row, reason: copy ? '' : '\u0000'.repeat(reasonLimits[reasonType])}));
    const copyValues = sections.map(({sectionType, ...section}) => {
        if (!copy) return {...section, short: '\u0000'.repeat(CopySchema.shape.short.maxLength!), full: '\u0000'.repeat(CopySchema.shape.full.maxLength!)};
        const envelope = copy[sectionType];
        if (!envelope || !REVIEW_VARIANTS.every(variant => Number.isSafeInteger(envelope[variant]) && envelope[variant] > 0))
            throw new Error('review-copy-measurement-required');
        return {...section, short: '', full: ''};
    });
    const initial = {...authority, round: 1 as const, sections: copyValues, reasons: reasonValues, previous: null};
    const previous = {
        issues: worstIssues(sections.length, reasons.length).map(issue => reviewPreviousIssue(issue, issue.authorityRefs)),
        changes: [...copyValues.flatMap(({key}) => REVIEW_VARIANTS.map(field => [key, field] as [string, ReviewField])),
            ...reasonValues.map(({key}) => [key, 'reason'] as [string, ReviewField])]
            .map((path): z.infer<typeof change> => [path, 5000, 5000, 5000]),
        protocolIssue: '界'.repeat(instructionLimit),
    };
    const sized = [measureReviewRequest(initial, configuration),
        measureReviewRequest({...initial, round: 2, previous}, configuration)] as const;
    if (!copy) return sized;
    // The measured plan supplies serialized content bytes (inside the JSON
    // quotes), not code points. Escaping for outer HTTP adds at most one byte
    // per byte of this already serialized content.
    const plannedBytes = sections.reduce((sum, {sectionType}) => sum + copy[sectionType].short + copy[sectionType].full, 0) +
        reasons.reduce((sum, {reasonType}) => sum + reasonBytes[reasonType], 0);
    const addCopy = (size: ReviewSize) => ({...size, promptBytes: size.promptBytes + plannedBytes,
        httpBodyBytes: size.httpBodyBytes === null ? null : size.httpBodyBytes + 2 * plannedBytes});
    return [addCopy(sized[0]), addCopy(sized[1])] as const;
}


export type ReviewMeasurement = {
    identity: ConfigurationEvidence['identity'];
    source: string;
    copy: ReviewCopyEnvelope;
    /** Per-kind serialized public reason bytes and aggregate additional
     * cited/typed authority bytes measured on the frozen configuration. */
    reasons?: {text: ReviewReasonEnvelope; reservedAuthorityBytes: number};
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
    const reasonMeasurement = measurement.reasons;
    if (reasonMeasurement && (!Number.isSafeInteger(reasonMeasurement.reservedAuthorityBytes) || reasonMeasurement.reservedAuthorityBytes < 0 ||
        REVIEW_REASON_TYPES.some(kind => !Number.isSafeInteger(reasonMeasurement.text[kind]) || reasonMeasurement.text[kind] < 1)))
        throw new Error('review-reason-envelope');
    if (!reasonMeasurement) return {state: 'measurement-required' as const, reason: 'review-reason-envelope', hardBounds};
    const authorityReserve = reservedAuthorityBytes + reasonMeasurement.reservedAuthorityBytes;
    const [first, second] = reviewPlanningBounds(shape, config, copy, reasonMeasurement.text);
    const make = (size: ReviewSize, kind: 'review' | 'review-followup'): CallEnvelope => ({...size, id: kind, kind,
        promptBytes: size.promptBytes + authorityReserve,
        httpBodyBytes: size.httpBodyBytes === null ? null : size.httpBodyBytes + 2 * authorityReserve,
    });
    const rounds = [make(first, 'review'), make(second, 'review-followup')] as const;
    const capacities = rounds.map(call => checkCallCapacity(call, config, evidence));
    const failed = capacities.find(result => result.state === 'infeasible') ?? capacities.find(result => result.state === 'measurement-required');
    return {state: failed?.state ?? 'fits', reason: failed?.reason ?? null, hardBounds, rounds, capacities, measurementSource: measurement.source};
}

export function checkActualReview(input: ReviewInput, expected: {sections: readonly string[]; reasons: readonly string[]}, config: PlanningConfig,
    evidence: ConfigurationEvidence | null, planned?: CallEnvelope):
    {call: CallEnvelope; capacity: CapacityResult; exceededPlan: boolean} {
    const exact = ReviewInputSchema.parse(input);
    const kind: CallEnvelope['kind'] = input.round === 1 ? 'review' : 'review-followup';
    const covers = (rows: {key: string}[], keys: readonly string[]) =>
        rows.length === keys.length && new Set(rows.map(row => row.key)).size === rows.length && rows.every(row => keys.includes(row.key));
    if ((exact.round === 1) !== (exact.previous === null) || !covers(exact.sections, expected.sections) ||
        !covers(exact.reasons, expected.reasons) || exact.reasons.some(row =>
            new Set(row.exports).size !== row.exports.length || row.exports.some(key => !expected.sections.includes(key))) ||
        [...exact.sections, ...exact.reasons].some(row => !row.authorityRefs.length ||
            row.authorityRefs.some(ref => !Object.hasOwn(exact.authority, ref))) ||
        exact.previous && (exact.previous.issues.length > reviewIssueCapacity(exact.sections.length, exact.reasons.length) ||
            exact.previous.changes.length > 2 * exact.sections.length + exact.reasons.length))
        throw new Error('review-round-shape');
    const call = {...measureReviewRequest(exact, config), id: kind, kind};
    const exceededPlan = !!planned && (call.kind !== planned.kind || call.promptBytes > planned.promptBytes ||
        (call.httpBodyBytes ?? 0) > (planned.httpBodyBytes ?? 0) || call.outputBytes > planned.outputBytes);
    return {call, capacity: checkCallCapacity(call, config, evidence), exceededPlan};
}
