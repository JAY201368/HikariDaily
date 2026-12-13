/**
 * 文件作用：驱动日刊详情弹窗的打开、返回、焦点和滚动恢复，处理时段筛选、热图及逐时来源表交互。
 *
 * 模块调用关系：
 * - 上游调用方：daily-journal/runtime.ts 创建并协调详情控制器。
 * - 下游依赖：journal/sources 提供来源表和单元格详情，dom 与 shared/modal-lock 管理 DOM 和弹窗锁，hour-loupe 提供小时放大镜，shared/journal-read 提供快照类型。
 */

import type { ReadableJournal } from '../../../shared/journal-read';
import { lockModalPage, unlockModalPage } from '../../shared/modal-lock';
import { sourceGroups, sourceRecordHtml, sourceTableHtml, sourceMetricHtml, groupFor, fieldKeys, type FieldKey, type SourceGroup } from '../journal/sources';
import { $, $$, clamp, cloneInert, el, readingAnchor, type JournalMode, type Listen, type ReadingAnchor } from './dom';
import { mountHourLoupe } from './hour-loupe';

function timelineSelection(root: HTMLElement) {
  return {
    timelineGenre: root.querySelector<HTMLElement>('[data-timeline-genre][aria-pressed="true"]')?.dataset.timelineGenre,
    timelinePeriod: root.querySelector<HTMLElement>('[data-timeline-period][aria-pressed="true"]')?.dataset.timelinePeriod,
  };
}

export function applyTimelineFilters(root: HTMLElement, genre?: string, period?: string) {
  const selected = timelineSelection(root);
  genre ??= selected.timelineGenre ?? 'all';
  period ??= selected.timelinePeriod ?? 'all';
  for (const button of root.querySelectorAll<HTMLElement>('[data-timeline-genre]')) {
    button.setAttribute('aria-pressed', String(button.dataset.timelineGenre === genre));
  }
  for (const button of root.querySelectorAll<HTMLElement>('[data-timeline-period]')) {
    button.setAttribute('aria-pressed', String(button.dataset.timelinePeriod === period));
  }
  const filtered = genre !== 'all' || period !== 'all';
  const reset = root.querySelector<HTMLButtonElement>('[data-timeline-toolbar-reset]');
  if (reset) reset.hidden = !filtered;
  let count = 0;
  for (const schedule of root.querySelectorAll('.timeline-detail-sheet .window-schedule')) {
    const rows = [...schedule.querySelectorAll<HTMLTableRowElement>('tr[data-opportunity-row]')];
    for (const row of rows) {
      const chips = [...row.querySelectorAll<HTMLElement>('[data-window-periods]')];
      for (const chip of chips) {
        const periods = (chip.dataset.windowPeriods ?? '').split(' ');
        chip.hidden = period !== 'all' && !periods.includes(period);
      }
      const matches = chips.filter(chip => !chip.hidden).length;
      row.hidden = (genre !== 'all' && row.dataset.windowGenre !== genre) || !matches;
      if (!row.hidden) count += matches;
      for (const risk of row.querySelectorAll<HTMLElement>('[data-schedule-risk-periods]')) {
        risk.hidden = period !== 'all' && !risk.dataset.scheduleRiskPeriods?.split(' ').includes(period);
      }
    }
    for (const group of schedule.querySelectorAll<HTMLElement>('.schedule-genre-group')) {
      group.hidden = !group.querySelector('tr[data-opportunity-row]:not([hidden])');
    }
    schedule.querySelector<HTMLElement>('[data-timeline-filter-empty]')!.hidden = !filtered || rows.some(row => !row.hidden);
  }
  const status = root.querySelector<HTMLElement>('[data-timeline-filter-status]');
  const message = filtered ? `符合当前筛选的拍摄时段共 ${count} 段。` : `共 ${count} 段拍摄记录。`;
  if (status && status.textContent !== message) status.textContent = message;
}

function detailShortLabel(kind:string,fallback='上一页') {
  const labels:Record<string,string>={overview:'天气概览',timeline:'拍摄时段',sources:'数据与出处',sunset:'晚霞观察',hours:'24 小时明细',wind:'风温湿说明',direction:'太阳位置说明',light:'光线说明',weather:'天色与空气说明','advice-landscape':'风光气象依据','advice-portrait':'人像气象依据','advice-street':'街拍气象依据'};
  return kind.startsWith('window-')||kind.startsWith('windows-')?'时段详情':labels[kind]??fallback;
}
type DetailHistoryEntry={kind:string;label:string;scroll:number;expanded:number[];timelineGenre?:string;timelinePeriod?:string;focusSelector:string|null};
type SourceReturn={top:number;left:number;selector:string;expanded:number[]};
type SourceView={kind:'overview'|'table'}|{kind:'metric';field:FieldKey|'light';hour:number}|{kind:'record';recordIndex:number};
export type DetailSnapshot = {
  kind: string;
  scroll: number;
  opener: string | null;
  anchor: ReadingAnchor | null;
  expanded: number[];
  history?: DetailHistoryEntry[];
  timelineGenre?: string;
  timelinePeriod?: string;
  tableLeft?: number;
  tableTop?: number;
  sourceView?: SourceView;
  sourceGroup?: SourceGroup;
  sourceFilter?: boolean;
  sourceOverview?: SourceReturn;
  sourceTable?: SourceReturn;
  hour?: number | null;
  sourceId?: string;
};

type DetailDialogOptions = {
  journal: ReadableJournal;
  mode: Pick<JournalMode, 'mobilePortrait' | 'staticMode' | 'reducedMotion'>;
  getHour: () => number;
  setHour: (hour: number) => void;
  renderDetail: (kind: string, hour: number) => string;
  renderHourDetail: (hour: number) => string;
  findHandbookOpener: (kind: string) => HTMLElement | null;
};

export function createDetailDialog(on: Listen, {
  journal, mode, getHour, setHour, renderDetail: renderDetailHtml, renderHourDetail, findHandbookOpener,
}: DetailDialogOptions) {
  const detailHolder = Symbol('detail-dialog');
  const newspaper = $('#newspaper');
  let detailOpener: HTMLElement | null = null;
  let activeDetail = '';
  let detailHistory: DetailHistoryEntry[] = [];
  let pendingRestore: DetailSnapshot | null = null;

  let loupe:ReturnType<typeof mountHourLoupe>|undefined;
  let sourceGroup:SourceGroup='weather', sourceFilter=false;
  let sourceView:SourceView={kind:'overview'};
  type SourcePosition=SourceReturn & {html:string;focus:string;label:string};
  let sourceOverview:SourcePosition|null=null,sourceTable:SourcePosition|null=null;
  const sourcePositions=new Map<string,SourcePosition>();
  let sourceReturnId=0;
  function sourcePosition(button:HTMLElement):SourcePosition {
    const dialog=$<HTMLDialogElement>('#detail');
    const token=`source-return-${++sourceReturnId}`;button.id=token;
    const { sourceJump, sourceHour, sourceCell, sourceRecord } = button.dataset;
    const selector = sourceJump ? `[data-source-jump="${CSS.escape(sourceJump)}"][data-source-hour="${CSS.escape(sourceHour ?? '')}"]` :
      sourceCell ? `[data-source-cell="${CSS.escape(sourceCell)}"][data-source-hour="${CSS.escape(sourceHour ?? '')}"]` :
      sourceRecord !== undefined ? `[data-source-record="${CSS.escape(sourceRecord)}"]` : '[data-source-table]';
    return {html:$('#detail-body').innerHTML,top:dialog.scrollTop,left:dialog.querySelector('.source-table-scroll')?.scrollLeft??0,
      focus:token,label:$('#detail .dialog-top span').textContent??'',selector,expanded:expandedDetails(dialog)};
  }
  function expandedDetails(root: HTMLElement) {
    return $$<HTMLDetailsElement>('details', root).flatMap((node, index) => node.open ? [index] : []);
  }
  function restoreExpanded(root: HTMLElement, expanded: number[]) {
    $$<HTMLDetailsElement>('details', root).forEach((node, index) => { node.open = expanded.includes(index); });
  }
  function rebuildSourcePosition(saved: SourceReturn | undefined, fallback: string) {
    const button = detailBody.querySelector<HTMLElement>(saved?.selector ?? fallback) ??
      detailBody.querySelector<HTMLElement>(fallback);
    if (!button) return null;
    if (saved) restoreExpanded(detailBody, saved.expanded);
    const position = sourcePosition(button);
    return saved ? { ...position, top: saved.top, left: saved.left } : position;
  }
  function sourceReturn(position: SourcePosition | null): SourceReturn | undefined {
    if (!position) return undefined;
    const { top, left, selector, expanded } = position;
    return { top, left, selector, expanded };
  }
  function showSource(html:string,label='24 小时数据表'){
    tocJump=null;
    $('#detail-body').innerHTML=html;
    syncSourceScrollHint();
    $('#detail .dialog-top span').textContent=`逐光 · ${label}`;
    const heading=$('#detail-body h2');heading.id='detail-title';heading.setAttribute('tabindex','-1');
    syncDetailBackButton();
    syncDialogLayout();
    $<HTMLDialogElement>('#detail').scrollTop=0;heading.focus({preventScroll:true});
  }
  function restoreSource(saved:SourcePosition|null){
    syncDetailBackButton();
    if(!saved)return;
    tocJump=null;
    $('#detail-body').innerHTML=saved.html;
    syncSourceScrollHint();
    $('#detail .dialog-top span').textContent=saved.label;
    syncDialogLayout();
    const button=document.getElementById(saved.focus);
    const region=$<HTMLDialogElement>('#detail').querySelector('.source-table-scroll');if(region)region.scrollLeft=saved.left;
    $<HTMLDialogElement>('#detail').scrollTop=saved.top;
    if(button?.hasAttribute('data-source-cell')) focusSourceCell(button);else button?.focus({preventScroll:true});
    pinSourceHeader();syncDetailToc();
  }
  function syncSourceScrollHint(){
    const hint=detailBody.querySelector<HTMLElement>('.source-scroll-hint');
    const region=hint?.nextElementSibling;
    if(hint&&region)hint.hidden=region.scrollWidth<=region.clientWidth;
  }
  function focusSourceCell(cell:HTMLElement|null){
    if(!cell)return;
    const table=cell.closest('[data-source-group-table]');
    table?.querySelector<HTMLElement>('[data-source-cell][tabindex="0"]')?.setAttribute('tabindex','-1');
    cell.tabIndex=0;
    cell.focus({preventScroll:true});
    cell.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
  }
  function pinSourceHeader(){
    const dialog=$<HTMLDialogElement>('#detail'),table=dialog.querySelector<HTMLTableElement>('.source-data .source-table');
    if(!table?.tHead)return;
    const top=table.getBoundingClientRect().top+(table.caption?.offsetHeight??0);
    const offset=Math.max(0,Math.min(dialog.getBoundingClientRect().top+stickyFilterInset()-top,table.offsetHeight-table.tHead.offsetHeight-(table.caption?.offsetHeight??0)));
    for(const cell of table.tHead.querySelectorAll<HTMLElement>('th'))cell.style.transform=`translateY(${offset}px)`;
  }
  const detailDialog = $<HTMLDialogElement>('#detail');
  const detailBody = $('#detail-body');
  const detailBack = $<HTMLButtonElement>('#detail-back');
  let tocJump: { section: HTMLElement; top: number; reached: boolean } | null = null;

  function syncDetailBackButton() {
    delete detailBack.dataset.detailBack;
    delete detailBack.dataset.sourceBack;
    const previous = detailHistory.at(-1);
    if (activeDetail === 'sources' && (sourceView.kind === 'table' || sourceView.kind === 'record')) {
      detailBack.textContent = '← 返回来源说明';
      detailBack.dataset.sourceBack = 'overview';
    } else if (activeDetail === 'sources' && sourceView.kind === 'metric') {
      detailBack.textContent = '← 返回数据表';
      detailBack.dataset.sourceBack = 'table';
    } else if (previous) {
      detailBack.textContent = `← 返回${previous.label}`;
      detailBack.dataset.detailBack = 'true';
    } else {
      detailBack.textContent = '';
    }
    detailBack.hidden = !detailBack.textContent;
  }

  function markDetailSection(id: string) {
    for (const link of $$<HTMLButtonElement>('[data-toc-target]', detailBody)) {
      if (link.dataset.tocTarget === id) {
        link.setAttribute('aria-current', 'location');
        const toggle = detailBody.querySelector('.detail-toc-toggle');
        if (toggle) toggle.textContent = `目录 · ${link.textContent} ▾`;
      }
      else link.removeAttribute('aria-current');
    }
  }

  function stickyFilterInset() {
    if (!mode.mobilePortrait && !detailBody.querySelector('.detail-shell, .sources-sheet')) return 0;
    const bar = detailBody.querySelector<HTMLElement>('.timeline-filter-bar');
    const toggle = mode.mobilePortrait ? detailBody.querySelector<HTMLElement>('.detail-toc-toggle') : null;
    return detailDialog.clientTop + $('.dialog-top', detailDialog).offsetHeight + (bar?.offsetHeight ?? toggle?.offsetHeight ?? 0);
  }

  function syncDetailToc() {
    if (!detailDialog.open || !detailBody.querySelector('.detail-toc')) return;
    if (tocJump?.section.isConnected) {
      const atDestination = Math.abs(detailDialog.scrollTop - tocJump.top) < 2;
      if (!tocJump.reached || atDestination) {
        tocJump.reached = atDestination;
        return;
      }
    }
    tocJump = null;
    const sections = $$<HTMLElement>('[data-detail-section]', detailBody);
    const viewport = detailDialog.getBoundingClientRect();
    const viewportTop = viewport.top + stickyFilterInset();
    const boundary = viewportTop + 28;
    const leading = sections.findLast(section => section.getBoundingClientRect().top <= boundary);
    const { scrollTop, scrollHeight, clientHeight } = detailDialog;
    // A compact drawer can reach its end before the next heading reaches the reading line.
    const atEnd = scrollTop > 0 && scrollHeight - clientHeight - scrollTop < 2;
    const lastVisible = atEnd ? sections.findLast(section => {
      const { top, bottom } = section.getBoundingClientRect();
      return top < viewport.bottom && bottom > viewportTop;
    }) : undefined;
    const current = lastVisible ?? leading ?? sections[0];
    if (current?.dataset.detailSection) markDetailSection(current.dataset.detailSection);
  }

  function filterTimeline(genre?: string, period?: string) {
    tocJump = null;
    applyTimelineFilters(detailBody, genre, period);
    syncDetailToc();
  }

  const heatmapCell = (target: EventTarget | null) => target instanceof Element
    ? target.closest<HTMLButtonElement>('[data-hm-info]') : null;

  function showHeatmapReading(table: HTMLTableElement, preview?: HTMLButtonElement | null) {
    const caption = table.closest('section')?.querySelector<HTMLElement>('[data-heatmap-readout]');
    if (!caption) return;
    const cell = preview ?? table.querySelector<HTMLButtonElement>('[data-hm-info][aria-pressed="true"]');
    table.querySelector('.hm-cell.is-inspected')?.classList.remove('is-inspected');
    cell?.classList.add('is-inspected');
    const reading = cell?.dataset.hmInfo ?? '尚未选定方格';
    if (caption.textContent !== reading) caption.textContent = reading;
  }

  function setHeatmapTabStop(table: HTMLTableElement, cell: HTMLButtonElement) {
    const previous = table.querySelector<HTMLButtonElement>('[data-hm-info][tabindex="0"]');
    if (previous && previous !== cell) previous.tabIndex = -1;
    cell.tabIndex = 0;
  }

  on(detailDialog, 'click', event => {
    if (!(event.target instanceof Element)) return;
    const toggle = detailBody.querySelector<HTMLElement>('.detail-toc-toggle');
    if (toggle?.contains(event.target)) {
      toggle.setAttribute('aria-expanded', String(toggle.getAttribute('aria-expanded') !== 'true'));
      return;
    }
    const jump = event.target.closest<HTMLElement>('[data-jump-hour]');
    if (jump) { scrollMatrix(jump.dataset.jumpHour === 'selected' ? loupe?.selected ?? getHour() : Number(jump.dataset.jumpHour), true); return; }
    const toc = event.target.closest<HTMLButtonElement>('[data-toc-target]');
    const id = toc?.dataset.tocTarget;
    if (id) {
      toggle?.setAttribute('aria-expanded','false');
      const section = detailBody.querySelector<HTMLElement>(`[data-detail-section="${CSS.escape(id)}"]`);
      const heading = section?.querySelector<HTMLElement>('h3, h4');
      if (!section || !heading) return;
      const top = clamp(detailDialog.scrollTop + section.getBoundingClientRect().top - detailDialog.getBoundingClientRect().top - stickyFilterInset() - 14,
        0, Math.max(0, detailDialog.scrollHeight - detailDialog.clientHeight));
      tocJump = { section, top, reached: Math.abs(detailDialog.scrollTop - top) < 2 };
      heading.focus({ preventScroll: true });
      detailDialog.scrollTo({ top, behavior: mode.staticMode || mode.reducedMotion ? 'instant' : 'smooth' });
      markDetailSection(id);
      return;
    }
    const filter = event.target.closest<HTMLButtonElement>('[data-timeline-genre], [data-timeline-period]');
    if (filter) filterTimeline(filter.dataset.timelineGenre, filter.dataset.timelinePeriod);
    if (event.target.closest('[data-timeline-reset]')) {
      filterTimeline('all', 'all');
      detailBody.querySelector<HTMLButtonElement>('[data-timeline-genre="all"]')?.focus({ preventScroll: true });
    }
    const cell = heatmapCell(event.target);
    const table = cell?.closest('table');
    if (cell && table) {
      table.querySelector('[data-hm-info][aria-pressed="true"]')?.setAttribute('aria-pressed','false');
      cell.setAttribute('aria-pressed','true');
      setHeatmapTabStop(table, cell);
      showHeatmapReading(table, cell);
    }
  });
  on(detailDialog, 'pointerover', event => {
    if (event.pointerType !== 'mouse') return;
    const cell = heatmapCell(event.target);
    const table = cell?.closest('table');
    if (cell && table) showHeatmapReading(table, cell);
  });
  on(detailDialog, 'pointerout', event => {
    if (event.pointerType !== 'mouse') return;
    const table = heatmapCell(event.target)?.closest('table');
    if (table && !table.contains(heatmapCell(event.relatedTarget))) {
      showHeatmapReading(table, table.querySelector<HTMLButtonElement>('[data-hm-info]:focus'));
    }
  });
  on(detailDialog, 'focusin', event => {
    if (tocJump && event.target instanceof Node && !tocJump.section.contains(event.target)) tocJump = null;
    const cell = heatmapCell(event.target);
    const table = cell?.closest('table');
    if (cell && table) {
      setHeatmapTabStop(table, cell);
      showHeatmapReading(table, cell);
    }
  });
  on(detailDialog, 'focusout', event => {
    const table = heatmapCell(event.target)?.closest('table');
    if (table && !table.contains(heatmapCell(event.relatedTarget))) showHeatmapReading(table);
  });
  on(detailDialog, 'scroll', () => { pinSourceHeader(); syncDetailToc(); }, { passive: true });
  // Interrupt an in-flight directory jump when the reader takes over scrolling.
  on(detailDialog, 'wheel', () => { tocJump = null; }, { passive: true });
  on(detailDialog, 'pointerdown', event => {
    if (tocJump && event.target instanceof Node && !tocJump.section.contains(event.target)) tocJump = null;
  }, { passive: true });
  on(detailDialog, 'keydown', event => {
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) tocJump = null;
    if (!(event.target instanceof HTMLElement)) return;
    const cell = event.target;
    const heatmap = cell.hasAttribute('data-hm-info');
    if (!heatmap && !cell.hasAttribute('data-source-cell')) return;
    const row = cell.closest('tr');
    const table = row?.closest(heatmap ? '.sunset-heatmap' : '[data-source-group-table]');
    if (!row || !table) return;
    const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const rows = [...table.querySelectorAll('tbody tr')];
    const cells = (row: Element) => [...row.querySelectorAll<HTMLElement>(heatmap ? '[data-hm-info]' : '[data-source-cell]')];
    const column = cells(row).indexOf(cell);
    const rowIndex = rows.indexOf(row);
    let next = cell;
    switch (event.key) {
      case 'ArrowLeft': next = cells(row)[column - 1] ?? cell; break;
      case 'ArrowRight': next = cells(row)[column + 1] ?? cell; break;
      case 'ArrowUp': next = rows[rowIndex - 1] ? cells(rows[rowIndex - 1])[column] : cell; break;
      case 'ArrowDown': next = rows[rowIndex + 1] ? cells(rows[rowIndex + 1])[column] : cell; break;
      case 'Home': next = cells(event.ctrlKey ? rows[0] : row)[0]; break;
      case 'End': next = cells(event.ctrlKey ? rows[rows.length - 1] : row).at(-1) ?? cell; break;
    }
    if (heatmap) {
      next.focus({preventScroll:true});
      next.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
    } else focusSourceCell(next);
  });
  function renderSourceTable(){sourceView={kind:'table'};showSource(sourceTableHtml(journal,sourceGroup,sourceFilter,getHour()));}

  function sourceAction(target:Element){
    const button=target.closest<HTMLElement>('[data-source-record],[data-source-table],[data-source-jump],[data-source-group],[data-source-filter],[data-source-locate],[data-source-cell],[data-source-back]');
    if(!button||!detailDialog.open||!detailDialog.contains(button))return false;
    if(button.dataset.sourceRecord!==undefined){
      const recordIndex=Number(button.dataset.sourceRecord);
      if(Number.isInteger(recordIndex)&&journal.weather.sources[recordIndex]){
        sourceOverview=sourcePosition(button);
        sourceView={kind:'record',recordIndex};
        showSource(sourceRecordHtml(journal,recordIndex),'来源详情');
      }
    }else if(button.hasAttribute('data-source-table')||button.hasAttribute('data-source-jump')){
      sourceOverview=sourcePosition(button);sourceGroup='weather';sourceFilter=false;
      const key=button.dataset.sourceJump as FieldKey|undefined;
      if(key&&fieldKeys.includes(key))sourceGroup=groupFor(key);
      renderSourceTable();
      if(key)focusSourceCell(detailBody.querySelector(`[data-source-cell="${key}"][data-source-hour="${button.dataset.sourceHour}"]`));
    }else if(button.dataset.sourceGroup&&sourceGroups.some(g=>g.id===button.dataset.sourceGroup)){
      sourcePositions.set(`${sourceGroup}:${sourceFilter}`,sourcePosition(button));
      sourceGroup=button.dataset.sourceGroup as SourceGroup;
      const saved=sourcePositions.get(`${sourceGroup}:${sourceFilter}`);
      if(saved)restoreSource(saved);else renderSourceTable();
      $(`[data-source-group="${sourceGroup}"]`).focus({preventScroll:true});
    }else if(button.hasAttribute('data-source-filter')){
      sourceFilter=!sourceFilter;renderSourceTable();$('[data-source-filter]').focus({preventScroll:true});
    }else if(button.hasAttribute('data-source-locate')){
      if(sourceFilter){sourceFilter=false;renderSourceTable();}
      focusSourceCell(detailBody.querySelector(`[data-source-row="${getHour()}"] [data-source-cell]`));
    }else if(button.dataset.sourceCell){
      const key=button.dataset.sourceCell as FieldKey|'light',index=Number(button.dataset.sourceHour);
      if((key==='light'||fieldKeys.includes(key))&&Number.isInteger(index)&&index>=0&&index<24){focusSourceCell(button);sourceTable=sourcePosition(button);sourceView={kind:'metric',field:key,hour:index};showSource(sourceMetricHtml(journal,index,key),key==='light'?'光线依据':'指标依据');}
    }else if(button.dataset.sourceBack==='table'){sourceView={kind:'table'};restoreSource(sourceTable);}
    else if(button.dataset.sourceBack==='overview'){sourceView={kind:'overview'};restoreSource(sourceOverview);}
    return true;
  }
  function syncDialogLayout() {
    if (!detailDialog.open) return;
    const chart = detailBody.querySelector<SVGSVGElement>('.light-chart svg');
    if (chart) {
      // Keep the label gutter and glyphs full sized. Only the plotted 24-hour
      // axis contracts from 580 to 264 units on a narrow sheet.
      chart.setAttribute('viewBox', mode.mobilePortrait ? '0 0 356 158' : '0 0 680 158');
      for (const tick of chart.querySelectorAll('text[data-day-x]')) {
        const x = Number(tick.getAttribute('data-day-x'));
        tick.setAttribute('x', String(mode.mobilePortrait ? 72 + (x-72)*264/580 : x));
      }
    }
    detailDialog.style.setProperty('--dialog-heading-height', $('.dialog-top',detailDialog).offsetHeight + 'px');
    const filterBar = detailBody.querySelector<HTMLElement>('.timeline-filter-bar');
    detailDialog.style.setProperty('--timeline-filter-height', (filterBar?.offsetHeight ?? 0) + 'px');
    if (!mode.mobilePortrait) return;
    const nav = detailBody.querySelector<HTMLElement>('.detail-toc');
    if (nav && !nav.querySelector('.detail-toc-toggle')) {
      const label = nav.querySelector('[aria-current], .detail-toc-link')?.textContent ?? '';
      const toggle = el('button','detail-toc-toggle',`目录 · ${label} ▾`);
      toggle.type='button'; toggle.setAttribute('aria-expanded','false');
      nav.prepend(toggle);
    }
    detailDialog.style.setProperty('--toc-toggle-height', (nav?.querySelector<HTMLElement>('button')?.offsetHeight ?? 0) + 'px');
  }
  const headingObserver = new ResizeObserver(syncDialogLayout);
  headingObserver.observe($('.dialog-top',detailDialog));
  function scrollMatrix(selected: number, smooth = false) {
    const region = detailBody.querySelector<HTMLElement>('.hours-scroll');
    const cell = region?.querySelector<HTMLElement>(`[data-hour-detail="${selected}"]`)?.closest('th');
    if (!region || !cell) return;
    const stickyWidth = cell.parentElement!.firstElementChild!.getBoundingClientRect().width;
    region.scrollTo({left:region.scrollLeft + cell.getBoundingClientRect().left - region.getBoundingClientRect().left - stickyWidth - (region.clientWidth-stickyWidth-cell.getBoundingClientRect().width)/2,
      behavior:smooth && !mode.staticMode && !mode.reducedMotion ? 'smooth' : 'instant'});
  }
  function renderDetail(kind:string){
    loupe?.destroy();loupe=undefined;
    $('#detail .dialog-top span').textContent=`逐光 · ${detailShortLabel(kind, '详情')}`;
    const content=el('div','dialog-content');
    // detailHtml escapes all data; it contains no user-authored markup.
    content.innerHTML=renderDetailHtml(kind,getHour());
    const heading=content.querySelector('h2');
    if(heading){heading.id='detail-title';heading.tabIndex=-1;}
    if(['wind','direction','light','weather'].includes(kind)){
      content.classList.add('device-detail');
      const copy=cloneInert($(`[data-device="${kind}"]`));copy.removeAttribute('data-device');
      const art=el('div','detail-art');art.append(copy);
      const column=el('div');while(content.firstChild)column.append(content.firstChild);
      content.append(art,column);
    }
    $('#detail-body').replaceChildren(content);
    if(kind==='hours') loupe=mountHourLoupe(content,getHour(),renderHourDetail);
  }
  function openDetail(kind:string,button:HTMLElement,options?:{pushHistory?:boolean}){
    if(!detailDialog.open){
      detailHistory=[];
      detailOpener=button;
      button.focus({preventScroll:true});
    }else if(options?.pushHistory!==false&&activeDetail&&activeDetail!==kind&&detailDialog.contains(button)){
      detailHistory.push({
        kind:activeDetail,label:detailShortLabel(activeDetail),scroll:detailDialog.scrollTop,
        expanded:expandedDetails(detailDialog),
        ...timelineSelection(detailBody),
        focusSelector:targetSelector(button),
      });
    }
    sourceOverview=null;sourceTable=null;sourcePositions.clear();sourceGroup='weather';sourceFilter=false;sourceView={kind:'overview'};
    activeDetail=kind;renderDetail(kind);
    syncDetailBackButton();
    if(!detailDialog.open){lockModalPage(detailHolder);detailDialog.showModal();}
    syncDialogLayout();
    if (kind === 'hours') scrollMatrix(getHour());
    detailDialog.scrollTop=0;$('#close-detail').focus({preventScroll:true});
  }
  on(detailBack,'click',()=>{
    if(!detailBack.hasAttribute('data-detail-back'))return;
    const entry=detailHistory.pop();
    if(!entry)return;
    openDetail(entry.kind,detailBack,{pushHistory:false});
    if (entry.timelineGenre || entry.timelinePeriod) filterTimeline(entry.timelineGenre, entry.timelinePeriod);
    restoreExpanded(detailDialog,entry.expanded);
    detailDialog.scrollTop=entry.scroll;
    syncDetailToc();
    const target=entry.focusSelector?detailDialog.querySelector<HTMLElement>(entry.focusSelector):null;
    (target??detailBody.querySelector<HTMLElement>('#detail-title')??$<HTMLButtonElement>('#close-detail')).focus({preventScroll:true});
  });
  on($('#close-detail'),'click',closeDetail);
  on($<HTMLDialogElement>('#detail'),'keydown',event=>{
    if(event.key!=='Tab')return;
    const focusable=$$('button,a[href],input,select,textarea,summary,[tabindex]', $<HTMLDialogElement>('#detail')).filter(n=>n.tabIndex>=0&&!n.hasAttribute('disabled')&&!n.closest('[inert]')&&n.getClientRects().length);
    const first=focusable[0],last=focusable[focusable.length-1];
    if((event.shiftKey&&document.activeElement===first)||(!event.shiftKey&&document.activeElement===last)){
      event.preventDefault();(event.shiftKey?last:first)?.focus();
    }
  });
  on($<HTMLDialogElement>('#detail'),'close',()=>{
    // Native close restores focus before this queued event. Do not let an old close
    // steal a subsequent intentional focus or clear a newly opened instrument.
    if($<HTMLDialogElement>('#detail').open)return;
    unlockModalPage(detailHolder);
    loupe?.destroy();loupe=undefined;
    activeDetail='';
    detailHistory=[];
    syncDetailBackButton();
    const needsReturn=document.activeElement===document.body||$<HTMLDialogElement>('#detail').contains(document.activeElement);
    if(needsReturn&&detailOpener?.isConnected&&!detailOpener.closest('[inert]'))detailOpener.focus({preventScroll:true});
  });
  on($<HTMLDialogElement>('#detail'),'click',e=>{if(e.target===$<HTMLDialogElement>('#detail')){const r=$<HTMLDialogElement>('#detail').getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeDetail();}});
  function handleClick(event: MouseEvent, target: Element) {
    if (target.closest('[data-collect-planner]')) {
      closeDetail();
      return true;
    }
    if (sourceAction(target)) return true;
    let detail = target.closest<HTMLElement>('[data-detail]');
    if (!detail && !target.closest('a, button, input, select, textarea, summary') && !window.getSelection()?.toString()) {
      detail = target.closest('#detail .window-schedule-table tr[data-single-slot]')
        ?.querySelector<HTMLButtonElement>('.schedule-slot-chip') ?? null;
    }
    if (detail) {
      event.preventDefault();
      const { detail: kind, hour: targetHour } = detail.dataset;
      if (kind === 'hours' && targetHour && /^(?:[01]\d|2[0-3])$/.test(targetHour)) setHour(Number(targetHour));
      openDetail(kind!, detail);
      return true;
    }
    const cell = target.closest<HTMLElement>('[data-mobile-device]');
    if (cell) {
      openDetail(cell.dataset.mobileDevice!, cell);
      return true;
    }
    const device = target.closest<HTMLElement>('[data-device]');
    if (!device) return false;
    openDetail(device.dataset.device!, device);
    return true;
  }

  function targetSelector(node:HTMLElement|null):string|null {
    if(!node)return null;
    if(node.id)return `#${CSS.escape(node.id)}`;
    if(node.matches('.journal-page-link'))return `#spreads > .journal-spread .journal-page-link[data-detail="${CSS.escape(node.dataset.detail!)}"]`;
    if(node.dataset.detail&&node.closest('#detail')&&node.matches('.window-time-chip,.table-open-btn')){
      const scope=node.matches('.window-time-chip')?'.window-time-chip':'.table-open-btn';
      const section=node.closest<HTMLElement>('[data-detail-section]')?.dataset.detailSection;
      const boundary=section?`#detail [data-detail-section="${CSS.escape(section)}"] `:'#detail ';
      return `${boundary}${scope}[data-detail="${CSS.escape(node.dataset.detail)}"]${node.dataset.windowId?`[data-window-id="${CSS.escape(node.dataset.windowId)}"]`:''}`;
    }
    if(node.dataset.detail&&node.closest('#newspaper')&&node.matches('.window-time-chip')){
      const container=node.closest<HTMLElement>('.journal-guide-windows,.journal-time-strip,.journal-candidate-list');
      const scope=container?.classList.contains('journal-guide-windows')?'.journal-guide-windows':container?.classList.contains('journal-time-strip')?'.journal-time-strip':'.journal-candidate-list';
      return `#newspaper ${scope} .window-time-chip[data-detail="${CSS.escape(node.dataset.detail)}"]${node.dataset.windowId?`[data-window-id="${CSS.escape(node.dataset.windowId)}"]`:''}`;
    }
    const spread=node.closest<HTMLElement>('.spread');
    const side=node.closest<HTMLElement>('[data-page-side]')?.dataset.pageSide;
    const parent=spread?`#spreads > .spread[data-genre="${spread.dataset.genre}"][data-genre-page="${spread.dataset.genrePage??'0'}"]${side?` [data-page-side="${side}"]`:''}`:node.closest('#newspaper')?'#newspaper':node.closest('#detail')?'#detail':node.closest('#instruments')?'#instruments':node.closest('.site-footer')?'.site-footer':'';
    for(const key of ['mobileDevice','detail','device','hourDetail','sourceRecord','genre','peer','genreTarget','nav']) {
      const value=node.dataset[key];
      if(value!==undefined){const attribute=key.replace(/[A-Z]/g,c=>`-${c.toLowerCase()}`);return `${parent} [data-${attribute}="${CSS.escape(value)}"]`;}
    }
    return null;
  }
  function restoreDetailContext(){
    const detail = pendingRestore;
    if (!detail) return;
    pendingRestore = null;
    const target=(detail.opener?document.querySelector<HTMLElement>(detail.opener):null)??findHandbookOpener(detail.kind);
    openDetail(detail.kind,target??newspaper);
    detailHistory=[...(detail.history??[])];
    syncDetailBackButton();
    let scroll=detail.scroll;
    const previousSource=detail.sourceView;
    if(detail.kind==='sources'&&previousSource?.kind==='record'){
      const recordIndex=journal.weather.sources.findIndex(source=>source.id===detail.sourceId);
      if(recordIndex>=0){
        const selector=`[data-source-record="${recordIndex}"]`;
        const savedOverview=detail.sourceOverview;
        sourceOverview=rebuildSourcePosition(savedOverview&&{...savedOverview,selector},selector);
        sourceView={kind:'record',recordIndex};
        showSource(sourceRecordHtml(journal,recordIndex),'来源详情');
      }else{
        scroll=detail.sourceOverview?.top??0;
      }
    }else if(detail.kind==='sources'&&previousSource&&previousSource.kind!=='overview'){
      sourceOverview=rebuildSourcePosition(detail.sourceOverview, '[data-source-table],[data-source-jump]');
      sourceGroup=detail.sourceGroup??'weather';sourceFilter=detail.sourceFilter??false;renderSourceTable();
      if(previousSource.kind==='metric'){
        sourceTable=rebuildSourcePosition(detail.sourceTable, '[data-source-cell]');
        sourceView=previousSource;
        showSource(sourceMetricHtml(journal,previousSource.hour,previousSource.field),previousSource.field==='light'?'光线依据':'指标依据');
      }
    }
    const dialog=$<HTMLDialogElement>('#detail');
    if (detail.timelineGenre || detail.timelinePeriod) filterTimeline(detail.timelineGenre, detail.timelinePeriod);
    restoreExpanded(dialog, detail.expanded ?? []);
    dialog.scrollTop=scroll;
    if(detail.anchor){const node=[...dialog.querySelectorAll<HTMLElement>('[data-detail-section]')].find(n=>n.dataset.detailSection===detail.anchor!.key);if(node)dialog.scrollTop+=node.getBoundingClientRect().top-dialog.getBoundingClientRect().top-stickyFilterInset()-65-detail.anchor.offset;}
    const region=dialog.querySelector<HTMLElement>('.hours-scroll,.source-table-scroll');if(region){region.scrollLeft=detail.tableLeft??0;region.scrollTop=detail.tableTop??0;}
    if(detail.hour!=null)loupe?.select(detail.hour);
    syncDetailToc();pinSourceHeader();
  }
  function closeDetail() {
    detailDialog.close();
  }

  function refreshInstrumentDetail() {
    if (!detailDialog.open || !['wind','direction','light','weather'].includes(activeDetail)) return;
    const top = detailDialog.scrollTop;
    renderDetail(activeDetail);
    detailDialog.scrollTop = top;
  }

  function snapshot(): DetailSnapshot | null {
    const region = detailDialog.querySelector<HTMLElement>('.hours-scroll,.source-table-scroll');
    if (!detailDialog.open) return null;
    return {
      kind: activeDetail,
      scroll: detailDialog.scrollTop,
      opener: targetSelector(detailOpener),
      anchor: readingAnchor(detailDialog, '[data-detail-section]', detailDialog.getBoundingClientRect().top + stickyFilterInset() + 65),
      expanded: expandedDetails(detailDialog),
      history: [...detailHistory],
      ...timelineSelection(detailDialog),
      tableLeft: region?.scrollLeft,
      tableTop: region?.scrollTop,
      sourceView,
      sourceGroup,
      sourceFilter,
      sourceOverview: sourceReturn(sourceOverview),
      sourceTable: sourceReturn(sourceTable),
      hour: loupe?.selected ?? null,
      sourceId: sourceView.kind === 'record' ? journal.weather.sources[sourceView.recordIndex]?.id : undefined,
    };
  }

  return {
    handleClick,
    refreshInstrumentDetail,
    syncDialogLayout,
    syncOpenSourceScrollHint() {
      if (detailDialog.open) syncSourceScrollHint();
    },
    snapshot,
    queueRestore(detail: DetailSnapshot | null | undefined) { pendingRestore = detail ?? null; },
    restoreContext: restoreDetailContext,
    stop() {
      headingObserver.disconnect();
      loupe?.destroy();
      loupe = undefined;
    },
    destroy() {
      if (detailDialog.open) closeDetail();
      unlockModalPage(detailHolder);
    },
  };
}
