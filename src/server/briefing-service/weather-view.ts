/**
 * 文件作用：把日刊证据与拍摄窗口投影成同一版面的逐时天气、仪表读数、来源说明和分时判断。
 *
 * 模块调用关系：
 * - 上游调用方：shared-service 组装公开简报时调用。
 * - 下游依赖：domain/normalization 与 domain/photography/evidence-sampling 读取证据，content/interpret 生成时段、风险和判词，shared/weather-evidence-notes 格式化来源说明。
 */
import 'server-only';
import { GenreSchema, WEATHER_UNITS, AIR_UNITS, WeatherSchema, AirSchema } from '../../domain/schemas';
import { coreWeatherFields, observerEvidenceUnits, uncapturedMetPast } from '../../domain/normalization/evidence';
import { emptyHours } from '../../domain/normalization';
import { chooseReading, readingRange, readingsAt } from '../../domain/photography/evidence-sampling';
import { deviceReadings, hourReadings, hourSentence } from '../../content/interpret';
import { hourRiskMarks } from '../../content/interpret/marks';
import { createPeriods, weatherLine } from '../../content/interpret/periods';
import { groupRisks } from '../../content/interpret/risks';
import { dataNote } from '../../content/interpret/verdict';
import { windowStatus } from '../../domain/time';
import type { Genre, Hour, Metric, Source } from '../../domain/types';
import type { ModelArtifact } from '../journal/generation/contracts';
import type { JournalWeather, ReadableJournal } from '../../shared/journal-read';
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

/** Derive the day grid and instrument readings from the same evidence and windows as the edition. */
export function projectJournalWeather(models: ModelArtifact, view: Pick<ReadableJournal, 'localDate' | 'projectedAt' | 'body' | 'projection'>): JournalWeather {
  const { evidence, solar } = models;
  const { body, projection } = view;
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
  const genreNames = { landscape: '风光', portrait: '人像', street: '街拍' };
  const mainIds = new Set(projection.mainWindowIds);
  const waitingIds = new Set(projection.waitingWindowIds);
  const opportunities = new Map(body.genres.flatMap(genre =>
    genre.goals.flatMap(goal => goal.opportunities.map(opportunity => [opportunity.id, opportunity.title] as const))));
  const readings = hours.map(hourReadings);
  const periods = createPeriods(hours, readings, solar, now);
  const metrics = hours.flatMap(hour => [...Object.values(hour.weather), ...Object.values(hour.air)]);
  const hasValues = metrics.some(metric => metric.value !== null);
  const stale = hours.some(hour => Date.parse(hour.end) > now &&
    [...Object.values(hour.weather), ...Object.values(hour.air)].some(metric => metric.state === 'stale'));
  const partial = hours.some(hour => coreWeatherFields.some(field => hour.weather[field].value === null) ||
    Object.values(hour.air).some(metric => metric.value === null)) ||
    sources.some(source => source.status === 'failed') || evidence.failures.some(failure => !uncapturedMetPast(failure));
  const genres = Object.fromEntries(GenreSchema.options.map(genre => {
    const windows = projection.windows.filter(window => window.genre === genre);
    const main = windows.filter(window => mainIds.has(window.id) &&
      window.status !== 'past' && window.qualification === 'eligible' && !window.short);
    const when = main.length ? `主推时段 ${main.length} 段` : '无主推时段';
    const status = main.some(window => window.status === 'ongoing') ? 'now'
      : main.length || windows.some(window => waitingIds.has(window.id)) ? 'upcoming'
      : windows.some(window => window.status === 'past') ? 'passed' : 'none';
    return [genre, { status, when, line: body.editorial?.frontPage.genreHighlights[genre] ?? `${genreNames[genre]} · ${when}` }];
  })) as Record<Genre, JournalWeather['interpretation']['genres'][Genre]>;

  return {
    state: !hasValues ? 'unavailable' : stale ? 'stale' : partial ? 'partial' : 'ready',
    sources, hours,
    interpretation: {
      weatherLine: hasValues ? weatherLine(periods, hours, readings) : '天气预报暂缺',
      periods, genres, risks: groupRisks(hours, now), dataNote: dataNote({ hours, sources, now }),
      hours: readings.map((reading, index) => {
        const hour = hours[index];
        const selected = projection.windows.filter(window => mainIds.has(window.id) &&
          window.qualification === 'eligible' && !window.short && window.remainingRange &&
          Date.parse(window.remainingRange.start) < Date.parse(hour.end) &&
          Date.parse(window.remainingRange.end) > Date.parse(hour.start));
        const recommendation = selected.length
          ? `主推时段 · ${[...new Set(selected.map(window => genreNames[window.genre]))].join('、')}` : null;
        const sentences = hourSentence(reading, hour, hour.risks);
        if (selected.length) {
          const titles = [...new Set(selected.map(window => opportunities.get(window.opportunityId) ?? genreNames[window.genre]))];
          const detail = `这一小时主推${titles.join('、')}。`;
          if (sentences.length < 3) sentences.push(detail);
          else sentences[1] += detail;
        }
        return { ...reading, marks: { timing: windowStatus(hour.start, hour.end, now), recommendation, risks: hourRiskMarks(hour) },
          devices: deviceReadings(hour, reading, solar), sentences };
      }),
    },
    warnings: [...new Set([...evidence.failures.map(failure => failure.message), ...body.unknowns])],
  };
}
