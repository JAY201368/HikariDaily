import type { KnowledgeSelection, ModelArtifact } from '../contracts';
import { bindScopedReason } from '../scoped-quantities';
import { scopedReferenceInspector } from '../reference-scopes';
import type { ReasonBinding } from '../quantity-contracts';
import { blockTextIssues, editorialKnowledgeIssues } from '../validation';
import type { BlockCatalogs } from './catalog';
import type { BlockContext } from './context';
import { canWriteEditorialClaim, type EditorialPlan } from './editorial-plan';
import { isPreferredWindow, sortedUnique, type BlockKind } from './manifest';
import type { BlockDrafts, BlockIssue, ConsumerBlocks } from './wire';

export type CompilerInputs = {
    models: ModelArtifact;
    catalogs: BlockCatalogs;
    knowledge: KnowledgeSelection[];
    plan?: EditorialPlan;
};
export type SectionPart = {kind: 'text' | 'fact' | 'claim'; value: string; id: string | null};
export type SectionSources = {short: SectionPart[]; full: SectionPart[]};
export type BlockFragment<K extends BlockKind = BlockKind> = {
    kind: K; value: ConsumerBlocks[K]; reason: ReasonBinding | null; sectionSources: SectionSources | null;
};
export type StepResult<K extends BlockKind> = {fragment: BlockFragment<K>; issues?: never} | {fragment?: never; issues: BlockIssue[]};
type CompileStep<K extends BlockKind> = (draft: BlockDrafts[K], context: BlockContext, inputs: CompilerInputs) => StepResult<K>;
type ValidateStep<K extends BlockKind> = (fragment: BlockFragment<K>, context: BlockContext, inputs: CompilerInputs) => BlockIssue[];

const issue = (code: string, fieldPath: BlockIssue['fieldPath'], legalChoices?: BlockIssue['legalChoices']): BlockIssue =>
    ({code, fieldPath, ...(legalChoices ? {legalChoices} : {})});

function expand(ids: string[], aliases: Record<string, string>, path: BlockIssue['fieldPath'], issues: BlockIssue[]) {
    const choices = Object.keys(aliases);
    if (ids.length > choices.length) issues.push(issue('reference-list-length', path, choices));
    return sortedUnique(ids.flatMap((id, index) => {
        if (Object.hasOwn(aliases, id)) return [aliases[id]];
        issues.push(issue('reference-out-of-scope', [...path, index], choices));
        return [];
    }));
}

type AnalysisDraft = BlockDrafts['opportunity' | 'window' | 'sunset'];
function grounds(draft: AnalysisDraft, {catalog}: BlockContext, {models, catalogs, knowledge}: CompilerInputs) {
    const scope = catalog.scope;
    if (!scope) throw new Error('block-analysis-scope');
    const issues: BlockIssue[] = [];
    const factIds = expand(draft.factIds, catalog.factKeys, ['factIds'], issues);
    const knowledgeKeys = expand(draft.knowledgeKeys, catalog.knowledgeKeys, ['knowledgeKeys'], issues);
    const evidenceIds = expand(draft.evidenceIds, Object.fromEntries(catalog.evidenceKeys.map(id => [id, id])), ['evidenceIds'], issues);
    const factors = 'factors' in draft ? draft.factors.map((factor, index) => ({
        ...factor, factIds: expand(factor.factIds, catalog.factKeys, ['factors', index, 'factIds'], issues),
    })) : [];
    if (scope.kind === 'opportunity' && catalog.evidenceKeys.length && !draft.evidenceIds.length)
        issues.push(issue('evidence-required', ['evidenceIds'], catalog.evidenceKeys));
    if (issues.length) return {issues};
    const checked = scopedReferenceInspector(catalogs.references, knowledge, catalogs.supportIndex, id => id);
    const cited = sortedUnique([...factIds, ...factors.flatMap(factor => factor.factIds)]);
    checked.check(scope, {factIds, evidenceIds: draft.evidenceIds, knowledgeKeys, factors}, scope.id, (_scope, diagnosis) => {
        const allowed = catalogs.references.rules.forScope(scope).evidence(cited);
        const choices = diagnosis.field[0] === 'evidenceIds' ? catalog.evidenceKeys.filter(id => allowed(catalogs.supportIndex[id])) : undefined;
        issues.push({...issue(diagnosis.code, diagnosis.field, choices), received: diagnosis.received});
    });
    const selected = draft.reason.flatMap(block => block.quantities.map(quantity => quantity.id));
    const {binding, issues: quantityIssues} = bindScopedReason(scope, draft.reason, models, catalogs.supportIndex, catalogs.quantities,
        catalogs.references, cited, evidenceIds);
    const choices = quantityIssues.length ? catalogs.quantities.repairChoices(scope, selected, cited)
        .map(item => ({...item, displays: item.displays.map(display => [...display])})) : [];
    for (const item of quantityIssues) {
        const detail = item.detail === undefined ? undefined : JSON.stringify(item.detail).slice(0, 1500);
        issues.push({...issue(item.code, item.field, choices.length ? choices : undefined), ...(detail ? {detail} : {})});
    }
    if (issues.length) return {issues};
    if (!binding) throw new Error('block-quantity-binding');
    return {bound: {factIds, evidenceIds, knowledgeKeys, reason: binding.renderedReason}, factors, binding};
}

function fragment<K extends BlockKind>(kind: K, value: ConsumerBlocks[K], reason: ReasonBinding | null = null,
    sectionSources: SectionSources | null = null): StepResult<K> {
    return {fragment: {kind, value, reason, sectionSources}};
}

const compileOpportunity: CompileStep<'opportunity'> = (draft, context, inputs) => {
    const contextGrounds = grounds(draft, context, inputs);
    if (!contextGrounds.bound) return {issues: contextGrounds.issues};
    return fragment('opportunity', {id: context.block.objectId, physicalLevel: draft.physicalLevel, imageLevel: draft.imageLevel,
        factors: contextGrounds.factors, ...contextGrounds.bound}, contextGrounds.binding);
};
const compileWindow: CompileStep<'window'> = (draft, context, inputs) => {
    const contextGrounds = grounds(draft, context, inputs);
    if (!contextGrounds.bound) return {issues: contextGrounds.issues};
    return fragment('window', {windowId: context.block.objectId, ...contextGrounds.bound}, contextGrounds.binding);
};
const compileSunset: CompileStep<'sunset'> = (draft, context, inputs) => {
    const contextGrounds = grounds(draft, context, inputs);
    if (!contextGrounds.bound) return {issues: contextGrounds.issues};
    return fragment('sunset', {physicalLevel: draft.physicalLevel, factors: contextGrounds.factors, ...contextGrounds.bound}, contextGrounds.binding);
};
const compilePreferences: CompileStep<'preferences'> = ({windowKeys}, {catalog}) => {
    const issues: BlockIssue[] = [];
    const seen = new Set<string>(), allowed = Object.keys(catalog.preferredWindowKeys);
    const ids = windowKeys.flatMap((key, index) => {
        const id = Object.hasOwn(catalog.preferredWindowKeys, key) ? catalog.preferredWindowKeys[key] : null;
        if (!id || seen.has(id)) {
            issues.push(issue(id ? 'duplicate-preference' : 'ineligible-preference', ['windowKeys', index], allowed));
            return [];
        }
        seen.add(id);
        return [id];
    });
    return issues.length ? {issues} : fragment('preferences', ids);
};

const compileSection: CompileStep<'section'> = (draft, {block, catalog, claimKeys, editorial}, {catalogs, plan}) => {
    if (!editorial || !plan) throw new Error('block-section-plan');
    const issues: BlockIssue[] = [];
    const toParts = (variant: keyof SectionSources): SectionPart[] => draft[variant].flatMap((part, index): SectionPart[] => {
        if ('text' in part) return [{kind: 'text', value: part.text, id: null}];
        if ('fact' in part) {
            const id = Object.hasOwn(catalog.factKeys, part.fact) ? catalog.factKeys[part.fact] : null;
            if (!id) {
                issues.push(issue('fact-out-of-scope', [variant, index, 'fact'], Object.keys(catalog.factKeys)));
                return [];
            }
            const fact = catalogs.references.rules.facts.get(id);
            if (!fact) throw new Error('block-section-fact');
            return [{kind: 'fact', value: fact.text, id}];
        }
        const id = Object.hasOwn(claimKeys, part.claim) ? claimKeys[part.claim] : null;
        if (!id || !editorial.duty.claimIds.includes(id) || !plan.duties[block.blockKey]?.claimIds.includes(id)) {
            issues.push(issue('claim-out-of-scope', [variant, index, 'claim'], Object.keys(claimKeys)));
            return [];
        }
        const claim = plan.claims[id];
        if (!claim || editorial.claims[id]?.rendered !== claim.rendered) throw new Error('block-section-claim');
        if (!canWriteEditorialClaim(plan, block, id))
            issues.push(issue('headline-main-conflict', [variant, index, 'claim'],
                Object.keys(claimKeys).filter(key => canWriteEditorialClaim(plan, block, claimKeys[key]))));
        return [{kind: 'claim', value: claim.rendered, id}];
    });
    const sectionSources = {short: toParts('short'), full: toParts('full')};
    const knowledgeKeys = expand(draft.knowledgeKeys, catalog.knowledgeKeys, ['knowledgeKeys'], issues);
    const render = (variant: keyof SectionSources) => sectionSources[variant].map(part => part.value).join('').trim();
    return issues.length ? {issues} : fragment('section',
        {id: block.objectId, short: render('short'), full: render('full'), factIds: [...block.factIds], knowledgeKeys}, null, sectionSources);
};

function validateReason<K extends 'opportunity' | 'window' | 'sunset'>(block: BlockFragment<K>) {
    if (!block.reason) throw new Error('block-reason-required');
    const local = block.reason.blocks.flatMap((item, index) =>
        blockTextIssues(item.explanation).map(code => issue(code, ['reason', index, 'explanation'])));
    if (block.reason.blocks.length > 1) {
        const joint = block.reason.blocks.map(item => item.explanation).join('');
        local.push(...blockTextIssues(joint).filter(code => !local.some(item => item.code === code)).map(code => issue(code, ['reason'])));
    }
    return local;
}

const validateSection: ValidateStep<'section'> = ({value, sectionSources}, _context, inputs) => {
    if (!sectionSources) throw new Error('block-section-sources');
    const {models, knowledge} = inputs;
    const issues = (['short', 'full'] as const).flatMap(variant => {
        const source = sectionSources[variant].map(part => part.value).join('');
        return blockTextIssues(source).map(code => issue(code, [variant]));
    });
    for (const [index, key] of value.knowledgeKeys.entries())
        issues.push(...editorialKnowledgeIssues(value.id, key, models, knowledge).map(code => issue(code, ['knowledgeKeys', index])));
    return issues;
};

export const BlockSteps = {
    opportunity: {compile: compileOpportunity, validate: validateReason<'opportunity'>},
    window: {compile: compileWindow, validate: validateReason<'window'>},
    sunset: {compile: compileSunset, validate: (block, _context, inputs) => [
        ...(block.value.physicalLevel !== null && inputs.models.sunset.overall.level === null ? [issue('unknown-sunset-promoted', ['physicalLevel'], [null])] : []),
        ...validateReason(block),
    ]},
    preferences: {compile: compilePreferences, validate: (block, _context, {models}) => block.value.flatMap((id, index) =>
        models.photography.windows.some(window => window.id === id && isPreferredWindow(window)) ? [] : [issue('ineligible-preference', ['windowKeys', index])])},
    section: {compile: compileSection, validate: validateSection},
} satisfies {[K in BlockKind]: {compile: CompileStep<K>; validate: ValidateStep<K>}};
