import { finalizeReaderText } from '../../../../content/journal/editorial';
import type { KnowledgeSelection, ModelArtifact } from '../contracts';
import { blockExplanationQuantityIssues, joinedExplanationQuantityIssues } from '../quantity-protocol';
import { bindScopedReason } from '../scoped-quantities';
import { scopedReferenceInspector } from '../reference-scopes';
import type { ReasonBinding } from '../quantity-contracts';
import { analysisReasonIssues, editorialCopyIssues, editorialKnowledgeIssues, outdoorInvitation, publicationActionClauses } from '../validation';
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

function validateReason<K extends 'opportunity' | 'window' | 'sunset'>(block: BlockFragment<K>, context: BlockContext, inputs: CompilerInputs) {
    const {catalog} = context;
    if (!block.reason || !catalog.scope) throw new Error('block-reason-required');
    const scope = catalog.scope;
    const {models, catalogs} = inputs;
    const ranges = catalogs.references.rules.forScope(scope).ranges;
    const window = scope.kind === 'tradeoff' ? catalogs.references.rules.windows.get(scope.id)! : null;
    const opportunity = scope.kind === 'opportunity' ? scope.id : window?.opportunityId ?? null;
    const factIds = [...block.value.factIds, ...('factors' in block.value ? block.value.factors.flatMap(factor => factor.factIds) : [])];
    const checks = (text: string) => analysisReasonIssues(text, models, opportunity, ranges, factIds, 'block-publication');
    const local = block.reason.blocks.flatMap((item, index) =>
        sortedUnique([...blockExplanationQuantityIssues(item), ...checks(item.explanation)])
            .map(code => issue(code, ['reason', index, 'explanation'])));
    if (block.reason.blocks.length > 1) {
        const joint = block.reason.blocks.map(item => item.explanation).join('');
        local.push(...sortedUnique([...joinedExplanationQuantityIssues(block.reason.blocks), ...checks(joint)])
            .filter(code => !local.some(item => item.code === code)).map(code => issue(code, ['reason'])));
    }
    const action = block.reason.blocks.some(item => temporalAction(item.explanation).invites || outdoorInvitation(item.explanation));
    if (window?.status === 'past' && action)
        local.push(issue('window-past-action', ['reason']));
    if (window && window.qualification !== 'eligible' && action)
        local.push(issue('window-qualification-action', ['reason'], [window.qualification]));
    if (models.photography.risks.some(risk => risk.code !== 'air-quality' && ranges.some(range =>
        Date.parse(risk.start) < Date.parse(range.end) && Date.parse(risk.end) > Date.parse(range.start))) &&
        block.reason.blocks.some(item => outdoorInvitation(item.explanation)))
        local.push(issue('risk-action', ['reason']));
    return local;
}

export function sectionFreeText(parts: SectionPart[]) {
    // Authority always replaces a complete segment. Delimit it when checking
    // author-written factual claims, while retaining text split across text parts.
    return finalizeReaderText(parts.map(part => part.kind === 'text' ? part.value : '。').join(''));
}
function temporalAction(text: string, editorial = false) {
    const clauses = editorial ? publicationActionClauses(text) : text.split(/[。！？；，\n]/u).map(clause => clause.trim());
    const invites = clauses.some(clause => !/^(?:别|不要|无需|不必|停止|取消|放弃|不再|不宜|不安排|不推荐)/u.test(clause) &&
        /继续(?:等待|等候|守候|蹲守)|(?:现在|仍可|还可|还得|接下来).{0,8}(?:前往|等待|等候|守候|出发|赶到)|(?:等待|等候|守候)(?:该|这个|此|下个)?(?:窗口|时段|机会)|(?:窗口|时段|机会).{0,6}(?:尚未开始|还没开始|继续有效|尚可赶上|仍可赶上)|(?:抓紧|赶紧).{0,6}(?:拍摄|出发|到场)/u.test(clause));
    const retired = clauses.some(clause => /(?:窗口|时段|机会).{0,6}(?:已结束|已经结束|已过|错过)|(?:列入|归入|仅作|只作)当天记录/u.test(clause));
    return {invites, retired};
}

export function checkSectionActions(parts: SectionPart[], context: BlockContext, inputs: CompilerInputs, variant: keyof SectionSources): BlockIssue[] {
    const {plan, models} = inputs;
    const note = context.editorial;
    if (!plan || !note) throw new Error('block-section-plan');
    const issues: BlockIssue[] = [];
    const claims = Object.values(plan.claims).filter(claim => context.block.windowIds.includes(claim.windowId));
    const referenced = (part: SectionPart) => part.kind === 'claim' ? plan.claims[part.id!] :
        part.kind === 'fact' ? claims.find(claim => claim.windowId === part.id) : undefined;
    let last: ReturnType<typeof referenced>;
    for (let index = 0; index < parts.length; index++) {
        const item = parts[index];
        if (item.kind !== 'text') {
            last = referenced(item);
            continue;
        }
        const start = index;
        let text = item.value;
        while (parts[index + 1]?.kind === 'text') text += parts[++index].value;
        const finalized = finalizeReaderText(text);
        const {invites, retired} = temporalAction(finalized, true);
        const named = claims.filter(claim => models.photography.opportunities.some(opportunity => opportunity.id === claim.opportunityId && text.includes(opportunity.title)));
        const near = last ?? (parts[index + 1] && referenced(parts[index + 1]));
        const scope = named.length ? named : near ? [near] : claims;
        const path = [variant, start, 'text'];
        const scheduled = invites || !!(near || named.length) && outdoorInvitation(finalized, 'block-publication');
        if (scheduled && (scope.length === 0 || scope.every(claim => claim.status === 'past')))
            issues.push(issue('window-past-action', path, scope.map(claim => claim.id)));
        else if (scheduled && scope.length && scope.every(claim => claim.status === 'past' || claim.qualification !== 'eligible'))
            issues.push(issue('window-qualification-action', path, scope.map(claim => claim.id)));
        if (retired && (near || named.length) && scope.every(claim => claim.status !== 'past'))
            issues.push(issue('window-future-as-past', path, scope.map(claim => claim.id)));
        if (/(?:今天|本期|当前)?(?:没有|无|不存在)(?:合资格的)?主推(?:时段|窗口)?/u.test(text) && plan.publicPlan.main &&
            (context.block.objectId === 'headline' || context.block.objectId === 'lead' || context.block.objectId === 'timeline'))
            issues.push(issue('edition-main-conflict', path, [plan.publicPlan.main]));
        if (/(?:建议|主推|首选|优先).{0,6}(?:该|此|这个)?(?:时段|窗口)|(?:窗口|时段).{0,6}(?:列为主推|作为主推)/u.test(text) &&
            (scope.length === 0 || scope.every(claim => claim.act !== 'recommend')))
            issues.push(issue('window-main-conflict', path, scope.map(claim => claim.id)));
        if (/(?:天气|降雨|风力)?(?:风险|资格).{0,4}(?:已经解除|已解除|肯定通过|确定通过)|(?:没有|无|不存在)(?:任何|天气)?(?:风险|危险)/u.test(text) &&
            (models.photography.risks.length || scope.some(claim => claim.qualification !== 'eligible')))
            issues.push(issue('risk-claim-conflict', path));
        if (context.block.objectId === 'sunset' && models.sunset.overall.level === null &&
            /(?:霞色|晚霞|霞光|天空).{0,8}(?:一定|肯定|准会|将会|会出现|满天|必然|鲜艳)/u.test(text))
            issues.push(issue('unknown-sunset-promoted', path));
    }
    return issues;
}

const validateSection: ValidateStep<'section'> = ({value, sectionSources}, context, inputs) => {
    if (!sectionSources) throw new Error('block-section-sources');
    const {models, knowledge} = inputs;
    const issues = (['short', 'full'] as const).flatMap(variant => {
        const text = finalizeReaderText(value[variant]);
        const free = sectionFreeText(sectionSources[variant]);
        return [
            ...editorialCopyIssues(text, models, free, 'block-publication').map(code => issue(code, [variant])),
            ...checkSectionActions(sectionSources[variant], context, inputs, variant),
        ];
    });
    for (const [index, key] of value.knowledgeKeys.entries())
        issues.push(...editorialKnowledgeIssues(value.id, key, models, knowledge).map(code => issue(code, ['knowledgeKeys', index])));
    return issues;
};

export const BlockSteps = {
    opportunity: {compile: compileOpportunity, validate: validateReason<'opportunity'>},
    window: {compile: compileWindow, validate: validateReason<'window'>},
    sunset: {compile: compileSunset, validate: (block, context, inputs) => [
        ...(block.value.physicalLevel !== null && inputs.models.sunset.overall.level === null ? [issue('unknown-sunset-promoted', ['physicalLevel'], [null])] : []),
        ...validateReason(block, context, inputs),
    ]},
    preferences: {compile: compilePreferences, validate: (block, _context, {models}) => block.value.flatMap((id, index) =>
        models.photography.windows.some(window => window.id === id && isPreferredWindow(window)) ? [] : [issue('ineligible-preference', ['windowKeys', index])])},
    section: {compile: compileSection, validate: validateSection},
} satisfies {[K in BlockKind]: {compile: CompileStep<K>; validate: ValidateStep<K>}};
