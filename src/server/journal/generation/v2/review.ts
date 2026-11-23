import { unsafeProse } from './analysis';
import type { JournalV2ItemCheckpoint } from './checkpoint-port';
import {
    REVIEW_FINDING_LIMIT, REVIEW_TEXT_LIMIT, ReviewCategorySchema, ReviewFieldSchema,
    type EditorialPlan, type JournalV2ReviewProgress, type ReviewDiagnostic, type ReviewFinding, type ReviewFormatCause,
} from './contracts';
import { CROSS_GROUP, type EditorialUnit } from './groups';
import { rationaleCheckpoint, rationaleVersion } from './rationales';
import { readModelObject } from './validate';

export type Revision = {sectionId: string; revision: number; contentDigest: string};
export type ReviewField = typeof ReviewFieldSchema.enum[keyof typeof ReviewFieldSchema.enum];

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

type Diagnostic = Omit<ReviewDiagnostic, 'round' | 'attempt'>;
type FindingTextField = NonNullable<Diagnostic['field']>;
type ReviewResponse = {
    valid: ReviewFinding[];
    ignored: Diagnostic[];
    truncated: Diagnostic[];
    failure: (Diagnostic & {cause: ReviewFormatCause}) | null;
};

const FORMAT_CODES: Readonly<Partial<Record<string, ReviewFormatCause>>> = {
    SITE_MODEL_INVALID_JSON: 'invalid-json',
    SITE_MODEL_INVALID_OUTPUT: 'provider-output-invalid',
    SITE_MODEL_OUTPUT_TRUNCATED: 'provider-output-truncated',
    SITE_MODEL_OUTPUT_LIMIT: 'provider-output-limit',
};

function boundedText(input: string) {
    const prefix = input.slice(0, REVIEW_TEXT_LIMIT);
    const last = prefix.charCodeAt(prefix.length - 1);
    return last >= 0xD800 && last <= 0xDBFF ? prefix.slice(0, -1) : prefix;
}

function findingText(value: unknown, field: FindingTextField):
    {text: string; truncated: boolean} | {cause: 'invalid-text' | 'unsafe-text'; field: FindingTextField} {
    if (typeof value !== 'string' || value.trim().length < 4) return {cause: 'invalid-text', field} as const;
    if (unsafeProse(value)) return {cause: 'unsafe-text', field} as const;
    const trimmed = value.trim(), text = boundedText(trimmed);
    if (text !== trimmed && unsafeProse(text)) return {cause: 'unsafe-text', field} as const;
    return {text, truncated: text !== trimmed};
}

function inspectFinding(input: unknown, assigned: ReadonlyMap<string, ReviewField>):
    {finding: ReviewFinding; truncated: FindingTextField[]} | Diagnostic {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) return {cause: 'finding-not-object'} as const;
    const {sectionId, category, field, reason, fixHint} = input as Record<string, unknown>;
    const allowed = typeof sectionId === 'string' ? assigned.get(sectionId) : undefined;
    if (typeof sectionId !== 'string' || !allowed) return {cause: 'unassigned-section'} as const;
    const kind = ReviewCategorySchema.safeParse(category);
    if (!kind.success) return {cause: 'invalid-category'} as const;
    const position = ReviewFieldSchema.safeParse(field);
    if (!position.success) return {cause: 'invalid-field'} as const;
    const normalized = allowed === 'full' && sectionId.startsWith('analysis:') ? 'full' : position.data;
    if (allowed !== 'both' && allowed !== normalized) return {cause: 'invalid-field'} as const;

    const why = findingText(reason, 'reason');
    if ('cause' in why) return why;
    const fix = findingText(fixHint, 'fixHint');
    if ('cause' in fix) return fix;
    const finding: ReviewFinding = {sectionId, field: normalized, category: kind.data, reason: why.text, fixHint: fix.text};
    const truncated: FindingTextField[] = [];
    if (why.truncated) truncated.push('reason');
    if (fix.truncated) truncated.push('fixHint');
    return {finding, truncated};
}

export function readReviewResponse(payload: string | null, assigned: ReadonlyMap<string, ReviewField>, formatCode?: string): ReviewResponse {
    const valid: ReviewFinding[] = [];
    const ignored: Diagnostic[] = [], truncated: Diagnostic[] = [];
    const failed = (cause: ReviewFormatCause, index?: number) =>
        ({valid: [], ignored, truncated, failure: index === undefined ? {cause} : {cause, index}});
    if (payload === null) return failed(formatCode && Object.hasOwn(FORMAT_CODES, formatCode)
        ? FORMAT_CODES[formatCode]! : 'provider-output-invalid');
    let output: ReturnType<typeof readModelObject>;
    try { output = readModelObject(payload); }
    catch { return failed('invalid-json'); }
    if (!output) return failed('invalid-envelope');
    if (output.duplicates.has('findings')) return failed('duplicate-findings');
    if (!Object.hasOwn(output.values, 'findings')) return failed('missing-findings');
    const list = output.values.findings;
    if (!Array.isArray(list)) return failed('findings-not-array');
    for (const [index, value] of list.entries()) {
        const inspected = inspectFinding(value, assigned);
        if ('cause' in inspected) {
            if (ignored.length < REVIEW_FINDING_LIMIT) ignored.push({...inspected, index});
            continue;
        }
        // A usable result must cover every valid finding, including the last one in the envelope.
        if (valid.length === REVIEW_FINDING_LIMIT) return failed('finding-limit', index);
        valid.push(inspected.finding);
        truncated.push(...inspected.truncated.map(field => ({cause: 'text-truncated' as const, index, field})));
    }
    return list.length && !valid.length ? failed('all-findings-invalid') : {valid, ignored, truncated, failure: null};
}
