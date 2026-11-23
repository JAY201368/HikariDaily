import { assertPublicJson, digest } from '../../store/contracts';
import type { SiteModelRequest } from '../../model';
import { externalInstruction } from '../knowledge';
import { allCopies, rangeText } from '../../../../content/journal';
import type { AIAnalysis, JournalContent } from '../contracts';
import type { AcceptedBlock } from './compiler';
import type { RepairContext } from './context';
import { journalEditionDraftDigest, type AssembledEdition, type AttributedBlockIssue, type EditionClosure } from './assembly';
import { assertEditorialPlan, type EditorialPlan } from './editorial-plan';
import { assertBlockManifest, BLOCK_VERSIONS, stableCompare, type BlockKey, type BlockSpec, type BlockManifest } from './manifest';
import { decodeJournalObject } from './parse';
import { isReviewStyleNote, ReviewBindingSchema, ReviewInputSchema, ReviewProofSchema, reviewOutputSchema, reviewPreviousIssue, reviewPrompt, reviewReasonGrants, reviewSectionGrants, reviewSectionType,
    type ReviewAuthorityShape,
    type ReviewBinding, type ReviewField, type ReviewInput, type ReviewIssue, type ReviewProof } from './review-contract';

type Authority = {id: string; kind: 'fact' | 'claim' | 'knowledge' | 'duty' | 'snapshot'; text: string};
export type JournalReviewRequest = {
    generationRunId: string;
    configurationVersion: number;
    deadlineMs: number;
    binding: ReviewBinding;
    input: ReviewInput;
    grants: Record<string, BlockKey>;
    authority: Record<string, Authority>;
    requestDigest: string;
};
type ReviewDiagnosis = {wire: ReviewIssue; attributed: AttributedBlockIssue; issueDigest: string};
type ReviewFailure = {status: 'invalid'; code: string};
type ValidReview = {
    requestDigest: string; binding: ReviewBinding; rawDigest: string;
    issues: ReviewDiagnosis[]; recordDigest: string;
};
export type JournalReviewResult = ReviewFailure | (ValidReview & {status: 'issues'}) |
    (ValidReview & {status: 'passed'; proof: ReviewProof});

type SectionRow = ReviewInput['sections'][number];
type ReasonRow = ReviewInput['reasons'][number];
type ReviewRow = SectionRow | ReasonRow;
type ReasonSpec = BlockSpec & {kind: ReviewAuthorityShape['reasons'][number]['reasonType']};

const copyFor = (row: ReviewRow, field: ReviewField) => field === 'reason' ? 'reason' in row ? row.reason : null
    : 'short' in row ? row[field] : null;

function publicReason(content: JournalContent, spec: ReasonSpec) {
    if (spec.kind === 'sunset') return content.fusion.sunset.reason;
    if (spec.kind === 'opportunity') return content.fusion.opportunities.find(item => item.id === spec.objectId)?.reason;
    return content.fusion.windowDecisions?.find(item => item.windowId === spec.objectId)?.reason;
}

function buildReviewAuthority(content: JournalContent, manifest: BlockManifest, plan: EditorialPlan, analysis?: AIAnalysis) {
    const facts = new Map(content.facts.map(fact => [fact.id, fact]));
    const copies = allCopies(content);
    const byCopy = new Map(copies.map(copy => [copy.id, copy]));
    const specs = new Map(manifest.blocks.map(block => [block.blockKey, block]));
    const byWindow = new Map(Object.values(plan.claims).map(claim => [claim.windowId, claim]));
    const windows = new Map(content.timeline.windows.map(window => [window.id, window]));
    const sections = reviewSectionGrants(manifest);
    const reasons = reviewReasonGrants(manifest);
    const authority: JournalReviewRequest['authority'] = {};
    const aliases = new Map<string, string>();
    function add(item: Authority) {
        const existing = aliases.get(item.id);
        if (existing) {
            const prior = authority[existing];
            if (prior.kind !== item.kind || prior.text !== item.text) throw new Error('review-authority-identity');
            return existing;
        }
        const alias = `a${aliases.size}`;
        authority[alias] = item;
        aliases.set(item.id, alias);
        return alias;
    }
    function fact(id: string) {
        const row = facts.get(id);
        if (!row) throw new Error('review-fact-identity');
        const range = row.range && id.startsWith('risk:') ? `风险区间 ${rangeText(row.range)}。` : '';
        const light = id.startsWith('light:') ? content.lightSequence[Number(id.slice('light:'.length))] : undefined;
        const states = light ? `直漫射 ${light.directDiffuse.value}，反差 ${light.contrast.value}，通透 ${light.transparency.value}。` : '';
        return add({id: `fact:${id}`, kind: 'fact', text: `${row.kind}：${row.text}${range}${states}`});
    }
    function claim(windowId: string) {
        const row = byWindow.get(windowId);
        if (!row) throw new Error('review-claim-identity');
        return add({id: row.id, kind: 'claim',
            text: `${row.rendered}时态 ${row.status}，资格 ${row.qualification}，原区间 ${rangeText(row.range)}${row.blockers.length ? `，阻断 ${row.blockers.join('、')}` : ''}。`});
    }
    function knowledge(id: string, genre: BlockSpec['genre']) {
        const selection = content.knowledge.find(entry => entry.key === id && entry.genre === genre);
        if (!selection) throw new Error('review-knowledge-identity');
        const {entry} = selection;
        return add({id: `knowledge:${id}`, kind: 'knowledge', text: `${entry.title}（${entry.source.title}）：${entry.text}`});
    }
    const ground = add({id: 'fact:ground-observation', kind: 'fact',
        text: '本期底稿无湿路面、积水或倒影的地表观测。降水是预报，可支持作准备或提出条件拍法。'});
    const sourceScope = add({id: 'fact:review-evidence-scope', kind: 'fact',
        text: '本期事实来源为天气预报、天文计算、摄影与晚霞推断，以及对应知识。只有有据可查的读数、精度与范围可写为事实；null 表示该字段未知。'});
    const overview = add({id: 'fact:edition-selection', kind: 'fact',
        text: `评估时刻 ${manifest.asOf}，当地时区 ${manifest.timeZone}。全期主线：${plan.publicPlan.editionAngle}`});
    const riskIds = content.facts.filter(row => row.id.startsWith('risk:')).map(row => row.id);
    const commons = [ground, sourceScope, fact('day'), overview];
    const byKey = new Map(Object.entries(sections).map(([wire, blockKey]) => [blockKey, wire]));
    const sectionRows = Object.entries(sections).map(([key, blockKey]): SectionRow => {
        const spec = specs.get(blockKey)!;
        const duty = plan.duties[blockKey];
        const section = byCopy.get(spec.objectId);
        if (!section || !duty) throw new Error('review-section-identity');
        const own = add({id: blockKey, kind: 'duty', text: duty.owns});
        const ownedBy = duty.deferTo.map(id => byKey.get(id as BlockKey)!);
        return {key, short: section.short, full: section.full, duty: `${duty.question}${duty.owns}`, ownedBy,
            authorityRefs: [...new Set([own, ...commons, ...section.factIds.map(fact), ...riskIds.map(fact),
                ...spec.windowIds.map(claim), ...section.knowledgeKeys.map(id => knowledge(id, spec.genre))])]};
    });
    const bindingById = new Map(analysis?.quantityProtocol?.reasons.map(binding => [binding.scope.id, binding]));
    const analysisById = new Map<string, AIAnalysis['opportunities'][number] | AIAnalysis['tradeoffs'][number] | AIAnalysis['sunset']>([...analysis?.opportunities.map(item => [item.id, item] as const) ?? [],
        ...analysis?.tradeoffs.map(item => [item.windowId, item] as const) ?? [], ...(analysis ? [['sunset', analysis.sunset] as const] : [])]);
    const overlaps = (a: {start: string; end: string}, b: {start: string; end: string}) =>
        Date.parse(a.start) < Date.parse(b.end) && Date.parse(a.end) > Date.parse(b.start);
    const reasonRows = Object.entries(reasons).map(([key, blockKey]): ReasonRow => {
        const spec = specs.get(blockKey)! as ReasonSpec;
        const {kind, objectId, windowIds, opportunityIds, genre} = spec;
        const ranges = kind === 'sunset' ? content.sunset.evaluationRanges : windowIds.map(id => windows.get(id)!.range);
        const duty = {opportunity: '说明本机会的摄影依据、适用条件或具体拍法。',
            window: '解释此时段的拍摄取舍，保留本时段的时态与风险资格。',
            sunset: '解释晚霞整体、局部或可用时段的依据，区分局部峰值与整体并保留未知。'}[kind];
        const own = add({id: blockKey, kind: 'duty', text: duty});
        const exactFacts = ['solar', ...opportunityIds, ...(kind === 'sunset' ? ['sunset'] : []),
            ...content.facts.filter(row => (row.id.startsWith('light:') || row.id.startsWith('risk:')) &&
                row.range && ranges.some(range => overlaps(row.range!, range))).map(row => row.id)];
        const exports = Object.entries(sections).flatMap(([alias, sectionKey]) => {
            const copy = byCopy.get(specs.get(sectionKey)!.objectId)!;
            return (kind === 'sunset' ? copy.id === 'sunset' :
                copy.factIds.includes(objectId) || kind === 'window' && opportunityIds.some(id => copy.factIds.includes(id))) ? [alias] : [];
        });
        const binding = bindingById.get(objectId);
        const item = analysisById.get(objectId);
        const reason = publicReason(content, spec);
        if (analysis && (!binding || !item || reason !== item.reason || reason !== binding.renderedReason))
            throw new Error('review-reason-identity');
        const cited = item ? [...item.factIds, ...('factors' in item ? item.factors.flatMap(factor => factor.factIds) : [])] : [];
        const quantities = binding?.blocks.flatMap(block => block.quantities).map(quantity => {
            const {field, value, unit, precision, ranges} = quantity.originalSupport;
            const detail = {
                source: quantity.ref.kind, field, value, unit, precision,
                ranges: ranges.map(rangeText), display: quantity.originalText,
            };
            return add({id: `snapshot:${digest(detail)}`, kind: 'snapshot', text: JSON.stringify(detail)});
        }) ?? [];
        return {key, duty, reason: reason ?? '', exports, authorityRefs: [...new Set([own, ...commons, ...riskIds.map(fact),
            ...[...new Set([...exactFacts, ...cited])].map(fact), ...windowIds.map(claim),
            ...item?.knowledgeKeys?.map(id => knowledge(id, genre)) ?? [], ...quantities])]};
    });
    // Verify against the renderer's public projection. Planning uses the
    // same static rows; accepted citations and typed snapshots arrive later.
    if (reasonRows.some(row => !row.exports.length) || analysis && (bindingById.size !== reasonRows.length || analysisById.size !== reasonRows.length))
        throw new Error('review-reason-coverage');
    return {authority, sectionRows, reasonRows, grants: {...sections, ...reasons}};
}

export function journalReviewPlanningShape(content: JournalContent, manifest: BlockManifest, plan: EditorialPlan): ReviewAuthorityShape {
    const {authority, sectionRows, reasonRows, grants} = buildReviewAuthority(content, manifest, plan);
    const specs = new Map(manifest.blocks.map(block => [block.blockKey, block]));
    return {version: BLOCK_VERSIONS.review, editionDraftDigest: '0'.repeat(64), planDigest: plan.planDigest,
        authority: Object.fromEntries(Object.entries(authority).map(([alias, value]) => [alias, value.text])),
        sections: sectionRows.map(({key, duty, authorityRefs, ownedBy}) => ({key, duty, authorityRefs, ownedBy,
            sectionType: reviewSectionType(specs.get(grants[key])!.objectId)})),
        reasons: reasonRows.map(({key, duty, authorityRefs, exports}) => ({
            key, duty, authorityRefs, exports, reasonType: (specs.get(grants[key])! as ReasonSpec).kind,
        }))};
}

export type ReviewPrevious = {request: JournalReviewRequest; result: JournalReviewResult};
function previousRound(previous: ReviewPrevious, rows: ReviewRow[], authority: JournalReviewRequest['authority']): ReviewInput['previous'] {
    const byKey = new Map([...previous.request.input.sections, ...previous.request.input.reasons].map(row => [row.key, row]));
    const changes = rows.flatMap(row => ('reason' in row ? ['reason'] as const : ['short', 'full'] as const).flatMap(field => {
        const prior = byKey.get(row.key);
        const before = prior && copyFor(prior, field);
        const after = copyFor(row, field);
        if (before == null || after === null) throw new Error('review-round-field-identity');
        if (before === after) return [];
        let changedFrom = 0;
        while (changedFrom < before.length && changedFrom < after.length && before[changedFrom] === after[changedFrom]) changedFrom++;
        let suffix = 0;
        while (suffix < before.length - changedFrom && suffix < after.length - changedFrom &&
            before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
        const change: NonNullable<ReviewInput['previous']>['changes'][number] =
            [[row.key, field], changedFrom, before.length - changedFrom - suffix, after.length - changedFrom - suffix];
        return [change];
    }));
    const {result} = previous;
    if (result.status !== 'invalid' && (!validReviewRecord(result) || result.requestDigest !== previous.request.requestDigest))
        throw new Error('review-round-record-identity');
    const currentAliases = new Map(Object.entries(authority).map(([alias, item]) => [item.id, alias]));
    const issues = result.status === 'invalid' ? [] : result.issues.map(({wire}) =>
        reviewPreviousIssue(wire, wire.authorityRefs.flatMap(alias => currentAliases.get(previous.request.authority[alias].id) ?? [])));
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
    if (manifest.versions.review !== BLOCK_VERSIONS.review) throw new Error('review-manifest-version');
    assertEditorialPlan(plan, Object.values(reviewSectionGrants(manifest)));
    const {authority, sectionRows, reasonRows, grants} = buildReviewAuthority(edition.content, manifest, plan, edition.analysis);
    const {closure} = edition;
    if (!currentEdition(edition) || plan.planDigest !== closure.planDigest || Object.keys(closure.blockRevisionDigests).length !== manifest.blocks.length ||
        manifest.blocks.some(block => !Object.hasOwn(closure.blockRevisionDigests, block.blockKey)))
        throw new Error('review-edition-identity');
    if (previous && (previous.request.input.round !== 1 || !validRequest(previous.request) ||
        previous.request.generationRunId !== manifest.run.generationRunId || previous.request.configurationVersion !== manifest.configuration.version ||
        previous.request.binding.reviewId === reviewId || digest(previous.request.grants) !== digest(grants)))
        throw new Error('review-round-identity');
    const binding = ReviewBindingSchema.parse({reviewId, ...closure, reviewerVersion: BLOCK_VERSIONS.review});
    const input = ReviewInputSchema.parse({
        version: BLOCK_VERSIONS.review, round: previous ? 2 : 1, editionDraftDigest: binding.editionDraftDigest, planDigest: binding.planDigest,
        authority: Object.fromEntries(Object.entries(authority).map(([alias, value]) => [alias, value.text])),
        sections: sectionRows, reasons: reasonRows, previous: previous ? previousRound(previous, [...sectionRows, ...reasonRows], authority) : null,
    });
    const record = {generationRunId: manifest.run.generationRunId, configurationVersion: manifest.configuration.version,
        deadlineMs: manifest.deadlineMs, binding, input, grants, authority};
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

const invalid = (code: string): ReviewFailure => ({status: 'invalid', code});

function supportsReviewRule(rule: ReviewIssue['ruleCode'], authority: Authority, blockKey: BlockKey) {
    if (rule === 'missing-content') return authority.kind === 'duty' && authority.id === blockKey;
    if (rule === 'risk-conflict') return authority.id.startsWith('fact:risk:') ||
        ['claim:avoid:', 'claim:review:', 'claim:conditional:'].some(prefix => authority.id.startsWith(prefix));
    return authority.kind === 'claim' || authority.kind === 'fact' || authority.kind === 'snapshot';
}

export function parseJournalReview(request: JournalReviewRequest, text: string): JournalReviewResult {
    if (!validRequest(request)) throw new Error('review-request-identity');
    const {decoded, issue} = decodeJournalObject(text);
    if (!decoded) return invalid(issue.code);
    const {issues: rawIssues} = decoded.value;
    if (!Array.isArray(rawIssues) || Object.keys(decoded.value).length !== 1) return invalid('review-wire-structure');
    // Legacy style codes have no repair authority. Drop identifiable rows before
    // field validation; duplicate rule codes can conceal a substantive issue.
    if (decoded.duplicates.some(({path}) => path.length < 3 || path[0] !== 'issues' || typeof path[1] !== 'number' ||
        (path.length === 3 && path[2] === 'ruleCode') || !isReviewStyleNote(rawIssues[path[1]]))) return invalid('duplicate-json-key');
    const validated = reviewOutputSchema(request.input.sections.length, request.input.reasons.length).safeParse({issues: rawIssues.filter(row => !isReviewStyleNote(row))});
    if (!validated.success) return invalid('review-wire-structure');
    try { assertPublicJson(validated.data); } catch { return invalid('review-nonpublic-json'); }
    const known = new Map([...request.input.sections, ...request.input.reasons].map(row => [row.key, row]));
    const diagnoses = new Map<string, ReviewDiagnosis>();
    const sorted = [...validated.data.issues].sort((a, b) => stableCompare(digest(a), digest(b)));
    for (const wire of sorted) {
        const {ruleCode, relatedKeys, fieldPath: [alias, variant], quote, authorityRefs, repairInstruction} = wire;
        const row = known.get(alias);
        if (!row || wire.responsibleKeys[0] !== alias || relatedKeys.includes(alias) || new Set(relatedKeys).size !== relatedKeys.length ||
            relatedKeys.some(key => !known.has(key))) return invalid('review-block-scope');
        if (!quote.trim() || !copyFor(row, variant)?.includes(quote)) return invalid('review-quote');
        if (!repairInstruction.trim() || externalInstruction(repairInstruction)) return invalid('review-repair-instruction');
        const applicable = new Set([row, ...relatedKeys.map(key => known.get(key)!)].flatMap(item => item.authorityRefs));
        if (new Set(authorityRefs).size !== authorityRefs.length || authorityRefs.some(key => !applicable.has(key)))
            return invalid('review-authority-scope');
        const authorities = authorityRefs.map(key => request.authority[key]);
        const blockKey = request.grants[alias];
        const related = relatedKeys.map(key => request.grants[key]).sort(stableCompare);
        if (!authorities.some(authority => supportsReviewRule(ruleCode, authority, blockKey))) return invalid('review-authority-rule');
        if (!authorityRefs.some(ref => row.authorityRefs.includes(ref) && supportsReviewRule(ruleCode, request.authority[ref], blockKey)))
            return invalid('review-authority-owner');
        const attributed = {
            code: ruleCode, fieldPath: [variant], blockKey, relatedKeys: related,
            parentRevisionDigest: request.binding.blockRevisionDigests[blockKey],
            relatedRevisionDigests: Object.fromEntries(related.map(key => [key, request.binding.blockRevisionDigests[key]])),
            authorityRefs: authorities.map(item => item.id),
            received: {quote, authority: authorities.map(({id, text}) => ({id, text})),
                related: relatedKeys.map(key => {
                    const owner = known.get(key)!;
                    const text = copyFor(owner, variant) ?? ('reason' in owner ? owner.reason : owner.full);
                    return {key: request.grants[key], quote: text.slice(0, 160)};
                })},
            detail: repairInstruction,
        };
        const key = variant === 'reason' ? alias : `${alias}/${variant}/${ruleCode}`;
        const prior = diagnoses.get(key);
        if (variant === 'reason' && prior && digest(prior.wire) !== digest(wire)) return invalid('review-reason-issue-limit');
        if (!prior) diagnoses.set(key, {wire, attributed, issueDigest: digest({binding: request.binding, attributed})});
    }
    const record = {requestDigest: request.requestDigest, binding: request.binding, rawDigest: decoded.rawDigest,
        issues: [...diagnoses.values()]};
    const result = {...record, recordDigest: digest(record)};
    if (result.issues.length) return {status: 'issues', ...result};
    const core = {binding: record.binding, requestDigest: record.requestDigest, rawDigest: record.rawDigest};
    return {status: 'passed', ...result, proof: {...core, proofDigest: digest(core)}};
}

function validReviewRecord(result: ValidReview) {
    const {requestDigest, binding, rawDigest, issues, recordDigest} = result;
    return recordDigest === digest({requestDigest, binding, rawDigest, issues});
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
