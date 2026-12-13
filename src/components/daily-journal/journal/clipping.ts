import type { Reference } from '@/domain/planner';
import type { ReadableJournal } from '@/shared/journal-read';
import { editionSlotLabel } from '@/shared/journal-schedule';
import { genreNames, genres } from '@/content/journal/genres';
import { journalDetailHtml } from './view';
import { diagramHtml } from './editorial';
import { lightMiniTableHtml, solarNames } from './graphics';
import { hourDetailHtml, isDeviceKind, matrixLabels } from './instruments';
import { range, time } from './html';

const devices = { wind: '风温湿仪', weather: '气象记录卡', direction: '太阳方位仪', light: '测光表' };
function lines(html: string, selector: string) {
  const node = document.createElement('div');
  node.innerHTML = html;
  node.querySelectorAll('button,svg,style,.sr-only,[aria-hidden=true]').forEach((el) => el.remove());
  return [...node.querySelectorAll(selector)]
    .map((el) => {
      if (el.matches('tr,dl>div')) return [...el.children].map((cell) => cell.textContent.trim()).join(' · ');
      return el.textContent.trim();
    })
    .filter(Boolean);
}

export function selectedText(j: ReadableJournal, label: string, body: string, origin: string): Reference {
  return {
    id: crypto.randomUUID(),
    label: label.slice(0, 120),
    body,
    kind: 'text',
    origin,
    location: j.location.name,
    placeId: j.location.id,
    localDate: j.localDate,
    collectedAt: Date.now(),
    generatedAt: j.contentGeneratedAt ?? j.projectedAt,
    edition: j.edition ? editionSlotLabel(j.edition.slot) : '数据版',
    sources: [{ name: origin, kind: '原文', fetchedAt: j.contentGeneratedAt ?? j.projectedAt, status: '已摘录' }],
  };
}

/** Reconstruct the original selection from the same published snapshot, never from current UI focus. */
export function clipping(j: ReadableJournal, key: string): Reference | null {
  const [type, arg, field] = key.split('|');
  const chapterGenre = genres.find((g) => g === arg);
  const chapter = chapterGenre && j.body.editorial?.chapters[chapterGenre];
  const name = chapterGenre && genreNames[chapterGenre];
  if (type === 'dispatch' && j.body.editorial)
    return selectedText(j, '今日总编手记', j.body.editorial.frontPage.paragraphs.join('\n\n'), '逐光日刊');
  if (chapterGenre && type === 'diagram') {
    const fig = document.createElement('div');
    fig.innerHTML = diagramHtml(chapterGenre);
    return {
      ...selectedText(
        j,
        name + '受光示意图',
        [...fig.querySelectorAll('figcaption,text')].map((node) => node.textContent).join('\n'),
        '外拍手册 · ' + name,
      ),
      diagram: chapterGenre,
    };
  }
  if (chapter) {
    const film = [chapter.film.type, chapter.film.sensitivity, chapter.film.note].join(' · ');
    const origin = '外拍手册 · ' + name;
    if (type === 'chapter')
      return selectedText(
        j,
        name + '专栏',
        [chapter.lead, ...chapter.sections.flatMap((s) => [s.heading, ...s.paragraphs]), film].join('\n\n'),
        origin,
      );
    if (type === 'film') return selectedText(j, name + ' · 胶片装填', film, origin);
    const section = chapter.sections[Number(field)];
    if (type === 'section' && section) return selectedText(j, section.heading, section.paragraphs.join('\n\n'), origin);
  }
  if (type === 'knowledge') {
    const entry = j.body.knowledge.find((k) => k.key === arg)?.entry;
    if (!entry) return null;
    const result = selectedText(j, entry.title, entry.text, '参考知识');
    const s = entry.source;
    result.sources = [
      {
        name: [s.title, s.author, s.permission, s.permissionUrl].join(' · '),
        kind: '参考知识',
        status: '署名',
        fetchedAt: null,
      },
    ];
    return result;
  }
  let label: string,
    origin: string,
    parts: string[],
    kind: Reference['kind'] = 'reading';
  let interval: { start: string; end: string } | undefined;
  const reading = j.weather.interpretation.hours[Number(arg)];
  if (isDeviceKind(type) && reading) {
    const device = reading.devices[type];
    const fields = device.fields.filter((f) => !field || field === f.name);
    if (!fields.length) return null;
    origin = devices[type];
    label = arg + ' 时' + (field ? field + ' ' + fields[0].value : origin);
    parts = [
      ...fields.map((f) => f.name + ' ' + f.value),
      ...device.notices,
      ...reading.marks.risks,
      ...(!field ? device.meaning : []),
    ];
  } else if (type === 'hours' && reading) {
    origin = '逐时气象';
    const keys = (Object.keys(matrixLabels) as (keyof typeof matrixLabels)[]).filter((key) => !field || field === key);
    if (!keys.length) return null;
    label = arg + ' 时' + (field ? matrixLabels[keys[0]] + ' ' + reading[keys[0]].label : '天气与光线');
    parts = [
      ...keys.map((k) => matrixLabels[k] + ' · ' + reading[k].label),
      ...(!field ? lines(hourDetailHtml(j, Number(arg)), 'p') : []),
      ...reading.marks.risks,
    ];
  } else if (type === 'overview') {
    origin = '逐光日刊';
    label = '今日光线';
    parts = lines(lightMiniTableHtml(j.body, j.projectedAt), 'tr');
  } else if (type === 'phase') {
    const tuple = solarNames[Number(arg)];
    if (!tuple) return null;
    const [id, phaseName] = tuple;
    const phase = j.observer.solar[id];
    if (!phase) return null;
    interval = phase;
    origin = '太阳方位仪';
    label = phaseName + ' ' + range(phase);
    kind = 'window';
    parts = [label];
  } else if (
    type === 'sunset' ||
    type.startsWith('window-') ||
    type.startsWith('windows-') ||
    type.startsWith('advice-')
  ) {
    const html = journalDetailHtml(j, type);
    if (!html) return null;
    if (type.startsWith('window')) {
      const ids = new Set(type.slice(type.indexOf('-') + 1).split(','));
      const windows = j.body.timeline.windows
        .filter((w) => ids.has(w.id))
        .sort((a, b) => Date.parse(a.range.start) - Date.parse(b.range.start));
      if (windows.length !== ids.size || !html.includes('detail-window-sheet')) return null;
      interval = { start: windows[0].range.start, end: windows.at(-1)!.range.end };
    }
    kind = 'window';
    origin = type === 'sunset' ? '晚霞观察' : type.startsWith('advice-') ? '题材依据' : '拍摄时段';
    label = lines(html, 'h2')[0] ?? origin;
    parts = lines(
      html,
      '.detail-main p:not(.note),.sunset-wait h4,.sunset-wait .note,.detail-sunset-diagram figcaption,.detail-main dl>div,.detail-main tr,.detail-window-solar,.detail-data-note,.detail-window-model,.detail-window-meta .detail-status,.detail-main li:not(.knowledge-list li)',
    );
  } else return null;
  const body = [
    ...new Set([...parts, type === 'phase' ? null : j.weather.interpretation.dataNote].filter(Boolean)),
  ].join('\n');
  const result = selectedText(j, label, body || label, origin);
  result.generatedAt = j.projectedAt;
  result.kind = kind;
  result.lookup = key;
  if (interval) {
    const [hour, minute] = time(interval.start).split(':').map(Number);
    const start = hour * 60 + minute;
    const duration = Math.ceil((Date.parse(interval.end) - Date.parse(interval.start)) / 60000);
    result.interval = [start, Math.min(start + duration, 1440)];
  }
  result.sources = j.weather.sources.map((s) => ({
    name: s.provider,
    kind: s.kind === 'astronomical' ? '天文计算' : s.kind === 'forecast' ? '预报' : '观测',
    fetchedAt: s.fetchedAt,
    status: s.status,
  }));
  if (type === 'phase')
    result.sources = [{ name: '逐光 · 太阳位置', kind: '天文计算', status: '已计算', fetchedAt: j.projectedAt }];
  else result.sources.push({ name: '逐光 · ' + origin, kind: '摄影推断', status: '已生成', fetchedAt: j.projectedAt });
  return result;
}

export function updatedClipping(j: ReadableJournal, ref: Reference) {
  if (
    !ref.lookup ||
    j.location.id !== ref.placeId ||
    j.localDate !== ref.localDate ||
    Date.parse(j.projectedAt) < Date.parse(ref.generatedAt)
  )
    return null;
  const next = clipping(j, ref.lookup);
  if (!next && ref.lookup.startsWith('window'))
    return {
      ...ref,
      unavailable: true,
      generatedAt: j.projectedAt,
      body: '原拍摄时段已调整。请查看最新的全天拍摄时段，原快照已保留。',
    };
  if (!next || (next.body === ref.body && next.label === ref.label)) return null;
  return next;
}
