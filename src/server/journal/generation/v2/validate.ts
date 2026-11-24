import { allCopies, applyEditorial, sectionPlan } from '../../../../content/journal';
import { PublicJournalContentSchema } from '../../../../shared/journal-read';
import { assertPublicJson, digest } from '../../store/contracts';
import { JournalContentSchema, type JournalContent, type KnowledgeSelection, type ModelArtifact } from '../contracts';
import { unsafeProse } from './analysis';
import type { JournalV2Checkpoint, JournalV2CheckpointIssue } from './checkpoint-port';
import { JournalV2AuditSchema, JOURNAL_V2_LIMITS, JOURNAL_V2_PROTOCOL, SectionDraftSchema,
    type EditorialPlan, type EditorialSectionPlan, type JournalV2Audit, type SectionDraft } from './contracts';
import { isManualSection, planEditorialGroups, planReviewUnits } from './groups';
import { sectionRevision, hasReviewProof, reviewRationales } from './review';
import { projectDisplayRationales } from './rationales';

export function checkpointIssue(code: string, fieldPath: (string | number)[] = []): JournalV2CheckpointIssue {
    return {code, fieldPath, finding: null};
}

type DraftCheck = {draft: SectionDraft; issues: []} | {draft: null; issues: JournalV2CheckpointIssue[]};
const sectionShapeCodes: Readonly<Record<string, string>> = {
    unrecognized_keys: 'UNAUTHORIZED_FIELD',
    too_big: 'SECTION_TOO_LONG',
    too_small: 'SECTION_TOO_SHORT',
};

export function validateSectionHard(input: unknown, section: EditorialSectionPlan, plan: Pick<EditorialPlan, 'knowledge'>): DraftCheck {
    const parsed = SectionDraftSchema.safeParse(input);
    if (!parsed.success) return {draft: null, issues: parsed.error.issues.map(issue =>
        checkpointIssue(sectionShapeCodes[issue.code] ?? 'SECTION_SHAPE',
            issue.path.map(part => typeof part === 'number' ? part : String(part))))};
    const draft = parsed.data;
    const issues = (['short', 'full'] as const).flatMap(field => {
        const text = draft[field];
        if (text.trim().length < SectionDraftSchema.shape[field].minLength!) return [checkpointIssue('SECTION_LENGTH', [field])];
        return unsafeProse(text) ? [checkpointIssue('UNSAFE_TEXT', [field])] : [];
    });
    const scoped = new Set(section.knowledgeKeys);
    const authoritative = new Set(plan.knowledge.filter(entry => entry.genre === section.topic).map(entry => entry.alias));
    if (new Set(draft.knowledgeKeys).size !== draft.knowledgeKeys.length ||
        draft.knowledgeKeys.some(key => !scoped.has(key) || !authoritative.has(key)))
        issues.push(checkpointIssue('KNOWLEDGE_SCOPE', ['knowledgeKeys']));
    if (issues.length) return {draft: null, issues};
    return {draft, issues: []};
}

/** Parse model JSON without letting duplicate write keys silently win. */
export function decodeModelJson(payload: string) {
    const fence = /^\s*\x60{3}(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n\x60{3}[ \t]*\s*$/i.exec(payload);
    const source = fence?.[1] ?? payload;
    const value: unknown = JSON.parse(source);
    return {source, value};
}

export function readModelObject(payload: string) {
    const {source, value} = decodeModelJson(payload);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;

    const keys = new Set<string>();
    const fields = new Set<string>();
    const duplicates = new Set<string>();
    let section = '';
    let depth = 0;
    for (const token of source.matchAll(/"(?:\\[\s\S]|[^"\\])*"|[{}\[\]:]/gu)) {
        const text = token[0];
        if (text === '{' || text === '[') depth++;
        if (text === '}' || text === ']') depth--;
        if (depth > 2 || !text.startsWith('"') || !/^\s*:/u.test(source.slice(token.index + text.length))) continue;
        const key: string = JSON.parse(text);
        if (depth === 1) {
            section = key;
            fields.clear();
            if (keys.has(key)) duplicates.add(key);
            keys.add(key);
        } else if (depth === 2) {
            if (fields.has(key)) duplicates.add(section);
            fields.add(key);
        }
    }
    return {values: value as Record<string, unknown>, duplicates};
}

export class JournalV2EngineError extends Error {
    constructor(readonly code: string, readonly sectionIds: readonly string[] = [], options?: ErrorOptions) {
        super(code, options);
        this.name = 'JournalV2EngineError';
    }
}

export function sectionKey(id: string): `section:${string}` {
    return `section:${id}`;
}

export function assembleJournalV2(
    checkpoint: JournalV2Checkpoint, models: ModelArtifact, knowledge: readonly KnowledgeSelection[],
    foundation: JournalContent,
) {
    const {run, items} = checkpoint;
    const frozen = run.progress.frozenAnalysis;
    if (!frozen) throw new JournalV2EngineError('JOURNAL_V2_MISSING_ANALYSIS');
    const {editorialPlan: plan} = frozen;
    if (digest(sectionPlan(models)) !== digest(plan.sections.map(({id, factIds}) => ({id, factIds}))))
        throw new JournalV2EngineError('JOURNAL_V2_SECTION_COVERAGE');
    const itemMap = new Map(items.map(item => [item.itemKey, item]));
    const groups = planEditorialGroups(plan);
    const reviews: JournalV2Audit['reviews'] = {};
    const sections: JournalV2Audit['sections'] = {};
    const fallbackSectionIds: string[] = [];

    for (const unit of planReviewUnits(plan, groups)) {
        const review = itemMap.get(`review:${unit.id}`);
        if (review?.kind !== 'review' || review.payload.pending || review.state !== 'ACCEPTED')
            throw new JournalV2EngineError('JOURNAL_V2_MISSING_REVIEW', [unit.id]);
        reviews[unit.id] = review.payload;
        if (reviewRationales(plan, unit, items).some(({subject}) => !hasReviewProof(review.payload, subject)))
            throw new JournalV2EngineError('JOURNAL_V2_MISSING_RATIONALE_PROOF', [unit.id]);
        for (const section of unit.sections) {
            const item = itemMap.get(sectionKey(section.id));
            if (item?.kind !== 'section' || !item.contentDigest) throw new JournalV2EngineError('JOURNAL_V2_MISSING_SECTION', [section.id]);
            if (item.state === 'FALLBACK_READY' && isManualSection(section.id) && section.fallbackAllowed) continue;
            if (item.state !== 'ACCEPTED' || !hasReviewProof(review.payload, sectionRevision(section.id, item)))
                throw new JournalV2EngineError('JOURNAL_V2_MISSING_FINAL_PROOF', [section.id]);
        }
    }

    const byAlias = new Map(plan.knowledge.map(entry => [entry.alias, entry]));
    const authority = new Set(knowledge.map(entry => `${entry.genre}:${entry.key}`));
    const facts = new Set(foundation.facts.map(fact => fact.id));
    const copies = plan.sections.map(section => {
        const item = itemMap.get(sectionKey(section.id))!;
        if (item.kind !== 'section' || !item.payload || !item.contentDigest || item.state !== 'ACCEPTED' && item.state !== 'FALLBACK_READY')
            throw new JournalV2EngineError('JOURNAL_V2_MISSING_SECTION', [section.id]);
        const check = validateSectionHard(item.payload, section, plan);
        if (!check.draft || digest(check.draft) !== item.contentDigest || section.factIds.some(id => !facts.has(id)))
            throw new JournalV2EngineError('JOURNAL_V2_INVALID_FINAL_DRAFT', [section.id]);
        if (item.state === 'FALLBACK_READY') fallbackSectionIds.push(section.id);
        sections[section.id] = {revision: item.revision, state: item.state, contentDigest: item.contentDigest, repairCount: item.repairCount};
        return {
            id: section.id, short: check.draft.short, full: check.draft.full, factIds: section.factIds,
            knowledgeKeys: check.draft.knowledgeKeys.map(alias => {
                const entry = byAlias.get(alias)!;
                if (!authority.has(`${entry.genre}:${entry.key}`)) throw new JournalV2EngineError('JOURNAL_V2_KNOWLEDGE_AUTHORITY', [section.id]);
                return entry.key;
            }),
        };
    });
    if (fallbackSectionIds.length > JOURNAL_V2_LIMITS.fallbackSections ||
        digest([...fallbackSectionIds].sort()) !== digest([...run.progress.fallbackSectionIds].sort()))
        throw new JournalV2EngineError('JOURNAL_V2_FALLBACK_ACCOUNTING');
    if (digest(allCopies(foundation).map(copy => copy.id)) !== digest(copies.map(copy => copy.id)))
        throw new JournalV2EngineError('JOURNAL_V2_SECTION_COVERAGE');

    const {analysis, rationales} = projectDisplayRationales(frozen.analysis, plan, models, items);
    // The foundation's structural selection has already been projected. Reattach exact
    // reviewed reasons because the foundation's public-source cleaner also touches fusion text.
    const body = applyEditorial({...foundation, fusion: analysis.fusion}, copies);
    assertPublicJson(body);
    JournalContentSchema.parse(body);
    PublicJournalContentSchema.parse(body);
    const audit = JournalV2AuditSchema.parse({
        schemaVersion: 'journal-v2-audit-v1', protocolVersion: JOURNAL_V2_PROTOCOL,
        runId: run.runId, deadlineAt: run.deadlineAt, briefDigest: frozen.briefDigest, stablePrefixDigest: frozen.stablePrefixDigest,
        usage: run.progress.usage, technicalRetriesUsed: run.progress.technicalRetriesUsed,
        fallbackSectionIds, reviews, sections, rationales,
    });
    return {body, audit, analysis};
}
