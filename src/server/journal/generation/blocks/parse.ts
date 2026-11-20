import { createHash } from 'node:crypto';
import { SITE_MODEL_BUDGET } from '../../model/config';
import type { BatchEnvelope } from './context';
import type { BlockKey } from './manifest';
import type { BlockIssue } from './wire';

type Duplicate = {key: string; path: (string | number)[]};
type Decoded = {value: Record<string, unknown>; duplicates: Duplicate[]; rawDigest: string};

/** The JSON grammar is checked once by JSON.parse. Scan its tokens to retain
 * duplicate-key evidence lost by JSON.parse, including escaped spellings. */
function duplicateKeys(source: string) {
    const tokens = source.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]:,]|[^\s{}\[\]:,"]+/gu);
    type Frame = {path: Duplicate['path']; keys: Set<string> | null; next: string | number | null};
    const stack: Frame[] = [];
    const duplicates: Duplicate[] = [];
    const seen = new Set<string>();
    for (const [token] of tokens) {
        const parent = stack.at(-1);
        if (token === '}' || token === ']') {
            stack.pop();
        } else if (token === ',') {
            if (parent) parent.next = typeof parent.next === 'number' ? parent.next + 1 : null;
        } else if (token === '{' || token === '[') {
            if (stack.length >= 64) throw new Error('json-depth');
            stack.push({path: parent?.next == null ? [] : [...parent.path, parent.next],
                keys: token === '{' ? new Set() : null, next: token === '[' ? 0 : null});
        } else if (token.startsWith('"') && parent?.keys && parent.next === null) {
            const key: string = JSON.parse(token);
            const path = [...parent.path, key];
            const rootKey = String(path[0]);
            if (parent.keys.has(key) && !seen.has(rootKey)) {
                duplicates.push({key: rootKey, path});
                seen.add(rootKey);
            }
            parent.keys.add(key);
            parent.next = key;
        }
    }
    return duplicates;
}

export function decodeJournalObject(text: string): {decoded: Decoded; issue?: never} | {decoded?: never; issue: BlockIssue} {
    if (Buffer.byteLength(text) > SITE_MODEL_BUDGET.outputBytes) return {issue: {code: 'response-byte-limit', fieldPath: []}};
    const rawDigest = createHash('sha256').update(text).digest('hex');
    let source = text.trim();
    const fence = /^```(?:json)?[ \t]*\r?\n([\s\S]*)\r?\n```$/iu.exec(source);
    if (fence) source = fence[1].trim();
    try {
        const value: unknown = JSON.parse(source);
        if (!value || typeof value !== 'object' || Array.isArray(value)) return {issue: {code: 'json-envelope-object', fieldPath: []}};
        const duplicates = duplicateKeys(source);
        return {decoded: {value: value as Decoded['value'], duplicates, rawDigest}};
    } catch (error) {
        return {issue: {code: error instanceof Error && error.message === 'json-depth' ? 'json-depth' : 'invalid-json', fieldPath: []}};
    }
}

type ParsedSlot = {blockKey: BlockKey; wireKey: string} & (
    {state: 'parsed'; wire: unknown} | {state: 'parse-failed'; issues: BlockIssue[]}
);
export type ParsedBatch = {rawDigest: string; envelopeIssues: BlockIssue[]; slots: ParsedSlot[]};

/** Syntax loss belongs to the dispatch. Structurally isolated bad values belong
 * to their slots. Extra keys cannot acquire write permission. */
export function parseBatchDraft(text: string, envelope: BatchEnvelope): ParsedBatch {
    if (envelope.planningOnly) throw new Error('batch-planning-only');
    const grants = envelope.slots.map(slot => slot.grant);
    const failed = (issues: BlockIssue[], rawDigest: string): ParsedBatch => ({
        rawDigest, envelopeIssues: issues,
        slots: grants.map(({blockKey, wireKey}) => ({blockKey, wireKey, state: 'parse-failed', issues})),
    });
    const {decoded, issue} = decodeJournalObject(text);
    if (!decoded) return failed([issue], createHash('sha256').update(text).digest('hex'));
    const {value, duplicates, rawDigest} = decoded;
    const allowed = new Set(grants.map(grant => grant.wireKey));
    const unexpected = Object.keys(value).filter(key => !allowed.has(key));
    const envelopeIssues: BlockIssue[] = unexpected.map(key => ({code: 'unexpected-write-key', fieldPath: [key.slice(0, 120)]}));
    if (envelope.operation === 'repair' && unexpected.length) return failed(envelopeIssues, rawDigest);
    return {rawDigest, envelopeIssues, slots: grants.map(({blockKey, wireKey}) => {
        const duplicate = duplicates.find(item => item.key === wireKey);
        const issues: BlockIssue[] = duplicate ? [{code: 'duplicate-json-key', fieldPath: duplicate.path
            .slice(1, 13).map(part => typeof part === 'string' ? part.slice(0, 120) : part)}]
            : Object.hasOwn(value, wireKey) ? [] : [{code: 'missing-write-key', fieldPath: []}];
        if (issues.length) return {blockKey, wireKey, state: 'parse-failed', issues};
        return {blockKey, wireKey, state: 'parsed', wire: value[wireKey]};
    })};
}
