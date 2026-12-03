import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AIR_UNITS, createMetricSchema, InstantSchema, NumberMetricSchema, OpportunitySchema,
  SourceSchema, WEATHER_UNITS, WeatherMetricNameSchema } from "../../src/domain/schemas";
import { SharedJournalReadSchema } from "../../src/shared/journal-read";
import { shanghaiJournal } from "../fixtures/shanghai-journal/journal";
import { missingMetric, syntheticSource, unknownOpportunity } from "../fixtures/domain-synthetic";

describe("complete public domain contract", () => {
  it("accepts a full synthetic shared journal and preserves the weather units", () => {
    expect(shanghaiJournal.weather.warnings.join("")).toContain("人工合成");
    expect(SharedJournalReadSchema.parse(shanghaiJournal)).toEqual(shanghaiJournal);
    expect(Object.keys(WEATHER_UNITS)).toEqual(WeatherMetricNameSchema.options);
    expect(AIR_UNITS).toEqual({ pm25: "μg/m³", pm10: "μg/m³", referenceAqi: "US_EPA" });
  });
  it("enforces missing iff null, preserves zero and notes/alternatives for stale conflicts", () => {
    expect(NumberMetricSchema.parse(missingMetric()).value).toBeNull();
    expect(NumberMetricSchema.parse({ ...missingMetric(), value: 0, state: "ok" }).value).toBe(0);
    for (const state of ["ok", "stale", "conflict"]) expect(NumberMetricSchema.safeParse({ ...missingMetric(), state }).success).toBe(false);
    expect(NumberMetricSchema.safeParse({ ...missingMetric(), value: 0 }).success).toBe(false);
    expect(NumberMetricSchema.safeParse({ ...missingMetric(), value: NaN, state: "ok" }).success).toBe(false);
    const metric = { value: 12, state: "stale", sourceIds: ["a"], notes: ["旧数据", "与b分歧"],
      alternatives: [{ sourceId: "b", value: 20 }] };
    expect(NumberMetricSchema.parse(metric)).toEqual(metric);
    expect(createMetricSchema(z.string()).parse({ ...metric, value: "cloudy", alternatives: [] }).value).toBe("cloudy");
  });
  it.each(["2026-10-22T12:00:00", "2026-02-30T00:00:00Z", "2026-10-22", "not ISO"])("rejects invalid absolute ISO: %s", (value) => {
    expect(InstantSchema.safeParse(value).success).toBe(false);
  });
  it("accepts Z and offset instants and retains unknown source metadata as null", () => {
    expect(InstantSchema.parse("2026-10-22T04:00:00Z")).toContain("Z");
    const source = syntheticSource;
    expect(SourceSchema.parse(source).issuedAt).toBeNull();
    expect(SourceSchema.safeParse({ ...source, validFrom: "2026-10-23T00:00:00Z", validTo: "2026-10-22T00:00:00Z" }).success).toBe(false);
    expect(SourceSchema.safeParse({ ...source, attributionUrl: "javascript:alert(1)" }).success).toBe(false);
  });
  it.each([23, 25])("rejects %i hours", (count) => {
    const journal = structuredClone(shanghaiJournal);
    journal.weather.hours = Array.from({ length: count }, (_, index) => journal.weather.hours[index % 24]);
    expect(SharedJournalReadSchema.safeParse(journal).success).toBe(false);
  });
  it("rejects duplicate, skipped, wrong-date, partial-hour and reversed slots", () => {
    for (const mutate of [
      (j: typeof shanghaiJournal) => { j.weather.hours[1] = j.weather.hours[0]; },
      (j: typeof shanghaiJournal) => { j.localDate = "2026-10-23"; },
      (j: typeof shanghaiJournal) => { j.weather.hours[0].end = j.weather.hours[0].start; },
      (j: typeof shanghaiJournal) => { j.weather.hours[0].start = j.weather.hours[0].start.replace(':00:00', ':01:00'); },
    ]) {
      const journal = structuredClone(shanghaiJournal); mutate(journal);
      expect(SharedJournalReadSchema.safeParse(journal).success).toBe(false);
    }
  });
  it("rejects incomplete weather, unknown fields and invalid metric values", () => {
    for (const patch of [{ schemaVersion: "shared-journal-read-v1" }, { weather: undefined }, { weather: null },
      { unexpected: "not public" }, { location: { ...shanghaiJournal.location, latitude: 91 } }]) {
      expect(SharedJournalReadSchema.safeParse({ ...shanghaiJournal, ...patch }).success).toBe(false);
    }
    for (const [name, value] of [["humidity", 101], ["precipitation", -1], ["weatherCode", 999], ["windFrom", 360]]) {
      const journal = structuredClone(shanghaiJournal);
      Object.assign(journal.weather.hours[0].weather, { [name]: { value, state: "ok", sourceIds: ["synthetic-weather"], notes: [] } });
      expect(SharedJournalReadSchema.safeParse(journal).success).toBe(false);
    }
  });
  it("separates unknown from all five assessed levels and disallows high confidence/probability fields", () => {
    const unknown = unknownOpportunity;
    expect(OpportunitySchema.safeParse({ ...unknown, level: 1 }).success).toBe(false);
    for (const level of [1, 2, 3, 4, 5]) {
      const value = { ...unknown, status: "assessed", level, targetTime: "2026-10-22T17:30:00+08:00", confidence: "medium" };
      expect(OpportunitySchema.safeParse(value).success).toBe(true);
      expect(OpportunitySchema.safeParse({ ...value, confidence: "high" }).success).toBe(false);
      expect(OpportunitySchema.safeParse({ ...value, probability: 0.5 }).success).toBe(false);
    }
  });
  it("reports malformed nested dates through safeParse without throwing", () => {
    const journal = structuredClone(shanghaiJournal);
    journal.localDate = "2026-02-30";
    expect(SharedJournalReadSchema.safeParse(journal).success).toBe(false);
    journal.localDate = shanghaiJournal.localDate;
    journal.observer.solar.sunrise = "not ISO";
    expect(SharedJournalReadSchema.safeParse(journal).success).toBe(false);
  });
  it("checks missing, stale and failed sources independently of solar", () => {
    const journal = structuredClone(shanghaiJournal);
    journal.weather.state = "unavailable";
    expect(SharedJournalReadSchema.safeParse(journal).success).toBe(false);
    journal.weather.state = "partial";
    journal.weather.hours.at(-1)!.weather.temperature.state = "stale";
    expect(SharedJournalReadSchema.safeParse(journal).success).toBe(false);
    journal.weather.state = "stale";
    expect(SharedJournalReadSchema.safeParse(journal).success).toBe(true);
    journal.weather.hours.at(-1)!.weather.temperature.state = "ok";
    journal.weather.sources[0].status = "failed";
    journal.weather.state = "ready";
    expect(SharedJournalReadSchema.safeParse(journal).success).toBe(false);
  });
});
