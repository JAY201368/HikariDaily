import { allCopies, applyEditorial, createFoundation, renderJournalCopy } from '../../../../content/journal';
import { finalizeReaderSections, READER_FINALIZATION_VERSION } from '../../../../content/journal/editorial';
import { fuseJournalAnalysis } from '../../../../domain/photography/fusion';
import { digest } from '../../store/contracts';
import { AIAnalysisSchema, type AIAnalysis, type JournalContent, type KnowledgeSelection } from '../contracts';
import { SCOPED_REFERENCE_VERSION } from '../quantity-contracts';
import { checkJournal, journalDefensiveDisclaimer, validateAIAnalysis } from '../validation';
import { scopedKnowledgeKey } from './catalog';
import { matchesAcceptedContext, validateBlock, type AcceptedBlock, type CompilerInputs } from './compiler';
import { sectionFreeText } from './compiler-steps';
import type { BlockContext } from './context';
import { assertEditorialPlan, type EditorialPlan } from './editorial-plan';
import { assertBlockManifest, stableCompare, type BlockKey, type BlockManifest, type BlockStage } from './manifest';
import { MasterJournalSchema, type BlockIssue } from './wire';

export type AttributedBlockIssue = BlockIssue & {
    blockKey: BlockKey;
    relatedKeys: BlockKey[];
    authorityRefs: string[];
    parentRevisionDigest: string | null;
    relatedRevisionDigests: Record<string, string>;
};
export type EditionClosure = {
    editionDraftDigest: string;
    planDigest: string;
    blockRevisionDigests: Readonly<Record<string, string>>;
};
type AssemblyFailure = {ok: false; issues: AttributedBlockIssue[]; programIssues: string[]};
type BlockRead = {
    manifest: BlockManifest;
    contexts: readonly BlockContext[];
    accepted: Readonly<Record<string, AcceptedBlock>>;
};
type Fusion = ReturnType<typeof fuseJournalAnalysis>;
type StageRead = {blocks: AcceptedBlock[]} | AssemblyFailure;
const stop = (...programIssues: string[]): AssemblyFailure => ({ok: false, issues: [], programIssues});
const locate = (blockKey: BlockKey, parent: AcceptedBlock | undefined, issue: BlockIssue,
    related: AcceptedBlock[] = [], authorityRefs: string[] = []): AttributedBlockIssue =>
    ({...issue, blockKey, relatedKeys: related.map(block => block.blockKey), authorityRefs, parentRevisionDigest: parent?.revisionDigest ?? null,
        relatedRevisionDigests: Object.fromEntries(related.map(block => [block.blockKey, block.revisionDigest]))});

function stageBlocks({manifest, contexts, accepted}: BlockRead, stage: BlockStage): StageRead {
    assertBlockManifest(manifest);
    const required = manifest.blocks.filter(block => block.stage === stage).sort((a, b) => a.rank - b.rank);
    const byKey = new Map(contexts.map(context => [context.block.blockKey, context]));
    const known = new Set(manifest.blocks.map(block => block.blockKey));
    if (byKey.size !== contexts.length || Object.keys(accepted).some(key => !known.has(key as BlockKey)))
        return stop('assembly-block-key-invariant');
    const issues: AttributedBlockIssue[] = [];
    const blocks = required.flatMap(spec => {
        const context = byKey.get(spec.blockKey), record = accepted[spec.blockKey];
        if (!record) {
            issues.push(locate(spec.blockKey, undefined, {code: 'missing-required-block', fieldPath: []}));
            return [];
        }
        if (!context || digest(context.block) !== digest(spec) || !matchesAcceptedContext(record, context) ||
            Object.keys(context.dependencies).length !== spec.dependencies.length ||
            spec.dependencies.some(key => !context.dependencies[key] || accepted[key]?.revisionDigest !== context.dependencies[key].revisionDigest)) {
            issues.push(locate(spec.blockKey, record, {code: 'stale-block-context', fieldPath: []}));
            return [];
        }
        return [record];
    });
    return issues.length ? {ok: false, issues, programIssues: []} : {blocks};
}

function currentKnowledgeCheck(manifest: BlockManifest, inputs: CompilerInputs, authoritative?: readonly KnowledgeSelection[]) {
    if (digest(inputs.knowledge) !== manifest.knowledge.selectionDigest) return 'assembly-knowledge-identity';
    if (authoritative) {
        const byKey = new Map(authoritative.map(item => [scopedKnowledgeKey(item), digest(item)]));
        if (byKey.size !== authoritative.length || inputs.knowledge.some(item => byKey.get(scopedKnowledgeKey(item)) !== digest(item)))
            return 'knowledge-authority-changed';
    }
    return null;
}

function modelIdentityMatches(manifest: BlockManifest, {models}: CompilerInputs) {
    return manifest.models.weather === models.evidence.id && manifest.models.photography === models.photography.inputHash &&
        manifest.models.sunset === models.sunset.input.hash && manifest.models.solar === digest(models.solar);
}

function analysisIssues(issues: string[], blocks: AcceptedBlock[]) {
    const located: AttributedBlockIssue[] = [];
    const programIssues: string[] = [];
    // Legacy validators emit a category and, where an item is involved, a
    // second string with its identity. Compare complete IDs, including colons.
    for (const description of issues) {
        const separator = description.indexOf(':');
        if (separator < 0 && issues.some(other => other.startsWith(description + ':'))) continue;
        const code = separator < 0 ? description : description.slice(0, separator);
        const location = separator < 0 ? '' : description.slice(separator + 1);
        if (['analysis-opportunity-coverage', 'tradeoff-coverage', 'analysis-quantity-coverage', 'analysis-quantity-render',
            'analysis-quantity-protocol'].includes(code)) {
            programIssues.push(description);
            continue;
        }
        const block = blocks.find(block =>
            block.kind === 'opportunity' ? location === block.value.id || location.startsWith(block.value.id + '/') :
                block.kind === 'window' ? location === block.value.windowId || location.startsWith(block.value.windowId + '/') :
                    block.kind === 'sunset' ? location === 'sunset' || location.startsWith('sunset.') || location.startsWith('sunset/') :
                        block.kind === 'preferences' && code === 'ineligible-preference');
        if (!block) programIssues.push(description);
        else located.push(locate(block.blockKey, block, {code, fieldPath: block.kind === 'preferences' ? ['windowKeys'] : ['reason']}));
    }
    return {ok: false as const, issues: located, programIssues};
}

export function assembleAnalysis(read: BlockRead, inputs: CompilerInputs, parameters?: Parameters<typeof fuseJournalAnalysis>[3],
    authoritativeKnowledge?: readonly KnowledgeSelection[]):
    AssemblyFailure | {ok: true; analysis: AIAnalysis; fusion: Fusion} {
    if (!modelIdentityMatches(read.manifest, inputs)) return stop('assembly-model-identity');
    const knowledgeIssue = currentKnowledgeCheck(read.manifest, inputs, authoritativeKnowledge);
    if (knowledgeIssue) return stop(knowledgeIssue);
    const stage = stageBlocks(read, 'analysis');
    if (!('blocks' in stage)) return stage;
    const opportunities = stage.blocks.filter(block => block.kind === 'opportunity');
    const tradeoffs = stage.blocks.filter(block => block.kind === 'window');
    const sunset = stage.blocks.find(block => block.kind === 'sunset');
    const preferences = stage.blocks.find(block => block.kind === 'preferences');
    if (!sunset || !preferences) return stop('assembly-analysis-kinds');
    const parsed = AIAnalysisSchema.safeParse({
        schemaVersion: 'journal-ai-analysis-v1', referenceVersion: SCOPED_REFERENCE_VERSION,
        opportunities: opportunities.map(block => block.value), tradeoffs: tradeoffs.map(block => block.value),
        sunset: sunset.value, preferredWindowIds: preferences.value,
        quantityProtocol: {version: 'journal-quantity-protocol-v1', reasons: [...opportunities, sunset, ...tradeoffs].map(block => block.reason)},
    });
    if (!parsed.success) return stop('assembly-analysis-schema');
    const issues = validateAIAnalysis(parsed.data, inputs.models, inputs.knowledge, inputs.catalogs.supportIndex, inputs.catalogs.references);
    if (issues.length) return analysisIssues(issues, stage.blocks);
    const fusion = fuseJournalAnalysis(inputs.models.photography, inputs.models.sunset, parsed.data, parameters);
    return {ok: true, analysis: parsed.data, fusion};
}

export function duplicateOwner(a: BlockKey, b: BlockKey, plan: Pick<EditorialPlan, 'duties'>): BlockKey {
    const aDefers = plan.duties[a]?.deferTo.includes(b);
    const bDefers = plan.duties[b]?.deferTo.includes(a);
    if (aDefers !== bDefers) return aDefers ? b : a;
    return stableCompare(a, b) < 0 ? a : b;
}

const duplicateText = (text: string) => text.normalize('NFKC').replace(/[\s\p{P}]/gu, '');
function repeatedSections(sections: AcceptedBlock<'section'>[], final: ReturnType<typeof allCopies>, plan: EditorialPlan) {
    const byId = new Map(final.map(copy => [copy.id, copy]));
    const attributed = new Map<string, AttributedBlockIssue>();
    for (const variant of ['short', 'full'] as const) {
        const groups = new Map<string, AcceptedBlock<'section'>[]>();
        function add(key: string, section: AcceptedBlock<'section'>) {
            const group = groups.get(key) ?? [];
            group.push(section);
            groups.set(key, group);
        }
        for (const section of sections) {
            const authored = duplicateText(sectionFreeText(section.sectionSources![variant]));
            if (authored.length >= 6) add(`authored:${authored}`, section);
            const {id} = section.value;
            const genre = /^(landscape|portrait|street):/u.exec(id)?.[1];
            if (variant === 'full' && genre && !id.endsWith(':timing'))
                add(`legacy:${genre}:${byId.get(id)![variant]}`, section);
        }
        for (const group of groups.values()) {
            if (group.length < 2) continue;
            const wins = (block: AcceptedBlock) => group.filter(other =>
                other !== block && duplicateOwner(block.blockKey, other.blockKey, plan) === block.blockKey).length;
            const [kept, ...rest] = group.map(block => ({block, wins: wins(block)}))
                .sort((a, b) => b.wins - a.wins || stableCompare(a.block.blockKey, b.block.blockKey)).map(entry => entry.block);
            for (const responsible of rest) {
                const key = `${responsible.blockKey}:${variant}`;
                if (attributed.has(key)) continue;
                attributed.set(key, locate(responsible.blockKey, responsible, {code: 'duplicated-editorial-duty', fieldPath: [variant],
                    received: {quote: byId.get(responsible.value.id)![variant].slice(0, 160),
                        relatedQuote: byId.get(kept.value.id)![variant].slice(0, 160)},
                    detail: plan.duties[responsible.blockKey].owns}, [kept], [kept.blockKey]));
            }
        }
    }
    return [...attributed.values()];
}

export function journalEditionDraftDigest(analysis: AIAnalysis, content: JournalContent) {
    const exports = allCopies(content).map(copy => [copy.id, renderJournalCopy(content, copy, 'short'), renderJournalCopy(content, copy, 'full')]);
    return digest({version: READER_FINALIZATION_VERSION, analysis, content, exports});
}

export type AssembledEdition = {
    analysis: AIAnalysis;
    content: JournalContent;
    closure: EditionClosure;
    finalization: ReturnType<typeof finalizeReaderSections>['changes'];
};

export function assembleJournal(
    read: BlockRead, inputs: CompilerInputs & {plan: EditorialPlan}, analysis: AIAnalysis, fusion: Fusion,
    coverage: JournalContent['knowledgeCoverage'], authoritativeKnowledge?: readonly KnowledgeSelection[],
): AssemblyFailure | {ok: true; edition: AssembledEdition} {
    const {manifest, accepted} = read, {models, knowledge, plan} = inputs;
    if (!modelIdentityMatches(manifest, inputs)) return stop('assembly-model-identity');
    const knowledgeIssue = currentKnowledgeCheck(manifest, inputs, authoritativeKnowledge);
    if (knowledgeIssue) return stop(knowledgeIssue);
    const reassembled = assembleAnalysis(read, inputs, fusion.parameters);
    if (!reassembled.ok) return reassembled;
    if (digest(reassembled.analysis) !== digest(analysis) || digest(reassembled.fusion) !== digest(fusion))
        return stop('assembly-fusion-invariant');
    const editorial = stageBlocks(read, 'editorial');
    if (!('blocks' in editorial)) return editorial;
    const sections = editorial.blocks.filter(block => block.kind === 'section');
    assertEditorialPlan(plan, sections.map(section => section.blockKey));
    if (plan.fusionDigest !== digest(fusion)) return stop('assembly-plan-fusion');
    const {sections: final, changes} = finalizeReaderSections(sections.map(section => section.value));
    const base = createFoundation(models, fusion, knowledge, coverage);
    if (digest(allCopies(base).map(copy => [copy.id, copy.factIds])) !== digest(final.map(copy => [copy.id, copy.factIds])))
        return stop('assembly-section-envelope');
    const content = applyEditorial(base, final);
    const master = MasterJournalSchema.safeParse({analysis, content});
    if (!master.success) return stop('assembly-master-schema');
    const free = new Map(sections.map(section => [section.value.id, {
        short: sectionFreeText(section.sectionSources!.short), full: sectionFreeText(section.sectionSources!.full),
    }]));
    const exact = repeatedSections(sections, final, plan);
    for (const block of sections) {
        const context = read.contexts.find(context => context.block.blockKey === block.blockKey)!;
        const validation = validateBlock(block, context, inputs);
        if (validation.issues) exact.push(...validation.issues.map(issue => locate(block.blockKey, block, issue)));
    }
    const checked = checkJournal(content, models, fusion, analysis, knowledge, free);
    const programIssues: string[] = [];
    const copyCodes = new Set(['defensive-disclaimer', 'unsafe-text', 'production-directions', 'incomplete-copy',
        'free-factual-value', 'free-physical-claim', 'incomplete-sentence', 'risk-action', 'short-full-duplicate', 'knowledge-scope', 'knowledge-topic']);
    for (const description of checked.issues) {
        const separator = description.indexOf(':');
        const code = separator < 0 ? description : description.slice(0, separator);
        const place = separator < 0 ? '' : description.slice(separator + 1);
        if (code === 'duplicated-manual' && exact.some(issue => issue.blockKey.startsWith(`section:${place}:`))) continue;
        if (code === 'defensive-disclaimer' && checked.issues.some(value => value.startsWith('defensive-disclaimer:'))) continue;
        const section = copyCodes.has(code) && sections.find(section => place === section.value.id || place.startsWith(section.value.id + ':'));
        if (section) {
            const field = place.slice(section.value.id.length + 1);
            exact.push(locate(section.blockKey, section, {code, fieldPath: field ? [field] : []}));
        } else programIssues.push(description);
    }
    for (const copy of allCopies(content)) {
        for (const variant of ['short', 'full'] as const) {
            if (!journalDefensiveDisclaimer(renderJournalCopy(content, copy, variant))) continue;
            if (!journalDefensiveDisclaimer(copy[variant])) programIssues.push(`export-copy-policy:${copy.id}:${variant}`);
        }
    }
    if (exact.length || programIssues.length) return {ok: false, issues: exact, programIssues: [...new Set(programIssues)]};
    const closure = {editionDraftDigest: journalEditionDraftDigest(analysis, content), planDigest: plan.planDigest,
        blockRevisionDigests: Object.fromEntries(manifest.blocks.map(spec => [spec.blockKey, accepted[spec.blockKey].revisionDigest]))};
    return {ok: true, edition: {analysis, content, closure, finalization: changes}};
}
