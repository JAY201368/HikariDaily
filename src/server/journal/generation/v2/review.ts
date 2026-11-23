import { unsafeProse } from './analysis';
import type { JournalV2ItemCheckpoint } from './checkpoint-port';
import { ReviewFindingSchema, type EditorialPlan, type JournalV2ReviewProgress, type ReviewFinding } from './contracts';
import { CROSS_GROUP, type EditorialUnit } from './groups';
import { rationaleCheckpoint, rationaleVersion } from './rationales';

export type Revision = {sectionId: string; revision: number; contentDigest: string};
export type ReviewField = 'short' | 'full' | 'both';

export function sectionRevision(sectionId: string, item: Pick<JournalV2ItemCheckpoint, 'revision' | 'contentDigest'>): Revision {
    if (item.contentDigest === null) throw new Error('JOURNAL_V2_MISSING_REVISION');
    return {sectionId, revision: item.revision, contentDigest: item.contentDigest};
}

export function sameRevision(a: Revision, b: Revision): boolean {
    return a.sectionId === b.sectionId && a.revision === b.revision && a.contentDigest === b.contentDigest;
}

export function hasReviewProof(progress: JournalV2ReviewProgress, subject: Revision): boolean {
    return progress.rounds.some(round => round.covered.some(row => row.passed && sameRevision(row, subject)));
}

export function reviewRationales(plan: EditorialPlan, unit: EditorialUnit, items: readonly JournalV2ItemCheckpoint[]) {
    const sections = new Set(unit.sections.map(section => section.id));
    return plan.authoredRationales.flatMap(entry => {
        const row = rationaleCheckpoint(items, entry.id);
        const relevant = unit.id === CROSS_GROUP ? entry.kind === 'edition-angle' && (row?.revision ?? 0) > 0 :
            entry.sectionIds.some(id => sections.has(id));
        if (!relevant || row?.state === 'FALLBACK_READY') return [];
        return [{...rationaleVersion(entry, row), entry}];
    });
}

export function fieldForSection(unit: EditorialUnit, sectionId: string): ReviewField {
    return unit.id === CROSS_GROUP && sectionId.endsWith(':advice') ? 'short' : 'both';
}

export function readReviewFindings(input: unknown, assigned: ReadonlyMap<string, ReviewField>) {
    if (typeof input !== 'object' || input === null || Array.isArray(input) ||
        Object.keys(input).length !== 1 || !Object.hasOwn(input, 'findings') || !Array.isArray((input as {findings: unknown}).findings)) return null;
    const list = (input as {findings: unknown[]}).findings;
    const valid: ReviewFinding[] = [];
    const ignored: number[] = [];
    for (const [index, value] of list.entries()) {
        const parsed = ReviewFindingSchema.safeParse(value);
        const allowed = parsed.success ? assigned.get(parsed.data.sectionId) : undefined;
        if (parsed.success && allowed && (allowed === 'both' || parsed.data.field === allowed) &&
            parsed.data.reason.trim().length >= 4 && parsed.data.fixHint.trim().length >= 4 &&
            !unsafeProse(parsed.data.reason) && !unsafeProse(parsed.data.fixHint)) {
            // Failing closed avoids releasing a section whose otherwise valid finding exceeded the envelope.
            if (valid.length === 30) return {valid, ignored, usable: false};
            valid.push(parsed.data);
        } else if (ignored.length < 30) ignored.push(index);
    }
    return {valid, ignored, usable: list.length === 0 || valid.length > 0};
}
