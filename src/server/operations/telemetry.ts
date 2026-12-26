// Request-local counters are discarded at the end of the read. Never log the
// input, the response body, free-form errors or a visitor's arbitrary location.
import { AsyncLocalStorage } from 'node:async_hooks';
import demoCities from '../../../scripts/operations/demo-cities.json' with { type: 'json' };
import { shanghaiDate } from '../../domain/time';
import { scheduledEditionSlot } from '../../shared/journal-schedule';

type Metrics = {
    lookupMs: number; readMs: number; serializeMs: number;
    cacheHits: number; cacheReads: number;
};
const current = new AsyncLocalStorage<Metrics>();
const enabled = () => process.env.HIKARI_PUBLIC_DEMO === '1' || process.env.HIKARI_JOURNAL_METRICS === '1';
function context(place: unknown, at: Date) {
    return {
        at: at.toISOString(), placeId: typeof place === 'string' && demoCities.includes(place) ? place : null,
        localDate: shanghaiDate(at.getTime()), slot: scheduledEditionSlot(at),
    };
}
export function recordCacheLookup(hit: boolean) {
    const metrics = current.getStore();
    if (metrics) {
        metrics.cacheReads++;
        if (hit) metrics.cacheHits++;
    }
}
export async function timedRead<T>(field: 'lookupMs' | 'readMs', work: () => Promise<T>) {
    const metrics = current.getStore();
    if (!metrics) return work();
    const start = performance.now();
    try { return await work(); }
    finally { metrics[field] += performance.now() - start; }
}
export function serializeBriefing(work: () => Response) {
    const metrics = current.getStore();
    if (!metrics) return work();
    const start = performance.now();
    try { return work(); }
    finally { metrics.serializeMs += performance.now() - start; }
}

export async function observeBriefing<T extends {status: number}>(
    surface: 'api' | 'ssr', place: unknown, work: () => Promise<T>,
) {
    if (!enabled()) return work();
    const metrics: Metrics = {lookupMs: 0, readMs: 0, serializeMs: 0, cacheHits: 0, cacheReads: 0};
    const start = performance.now();
    const at = new Date();
    let status = 500;
    try {
        const result = await current.run(metrics, work);
        status = result.status;
        return result;
    } finally {
        const durationMs = performance.now() - start;
        console.info(JSON.stringify({event: 'journal-read', ...context(place, at), surface, status, ...metrics, durationMs}));
    }
}

export function observeModelStep(placeId: string, jobId: string, purpose: string, succeeded: boolean, durationMs: number | null) {
    if (enabled()) console.info(JSON.stringify({
        event: 'journal-model-step', ...context(placeId, new Date()), jobId, purpose, succeeded, durationMs,
    }));
}
