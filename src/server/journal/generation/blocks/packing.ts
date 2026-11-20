import { SITE_MODEL_BUDGET } from '../../model/profile-settings';
import { batchDraftHardBound } from './wire';
import { makeBatchEnvelope, measureModelPrompt, type BatchEnvelope, type BlockContext, type GroupContext } from './context';
import { checkCallCapacity, estimateEditionTimeline, type CallEnvelope, type ConfigurationEvidence, type TimelineInput } from './budget';
import { stableCompare, type BlockKey, type PlanningConfig } from './manifest';

type Policy = 'related' | 'compact' | 'ordered';
export type PackingOptions = {
    config: PlanningConfig;
    evidence?: ConfigurationEvidence | null;
    policy?: Policy;
    /** Historic input order for comparison on the same bounded envelopes. */
    orderedKeys?: readonly BlockKey[];
    /** Smaller transport limits are useful when validating or calibrating a new profile. */
    promptLimit?: number;
    /** Profile-scoped output and unborn-input envelope from measured evidence.
     * Without it, uses the versioned wire's compact JSON hard bounds. */
    buildCallEnvelope?: (batch: BatchEnvelope, measured: CallEnvelope) => CallEnvelope;
};
type PackingError = {keys: BlockKey[]; reason: string; actual?: number; limit?: number};
type PackedBatch = {
    keys: BlockKey[]; groupIds: string[]; envelope: BatchEnvelope; size: CallEnvelope; hardOutputBytes: number;
    sharedEntryBytes: number; duplicateEntryBytesAvoided: number; distinctRelationships: number;
};
const overlaps = (a: readonly string[], b: readonly string[]) => a.some(id => b.includes(id));
function relationship(a: BlockContext, b: BlockContext) {
    if (overlaps(a.block.windowIds, b.block.windowIds)) return 3;
    if (overlaps(a.block.opportunityIds, b.block.opportunityIds)) return 2;
    return overlaps(a.block.judgments, b.block.judgments) ? 1 : 0;
}
function repairCompatible(a: BlockContext, b: BlockContext) {
    if (!a.repair && !b.repair) return true;
    return !!a.repair && !!b.repair && (!!a.repair.commonCause && a.repair.commonCause === b.repair.commonCause ||
        relationship(a, b) > 0);
}
const entryBytes = (key: string, value: unknown) => Buffer.byteLength(JSON.stringify(key)) + Buffer.byteLength(JSON.stringify(value)) + 2;

function summarizePacking(policy: Policy, config: PlanningConfig, batches: PackedBatch[], oversized: PackingError[], splitReasons: PackingError[], required: number) {
    const usedEntries = new Map(batches.flatMap(batch => batch.envelope.entryIds.map(id => [id, entryBytes(id, batch.envelope.evidence[id])] as const)));
    const max = (get: (batch: PackedBatch) => number) => Math.max(0, ...batches.map(get));
    return {policy, batches, oversized, splitReasons, required, packed: batches.reduce((sum, batch) => sum + batch.keys.length, 0),
        metrics: {
            calls: batches.length, relatedPairs: batches.reduce((sum, batch) => sum + batch.distinctRelationships, 0),
            totalPromptBytes: batches.reduce((sum, batch) => sum + batch.size.promptBytes, 0),
            repeatedEvidenceBytes: batches.reduce((sum, batch) => sum + batch.sharedEntryBytes, 0) - [...usedEntries.values()].reduce((sum, size) => sum + size, 0),
            deduplicatedEvidenceBytes: batches.reduce((sum, batch) => sum + batch.duplicateEntryBytesAvoided, 0),
            maxPromptBytes: max(batch => batch.size.promptBytes), maxHttpBodyBytes: config.provider === 'openai-compatible' ? max(batch => batch.size.httpBodyBytes!) : null,
            maxOutputBytes: max(batch => batch.size.outputBytes),
        }};
}

export function packBlockBatches(groups: readonly GroupContext[], options: PackingOptions) {
    const {config, evidence = null, policy = 'related', promptLimit = SITE_MODEL_BUDGET.inputBytes} = options;
    if (!Number.isSafeInteger(promptLimit) || promptLimit < 1 || promptLimit > SITE_MODEL_BUDGET.inputBytes) throw new Error('batch-prompt-limit');
    if (groups.some(group => group.stage !== groups[0].stage || group.generationRunId !== groups[0].generationRunId ||
        group.blocks.some(block => !!block.repair !== !!groups[0].blocks[0].repair))) throw new Error('batch-packing-scope');
    const contexts = new Map(groups.flatMap(group => group.blocks.map(context => [context.block.blockKey, context] as const)));
    const counts = groups.reduce((sum, group) => sum + group.blocks.length, 0);
    if (counts !== contexts.size) throw new Error('batch-packing-duplicate-key');
    const allKeys = [...contexts.keys()].sort(stableCompare);
    const compared = options.orderedKeys ?? allKeys;
    if (policy === 'ordered' && (compared.length !== counts || new Set(compared).size !== counts || compared.some(key => !contexts.has(key))))
        throw new Error('batch-packing-order');
    const allEntries = new Map(groups.flatMap(group => Object.entries(group.entries).map(([id, entry]) => [id, entryBytes(id, entry.value)])));
    const inputFor = (key: BlockKey) => contexts.get(key)!;
    const remaining = new Set(policy === 'ordered' ? compared : allKeys);
    const entriesFor = (keys: readonly BlockKey[]) => new Set(keys.flatMap(key => inputFor(key).catalog.entryIds));
    const bytesFor = (entries: Iterable<string>) => [...entries].reduce((sum, id) => sum + allEntries.get(id)!, 0);
    const splitReasons: PackingError[] = [], oversized: PackingError[] = [];
    const batches: PackedBatch[] = [];
    const schemaBound = SITE_MODEL_BUDGET.outputBytes;

    function assess(keys: BlockKey[]) {
        const envelope = makeBatchEnvelope(groups, keys);
        const {promptBytes, httpBodyBytes} = measureModelPrompt(envelope.message, config);
        const hardOutputBytes = batchDraftHardBound(envelope.slots);
        const kind = envelope.operation === 'repair' ? `${envelope.stage}-repair` as const : envelope.stage;
        const measured = {id: `${kind}:${keys[0]}`, kind, promptBytes, httpBodyBytes, outputBytes: hardOutputBytes};
        const size = options.buildCallEnvelope?.(envelope, measured) ?? measured;
        if (size.id !== measured.id || size.kind !== measured.kind || size.promptBytes < measured.promptBytes || size.outputBytes > hardOutputBytes ||
            size.outputBytes <= 0 || measured.httpBodyBytes !== null && (size.httpBodyBytes === null || size.httpBodyBytes < measured.httpBodyBytes))
            throw new Error('invalid-batch-measurement');
        if (size.promptBytes > promptLimit) return {error: {keys, reason: 'prompt-bytes', actual: size.promptBytes, limit: promptLimit}} as const;
        if (size.outputBytes > schemaBound) return {error: {keys, reason: 'output-bytes', actual: size.outputBytes, limit: schemaBound}} as const;
        const capacity = checkCallCapacity(size, config, evidence);
        if (capacity.state === 'infeasible') return {error: {keys, reason: capacity.reason, actual: capacity.actual, limit: capacity.limit}} as const;
        const sharedEntryBytes = bytesFor(envelope.entryIds);
        const separate = keys.reduce((sum, key) => sum + bytesFor(inputFor(key).catalog.entryIds), 0);
        let distinctRelationships = 0;
        for (const [index, key] of keys.entries())
            distinctRelationships += keys.slice(index + 1).filter(other => relationship(inputFor(key), inputFor(other)) > 0).length;
        return {batch: {keys: [...keys].sort(stableCompare), groupIds: [...new Set(envelope.contexts.map(value => value.block.groupId))].sort(stableCompare), envelope,
            size, hardOutputBytes, sharedEntryBytes, duplicateEntryBytesAvoided: separate - sharedEntryBytes, distinctRelationships}} as const;
    }
    function degree(key: BlockKey) {
        return [...remaining].filter(other => key !== other && relationship(inputFor(key), inputFor(other)) > 0 &&
            repairCompatible(inputFor(key), inputFor(other))).length;
    }
    function nextOptions(keys: BlockKey[]) {
        const shared = entriesFor(keys);
        const selected = keys.map(inputFor);
        return [...remaining].flatMap(key => {
            const candidate = inputFor(key);
            if (selected.some(other => !repairCompatible(candidate, other))) return [];
            const priority = Math.max(...selected.map(value => relationship(candidate, value)));
            if (policy === 'related' && !priority) return [];
            const sharedBytes = bytesFor(candidate.catalog.entryIds.filter(id => shared.has(id)));
            const weak = Number(selected.some(other => other.block.genre !== null && other.block.genre === candidate.block.genre));
            return [{key, priority, sharedBytes, weak}];
        }).sort((a, b) => b.priority - a.priority || b.sharedBytes - a.sharedBytes || b.weak - a.weak || stableCompare(a.key, b.key));
    }
    while (remaining.size) {
        const seed = policy === 'ordered' ? [...remaining][0]
            : [...remaining].map(key => ({key, degree: degree(key)})).sort((a, b) => b.degree - a.degree || stableCompare(a.key, b.key))[0].key;
        remaining.delete(seed);
        const single = assess([seed]);
        if (single.error) {
            oversized.push(single.error);
            continue;
        }
        let batch = single.batch;
        const failed = new Set<BlockKey>();
        while (remaining.size) {
            const candidates = policy === 'ordered' ? [...remaining].slice(0, 1) : nextOptions(batch.keys).map(option => option.key);
            const key = candidates.find(candidate => !failed.has(candidate));
            if (!key || batch.keys.some(prior => !repairCompatible(inputFor(key), inputFor(prior)))) break;
            const current = assess([...batch.keys, key]);
            if (current.error) {
                splitReasons.push(current.error);
                failed.add(key);
                if (policy === 'ordered') break;
            } else {
                batch = current.batch;
                remaining.delete(key);
            }
        }
        batches.push(batch);
    }
    return summarizePacking(policy, config, batches, oversized, splitReasons, allKeys.length);
}

export type PackedBatches = ReturnType<typeof packBlockBatches>;

/** Reuse unchanged, complete batches while repeating the timeline estimate.
 * A changed context or a partially consumed batch is packed from scratch. */
export function remainingPackedBatches(prior: PackedBatches, groups: readonly GroupContext[], config: PlanningConfig): PackedBatches | null {
    if (prior.oversized.length) return null;
    const contexts = new Map(groups.flatMap(group => group.blocks.map(context => [context.block.blockKey, context.contextDigest] as const)));
    const remaining = prior.batches.filter(batch => batch.keys.some(key => contexts.has(key)));
    if (remaining.some(batch => batch.envelope.planningOnly !== groups[0]?.planningOnly ||
        batch.envelope.contexts.some(context => context.contextDigest !== contexts.get(context.block.blockKey))) ||
        remaining.reduce((count, batch) => count + batch.keys.length, 0) !== contexts.size) return null;
    return summarizePacking(prior.policy, config, remaining, [],
        prior.splitReasons.filter(reason => reason.keys.every(key => contexts.has(key))), contexts.size);
}

type TimelineStages = Omit<TimelineInput, 'work'> & {
    work: Omit<TimelineInput['work'], 'analysis' | 'editorial'>;
    fixedAnalysis?: readonly CallEnvelope[];
    fixedEditorial?: readonly CallEnvelope[];
    compilationPerCallMs?: number;
    pack?: typeof packBlockBatches;
};
export function planEditionBatches(analysis: readonly GroupContext[], editorial: readonly GroupContext[],
    input: TimelineStages, packing: Omit<PackingOptions, 'config' | 'policy' | 'orderedKeys' | 'evidence'> = {}) {
    const {config, evidence} = input;
    const run = (policy: 'related' | 'compact') => {
        const options = {...packing, config, evidence, policy};
        const pack = input.pack ?? packBlockBatches;
        const first = pack(analysis, options);
        const second = pack(editorial, options);
        const failures = [...first.oversized, ...second.oversized];
        const timeline = failures.length ? {state: 'infeasible' as const, reason: 'single-block-envelope', failures}
            : estimateEditionTimeline({...input, compilationMs: input.compilationMs + (input.compilationPerCallMs ?? 0) * (first.batches.length + second.batches.length),
                work: {...input.work, analysis: [...input.fixedAnalysis ?? [], ...first.batches.map(batch => batch.size)],
                    editorial: [...input.fixedEditorial ?? [], ...second.batches.map(batch => batch.size)]}});
        return {analysis: first, editorial: second, timeline};
    };
    const related = run('related');
    if (related.timeline.state !== 'infeasible' || related.timeline.reason !== 'edition-deadline') return {chosen: related, related, compact: null};
    const compact = run('compact');
    return {chosen: compact.timeline.state === 'feasible' ? compact : related, related, compact};
}
