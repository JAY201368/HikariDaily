import type { Genre, GenreAdvice, Hour, Opportunity, SolarEvents, Source } from "../../domain/types";
import { timeLabel } from "../../domain/photography/shared";
import { toEpoch } from "../../domain/time";
import { genreLine } from "./genres";
import { hourReadings } from "./levels";
import { createPeriods, weatherLine } from "./periods";
import { groupRisks } from "./risks";
import { hourSentence } from "./sentences";
import { dataNote, dayLine, decideTone, headline, lead, nextUp } from "./verdict";

export { GENRE_NAMES } from "./genres";
export { HEADLINE_MAX } from "./verdict";
export * from "./levels";
export { hourSentence } from "./sentences";

export type InterpretationInput = {
  hours: Hour[]; solar: SolarEvents; advice: Record<Genre, GenreAdvice>;
  sunsetOpportunity: Opportunity; sources: Source[]; now: string | number;
};

function sunsetText(sunset: Opportunity, now: string | number) {
  const passed = sunset.targetTime !== null && toEpoch(now) >= Date.parse(sunset.targetTime);
  const reason = sunset.reasons[0] ?? "日落前后的云和雨暂时没有预报。";
  return {
    title: sunset.level === null ? "暂时判断不了" : `${sunset.level}/5 ${sunset.label}`,
    line: passed && sunset.targetTime ? `今天的日落（${timeLabel(sunset.targetTime)}）已经过去。${reason}` : reason,
  };
}

/** Pure: everything a reader needs to understand the day, derived only from public Briefing fields. */
export function createInterpretation({ hours, solar, advice, sunsetOpportunity, sources, now }: InterpretationInput) {
  toEpoch(now);
  const readings = hours.map(hourReadings);
  const periods = createPeriods(hours, readings, solar, now);
  const risks = groupRisks(hours, now);
  const context = { hours, readings, periods, risks, advice, sunset: sunsetOpportunity, solar, sources, now };
  const tone = decideTone(context);
  const line = dayLine(hours, readings, periods);
  return {
    tone, headline: headline(tone, context, line), lead: lead(tone, context),
    weatherLine: tone === "unknown" ? "天气预报暂缺" : weatherLine(periods, hours, readings),
    nextUp: nextUp(tone, context), risks, periods,
    hours: readings.map((reading, index) => ({ ...reading, sentences: hourSentence(reading, hours[index], hours[index].risks, advice) })),
    genres: {
      landscape: genreLine("landscape", advice.landscape, hours, readings, solar, now),
      portrait: genreLine("portrait", advice.portrait, hours, readings, solar, now),
      street: genreLine("street", advice.street, hours, readings, solar, now),
    },
    sunset: sunsetText(sunsetOpportunity, now),
    dataNote: dataNote(context),
  };
}
export type Interpretation = ReturnType<typeof createInterpretation>;
