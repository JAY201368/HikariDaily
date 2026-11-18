import type { QuantityUnitGuidance } from './quantity-contracts';
import type { GenerationExecution } from './service';
import { factsFor, sectionPlan } from '../../../content/journal';
import type { SupportIndex } from './evidence';
const transform = (value: unknown, mapping: Map<string, string>): unknown => {
    if (typeof value === 'string') return mapping.get(value) ?? value;
    if (Array.isArray(value)) return value.map(item => transform(item, mapping));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, transform(item, mapping)]));
    return value;
};
/** Replay only against the mapping saved with that exact prompt. In particular,
 * sN support groups remain opaque, even when a group contains a single series. */
export function decodePromptAliases(value: unknown, supportIndex: SupportIndex): unknown {
    return transform(value, new Map(Object.entries(supportIndex).flatMap(([alias, ids]) => /^(?:o|e|w|f|k|p)\d+$/u.test(alias) && ids.length === 1 ? [[alias, ids[0]]] : [])));
}
/** Model-facing IDs are small; the audit retains a complete inverse mapping.
 * Source support groups (sN) remain groups and are never expanded into strings. */
export function promptAliases(execution: GenerationExecution) {
    const forward = new Map<string, string>();
    const reverse = new Map<string, string>();
    const register = (original: string, alias: string) => {
        if (original.length < 20)
            return;
        if (forward.has(original))
            return;
        forward.set(original, alias);
        reverse.set(alias, original);
        execution.supportIndex[alias] = [original];
    };
    execution.models.photography.opportunities.forEach((o, i) => register(o.id, `o${i}`));
    execution.models.evidence.series.forEach((series, i) => register(series.id, `e${i}`));
    execution.models.photography.windows.forEach((w, i) => register(w.id, `w${i}`));
    factsFor(execution.models).forEach((fact, i) => register(fact.id, `f${i}`));
    execution.knowledge.forEach((entry, i) => register(entry.key, `k${i}`));
    execution.models.sunset.sequence.forEach((frame, i) => register(frame.id, `p${i}`));
    const known = new Set([
        ...forward.keys(), ...forward.values(), ...Object.keys(execution.supportIndex),
        ...factsFor(execution.models).map(fact => fact.id), ...sectionPlan(execution.models).map(section => section.id)
    ]);
    return {
        encode: (value: unknown) => transform(value, forward), decode: (value: unknown) => transform(value, reverse),
        id: (value: string) => forward.get(value) ?? value,
        /** Only controlled issue paths are encoded, never substrings in prose.
         * Audit issues retain their original semantic IDs. Unknown references
         * stay unresolved rather than being guessed into a valid input alias. */
        correction: (issues: string[], unitIssue?: {issue: string; guidance: QuantityUnitGuidance}) => issues.map(issue => {
            const separator = issue.indexOf(':');
            const code = separator < 0 ? issue : issue.slice(0, separator);
            const parts = separator < 0 ? [] : issue.slice(separator + 1).split('/');
            let resolved = true;
            const location = parts.map(part => {
                if (known.has(part)) return forward.get(part) ?? part;
                if (/^(?:sunset(?:\.(?:reason|physicalLevel|knowledgeKeys))?|factors\[\d+\]|reason(?:\[\d+\])?|quantities\[\d+\]|ref|display|expected=\d+,received=\d+)$/u.test(part)) return part;
                // Editorial checks append :short/:full to an actual section ID.
                const variant = part.match(/^(.*):(short|full)$/u);
                if (variant && known.has(variant[1])) return part;
                resolved = false;
                return 'unresolved';
            });
            return {code: /^[a-z][a-z0-9-]*$/u.test(code) ? code : 'invalid-issue', location, resolved, ...(code === 'quantity-unit' && resolved && unitIssue?.issue === issue ? unitIssue.guidance : {})};
        })
    };
}
