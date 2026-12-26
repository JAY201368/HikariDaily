/**
 * 文件作用：组装日刊头版、三题材时间轴、摄影手册及无脚本栏目，用同一日刊快照编排报纸与手册。
 *
 * 模块调用关系：
 * - 上游调用方：view.ts 重导出各栏目渲染入口供 adapter.ts 使用。
 * - 下游依赖：advice、schedule、light-sunset、sources 和 graphics 提供栏目与图表，film-illustration 提供胶卷示例，shared 的日刊契约与刊期工具及 domain/solar 支持正文和天文展示。
 */

import { genreNames, genres } from '../../../content/journal/genres';
import { calculateSolarPosition } from '../../../domain/solar';
import type { Genre } from '../../../domain/types';
import type { GenreColumn } from '../../../shared/journal-editorial';
import type { ReadableJournal, SharedJournalRead } from '../../../shared/journal-read';
import { editionSlotLabel, scheduledEditionSlot } from '../../../shared/journal-schedule';
import { genreStateHtml } from './advice';
import { type Body, level } from './detail-shell';
import { filmIllustrationHtml, filmLabel } from './film-illustration';
import { genreDisplayState, humanizeDiagnostics, isTechnicalDiagnostic } from './format';
import {
    currentWeatherGridHtml,
    journalSkyTimelineHtml,
    lightMiniTableHtml,
    opportunityTracksHtml,
    roundSunsetBearing,
    sunsetCompassSvg,
    sunsetElevationHtml,
    timelineLegendHtml,
    windowStatusNames,
} from './graphics';
import { escapeHtml as e, notes, paragraph, range, time } from './html';
import { sunsetSummaryHtml } from './light-sunset';
import { emptyWindowStatus, timelineLightPeriods, windowOpen } from './schedule';
import { fieldKeys, fieldNames, hourMetric } from './sources';
import { buildUnifiedWindowSlots, chronological, type UnifiedWindowSlot } from './windows';

const heading = (value: string) => `<h3>${e(value)}</h3>`;

const timelineAction = '<button type="button" class="paper-action" data-detail="timeline">全部时段与当天记录 →</button>';

export function journalTimelineHtml(journal: ReadableJournal, selectedHour: number, slots = buildUnifiedWindowSlots(journal.body)) {
    const body = journal.body;
    const { windows, mainWindowIds, waitingWindowIds } = body.timeline;
    const empty = !mainWindowIds.length && !waitingWindowIds.length;
    const periods = timelineLightPeriods(journal.localDate, journal.observer.solar);
    const percentOfDay = (ms: number) => (ms - periods[0].startMs) / 86_400_000 * 100;
    const bounds = periods.map(p => [p.key, percentOfDay(p.startMs), percentOfDay(p.endMs)]);
    return `<section class="journal-timeline" data-period-bounds="${e(JSON.stringify(bounds))}" data-reading-anchor="timeline" aria-label="全天拍摄时间轴">
<div class="journal-timeline-heading">
<h3>一天的天气与拍摄时段</h3>
<span>现在 ${e(time(journal.projectedAt))} · 北京时间</span>
${empty ? '' : timelineAction}
</div>
<div class="tl-period-bar"><div class="tl-overview-mini" aria-hidden="true"></div>
<div class="tl-period-tabs" role="group" aria-label="分时阅读">${periods.map(p => `<button type="button" data-paper-period="${p.key}" aria-pressed="false">${p.label}<small>${p.hint}</small></button>`).join('')}</div></div>
${journalSkyTimelineHtml(journal, selectedHour)}
${opportunityTracksHtml(slots, Date.parse(journal.weather.hours[0].start))}
<p class="tl-period-empty" hidden>该时段暂无拍摄机会</p>
${timelineLegendHtml(windows)}
<div class="mobile-paper-links"><button type="button" data-paper-anchor="light">今日光线 ↓</button><button type="button" data-paper-anchor="sunset">晚霞观察 ↓</button></div>
${empty ? `<div class="journal-window-empty">${paragraph(emptyWindowStatus(journal))}${timelineAction}</div>` : ''}
</section>`;
}

const shortDiagnostics = new Map([
    ['缺少同来源的直射与散射辐射配对数据', '直射与散射辐射未配对'],
    ['缺少相邻时段同源预报，该段光线变化未知', '相邻时段缺少同源预报'],
    ['远方受光云层位置超出高空预报覆盖范围', '高空预报未覆盖远方受光云层'],
    ['多家天气预报在该时段结论分歧较大', '部分时段多源预报分歧'],
]);

function footerUnknownSummary(journal: ReadableJournal) {
    const { body } = journal;
    const conflicts = fieldKeys.filter(key => journal.weather.hours.some(hour => hourMetric(hour, key).state === 'conflict'))
        .map(key => `${fieldNames[key]}多源分歧`);
    const unknowns = humanizeDiagnostics(body.unknowns)
        .filter(item => !isTechnicalDiagnostic(item))
        .map(item => item.replace(/[。.]$/u, ''))
        .map(item => shortDiagnostics.get(item) ?? item)
        .filter(item => item && !(conflicts.length && item === '部分时段多源预报分歧'));
    const items = [...new Set([...conflicts, ...unknowns])];
    return items.slice(0, 2).join('；') + (items.length > 2 ? `等 ${items.length} 项` : '');
}

function editorialNotice(journal: SharedJournalRead) {
    if (journal.weatherOnly) return journal.latest ? '本期为天气与摄影数据版。' : '正在准备当地天气数据。';
    if (journal.editorialDisabled) return '本站编辑部今日暂歇笔墨（站点尚未启用 AI 撰稿），本期以天气与摄影数据版为您播报光影与气象预报。';
    if (scheduledEditionSlot(journal.projectedAt) === null) return '夜色还未退场，总编与编辑部也在等第一杯早茶落肚。晨刊将于北京时间 08:00 开始编印；在这之前，今日光线、气象图谱与候选拍摄时段已经提前就位，早起赶光的您不妨先按图索骥。';
    if (journal.status === 'preparing') return journal.latest
        ? '编辑部正伏案赶稿，本期总编手记与外拍专栏正在准备中，墨迹稍干便为您呈上；此刻光线图谱与候选时段已先一步就位。'
        : '当地天气与首期日刊正在准备中，编辑部已架好机器，还请稍坐片刻。';
    if (journal.status === 'updating') return '最新一轮气象电报已送达案头，本期日刊正在更新修订，请稍候片刻。';
    return '案头暂未收到本期已发布的总编手记与外拍专栏，今日光线、天气与候选拍摄时段均已整理在侧，请先查阅。';
}

function candidateSummary(body: Body, item: Body['genres'][number], slots: UnifiedWindowSlot[], chips = false) {
    const windows = slots.filter(w => w.genre === item.genre && w.qualification === 'eligible' && !w.short && w.status !== 'past')
        .sort((a, b) => Number(b.isMain) - Number(a.isMain) || Number(b.status === 'ongoing') - Number(a.status === 'ongoing') || chronological(a, b));
    if (!windows.length) {
        const state = genreDisplayState(item, body.timeline.windows);
        return paragraph(state.tone === 'good' ? '当前没有合格的待拍时段。' : state.label, 'journal-window-note');
    }
    const selected = windows.slice(0, 3).map(w => {
        const full = range(w.range);
        const remaining = w.status === 'ongoing' && w.remainingRange ? range(w.remainingRange) : full;
        return { w, label: remaining === full ? full : `余下 ${remaining}` };
    });
    if (chips) return `<div class="journal-time-strip" aria-label="候选拍摄时段">${selected.map(({ w, label }) => windowOpen(w, label, 'window-time-chip', true)).join('')}</div>`;
    return `<dl class="journal-candidate-list">${selected.map(({ w, label }) => `<div><dt>${windowOpen(w, label, 'window-time-chip')}</dt><dd>${e(w.title)} · ${e(windowStatusNames[w.status])}</dd></div>`).join('')}</dl>`;
}

function dispatchPlaceholder(journal: SharedJournalRead) {
    return `<section class="journal-dispatch journal-dispatch-placeholder" data-reading-anchor="dispatch"><h3 class="column-title">今日总编手记</h3><aside class="editorial-notice"><strong>编辑部留言</strong>${paragraph(editorialNotice(journal))}</aside></section>`;
}

function bookGuide(body: Body, slots: UnifiedWindowSlot[]) {
    return `<section class="journal-book-guide" data-reading-anchor="genres" aria-label="外拍手册导览"><h3 class="column-title">外拍手册导览</h3>
${body.genres.map(item => {
        const windows = guideWindows(slots, item.genre);
        const total = windows.length;
        const chips = windows.slice(0, 3).map(group => {
            return `<button type="button" class="window-time-chip" data-genre="${item.genre}" data-detail="${e(group.detailKey)}" data-window-id="${e(group.primaryId)}" aria-label="${e(`${genreNames[item.genre]} · ${range(group.range)} · ${group.title}`)}"><time>${e(range(group.range))}</time><span>${e(group.title)}</span></button>`;
        }).join('');
        return `<article class="journal-guide-item" data-genre="${item.genre}"><div class="journal-guide-head"><strong>${genreNames[item.genre]}</strong>${genreStateHtml(item, body)}<button type="button" class="journal-guide-open" data-nav="book" data-genre-target="${item.genre}" aria-label="${e(`翻开${genreNames[item.genre]}外拍手册`)}">翻开手册 →</button></div>
${body.editorial ? `<p class="journal-guide-summary">${e(body.editorial.frontPage.genreHighlights[item.genre])}</p>` : ''}
${total ? `<div class="journal-guide-windows" aria-label="${genreNames[item.genre]}候选拍摄时段">${chips}${total > 3 ? '<button type="button" class="window-time-chip window-time-more" data-detail="timeline">其余 ' + (total - 3) + ' 段 →</button>' : ''}</div>` : ''}</article>`;
    }).join('')}</section>`;
}

function guideWindows(slots: UnifiedWindowSlot[], genre: Genre) {
    const candidates = slots.filter(w => w.genre === genre && w.status !== 'past' && w.qualification === 'eligible');
    const eligible = candidates.some(w => !w.short) ? candidates.filter(w => !w.short) : candidates;
    return eligible.sort((a, b) => Number(b.isMain) - Number(a.isMain) || Number(b.isWaiting) - Number(a.isWaiting) ||
        Number(a.short) - Number(b.short) || Number(b.status === 'ongoing') - Number(a.status === 'ongoing') || chronological(a, b));
}

export function journalNewspaperHtml(journal: ReadableJournal, selectedHour: number) {
    const body = journal.body;
    const slots = buildUnifiedWindowSlots(body);
    const risks = journal.weather.interpretation.risks;
    const sunset = body.sunset;
    const azimuth = journal.observer.solar.sunset ? calculateSolarPosition(journal.observer.solar.sunset, journal.location).azimuth : null;
    const footerSummary = footerUnknownSummary(journal);
    return `<article class="newspaper plain journal-paper" id="newspaper" tabindex="-1" aria-label="逐光日刊，今天的拍摄天气" data-edition="${e(journal.edition?.id ?? 'data-only')}">
<button type="button" class="clip-brass clip-paper" data-clip-open aria-label="打开剪贴夹">剪贴夹</button><div class="masthead">
<div class="ear">拍摄地点<strong>${e(journal.location.name)}</strong>
<span>${e(journal.location.administrativePath.join(' · '))}</span>
</div>
<div class="mast-title">
<h1>逐光日刊</h1>
<p>THE HIKARI DAILY</p>
</div>
<div class="ear right">今日日落<strong>${e(time(journal.observer.solar.sunset))}</strong>
<span>日出 ${e(time(journal.observer.solar.sunrise))}</span>
</div>
</div>
<div class="dateline">
<span>${e(journal.localDate)} · ${e(journal.edition ? editionSlotLabel(journal.edition.slot) : '天气与摄影数据版')}</span>
<span>${journal.contentGeneratedAt ? `内容生成 ${e(time(journal.contentGeneratedAt))} · ` : ''}天气检查 ${e(time(journal.weatherCheckedAt))}</span>
</div>
<header class="headline" data-reading-anchor="headline">
<h2>${e(body.editorial?.frontPage.headline ?? `${journal.location.name}天气与拍摄时段`)}</h2>${risks.length ? `<div class="briefing-risk" role="note">${notes(risks.map(r => r.text))}</div>` : ''}</header>
${journalTimelineHtml(journal, selectedHour, slots)}
<div class="journal-editorial-grid">
<div class="journal-editorial-main${body.editorial ? '' : ' journal-editorial-main-placeholder'}">
${body.editorial ? `<section class="journal-dispatch" data-reading-anchor="dispatch"><h3 class="column-title">今日总编手记<button type="button" class="clip-snips" aria-label="摘录今日总编手记" data-clip="dispatch"></button></h3>${body.editorial.frontPage.paragraphs.map(p => paragraph(p)).join('')}</section>` : dispatchPlaceholder(journal)}
${bookGuide(body, slots)}
${body.editorial ? '' : '<div class="journal-col-finial" aria-hidden="true">◆</div>'}
</div>
<div class="journal-atlas"><section data-reading-anchor="light">
<h3 class="column-title">今日光线<button type="button" class="clip-snips" aria-label="摘录今日光线" data-clip="overview"></button></h3>
${lightMiniTableHtml(body, journal.projectedAt)}
${currentWeatherGridHtml(journal)}
<button type="button" class="clip-action" data-clip="hours|${Number(time(journal.projectedAt).slice(0,2))}">摘录当前天气</button>
<button type="button" class="paper-action" data-detail="overview">光线变化与辐射图表 →</button>
</section>
<section class="sun-column" data-reading-anchor="sunset">
<h3 class="column-title">晚霞观察<button type="button" class="clip-snips" aria-label="摘录晚霞观察" data-clip="sunset"></button></h3>
${sunset.overall.level === null ? '<strong class="opportunity opportunity-muted state-pill" data-state-tone="muted">资料不足</strong>' :
        `<strong class="opportunity opportunity-assessed state-pill">${e(level(sunset.overall.level))}</strong>`}
${sunsetSummaryHtml(sunset, body.risks)}
<div class="sunset-diagram">${sunsetCompassSvg(sunset, journal.observer.solar, azimuth)}
<dl class="sunset-facts">
<div><dt class="sunset-ray-key">日落方位</dt><dd>${azimuth === null ? '未知' : `${roundSunsetBearing(azimuth)}°`}</dd></div>
${sunset.peak ? `<div><dt class="sunset-sector-key">局部峰值</dt><dd>${e(time(sunset.peak.at))} · ${sunset.peak.level}/5 · ${e(sunset.peak.azimuthRange.join('–'))}°</dd></div>` :
        '<div><dt>局部峰值方向</dt><dd>未知</dd></div>'}
</dl></div>
${sunset.peak ? sunsetElevationHtml(sunset.peak) : ''}
<p class="sunset-evaluation">评价时段 <span>${e(sunset.evaluationRanges.map(range).join('、') || '未知')}</span></p>
<button type="button" class="paper-action" data-detail="sunset">晚霞热力图与模型依据 →</button>
</section></div>
</div>
${footerSummary ? `<footer class="paper-footer"><span>${e(footerSummary)}</span></footer>` : ''}
</article>`;
}

function chapterSections(genre: Genre, chapter: GenreColumn) {
    return chapter.sections.map((section, i) => `<section class="journal-manual-part"><h3>${e(section.heading)}<button type="button" data-clip="section|${genre}|${i}" aria-label="摘录本节" class="clip-snips"></button></h3>${section.paragraphs.map((p, j) => `<p data-copy-id="${genre}:section-${i}-${j}">${e(p)}</p>`).join('')}</section>`).join('');
}

// Authored handbook diagrams are independent of journal weather data.
const diagramArt = {
      horizon:'<path d="M15 143H355M20 151H350M40 143V116H72V143M260 143V102H284V143"/><path d="M40 143Q185-45 330 143" stroke-dasharray="4 5" opacity=".4"/><path d="M192 65H273M214 50H300M78 82H146" stroke="#943b2d" stroke-width="6" stroke-linecap="round"/><circle cx="301" cy="115" r="15" fill="#d7b33e"/><path d="M285 126L193 145M283 116L100 132" stroke="#943b2d" stroke-dasharray="4 4"/><text x="19" y="175">东</text><text x="319" y="175">西 · 日落</text><text x="126" y="25">本地云层 ≠ 远方光路</text>',
      portrait:'<circle cx="183" cy="78" r="28"/><path d="M183 106V148M183 121L145 144M183 121L217 144M169 148L157 171M193 148L204 171"/><circle cx="303" cy="43" r="20" fill="#d7b33e"/><path d="M279 61L211 88M271 44L211 65M284 76L219 112" stroke="#943b2d" stroke-dasharray="5 4"/><path d="M57 41L91 148H126L91 41Z" fill="#27251f" opacity=".12"/><text x="24" y="24">开放阴影 · 柔光备选</text><text x="226" y="174">太阳可见时再用侧逆光</text>',
      street:'<path d="M28 20V150H345M64 20V118H131V20M181 20V90H235V20M290 20V125H333V20"/><path d="M131 118L216 164H162L64 118M235 90L340 144H301L181 90" fill="#27251f" opacity=".15"/><circle cx="172" cy="104" r="9"/><path d="M172 113V139M172 120L159 130M172 120L187 129M172 138L163 153M172 138L183 153"/><path d="M41 171L308 171" stroke="#943b2d" stroke-dasharray="4 5"/><text x="31" y="193">云隙直射出现时，等主体走入亮处</text>'
};

export function diagramHtml(genre: Genre) {
    const kind = genre === 'landscape' ? 'horizon' : genre;
    const caption = kind === 'horizon' ? '日落与云层的方向关系示意。'
        : kind === 'portrait' ? '受光关系示意。' : '街头投影与人物构图示意。';
    return `<figure class="diagram" data-diagram="${kind}"><svg viewBox="0 0 370 205" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><g>${diagramArt[kind]}</g><style>text{font:11px sans-serif;fill:#686355;stroke:none}</style></svg><figcaption>${caption}</figcaption></figure>`;
}

export function journalBookHtml(journal: ReadableJournal) {
    const body = journal.body;
    const slots = buildUnifiedWindowSlots(body);
    const identity = `${e(journal.localDate)} · ${journal.edition ? editionSlotLabel(journal.edition.slot) : '天气与摄影数据版'}`;
    return genres.map((genre, index) => {
        const item = body.genres.find(g => g.genre === genre)!;
        const name = genreNames[genre], chapter = body.editorial?.chapters[genre];
        const film = chapter?.film;
        const visual = `<div class="journal-manual-visual">${diagramHtml(genre)}<button type="button" class="clip-snips" aria-label="摘录受光示意图" data-clip="diagram|${genre}"></button></div>`;
        const opening = chapter ? candidateSummary(body, item, slots, true) + `<p class="chapter-lead" data-copy-id="${genre}:lead">${e(chapter.lead)}</p>` + visual
            : visual + `<section class="chapter-candidates">${heading('候选拍摄时段')}${candidateSummary(body, item, slots)}</section>`;
        const article = chapter && film ? chapterSections(genre, chapter) +
            `<section class="journal-film-card" data-copy-id="${genre}:film"><h3>胶片装填<button type="button" data-clip="film|${genre}" aria-label="摘录胶片建议" class="clip-snips"></button></h3><div class="journal-film-row">${filmIllustrationHtml(film)}<div><strong>${e(filmLabel(film))}</strong>${paragraph(film.note)}</div></div></section>`
            : `<aside class="editorial-notice"><strong>${body.editorial ? '本篇待补印' : '天气与摄影数据版'}</strong>${paragraph(body.editorial ? '本期已出刊，题材专栏将单独补印。' : editorialNotice(journal))}</aside>`;
        return `<article class="spread journal-spread" data-genre="${index}" aria-label="${name}，今天怎么拍">
<section class="book-page">
<div class="page-running"><span>逐光 / 外拍手册</span><span>${identity}</span></div>
<div class="genre-heading"><h2>${name}</h2>${genreStateHtml(item, body)}${chapter ? `<button type="button" class="clip-action" data-clip="chapter|${genre}">摘录整章</button>` : ''}</div>
<div class="journal-page-content">${opening}</div>
<div class="page-number"><span>${name} · 外拍专栏</span><span>${index * 2 + 1}</span></div>
</section>
<section class="book-page">
<div class="page-running"><span>外拍手册 / ${name}</span><span>${identity}</span></div>
<div class="journal-page-content">${article}</div>
<button type="button" class="paper-action journal-page-link" data-detail="advice-${genre}">查看本题材气象依据与参考知识 →</button>
<div class="page-number"><span>${name} · 外拍专栏</span><span>${index * 2 + 2}</span></div>
</section>
</article>`;
    }).join('');
}

export function journalStaticEditorialHtml(journal: ReadableJournal) {
    const body = journal.body, front = body.editorial?.frontPage;
    const slots = buildUnifiedWindowSlots(body);
    const dispatch = front ? `<h2>${e(front.headline)}</h2>${heading('今日总编手记')}${front.paragraphs.map(p => paragraph(p)).join('')}
<dl>${genres.map(genre => `<div><dt><a href="#static-chapter-${genre}">${genreNames[genre]}</a></dt><dd>${e(front.genreHighlights[genre])}</dd></div>`).join('')}</dl>` : dispatchPlaceholder(journal);
    return `<section id="static-dispatch">${dispatch}</section>` +
        genres.map(genre => {
            const chapter = body.editorial?.chapters[genre];
            return `<section id="static-chapter-${genre}"><h2>${genreNames[genre]} · 外拍手册</h2>${chapter ?
                paragraph(chapter.lead) + chapterSections(genre, chapter) + heading('胶片装填') + paragraph(filmLabel(chapter.film)) + paragraph(chapter.film.note)
                : paragraph(body.editorial ? '本篇待补印' : editorialNotice(journal)) + candidateSummary(body, body.genres.find(g => g.genre === genre)!, slots)}</section>`;
        }).join('');
}
