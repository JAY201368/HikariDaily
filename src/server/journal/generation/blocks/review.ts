import { assertPublicJson, digest } from '../../store/contracts';
import type { SiteModelRequest } from '../../model';
import { externalInstruction } from '../knowledge';
import { proseIssues } from '../validation';
import { allCopies } from '../../../../content/journal';
import type { JournalContent } from '../contracts';
import type { AcceptedBlock } from './compiler';
import type { RepairContext } from './context';
import { duplicateOwner, journalEditionDraftDigest, type AssembledEdition, type AttributedBlockIssue, type EditionClosure } from './assembly';
import { assertEditorialPlan, EDITORIAL_STYLE, type EditorialPlan } from './editorial-plan';
import { assertBlockManifest, BLOCK_VERSIONS, stableCompare, type BlockKey, type BlockManifest } from './manifest';
import { decodeJournalObject } from './parse';
import { ReviewBindingSchema, ReviewInputSchema, ReviewProofSchema, reviewOutputSchema, reviewPrompt, reviewSectionGrants, reviewSectionType,
    type ReviewAuthorityShape,
    type ReviewBinding, type ReviewInput, type ReviewIssue, type ReviewProof } from './review-contract';

type Authority = {id: string; kind: 'fact' | 'claim' | 'knowledge' | 'duty' | 'style' | 'rule'; text: string};
export type JournalReviewRequest = {
    generationRunId: string;
    configurationVersion: number;
    deadlineMs: number;
    binding: ReviewBinding;
    input: ReviewInput;
    grants: Record<string, BlockKey>;
    authority: Record<string, Authority>;
    duties: EditorialPlan['duties'];
    requestDigest: string;
};
type ReviewDiagnosis = {wire: ReviewIssue; attributed: AttributedBlockIssue; issueDigest: string};
type ReviewFailure = {status: 'invalid'; code: string};
type ValidReview = {
    requestDigest: string; binding: ReviewBinding; rawDigest: string;
    issues: ReviewDiagnosis[]; advisory: ReviewIssue[]; recordDigest: string;
};
export type JournalReviewResult = ReviewFailure | (ValidReview & {status: 'issues'}) |
    (ValidReview & {status: 'passed'; proof: ReviewProof});

export const REVIEW_AUTHORITY_RULES = {
    'rule:semantic-duplicate': '同一建议只在职责归属栏展开。相关栏目保留自己的信息。',
    'rule:copy-policy': '提供摄影判断或具体动作。删除推迟判断、降低预期或推卸判断的免责尾句。',
    'rule:section-scope': '各栏回答栏目的问题，细节交给相应职责栏。',
} as const;

function buildReviewAuthority(content: JournalContent, manifest: BlockManifest, plan: EditorialPlan, grants: JournalReviewRequest['grants']) {
    const regular = [
        ...Object.entries(REVIEW_AUTHORITY_RULES).map(([id, text]): Authority => ({id, kind: 'rule', text})),
        {id: 'style:voice', kind: 'style', text: EDITORIAL_STYLE.voice} as const,
        {id: 'style:terms', kind: 'style', text: Object.values(EDITORIAL_STYLE.terms).join('、')} as const,
        ...EDITORIAL_STYLE.boundaries.map((text, index): Authority => ({id: `style:boundary:${index}`, kind: 'style', text})),
    ];
    const facts = new Map(content.facts.map(fact => [fact.id, fact]));
    const copy = new Map(allCopies(content).map(copy => [copy.id, copy]));
    const sections = new Map(manifest.blocks.filter(block => block.kind === 'section').map(block => [block.blockKey, block]));
    const byWindow = new Map(Object.values(plan.claims).map(claim => [claim.windowId, claim]));
    const authority: JournalReviewRequest['authority'] = {};
    const aliases = new Map<string, string>();
    function add(item: Authority) {
        const alias = aliases.get(item.id) ?? `a${aliases.size}`;
        authority[alias] = item;
        aliases.set(item.id, alias);
        return alias;
    }
    const common = regular.map(add);
    const riskFacts = content.facts.filter(fact => fact.id.startsWith('risk:')).map(fact => fact.id);
    const byKey = new Map(Object.entries(grants).map(([wire, blockKey]) => [blockKey, wire]));
    const rows = Object.entries(grants).map(([key, blockKey]) => {
        const spec = sections.get(blockKey)!;
        const duty = plan.duties[blockKey];
        const section = copy.get(spec.objectId);
        if (!section || !duty) throw new Error('review-section-identity');
        const own = add({id: blockKey, kind: 'duty', text: duty.owns});
        const ownedBy = duty.deferTo.map(id => byKey.get(id as BlockKey)!);
        const factIds = new Set(['day', ...section.factIds, ...riskFacts]);
        const factsForSection = [...factIds].map(id => {
            const fact = facts.get(id);
            if (!fact) throw new Error('review-fact-identity');
            return add({id: `fact:${fact.id}`, kind: 'fact', text: `${fact.kind}：${fact.text}`});
        });
        const claimsForSection = spec.windowIds.map(id => {
            const claim = byWindow.get(id);
            if (!claim) throw new Error('review-claim-identity');
            return add({id: claim.id, kind: 'claim', text: claim.rendered});
        });
        const knowledgeForSection = section.knowledgeKeys.map(id => {
            const selection = content.knowledge.find(entry => entry.key === id && entry.genre === spec.genre);
            if (!selection) throw new Error('review-knowledge-identity');
            const {entry} = selection;
            return add({id: `knowledge:${id}`, kind: 'knowledge', text: `${entry.title}（${entry.source.title}）：${entry.text}`});
        });
        return {key, short: section.short, full: section.full, duty: `${duty.question}${duty.owns}`, ownedBy,
            authorityRefs: [...new Set([...common, own, ...factsForSection, ...claimsForSection, ...knowledgeForSection])]};
    });
    return {authority, rows};
}

export function journalReviewPlanningShape(content: JournalContent, manifest: BlockManifest, plan: EditorialPlan): ReviewAuthorityShape {
    const grants = reviewSectionGrants(manifest);
    const {authority, rows} = buildReviewAuthority(content, manifest, plan, grants);
    return {version: BLOCK_VERSIONS.review, editionDraftDigest: '0'.repeat(64), planDigest: plan.planDigest,
        authority: Object.fromEntries(Object.entries(authority).map(([alias, value]) => [alias, value.text])),
        sections: rows.map(({key, duty, authorityRefs, ownedBy}) => ({key, duty, authorityRefs, ownedBy,
            sectionType: reviewSectionType(grants[key].slice('section:'.length))}))};
}

export type ReviewPrevious = {request: JournalReviewRequest; result: JournalReviewResult};
function previousRound(previous: ReviewPrevious, rows: ReviewInput['sections'], authority: JournalReviewRequest['authority']): ReviewInput['previous'] {
    const byKey = new Map(previous.request.input.sections.map(section => [section.key, section]));
    const changes = rows.flatMap(section => (['short', 'full'] as const).flatMap(field => {
        const before = byKey.get(section.key)?.[field];
        const after = section[field];
        if (before === undefined) throw new Error('review-round-section-identity');
        if (before === after) return [];
        let changedFrom = 0;
        while (changedFrom < before.length && changedFrom < after.length && before[changedFrom] === after[changedFrom]) changedFrom++;
        let suffix = 0;
        while (suffix < before.length - changedFrom && suffix < after.length - changedFrom &&
            before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
        return [{fieldPath: [section.key, field] as [string, typeof field], before: digest(before), after: digest(after), changedFrom,
            removedLength: before.length - changedFrom - suffix, insertedLength: after.length - changedFrom - suffix}];
    }));
    const {result} = previous;
    if (result.status !== 'invalid' && (!validReviewRecord(result) || result.requestDigest !== previous.request.requestDigest))
        throw new Error('review-round-record-identity');
    const currentAliases = new Map(Object.entries(authority).map(([alias, item]) => [item.id, alias]));
    const issues = result.status === 'invalid' ? [] : [...result.issues.map(issue => issue.wire), ...result.advisory].map(issue => ({
        ...issue, authorityRefs: issue.authorityRefs.flatMap(alias => currentAliases.get(previous.request.authority[alias].id) ?? []),
    }));
    return {issues,
        changes, protocolIssue: result.status === 'invalid' ? result.code : null};
}

function exactEditions(closure: EditionClosure, binding: EditionClosure) {
    return closure.editionDraftDigest === binding.editionDraftDigest && closure.planDigest === binding.planDigest &&
        digest(closure.blockRevisionDigests) === digest(binding.blockRevisionDigests);
}

function currentEdition(edition: AssembledEdition) {
    return edition.closure.editionDraftDigest === journalEditionDraftDigest(edition.analysis, edition.content);
}

export function createJournalReview(edition: AssembledEdition, manifest: BlockManifest, plan: EditorialPlan,
    reviewId: string, previous?: ReviewPrevious): JournalReviewRequest {
    assertBlockManifest(manifest);
    const grants = reviewSectionGrants(manifest);
    assertEditorialPlan(plan, Object.values(grants));
    const {closure} = edition;
    if (!currentEdition(edition) || plan.planDigest !== closure.planDigest || Object.keys(closure.blockRevisionDigests).length !== manifest.blocks.length ||
        manifest.blocks.some(block => !Object.hasOwn(closure.blockRevisionDigests, block.blockKey)))
        throw new Error('review-edition-identity');
    if (previous && (previous.request.input.round !== 1 || !validRequest(previous.request) ||
        previous.request.generationRunId !== manifest.run.generationRunId || previous.request.configurationVersion !== manifest.configuration.version ||
        previous.request.binding.reviewId === reviewId || digest(previous.request.grants) !== digest(grants)))
        throw new Error('review-round-identity');
    const {authority, rows} = buildReviewAuthority(edition.content, manifest, plan, grants);
    const binding = ReviewBindingSchema.parse({reviewId, ...closure, reviewerVersion: BLOCK_VERSIONS.review});
    const input = ReviewInputSchema.parse({
        version: BLOCK_VERSIONS.review, round: previous ? 2 : 1, editionDraftDigest: binding.editionDraftDigest, planDigest: binding.planDigest,
        authority: Object.fromEntries(Object.entries(authority).map(([alias, value]) => [alias, value.text])),
        sections: rows, previous: previous ? previousRound(previous, rows, authority) : null,
    });
    const record = {generationRunId: manifest.run.generationRunId, configurationVersion: manifest.configuration.version,
        deadlineMs: manifest.deadlineMs, binding, input, grants, authority, duties: plan.duties};
    return {...record, requestDigest: digest(record)};
}

function validRequest({requestDigest, ...request}: JournalReviewRequest) {
    return requestDigest === digest(request);
}

export function journalReviewModelRequest(request: JournalReviewRequest): SiteModelRequest {
    if (!validRequest(request)) throw new Error('review-request-identity');
    return {...reviewPrompt(request.input), requestId: request.binding.reviewId,
        generationRunId: request.generationRunId, configVersion: request.configurationVersion, deadline: request.deadlineMs,
        operation: 'review', allowedWriteKeys: []};
}

const applicableRules = {
    contradiction: (authorities: Authority[]) => authorities.some(authority => authority.kind === 'claim' || authority.kind === 'fact'),
    'semantic-duplicate': (authorities: Authority[]) => authorities.some(authority => authority.kind === 'duty' || authority.id === 'rule:semantic-duplicate'),
    'section-scope': (authorities: Authority[]) => authorities.some(authority => authority.kind === 'duty' || authority.id === 'rule:section-scope'),
    'edition-style': (authorities: Authority[]) => authorities.some(authority => authority.kind === 'style'),
    'copy-policy': (authorities: Authority[]) => authorities.some(authority => authority.id === 'rule:copy-policy'),
};
const invalid = (code: string): ReviewFailure => ({status: 'invalid', code});

function actionableStyle(issue: ReviewIssue) {
    // A textual preference has no objective repair target. Concrete violations
    // of the frozen reader style carry a factual or copy-policy diagnosis.
    return proseIssues(issue.quote).some(code => ['production-directions', 'incomplete-copy', 'defensive-disclaimer', 'unsafe-text'].includes(code));
}

export function parseJournalReview(request: JournalReviewRequest, text: string): JournalReviewResult {
    if (!validRequest(request)) throw new Error('review-request-identity');
    const {decoded, issue} = decodeJournalObject(text);
    if (!decoded) return invalid(issue.code);
    if (decoded.duplicates.length) return invalid('duplicate-json-key');
    const validated = reviewOutputSchema(request.input.sections.length).safeParse(decoded.value);
    if (!validated.success) return invalid('review-wire-structure');
    try { assertPublicJson(validated.data); } catch { return invalid('review-nonpublic-json'); }
    const known = new Map(request.input.sections.map(section => [section.key, section]));
    const diagnoses = new Map<string, ReviewDiagnosis>();
    const advisory = new Map<string, ReviewIssue>();
    const sorted = [...validated.data.issues].sort((a, b) => stableCompare(digest(a), digest(b)));
    for (const wire of sorted) {
        const {ruleCode, relatedKeys, fieldPath: [alias, variant], quote, authorityRefs, repairInstruction} = wire;
        const section = known.get(alias);
        if (!section || wire.responsibleKeys[0] !== alias || relatedKeys.includes(alias) || new Set(relatedKeys).size !== relatedKeys.length ||
            relatedKeys.some(key => !known.has(key))) return invalid('review-block-scope');
        if (!quote.trim() || !section[variant].includes(quote)) return invalid('review-quote');
        if (!repairInstruction.trim() || externalInstruction(repairInstruction)) return invalid('review-repair-instruction');
        const applicable = new Set([section, ...relatedKeys.map(key => known.get(key)!)].flatMap(item => item.authorityRefs));
        if (new Set(authorityRefs).size !== authorityRefs.length || authorityRefs.some(key => !applicable.has(key)))
            return invalid('review-authority-scope');
        const authorities = authorityRefs.map(key => request.authority[key]);
        const blockKey = request.grants[alias];
        const related = relatedKeys.map(key => request.grants[key]).sort(stableCompare);
        if (ruleCode === 'edition-style' && !actionableStyle(wire)) {
            if (authorityRefs.length && !applicableRules[ruleCode](authorities)) return invalid('review-authority-rule');
            const key = `${alias}/${variant}/${ruleCode}`;
            if (!advisory.has(key)) advisory.set(key, wire);
            continue;
        }
        if (!applicableRules[ruleCode](authorities)) return invalid('review-authority-rule');
        if (ruleCode === 'contradiction' && !authorityRefs.some(ref => section.authorityRefs.includes(ref) &&
            (request.authority[ref].kind === 'claim' || request.authority[ref].kind === 'fact')))
            return invalid('review-authority-owner');
        if (ruleCode === 'semantic-duplicate' && (!related.length ||
            related.some(key => duplicateOwner(blockKey, key, {duties: request.duties}) !== key)))
            return invalid('review-duplicate-owner');
        if (ruleCode === 'section-scope' && relatedKeys.length && relatedKeys.some(key => !section.ownedBy.includes(key)))
            return invalid('review-duty-owner');
        const attributed = {
            code: ruleCode, fieldPath: [variant], blockKey, relatedKeys: related,
            parentRevisionDigest: request.binding.blockRevisionDigests[blockKey],
            relatedRevisionDigests: Object.fromEntries(related.map(key => [key, request.binding.blockRevisionDigests[key]])),
            authorityRefs: authorities.map(item => item.id),
            received: {quote, related: relatedKeys.map(key => ({key: request.grants[key], quote: known.get(key)![variant].slice(0, 160)}))},
            detail: repairInstruction,
        };
        const key = `${alias}/${variant}/${ruleCode}`;
        if (!diagnoses.has(key)) diagnoses.set(key, {wire, attributed, issueDigest: digest({binding: request.binding, attributed})});
    }
    const record = {requestDigest: request.requestDigest, binding: request.binding, rawDigest: decoded.rawDigest,
        issues: [...diagnoses.values()], advisory: [...advisory.values()]};
    const result = {...record, recordDigest: digest(record)};
    if (result.issues.length) return {status: 'issues', ...result};
    const core = {binding: record.binding, requestDigest: record.requestDigest, rawDigest: record.rawDigest};
    return {status: 'passed', ...result, proof: {...core, proofDigest: digest(core)}};
}

function validReviewRecord(result: ValidReview) {
    const {requestDigest, binding, rawDigest, issues, advisory, recordDigest} = result;
    return recordDigest === digest({requestDigest, binding, rawDigest, issues, advisory});
}

export function matchesJournalReviewProof(edition: AssembledEdition, proof: ReviewProof) {
    const {proofDigest, ...core} = proof;
    return ReviewProofSchema.safeParse(proof).success && proofDigest === digest(core) &&
        currentEdition(edition) && exactEditions(edition.closure, proof.binding);
}

export type ReopenAuthorization = {blockKey: BlockKey; expectedRevisionDigest: string; repair: RepairContext};
function reopen(block: AcceptedBlock, issues: AttributedBlockIssue[]): ReopenAuthorization | null {
    if (!issues.length || issues.some(issue => issue.blockKey !== block.blockKey ||
        issue.parentRevisionDigest !== block.revisionDigest || ['missing-required-block', 'stale-block-context'].includes(issue.code)) ||
        block.draftDigest !== digest(block.original)) return null;
    const local = issues.map(({code, fieldPath, detail, received, legalChoices, relatedKeys, authorityRefs}) => ({
        code, fieldPath, ...(detail !== undefined ? {detail} : {}), ...(legalChoices !== undefined ? {legalChoices} : {}),
        received: {evidence: received ?? null, relatedKeys, authorityRefs},
    }));
    return {blockKey: block.blockKey, expectedRevisionDigest: block.revisionDigest,
        repair: {parentDigest: block.draftDigest, original: structuredClone(block.original), issues: local}};
}

export function authorizeDeterministicReopen(block: AcceptedBlock, issues: AttributedBlockIssue[],
    current: Readonly<Record<string, AcceptedBlock>>) {
    if (current[block.blockKey]?.revisionDigest !== block.revisionDigest || issues.some(issue =>
        Object.entries(issue.relatedRevisionDigests).some(([key, revision]) => current[key]?.revisionDigest !== revision))) return null;
    return reopen(block, issues);
}

export function authorizeReviewReopen(edition: AssembledEdition, record: JournalReviewResult,
    block: AcceptedBlock, issueDigests: readonly string[]) {
    if (record.status !== 'issues' || !validReviewRecord(record) || !currentEdition(edition) ||
        !exactEditions(edition.closure, record.binding) || edition.closure.blockRevisionDigests[block.blockKey] !== block.revisionDigest ||
        new Set(issueDigests).size !== issueDigests.length) return null;
    const issues = issueDigests.map(hash => record.issues.find(issue => issue.issueDigest === hash)?.attributed);
    if (issues.some(issue => !issue)) return null;
    return reopen(block, issues.filter(issue => issue !== undefined));
}
