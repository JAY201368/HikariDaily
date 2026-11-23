import { allCopies, createFoundation, sectionPlan } from '../../../content/journal';
import { PublicJournalContentSchema } from '../../../shared/journal-read';
import type { FusionResult } from '../../../domain/photography/fusion';
import { assertPublicJson, digest } from '../store/contracts';
import { JournalContentSchema, JOURNAL_VALIDATOR_VERSION, type JournalContent, type KnowledgeSelection, type ModelArtifact } from './contracts';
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
    knowledge: KnowledgeSelection[], audit?: JournalV2Audit, projected = false,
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
    const template = projected ? null : new Map(allCopies(baseline).map(copy => [copy.id, copy]));
    try {
        const projected = projectV2Analysis(ai, models, knowledge, fusion.parameters);
        if (!same(ai, projected.analysis) || !same(fusion, ai.fusion)) issues.push('fusion-boundary');
        checkEditorialProofs(copies, projected.editorialPlan, audit, issues, template);
    } catch {
        issues.push('analysis-structure');
    }
    return result();
}

function checkEditorialProofs(
    copies: ReturnType<typeof allCopies>, plan: EditorialPlan, audit: JournalV2Audit, issues: string[],
    template: ReadonlyMap<string, ReturnType<typeof allCopies>[number]> | null,
) {
    const aliases = new Map(plan.knowledge.map(entry => [`${entry.genre}:${entry.key}`, entry.alias]));
    const byId = new Map(copies.map(copy => [copy.id, copy]));
    const fallbackIds = Object.entries(audit.sections).filter(([, row]) => row.state === 'FALLBACK_READY').map(([id]) => id);
    if (!same(Object.keys(audit.sections).sort(), [...byId.keys()].sort()) ||
        !same([...audit.fallbackSectionIds].sort(), fallbackIds.sort()))
        issues.push('section-audit-coverage');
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
            if (!isManualSection(section.id) || copy.knowledgeKeys.length || version.repairCount !== JOURNAL_V2_LIMITS.contentRepairs ||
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
