import 'server-only';
import { BriefingSchema, GenreSchema, RULES_VERSION, SCHEMA_VERSION, WEATHER_UNITS, AIR_UNITS, WeatherSchema, AirSchema } from '../../domain/schemas';
import { coreWeatherFields, observerEvidenceUnits, uncapturedMetPast } from '../../domain/normalization/evidence';
import { emptyHours } from '../../domain/normalization';
import { chooseReading, readingRange, readingsAt } from '../../domain/photography/evidence-sampling';
import { createInterpretation, hourSentence } from '../../content/interpret';
import type { Briefing, Genre, GenreAdvice, Hour, Location, Metric, Source } from '../../domain/types';
import type { ModelArtifact } from '../journal/generation/contracts';
import type { SharedJournalRead } from '../../shared/journal-read';
import { formatCoverageNote, formatMetCapture, humanizeSeriesNote } from '../../shared/weather-evidence-notes';

type Series = ModelArtifact['evidence']['series'][number];
const metricValue = (field: string, value: number) => field === 'windFrom' && value === 360 ? 0 : value;

function timestamp(values: (string | null)[], direction: 1 | -1) {
  return values.reduce<string | null>((selected, value) =>
    value !== null && (selected === null || direction * (Date.parse(value) - Date.parse(selected)) > 0) ? value : selected, null);
}

function formatStepSeconds(seconds: number): string {
  if (seconds % 3600 === 0) return `${seconds / 3600} 小时`;
  if (seconds % 60 === 0) return `${seconds / 60} 分钟`;
  return `${seconds} 秒`;
}

function observerSources(series: Series[], observer: string) {
  const groups = new Map<string, Series[]>();
  const modelsBySource = new Map<string, Set<string>>();
  for (const row of series) {
    if (row.pointId !== observer) continue;
    const key = JSON.stringify([row.sourceId, row.model]);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
    const models = modelsBySource.get(row.sourceId) ?? new Set<string>();
    models.add(row.model);
    modelsBySource.set(row.sourceId, models);
  }

  const seriesIdToSourceId = new Map<string, string>();
  const sources = [...groups.values()].map((group): Source => {
    const { sourceId, provider, dataset, model, attributionUrl } = group[0];
    const id = modelsBySource.get(sourceId)!.size === 1 ? sourceId : `${sourceId}:${model}`;
    for (const row of group) seriesIdToSourceId.set(row.id, id);
    const degrees = group.map(s => s.grid.nativeResolutionDegrees);
    const steps = group.map(s => s.nativeStepSeconds);
    const knownDegrees = [...new Set(degrees.filter(d => d !== null))];
    const knownSteps = [...new Set(steps.filter(step => step !== null))];
    const spatial = knownDegrees.length
      ? `${knownDegrees.map(d => `${d}°`).join(' / ')} 网格${degrees.includes(null) ? '（部分字段未标注）' : ''}`
      : '空间网格未标注';
    const temporal = knownSteps.length
      ? `原生步长 ${knownSteps.map(formatStepSeconds).join(' / ')}${steps.includes(null) ? '（部分字段未固定）' : ''}`
      : '原生步长未固定';
    const captured = group.filter(s => s.sourceId === 'met-norway').flatMap(s => s.samples.flatMap(sample => {
      const range = sample.metCapture && sample.value !== null && readingRange(s, sample);
      return range ? [range] : [];
    }));
    const retained = group.some(s => s.samples.some(sample => sample.metCapture));
    const hasValue = group.some(s => s.samples.some(sample => sample.value !== null));
    const hasStale = group.some(s => s.samples.some(sample => sample.state === 'stale'));
    return {
      id, provider, dataset, model, attributionUrl, kind: 'forecast',
      fetchedAt: timestamp(group.map(s => s.fetchedAt), 1),
      issuedAt: timestamp(group.map(s => s.issuedAt), 1),
      validFrom: retained ? timestamp(captured.map(r => r.start), -1) : timestamp(group.map(s => s.samples[0]?.validRange?.start ?? s.samples[0]?.validTime ?? null), -1),
      validTo: retained ? timestamp(captured.map(r => r.end), 1) : timestamp(group.map(s => {
        const last = s.samples.at(-1);
        return last?.validRange?.end ?? (last && s.outputStepSeconds !== null
          ? new Date(Date.parse(last.validTime) + s.outputStepSeconds * 1000).toISOString() : null);
      }), 1),
      nativeResolution: `${spatial}；${temporal}`,
      status: !hasValue ? 'failed' : hasStale ? 'stale' : 'ok',
    };
  });
  return { sources, seriesIdToSourceId };
}

/** The legacy view contains only representable facts from this exact read. It
 * performs no upstream fetch, new model assessment, or private generation. */
export function projectSharedBriefing(location: Location, models: ModelArtifact, view: SharedJournalRead): Briefing {
  const { evidence, solar } = models, body = view.body!, projection = view.projection!;
  const now = Date.parse(view.projectedAt), observer = models.sunset.input.pointId;
  const { sources, seriesIdToSourceId } = observerSources(evidence.series, observer);
  const seriesById = new Map(evidence.series.map(s => [s.id, s]));
  const sourceIdFor = (s: Series) => seriesIdToSourceId.get(s.id) ?? s.sourceId;
  const sourceIdsFor = (ids: string[]) => [...new Set(ids.flatMap(id => {
    const series = seriesById.get(id);
    return series ? [sourceIdFor(series)] : [];
  }))];
  const metric = (field: keyof typeof observerEvidenceUnits, start: string, end: string): Metric<number> | null => {
    const a = Date.parse(start), b = Date.parse(end);
    const supported = readingsAt(evidence, observer, a).filter(({ series, sample }) => {
      const coverage = readingRange(series, sample);
      if (series.pressureHpa !== null || !coverage || Date.parse(coverage.start) > a || Date.parse(coverage.end) < b) return false;
      // A mean, sum, maximum or probability belongs to its original interval.
      // Longer statistics cannot become one-hour weather cells.
      return series.temporalSemantics === 'instant' || Date.parse(coverage.start) === a && Date.parse(coverage.end) === b;
    });
    const chosen = chooseReading(supported, field, observerEvidenceUnits[field]);
    if (!chosen) return null;
    const { series, sample } = chosen;
    const coverage = readingRange(series, sample);
    const coverageNote = formatCoverageNote(series.temporalSemantics, coverage?.start ?? sample.validTime, coverage?.end);
    const diverged = evidence.comparisons.filter(c => c.diverged && c.evidenceIds.includes(series.id) &&
      (c.validRange ? Date.parse(c.validRange.start) === a && Date.parse(c.validRange.end) === b : Date.parse(c.validTime) === Date.parse(sample.validTime)));
    const seen = new Set<string>();
    const metNotes = supported.filter(r => r.series.field === field && r.sample.metCapture)
      .map(r => formatMetCapture(r.sample.metCapture!.fetchedAt,b <= now));
    if (!metNotes.length && evidence.failures.some(f => uncapturedMetPast(f) && f.field === field && Date.parse(f.range.start) <= a && b <= Date.parse(f.range.end)))
      metNotes.push('该小时未留存 MET 预报');
    return { value: metricValue(field, sample.value!), state: sample.state === 'stale' ? 'stale' : diverged.length ? 'conflict' : 'ok', sourceIds: [sourceIdFor(series)],
      notes: [...new Set([...series.notes.map(humanizeSeriesNote).filter(note => note !== null), coverageNote, ...metNotes])],
      ...(diverged.length ? { alternatives: diverged.flatMap(c => {
        const other = seriesById.get(c.evidenceIds[0] === series.id ? c.evidenceIds[1] : c.evidenceIds[0]);
        const value = other?.samples.find(s => {
          if (!c.validRange) return Date.parse(s.validTime) === Date.parse(sample.validTime);
          const interval = readingRange(other,s);
          return interval && Date.parse(interval.start) === Date.parse(c.validRange.start) && Date.parse(interval.end) === Date.parse(c.validRange.end);
        })?.value;
        if (!other || value === null || value === undefined) return [];
        const sourceId = sourceIdFor(other);
        const key = JSON.stringify([sourceId, value]);
        if (seen.has(key)) return [];
        seen.add(key);
        return [{ sourceId, value: metricValue(field, value) }];
      }) } : {}),
    };
  };
  const hours: Hour[] = emptyHours(view.localDate, '该小时没有可表达的来源字段').map(h => {
    for (const key of Object.keys(WEATHER_UNITS) as (keyof typeof WEATHER_UNITS)[]) {
      const value = metric(key, h.start, h.end);
      if (value && WeatherSchema.shape[key as keyof typeof WeatherSchema.shape].safeParse(value).success)
        (h.weather as Record<string, Metric<number>>)[key] = value;
    }
    for (const key of Object.keys(AIR_UNITS) as (keyof typeof AIR_UNITS)[]) {
      const value = metric(key, h.start, h.end);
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
        limitations: component?.unknowns ?? [], sourceIds: sourceIdsFor(component?.evidenceIds ?? []),
      }, risks: projection.risks.filter(r => Date.parse(r.start) < Date.parse(h.end) && Date.parse(r.end) > Date.parse(h.start)),
    };
  });
  const advice = Object.fromEntries(GenreSchema.options.map(genre => {
    const section = body.genres.find(g => g.genre === genre)!;
    const windows = projection.windows.filter(w => w.genre === genre);
    const projectWindow = (w: typeof windows[number]) => ({ ...(w.status !== 'past' && w.remainingRange ? w.remainingRange : w.range),
      status: w.status === 'ongoing' ? 'current' as const : w.status, reasons: w.reasons,
      reasonCodes: [w.id, w.opportunityId, w.qualification, w.selection], limitations: w.blockers,
      sourceIds: sourceIdsFor(w.evidenceIds),
    });
    const allWindows = windows.map(projectWindow);
    const recommendedWindows = projection.mainWindowIds.flatMap(id => windows.filter(w => w.id === id && w.status !== 'past' && w.qualification === 'eligible' && !w.short).map(projectWindow)).slice(0, 3);
    const chapter = body.editorial?.chapters[genre];
    const film = chapter?.film;
    const timing = recommendedWindows.length ? `主推时段 ${recommendedWindows.length} 段` : '无主推时段';
    const value: GenreAdvice = { genre, allWindows, recommendedWindows, timing, light: chapter?.lead ?? `光线阶段 ${body.lightSequence.length} 段`,
      opportunities: section.goals.flatMap(g => g.opportunities.map(o => o.title)), limitations: [...new Set([...windows.flatMap(w => w.blockers), ...projection.unknowns])],
      alternatives: [], film: { type: film?.type ?? null, sensitivity: film?.sensitivity ?? null, reason: film?.note ?? '无胶片装填建议', caveat: film?.sensitivity ?? '感光度未指定' },
    };
    return [genre, value];
  })) as Record<Genre, GenreAdvice>;
  // The old confidence enum has no equivalent in the physical model. Keep it
  // unknown; the authoritative physical level and windows remain in journal.
  const sunsetLabel = body.sunset.overall.level === null ? '晚霞等级未知' : `晚霞物理等级 ${body.sunset.overall.level} / 5`;
  const headline = body.editorial?.frontPage.headline ?? `${location.name}天气与摄影数据版`;
  const sunsetOpportunity: Briefing['sunsetOpportunity'] = { status: 'unknown', level: null, label: sunsetLabel,
    targetTime: null, confidence: null, reasons: models.sunset.reasons, limitations: projection.unknowns, sourceIds: [] };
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
  interpretation.headline = Array.from(headline).length <= 28 ? headline : '今日摄影日刊';
  interpretation.lead = body.editorial?.frontPage.paragraphs[0] ?? '当天气象与拍摄时段';
  interpretation.nextUp = [`主推时段 ${projection.mainWindowIds.length} 段`];
  interpretation.sunset = { title: sunsetLabel, line: models.sunset.reasons.join('') || sunsetLabel };
  for (const genre of GenreSchema.options) {
    const section = body.genres.find(g => g.genre === genre)!;
    const main = projection.windows.filter(w => w.genre === genre && projection.mainWindowIds.includes(w.id));
    const waiting = projection.windows.filter(w => w.genre === genre && projection.waitingWindowIds.includes(w.id));
    interpretation.genres[genre] = { status: main.some(w => w.status === 'ongoing') ? 'now' : main.length || waiting.length ? 'upcoming' : projection.windows.some(w => w.genre === genre && w.status === 'past') ? 'passed' : 'none',
      when: advice[genre].timing, line: body.editorial?.frontPage.genreHighlights[genre] ?? `${genreNames[section.genre]} · ${advice[genre].timing}` };
  }
  const metrics = hours.flatMap(h => [...Object.values(h.weather), ...Object.values(h.air)]);
  const temperatures = hours.flatMap(h => h.weather.temperature.value === null ? [] : [h.weather.temperature.value]);
  return BriefingSchema.parse({ schemaVersion: SCHEMA_VERSION, rulesVersion: RULES_VERSION, generatedAt: view.projectedAt, localDate: view.localDate, location,
    state: !metrics.some(m => m.value !== null) ? 'unavailable' : hours.some(h => Date.parse(h.end) > now && [...Object.values(h.weather),...Object.values(h.air)].some(m => m.state === 'stale')) ? 'stale' :
      hours.some(h => coreWeatherFields.some(field => h.weather[field].value === null) || Object.values(h.air).some(m => m.value === null)) ||
      evidence.failures.some(f => !uncapturedMetPast(f)) ? 'partial' : 'ready',
    sources, hours, solar, advice, sunsetOpportunity, interpretation,
    summary: { headline: headline, changes: [], opportunities: Object.values(body.editorial?.frontPage.genreHighlights ?? {}), limitations: body.unknowns,
      temperatureRange: { min: temperatures.length ? Math.min(...temperatures) : null, max: temperatures.length ? Math.max(...temperatures) : null, coveredHours: temperatures.length, totalHours: 24 } },
    warnings: [...new Set([...evidence.failures.map(f => f.message), ...body.unknowns])],
  });
}
