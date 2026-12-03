import { isReadableJournal, SharedJournalReadSchema } from '@/shared/journal-read';
import weather from './weather.json';
import editorial from './editorial.json';
import snapshot from './journal-facts.json';

// One fixed Shanghai issue, derived offline from the original November 16
// hourly example with the production photography and journal projections.
const {body, eligibility, ...metadata} = snapshot;
const {target, asOf, evidenceId, timeline, risks, unknowns, sunset} = body;
const journal = SharedJournalReadSchema.parse({
    ...metadata, weather,
    body: {...body, editorial},
    projection: {
        schemaVersion: 'journal-projection-v1', target, asOf, evidenceId, ...timeline, eligibility, risks, unknowns,
        sunset: {state: sunset.state, evaluationRanges: sunset.evaluationRanges, windows: sunset.windows, selection: sunset.selection},
    },
});

if (!isReadableJournal(journal)) throw new Error('Expected a readable Shanghai fixture');
export const shanghaiJournal = journal;
