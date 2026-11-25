import { allCopies, createFoundation, legacyV24ManualCopies, sectionPlan } from '../../../content/journal';
import { PublicJournalContentSchema } from '../../../shared/journal-read';
import { fuseJournalAnalysis, type AIAnalysis, type FusionResult } from '../../../domain/photography/fusion';
import { assertPublicJson, digest } from '../store/contracts';
import { JournalContentSchema, JOURNAL_PROMPT_VERSION, JOURNAL_VALIDATOR_VERSION, LEGACY_JOURNAL_PROMPT_VERSION,
    LEGACY_V25_JOURNAL_PROMPT_VERSION, type JournalContent, type KnowledgeSelection, type ModelArtifact } from './contracts';
import { knowledgeApplies } from './knowledge';
import { compileCompactAnalysis, unsafeProse } from './v2/analysis';
import { buildCompactBrief } from './v2/brief';
import { AIAnalysisV2Schema, JournalV2AuditSchema, JOURNAL_V2_LIMITS, type AIAnalysisV2, type EditorialPlan, type JournalV2Audit } from './v2/contracts';
import { buildV2Foundation } from './v2/fallback';
import { isManualSection, planEditorialGroups, planReviewUnits, CROSS_GROUP } from './v2/groups';
import { hasReviewProof } from './v2/review';
import { validateSectionHard } from './v2/validate';

const same = (left: unknown, right: unknown) => digest(left) === digest(right);

/** Rebuild controlled IDs and scores from the current models, preserving the
 * reviewed display reasons (including deterministic rationale fallbacks). */
export function projectV2Analysis(ai: AIAnalysisV2, models: ModelArtifact, knowledge: KnowledgeSelection[], parameters: FusionResult['parameters']) {
    const {editionAngle, goals, preferredWindowIds, windowNotes, sunset} = ai;
    const wire = {editionAngle, goals, preferredWindowIds, windowNotes,
        sunset: {physicalLevel: sunset.physicalLevel, reason: sunset.reason, knowledgeKeys: sunset.knowledgeKeys}};
    const {analysis, editorialPlan} = compileCompactAnalysis(wire, buildCompactBrief(models, knowledge), models, knowledge, parameters);
    const opportunityReasons = new Map(ai.opportunities.map(row => [row.id, row.reason]));
    const windowReasons = new Map(ai.windows.map(row => [row.windowId, row.reason]));
    const decisionReasons = new Map(ai.fusion.windowDecisions?.map(row => [row.windowId, row.reason]));
    return {
        analysis: {
            ...analysis,
            opportunities: analysis.opportunities.map(row => ({...row, reason: opportunityReasons.get(row.id) ?? row.reason})),
            windows: analysis.windows.map(row => ({...row, reason: windowReasons.get(row.windowId) ?? row.reason})),
            fusion: {
                ...analysis.fusion,
                opportunities: analysis.fusion.opportunities.map(row => ({...row, reason: opportunityReasons.get(row.id) ?? row.reason})),
                ...(analysis.fusion.windowDecisions && {windowDecisions: analysis.fusion.windowDecisions.map(row =>
                    ({...row, reason: decisionReasons.get(row.windowId) ?? row.reason}))}),
            },
        },
        editorialPlan,
    };
}

/** Recompute selection using the reviewed decisions bound to domain window IDs. */
export function projectPublishedV2Analysis(originalAI: AIAnalysisV2, models: ModelArtifact, parameters: FusionResult['parameters']): AIAnalysisV2 {
    const decisions = originalAI.fusion.windowDecisions ?? [];
    const mapped: AIAnalysis = {
        schemaVersion: 'journal-ai-analysis-v1',
        opportunities: originalAI.opportunities,
        sunset: originalAI.sunset,
        preferredWindowIds: decisions.filter(row => row.preferred).map(row => row.windowId),
        tradeoffs: decisions.map(({windowId, reason}) => ({windowId, reason})),
    };
    const fusion = fuseJournalAnalysis(models.photography, models.sunset, mapped, parameters, 'authored');
    const reasons = new Map(originalAI.windows.map(row => [row.windowId, row.reason]));
    const windows = models.photography.windows.map(window => ({
        windowId: window.id,
        factIds: [window.id, window.opportunityId],
        evidenceIds: window.evidenceIds,
        reason: reasons.get(window.id) ?? window.reasons.join(''),
    }));
    return AIAnalysisV2Schema.parse({...originalAI, fusion, windows});
}

function factEnvelope(body: JournalContent) {
    const value = structuredClone(body);
    value.mode = 'foundation';
    for (const copy of allCopies(value)) {
        copy.short = '';
        copy.full = '';
        copy.factIds = [];
        copy.knowledgeKeys = [];
    }
    return value;
}

export function checkJournal(
    body: JournalContent, models: ModelArtifact, fusion: FusionResult, ai: AIAnalysisV2 | null,
    knowledge: KnowledgeSelection[], audit?: JournalV2Audit, projected = false, promptVersion: string = JOURNAL_PROMPT_VERSION,
) {
    const issues: string[] = [];
    const result = () => ({version: JOURNAL_VALIDATOR_VERSION, passed: issues.length === 0, issues: [...new Set(issues)]});
    if (!JournalContentSchema.safeParse(body).success || !PublicJournalContentSchema.safeParse(body).success) {
        issues.push('content-structure');
        return result();
    }
    try {
        assertPublicJson(body);
    } catch {
        issues.push('unsafe-text');
    }
    if (knowledge.some(k => !knowledgeApplies(models, k))) issues.push('knowledge-inapplicable');
    const copies = allCopies(body);
    const plan = sectionPlan(models);
    if (!same(copies.map(({id, factIds}) => ({id, factIds})), plan))
        issues.push('section-coverage');
    if (copies.some(copy => [copy.short, copy.full].some(text => !text.trim() || unsafeProse(text))))
        issues.push('unsafe-text');
    const baseline = ai ? {...buildV2Foundation(models, ai, knowledge, body.knowledgeCoverage), fusion}
        : createFoundation(models, fusion, knowledge, body.knowledgeCoverage);
    if (!same(factEnvelope(body), factEnvelope(baseline))) issues.push('immutable-fact-risk-time-envelope');
    if (body.mode === 'foundation') return result();
    if (!AIAnalysisV2Schema.safeParse(ai).success || !ai || !audit || !JournalV2AuditSchema.safeParse(audit).success) {
        issues.push('missing-published-analysis');
        return result();
    }
    if ([...ai.opportunities.map(row => row.reason), ...ai.windows.map(row => row.reason),
        ...ai.fusion.windowDecisions?.map(row => row.reason) ?? []].some(unsafeProse))
        issues.push('unsafe-text');
    try {
        if (projected) {
            if (unsafeProse(ai.sunset.reason)) issues.push('unsafe-text');
            const recomputed = projectPublishedV2Analysis(ai, models, fusion.parameters);
            if (!same(ai.fusion, recomputed.fusion) || !same(fusion, ai.fusion)) issues.push('fusion-boundary');
            checkSectionAuditCoverage(copies.map(copy => copy.id), audit, issues);
        } else {
            const template = promptVersion === LEGACY_JOURNAL_PROMPT_VERSION ? legacyV24ManualCopies(models, fusion)
                : new Map(allCopies(baseline).map(copy => [copy.id, copy]));
            const strict = projectV2Analysis(ai, models, knowledge, fusion.parameters);
            if (!same(ai, strict.analysis) || !same(fusion, ai.fusion)) issues.push('fusion-boundary');
            checkEditorialProofs(copies, strict.editorialPlan, audit, issues, template, promptVersion);
        }
    } catch {
        issues.push('analysis-structure');
    }
    return result();
}

function checkSectionAuditCoverage(ids: string[], audit: JournalV2Audit, issues: string[]) {
    const fallbackIds = Object.entries(audit.sections).filter(([, row]) => row.state === 'FALLBACK_READY').map(([id]) => id);
    if (!same(Object.keys(audit.sections).sort(), ids.sort()) ||
        !same([...audit.fallbackSectionIds].sort(), fallbackIds.sort()))
        issues.push('section-audit-coverage');
}

function checkEditorialProofs(
    copies: ReturnType<typeof allCopies>, plan: EditorialPlan, audit: JournalV2Audit, issues: string[],
    template: ReadonlyMap<string, {short: string; full: string}> | null, promptVersion: string,
) {
    const expectedFallbackRepairs = promptVersion === LEGACY_JOURNAL_PROMPT_VERSION ||
        promptVersion === LEGACY_V25_JOURNAL_PROMPT_VERSION ? 2 : JOURNAL_V2_LIMITS.contentRepairs;
    const aliases = new Map(plan.knowledge.map(entry => [`${entry.genre}:${entry.key}`, entry.alias]));
    const byId = new Map(copies.map(copy => [copy.id, copy]));
    checkSectionAuditCoverage([...byId.keys()], audit, issues);
    for (const section of plan.sections) {
        const copy = byId.get(section.id);
        const version = audit.sections[section.id];
        if (!copy || !version) {
            issues.push('section-audit-coverage');
            continue;
        }
        const draft = validateSectionHard({
            short: copy.short, full: copy.full,
            knowledgeKeys: copy.knowledgeKeys.map(key => aliases.get(`${section.topic}:${key}`)),
        }, section, plan).draft;
        if (!draft || digest(draft) !== version.contentDigest) issues.push(`section-draft:${section.id}`);
        if (version.state === 'FALLBACK_READY') {
            const base = template?.get(section.id);
            if (!isManualSection(section.id) || copy.knowledgeKeys.length || version.repairCount !== expectedFallbackRepairs ||
                template && (!base || copy.short !== base.short || copy.full !== base.full))
                issues.push(`section-fallback:${section.id}`);
        }
    }
    for (const unit of planReviewUnits(plan, planEditorialGroups(plan))) {
        const review = audit.reviews[unit.id];
        if (!review || review.pending) {
            issues.push('section-review-proof');
            continue;
        }
        for (const section of unit.sections) {
            const version = audit.sections[section.id];
            if (version?.state === 'ACCEPTED' && !hasReviewProof(review, {...version, sectionId: section.id}))
                issues.push(`section-review-proof:${section.id}`);
        }
        for (const entry of plan.authoredRationales) {
            const version = audit.rationales[entry.id];
            if (!version) {
                issues.push('rationale-audit-coverage');
                continue;
            }
            const relevant = unit.id === CROSS_GROUP ? entry.kind === 'edition-angle' && version.revision > 0
                : unit.sections.some(section => entry.sectionIds.includes(section.id));
            if (relevant && version.state === 'ACCEPTED' && !hasReviewProof(review, {...version, sectionId: entry.id}))
                issues.push('rationale-review-proof');
        }
    }
}
