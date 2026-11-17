import 'server-only';
import { parseLocationId } from '../providers/geocoding/adapter';
import { createGenerationStore } from '../journal/generation/store';
import { registerJournalVisit } from '../journal/places';
import { wakeJournalWorker } from '../journal/runtime/wake';

type NavigationHeaders = Pick<Headers, 'get' | 'has'>;
/** Document navigation is the only SSR visit boundary. RSC/prefetch and the
 * briefing API remain reads, including when a crawler sends no fetch metadata. */
export function isJournalDocumentNavigation(headers: NavigationHeaders): boolean {
  if (['purpose', 'sec-purpose', 'next-router-prefetch', 'next-router-segment-prefetch', 'x-middleware-prefetch'].some(key => headers.has(key)) || headers.get('rsc') === '1') return false;
  return headers.get('sec-fetch-mode') === 'navigate' || headers.get('sec-fetch-dest') === 'document';
}
export function createBriefingNavigationRegistration(deps: {
  visit: (id: string) => Promise<unknown>;
  wake: () => Promise<unknown>;
}) {
  return async (place: unknown, headers: NavigationHeaders): Promise<boolean> => {
    if (!isJournalDocumentNavigation(headers)) return false;
    let id: string;
    try { id = parseLocationId(place); } catch { return false; }
    try { await deps.visit(id); } catch { return false; }
    // Persistent registration succeeded. A missed local wake is still queued
    // for the existing scheduler; hydration must not register that visit twice.
    try { await deps.wake(); } catch { /* Durable queue remains authoritative. */ }
    return true;
  };
}
export const registerBriefingNavigation = createBriefingNavigationRegistration({
  visit: id => registerJournalVisit(createGenerationStore({ now: () => new Date() }), id),
  wake: wakeJournalWorker,
});
