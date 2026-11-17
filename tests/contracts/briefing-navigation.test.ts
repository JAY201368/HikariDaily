import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { createBriefingNavigationRegistration, isJournalDocumentNavigation } from '../../src/server/briefing-service/navigation';

const place = 'geonames:1792947';
describe('real SSR document visits', () => {
  it.each([{ 'sec-fetch-mode': 'navigate' }, { 'sec-fetch-dest': 'document' }, { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }] as Record<string, string>[])('registers a real document navigation %j', async values => {
    const visit = vi.fn(async () => {}), wake = vi.fn(async () => {});
    expect(await createBriefingNavigationRegistration({ visit, wake })(place, new Headers(values))).toBe(true);
    expect(visit).toHaveBeenCalledExactlyOnceWith(place); expect(wake).toHaveBeenCalledOnce();
  });
  it.each(['purpose', 'sec-purpose', 'next-router-prefetch', 'next-router-segment-prefetch', 'x-middleware-prefetch', 'rsc'])('excludes %s speculation even when document headers are present', async key => {
    const visit = vi.fn(), wake = vi.fn();
    expect(await createBriefingNavigationRegistration({ visit, wake })(place, new Headers({ 'sec-fetch-mode': 'navigate', [key]: key === 'rsc' ? '1' : 'prefetch' }))).toBe(false);
    expect(visit).not.toHaveBeenCalled(); expect(wake).not.toHaveBeenCalled();
  });
  it('does not count API fetches, unclassified requests or invalid locations as visits', async () => {
    const visit = vi.fn(), wake = vi.fn(), register = createBriefingNavigationRegistration({ visit, wake });
    expect(await register(place, new Headers())).toBe(false);
    expect(await register(place, new Headers({ 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' }))).toBe(false);
    expect(await register('invalid', new Headers({ 'sec-fetch-mode': 'navigate' }))).toBe(false);
    expect(isJournalDocumentNavigation(new Headers())).toBe(false); expect(visit).not.toHaveBeenCalled(); expect(wake).not.toHaveBeenCalled();
  });
  it('allows hydration to retry registration failure, while a wake failure does not duplicate a durable visit', async () => {
    expect(await createBriefingNavigationRegistration({ visit: async () => { throw Error('storage'); }, wake: vi.fn() })(place, new Headers({ 'sec-fetch-mode': 'navigate' }))).toBe(false);
    expect(await createBriefingNavigationRegistration({ visit: async () => {}, wake: async () => { throw Error('wake'); } })(place, new Headers({ 'sec-fetch-mode': 'navigate' }))).toBe(true);
  });
});
