import { calculateSolarEvents, calculateSolarPosition } from '../../domain/solar';
import { shanghaiDate } from '../../domain/time';
import type { Briefing, Genre } from '../../domain/types';
import type { SharedJournalRead } from '../../shared/journal-read';
import { editionSlotLabel, editionSlotScheduleLabel, scheduledEditionSlot } from '../../shared/journal-schedule';
import {
    cleanReaderProse, contrastLabel, genreDisplayState, humanizeDiagnostics, isTechnicalDiagnostic,
    lightCharacterLabel, mergeTimedNotes, qualificationBadge, transparencyLabel,
} from './journal-format';
import { escapeHtml as e, genreNames, notes, range, solarHtml, stamp, time } from './adapter';
import {
    currentWeatherGridHtml, journalSkyTimelineHtml, lightMiniTableHtml, opportunityTracksHtml,
    sunsetCompassSvg, sunsetElevationHtml, timelineLegendHtml, windowStatusNames,
} from './journal-graphics';
import { fieldKeys, fieldNames, hourMetric } from './sources-view';
type Body = NonNullable<SharedJournalRead['body']>;
type Copy = Body['headline'];
type Window = Body['timeline']['windows'][number];
const paragraph = (value: string, className = '') => `<p${className ? ` class="${className}"` : ''}>${e(value)}</p>`;
const heading = (value: string) => `<h3>${e(value)}</h3>`;
const manualNames = { timing: '时机', light: '用光', composition: '取景', operation: '操作', film: '胶片', alternative: '备选' };
export const journalManualParts = Object.keys(manualNames) as (keyof typeof manualNames)[];
const levels = ['很低', '偏低', '一般', '较高', '很高'];
const level = (value: number | null) => value === null ? '资料不足' : `${value} / 5 · ${levels[value - 1] ?? '模型判断'}`;
function safeLink(url: string, label: string) {
    return /^https?:\/\//i.test(url) ? `<a href="${e(url)}" target="_blank" rel="noreferrer">${e(label)}</a>` : e(label);
}
export function journalIdentity(journal: SharedJournalRead) {
    return `${journal.location.name} · ${journal.localDate} · ${journal.edition ? editionSlotLabel(journal.edition.slot) : '基础版'} · 北京时间`;
}
export function journalStatus(journal: SharedJournalRead) {
    const status = journal.status === 'preparing'
        ? (scheduledEditionSlot(journal.projectedAt) === null ? '正在准备当地天气与基础版。'
            : journal.latest ? '当地天气已就绪，首期日刊正在准备。' : '正在准备当地天气与首期日刊。')
        : journal.status === 'updating' ? '日刊正在更新，当前阅读天气与摄影基础版。'
            : journal.status === 'storage-unavailable' ? '共享日刊存储暂不可用。'
                : journal.edition ? editionSlotLabel(journal.edition.slot) : '天气与摄影基础版';
    return `${status}${journal.backgroundUpdating ? ' · 后台正在检查或更新' : ''}`;
}
const prose = (text: string) => paragraph(cleanReaderProse(text));
const disclosure = (className: string, label: string, content: string) =>
    content ? `<details class="${className}"><summary>${label}</summary>${content}</details>` : '';
const technicalHtml = (label: string, content: string) => disclosure('detail-tech', label, content);

function evidenceHtml(items: Parameters<typeof mergeTimedNotes>[0], untimed: readonly string[] = []) {
    const grouped = mergeTimedNotes(items);
    const sentences = humanizeDiagnostics([...grouped.map(note => note.text), ...untimed]);
    const technical = new Set(sentences.filter(isTechnicalDiagnostic));
    const ranges = new Map(grouped.map(note => [note.text, note.ranges]));
    const list = (items: string[]) => items.length ? `<ul>${items.map(text => {
        const times = ranges.get(text);
        return `<li>${e(text)}${times ? `<small class="detail-evidence-range">适用时段：${e(times.join('、'))}</small>` : ''}</li>`;
    }).join('')}</ul>` : '';
    return disclosure('detail-evidence', '判断依据与气象说明',
        list(sentences.filter(text => !technical.has(text))) +
        technicalHtml('诊断记录', list([...technical])));
}

function knowledgeHtml(body: Body, copies: Copy[]) {
    const keys = new Set(copies.flatMap(copy => copy.knowledgeKeys));
    const entries = new Map(body.knowledge.filter(item => keys.has(item.key)).map(({ key, entry }) => [key, entry]));
    return [...entries.values()].map(entry => `<article class="journal-knowledge">${heading(entry.title)}${paragraph(entry.text)}<p>${e(entry.source.title)} · ${e(entry.source.author)} · ${safeLink(entry.source.permissionUrl, entry.source.permission)}</p>
</article>`).join('');
}

const opportunities = (body: Body) => body.genres.flatMap(g => g.goals.flatMap(goal => goal.opportunities));
function windowName(body: Body, window: Window) {
    return opportunities(body).find(item => item.id === window.opportunityId)?.title ?? genreNames[window.genre];
}

function windowEvidence(body: Body, windows: Window[]) {
    const byId = new Map(opportunities(body).map(item => [item.id, item]));
    const decisions = new Map(body.fusion.windowDecisions?.map(d => [d.windowId, d.reason]));
    const judgments = new Map(body.fusion.opportunities.map(item => [item.id, item.reason]));
    return windows.map(window => {
        const opportunity = byId.get(window.opportunityId);
        const decision = decisions.get(window.id);
        const judgment = judgments.get(window.opportunityId);
        return { range: window.range, notes: [
            ...window.reasons, ...window.blockers, ...(opportunity?.reasons ?? []), ...(opportunity?.unknowns ?? []),
            ...(judgment ? [judgment] : []), ...(decision ? [decision] : []),
        ] };
    });
}

function genreStateHtml(genre: Body['genres'][number], body: Body) {
    const { label, tone } = genreDisplayState(genre, body.timeline.windows);
    return `<span data-state-tone="${tone}">${label}</span>`;
}

function lightSequenceHtml(body: Body) {
    const items = body.lightSequence.map(c => ({
        range: c.range,
        notes: [c.phase === 'night' ? '夜间' : lightCharacterLabel(c.directDiffuse.value),
            contrastLabel(c.contrast.value), transparencyLabel(c.transparency.value)].join(' · '),
    }));
    const groups: typeof items = [];
    for (const item of items) {
        const previous = groups.at(-1);
        if (previous && previous.notes === item.notes && Date.parse(previous.range.end) === Date.parse(item.range.start))
            previous.range = { ...previous.range, end: item.range.end };
        else groups.push({ ...item });
    }
    return notes(groups.map(item => `${range(item.range)} · ${item.notes}`));
}

function windowLabel(window: Window) {
    return `${windowStatusNames[window.status]}${window.status === 'ongoing' ? ` · 剩余 ${Math.round(window.remainingMinutes)} 分钟` : ''}`;
}
const timelineAction = '<button type="button" class="paper-action" data-detail="timeline">全部时段与当天记录</button>';

function windowLink(body: Body, window: Window) {
    const badge = qualificationBadge(window.qualification);
    const tone = window.qualification === 'blocked' ? 'risk'
        : window.qualification === 'unknown' || window.status === 'past' ? 'muted'
            : window.short ? 'warn' : 'good';
    const id = e(window.id);
    return `<button type="button" class="journal-window" id="paper-window-${id}" data-detail="window-${id}" data-window-id="${id}">
<span class="journal-window-time">${e(range(window.range))}</span><strong>${e(genreNames[window.genre])} · ${e(windowName(body, window))}</strong>
<span class="state-pill" data-state-tone="${tone}">${e(windowStatusNames[window.status])}</span>${badge ? `<span class="window-qualification">${e(badge)}</span>` : ''}</button>`;
}

function windowGroup(body: Body, label: string, ids: string[], empty: string) {
    const rows = ids.flatMap(id => body.timeline.windows.find(w => w.id === id) ?? []);
    return `<section><h4>${label}${rows.length > 3 ? ` <small>共 ${rows.length} 段</small>` : ''}</h4>
${rows.length ? `<div class="journal-window-cards">${rows.slice(0, 3).map(window => windowLink(body, window)).join('')}</div>` : paragraph(empty)}</section>`;
}

function emptyWindowStatus(body: Body, briefing: Briefing) {
    const windows = body.timeline.windows;
    if (body.risks.some(risk => risk.code !== 'air-quality') && !windows.some(window => window.qualification === 'eligible' && window.status !== 'past'))
        return '今日户外受天气风险限制，转室内或窗边取景。';
    if (windows.length && windows.every(window => window.status === 'past')) {
        const tomorrow = calculateSolarEvents(shanghaiDate(briefing.hours[23].end), briefing.location);
        if (tomorrow.morningBlue) return `今日自然光时段已结束。明早清晨蓝调 ${range(tomorrow.morningBlue)}。`;
        if (tomorrow.sunrise) return `今日自然光时段已结束。明早日出 ${time(tomorrow.sunrise)}。`;
        return '今日自然光时段已结束。';
    }
    return '今日暂无符合条件的主推或等待时段。';
}

export function journalTimelineHtml(briefing: Briefing, journal: SharedJournalRead, selectedHour: number) {
    const body = journal.body!;
    const { windows, mainWindowIds, waitingWindowIds } = body.timeline;
    const empty = !mainWindowIds.length && !waitingWindowIds.length;
    return `<section class="journal-timeline" data-reading-anchor="timeline" aria-label="全天拍摄时间轴">
<div class="journal-timeline-heading">
<h3>一天的天气与拍摄时段</h3>
<span>现在 ${e(time(journal.projectedAt))} · 北京时间</span>
${empty ? '' : timelineAction}
</div>
${journalSkyTimelineHtml(briefing, journal.projectedAt, selectedHour)}
${opportunityTracksHtml(windows, Date.parse(briefing.hours[0].start), window => windowName(body, window))}
${timelineLegendHtml(windows)}
${empty ? `<div class="journal-window-empty">${paragraph(emptyWindowStatus(body, briefing))}${timelineAction}</div>` :
        `<div class="journal-window-groups">${windowGroup(body, '接下来可拍', mainWindowIds, '暂无主推拍摄时段。')}${windowGroup(body, '值得等待', waitingWindowIds, '暂无推荐等待时段。')}</div>`}
</section>`;
}

const shortDiagnostics = new Map([
    ['缺少同来源的直射与散射辐射配对数据', '直射与散射辐射未配对'],
    ['缺少相邻时段同源预报，该段光线变化未知', '相邻时段缺少同源预报'],
    ['远方受光云层位置超出高空预报覆盖范围', '高空预报未覆盖远方受光云层'],
    ['多家天气预报在该时段结论分歧较大', '部分时段多源预报分歧'],
]);

function footerUnknownSummary(body: Body, briefing: Briefing) {
    const conflicts = fieldKeys.filter(key => briefing.hours.some(hour => hourMetric(hour, key).state === 'conflict'))
        .map(key => `${fieldNames[key]}多源分歧`);
    const unknowns = humanizeDiagnostics(body.unknowns)
        .filter(item => !isTechnicalDiagnostic(item))
        .map(item => item.replace(/[。.]$/u, ''))
        .map(item => shortDiagnostics.get(item) ?? item)
        .filter(item => item && !(conflicts.length && item === '部分时段多源预报分歧'));
    const items = [...new Set([...conflicts, ...unknowns])];
    return items.slice(0, 2).join('；') + (items.length > 2 ? `等 ${items.length} 项` : '');
}

export function journalNewspaperHtml(b: Briefing, journal: SharedJournalRead, selectedHour: number) {
    const body = journal.body!;
    const sunset = body.sunset;
    const azimuth = b.solar.sunset ? calculateSolarPosition(b.solar.sunset, b.location).azimuth : null;
    const footerSummary = footerUnknownSummary(body, b);
    return `<article class="newspaper plain journal-paper" id="newspaper" tabindex="-1" aria-label="逐光日刊，今天的拍摄天气" data-edition="${e(journal.edition?.id ?? 'foundation')}">
<div class="masthead">
<div class="ear">拍摄地点<strong>${e(b.location.name)}</strong>
<span>${e(b.location.administrativePath.join(' · '))}</span>
</div>
<div class="mast-title">
<h1>逐光日刊</h1>
<p>THE HIKARI DAILY</p>
</div>
<div class="ear right">今日日落<strong>${e(time(b.solar.sunset))}</strong>
<span>日出 ${e(time(b.solar.sunrise))}</span>
</div>
</div>
<div class="dateline">
<span>${e(b.localDate)} · ${e(journalStatus(journal))}</span>
<span>${journal.contentGeneratedAt ? `内容生成 ${e(time(journal.contentGeneratedAt))} · ` : ''}天气检查 ${e(time(journal.weatherCheckedAt))}</span>
</div>
<header class="headline" data-reading-anchor="headline">
<h2>${e(body.headline.short)}</h2>${paragraph(body.lead.short, 'lead')}${body.risks.length ? `<div class="briefing-risk" role="note">${notes(body.risks.map(r => r.message))}</div>` : ''}</header>${journalTimelineHtml(b, journal, selectedHour)}<div class="news-grid journal-columns">
<section data-reading-anchor="light">
<h3 class="column-title">今日光线</h3>${prose(body.light.short)}
${lightMiniTableHtml(body, journal.projectedAt)}
${currentWeatherGridHtml(b, journal.projectedAt)}
<button type="button" class="paper-action" data-detail="overview">光线变化与完整依据</button>
</section>
<section class="genre-column" data-reading-anchor="genres">
<h3 class="column-title">拍摄提案</h3>
<dl class="genre-summary">${body.genres.map(genre => {
        const { label, tone } = genreDisplayState(genre, body.timeline.windows);
        return `<div>
<dt><button type="button" class="genre-trigger" data-detail="advice-${genre.genre}">${genreNames[genre.genre]}</button>
<span class="state-pill" data-state-tone="${tone}">${label}</span></dt>
<dd>${prose(genre.advice.short)}</dd>
</div>`;
    }).join('')}</dl>
<button type="button" class="paper-action paper-action-primary" data-nav="book">翻开外拍手册 →</button>
</section>
<section class="sun-column" data-reading-anchor="sunset">
<h3 class="column-title">晚霞观察</h3>
${sunset.overall.level === null ? '<strong class="opportunity opportunity-muted state-pill" data-state-tone="muted">资料不足</strong>' :
        `<strong class="opportunity opportunity-assessed state-pill">${e(level(sunset.overall.level))}</strong>`}
${prose(sunset.copy.short)}
<div class="sunset-diagram">${sunsetCompassSvg(sunset, b.solar, azimuth)}
<dl class="sunset-facts">
<div><dt class="sunset-ray-key">日落方位</dt><dd>${azimuth === null ? '未知' : `${Math.round(azimuth) % 360}°`}</dd></div>
${sunset.peak ? `<div><dt class="sunset-sector-key">局部峰值</dt><dd>${e(time(sunset.peak.at))} · ${e(sunset.peak.azimuthRange.join('–'))}°<br>仰角 ${e(sunset.peak.elevationRange.join('–'))}°</dd></div>` :
        '<div><dt>局部峰值方向</dt><dd>未知</dd></div>'}
</dl></div>
${sunset.peak ? sunsetElevationHtml(sunset.peak) : ''}
<p class="sunset-evaluation">评价时段 <span>${e(sunset.evaluationRanges.map(range).join('、') || '未知')}</span></p>
<button type="button" class="paper-action" data-detail="sunset">方向、变化与模型依据</button>
</section>
</div>
<footer class="paper-footer">
<button type="button" class="paper-action" data-detail="sources">数据与出处</button>${footerSummary ? `<span>${e(footerSummary)}</span>` : ''}</footer>
</article>`;
}
export function journalWindowHtml(journal: SharedJournalRead, id: string) {
    const body = journal.body!;
    const window = body.timeline.windows.find(w => w.id === id);
    if (!window)
        return `<h2>该时段已更新</h2>${paragraph('新一期已重新安排拍摄时段。')}${journalTimelineDetailHtml(journal)}`;
    const opportunity = opportunities(body).find(o => o.id === window.opportunityId);
    const badge = qualificationBadge(window.qualification);
    const status = [windowLabel(window), badge, window.short ? '短时机会' : null].filter(Boolean).join(' · ');
    const coverage = notes(window.weatherCoverage.map(row => `${row.evidenceId} · ${row.validRange ? range(row.validRange) : time(row.validTime)} · 原生 ${row.nativeStepSeconds === null ? '未知' : `${row.nativeStepSeconds / 60} 分钟`} · 输出 ${row.outputStepSeconds === null ? '未知' : `${row.outputStepSeconds / 60} 分钟`}`));
    return `<h2>${e(windowName(body, window))} · ${e(range(window.range))}</h2>
${paragraph(journalIdentity(journal), 'note')}${paragraph(status)}
${window.status === 'ongoing' && window.remainingRange ? paragraph(`余下时段 ${range(window.remainingRange)}`) : ''}${window.qualification === 'blocked' ? paragraph('改从室内取景，用窗框收拢主体和背景。') : opportunity ? paragraph(opportunity.action) : ''}
${window.astronomicalRanges.length ? heading('天文时段') + notes(window.astronomicalRanges.map(r => `${r.phase === 'golden' ? '黄金' : '蓝调'} ${range(r.range)}`)) : ''}
${evidenceHtml(windowEvidence(body, [window]))}
${technicalHtml('预报时段与粒度', coverage + heading('证据标识') + notes(window.evidenceIds) + notes(humanizeDiagnostics(opportunity?.approximations ?? [])))}`;
}
export function journalTimelineDetailHtml(journal: SharedJournalRead) {
    const body = journal.body!;
    const windows = body.timeline.windows;
    return `<h2>全天拍摄时段</h2>${paragraph(journalIdentity(journal), 'note')}${prose(body.timeline.introduction.full)}
${windows.map(w => `<section>${windowLink(body, w)}</section>`).join('') || paragraph('当天缺少可评价的拍摄时段。')}
${evidenceHtml(windowEvidence(body, windows))}`;
}
export function journalAdviceHtml(journal: SharedJournalRead, genre: Genre) {
    const body = journal.body!, item = body.genres.find(g => g.genre === genre)!;
    const windows = body.timeline.windows.filter(w => w.genre === genre);
    const byId = new Map(windows.map(w => [w.id, w]));
    const goals = item.goals.map(goal => `<section>${heading(goal.opportunities[0]?.title ?? '拍摄目标')}${prose(goal.copy.full)}
${goal.windowIds.flatMap(id => byId.get(id) ?? []).map(w => windowLink(body, w)).join('')}</section>`).join('');
    const manual = journalManualParts.map(part => `<section data-copy-id="${e(item.manual[part].id)}">${heading(manualNames[part])}${prose(item.manual[part].full)}</section>`).join('');
    const methods = humanizeDiagnostics(item.goals.flatMap(goal => goal.opportunities.flatMap(o => o.approximations)));
    return `<section class="advice-detail" data-advice-genre="${genre}" data-advice-origin="${body.mode}">
<h2>${genreNames[genre]} · 今天怎么拍</h2>${paragraph(journalIdentity(journal), 'note')}${prose(item.advice.full)}
${goals}${manual}${evidenceHtml(windowEvidence(body, windows))}
${technicalHtml('推断方法', notes(methods))}
${knowledgeHtml(body, [item.advice, ...item.goals.map(g => g.copy), ...Object.values(item.manual)])}</section>`;
}
export function journalLightHtml(journal: SharedJournalRead) {
    const body = journal.body!;
    const judgments = body.lightSequence.map(c => ({ range: c.range, notes: [
        ...c.reasons, ...c.contrast.reasons, ...c.transparency.reasons, ...c.change.reasons, ...c.unknowns, ...(c.notes ?? []),
    ] }));
    const methods = humanizeDiagnostics([...body.lightSequence.flatMap(c => c.approximations), ...(journal.modelDetails?.photography.approximations ?? [])]);
    return `<h2>今天的光线与拍摄要点</h2>${paragraph(journalIdentity(journal), 'note')}
${prose(body.headline.full)}${prose(body.lead.full)}${prose(body.light.full)}
${lightSequenceHtml(body)}${evidenceHtml(judgments, journal.modelDetails?.photography.unknowns ?? body.unknowns)}
${technicalHtml('光线推断方法与数据说明', notes(methods))}
${knowledgeHtml(body, [body.headline, body.lead, body.light])}`;
}

type SunsetModel = NonNullable<SharedJournalRead['modelDetails']>['sunset'];
type SunsetFrame = SunsetModel['sequence'][number];
const unknownFrame = (frame: SunsetFrame) => frame.level === null && frame.score === null && frame.directions.every(d => d.score === null);

function sunsetSequenceHtml(sequence: SunsetModel['sequence']) {
    const rows: string[] = [];
    let unknown: SunsetFrame[] = [];
    const flushUnknown = () => {
        if (!unknown.length) return;
        const first = unknown[0];
        const label = range({ start: first.range.start, end: unknown.at(-1)!.range.end });
        rows.push(paragraph([label, '各方向资料不足', qualificationBadge(first.qualification)].filter(Boolean).join(' · ')));
        unknown = [];
    };
    for (const frame of sequence) {
        const previous = unknown.at(-1);
        if (previous && (previous.qualification !== frame.qualification || Date.parse(previous.range.end) !== Date.parse(frame.range.start)))
            flushUnknown();
        if (unknownFrame(frame)) {
            unknown.push(frame);
            continue;
        }
        flushUnknown();
        const label = [range(frame.range), level(frame.level), qualificationBadge(frame.qualification)].filter(Boolean).join(' · ');
        const supported = frame.directions.filter(d => d.score !== null);
        rows.push(`<details><summary>${e(label)}</summary>
${paragraph(`资料覆盖 ${(frame.coverageFraction * 100).toFixed(0)}%${frame.score === null ? '' : ` · 着色天空比例 ${(frame.extent.skyFraction * 100).toFixed(1)}%`}`)}
${notes(supported.map(d => `方位 ${d.azimuthRange.join('–')}° · 资料覆盖 ${(d.coverageFraction * 100).toFixed(0)}%`))}
${supported.length < frame.directions.length ? paragraph('其余方向资料不足。') : ''}</details>`);
    }
    flushUnknown();
    return rows.join('') || paragraph('缺少分时段的晚霞方向资料。');
}

export function journalSunsetHtml(journal: SharedJournalRead) {
    const body = journal.body!, s = body.sunset, model = journal.modelDetails?.sunset;
    const waiting = { worthwhile: '值得等待', nearby: '适合就近观察', none: '暂无等待价值', unknown: '等待价值未知', blocked: '天气风险阻断' };
    const windowRows = s.windows.map(w => {
        const badge = qualificationBadge(w.qualification);
        const state = badge === waiting[w.waitingValue] ? [badge] : [waiting[w.waitingValue], badge];
        return `<section>${heading(`${range(w.range)} · ${windowStatusNames[w.status]}`)}
${paragraph([...state, w.status === 'ongoing' && w.remainingRange ? `剩余 ${range(w.remainingRange)}，${Math.round(w.remainingMinutes)} 分钟` : null].filter(Boolean).join(' · '))}
${paragraph(`全段 ${level(w.level)}${w.remainingLevel !== null && w.remainingLevel !== w.level ? ` · 余下时段 ${level(w.remainingLevel)}` : ''}`)}</section>`;
    });
    const judgments = [
        ...s.windows.map(w => ({ range: w.range, notes: w.blockers })),
        ...(model?.sequence.map(f => ({ range: f.range, notes: [...f.reasons, ...f.blockers, ...f.unknowns] })) ?? []),
    ];
    const technical = model ? technicalHtml('模型方法与技术记录', `
${paragraph(`${model.modelVersion} · ${model.methodVersion} · ${model.parameterVersion}`)}
${paragraph(`计算时间 ${stamp(model.assessedAt)}`)}
${notes(humanizeDiagnostics(model.approximations.map(a => a.description)))}
${model.references.map(ref => `<p>${safeLink(ref.url, ref.id)} · ${e(ref.use)}</p>`).join('')}
<pre>${e(JSON.stringify({
    input: model.input, parameters: model.parameters,
    directionalReadings: model.sequence.map(frame => ({
        range: frame.range, coverageFraction: frame.coverageFraction,
        directions: frame.directions.map(({azimuthRange, score, coverageFraction}) => ({azimuthRange, score, coverageFraction})),
    })),
}, null, 2))}</pre>`) : '';
    return `<h2>晚霞观察 · ${e(level(s.overall.level))}</h2>${paragraph(journalIdentity(journal), 'note')}${prose(s.copy.full)}
${paragraph(`评价时段 ${s.evaluationRanges.map(range).join('、') || '未知'} · 资料覆盖 ${(s.overall.coverageFraction * 100).toFixed(0)}%`)}
${paragraph(s.overall.level === null ? '着色持续时间与天空比例未知。' : `着色持续 ${s.overall.activeMinutes} 分钟 · 天空比例 ${(s.overall.extent.skyFraction * 100).toFixed(1)}%`)}
${s.peak ? paragraph(`局部峰值 ${time(s.peak.at)} · ${level(s.peak.level)} · 方位 ${s.peak.azimuthRange.join('–')}° · 仰角 ${s.peak.elevationRange.join('–')}°`) : paragraph('局部峰值及其方向未知。')}
${heading('等待时段与当天记录')}${windowRows.join('') || paragraph('暂无推荐的晚霞等待时段。')}
${model ? heading('方向与时间变化') + paragraph('方位从正北起顺时针计算，仰角以地平线为零。') + sunsetSequenceHtml(model.sequence) : ''}
${evidenceHtml(judgments, [...(model?.reasons ?? []), ...(model?.unknowns ?? []), body.fusion.sunset.reason])}
${technical}${knowledgeHtml(body, [s.copy])}`;
}
export function journalSourcesHtml(journal: SharedJournalRead, warnings: readonly string[] = []) {
    const body = journal.body;
    const diagnostics = humanizeDiagnostics([...journal.invalidationReasons, ...(body?.unknowns ?? []), ...warnings]);
    const sourceModels = notes(body?.sources.map(source => `${source.provider} · ${source.dataset} · ${source.model}`) ?? []);
    const technical = notes(diagnostics.filter(isTechnicalDiagnostic)) +
        (sourceModels ? heading('来源所用模型') + sourceModels : '') +
        (journal.observer ? `<pre>${e(JSON.stringify(journal.observer, null, 2))}</pre>` : '');
    return `<section class="journal-source-context">
<h2>共享日刊与原始证据</h2>${paragraph(journalIdentity(journal))}<dl>
<dt>当前期次</dt>
<dd>${e(journal.edition ? `${editionSlotScheduleLabel(journal.edition.slot)} · 第 ${journal.edition.edition} 期` : '天气与摄影基础版')}</dd>
<dt>内容生成</dt>
<dd>${e(stamp(journal.contentGeneratedAt))}</dd>
<dt>天气检查</dt>
<dd>${e(stamp(journal.weatherCheckedAt))}</dd>
<dt>当前阅读时间</dt>
<dd>${e(stamp(journal.projectedAt))}</dd>
</dl>${notes(diagnostics.filter(text => !isTechnicalDiagnostic(text)))}
${body ? `${body.sources.map(source => `<article>${heading(`${source.provider} · ${source.dataset}`)}${paragraph(`起报 ${stamp(source.issuedAt)} · 获取 ${stamp(source.fetchedAt)}`)}<p>${safeLink(source.attributionUrl, '来源与署名')}</p>
</article>`).join('')}${knowledgeHtml(body, [body.headline, body.lead, body.light, body.timeline.introduction, body.sunset.copy, ...body.genres.flatMap(g => [g.advice, ...g.goals.map(goal => goal.copy), ...Object.values(g.manual)])])}` : ''}
${technicalHtml('观察点原生序列、时间与来源分歧', technical)}</section>`;
}
export function journalBookHtml(journal: SharedJournalRead) {
    const body = journal.body!;
    return body.genres.map((item, index) => `<article class="spread journal-spread" data-genre="${index}" aria-label="${genreNames[item.genre]}，今天怎么拍">${[journalManualParts.slice(0, 3), journalManualParts.slice(3)].map((parts, side) => `<section class="book-page">
<div class="page-running">
<span>逐光 / 外拍手册</span>
<span>${e(journal.localDate)} · ${journal.edition ? editionSlotLabel(journal.edition.slot) : '基础版'}</span>
</div>${side === 0 ? `<div class="genre-heading">
<h2>${genreNames[item.genre]}</h2>
${genreStateHtml(item, body)}
</div>` : `<h2 class="journal-manual-heading">${genreNames[item.genre]} · 随身笔记</h2>`}${parts.map(part => `<section class="journal-manual-part" data-copy-id="${e(item.manual[part].id)}">${heading(manualNames[part])}${prose(item.manual[part].short)}</section>`).join('')}<button type="button" class="text-button" data-detail="advice-${item.genre}">完整${genreNames[item.genre]}建议与依据 ↗</button>
<div class="page-number">
<span>${side ? '操作 / 胶片 / 备选' : '时机 / 用光 / 取景'}</span>
<span>${index * 2 + side + 1}</span>
</div>
</section>`).join('')}</article>`).join('');
}
export function journalDetailHtml(b: Briefing, journal: SharedJournalRead, kind: string): string | null {
    if (!journal.body)
        return null;
    if (kind.startsWith('window-'))
        return journalWindowHtml(journal, kind.slice(7));
    if (kind === 'timeline')
        return journalTimelineDetailHtml(journal);
    if (kind === 'overview')
        return journalLightHtml(journal) + solarHtml(b);
    if (kind === 'sunset')
        return journalSunsetHtml(journal);
    const genre = bodyGenre(kind);
    return genre ? journalAdviceHtml(journal, genre) : null;
}
function bodyGenre(kind: string): Genre | undefined {
    return (['landscape', 'portrait', 'street'] as const).find(genre => kind === `advice-${genre}`);
}
