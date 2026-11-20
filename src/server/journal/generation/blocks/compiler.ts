import { z } from 'zod';
import { assertPublicJson, digest } from '../../store/contracts';
import type { AcceptedBlockSummary, BatchEnvelope, BlockContext, RepairContext } from './context';
import type { BlockFragment, CompilerInputs, StepResult } from './compiler-steps';
import { editorialSlice } from './editorial-plan';
import { BLOCK_VERSIONS, type BlockKey, type BlockKind } from './manifest';
import { parseBatchDraft } from './parse';
import { BlockContracts, type BlockDrafts, type BlockIssue, type ConsumerBlocks } from './wire';

type BoundBlock<K extends BlockKind> = BlockFragment<K> & {
    blockKey: BlockKey; contextDigest: string; consumptionDigest: string | null;
    draftDigest: string; original: z.infer<ReturnType<typeof z.json>>;
    fragmentDigest: string; version: typeof BLOCK_VERSIONS.compiler;
};

export type CompiledBlock<K extends BlockKind = BlockKind> = {[Kind in K]: BoundBlock<Kind>}[K];
export type AcceptedBlock<K extends BlockKind = BlockKind> = CompiledBlock<K> & {
    validatorVersion: typeof BLOCK_VERSIONS.validator;
    revisionDigest: string;
};
export type { CompilerInputs };

function versionedFragment(block: CompiledBlock) {
    const {kind, value, reason, sectionSources} = block;
    return {kind, value, reason, sectionSources};
}
const revisionIdentity = ({blockKey, version, contextDigest, draftDigest, fragmentDigest}: CompiledBlock) =>
    ({blockKey, version, contextDigest, draftDigest, fragmentDigest, validatorVersion: BLOCK_VERSIONS.validator});

type Contract<K extends BlockKind> = {
    draft: z.ZodType<BlockDrafts[K]>;
    consumer: z.ZodType<ConsumerBlocks[K]>;
    compile: (draft: BlockDrafts[K], ctx: BlockContext, inputs: CompilerInputs) => StepResult<K>;
    validate: (block: BlockFragment<K>, ctx: BlockContext, inputs: CompilerInputs) => BlockIssue[];
};

function bindContext(context: BlockContext, inputs: CompilerInputs) {
    const {block, catalog} = context;
    const frozen = inputs.catalogs.catalogs[block.blockKey];
    if (!frozen || digest(frozen) !== digest(catalog) ||
        block.compilerVersion !== BLOCK_VERSIONS.compiler || block.validatorVersion !== BLOCK_VERSIONS.validator ||
        block.wireVersion !== BLOCK_VERSIONS.wire || Object.keys(context.dependencies).length !== block.dependencies.length ||
        block.dependencies.some(key => !Object.hasOwn(context.dependencies, key))) throw new Error('block-compiler-context');
    if (block.kind === 'section' && (!inputs.plan || !context.editorial || digest(editorialSlice(inputs.plan, block)) !== digest(context.editorial)))
        throw new Error('block-editorial-context');
}

function compileFor<K extends BlockKind>(contract: Contract<K>, context: BlockContext, inputs: CompilerInputs,
    original: BoundBlock<K>['original']): {compiled: BoundBlock<K>; issues?: never} | {compiled?: never; issues: BlockIssue[]} {
    const parsed = contract.draft.safeParse(original);
    if (!parsed.success) return {issues: schemaIssues('block-draft-structure', parsed.error)};
    const result = contract.compile(parsed.data, context, inputs);
    if (!result.fragment) return {issues: result.issues};
    const consumer = contract.consumer.safeParse(result.fragment.value);
    if (!consumer.success) return {issues: schemaIssues('block-consumer-structure', consumer.error)};
    const fragment = {...result.fragment, value: consumer.data};
    return {compiled: {...fragment, blockKey: context.block.blockKey, version: BLOCK_VERSIONS.compiler,
        contextDigest: context.contextDigest, consumptionDigest: context.consumptionDigest,
        fragmentDigest: digest(fragment), draftDigest: digest(original), original}};
}

function schemaIssues(code: string, error: z.ZodError): BlockIssue[] {
    return error.issues.flatMap<BlockIssue>(item => item.code === 'unrecognized_keys'
        ? item.keys.map(key => ({code, fieldPath: [...item.path.map(String), key.slice(0, 120)].slice(0, 12), detail: item.code}))
        : [{code, fieldPath: item.path.slice(0, 12).map(part => typeof part === 'number' ? part : String(part).slice(0, 120)), detail: item.code}]);
}

export function compileBlock(context: BlockContext, inputs: CompilerInputs, wire: unknown):
    {compiled: CompiledBlock; issues?: never} | {compiled?: never; issues: BlockIssue[]} {
    bindContext(context, inputs);
    let original: z.infer<ReturnType<typeof z.json>>;
    try {
        assertPublicJson(wire);
        original = structuredClone(wire) as typeof original;
    } catch {
        return {issues: [{code: 'block-nonpublic-json', fieldPath: []}]};
    }
    switch (context.block.kind) {
        case 'opportunity': return compileFor(BlockContracts.opportunity, context, inputs, original);
        case 'window': return compileFor(BlockContracts.window, context, inputs, original);
        case 'sunset': return compileFor(BlockContracts.sunset, context, inputs, original);
        case 'preferences': return compileFor(BlockContracts.preferences, context, inputs, original);
        case 'section': return compileFor(BlockContracts.section, context, inputs, original);
    }
}

export function matchesCompiledContext(block: CompiledBlock, context: BlockContext) {
    return block.blockKey === context.block.blockKey && block.kind === context.block.kind &&
        block.version === BLOCK_VERSIONS.compiler && block.contextDigest === context.contextDigest &&
        block.consumptionDigest === context.consumptionDigest && block.fragmentDigest === digest(versionedFragment(block)) &&
        block.draftDigest === digest(block.original);
}
export function matchesAcceptedContext(block: AcceptedBlock, context: BlockContext) {
    return matchesCompiledContext(block, context) && block.validatorVersion === BLOCK_VERSIONS.validator &&
        block.revisionDigest === digest(revisionIdentity(block));
}

export function validateBlock(block: CompiledBlock, context: BlockContext, inputs: CompilerInputs):
    {accepted: AcceptedBlock; issues?: never} | {accepted?: never; issues: BlockIssue[]} {
    bindContext(context, inputs);
    if (!matchesCompiledContext(block, context)) throw new Error('compiled-block-identity');
    const issues = localIssues(block, context, inputs);
    if (issues.length) return {issues: [...new Map(issues.map(issue => [digest(issue), issue])).values()]};
    return {accepted: {...block, validatorVersion: BLOCK_VERSIONS.validator, revisionDigest: digest(revisionIdentity(block))}};
}

function localIssues(block: CompiledBlock, context: BlockContext, inputs: CompilerInputs) {
    switch (block.kind) {
        case 'opportunity': return BlockContracts.opportunity.validate(block, context, inputs);
        case 'window': return BlockContracts.window.validate(block, context, inputs);
        case 'sunset': return BlockContracts.sunset.validate(block, context, inputs);
        case 'preferences': return BlockContracts.preferences.validate(block, context, inputs);
        case 'section': return BlockContracts.section.validate(block, context, inputs);
    }
}

export function acceptedBlockSummary(block: AcceptedBlock): AcceptedBlockSummary {
    return {revisionDigest: block.revisionDigest, summary: block.value};
}

export type BlockReceipt = {blockKey: BlockKey; wireKey: string} & (
    {state: 'parse-failed' | 'compile-failed'; issues: BlockIssue[]; repair: RepairContext} |
    {state: 'validation-failed'; issues: BlockIssue[]; compiled: CompiledBlock; repair: RepairContext} |
    {state: 'accepted'; accepted: AcceptedBlock}
);

/** Preserve the independent parsing, compilation and semantic result for each key. */
export function compileBatchDraft(text: string, envelope: BatchEnvelope, inputs: CompilerInputs) {
    const parsed = parseBatchDraft(text, envelope);
    const receipts: BlockReceipt[] = parsed.slots.map((slot, index) => {
        const {blockKey, wireKey} = slot;
        const repairContext = (issues: BlockIssue[], wire: unknown = null): RepairContext => {
            // Syntax failures and quarantined values have only a dispatch
            // digest. They cannot supply an arbitrary candidate for repair.
            let original = wire;
            try { assertPublicJson(original); } catch { original = null; }
            return {original, parentDigest: original === null ? digest({blockKey, rawDigest: parsed.rawDigest}) : digest(original), issues};
        };
        if (slot.state === 'parse-failed') return {...slot, repair: repairContext(slot.issues)};
        const context = envelope.contexts[index];
        if (context.block.blockKey !== blockKey) throw new Error('batch-compiler-grant');
        const {compiled, issues} = compileBlock(context, inputs, slot.wire);
        if (!compiled) return {blockKey, wireKey, state: 'compile-failed', issues, repair: repairContext(issues, slot.wire)};
        const result = validateBlock(compiled, context, inputs);
        if (!result.accepted) return {blockKey, wireKey, state: 'validation-failed', issues: result.issues, compiled,
            repair: repairContext(result.issues, compiled.original)};
        return {blockKey, wireKey, state: 'accepted', accepted: result.accepted};
    });
    return {rawDigest: parsed.rawDigest, envelopeIssues: parsed.envelopeIssues, receipts};
}
