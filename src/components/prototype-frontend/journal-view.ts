import type { Briefing, Genre } from '../../domain/types';
import type { SharedJournalRead } from '../../shared/journal-read';
import { editionSlotLabel, editionSlotScheduleLabel, scheduledEditionSlot } from '../../shared/journal-schedule';
import { renderJournalCopy } from '../../content/journal';
import { escapeHtml as e, genreNames, notes, range, solarHtml, stamp, time } from './adapter';
type Body = NonNullable<SharedJournalRead['body']>;
type Copy = Body['headline'];
type Window = Body['timeline']['windows'][number];
const paragraph = (value: string, className = '') => `<p${className ? ` class="${className}"` : ''}>${e(value)}</p>`;
const heading = (value: string) => `<h3>${e(value)}</h3>`;
const statusNames = { future: '未开始', ongoing: '进行中', past: '已结束' };
const qualificationNames = { eligible: '天气条件可用', blocked: '天气风险阻断', unknown: '天气资格未知' };
const genreStates = { available: '有可拍时段', blocked: '天气风险阻断', 'short-only': '仅有短时机会', 'no-opportunity': '暂无可推荐机会', unknown: '判断资料不足' };
const manualNames = { timing: '时机', light: '用光', composition: '取景', operation: '操作', film: '胶片', alternative: '备选' };
export const journalManualParts = Object.keys(manualNames) as (keyof typeof manualNames)[];
const levels = ['很低', '偏低', '一般', '较高', '很高'];
const level = (value: number | null) => value === null ? '未知' : `${value} / 5 · ${levels[value - 1] ?? '融合判断'}`;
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
function copyHtml(body: Body, copy: Copy, full = false) {
    return (full ? `<details>
<summary>纸面短段</summary>${paragraph(copy.short)}</details>` : '') + renderJournalCopy(body, copy, full ? 'full' : 'short').split('\n').map(text => paragraph(text)).join('');
}
function knowledgeHtml(body: Body, copies: Copy[]) {
    const keys = new Set(copies.flatMap(copy => copy.knowledgeKeys));
    return body.knowledge.filter(item => keys.has(item.key)).map(({ entry }) => `<article class="journal-knowledge">${heading(entry.title)}${paragraph(entry.text)}${paragraph(`${entry.source.title} · ${entry.source.author} · ${entry.locator} · 版本 ${entry.source.version}`)}<p>${safeLink(entry.source.permissionUrl, entry.source.permission)}</p>
</article>`).join('');
}
function windowName(body: Body, window: Window) {
    return body.genres.flatMap(g => g.goals).flatMap(g => g.opportunities).find(item => item.id === window.opportunityId)?.title ?? genreNames[window.genre];
}
function windowLabel(window: Window) {
    return `${statusNames[window.status]}${window.status === 'ongoing' ? ` · 剩余 ${Math.round(window.remainingMinutes)} 分钟` : ''}`;
}
function windowLink(body: Body, window: Window) {
    return `<button type="button" class="journal-window text-button" data-detail="window-${e(window.id)}" data-window-id="${e(window.id)}">
<span>${e(range(window.range))} · ${e(windowLabel(window))}</span>
<strong>${e(genreNames[window.genre])} · ${e(windowName(body, window))} ↗</strong>${window.qualification !== 'eligible' ? `<span>${qualificationNames[window.qualification]}</span>` : ''}</button>`;
}
function windowGroup(body: Body, label: string, ids: string[], empty: string) {
    const rows = ids.flatMap(id => body.timeline.windows.find(w => w.id === id) ?? []);
    return `<section>${heading(label)}${rows.length ? rows.slice(0, 3).map(window => windowLink(body, window)).join('') + (rows.length > 3 ? `<button type="button" class="text-button" data-detail="timeline">其余 ${rows.length - 3} 段与完整依据 ↗</button>` : '') : paragraph(empty)}</section>`;
}
export function journalTimelineHtml(journal: SharedJournalRead, weatherTimeline: string) {
    const body = journal.body!;
    return `<section class="journal-timeline" data-reading-anchor="timeline" aria-label="全天拍摄时间轴">
<div class="journal-timeline-heading">
<h3>一天的天气与拍摄时段</h3>
<span>现在 ${e(time(journal.projectedAt))} · 北京时间</span>
</div>${weatherTimeline}<div class="journal-solar-ranges">${(['morningBlue', 'morningGolden', 'eveningGolden', 'eveningBlue'] as const).map((key, index) => `<span>${['清晨蓝调', '清晨黄金', '傍晚黄金', '傍晚蓝调'][index]} ${e(range(journal.observer?.solar[key] ?? null))}</span>`).join('')}</div>
<div class="journal-window-groups">${windowGroup(body, '接下来可拍', body.timeline.mainWindowIds, '当前没有符合资格的主推时段。')}${windowGroup(body, '值得等待', body.timeline.waitingWindowIds, '当前没有符合资格的等待时段。')}</div>
<button type="button" class="text-button" data-detail="timeline">全部时段与当天记录 ↗</button>
</section>`;
}
export function journalNewspaperHtml(b: Briefing, journal: SharedJournalRead, weatherTimeline: string) {
    const body = journal.body!;
    const sunset = body.sunset;
    const current = b.interpretation.hours[Number(time(journal.projectedAt).slice(0, 2))];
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
<h2>${e(body.headline.short)}</h2>${paragraph(body.lead.short, 'lead')}${body.risks.length ? `<div class="briefing-risk" role="note">${notes(body.risks.map(r => r.message))}</div>` : ''}</header>${journalTimelineHtml(journal, weatherTimeline)}<div class="news-grid journal-columns">
<section data-reading-anchor="light">
<h3 class="column-title">今日光线</h3>${copyHtml(body, body.light)}<p class="journal-current">${e(time(journal.projectedAt))} · ${e(current.sky.label)} · ${e(current.temperature.label)}<br>${e(current.wind.label)} · ${e(current.visibility.label)}</p>
<button type="button" class="text-button" data-detail="overview">光线变化与完整依据 ↗</button>
</section>
<section class="genre-column" data-reading-anchor="genres">
<h3 class="column-title">拍摄提案</h3>
<dl class="genre-summary">${body.genres.map(g => `<div>
<dt>
<button type="button" class="text-button" data-detail="advice-${g.genre}">${genreNames[g.genre]} ↗</button>
<span>${genreStates[g.state.state]}</span>
</dt>
<dd>${copyHtml(body, g.advice)}</dd>
</div>`).join('')}</dl>
<button type="button" class="text-button" data-nav="book">翻开外拍手册 →</button>
</section>
<section class="sun-column" data-reading-anchor="sunset">
<h3 class="column-title">晚霞观察</h3>
<strong class="opportunity">${e(level(sunset.overall.level))}</strong>${copyHtml(body, sunset.copy)}${sunset.peak ? paragraph(`局部峰值 ${time(sunset.peak.at)} · 方位 ${sunset.peak.azimuthRange.join('–')}° · 仰角 ${sunset.peak.elevationRange.join('–')}°`) : paragraph('局部峰值方向未知。')}${paragraph('方位从正北起顺时针计算。', 'note')}<button type="button" class="text-button" data-detail="sunset">方向、变化与模型依据 ↗</button>
</section>
</div>
<footer class="paper-footer">
<button type="button" class="text-button" data-detail="sources">数据与出处 ↗</button>${journal.body?.unknowns.length ? '<span>部分资料缺失，具体字段见完整依据。</span>' : ''}</footer>
</article>`;
}
export function journalWindowHtml(journal: SharedJournalRead, id: string) {
    const body = journal.body!;
    const window = body.timeline.windows.find(w => w.id === id);
    if (!window)
        return `<h2>该时段已更新</h2>${paragraph('新一期已重新安排拍摄时段。')}${journalTimelineDetailHtml(journal)}`;
    const opportunity = body.genres.flatMap(g => g.goals).flatMap(g => g.opportunities).find(o => o.id === window.opportunityId);
    const decision = body.fusion.windowDecisions?.find(d => d.windowId === id);
    return `<h2>${e(windowName(body, window))} · ${e(range(window.range))}</h2>${paragraph(journalIdentity(journal), 'note')}${paragraph(`${windowLabel(window)} · ${qualificationNames[window.qualification]}${window.short ? ' · 短时机会' : ''}`)}${window.remainingRange ? paragraph(`可用时段 ${range(window.remainingRange)}`) : ''}${opportunity ? paragraph(opportunity.action) : ''}${heading('天气与判断依据')}${notes(window.reasons)}${notes(window.blockers)}${opportunity ? notes([...opportunity.reasons, ...opportunity.unknowns, ...opportunity.approximations]) : ''}${decision ? paragraph(decision.reason) : ''}${heading('天文时段')}${notes(window.astronomicalRanges.map(r => `${r.phase === 'golden' ? '黄金' : '蓝调'} ${range(r.range)}`))}${heading('预报时段与粒度')}${notes(window.weatherCoverage.map(row => `${row.evidenceId} · ${row.validRange ? range(row.validRange) : time(row.validTime)} · 原生 ${row.nativeStepSeconds === null ? '未知' : `${row.nativeStepSeconds / 60} 分钟`} · 输出 ${row.outputStepSeconds === null ? '未知' : `${row.outputStepSeconds / 60} 分钟`}`))}${heading('证据标识')}${notes(window.evidenceIds)}`;
}
export function journalTimelineDetailHtml(journal: SharedJournalRead) {
    const body = journal.body!;
    return `<h2>全天拍摄时段</h2>${paragraph(journalIdentity(journal), 'note')}${copyHtml(body, body.timeline.introduction, true)}${body.timeline.windows.map(w => `<section>${windowLink(body, w)}${notes(w.blockers)}</section>`).join('') || paragraph('当天没有可评价的拍摄时段。')}`;
}
export function journalAdviceHtml(journal: SharedJournalRead, genre: Genre) {
    const body = journal.body!, item = body.genres.find(g => g.genre === genre)!;
    return `<section class="advice-detail" data-advice-genre="${genre}" data-advice-origin="${body.mode}">
<h2>${genreNames[genre]} · 今天怎么拍</h2>${paragraph(journalIdentity(journal), 'note')}${copyHtml(body, item.advice, true)}${item.goals.map(goal => `<section>${heading(goal.opportunities[0]?.title ?? '拍摄目标')}${copyHtml(body, goal.copy, true)}${goal.windowIds.flatMap(id => body.timeline.windows.find(w => w.id === id) ?? []).map(w => windowLink(body, w)).join('')}</section>`).join('')}${journalManualParts.map(part => `<section data-copy-id="${e(item.manual[part].id)}">${heading(manualNames[part])}${copyHtml(body, item.manual[part], true)}</section>`).join('')}${knowledgeHtml(body, [item.advice, ...item.goals.map(g => g.copy), ...Object.values(item.manual)])}</section>`;
}
export function journalLightHtml(journal: SharedJournalRead) {
    const body = journal.body!;
    return `<h2>今天的光线与拍摄要点</h2>${paragraph(journalIdentity(journal), 'note')}${copyHtml(body, body.headline, true)}${copyHtml(body, body.lead, true)}${copyHtml(body, body.light, true)}${body.lightSequence.map(c => `<section>${heading(range(c.range))}${notes(c.reasons)}${notes(c.unknowns)}${notes(c.approximations)}${notes(c.notes ?? [])}</section>`).join('')}${notes(body.unknowns)}`;
}
export function journalSunsetHtml(journal: SharedJournalRead) {
    const body = journal.body!, s = body.sunset, model = journal.modelDetails?.sunset;
    const waiting = { worthwhile: '值得等待', nearby: '适合就近观察', none: '暂无等待价值', unknown: '等待价值未知', blocked: '天气风险阻断' };
    return `<h2>晚霞观察 · ${e(level(s.overall.level))}</h2>${paragraph(journalIdentity(journal), 'note')}${copyHtml(body, s.copy, true)}${paragraph(`评价时段 ${s.evaluationRanges.map(range).join('、') || '未知'} · 资料覆盖 ${(s.overall.coverageFraction * 100).toFixed(0)}%`)}${paragraph(`整体表现 ${level(s.overall.level)} · ${s.overall.level === null ? '着色持续与天空比例未知' : `着色持续 ${s.overall.activeMinutes} 分钟 · 天空比例 ${(s.overall.extent.skyFraction * 100).toFixed(1)}%`}`)}${s.peak ? paragraph(`局部峰值 ${time(s.peak.at)} · ${level(s.peak.level)} · 方位 ${s.peak.azimuthRange.join('–')}° · 仰角 ${s.peak.elevationRange.join('–')}°`) : paragraph('局部峰值及其方向未知。')}${heading('等待时段与当天记录')}${s.windows.map(w => `<section>${heading(`${range(w.range)} · ${statusNames[w.status]}`)}${paragraph(`${waiting[w.waitingValue]} · ${qualificationNames[w.qualification]}${w.remainingRange ? ` · 剩余 ${range(w.remainingRange)}，${Math.round(w.remainingMinutes)} 分钟` : ''}`)}${paragraph(`全段 ${level(w.level)} · 剩余 ${level(w.remainingLevel)}`)}${notes(w.blockers)}</section>`).join('') || paragraph('当前没有可推荐的晚霞等待时段。')}${model ? `${heading('方向与时间变化')}${paragraph('方位从正北起顺时针计算，仰角以地平线为零。')}${model.sequence.map(frame => `<details>
<summary>${e(time(frame.at))} · ${e(level(frame.level))} · ${e(qualificationNames[frame.qualification])}</summary>${paragraph(`时段 ${range(frame.range)} · 资料覆盖 ${(frame.coverageFraction * 100).toFixed(0)}% · ${frame.score === null ? '着色天空比例未知' : `天空比例 ${(frame.extent.skyFraction * 100).toFixed(1)}%`}`)}${notes(frame.reasons)}${notes(frame.blockers)}${notes(frame.unknowns)}<dl>${frame.directions.map(direction => `<div>
<dt>方位 ${e(direction.azimuthRange.join('–'))}°</dt>
<dd>${direction.score === null ? '判断未知' : `强度 ${direction.score.toFixed(3)}`} · 覆盖 ${(direction.coverageFraction * 100).toFixed(0)}%</dd>
</div>`).join('')}</dl>
</details>`).join('')}${heading('模型与方法')}${paragraph(`${model.modelVersion} · ${model.methodVersion} · ${model.parameterVersion}`)}${paragraph(`计算时间 ${stamp(model.assessedAt)}`)}${notes(model.reasons)}${notes(model.unknowns)}${notes(model.approximations.map(a => a.description))}<details>
<summary>计算参数与输入身份</summary>
<pre>${e(JSON.stringify({ input: model.input, parameters: model.parameters }, null, 2))}</pre>
</details>${model.references.map(ref => `<p>${safeLink(ref.url, ref.id)} · ${e(ref.use)}</p>`).join('')}` : ''}${knowledgeHtml(body, [s.copy])}`;
}
export function journalSourcesHtml(journal: SharedJournalRead) {
    const body = journal.body;
    return `<section class="journal-source-context">
<h2>共享日刊与原始证据</h2>${paragraph(journalIdentity(journal))}<dl>
<dt>当前期次</dt>
<dd>${e(journal.edition ? `${editionSlotScheduleLabel(journal.edition.slot)} · 第 ${journal.edition.edition} 期` : '天气与摄影基础版')}</dd>
<dt>内容生成</dt>
<dd>${e(stamp(journal.contentGeneratedAt))}</dd>
<dt>天气检查</dt>
<dd>${e(stamp(journal.weatherCheckedAt))}</dd>
<dt>阅读投影</dt>
<dd>${e(stamp(journal.projectedAt))}</dd>
</dl>${notes(journal.invalidationReasons)}${body ? `${notes(body.unknowns)}${body.sources.map(source => `<article>${heading(`${source.provider} · ${source.dataset}`)}${paragraph(`模型 ${source.model} · 起报 ${stamp(source.issuedAt)} · 获取 ${stamp(source.fetchedAt)}`)}<p>${safeLink(source.attributionUrl, '来源与署名')}</p>
</article>`).join('')}${knowledgeHtml(body, [body.headline, body.lead, body.light, body.timeline.introduction, body.sunset.copy, ...body.genres.flatMap(g => [g.advice, ...g.goals.map(goal => goal.copy), ...Object.values(g.manual)])])}` : ''}${journal.observer ? `<details>
<summary>观察点原生序列、时间与来源分歧</summary>
<pre>${e(JSON.stringify(journal.observer, null, 2))}</pre>
</details>` : ''}</section>`;
}
export function journalBookHtml(journal: SharedJournalRead) {
    const body = journal.body!;
    return body.genres.map((item, index) => `<article class="spread journal-spread" data-genre="${index}" aria-label="${genreNames[item.genre]}，今天怎么拍">${[journalManualParts.slice(0, 3), journalManualParts.slice(3)].map((parts, side) => `<section class="book-page">
<div class="page-running">
<span>逐光 / 外拍手册</span>
<span>${e(journal.localDate)} · ${journal.edition ? editionSlotLabel(journal.edition.slot) : '基础版'}</span>
</div>${side === 0 ? `<div class="genre-heading">
<h2>${genreNames[item.genre]}</h2>
<span>${genreStates[item.state.state]}</span>
</div>` : `<h2 class="journal-manual-heading">${genreNames[item.genre]} · 随身笔记</h2>`}${parts.map(part => `<section class="journal-manual-part" data-copy-id="${e(item.manual[part].id)}">${heading(manualNames[part])}${paragraph(part === 'timing' ? renderJournalCopy(body, item.manual[part], 'short') : item.manual[part].short)}</section>`).join('')}<button type="button" class="text-button" data-detail="advice-${item.genre}">完整${genreNames[item.genre]}建议与依据 ↗</button>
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
