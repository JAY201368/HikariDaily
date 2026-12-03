import { expect, it, vi } from 'vitest';
import { shanghaiJournal as journal } from '../fixtures/shanghai-journal/journal';
import { JournalReadEnvelopeSchema } from '../../src/shared/journal-read';
import { validateUnitHard } from '../../src/server/journal/generation/v3/validate';
import { genres, pageHtml } from '../../src/components/prototype-frontend/adapter';
vi.mock('server-only', () => ({}));

it('renders every genre from a single synthetic, published Shanghai V3 snapshot', () => {
  expect(JournalReadEnvelopeSchema.safeParse({journal, error: null}).success).toBe(true);
  expect(journal.status).toBe('published');
  expect(journal.location.name).toBe('上海');
  expect(journal.weather.warnings).toContain('上海 · 人工合成演示数据');
  expect(journal.body!.sunset.overall.level).toBeNull();
  const articles = journal.body!.editorial!;
  expect(articles.pendingGenres).toEqual([]);
  expect(validateUnitHard('front-page', articles.frontPage, []).ok).toBe(true);
  const html = pageHtml(journal, 12);
  for (const genre of genres) {
    const chapter = articles.chapters[genre]!;
    expect(validateUnitHard(`chapter:${genre}`, chapter, []).ok).toBe(true);
    expect(html).toContain(`data-genre-target="${genre}"`);
    expect(html).toContain(chapter.film.note);
  }
  expect(journal.edition?.evidenceId).toBe(journal.body!.evidenceId);
  const temperatures = journal.observer!.series.find(series => series.field === 'temperature')!;
  expect(journal.weather.hours.map(h => h.weather.temperature.value)).toEqual(temperatures.samples.map(s => s.value));
});
