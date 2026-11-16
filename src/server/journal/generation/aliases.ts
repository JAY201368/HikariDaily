import type { GenerationExecution } from './service';
import { factsFor } from '../../../content/journal';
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
    const transform = (value: unknown, mapping: Map<string, string>): unknown => {
        if (typeof value === 'string')
            return mapping.get(value) ?? value;
        if (Array.isArray(value))
            return value.map(item => transform(item, mapping));
        if (value && typeof value === 'object')
            return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, transform(item, mapping)]));
        return value;
    };
    return {
        encode: (value: unknown) => transform(value, forward), decode: (value: unknown) => transform(value, reverse)
    };
}
