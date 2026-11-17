import 'server-only';
import { BriefingSchema, GenreSchema, RULES_VERSION, SCHEMA_VERSION, WEATHER_UNITS, AIR_UNITS, WeatherSchema, AirSchema } from '../../domain/schemas';
import { emptyHours } from '../../domain/normalization';
import { chooseReading, readingRange, readingsAt } from '../../domain/photography/evidence-sampling';
import { createInterpretation, hourSentence } from '../../content/interpret';
import type { Briefing, Genre, GenreAdvice, Hour, Location, Metric, Source } from '../../domain/types';
import type { ModelArtifact } from '../journal/generation/contracts';
import type { SharedJournalRead } from '../../shared/journal-read';

/** The legacy view contains only representable facts from this exact read. It
 * performs no upstream fetch, new model assessment, or private generation. */
export function projectSharedBriefing(location: Location, models: ModelArtifact, view: SharedJournalRead): Briefing {
  const { evidence, solar } = models, body = view.body!, projection = view.projection!;
  const now = Date.parse(view.projectedAt), observer = models.sunset.input.pointId;
  const sources: Source[] = evidence.series.filter(s => s.pointId === observer).map(s => ({
    id: s.id, provider: s.provider, dataset: s.dataset, model: s.model, kind: 'forecast', fetchedAt: s.fetchedAt, issuedAt: s.issuedAt,
    validFrom: s.samples[0]?.validRange?.start ?? s.samples[0]?.validTime ?? null,
    validTo: s.samples.at(-1)?.validRange?.end ?? (s.samples.length && s.outputStepSeconds ? new Date(Date.parse(s.samples.at(-1)!.validTime) + s.outputStepSeconds * 1000).toISOString() : null),
    nativeResolution: [s.grid.nativeResolutionDegrees === null ? '原生网格未知' : `${s.grid.nativeResolutionDegrees}°网格`, s.nativeStepSeconds === null ? '原生步长未知' : `原生${s.nativeStepSeconds}秒`, s.temporalSemantics, ...s.notes].join('；'),
    attributionUrl: s.attributionUrl,
    status: s.samples.some(v => v.state === 'stale') ? 'stale' : s.samples.some(v => v.value !== null) ? 'ok' : 'failed',
  }));
  const metric = (field: string, unit: string, start: string, end: string): Metric<number> | null => {
    const a = Date.parse(start), b = Date.parse(end);
    const supported = readingsAt(evidence, observer, a).filter(({ series, sample }) => {
      const coverage = readingRange(series, sample);
      if (series.pressureHpa !== null || !coverage || Date.parse(coverage.start) > a || Date.parse(coverage.end) < b) return false;
      // A mean, sum, maximum or probability belongs to its original interval.
      // Longer statistics cannot become one-hour weather cells.
      return series.temporalSemantics === 'instant' || Date.parse(coverage.start) === a && Date.parse(coverage.end) === b;
    });
    const actualUnit = field === 'weatherCode' ? 'wmo code' : field === 'referenceAqi' ? 'USAQI' : unit;
    const chosen = chooseReading(supported, field, actualUnit);
    if (!chosen) return null;
    const { series, sample } = chosen;
    const diverged = evidence.comparisons.filter(c => c.diverged && c.evidenceIds.includes(series.id) &&
      (c.validRange ? Date.parse(c.validRange.start) === a && Date.parse(c.validRange.end) === b : Date.parse(c.validTime) === Date.parse(sample.validTime)));
    return { value: sample.value!, state: sample.state === 'stale' ? 'stale' : diverged.length ? 'conflict' : 'ok', sourceIds: [series.id],
      notes: [...series.notes, `${series.temporalSemantics}；${coverageLabel(series, sample)}`],
      ...(diverged.length ? { alternatives: diverged.flatMap(c => {
        const other = evidence.series.find(s => s.id === c.evidenceIds.find(id => id !== series.id));
        const value = other?.samples.find(s => s.validTime === sample.validTime)?.value;
        return other && value !== null && value !== undefined ? [{ sourceId: other.id, value }] : [];
      }) } : {}),
    };
  };
  const hours: Hour[] = emptyHours(view.localDate, '该小时没有可表达的来源字段').map(h => {
    for (const [key, unit] of Object.entries(WEATHER_UNITS)) {
      const value = metric(key, unit, h.start, h.end);
      if (value && WeatherSchema.shape[key as keyof typeof WeatherSchema.shape].safeParse(value).success)
        (h.weather as Record<string, Metric<number>>)[key] = value;
    }
    for (const [key, unit] of Object.entries(AIR_UNITS)) {
      const value = metric(key, unit, h.start, h.end);
      if (value && AirSchema.shape[key as keyof typeof AirSchema.shape].safeParse(value).success)
        (h.air as Record<string, Metric<number>>)[key] = value;
    }
    const midpoint = (Date.parse(h.start) + Date.parse(h.end)) / 2;
    const component = body.lightSequence.find(c => Date.parse(c.range.start) <= midpoint && Date.parse(c.range.end) > midpoint);
    const direct = component?.directDiffuse.value;
    return { ...h,
      light: { phase: component?.phase === 'twilight' ? 'unknown' : component?.phase ?? 'unknown',
        character: direct === 'direct' || direct === 'diffuse' ? direct : direct === 'mixed' ? 'variable' : 'unknown',
        altitude: component?.altitude ?? null, azimuth: component?.azimuth ?? null,
        description: component?.reasons.join('') || '该时段光线资料缺项。', reasons: component?.reasons ?? [],
        limitations: component?.unknowns ?? [], sourceIds: (component?.evidenceIds ?? []).filter(id => evidence.series.some(s => s.id === id)),
      }, risks: projection.risks.filter(r => Date.parse(r.start) < Date.parse(h.end) && Date.parse(r.end) > Date.parse(h.start)),
    };
  });
  const advice = Object.fromEntries(GenreSchema.options.map(genre => {
    const section = body.genres.find(g => g.genre === genre)!;
    const windows = projection.windows.filter(w => w.genre === genre);
    const projectWindow = (w: typeof windows[number]) => ({ ...(w.status !== 'past' && w.remainingRange ? w.remainingRange : w.range),
      status: w.status === 'ongoing' ? 'current' as const : w.status, reasons: w.reasons,
      reasonCodes: [w.id, w.opportunityId, w.qualification, w.selection], limitations: w.blockers,
      sourceIds: w.evidenceIds.filter(id => evidence.series.some(s => s.id === id)),
    });
    const allWindows = windows.map(projectWindow);
    const recommendedWindows = projection.mainWindowIds.flatMap(id => windows.filter(w => w.id === id && w.status !== 'past' && w.qualification === 'eligible' && !w.short).map(projectWindow)).slice(0, 3);
    const film = section.manual.film.full;
    const value: GenreAdvice = { genre, allWindows, recommendedWindows, timing: section.manual.timing.full, light: section.manual.light.full,
      opportunities: [section.advice.full, ...section.goals.map(g => g.copy.full)], limitations: [...new Set([...windows.flatMap(w => w.blockers), ...projection.unknowns])],
      alternatives: [section.manual.alternative.full], film: { type: null, sensitivity: null, reason: film, caveat: '胶片类型与感光度未单独指定。' },
    };
    return [genre, value];
  })) as Record<Genre, GenreAdvice>;
  // The old confidence enum has no equivalent in the physical model. Keep it
  // unknown; the authoritative physical level and windows remain in journal.
  const sunsetOpportunity: Briefing['sunsetOpportunity'] = { status: 'unknown', level: null, label: body.sunset.copy.short,
    targetTime: null, confidence: null, reasons: [body.sunset.copy.full], limitations: projection.unknowns, sourceIds: [] };
  const interpretation = createInterpretation({ hours, solar, advice, location, sunsetOpportunity, sources, now });
  const genreNames = { landscape: '风光', portrait: '人像', street: '街拍' };
  interpretation.hours.forEach((reading, index) => {
    const hour = hours[index];
    const selected = projection.windows.filter(w => projection.mainWindowIds.includes(w.id) && w.qualification === 'eligible' && !w.short && w.remainingRange &&
      Date.parse(w.remainingRange.start) < Date.parse(hour.end) && Date.parse(w.remainingRange.end) > Date.parse(hour.start));
    reading.marks.recommendation = selected.length ? `主推时段 · ${[...new Set(selected.map(w => genreNames[w.genre]))].join('、')}` : null;
    // Describe raw weather independently; old dry-weather preference rules must
    // not suppress the shared rain-reflection opportunity or select new goals.
    reading.sentences = hourSentence(reading, hour, hour.risks);
    if (selected.length) {
      const sentence = [...new Set(selected.map(w => body.genres.flatMap(g => g.goals).flatMap(g => g.opportunities).find(o => o.id === w.opportunityId)?.title ?? genreNames[w.genre]))].join('、');
      const detail = `这一小时的主推画面：${sentence}。`;
      if (reading.sentences.length < 3) reading.sentences.push(detail); else reading.sentences[1] += detail;
    }
  });
  const future = projection.windows.filter(w => w.status !== 'past');
  interpretation.tone = models.photography.state === 'unknown' ? 'unknown' : projection.mainWindowIds.length ? 'go' : future.some(w => w.qualification === 'blocked') ? 'poor' : future.length ? 'maybe' : 'done';
  interpretation.headline = Array.from(body.headline.short).length <= 28 ? body.headline.short : '今日摄影日刊';
  interpretation.lead = body.lead.short;
  interpretation.nextUp = [body.timeline.introduction.short];
  interpretation.sunset = { title: body.sunset.copy.short, line: body.sunset.copy.full };
  for (const genre of GenreSchema.options) {
    const section = body.genres.find(g => g.genre === genre)!;
    const main = projection.windows.filter(w => w.genre === genre && projection.mainWindowIds.includes(w.id));
    const waiting = projection.windows.filter(w => w.genre === genre && projection.waitingWindowIds.includes(w.id));
    interpretation.genres[genre] = { status: main.some(w => w.status === 'ongoing') ? 'now' : main.length || waiting.length ? 'upcoming' : projection.windows.some(w => w.genre === genre && w.status === 'past') ? 'passed' : 'none',
      when: section.manual.timing.short, line: section.advice.short };
  }
  const metrics = hours.flatMap(h => [...Object.values(h.weather), ...Object.values(h.air)]);
  const temperatures = hours.flatMap(h => h.weather.temperature.value === null ? [] : [h.weather.temperature.value]);
  return BriefingSchema.parse({ schemaVersion: SCHEMA_VERSION, rulesVersion: RULES_VERSION, generatedAt: view.projectedAt, localDate: view.localDate, location,
    state: !metrics.some(m => m.value !== null) ? 'unavailable' : metrics.some(m => m.state === 'stale') ? 'stale' : metrics.some(m => m.value === null) || evidence.failures.length ? 'partial' : 'ready',
    sources, hours, solar, advice, sunsetOpportunity, interpretation,
    summary: { headline: body.headline.short, changes: [body.light.full], opportunities: body.genres.map(g => g.advice.short), limitations: body.unknowns,
      temperatureRange: { min: temperatures.length ? Math.min(...temperatures) : null, max: temperatures.length ? Math.max(...temperatures) : null, coveredHours: temperatures.length, totalHours: 24 } },
    warnings: [...new Set([...evidence.failures.map(f => f.message), ...body.unknowns])],
  });
}
function coverageLabel(series: ModelArtifact['evidence']['series'][number], sample: ModelArtifact['evidence']['series'][number]['samples'][number]) {
  const range = readingRange(series, sample);
  return range ? `${range.start}—${range.end}` : sample.validTime;
}
