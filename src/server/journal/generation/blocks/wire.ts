import { z } from 'zod';
import { AIAnalysisSchema, CopySchema, JournalContentSchema, ScopedAIAnalysisWireSchema } from '../contracts';
import { ScopedQuantityRequestSchema, ScopedWireReasonSchema } from '../quantity-contracts';
import { BLOCK_VERSIONS, type BlockKind, type BlockKey, type BlockSpec } from './manifest';
import type { BlockCatalog } from './catalog';

const shortKey = z.string().regex(/^[a-z][a-z0-9]{0,11}$/u).max(12);
const shortBound = CopySchema.shape.short.maxLength!;
const fullBound = CopySchema.shape.full.maxLength!;
const claimKey = shortKey;
const factor = AIAnalysisSchema.shape.sunset.shape.factors.element;
const quantity = ScopedQuantityRequestSchema.extend({
    display: ScopedQuantityRequestSchema.shape.display.extend({unit: z.string().min(1).max(32)}),
});
const reason = ScopedWireReasonSchema.element.extend({quantities: quantity.array().max(3)}).array().min(1).max(2);
const copySegments = (limit: number) => segment(limit).array().min(1).max(limit).refine(items =>
    items.reduce((sum, item) => sum + ('text' in item ? item.text.length : 1), 0) <= limit, 'copy-length');
const refs = shortKey.array();
const analysisRefs = {factIds: refs.min(1), evidenceIds: refs, knowledgeKeys: refs, reason};
const segment = (maxLength: number) => z.union([
    z.strictObject({text: z.string().min(1).max(maxLength)}),
    z.strictObject({fact: shortKey}),
    z.strictObject({claim: claimKey}),
]);
const noIdOpportunity = ScopedAIAnalysisWireSchema.shape.opportunities.element.omit({id: true});
export const BlockDraftSchemas = {
    opportunity: noIdOpportunity.extend(analysisRefs),
    window: z.strictObject(analysisRefs),
    sunset: ScopedAIAnalysisWireSchema.shape.sunset.extend(analysisRefs),
    preferences: z.strictObject({windowKeys: refs}),
    section: z.strictObject({short: copySegments(shortBound), full: copySegments(fullBound), knowledgeKeys: refs}),
} as const;
export type BlockDrafts = {[Kind in BlockKind]: z.infer<typeof BlockDraftSchemas[Kind]>};

export const ConsumerBlockSchemas = {
    opportunity: AIAnalysisSchema.shape.opportunities.element,
    window: AIAnalysisSchema.shape.tradeoffs.element,
    sunset: AIAnalysisSchema.shape.sunset,
    preferences: AIAnalysisSchema.shape.preferredWindowIds,
    section: CopySchema,
} as const;
export type ConsumerBlocks = {[Kind in BlockKind]: z.infer<typeof ConsumerBlockSchemas[Kind]>};
export const MasterJournalSchema = z.strictObject({analysis: AIAnalysisSchema, content: JournalContentSchema});

/** T05 connects each registration's compiler/validator slots to its implementation.
 * Dispatch and parsing share the batch schema derived below. */
export const BlockContracts = {
    opportunity: {draft: BlockDraftSchemas.opportunity, consumer: ConsumerBlockSchemas.opportunity, compiler: 'opportunity', validator: 'opportunity'},
    window: {draft: BlockDraftSchemas.window, consumer: ConsumerBlockSchemas.window, compiler: 'window', validator: 'window'},
    sunset: {draft: BlockDraftSchemas.sunset, consumer: ConsumerBlockSchemas.sunset, compiler: 'sunset', validator: 'sunset'},
    preferences: {draft: BlockDraftSchemas.preferences, consumer: ConsumerBlockSchemas.preferences, compiler: 'preferences', validator: 'preferences'},
    section: {draft: BlockDraftSchemas.section, consumer: ConsumerBlockSchemas.section, compiler: 'section', validator: 'section'},
} as const;
export const JournalBlockContracts = {
    versions: BLOCK_VERSIONS, blocks: BlockContracts, master: MasterJournalSchema,
    batch: batchDraftSchema,
} as const;

export type DraftGrant = {wireKey: string; blockKey: BlockKey; kind: BlockKind};
function limitedRefs(ids: string[]) {
    return ids.length ? z.array(z.enum(ids as [string, ...string[]])).max(ids.length) : z.array(shortKey).max(0);
}
// The schema bounds list sizes. T05 expands references, verifies eligibility
// and deduplicates sets against this exact block's recorded catalog.
export function draftSchemaFor(block: BlockSpec, catalog: BlockCatalog, claimKeys: string[] = []) {
    const facts = limitedRefs(Object.keys(catalog.factKeys));
    const knowledgeKeys = limitedRefs(Object.keys(catalog.knowledgeKeys));
    const evidenceIds = limitedRefs(catalog.evidenceKeys);
    if (block.kind === 'preferences')
        return BlockDraftSchemas.preferences.extend({windowKeys: limitedRefs(Object.keys(catalog.preferredWindowKeys))});
    if (block.kind === 'section') {
        const variant = (limit: number) => z.union([
            z.strictObject({text: z.string().min(1).max(limit)}),
            z.strictObject({fact: Object.keys(catalog.factKeys).length ? z.enum(Object.keys(catalog.factKeys)) : z.never()}),
            ...(claimKeys.length ? [z.strictObject({claim: z.enum(claimKeys)})] : []),
        ]).array().min(1).max(limit).refine(items =>
            items.reduce((sum, item) => sum + ('text' in item ? item.text.length : 1), 0) <= limit, 'copy-length');
        return BlockDraftSchemas.section.extend({short: variant(shortBound), full: variant(fullBound), knowledgeKeys});
    }
    const bound = {factIds: facts.min(1), evidenceIds, knowledgeKeys};
    if (block.kind === 'window') return BlockDraftSchemas.window.extend(bound);
    const factors = factor.extend({factIds: facts.min(1)}).array().min(1).max(4);
    return block.kind === 'opportunity'
        ? BlockDraftSchemas.opportunity.extend({...bound, factors, evidenceIds: evidenceIds.min(catalog.evidenceKeys.length ? 1 : 0)})
        : BlockDraftSchemas.sunset.extend({...bound, factors});
}

export type BatchSlot = {grant: DraftGrant; block: BlockSpec; catalog: BlockCatalog; claimKeys?: string[]};
export function batchDraftSchema(slots: readonly BatchSlot[]) {
    const wireKeys = new Set(slots.map(({grant}) => grant.wireKey));
    if (!slots.length || wireKeys.size !== slots.length || new Set(slots.map(({grant}) => grant.blockKey)).size !== slots.length ||
        slots.some(({grant, block, catalog}) => !shortKey.safeParse(grant.wireKey).success || grant.blockKey !== block.blockKey ||
            grant.blockKey !== catalog.blockKey || grant.kind !== block.kind || block.stage !== slots[0].block.stage))
        throw new Error('batch-draft-grant');
    return z.strictObject(Object.fromEntries(slots.map(({grant, block, catalog, claimKeys}) => [grant.wireKey, draftSchemaFor(block, catalog, claimKeys)])));
}

export const BlockIssueSchema = z.strictObject({
    code: z.string().min(1).max(80), fieldPath: z.array(z.union([z.string().max(120), z.number().int().nonnegative()])).max(12),
    received: z.json().optional(), detail: z.string().max(1500).optional(), legalChoices: z.array(z.json()).optional(),
});
export type BlockIssue = z.infer<typeof BlockIssueSchema>;

/** Conservative compact JSON size of a valid bound wire before provider wrapper.
 * For a string JS code unit, escaped JSON needs at most six UTF-8 bytes. */
export function batchDraftHardBound(slots: readonly BatchSlot[]) {
    const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
    const worstRefs = (keys: string[]) => {
        const longest = keys.reduce((longest, key) => key.length > longest.length ? key : longest, '');
        return Array<string>(keys.length).fill(longest);
    };
    const quantity = {id: 'q'.repeat(36), display: {unit: '\u0000'.repeat(32), precision: null, mode: 'approximate', threshold: -1.1234567890123456e-100}};
    const reason = Array.from({length: 2}, () => ({explanation: '\u0000'.repeat(120), quantities: [quantity, quantity, quantity]}));
    return 2 + Math.max(0, slots.length - 1) + slots.reduce((total, {grant, block, catalog, claimKeys = []}) => {
        const factIds = worstRefs(Object.keys(catalog.factKeys));
        const knowledgeKeys = worstRefs(Object.keys(catalog.knowledgeKeys));
        const evidenceIds = worstRefs(catalog.evidenceKeys);
        const factors = Array.from({length: 4}, () => ({kind: 'sunset-geometry', effect: 'neutral', factIds}));
        const grounds = {factIds, evidenceIds, reason, knowledgeKeys};
        const header = bytes(grant.wireKey) + 1;
        if (block.kind === 'opportunity') return total + header + bytes({...grounds, physicalLevel: 1.1234567890123456, imageLevel: 1.1234567890123456, factors});
        if (block.kind === 'window') return total + header + bytes(grounds);
        if (block.kind === 'sunset') return total + header + bytes({...grounds, physicalLevel: 1.1234567890123456, factors});
        if (block.kind === 'preferences') return total + header + bytes({windowKeys: worstRefs(Object.keys(catalog.preferredWindowKeys))});
        const refs = [...Object.keys(catalog.factKeys).map(fact => ({fact})), ...claimKeys.map(claim => ({claim}))];
        const perUnit = Math.max(bytes({text: '\u0000'}), ...refs.map(bytes)) + 1;
        return total + header + bytes({short: [], full: [], knowledgeKeys}) + (shortBound + fullBound) * perUnit - 2;
    }, 0);
}
