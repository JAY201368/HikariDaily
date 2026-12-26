import 'server-only';
import demoCities from '../../../../scripts/operations/demo-cities.json' with { type: 'json' };
import { readingRange } from '../../../domain/photography/evidence-sampling';
import { scheduledEditionSlot, slotStartMs, type JournalEditionSlot } from '../../../shared/journal-schedule';
import { projectJournalWeather } from '../../briefing-service/weather-view';
import { projectJournalModels } from '../generation/service';
import type { GenerationStore } from '../generation/store';
import { createJournalReader, type JournalReader } from '../reader';
import { shanghaiDay } from '../store/contracts';

type Snapshot = Awaited<ReturnType<JournalReader['read']>>;
type Observation = {
    state: 'complete' | 'partial' | 'data-only' | 'unavailable' | 'unknown';
    reason: string | null;
    weatherAgeMs: number | null;
};

// Age of the oldest non-missing observer forecast still in use today. A MET
// revalidation does not replace its capture clock. Ignore retained past hours.
function weatherAge(read: Snapshot) {
    if (!read.models) return null;
    const now = Date.parse(read.projectedAt);
    let oldest: number | null = null;
    for (const series of read.models.evidence.series) {
        if (series.pointId !== read.models.sunset.input.pointId) continue;
        for (const sample of series.samples) {
            if (sample.value === null) continue;
            const range = readingRange(series, sample);
            if (!range || Date.parse(range.end) <= now) continue;
            const age = now - Date.parse(sample.metCapture?.fetchedAt ?? series.fetchedAt);
            if (age >= 0 && (oldest === null || oldest < age)) oldest = age;
        }
    }
    return oldest;
}

function classify(read: Snapshot, localDate: string, slot: JournalEditionSlot): Observation {
    if (shanghaiDay(new Date(read.projectedAt)) !== localDate || scheduledEditionSlot(read.projectedAt) !== slot)
        return { state: 'unknown', reason: 'slot-changed', weatherAgeMs: null };
    if (!read.body || !read.models)
        return { state: 'unavailable', reason: read.status, weatherAgeMs: null };

    const weatherAgeMs = weatherAge(read);
    const { body, projectedAt } = read;
    const projection = read.projection ?? projectJournalModels(read.models, body.fusion);
    const weather = projectJournalWeather(read.models, { localDate, projectedAt, body, projection });
    if (weather.state === 'unavailable')
        return { state: 'unavailable', reason: 'weather-unavailable', weatherAgeMs };
    if (read.status === 'published' && read.edition?.slot === slot && body.mode === 'ai' && body.editorial?.frontPage) {
        return body.editorial.pendingGenres.length
            ? { state: 'partial', reason: 'pending-chapters', weatherAgeMs }
            : { state: 'complete', reason: null, weatherAgeMs };
    }
    // Do not forward free text from a model, a failed validator or a provider.
    const cause = read.invalidationReasons?.[0];
    const reason = cause && ['source-expired', 'authority-changed', 'authority-revoked-at-read',
        'legacy-content-schema', 'photography-judgment-changed', 'computation-authority-changed'].includes(cause)
        ? cause : cause ? 'editorial-invalid' : read.edition ? 'wrong-slot' : read.status;
    return { state: 'data-only', reason, weatherAgeMs };
}

/** The first publication is historical. The eligible stored head and today's
 * reader projection can both change independently after that first release. */
export async function observeDemoEditions(store: GenerationStore, now: Date, reader = createJournalReader(store)) {
    const localDate = shanghaiDay(now);
    const slot = scheduledEditionSlot(now);
    const cities: (Observation & { placeId: string; firstPublishedAt: string | null })[] = [];
    const readership = { localDate, slot, cities };
    if (!slot) return { readership, missingEligibleEditions: [] };

    const start = slotStartMs(now);
    const { rows } = await store.pool().query<{
        place_id: string; assessed_at: string; published_at: Date; eligible_head: boolean;
    }>(
        `SELECT e.place_id, e.payload #>> '{body,asOf}' AS assessed_at, e.published_at,
                (e.id=d.head_id AND s.enabled AND e.payload #>> '{versions,siteConfig}'=s.version::text) AS eligible_head
         FROM journal_editions e
         JOIN journal_days d ON d.place_id=e.place_id AND d.local_date=e.local_date
         LEFT JOIN site_inference_configs s ON s.id='site'
         WHERE e.place_id=ANY($1::text[]) AND e.local_date=$2 AND e.published_at BETWEEN $3 AND $4
           AND e.payload #>> '{body,mode}'='ai'
           AND e.payload #>> '{body,schemaVersion}'='journal-content-v2'
           AND jsonb_typeof(e.payload #> '{body,editorial,frontPage}')='object'
         ORDER BY e.published_at`, [demoCities, localDate, new Date(start), now]);
    const issued = new Set<string>();
    const first = new Map<string, string>();
    for (const row of rows) {
        // A delayed morning publication must never fill the afternoon slot.
        const assessed = Date.parse(row.assessed_at);
        if (!(assessed >= start && assessed <= now.getTime())) continue;
        if (row.eligible_head) issued.add(row.place_id);
        if (!first.has(row.place_id)) first.set(row.place_id, row.published_at.toISOString());
    }

    // Sequential reads keep full evidence grids for only one city in flight.
    for (const placeId of demoCities) {
        let observation: Observation;
        try {
            const read = await reader.read({ placeId, localDate }, { readOnly: true });
            observation = classify(read, localDate, slot);
        } catch {
            observation = { state: 'unknown', reason: 'probe-failed', weatherAgeMs: null };
        }
        cities.push({ placeId, firstPublishedAt: first.get(placeId) ?? null, ...observation });
    }
    return { readership, missingEligibleEditions: demoCities.filter(id => !issued.has(id)) };
}
