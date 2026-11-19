import {z} from 'zod';
import {sectionPlan} from '../../../content/journal';
import {CORRECTION_VALUE_SCHEMAS, CORRECTION_WIRE_VERSION, EditorialSchema, ScopedAIAnalysisWireSchema, type ModelArtifact} from './contracts';
import {digest} from '../store/contracts';
import {ScopedWireReasonSchema} from './quantity-contracts';
import {repairQuantityExplanationPattern} from './quantity-protocol';

type Path = (string | number)[];
export type RepairIssue = {code: string; field: Path; received: unknown; detail?: unknown};
type BlockKind = keyof typeof CORRECTION_VALUE_SCHEMAS;
type WireObject = Record<string, unknown>;
type Block = {
    id: string;
    kind: BlockKind;
    field: string;
    identity?: {key: string; value: string};
    schema?: z.ZodType;
    originals: {index: number | null; value: unknown}[];
    issues: RepairIssue[];
};
export type CorrectionDraft = NonNullable<ReturnType<typeof draftBlocks>>;
export type CorrectionCall = NonNullable<ReturnType<CorrectionDraft['correction']>>;
const repairReason = z.array(ScopedWireReasonSchema.element.extend({
    explanation: ScopedWireReasonSchema.element.shape.explanation.regex(repairQuantityExplanationPattern),
})).min(1).max(2);
const repairValues = {
    ...CORRECTION_VALUE_SCHEMAS,
    opportunity: CORRECTION_VALUE_SCHEMAS.opportunity.extend({reason: repairReason}),
    window: CORRECTION_VALUE_SCHEMAS.window.extend({reason: repairReason}),
    sunset: CORRECTION_VALUE_SCHEMAS.sunset.extend({reason: repairReason}),
};
const object = (value: unknown): value is WireObject => !!value && typeof value === 'object' && !Array.isArray(value);
export const analysisBlockId = (kind: 'opportunity' | 'tradeoff' | 'sunset', id: string) =>
    kind === 'sunset' ? 'sunset' : `${kind === 'tradeoff' ? 'window' : kind}:${id}`;
export const sectionBlockId = (id: string) => `section:${id}`;
export function valueAt(value: unknown, path: Path): unknown {
    for (const field of path) {
        if (Array.isArray(value) && typeof field === 'number') value = value[field];
        else if (object(value) && Object.hasOwn(value, field)) value = value[field];
        else return null;
    }
    return value ?? null;
}

/** Blocks use the existing model-visible IDs. Discards identify unexpected
 * original slots by collection and position. Neither can select another block. */
export function draftBlocks(phase: 'analysis' | 'editorial', wire: unknown, models: ModelArtifact, alias: (id: string) => string) {
    if (!object(wire)) return null;
    const original = wire;
    const draftDigest = digest(original);
    const analysis = phase === 'analysis';
    const fields = analysis ? ['schemaVersion', 'opportunities', 'tradeoffs', 'sunset', 'preferredWindowIds'] : ['sections'];
    if (Object.keys(original).some(key => !fields.includes(key))
        || analysis && original.schemaVersion !== 'journal-ai-analysis-v3') return null;
    const blocks = new Map<string, Block>();
    const byField = new Map<string, Block[]>();
    function register(block: Omit<Block, 'originals' | 'issues'>) {
        const entry: Block = {...block, originals: [], issues: []};
        blocks.set(entry.id, entry);
        return entry;
    }
    function collection(field: string, kind: BlockKind, key: string, identities: string[], schema: z.ZodType) {
        const entries = Array.isArray(original[field]) ? original[field] : null;
        // An omitted collection gives each expected member a known missing slot.
        // A present nonarray value has no collection slots to address.
        if (!entries && (Object.hasOwn(original, field) || !identities.length)) return false;
        const expected = new Map(identities.map(value => [value, register({
            id: `${kind}:${value}`, kind, field, identity: {key, value}, schema,
        })]));
        byField.set(field, [...expected.values()]);
        entries?.forEach((value: unknown, index) => {
            const id = valueAt(value, [key]);
            const known = typeof id === 'string' ? expected.get(id) : undefined;
            const block = known ?? register({id: `discard:${field}:${index}`, kind: 'discard', field});
            block.originals.push({index, value});
            if (!known) block.issues.push({code: 'unexpected-block', field: [key], received: id});
        });
        return true;
    }
    function singleton(field: string, kind: BlockKind, schema: z.ZodType) {
        const block = register({id: kind, kind, field, schema});
        if (Object.hasOwn(original, field)) block.originals.push({index: null, value: original[field]});
    }
    if (analysis) {
        const {shape} = ScopedAIAnalysisWireSchema;
        if (!collection('opportunities', 'opportunity', 'id', models.photography.opportunities.map(item => alias(item.id)), shape.opportunities.element)
            || !collection('tradeoffs', 'window', 'windowId', models.photography.windows.map(item => alias(item.id)), shape.tradeoffs.element))
            return null;
        singleton('sunset', 'sunset', shape.sunset);
        singleton('preferredWindowIds', 'preferences', shape.preferredWindowIds);
    } else if (!collection('sections', 'section', 'id', sectionPlan(models).map(item => item.id), EditorialSchema.shape.sections.element)) return null;
    // A reply without any addressable original content cannot be repaired locally.
    if (![...blocks.values()].some(block => block.schema && block.kind !== 'preferences'
        && block.originals.some(({value}) => object(value) && (block.identity || Object.keys(value).some(key => key === 'reason' || key === 'factIds')))))
        return null;
    for (const block of blocks.values()) {
        if (!block.schema) continue;
        if (!block.originals.length) block.issues.push({code: 'missing-block', field: [], received: null});
        if (block.originals.length > 1) block.issues.push({code: 'duplicated-block', field: [], received: block.originals.length});
        for (const {value, index} of block.originals) {
            const result = block.schema.safeParse(value);
            if (!result.success) {
                for (const issue of result.error.issues) {
                    const field = issue.path.map(key => typeof key === 'number' ? key : String(key));
                    block.issues.push({code: 'invalid-field', field, received: valueAt(value, field),
                        detail: {rule: issue.code, originalIndex: index}});
                }
            }
        }
    }
    function correction() {
        const failed = [...blocks.values()].filter(block => block.issues.length);
        if (!failed.length) return null;
        const patchFields = Object.fromEntries(failed.map(block => [block.id, repairValues[block.kind]]));
        const schema = z.strictObject({
            schemaVersion: z.literal(CORRECTION_WIRE_VERSION[phase]),
            draftDigest: z.literal(draftDigest),
            patches: z.strictObject(patchFields),
        });
        function merge(patch: unknown) {
            const parsed = schema.safeParse(patch);
            if (!parsed.success) return null;
            const changes = new Map(failed.map(({id, identity}) => {
                const value = parsed.data.patches[id];
                return [id, identity ? {...value as WireObject, [identity.key]: identity.value} : value] as const;
            }));
            const merged = {...original};
            for (const [field, expected] of byField) {
                const replacements = new Map<number, unknown>();
                const appended: unknown[] = [];
                for (const block of expected) {
                    if (!changes.has(block.id)) continue;
                    if (!block.originals.length) appended.push(changes.get(block.id));
                    for (const [copy, {index}] of block.originals.entries())
                        replacements.set(index!, copy === 0 ? changes.get(block.id) : undefined);
                }
                for (const block of failed)
                    if (block.kind === 'discard' && block.field === field) replacements.set(block.originals[0].index!, undefined);
                const entries = Array.isArray(original[field]) ? original[field] : [];
                merged[field] = entries.flatMap((value, index) => {
                    if (!replacements.has(index)) return [value];
                    const replacement = replacements.get(index);
                    return replacement === undefined ? [] : [replacement];
                }).concat(appended);
            }
            for (const block of failed)
                if (block.kind === 'sunset' || block.kind === 'preferences') merged[block.field] = changes.get(block.id);
            return {merged, draftDigest, mergedDigest: digest(merged), blockIds: [...changes.keys()]};
        }
        return {draftDigest, failed, schema, merge};
    }
    return {blocks, correction};
}
