import { describe, expect, it, vi } from 'vitest';
import {
  formatTimelineReadout,
  headlineEditionKey,
  hourFromTrackRatio,
  recordHeadlinePress,
} from '../../src/components/daily-journal/interactions/paper-print';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => { values.set(key, value); }),
  };
}

describe('headline ink press', () => {
  it('deduplicates a location, date and edition and records a data-only upgrade separately', () => {
    const storage = memoryStorage();
    const issue = { location: { id: 'hangzhou' }, localDate: '2026-12-10' };
    const dataOnly = headlineEditionKey({ ...issue, edition: null });
    const published = headlineEditionKey({ ...issue, edition: { id: 'morning-1' } });
    expect(dataOnly).toBe('hangzhou|2026-12-10|data-only');
    expect(published).toBe('hangzhou|2026-12-10|morning-1');
    expect(recordHeadlinePress(dataOnly, () => storage)).toBe(true);
    expect(recordHeadlinePress(dataOnly, () => storage)).toBe(false);
    expect(recordHeadlinePress(published, () => storage)).toBe(true);
    expect(recordHeadlinePress(published, () => storage)).toBe(false);
    expect(storage.setItem).toHaveBeenCalledTimes(2);
    expect(storage.getItem('hikari.pressed')).toBe(JSON.stringify([dataOnly, published]));
  });

  it('retains the latest 20 presses in order', () => {
    const storage = memoryStorage();
    const editions = Array.from({ length: 23 }, (_, index) => `place|2026-12-10|${index}`);
    for (const key of editions) expect(recordHeadlinePress(key, () => storage)).toBe(true);
    expect(storage.getItem('hikari.pressed')).toBe(JSON.stringify(editions.slice(-20)));
    expect(recordHeadlinePress(editions[0], () => storage)).toBe(true);
    expect(storage.getItem('hikari.pressed')).toBe(JSON.stringify([...editions.slice(-19), editions[0]]));
  });

  it('recovers malformed history and handles unavailable storage', () => {
    const storage = memoryStorage();
    storage.setItem('hikari.pressed', '{');
    expect(recordHeadlinePress('edition', () => storage)).toBe(true);
    expect(storage.getItem('hikari.pressed')).toBe('["edition"]');
    expect(recordHeadlinePress('edition', () => { throw new Error('Access denied'); })).toBe(false);
    const fullStorage = { ...storage, setItem() { throw new Error('Quota exceeded'); } };
    expect(recordHeadlinePress('next-edition', () => fullStorage)).toBe(false);
  });
});

describe('timeline track', () => {
  it.each([[-1, 0], [0, 0], [0.5, 12], [0.999, 23], [1, 23], [2, 23]])(
    'maps full-day ratio %s to hour %s', (ratio, hour) => {
      expect(hourFromTrackRatio(ratio)).toBe(hour);
    },
  );

  it('projects the active mobile range, including partial hours', () => {
    expect(hourFromTrackRatio(0, 66.6667, 100)).toBe(16);
    expect(hourFromTrackRatio(0.5, 66.6667, 100)).toBe(20);
    expect(hourFromTrackRatio(1, 66.6667, 100)).toBe(23);
    expect(hourFromTrackRatio(0.5, 27.5, 70)).toBe(11);
    expect(hourFromTrackRatio(0.5, 0, 27.5)).toBe(3);
  });

  it('formats the hour and uses the supplied interpretation labels', () => {
    expect(formatTimelineReadout(4, {
      light: { label: '蓝调' }, sky: { label: '晴' }, rain: { label: '不明' },
    })).toBe('04:00 · 蓝调 · 晴 · 不明');
  });
});
