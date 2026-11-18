import { factsFor } from '../../../content/journal';
import type { EvidenceRange } from '../../../domain/photography/evidence-types';
import { applicable } from '../../workspace/knowledge';
import type { AIAnalysis, KnowledgeSelection, ModelArtifact, ScopedAIAnalysisWire } from './contracts';
import { indexedEvidenceApplicability, rangesOverlap, type SupportIndex } from './evidence';
import { contextFor, knowledgeApplies } from './knowledge';
import type { ReasonBinding } from './quantity-contracts';

export type ReferenceScope = ReasonBinding['scope'];
const scopeKey = (scope: ReferenceScope) => `${scope.kind}:${scope.id}`;

export function analysisReferenceRules(models: ModelArtifact) {
    const facts = new Map(factsFor(models).map(fact => [fact.id, fact]));
    const windows = new Map(models.photography.windows.map(window => [window.id, window]));
    const opportunities = new Map(models.photography.opportunities.map(opportunity => [opportunity.id, opportunity]));
    const relevantEvidence = indexedEvidenceApplicability(models);
    const overlaps = (range: EvidenceRange, ranges: EvidenceRange[]) => ranges.some(other => rangesOverlap(range, other));
    // The historical rule is also used by compiled v1/v2 analyses and replay.
    function factApplies(id: string, opportunityId: string, ranges: EvidenceRange[]) {
        const fact = facts.get(id);
        if (!fact) return false;
        if (id === 'day' || id === 'solar' || id === opportunityId) return true;
        if (id === 'sunset') return models.sunset.evaluationRanges.some(range => overlaps(range, ranges));
        const window = windows.get(id);
        if (window) return window.opportunityId === opportunityId;
        if (id.startsWith('weather:')) return relevantEvidence(fact.evidenceIds, ranges, false);
        return !!fact.range && overlaps(fact.range, ranges);
    }
    function opportunitySupport(opportunityId: string, ranges: EvidenceRange[], factIds: string[], windowId?: string) {
        return new Set([
            ...(windowId ? windows.get(windowId)?.evidenceIds : opportunities.get(opportunityId)?.evidenceIds) ?? [],
            ...models.photography.components.filter(component => overlaps(component.range, ranges)).flatMap(component => component.evidenceIds),
            ...models.photography.eligibility.filter(item => overlaps(item.range, ranges)).flatMap(item => item.evidenceIds),
            ...factIds.filter(id => id.startsWith('weather:') && factApplies(id, opportunityId, ranges)).flatMap(id => facts.get(id)?.evidenceIds ?? []),
        ]);
    }
    const physicalEvidence = new Set(models.sunset.evidenceIds);
    function forScope(scope: ReferenceScope) {
        const window = scope.kind === 'tradeoff' ? windows.get(scope.id) : undefined;
        const opportunityId = scope.kind === 'opportunity' ? scope.id : window?.opportunityId;
        const ranges = scope.kind === 'sunset' ? models.sunset.evaluationRanges
            : window ? [window.range] : [...windows.values()].filter(item => item.opportunityId === opportunityId).map(item => item.range);
        return {
            ranges,
            fact(id: string) {
                if (opportunityId) return (!window || !windows.has(id) || id === window.id) && factApplies(id, opportunityId, ranges);
                if (scope.kind !== 'sunset' || !facts.has(id)) return false;
                if (id === 'day' || id === 'solar' || id === 'sunset') return true;
                const fact = facts.get(id)!;
                if (id.startsWith('weather:')) return relevantEvidence(fact.evidenceIds, ranges, false);
                return !opportunities.has(id) && !windows.has(id) && !!fact.range && overlaps(fact.range, ranges);
            },
            evidence(factIds: string[]) {
                const allowed = opportunityId ? opportunitySupport(opportunityId, ranges, factIds, window?.id) : physicalEvidence;
                return (ids: string[]) => relevantEvidence(ids, ranges, scope.kind === 'sunset', allowed);
            },
            knowledge(entry: KnowledgeSelection) {
                return !!opportunityId && entry.opportunityIds.includes(opportunityId) && knowledgeApplies(models, entry)
                    && (!window || entry.windowIds.includes(window.id) && applicable(entry.entry, contextFor(models, entry.genre, [window.id])));
            },
        };
    }
    return { facts, windows, opportunities, relevantEvidence, factApplies, opportunitySupport, forScope };
}

type ReferenceCatalog = Map<string, {
    factIds: Set<string>; evidenceIds: Set<string>; knowledgeKeys: Set<string>;
}>;

export function scopedReferenceCatalog(models: ModelArtifact, knowledge: KnowledgeSelection[], support: SupportIndex) {
    const rules = analysisReferenceRules(models);
    const catalog: ReferenceCatalog = new Map();
    const scopes: ReferenceScope[] = [
        ...models.photography.opportunities.map(({id}) => ({kind: 'opportunity' as const, id})),
        ...models.photography.windows.map(({id}) => ({kind: 'tradeoff' as const, id})),
        {kind: 'sunset', id: 'sunset'},
    ];
    const supportGroups = Object.entries(support).filter(([id]) => /^s\d+$/u.test(id));
    for (const scope of scopes) {
        const rule = rules.forScope(scope);
        const factIds = new Set([...rules.facts.keys()].filter(rule.fact));
        const evidenceApplies = rule.evidence([...factIds]);
        catalog.set(scopeKey(scope), {
            factIds,
            evidenceIds: new Set(supportGroups.filter(([, ids]) => evidenceApplies(ids)).map(([id]) => id)),
            knowledgeKeys: new Set(knowledge.filter(rule.knowledge).map(entry => entry.key)),
        });
    }
    return { rules, scopes, get: (scope: ReferenceScope) => catalog.get(scopeKey(scope)) };
}

type AnalysisReferences = AIAnalysis | ScopedAIAnalysisWire;
type ReferenceIssue = {code: string; field: (string | number)[]; received: string};
/** The wire checks the supplied short aliases. Reader revalidation checks the
 * migrated canonical values, including evidence whose selected fact permits it. */
export function scopedReferenceInspector(
    catalog: ReturnType<typeof scopedReferenceCatalog>, knowledge: KnowledgeSelection[], support: SupportIndex,
    alias: (id: string) => string,
) {
    const { rules, get } = catalog;
    const issues: string[] = [];
    const add = (code: string, location: string) => issues.push(code, `${code}:${location}`);
    const allFacts = new Map([...rules.facts.keys()].map(id => [alias(id), id]));
    const allEvidence = new Map(Object.keys(support).map(id => [alias(id), id]));
    const allKnowledge = new Map(knowledge.map(entry => [alias(entry.key), entry.key]));
    const check = (scope: ReferenceScope, entry: {
        factIds: string[]; evidenceIds?: string[]; knowledgeKeys?: string[]; factors?: {factIds: string[]}[];
    }, location: string, report?: (scope: ReferenceScope, issue: ReferenceIssue) => void) => {
        const catalog = get(scope);
        if (!catalog) return;
        const rule = rules.forScope(scope);
        const { factIds, evidenceIds, knowledgeKeys } = catalog;
        const facts = new Map([...factIds].map(id => [alias(id), id]));
        const citedFacts = new Set([...entry.factIds, ...entry.factors?.flatMap(factor => factor.factIds) ?? []]);
        const evidenceApplies = rule.evidence([...citedFacts].flatMap(id => facts.has(id) ? [facts.get(id)!] : []));
        const validEvidence = new Set([...evidenceIds].filter(id => evidenceApplies(support[id])));
        const presentEvidence = new Set([...validEvidence].map(alias));
        const presentKnowledge = new Set([...knowledgeKeys].map(alias));
        for (const [index, id] of entry.factIds.entries())
            if (!facts.has(id)) {
                const code = scope.kind === 'sunset' ? 'sunset-reference' : scope.kind === 'tradeoff' ? 'tradeoff-fact-reference'
                    : allFacts.has(id) ? 'analysis-fact-scope' : 'analysis-fact-reference';
                add(code, `${location}/${allFacts.get(id) ?? id}`);
                report?.(scope, {code, field: ['factIds', index], received: id});
            }
        for (const [index, factor] of (entry.factors ?? []).entries())
            for (const [fact, id] of factor.factIds.entries())
                if (!facts.has(id)) {
                    add('factor-fact-reference', `${location}/factors[${index}]/${allFacts.get(id) ?? id}`);
                    report?.(scope, {code: 'factor-fact-reference', field: ['factors', index, 'factIds', fact], received: id});
                }
        for (const [index, id] of (entry.evidenceIds ?? []).entries())
            if (!presentEvidence.has(id)) {
                const code = scope.kind === 'sunset' ? 'sunset-reference' : allEvidence.has(id) ? 'analysis-evidence-scope' : 'analysis-evidence-reference';
                add(code, `${location}/${allEvidence.get(id) ?? id}`);
                report?.(scope, {code, field: ['evidenceIds', index], received: id});
            }
        for (const [index, key] of (entry.knowledgeKeys ?? []).entries())
            if (!presentKnowledge.has(key)) {
                const code = scope.kind === 'sunset' ? 'sunset-knowledge-scope' : 'analysis-knowledge-scope';
                add(code, `${location}/${allKnowledge.get(key) ?? key}`);
                report?.(scope, {code, field: ['knowledgeKeys', index], received: key});
            }
    };
    const opportunities = new Map([...rules.opportunities.keys()].map(id => [alias(id), id]));
    const windows = new Map([...rules.windows.keys()].map(id => [alias(id), id]));
    return {check, add, issues, opportunities, windows};
}

export function validateScopedReferences(
    analysis: AnalysisReferences, models: ModelArtifact, knowledge: KnowledgeSelection[], support: SupportIndex,
    promptId?: (id: string) => string,
    catalog = scopedReferenceCatalog(models, knowledge, support),
): string[] {
    const {check, add, issues, opportunities, windows} = scopedReferenceInspector(catalog, knowledge, support, promptId ?? (id => id));
    for (const entry of analysis.opportunities) {
        const id = opportunities.get(entry.id);
        if (!id) add('analysis-opportunity-reference', entry.id);
        else check({kind: 'opportunity', id}, entry, id);
    }
    for (const entry of analysis.tradeoffs) {
        const id = windows.get(entry.windowId);
        if (!id) add('tradeoff-window-reference', entry.windowId);
        else check({kind: 'tradeoff', id}, entry, id);
    }
    for (const id of analysis.preferredWindowIds)
        if (!windows.has(id)) add('ineligible-preference', id);
    check({kind: 'sunset', id: 'sunset'}, analysis.sunset, 'sunset');
    return [...new Set(issues)];
}
