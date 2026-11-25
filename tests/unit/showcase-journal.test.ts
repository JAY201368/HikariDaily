import { expect, it, vi } from 'vitest';
import { showcaseBriefing as briefing, showcaseJournal as journal } from '../../src/content/showcase/journal';
import { BriefingEnvelopeSchema } from '../../src/shared/journal-read';
import { validateUnitHard } from '../../src/server/journal/generation/v3/validate';
import { genres, pageHtml } from '../../src/components/prototype-frontend/adapter';
vi.mock('server-only', () => ({}));

it('binds every Shanghai exhibit to one explicitly synthetic, published V3 snapshot', () => {
  expect(BriefingEnvelopeSchema.safeParse({data: briefing, journal, error: null}).success).toBe(true);
  expect(journal.status).toBe('published');
  expect(journal.location.name).toBe('上海');
  expect(briefing.warnings).toContain('上海 · 人工合成演示数据');
  expect(briefing.sunsetOpportunity.level).toBe(journal.body!.sunset.overall.level);
  expect(journal.body!.sunset.overall.level).toBeNull();
  const articles = journal.body!.editorial!;
  expect(articles.pendingGenres).toEqual([]);
  expect(briefing.summary.headline).toBe(articles.frontPage.headline);
  expect(validateUnitHard('front-page', articles.frontPage, []).ok).toBe(true);
  const html = pageHtml(briefing, 12, null, journal);
  for (const genre of genres) {
    const chapter = articles.chapters[genre]!;
    expect(validateUnitHard(`chapter:${genre}`, chapter, []).ok).toBe(true);
    expect(html).toContain(`data-genre-target="${genre}"`);
    expect(html).toContain(chapter.film.note);
    expect(briefing.advice[genre].film.reason).toBe(chapter.film.note);
  }
  expect(journal.edition?.evidenceId).toBe(journal.body!.evidenceId);
  const temperatures = journal.observer!.series.find(series => series.field === 'temperature')!;
  expect(briefing.hours.map(h => h.weather.temperature.value)).toEqual(temperatures.samples.map(s => s.value));
});
