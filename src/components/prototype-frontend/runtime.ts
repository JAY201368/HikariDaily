import { mountHourLoupe } from './hour-loupe';
import { animateMobileFold, buildFoldPanels, mobilePaperSplit } from './paper-fold';
import { mobileTimeline } from './mobile-timeline';
import { paginateJournalHandbook } from './handbook-pagination';
import { selectedHourMarker } from './journal-graphics';
import type { ReadableJournal } from '../../shared/journal-read';
import { activePeer, dockLift, forgetPeer, objectMotion, rectTransform, registerPeer, requestPeer, type PeerObject } from './peer-objects';
import { bindPaperGestures } from '../shared/paper-wheel';
import { trackFocusModality } from '../shared/focus-modality';
import { lockModalPage, unlockModalPage } from '../shared/modal-lock';
import { sourceGroups, sourceRecordHtml, sourceTableHtml, sourceMetricHtml, groupFor, fieldKeys, type FieldKey, type SourceGroup } from './sources-view';
// Native actions directly transplanted from prototype/app.js. Fixture rendering is replaced by adapter.ts.
import { detailHtml, genreNames, genres, hourDetailHtml, selectedHourCardHtml, time, visibleDataNote } from './adapter';

const desktopFoldStart = .035;
const desktopBagReady = .39;
const overviewReady = .08;
const overviewFoldStart = .10;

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

export function mountPrototype(journal:ReadableJournal, initialHour:number, initialGenre:number, onHour:(hour:number)=>void, onGenre:(genre:number)=>void, initialStatic:boolean|null=null) {
  trackFocusModality();
  const scope=new AbortController(); let rafId=0, destroyed=false, lastPublishedGenre=initialGenre;
  const $ = <T extends Element = HTMLElement>(selector:string, root:Document|Element=document):T => {const node=root.querySelector<T>(selector);if(!node)throw new Error(`Missing prototype node: ${selector}`);return node;};
  const $$ = <T extends Element = HTMLElement>(selector:string, root:Document|Element=document):T[] => [...root.querySelectorAll<T>(selector)];
  const el = <K extends keyof HTMLElementTagNameMap>(tag:K, cls='', text?:string) => {const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
  function on<K extends keyof GlobalEventHandlersEventMap>(target:EventTarget,type:K,callback:(event:GlobalEventHandlersEventMap[K])=>void, options:AddEventListenerOptions={}){target.addEventListener(type,callback as EventListener,{...options,signal:scope.signal});}
  const clamp=(v:number,a=0,b=1)=>Math.max(a,Math.min(b,v));
  const range=(p:number,a:number,b:number)=>clamp((p-a)/(b-a));
  const ease=(t:number)=>t*t*(3-2*t);
  const mix=(a:number,b:number,t:number)=>a+(b-a)*t;
  const compactQuery = matchMedia('(max-width:1099px), (max-height:819px)');
  const mobilePortraitQuery = matchMedia('(max-width: 767px)');
  let mobilePortrait = false;
  const reducedQuery = matchMedia('(prefers-reduced-motion: reduce)');
  let compact = compactQuery.matches, staticMode = initialStatic??reducedQuery.matches, hour = initialHour, genre = initialGenre;
  let widePaperFlow=false, spreadIndex=0;
  let opener: HTMLElement | null = null, activeDetail = '', framePending = false, paperHeight = 760, progress = 0;
  let detailHistory: DetailHistoryEntry[] = [];
  let paperStart={x:0,y:0,scale:1};
  let paperOverview=paperStart;
  let paperReadingFraction:number|null=0;
  let resizeAnchor:{p:number;reading:number|null}|null=null;
  const newspaper = $('#newspaper'), paperObject = $('#paper-object'), folding = $('#folding');
  const watch = $('.pocket-watch');
  const bag = $('#instruments'), front = $('#bag-front'), book = $('#handbook'), bookNav = $('#book-nav');
  const spreads = $('#spreads'), cover = $('#book-cover'), leaf = $('#turn-leaf'), journey = $('#journey');
  const mobileHome = $('#mobile-paper-home');
  const slip = $('#subscription');
  let readingDistance = 0;
  const foldedMasthead = '逐光日刊';
  const pocketPaper = el('div', 'lower-back static-pocket-paper');
  pocketPaper.append(el('span', 'folded-paper-masthead', foldedMasthead));
  pocketPaper.setAttribute('aria-hidden','true'); pocketPaper.inert = true;
  bag.append(pocketPaper);

  const canvas = el('div', 'bag-mobile-canvas');
  const foldedButton = el('button', 'mobile-folded-paper', foldedMasthead);
  foldedButton.type = 'button';
  foldedButton.setAttribute('aria-label', '展开折报，返回逐光日刊');
  foldedButton.dataset.nav = 'paper';
  const unfoldButton = el('button', 'mobile-unfold-trigger', '↑ 展开报纸');
  unfoldButton.type = 'button';
  unfoldButton.dataset.nav = 'paper';
  const handoff = el('div', 'mobile-bag-handoff');
  const openBag = el('button', 'paper-action-primary mobile-fold-trigger', '打开摄影包 ↓');
  openBag.type = 'button';
  openBag.dataset.mobileOpenBag = '';
  openBag.dataset.nav = 'bag';
  handoff.append(openBag);
  const timelineNode = newspaper.querySelector<HTMLElement>('[data-period-bounds]');
  const timeline = timelineNode ? mobileTimeline(timelineNode) : null;
  function scrollPaperObject(target: HTMLElement) {
    target.scrollIntoView({block:'start', behavior:staticMode || reducedQuery.matches ? 'instant' : 'smooth'});
  }
  type MobilePage = 'paper' | 'bag';
  let mobilePage: MobilePage = 'paper';
  let cancelFold: (() => void) | null = null;
  const foldLock = Symbol('mobile-paper-fold');
  function showMobilePage(page: MobilePage) {
    mobilePage = page;
    document.body.dataset.mobilePage = page;
    activate(newspaper, page === 'paper');
    activate(bag, page === 'bag');
  }
  function settleMobileFold(page: MobilePage) {
    cancelFold?.();
    cancelFold = null;
    document.body.classList.remove('mobile-fold-running');
    unlockModalPage(foldLock);
    showMobilePage(page);
    if (page === 'paper') {
      timeline?.draw(hour);
      scrollTo({top:0,behavior:'instant'});
      newspaper.focus({preventScroll:true});
    } else {
      bag.scrollIntoView({block:'start',behavior:'instant'});
      unfoldButton.focus({preventScroll:true});
    }
  }
  function turnMobilePage(page: MobilePage) {
    if (cancelFold) return;
    if (page === mobilePage || staticMode || reducedQuery.matches) {
      settleMobileFold(page);
      return;
    }
    const openingBag = page === 'bag', bagScroll = scrollY;
    if (!openingBag) {
      showMobilePage('paper');
      timeline?.draw(hour);
      scrollTo({top:0,behavior:'instant'});
    }
    const reading = newspaper.getBoundingClientRect();
    const header = $$('.daily-header,.header-refresh-bar')
      .map(node => ({node, top:node.getBoundingClientRect().top}))
      .filter(({node,top}) => top + node.offsetHeight > 0 && top < reading.top);
    const split = mobilePaperSplit(newspaper,reading);
    showMobilePage('bag');
    if (openingBag) bag.scrollIntoView({block:'start',behavior:'instant'});
    else scrollTo({top:bagScroll,behavior:'instant'});
    mobilePage = page; // Snapshots and interruptions settle at the requested destination.
    activate(bag,false);
    document.body.classList.add('mobile-fold-running');
    lockModalPage(foldLock);
    cancelFold = animateMobileFold({paper:newspaper, reading, split, header, canvas, pocket:foldedButton,
      openingBag, clone:cloneInert, finish:()=>settleMobileFold(page)});
  }
  on(newspaper, 'click', event => {
    if (!mobilePortrait || !(event.target instanceof Element)) return;
    const tab = event.target.closest<HTMLElement>('[data-paper-period]');
    if (tab) timeline?.selectPeriod(tab.dataset.paperPeriod!, hour);
    const anchor = event.target.closest<HTMLElement>('[data-paper-anchor]');
    if (anchor) scrollPaperObject($(`[data-reading-anchor="${anchor.dataset.paperAnchor}"]`, newspaper));
  });

  function cloneInert(node:Element) {
    const clone = node.cloneNode(true) as HTMLElement;
    [clone, ...$$('*', clone)].forEach(n => {
      n.removeAttribute('id'); n.removeAttribute('for'); n.removeAttribute('aria-labelledby');
      if (n.matches('button,a,input,select,textarea,[tabindex]')) n.setAttribute('tabindex', '-1');
    });
    clone.setAttribute('aria-hidden', 'true'); clone.inert = true;
    return clone;
  }
  function activate(node:HTMLElement, yes:boolean) {
    node.inert = !yes;
    node.setAttribute('aria-hidden', String(!yes));
  }
  function text(selector:string, value:string) { $$(selector).forEach(n => { n.textContent = value; }); }
  const authoredSpreads = [...spreads.children];
  let measuredWidth = -1, measuredPortrait = false;
  type ManualPosition = { genre: number; ratio: number; copy: { id: string; offset: number } | null };
  let retainedPosition: ManualPosition | null = null;
  function manualPosition(): ManualPosition {
    if (retainedPosition) return retainedPosition;
    const pages = printedSpreads();
    const page = pages[spreadIndex];
    const chapter = pages.filter(p => p.dataset.genre === page.dataset.genre);
    const copy = page.querySelector<HTMLElement>('[data-copy-id]');
    return { genre: Number(page.dataset.genre), ratio: chapter.indexOf(page) / Math.max(1, chapter.length - 1),
      copy: copy ? { id: copy.dataset.copyId!, offset: Number(copy.dataset.copyOffset ?? 0) } : null };
  }
  function indexAt(position: ManualPosition) {
    const pages = printedSpreads();
    const chapter = pages.filter(page => Number(page.dataset.genre) === position.genre);
    const copy = position.copy;
    const match = copy && chapter.findLast(page => [...page.querySelectorAll<HTMLElement>('[data-copy-id]')]
      .some(node => node.dataset.copyId === copy.id && Number(node.dataset.copyOffset ?? 0) <= copy.offset));
    return pages.indexOf(match || chapter[Math.round(position.ratio * (chapter.length - 1))]);
  }
  function measurePrintedFaces() {
    // Layout viewport units exclude transient overflow from the docked book and
    // 100svh reserves space for expanded browser chrome throughout this layout.
    const viewport = document.documentElement;
    const width = mobilePortrait ? viewport.clientWidth : 0;
    const portrait = mobilePortrait && viewport.clientHeight > width;
    if (width === measuredWidth && portrait === measuredPortrait) return;
    const position = manualPosition();
    measuredWidth = width;
    measuredPortrait = portrait;
    if (mobilePortrait) {
      const ruler = el('div');
      ruler.style.cssText = 'position:fixed;visibility:hidden;height:100svh;pointer-events:none';
      document.body.append(ruler);
      document.body.style.setProperty('--handbook-viewport-height', `${ruler.offsetHeight}px`);
      ruler.remove();
    }
    spreads.replaceChildren(...authoredSpreads);
    paginateJournalHandbook(spreads, { pagesPerSpread: mobilePortrait ? 1 : 2 });
    spreadIndex = indexAt(position);
    retainedPosition = position;
  }
  function renderHours() {
    const svg = $('.dial-marks'), ns = 'http://www.w3.org/2000/svg';
    for (let h = 0; h < 24; h++) {
      const angle = h * Math.PI / 12, major = h % 6 === 0;
      const tick = document.createElementNS(ns, 'line');
      const point = (r:number) => [120 + Math.sin(angle) * r, 120 - Math.cos(angle) * r];
      const a = point(major ? 99 : 103), b = point(110);
      ['x1','y1','x2','y2'].forEach((key,i) => tick.setAttribute(key, String([...a,...b][i])));
      tick.setAttribute('class', major ? 'major-tick' : 'minor-tick');
      const label = document.createElementNS(ns, 'text'), at = point(85);
      label.setAttribute('x', String(at[0])); label.setAttribute('y', String(at[1]));
      label.setAttribute('class', major ? 'major-hour' : 'minor-hour');
      label.textContent = String(h).padStart(2,'0'); svg.append(tick,label);
    }
    $$<HTMLElement>('.spread').forEach(spread=>{spread.dataset.genrePage??='0';[...spread.children].forEach((page,i)=>{(page as HTMLElement).dataset.pageSide=i===0?'left':'right';});});
    $('.cover-back').replaceChildren(cloneInert($('.spread .book-page')));

  }
  function setHour(h:number) {
    hour = ((Math.round(Number(h)) % 24) + 24) % 24;
    renderReadings(); onHour(hour);
  }
  const dial = $('#hour-dial');
  let dialPointer: number | null = null;
  let dialTouchId: number | null = null;
  function dialCoords(clientX: number, clientY: number) {
    const rect = dial.getBoundingClientRect();
    return { x: (clientX - rect.left) / rect.width - .5, y: (clientY - rect.top) / rect.height - .5 };
  }
  function isDialGrabPoint(clientX: number, clientY: number) {
    const { x, y } = dialCoords(clientX, clientY);
    const radius = Math.hypot(x, y);
    if (radius >= .22) return true;
    const theta = hour * Math.PI / 12, ux = Math.sin(theta), uy = -Math.cos(theta);
    const along = x * ux + y * uy, across = Math.abs(y * ux - x * uy);
    return radius >= .10 && along >= .06 && along <= .42 && across <= .14;
  }
  function selectDialCoords(clientX: number, clientY: number) {
    const { x, y } = dialCoords(clientX, clientY);
    if (Math.hypot(x, y) < .08) return;
    const next = (Math.round(Math.atan2(x, -y) * 12 / Math.PI) + 24) % 24;
    if (next !== hour) setHour(next);
  }
  function endDialGesture() {
    const id = dialPointer;
    dialPointer = null;
    dialTouchId = null;
    dial.classList.remove('dragging');
    if (id !== null && dial.hasPointerCapture(id)) dial.releasePointerCapture(id);
  }
  on(dial,'touchstart', event => {
    if (!mobilePortrait) return;
    if (event.touches.length > 1) { endDialGesture(); return; }
    const touch = event.touches[0];
    if (!isDialGrabPoint(touch.clientX, touch.clientY)) return;
    // Native touch takes ownership from the preceding compatibility pointerdown.
    endDialGesture();
    dialTouchId = touch.identifier;
    event.preventDefault();
    dial.focus({preventScroll:true});
    dial.classList.add('dragging');
    selectDialCoords(touch.clientX, touch.clientY);
  }, {passive:false});
  on(dial,'touchmove', event => {
    if (dialTouchId === null) return;
    const touch = [...event.touches].find(t => t.identifier === dialTouchId);
    if (!touch) return;
    event.preventDefault();
    selectDialCoords(touch.clientX, touch.clientY);
  }, {passive:false});
  for (const type of ['touchend','touchcancel'] as const) on(dial,type,event => {
    if (dialTouchId !== null && ![...event.touches].some(t => t.identifier === dialTouchId)) endDialGesture();
  });
  on(document,'pointerdown',event=>{
    if (mobilePortrait && event.pointerType === 'touch' && !event.isPrimary) endDialGesture();
  },{capture:true});
  on(dial,'pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || dialPointer !== null) return;
    if (mobilePortrait && event.pointerType === 'touch' &&
        (dialTouchId !== null || !isDialGrabPoint(event.clientX, event.clientY))) return;
    dialPointer = event.pointerId;
    dial.setPointerCapture(dialPointer);
    dial.focus({preventScroll:true}); dial.classList.add('dragging');
    selectDialCoords(event.clientX, event.clientY); event.preventDefault();
  });
  on(dial,'pointermove', event => {
    if (event.pointerId === dialPointer) selectDialCoords(event.clientX, event.clientY);
  });
  for (const type of ['pointerup','pointercancel','lostpointercapture'] as const) on(dial,type,event => {
    if (event.pointerId === dialPointer) endDialGesture();
  });
  on(window,'blur', () => endDialGesture());
  on(dial,'keydown', event => {
    const change = ({ArrowRight:1,ArrowUp:1,ArrowLeft:-1,ArrowDown:-1} as Record<string,number>)[event.key];
    if (change) { event.preventDefault(); setHour(hour + change); }
    else if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); setHour(event.key === 'Home' ? 0 : 23); }
  });
  on($('#now-hour'),'click', () => setHour(Number(time(journal.projectedAt).slice(0,2))));
  on($('#prev-hour'),'click', () => setHour(hour - 1));
  on($('#next-hour'),'click', () => setHour(hour + 1));
  function renderReadings() {
    const h=journal.weather.hours[hour], r=journal.weather.interpretation.hours[hour], selectedTime=time(h.start);
    text('.selected-time',selectedTime);
    const labelsByValue={'wind-label':r.wind.label,'wind-short':r.wind.short,'sun-label':r.sun.label,
      'light-label':r.light.label,'light-short':r.light.short,'sky-label':r.sky.label,
      'rain-label':r.rain.label,'visibility-label':r.visibility.label,'air-label':r.air.label};
    Object.entries(labelsByValue).forEach(([key,value])=>text(`[data-value="${key}"]`,value));
    $$('.sun-dial,.readout-compass').forEach(n=>{n.classList.toggle('sun-unknown',h.light.azimuth===null);if(h.light.azimuth===null)n.style.removeProperty('--sun-angle');else n.style.setProperty('--sun-angle',`${h.light.azimuth}deg`);});
    text('.card-source',`预报 · ${time(journal.weatherCheckedAt)}`);
    $('.reading-index').innerHTML=selectedHourCardHtml(r);
    const stateNote=$('#state-note');
    const dataNote=visibleDataNote(journal);
    stateNote.hidden=journal.weather.state==='ready'||!dataNote;
    stateNote.textContent=stateNote.hidden?'':dataNote??'';
    dial.setAttribute('aria-valuenow',String(hour));
    dial.setAttribute('aria-valuetext',`${String(hour).padStart(2,'0')} 时，${r.sky.label}，${r.light.label}`);
    dial.style.setProperty('--hour-angle',`${hour*15}deg`);
    const { left, label } = selectedHourMarker(hour);
    for (const sheet of [newspaper, folding, pocketPaper]) {
      for (const marker of $$<HTMLElement>('[data-timeline-selected]', sheet)) {
        marker.style.left = left;
        marker.dataset.selectedHour = label;
        marker.title = label;
        marker.closest('.sky-timeline')?.setAttribute('aria-description', label);
      }
    }
    timeline?.selectHour(hour);
    const labels:Record<string,string>={wind:'风温湿仪',direction:'太阳方位仪',light:'经典测光表',weather:'气象记录卡'};
    $$('[data-device]').forEach(n=>n.setAttribute('aria-label',`${labels[n.dataset.device!] }，${selectedTime}，打开说明`));
    if($<HTMLDialogElement>('#detail').open&&['wind','direction','light','weather'].includes(activeDetail)){const top=$<HTMLDialogElement>('#detail').scrollTop;renderDetail(activeDetail);$<HTMLDialogElement>('#detail').scrollTop=top;}
  }
  function buildFolds() {
    folding.replaceChildren();
    // Layout dimensions, never the dimensions after the scene's camera scale.
    paperHeight = newspaper.offsetHeight;
    const width = newspaper.offsetWidth;
    paperObject.style.width = `${width}px`; paperObject.style.height = `${paperHeight}px`;
    paperObject.style.left = compact ? `${($('#world').clientWidth - width) / 2}px` : '0px';
    folding.style.setProperty('--fold-paper-width', `${width}px`);
    folding.style.setProperty('--fold-paper-height', `${paperHeight}px`);
    const {reverse} = buildFoldPanels(folding, (row,col) => {
      const clone = cloneInert(newspaper);
      clone.style.visibility='visible';clone.style.position='absolute';
      clone.style.left = `${-col*width/2}px`;clone.style.top = `${-row*paperHeight/2}px`;
      return clone;
    });
    reverse.append(el('span', 'folded-paper-masthead', foldedMasthead));
  }

  function setupMode() {
    if(destroyed)return;
    const anchor=resizeAnchor;resizeAnchor=null;
    if (cancelFold) settleMobileFold(mobilePage);
    endDialGesture();cancelTurn();
    mobilePortrait = mobilePortraitQuery.matches;
    compact = compactQuery.matches && !mobilePortrait;
    document.body.classList.toggle('mobile-portrait', mobilePortrait);
    document.body.classList.toggle('static',staticMode);
    document.body.classList.toggle('compact',compact);
    document.body.classList.add('peer-objects');
    const previous = $<HTMLButtonElement>('#prev-page'), next = $<HTMLButtonElement>('#next-page');
    const counter = $('.book-page-counter',bookNav);
    if (mobilePortrait && counter.nextElementSibling !== next) counter.after(next);
    if (!mobilePortrait && bookNav.lastElementChild !== next) bookNav.append(next);
    previous.textContent = mobilePortrait ? '← 上一页' : '←';
    previous.setAttribute('aria-label', mobilePortrait ? '上一页' : '上一对开');
    next.textContent = mobilePortrait ? '下一页 →' : '→';
    next.setAttribute('aria-label', mobilePortrait ? '下一页' : '下一对开');
    measurePrintedFaces();
    mobileHome.style.minHeight='';newspaper.style.position='';newspaper.style.top='';
    $('#motion-toggle').setAttribute('aria-pressed',String(staticMode));
    $('#motion-toggle').textContent=staticMode?'恢复动态':'减少动态';
    if (mobilePortrait) {
      widePaperFlow = false;
      document.body.classList.remove('flow-paper','bag-footer-visible');
      mobileHome.classList.remove('mobile-intro');
      mobileHome.append(newspaper);
      newspaper.append(handoff);
      newspaper.style.visibility = 'visible';
      folding.replaceChildren();
      journey.style.marginTop = ''; journey.style.height = '';
      delete journey.dataset.readingDistance;
      const readouts = $('.bag-mobile-readouts', bag);
      if (!canvas.isConnected) {
        for (const node of [...bag.children]) if (node !== watch && node !== readouts) canvas.append(node);
        canvas.append(front, foldedButton);
        bag.prepend(unfoldButton,canvas);
      }
      bag.append(watch);
      for (const node of [watch,bag,front,$('#world')]) node.style.removeProperty('transform');
      watch.style.setProperty('--watch-ui','1');
      activate(watch,true);
      showMobilePage(mobilePage);
      $('.bag-controls').style.visibility='visible';
      $$('.devices [data-device]',bag).forEach(n=>n.tabIndex=-1);
      timeline?.draw(hour);
      if(!reader.open)dockObjects();else layoutReader();
      syncDialogLayout();
      return;
    }
    if (canvas.isConnected) {
      timeline?.reset(hour);
      syncDialogLayout();
      delete document.body.dataset.mobilePage;
      handoff.remove(); foldedButton.remove(); unfoldButton.remove();
      bag.after(front);
      canvas.replaceWith(...canvas.children);
      $$('.devices [data-device]',bag).forEach(n=>n.removeAttribute('tabindex'));
    }
    const cameraScale=Math.min(1,(innerWidth-60)/1120,(innerHeight-125)/780);
    // Keep the smaller type in the journal tables readable when the sheet runs long.
    const minPaperFit=.85;
    widePaperFlow=!compact&&!staticMode&&newspaper.offsetHeight*cameraScale>(innerHeight-144)/minPaperFit;
    document.body.classList.toggle('flow-paper',widePaperFlow);
    mobileHome.classList.toggle('mobile-intro',compact&&!staticMode);
    if((compact||widePaperFlow)&&!staticMode){
      mobileHome.append(newspaper);journey.style.marginTop=`-${innerHeight-64}px`;
      if(compact){
        mobileHome.style.minHeight=`${mobileHome.offsetHeight+innerHeight*.55}px`;
        newspaper.style.position='sticky';newspaper.style.top=`${innerHeight-64-newspaper.offsetHeight}px`;
      }
    }else{paperObject.prepend(newspaper);journey.style.marginTop='0';}
    readingDistance=innerHeight*(compact?2.7:3.2);
    // Make room for the overview while preserving the scroll distances of the folds and descent.
    if(widePaperFlow)readingDistance*=(desktopBagReady-desktopFoldStart)/(desktopBagReady-overviewFoldStart);
    journey.dataset.readingDistance=String(readingDistance);
    journey.style.height=staticMode?'':`${innerHeight+readingDistance*(compact?.34:desktopBagReady)+2}px`;
    if(staticMode){bag.append(watch);watch.style.transform=compact?'translate(14px,414px)':'translate(824px,182px)';watch.style.setProperty('--watch-ui','1');activate(watch,true);bag.style.transform='none';front.style.transform='none';activate(bag,true);activate(newspaper,true);}
    else{
      $('#world').append(watch);$('#world').style.transform=compact?'none':`scale(${cameraScale})`;
      buildFolds();measurePaperStart();
      if(anchor&&anchor.p<desktopBagReady)scrollTo({top:anchor.reading!==null?journey.offsetTop*anchor.reading:journey.offsetTop+readingDistance*anchor.p,behavior:'instant'});
      renderScene();
    }
    if(!reader.open)dockObjects();else layoutReader();
  }

  function currentProgress() {
    return clamp((scrollY - journey.offsetTop) / readingDistance);
  }
  function measurePaperStart(){
    const world=$('#world'), worldBounds=world.getBoundingClientRect(), stageBounds=$('#stage').getBoundingClientRect();
    const scale=worldBounds.width/world.offsetWidth;
    if(!compact){
      const fit=Math.min(1,(innerHeight-144)/(paperHeight*scale));
      const top=64+(innerHeight-64-paperHeight*scale*fit)/2;
      paperOverview={x:(world.offsetWidth-newspaper.offsetWidth*fit)/2,
        y:(top-(worldBounds.top-stageBounds.top))/scale,scale:fit};
    }
    if(compact||widePaperFlow){
      // At scroll == journey.offsetTop the sticky stage starts. Match the last
      // naturally scrolled sheet in that exact viewport, in both directions.
      const r=newspaper.getBoundingClientRect();
      paperStart={x:(r.left-worldBounds.left)/scale-paperObject.offsetLeft,
        y:(innerHeight-64-paperHeight-(worldBounds.top-stageBounds.top))/scale,scale:1/scale};
    }else paperStart=paperOverview;
    journey.dataset.paperHandoff=String(journey.offsetTop);
  }
  function scenePosition(p:number, overview:number) {
    // Fold completely, then fit and align above the open main compartment.
    // Only the separate final descent can cross the actual front leather lip.
    if (compact) {
      const shrink=ease(range(p,0,.10)), align=ease(range(p,.22,.29)), descend=ease(range(p,.29,.34));
      const storedScale=220/paperHeight, paperLeft=($('#world').clientWidth-newspaper.getBoundingClientRect().width)/2;
      const fold1=ease(range(p,.035,.13)),fold2=ease(range(p,.14,.22));
      const gatheredScale=Math.min(.6,(innerHeight-200)/paperHeight),scale=mix(1,gatheredScale,shrink);
      const centreY=93+(innerHeight-93)/2-($('#world').getBoundingClientRect().top-$('#stage').getBoundingClientRect().top);
      const x=($('#world').clientWidth-newspaper.offsetWidth*(1-fold1/2)*scale)/2-paperObject.offsetLeft;
      const y=mix(paperStart.y,centreY-paperHeight*gatheredScale/2,shrink)+paperHeight*gatheredScale*fold2/4;
      return {fold1,fold2,x:mix(x,190-paperLeft,align),y:mix(y,230,align)+32*descend,scale:mix(scale,storedScale,align),rotation:90*align,aligned:align===1};
    }
    const align=ease(range(p,.30,.35)),descend=ease(range(p,.35,desktopBagReady));
    const fold1=ease(range(p,desktopFoldStart,.15)),fold2=ease(range(p,.165,.28));
    const flatScale=mix(paperStart.scale,paperOverview.scale,overview);
    const flatX=mix(paperStart.x,paperOverview.x,overview);
    const flatY=mix(paperStart.y,paperOverview.y,overview);
    const scale=flatScale*(1-.055*Math.sin(Math.PI*fold1)-.025*Math.sin(Math.PI*fold2));
    // Track the centre of the remaining footprint while each hinge closes.
    // A little room at the steepest angles keeps the lifted edge below the header.
    const x=flatX+560*(flatScale-(1-fold1/2)*scale);
    const y=flatY+paperHeight*(flatScale-(1-fold2/2)*scale)/2;
    return {fold1,fold2,x:mix(x,210,align),y:mix(y,360,align)+105*descend,scale:mix(scale,Math.min(190/560,440/paperHeight),align),rotation:0,aligned:align===1};
  }
  function renderScene() {
    if(destroyed)return;
    if(rafId){cancelAnimationFrame(rafId);rafId=0;}
    framePending = false;
    if (mobilePortrait||staticMode||resizeAnchor) return;
    const p = currentProgress();progress=p;
    $('#stage').dataset.progress=p.toFixed(4);
    const foldProgress=widePaperFlow ? mix(desktopFoldStart,desktopBagReady,range(p,overviewFoldStart,desktopBagReady)) : p;
    const geo = scenePosition(foldProgress,range(p,0,overviewReady));
    const exit = 0;
    const bagEnter = compact ? mix(650,0,ease(range(p,.04,.29))) : mix(900,0,ease(range(foldProgress,.24,.34)));
    const bagInset = compact ? 0 : -40;
    const bagY = bagEnter + exit*(compact?740:1050) + bagInset;
    bag.style.transform=bagY===0?'none':`translateY(${bagY}px)`;front.style.transform=`translateY(${bagY}px)`;
    const paperY = geo.y + exit*(compact?740:1050) + bagInset*ease(range(foldProgress,.30,.35));
    paperObject.style.clipPath = 'none';
    paperObject.style.transform=`translate(${geo.x}px,${paperY}px) scale(${geo.scale}) rotate(${geo.rotation}deg)`;
    paperObject.style.visibility='visible';
    paperObject.style.zIndex=geo.aligned?'30':'45';
    paperObject.dataset.aligned=String(geo.aligned);
    const paperReading = (compact||widePaperFlow) ? scrollY<=journey.offsetTop : p<=desktopFoldStart;
    const foldingNow = !paperReading;
    paperReadingFraction=paperReading ? ((compact||widePaperFlow)?clamp(scrollY/journey.offsetTop):0) : null;
    newspaper.style.visibility=paperReading?'visible':'hidden';
    folding.style.display=foldingNow?'block':'none';
    $$('.fold-panel.right').forEach(n=>{n.style.transform=`rotateY(${-180*geo.fold1}deg)`;});
    $('.fold-row.lower').style.transform=`rotateX(${180*geo.fold2}deg)`;
    // Contact shade belongs to the moving surfaces, never a cross above the world.
    // Zero at both flat endpoints; only the currently bending hinge deepens.
    folding.style.setProperty('--hinge-v', Math.sin(Math.PI*geo.fold1).toFixed(5));
    folding.style.setProperty('--hinge-h', Math.sin(Math.PI*geo.fold2).toFixed(5));
    // Keep the backside above the completed stack without flattening intermediate 3D hinges.
    $('.fold-row.upper').style.zIndex='1';
    $('.fold-row.lower').style.zIndex='2';
    const bagReading = p >= (compact?.34:desktopBagReady);
    if (!bagReading) endDialGesture();
    // The watch remains rendered while the bag is inert: occlusion, never visibility,
    // reveals the same case. It first lifts vertically clear, then travels/grows.
    const watchLift = ease(range(foldProgress,compact?.23:.305,compact?.28:.35));
    const watchTravel = ease(range(foldProgress,compact?.28:.35,compact?.34:desktopBagReady));
    const watchStart = compact ? {x:64,y:260,s:.43,clear:85} : {x:175,y:470,s:.42,clear:130};
    const watchX = mix(watchStart.x,compact?14:824,watchTravel);
    const watchY = mix(mix(watchStart.y,watchStart.clear,watchLift),compact?350:182,watchTravel);
    const watchScale = mix(watchStart.s,1,watchTravel);
    watch.style.transform=`translate(${watchX}px,${watchY+bagY}px) scale(${watchScale})`;
    // Once its entire case has cleared every front surface, it passes in front
    // of the side wall during travel. At the layer change there is no overlap.
    watch.style.zIndex=watchLift===1?'45':'33';
    activate(watch,bagReading);
    watch.style.setProperty('--watch-ui',String(watchTravel));
    watch.dataset.lift=watchLift.toFixed(5); watch.dataset.travel=watchTravel.toFixed(5);
    activate(bag,bagReading);$('.bag-controls').style.visibility=bagReading?'visible':'hidden';$('.scene-title').style.visibility=foldProgress> (compact?.26:.34)?'visible':'hidden';
    activate(newspaper,paperReading);
    const chapter=bagReading?'bag':'paper';
    $$('.site-header nav [data-nav]').forEach(n=>n.toggleAttribute('aria-current',n.dataset.nav===chapter));
    const scrollCaption=$<HTMLElement>('#scroll-caption');
    scrollCaption.hidden=bagReading;
    if(!bagReading)scrollCaption.textContent='打开摄影包 ↓';
    document.body.classList.toggle('bag-footer-visible',bagReading);
  }
  function printedSpreads(){return $$<HTMLElement>(':scope > .spread',spreads);}
  function genreButtons(){
    $$('button[data-genre]').forEach(n=>n.toggleAttribute('aria-current',Number(n.dataset.genre)===genre));
    const total=printedSpreads().length;
    const counter=$('.book-page-counter',bookNav), count=`${spreadIndex + 1} / ${total}`;
    if (counter.textContent !== count) counter.textContent=count;
    if (currentObject === 'handbook') $('h2',peerTop).textContent = `外拍手册 · ${genreNames[genres[genre]]}`;
    $<HTMLButtonElement>('#prev-page').disabled=spreadIndex===0;
    $<HTMLButtonElement>('#next-page').disabled=spreadIndex===total-1;
  }
  function goProgress(p:number){scrollTo({top:journey.offsetTop+readingDistance*p,behavior:'instant'});renderScene();}
  let turnAnimation:Animation|null=null,turnToken=0;
  function cancelTurn(){turnToken++;turnAnimation?.cancel();turnAnimation=null;leaf.style.display='none';}
  function goSpread(index:number,publish=true){
    retainedPosition=null;
    const previous=spreadIndex;
    spreadIndex=clamp(index,0,printedSpreads().length-1);
    genre=Number(printedSpreads()[spreadIndex].dataset.genre);
    if(publish&&genre!==lastPublishedGenre)onGenre(genre);
    lastPublishedGenre=genre;
    const animate=reader.open&&currentObject==='handbook'&&reader.dataset.phase==='reading'&&!staticMode&&
      (mobilePortrait ? publish && previous!==spreadIndex && !reducedQuery.matches : Math.abs(previous-spreadIndex)===1);
    cancelTurn();layoutReader(animate&&(compact||mobilePortrait)&&spreadIndex<previous?previous:spreadIndex);genreButtons();
    if(animate)void turnPage(previous,spreadIndex);
  }
  function goGenre(index:number,publish=true){
    const first=printedSpreads().findIndex(page=>Number(page.dataset.genre)===clamp(index,0,2));
    goSpread(Math.max(0,first),publish);
  }
  async function turnPage(previous:number,next:number){
    const token=turnToken,forward=next>previous,pages=printedSpreads(),left=pages[Math.min(previous,next)],right=pages[Math.max(previous,next)];
    const source=pages[previous];
    if(compact||mobilePortrait){
      // The single-column reader keeps the same left-hand book spine.
      $('.leaf-front').replaceChildren(cloneInert(forward?source:pages[next]));$('.leaf-back').replaceChildren(cloneInert(forward?pages[next]:source));
      leaf.style.cssText=`display:block;left:0;top:0;width:${spreads.clientWidth}px;height:${mobilePortrait ? spreads.clientHeight : 1220}px;transform-origin:0 50%;`;
      turnAnimation=leaf.animate([{transform:`rotateY(${forward?0:-180}deg)`},{transform:`rotateY(${forward?-180:0}deg)`}],{duration:mobilePortrait ? 320 : 420,easing:'ease-in-out'});
    }else{
      // Forward: the old right page becomes the next left page. Reverse reuses
      // exactly those two printed faces, viewed from the opposite side.
      $('.leaf-front').replaceChildren(cloneInert(left.children[1]));$('.leaf-back').replaceChildren(cloneInert(right.children[0]));
      [left,right].forEach(n=>{n.style.display='grid';n.style.removeProperty('visibility');activate(n,true);n.inert=true;});
      left.style.clipPath='inset(0 50% 0 0)';right.style.clipPath='inset(0 0 0 50%)';
      leaf.style.cssText='display:block;left:0;top:0;width:460px;height:610px;transform-origin:0 50%;';
      turnAnimation=leaf.animate([{transform:`rotateY(${forward?0:-180}deg)`},{transform:`rotateY(${forward?-180:0}deg)`}],{duration:420,easing:'ease-in-out'});
    }
    leaf.style.setProperty('--turn-shade','.7');
    try{await turnAnimation.finished;}catch{}if(token!==turnToken||destroyed)return;
    turnAnimation.cancel();turnAnimation=null;layoutReader();
  }
  function navigate(target:'paper'|'bag'|'book'|'subscribe',opener:HTMLElement){
    if(target==='book' && opener.dataset.genreTarget){
      const index=genres.findIndex(item=>item===opener.dataset.genreTarget);
      if(index>=0){handbookScroll=0;goGenre(index);}
    }
    if(target==='book'||target==='subscribe'){requestPeer(target==='book'?'handbook':'subscription',opener);return;}
    requestPeer(null);
    if(mobilePortrait)turnMobilePage(target);
    else if(staticMode)({paper:newspaper,bag})[target].scrollIntoView({block:'start',behavior:'instant'});
    else if(target==='paper'){scrollTo({top:0,behavior:'instant'});renderScene();}
    else goProgress(compact?.43:.46);
  }

  // One native reading layer holds the original book and the original preview form.
  const reader=el('dialog','peer-reader') as HTMLDialogElement;
  reader.id='peer-reader';reader.setAttribute('aria-label','随身物件阅读层');
  const toolbar=el('div','peer-toolbar');
  toolbar.innerHTML='<span>HIKARI / 随身物件</span><button type="button" data-peer="handbook">手册</button><button type="button" data-peer="subscription">订阅单</button><button type="button" data-peer="planner">计划本</button><button type="button" data-close-peer aria-label="收回物件">收回包中 ×</button>';
  const surface=el('div','peer-surface');const peerTop=el('div','mobile-peer-top');
  peerTop.innerHTML='<h2 tabindex="-1">订阅单</h2><button type="button" data-close-peer>收回包中 ×</button>';
  reader.append(toolbar,peerTop,surface);journey.after(reader);
  const bookTrigger=el('button','peer-pull handbook-pull');
  bookTrigger.dataset.peer='handbook';bookTrigger.setAttribute('aria-label','从背包取出摄影手册');
  const slipTrigger=el('button','peer-pull subscription-pull');
  slipTrigger.dataset.peer='subscription';slipTrigger.setAttribute('aria-label','从背包取出订阅单');bag.append(bookTrigger,slipTrigger);
  const holder=Symbol('peer-reader');
  const detailHolder=Symbol('detail-dialog');
  let currentObject:'handbook'|'subscription'|null=null, returnFocus:HTMLElement|null=null;
  let returnScroll=0, subscriptionScroll=0, handbookScroll=0,returnTarget:string|null=null;
  function phase(value:string){reader.dataset.phase=value;if(currentObject)(currentObject==='handbook'?book:slip).dataset.phase=value;}
  function dockObjects(){
    (mobilePortrait?canvas:bag).append(book,slip);book.append(bookNav);
    book.classList.add('peer-docked');slip.classList.add('peer-docked');
    book.removeAttribute('style');slip.removeAttribute('style');cover.removeAttribute('style');
    book.style.setProperty('--book-open','0');book.dataset.open='0';
    spreads.style.clipPath=mobilePortrait?'none':'inset(0 0 0 50%)';cover.style.display='block';
    activate(book,false);activate(slip,false);bookNav.style.visibility='hidden';
    bookTrigger.hidden=false;slipTrigger.hidden=false;
    book.dataset.phase=slip.dataset.phase='docked';
  }
  function layoutReader(visibleGenre=spreadIndex){
    if(!reader.open)return;
    if(currentObject==='handbook'){
      const navHost = mobilePortrait ? reader : surface;
      if (bookNav.parentElement !== navHost) navHost.append(bookNav);
      printedSpreads().forEach((n,i)=>{n.style.display=mobilePortrait?'block':compact||i===visibleGenre?'grid':'none';n.style.clipPath='none';activate(n,i===visibleGenre);});
      spreads.style.removeProperty('width');spreads.style.removeProperty('display');spreads.style.clipPath='none';
      leaf.style.display='none';bookNav.style.visibility='visible';if(compact)spreads.scrollLeft=visibleGenre*spreads.clientWidth;
      book.dataset.open='1';book.style.setProperty('--book-open','1');cover.style.transform='rotateY(-180deg)';
      cover.style.zIndex='0';genreButtons();
    }
  }
  async function openObject(value:'handbook'|'subscription',trigger:HTMLElement|null,immediate:boolean){
    if(destroyed)return;
    if (!immediate) {
      returnScroll = scrollY;
      if (mobilePortrait) {
        showMobilePage('bag');
        canvas.scrollIntoView({block:'center',behavior:'instant'});
      } else if (staticMode) bag.scrollIntoView({block:'center',behavior:'instant'});
      else goProgress(compact?.43:.46);
    }
    const node=value==='handbook'?book:slip;
    returnFocus=trigger;
    if(trigger?.dataset.nav)returnTarget=`${trigger.closest('#newspaper')?'#newspaper':'.site-header'} [data-nav="${trigger.dataset.nav}"]${trigger.dataset.genreTarget ? `[data-genre-target="${trigger.dataset.genreTarget}"]` : ''}`;
    else returnTarget=value==='handbook'?'.handbook-pull':'.subscription-pull';
    currentObject=value;if(value==='subscription')$('h2',peerTop).textContent='订阅单';phase('extracting');lockModalPage(holder);
    const lift=dockLift(node);
    await objectMotion(node,[{transform:lift.pose},{transform:lift.raised}],220,immediate||activePeer()!==value);
    if(destroyed)return;
    node.style.transform=lift.raised;
    const raised=node.getBoundingClientRect();
    node.classList.remove('peer-docked');node.removeAttribute('style');surface.append(node);if(value==='handbook')surface.append(bookNav);
    reader.dataset.object=value;reader.showModal();activate(node,true);
    (value==='handbook'?bookTrigger:slipTrigger).hidden=true;
    surface.scrollTop=0;layoutReader();
    if(value==='handbook'){if(!compact)$('.cover-back').replaceChildren(cloneInert(printedSpreads()[spreadIndex].children[0]));cover.style.zIndex='8';cover.style.transform='rotateY(0deg)';book.style.setProperty('--book-open','0');spreads.style.clipPath=mobilePortrait?'none':'inset(0 0 0 50%)';}
    const to=node.getBoundingClientRect();
    phase('travelling');surface.inert=true;
    await objectMotion(node,[{transform:rectTransform(raised,to)},{transform:'none'}],260,immediate||activePeer()!==value);
    if(destroyed)return;
    phase('opening');
    if(value==='handbook'){
      book.style.setProperty('--book-open','1');spreads.style.clipPath='none';
      await Promise.all([objectMotion(cover,[{transform:'rotateY(0deg)'},{transform:'rotateY(-180deg)'}],280,immediate||activePeer()!==value),...['.shell-left','.paper-stack-left'].map(selector=>objectMotion($(selector,book),[{transform:'rotateY(180deg)'},{transform:'rotateY(0deg)'}],280,immediate||activePeer()!==value))]);
    }else await objectMotion(node,[{transform:'perspective(1200px) rotateX(-15deg)'},{transform:'none'}],220,immediate||activePeer()!==value);
    if(destroyed)return;
    layoutReader();phase('reading');surface.inert=false;
    surface.scrollTop=value==='handbook'?handbookScroll:subscriptionScroll;
    if(immediate)restoreDetailContext();
    if(!immediate)(value==='handbook'?bookNav.querySelector<HTMLElement>('[aria-current]'):mobilePortrait?$('h2',peerTop):$<HTMLElement>('#place',slip))?.focus({preventScroll:true});
  }
  async function closeObject(immediate:boolean){
    if(destroyed||!currentObject)return;
    const value=currentObject,node=value==='handbook'?book:slip;
    if(value==='handbook')handbookScroll=surface.scrollTop;else subscriptionScroll=surface.scrollTop;
    cancelTurn();surface.inert=true;phase('opening');
    if(value==='handbook'){
      if(!compact){
        // Carry the current printed left page on the cover's inward face.
        // Clip its stationary copy before the first closing frame is painted.
        $('.cover-back').replaceChildren(cloneInert(printedSpreads()[spreadIndex].children[0]));
        spreads.style.clipPath=mobilePortrait?'none':'inset(0 0 0 50%)';
      }
      cover.style.zIndex='8';bookNav.style.visibility='hidden';
      await Promise.all([objectMotion(cover,[{transform:'rotateY(-180deg)'},{transform:'rotateY(0deg)'}],240,immediate),...['.shell-left','.paper-stack-left'].map(selector=>objectMotion($(selector,book),[{transform:'rotateY(0deg)'},{transform:'rotateY(180deg)'}],240,immediate))]);
      if(destroyed)return;cover.style.zIndex='8';cover.style.transform='rotateY(0deg)';book.style.setProperty('--book-open','0');spreads.style.clipPath=mobilePortrait?'none':'inset(0 0 0 50%)';bookNav.style.visibility='hidden';
    }else await objectMotion(node,[{transform:'none'},{transform:'perspective(1200px) rotateX(-15deg)'}],180,immediate);
    const from=node.getBoundingClientRect();
    // Measure both real bag positions, with the source behind the same leather lip.
    const before=node.nextSibling;(mobilePortrait?canvas:bag).append(node);node.classList.add('peer-docked');node.removeAttribute('style');
    const lift=dockLift(node);node.style.transform=lift.raised;const raised=node.getBoundingClientRect();
    node.classList.remove('peer-docked');node.removeAttribute('style');surface.insertBefore(node,before?.parentNode===surface?before:null);
    const to=node.getBoundingClientRect();
    phase('travelling');await objectMotion(node,[{transform:rectTransform(from,to)},{transform:rectTransform(raised,to)}],260,immediate);
    if(destroyed)return;
    reader.close();(mobilePortrait?canvas:bag).append(node);node.classList.add('peer-docked');node.removeAttribute('style');node.style.transform=lift.raised;activate(node,false);
    phase('extracting');await objectMotion(node,[{transform:lift.raised},{transform:lift.pose}],220,immediate);
    if(destroyed)return;
    unlockModalPage(holder);currentObject=null;surface.inert=false;dockObjects();
    const target=returnFocus?.isConnected?returnFocus:(returnTarget?document.querySelector<HTMLElement>(returnTarget):null);
    // A focused guide on the sticky sheet can scroll past its handoff before
    // the next frame starts the fold. Return it to the readable side.
    if (mobilePortrait && newspaper.contains(target)) { showMobilePage('paper'); timeline?.draw(hour); }
    const paperReturn=!staticMode&&(widePaperFlow||compact)&&newspaper.contains(target);
    scrollTo({top:paperReturn?Math.min(returnScroll,journey.offsetTop):returnScroll,behavior:'instant'});
    renderScene();
    const fallback=value==='handbook'?bookTrigger:slipTrigger;
    const focus=target?.getClientRects().length&&!target.closest('[inert]')?target:fallback;
    focus.focus({preventScroll:true});
    phase('docked');
  }
  const unregister=[registerPeer('handbook',{open:(trigger,instant)=>openObject('handbook',trigger,instant),close:closeObject}),registerPeer('subscription',{open:(trigger,instant)=>openObject('subscription',trigger,instant),close:closeObject})];
  on(window,'hikari:peer-dock' as 'scroll',()=>{if(mobilePortrait){showMobilePage('bag');bag.scrollIntoView({block:'start',behavior:'instant'});}else if(staticMode)bag.scrollIntoView({block:'center',behavior:'instant'});else goProgress(compact?.43:.46);});
  const unbindPaper=bindPaperGestures(spreads,delta=>{if(!reader.open||currentObject!=='handbook'||reader.dataset.phase!=='reading'||turnAnimation||spreadIndex+delta<0||spreadIndex+delta>=printedSpreads().length)return false;goSpread(spreadIndex+delta);return true;});
  on(document,'keydown',event=>{if(event.key==='Escape'&&currentObject&&!reader.open){event.preventDefault();requestPeer(null);}});
  on(peerTop, 'click', event => {
    if (event.target instanceof Element && event.target.closest('[data-close-peer]')) requestPeer(null);
  });
  on(reader,'cancel',event=>{event.preventDefault();requestPeer(null);});
  on(reader,'click',event=>{
    if(!currentObject||reader.dataset.phase!=='reading')return;
    const target=event.target;
    const content=currentObject==='handbook'?'.handbook,.book-nav,.mobile-peer-top':'.subscription,.mobile-peer-top';
    if(target instanceof Element&&!target.closest(content))requestPeer(null);
  });
  on(toolbar,'click',event=>{const target=(event.target as Element).closest<HTMLElement>('[data-peer],[data-close-peer]');if(target)requestPeer(target.dataset.peer as PeerObject??null,target);});
  on(bag,'click',event=>{const target=(event.target as Element).closest<HTMLElement>('[data-peer]');if(target)requestPeer(target.dataset.peer as PeerObject,target);});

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
    if (!mobilePortrait && !detailBody.querySelector('.detail-shell, .sources-sheet')) return 0;
    const bar = detailBody.querySelector<HTMLElement>('.timeline-filter-bar');
    const toggle = mobilePortrait ? detailBody.querySelector<HTMLElement>('.detail-toc-toggle') : null;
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
    if (jump) { scrollMatrix(jump.dataset.jumpHour === 'selected' ? loupe?.selected ?? hour : Number(jump.dataset.jumpHour), true); return; }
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
      detailDialog.scrollTo({ top, behavior: staticMode || reducedQuery.matches ? 'instant' : 'smooth' });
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
  function renderSourceTable(){sourceView={kind:'table'};showSource(sourceTableHtml(journal,sourceGroup,sourceFilter,hour));}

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
      focusSourceCell(detailBody.querySelector(`[data-source-row="${hour}"] [data-source-cell]`));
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
      chart.setAttribute('viewBox', mobilePortrait ? '0 0 356 158' : '0 0 680 158');
      for (const tick of chart.querySelectorAll('text[data-day-x]')) {
        const x = Number(tick.getAttribute('data-day-x'));
        tick.setAttribute('x', String(mobilePortrait ? 72 + (x-72)*264/580 : x));
      }
    }
    detailDialog.style.setProperty('--dialog-heading-height', $('.dialog-top',detailDialog).offsetHeight + 'px');
    const filterBar = detailBody.querySelector<HTMLElement>('.timeline-filter-bar');
    detailDialog.style.setProperty('--timeline-filter-height', (filterBar?.offsetHeight ?? 0) + 'px');
    if (!mobilePortrait) return;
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
      behavior:smooth && !staticMode && !reducedQuery.matches ? 'smooth' : 'instant'});
  }
  function renderDetail(kind:string){
    loupe?.destroy();loupe=undefined;
    $('#detail .dialog-top span').textContent=`逐光 · ${detailShortLabel(kind, '详情')}`;
    const content=el('div','dialog-content');
    // detailHtml escapes all data; it contains no user-authored markup.
    content.innerHTML=detailHtml(journal,kind,hour);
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
    if(kind==='hours') loupe=mountHourLoupe(content,hour,index=>hourDetailHtml(journal,index));
  }
  function openDetail(kind:string,button:HTMLElement,options?:{pushHistory?:boolean}){
    if(!detailDialog.open){
      detailHistory=[];
      opener=button;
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
    if (kind === 'hours') scrollMatrix(hour);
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
  on($('#close-detail'),'click',()=>$<HTMLDialogElement>('#detail').close());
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
    if(needsReturn&&opener?.isConnected&&!opener.closest('[inert]'))opener.focus({preventScroll:true});
  });
  on($<HTMLDialogElement>('#detail'),'click',e=>{if(e.target===$<HTMLDialogElement>('#detail')){const r=$<HTMLDialogElement>('#detail').getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)$<HTMLDialogElement>('#detail').close();}});
  on(document,'click',e=>{
    if(!(e.target instanceof Element))return;
    if (mobilePortrait && e.target.closest('.skip[href="#newspaper"]')) {e.preventDefault();turnMobilePage('paper');return;}
    if (e.target.closest('[data-collect-planner]')) { detailDialog.close(); return; }
    if(sourceAction(e.target))return;
    let detail = e.target.closest<HTMLElement>('[data-detail]');
    if (!detail && !e.target.closest('a, button, input, select, textarea, summary') && !window.getSelection()?.toString()) {
      detail = e.target.closest('#detail .window-schedule-table tr[data-single-slot]')
        ?.querySelector<HTMLButtonElement>('.schedule-slot-chip') ?? null;
    }
    const device=e.target.closest<HTMLElement>('[data-device]'),nav=e.target.closest<HTMLElement>('[data-nav]'),gn=e.target.closest<HTMLElement>('button[data-genre]');
    if(detail){
      e.preventDefault();
      const { detail: kind, hour: targetHour } = detail.dataset;
      if (kind === 'hours' && targetHour && /^(?:[01]\d|2[0-3])$/.test(targetHour)) setHour(Number(targetHour));
      openDetail(kind!,detail);
    }
    else if (e.target.closest('[data-mobile-device]')) {
      const cell=e.target.closest<HTMLElement>('[data-mobile-device]')!;
      openDetail(cell.dataset.mobileDevice!,cell);
    }
    else if(device)openDetail(device.dataset.device!,device);
    else if(nav){e.preventDefault();navigate(nav.dataset.nav as 'paper'|'bag'|'book'|'subscribe',nav);}
    else if(gn)goGenre(Number(gn.dataset.genre));
  });
  on($('#prev-page'),'click',()=>goSpread(spreadIndex-1));on($('#next-page'),'click',()=>goSpread(spreadIndex+1));
  on(spreads,'scroll',()=>{if(turnAnimation||!compact||!reader.open||currentObject!=='handbook'||!spreads.clientWidth)return;const selected=clamp(Math.round(spreads.scrollLeft/spreads.clientWidth),0,printedSpreads().length-1);if(selected!==spreadIndex)goSpread(selected);},{passive:true});
  on($('#motion-toggle'),'click',()=>{staticMode=!staticMode;setupMode();});
  on(mobilePortraitQuery,'change',scheduleResize);
  on(compactQuery,'change',scheduleResize);
  on(reducedQuery,'change',()=>{staticMode=reducedQuery.matches;setupMode();});
  function scheduleScene(){if(!mobilePortrait&&!destroyed&&!framePending&&!resizeAnchor){framePending=true;rafId=requestAnimationFrame(renderScene);}}
  on(window,'scroll',scheduleScene,{passive:true});
  let resizeTimer:ReturnType<typeof setTimeout> | undefined;
  function scheduleResize(){
    if(detailDialog.open)syncSourceScrollHint();
    // Keyboard and browser chrome height changes leave the natural portrait
    // layout intact, including an extraction, a dial drag or an open TOC.
    if (mobilePortrait && mobilePortraitQuery.matches && document.documentElement.clientWidth === measuredWidth && (document.documentElement.clientHeight > measuredWidth) === measuredPortrait) {syncDialogLayout();return;}
    resizeAnchor??={p:progress,reading:paperReadingFraction};clearTimeout(resizeTimer);resizeTimer=setTimeout(setupMode,100);}
  on(window,'resize',scheduleResize);

  const form=$<HTMLFormElement>('#subscription');
  on(form,'submit',e=>{
    e.preventDefault();const place=$<HTMLInputElement>('#place').value.trim();
    $<HTMLInputElement>('#place').setCustomValidity(place?'':'请填写关注地点。');if(!form.reportValidity())return;
    const slot=$<HTMLInputElement>('input[name="slot"]:checked',form).value;
    if(!['08:00','14:00'].includes(slot))return;
    $('#registration-text').textContent=`${place} · ${slot} 北京时间 / 简报摘要与对应地点网页入口的界面预览`;
    $('#registration').hidden=false;if(mobilePortrait)$('#registration').scrollIntoView({block:'nearest',behavior:'instant'});$('#subscription-status').textContent='';scheduleScene();
  });
  on($<HTMLInputElement>('#place'),'input',()=>$<HTMLInputElement>('#place').setCustomValidity(''));
  on($('#edit-preview'),'click',()=>{$('#registration').hidden=true;$('#subscription-status').textContent='可调整地点与时段，再预览。';$<HTMLInputElement>('#place').focus();scheduleScene();});
  on($('#stop-preview'),'click',()=>{$('#registration').hidden=true;$('#registration-text').textContent='';$('#subscription-status').textContent='已停止本次预览。';$('button[type="submit"]',form).focus();scheduleScene();});

  let pendingRestore:ObjectSnapshot|null=null;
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
  function readingAnchor(root:HTMLElement,selector:string){
    const boundary=root===newspaper?80:root.getBoundingClientRect().top+stickyFilterInset()+65;
    const nodes=$$<HTMLElement>(selector,root);
    const node=nodes.find(n=>n.getBoundingClientRect().bottom>boundary)??nodes.at(-1);
    return node?{key:node.dataset.readingAnchor??node.dataset.detailSection??'',offset:node.getBoundingClientRect().top-boundary}:null;
  }
  function restoreDetailContext(){
    const saved=pendingRestore;if(!saved)return;pendingRestore=null;
    const detail=saved.detail;if(!detail)return;
    const target=(detail.opener?document.querySelector<HTMLElement>(detail.opener):null)??printedSpreads()[spreadIndex].querySelector<HTMLElement>(`[data-detail="${CSS.escape(detail.kind)}"]`);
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
  renderHours();renderReadings();setupMode();
  lastPublishedGenre=initialGenre; genre=initialGenre;
  // Measurement never publishes the initial landscape frame over a URL genre.
  goGenre(initialGenre,false);
  on(window,'load',()=>{if(!mobilePortrait&&!staticMode){buildFolds();measurePaperStart();renderScene();}});
  return {
    isStatic(){return staticMode;},
    selectHour(value:number){hour=value;renderReadings();},
    selectGenre(value:number){if(value!==lastPublishedGenre){lastPublishedGenre=value;goGenre(value,false);}},
    snapshot():ObjectSnapshot{
      const dialog=$<HTMLDialogElement>('#detail');
      const region=dialog.querySelector<HTMLElement>('.hours-scroll,.source-table-scroll');
      const position=manualPosition();
      return {activeObject:activePeer(),genre,spread:spreadIndex,manualAnchor:position.copy,withinGenreRatio:position.ratio,
        mobilePage:mobilePortrait?mobilePage:undefined,scroll:cancelFold?0:scrollY,paperPeriod:newspaper.querySelector<HTMLElement>('[data-paper-period][aria-pressed="true"]')?.dataset.paperPeriod,progress,reading:paperReadingFraction,paperAnchor:mobilePortrait&&(cancelFold||mobilePage==='bag')?null:readingAnchor(newspaper,'[data-reading-anchor]'),
        detail:dialog.open?{kind:activeDetail,scroll:dialog.scrollTop,opener:targetSelector(opener),anchor:readingAnchor(dialog,'[data-detail-section]'),expanded:expandedDetails(dialog),
          history:[...detailHistory],
          ...timelineSelection(dialog),
          tableLeft:region?.scrollLeft,tableTop:region?.scrollTop,sourceView,sourceGroup,sourceFilter,
          sourceOverview:sourceReturn(sourceOverview),sourceTable:sourceReturn(sourceTable),
          hour:loupe?.selected??null,
          sourceId:sourceView.kind==='record'?journal.weather.sources[sourceView.recordIndex]?.id:undefined}:null,
        place:$<HTMLInputElement>('#place').value,slot:$<HTMLInputElement>('input[name="slot"]:checked',slip).value,preview:!$('#registration').hidden,previewText:$('#registration-text').textContent??'',status:$('#subscription-status').textContent??'',returnScroll,returnTarget,handbookScroll:currentObject==='handbook'?surface.scrollTop:handbookScroll,subscriptionScroll:currentObject==='subscription'?surface.scrollTop:subscriptionScroll};
    },
    restore(saved:ObjectSnapshot){
      if(mobilePortrait)showMobilePage(saved.mobilePage??'paper');
      if(mobilePortrait && saved.paperPeriod)timeline?.selectPeriod(saved.paperPeriod,hour);
      genre=saved.genre;goGenre(genre,false);
      if(saved.manualAnchor || saved.withinGenreRatio !== undefined){
        const position={genre:saved.genre,copy:saved.manualAnchor ?? null,ratio:saved.withinGenreRatio ?? 0};
        goSpread(indexAt(position),false);
        retainedPosition=position;
      }else if(saved.spread!==undefined)goSpread(saved.spread,false);
      if(saved.activeObject==='handbook'&&saved.detail?.opener){
        const entry=document.querySelector(saved.detail.opener);
        const page=entry?.matches('.journal-page-link')?entry.closest<HTMLElement>('.journal-spread'):null;
        if(page)goSpread(printedSpreads().indexOf(page),false);
      }
      $<HTMLInputElement>('#place').value=saved.place;
      const radio=slip.querySelector<HTMLInputElement>(`input[name="slot"][value="${saved.slot}"]`);if(radio)radio.checked=true;
      $('#registration').hidden=!saved.preview;$('#registration-text').textContent=saved.previewText;$('#subscription-status').textContent=saved.status;
      returnScroll=saved.returnScroll;returnTarget=saved.returnTarget;handbookScroll=saved.handbookScroll;subscriptionScroll=saved.subscriptionScroll;
      if(saved.scroll!==undefined)scrollTo({top:saved.scroll,behavior:'instant'});
      if(!mobilePortrait&&!staticMode&&saved.progress!==undefined&&(saved.reading===null||saved.progress>=desktopBagReady))goProgress(saved.progress);
      else if(saved.paperAnchor&&(!mobilePortrait||newspaper.getBoundingClientRect().bottom>0)){const node=[...newspaper.querySelectorAll<HTMLElement>('[data-reading-anchor]')].find(n=>n.dataset.readingAnchor===saved.paperAnchor!.key);if(node)scrollBy({top:node.getBoundingClientRect().top-80-saved.paperAnchor.offset,behavior:'instant'});}
      renderScene();pendingRestore=saved;
      if(saved.activeObject==='handbook'||saved.activeObject==='subscription')requestPeer(saved.activeObject,saved.returnTarget?document.querySelector<HTMLElement>(saved.returnTarget):null,true);
      else restoreDetailContext();
    },
    destroy(){destroyed=true;cancelFold?.();unlockModalPage(foldLock);delete document.body.dataset.mobilePage;document.body.classList.remove('mobile-fold-running');headingObserver.disconnect();cancelTurn();unbindPaper();unregister.forEach(fn=>fn());forgetPeer('handbook');forgetPeer('subscription');loupe?.destroy();loupe=undefined;endDialGesture();scope.abort();clearTimeout(resizeTimer);if(rafId)cancelAnimationFrame(rafId);[...reader.getAnimations({subtree:true}),...book.getAnimations(),...slip.getAnimations()].forEach(a=>a.cancel());reader.close();unlockModalPage(holder);reader.remove();const dialog=$<HTMLDialogElement>('#detail');if(dialog.open)dialog.close();unlockModalPage(detailHolder);pocketPaper.remove();document.body.style.removeProperty('--handbook-viewport-height');document.body.classList.remove('mobile-portrait','compact','flow-paper','peer-objects','bag-footer-visible');document.body.classList.add('static');}
  };
}
function detailShortLabel(kind:string,fallback='上一页') {
  const labels:Record<string,string>={overview:'天气概览',timeline:'拍摄时段',sources:'数据与出处',sunset:'晚霞观察',hours:'24 小时明细',wind:'风温湿说明',direction:'太阳位置说明',light:'光线说明',weather:'天色与空气说明','advice-landscape':'风光气象依据','advice-portrait':'人像气象依据','advice-street':'街拍气象依据'};
  return kind.startsWith('window-')||kind.startsWith('windows-')?'时段详情':labels[kind]??fallback;
}
type DetailHistoryEntry={kind:string;label:string;scroll:number;expanded:number[];timelineGenre?:string;timelinePeriod?:string;focusSelector:string|null};
type SourceReturn={top:number;left:number;selector:string;expanded:number[]};
type SourceView={kind:'overview'|'table'}|{kind:'metric';field:FieldKey|'light';hour:number}|{kind:'record';recordIndex:number};
type ReadingAnchor={key:string;offset:number};
export type ObjectSnapshot={
  activeObject:PeerObject|null;genre:number;place:string;slot:string;preview:boolean;previewText:string;status:string;
  returnScroll:number;returnTarget:string|null;handbookScroll:number;subscriptionScroll:number;
  mobilePage?:'paper'|'bag';paperPeriod?:string;spread?:number;withinGenreRatio?:number;manualAnchor?:{id:string;offset:number}|null;scroll?:number;progress?:number;reading?:number|null;paperAnchor?:ReadingAnchor|null;
  detail?:{kind:string;scroll:number;opener:string|null;anchor:ReadingAnchor|null;expanded:number[];
    history?:DetailHistoryEntry[];timelineGenre?:string;timelinePeriod?:string;tableLeft?:number;tableTop?:number;sourceView?:SourceView;sourceGroup?:SourceGroup;sourceFilter?:boolean;
    sourceOverview?:SourceReturn;sourceTable?:SourceReturn;hour?:number|null;sourceId?:string}|null;
};
