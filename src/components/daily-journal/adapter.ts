/**
 * 文件作用：把可读日刊快照填入页面模板，组装报纸、手册、仪表和详情，并提供无脚本阅读内容。
 *
 * 模块调用关系：
 * - 上游调用方：journal-sheet.tsx 生成页面，runtime.ts 获取详情及交互所需的渲染入口。
 * - 下游依赖：journal/template 提供骨架，view 汇集栏目与详情，instruments、sources、graphics 和 html 提供仪表、证据、图表与安全插值。
 */

import { genreNames, genres } from '../../content/journal/genres';
import type { ReadableJournal } from '../../shared/journal-read';
import { escapeHtml as e, time } from './journal/html';
import { deviceHtml, hoursHtml, isDeviceKind, selectedHourCardHtml, visibleDataNote } from './journal/instruments';
import { sourceRecordHtml, sourcesHtml, sourcesNoScriptHtml, staticSourcesHtml } from './journal/sources';
import { template } from './journal/template';
import {
    journalAdviceHtml, journalBookHtml, journalDetailHtml, journalNewspaperHtml,
    journalStaticEditorialHtml, journalStaticWindowsHtml, journalSunsetHtml,
} from './journal/view';

export { genreNames, genres } from '../../content/journal/genres';
export { solarHtml } from './journal/graphics';
export { compactStamp, escapeHtml, notes, range, stamp, time } from './journal/html';
export { deviceHtml, hourDetailHtml, hoursHtml, selectedHourCardHtml, visibleDataNote } from './journal/instruments';
export { sourcesHtml } from './journal/sources';
export { diagramHtml, journalBookHtml as bookHtml } from './journal/view';

export function detailHtml(journal: ReadableJournal, kind: string, hour: number) {
    if (kind.startsWith('windows-')) {
        const ids = new Set(kind.slice(8).split(','));
        const windows = journal.body.timeline.windows.filter(w => ids.has(w.id));
        if (windows.length === 1) kind = 'window-' + windows[0].id;
    }
    const detail = journalDetailHtml(journal, kind);
    if (detail !== null) {
        if (kind === 'timeline' || (kind.startsWith('window') && !detail.includes('detail-window-sheet'))) return detail;
        const label = kind.startsWith('window') ? '剪贴此时段' : kind === 'sunset' ? '剪贴晚霞观察' : kind === 'overview' ? '剪贴今日光线' : '剪贴题材依据';
        const action = `<button type="button" class="clip-action" data-collect-planner="${e(kind)}" data-clip="${e(kind)}">${label}</button>`;
        return detail.replace('</header>', () => action + '</header>');
    }
    if (kind === 'sources') return sourcesHtml(journal);
    if (kind === 'hours') return hoursHtml(journal, hour);
    if (isDeviceKind(kind)) return deviceHtml(journal, kind, hour);
    return '';
}
export function newspaperHtml(journal: ReadableJournal, selectedHour = Number(time(journal.projectedAt).slice(0, 2))) {
    return journalNewspaperHtml(journal, selectedHour);
}

export function interactivePageHtml(b: ReadableJournal, hour = Number(time(b.projectedAt).slice(0, 2))) {
    const r = b.weather.interpretation.hours[hour];
    const dataNote = visibleDataNote(b);
    const replacements: Record<string, string> = {
        WIND_LABEL: e(r.wind.label),
        WIND_SHORT: e(r.wind.short),
        SUN_LABEL: e(r.sun.label),
        LIGHT_LABEL: e(r.light.label),
        LIGHT_SHORT: e(r.light.short),
        SKY_LABEL: e(r.sky.label),
        RAIN_LABEL: e(r.rain.label),
        VISIBILITY_LABEL: e(r.visibility.label),
        AIR_LABEL: e(r.air.label),
        HOUR_READING: e(`${String(hour).padStart(2,'0')} 时，${r.sky.label}，${r.light.label}`),
        SENTENCES: selectedHourCardHtml(r),
        STATE_HIDDEN: b.weather.state==='ready'||!dataNote?' hidden':'',
        NEWSPAPER: newspaperHtml(b,hour),
        BOOK: journalBookHtml(b),
        FULL_ADVICE: `<section class="full-advice-reading" aria-label="三种题材完整建议">${genres.map(g=>journalAdviceHtml(b,g)).join('')}</section>`,
        LOCATION_DATE: e(`${b.location.name} · ${b.localDate}`),
        PLACE: e(b.location.name),
        HOUR: e(time(b.weather.hours[hour].start)),
        HOUR_INDEX: String(hour),
        STATE: e(b.weather.state==='ready'?'':dataNote),
        SOURCE: e(`预报 · ${time(b.weatherCheckedAt)}`),
    };
    return linkReadingSections(template.replace(/@@([A-Z_]+)@@/g,(_,key:string)=>replacements[key]?? ''));
}

export function pageHtml(b: ReadableJournal, hour = Number(time(b.projectedAt).slice(0, 2))) {
    const fallback =
        `<noscript><style>[data-clip],[data-clip-open],#instruments,#bag-front,#desk-light,#bag-light,#handbook,#book-nav,.subscribe-section,.full-advice-reading,.scroll-caption,dialog{display:none!important}.static-reading{width:min(960px,calc(100% - 48px));overflow-wrap:anywhere}.static-reading nav{display:flex;gap:20px;flex-wrap:wrap}.static-reading section{margin-top:28px}.static-reading .detail-toc,.static-reading .timeline-filter-bar,.static-reading .hm-readout{display:none}.static-reading .detail-shell{display:block}.static-reading h2,.static-reading h3{margin:18px 0 10px}</style>` +
        `<section class="empty-state static-reading"><h2>静态阅读说明</h2><nav aria-label="完整日刊目录">${genres.map(g=>`<a href="#static-chapter-${g}">${genreNames[g]}手册</a>`).join('')}<a href="#static-timeline">全部时段</a><a href="#static-sunset">晚霞观察</a><a href="#static-sources">数据与出处</a></nav>` +
        `<p>JavaScript 未启用：以下按顺序保留全部字段与来源；地点搜索和小时切换需要脚本。</p>` +
        `${journalStaticEditorialHtml(b)}` +
        `<section id="static-overview">${detailHtml(b,'overview',hour)}</section>` +
        `${genres.map(g=>`<section id="static-advice-${g}">${journalAdviceHtml(b,g)}</section>`).join('')}` +
        `<section id="static-timeline">${detailHtml(b,'timeline',hour)}${journalStaticWindowsHtml(b)}</section>` +
        `<section id="static-sunset">${journalSunsetHtml(b, false)}</section>` +
        `<section id="static-sources">${staticSourcesHtml(b)}</section>` +
        `<section id="static-hours">${sourcesNoScriptHtml(b)}</section>` +
        `${b.weather.sources.map((_,index)=>`<section id="static-source-${index}">${sourceRecordHtml(b,index)}</section>`).join('')}</section></noscript>`;
    return interactivePageHtml(b, hour) + linkReadingSections(fallback);
}

function linkReadingSections(html: string) {
    // Native anchors expose the same complete reading sections without JavaScript.
    return html.replace(/ id="detail-sec-[^"]+"/g,'').replace(/<button\b([^>]*\bdata-detail="([^"]+)"[^>]*)>([\s\S]*?)<\/button>/g,(_,attributes:string,kind:string,content:string)=>`<a${attributes.replace(/\s*type="button"/,'')} href="#static-${kind}">${content}</a>`)
        .replace(/<button\b([^>]*\bdata-nav="book"[^>]*)>([\s\S]*?)<\/button>/g,(_,attributes:string,content:string)=>`<a${attributes.replace(/\s*type="button"/,'')} href="#static-chapter-${/data-genre-target="(landscape|portrait|street)"/.exec(attributes)?.[1] ?? 'landscape'}">${content}</a>`);
}
