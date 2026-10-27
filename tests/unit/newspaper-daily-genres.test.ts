import { describe, expect, it } from "vitest";
import { dailyGenreLine, rangeText } from "../../src/content/interpret/genres";
import { newspaperHtml } from "../../src/components/prototype-frontend/adapter";
import { createScoredSlices, mergeScoredWindows } from "../../src/domain/photography/windows";
import { at, sceneBriefing, setAll } from "../fixtures/interpret-helpers";
import { photoDay, photoLocation, photoSolar } from "../fixtures/photography-synthetic";

const genres = ["landscape", "portrait", "street"] as const;
const daily = (b: ReturnType<typeof sceneBriefing>, genre: typeof genres[number]) =>
  dailyGenreLine(genre, b.advice[genre], b.hours, b.interpretation.hours, b.solar, b.location);
const section = (html: string) => html.split('<dl class="genre-summary">')[1].split('</dl>')[0];

describe("newspaper full-day best shooting times", () => {
  it.each(genres)("selects the highest-scoring %s slot across the whole day", genre => {
    const b = sceneBriefing(at(12));
    const ranked = mergeScoredWindows(createScoredSlices(photoDay(at(12)), photoSolar, photoLocation, genre, at(12)), at(12))
      .filter(w => w.eligible && w.components.D > 0 && Date.parse(w.end) - Date.parse(w.start) >= 15 * 60000)
      .sort((a, b) => b.score - a.score || Date.parse(a.start) - Date.parse(b.start));
    expect(daily(b, genre).when).toBe(rangeText(ranked[0]));
    expect(section(newspaperHtml(b))).toContain(daily(b, genre).when);
  });

  it("keeps full boundaries while current time crosses and passes the best slot", () => {
    const morning = sceneBriefing(at(5));
    for (const genre of genres) {
      const first = daily(morning, genre);
      for (const now of [at(6), at(12), at(21)]) {
        const b = sceneBriefing(now);
        expect(daily(b, genre)).toMatchObject({ when: first.when, line: first.line });
        expect(section(newspaperHtml(b))).not.toMatch(/现在到|今天已过|当前是夜间/);
      }
    }
  });

  it("prefers better afternoon conditions over an earlier usable slot", () => {
    const b = sceneBriefing(at(9), day => {
      setAll(day, { cloudTotal: 95 }, [5, 6, 7, 8, 9, 10, 11]);
    });
    const result = daily(b, "landscape");
    expect(Number(result.when.slice(0, 2))).toBeGreaterThanOrEqual(12);
    expect(result.line).not.toContain("柔光");
  });

  it("does not invent a best slot when forecasts are missing or outdoor conditions are unsafe", () => {
    for (const values of [{ cloudTotal: null }, { weatherCode: 95, precipitation: 6, windGust: 18 }]) {
      const b = sceneBriefing(at(12), day => setAll(day, values));
      for (const genre of genres) expect(daily(b, genre).status).toBe("none");
      expect(section(newspaperHtml(b))).not.toMatch(/\d{2}:\d{2}/);
    }
  });
});
