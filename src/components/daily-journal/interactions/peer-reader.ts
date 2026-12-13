/**
 * 文件作用：驱动摄影手册和订阅单从背包移入阅读层，处理手册分页、翻页、题材切换及阅读位置恢复。
 *
 * 模块调用关系：
 * - 上游调用方：daily-journal/runtime.ts 创建并协调阅读器。
 * - 下游依赖：shared/peer-objects 协调物件开合，paper-wheel 处理翻页手势，modal-lock 管理滚动锁，handbook-pagination 和 dom 完成分页及 DOM 操作。
 */

import { lockModalPage, unlockModalPage } from '../../shared/modal-lock';
import { activePeer, dockLift, forgetPeer, liftedCover, objectMotion, rectTransform, registerPeer, requestPeer, travelBookCover, type PeerObject } from '../../shared/peer-objects';
import { bindPaperCorners, clearPaperDrag } from '../../shared/paper-corners';
import { createPaperTurn } from '../../shared/paper-turn';
import { bindPaperGestures } from '../../shared/paper-wheel';
import { $, $$, activate, clamp, cloneInert, el, type JournalMode, type Listen } from './dom';
import { paginateJournalHandbook } from './handbook-pagination';

type ManualPosition = { genre: number; ratio: number; copy: { id: string; offset: number } | null };

export type PeerSnapshot = {
  activeObject: PeerObject | null;
  genre: number;
  spread?: number;
  withinGenreRatio?: number;
  manualAnchor?: ManualPosition['copy'];
  place: string;
  slot: string;
  preview: boolean;
  previewText: string;
  status: string;
  returnScroll: number;
  returnTarget: string | null;
  handbookScroll: number;
  subscriptionScroll: number;
};

type PeerReaderOptions = {
  initialGenre: number;
  onGenre: (genre: number) => void;
  genreName: (genre: number) => string;
  mode: JournalMode;
  isDestroyed: () => boolean;
  getDock: () => HTMLElement;
  revealBagForPeer: () => void;
  returnFromPeer: (target: HTMLElement | null, scroll: number) => void;
  scheduleScene: () => void;
  restoreDetailContext: () => void;
};

export function createPeerReader(on: Listen, {
  initialGenre, onGenre, genreName, mode, isDestroyed, getDock, revealBagForPeer, returnFromPeer,
  scheduleScene, restoreDetailContext,
}: PeerReaderOptions) {
  const bag = $('#instruments'), book = $('#handbook'), bookNav = $('#book-nav');
  const spreads = $('#spreads'), cover = $('#book-cover'), leaf = $('#turn-leaf'), journey = $('#journey');
  const slip = $('#subscription');
  let genre = initialGenre, lastPublishedGenre = initialGenre, spreadIndex = 0;

  const authoredSpreads = [...spreads.children];
  let measuredWidth = -1, measuredPortrait = false;
  let viewportWidth = 0, viewportPortrait = false;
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
    const width = mode.mobilePortrait ? viewport.clientWidth : 0;
    const portrait = mode.mobilePortrait && viewport.clientHeight > width;
    if (width === measuredWidth && portrait === measuredPortrait) return;
    const position = measuredWidth === -1 ? { genre, ratio: 0, copy: null } : manualPosition();
    measuredWidth = width;
    measuredPortrait = portrait;
    if (mode.mobilePortrait) {
      const ruler = el('div');
      ruler.style.cssText = 'position:fixed;visibility:hidden;height:100svh;pointer-events:none';
      document.body.append(ruler);
      document.body.style.setProperty('--handbook-viewport-height', `${ruler.offsetHeight}px`);
      ruler.remove();
    }
    spreads.replaceChildren(...authoredSpreads);
    paginateJournalHandbook(spreads, { pagesPerSpread: mode.mobilePortrait ? 1 : 2 });
    spreadIndex = indexAt(position);
    retainedPosition = position;
  }

  function setupViewport() {
    const viewport = document.documentElement;
    viewportWidth = mode.mobilePortrait ? viewport.clientWidth : 0;
    viewportPortrait = mode.mobilePortrait && viewport.clientHeight > viewportWidth;
    const scale = Math.min(1, (innerWidth - 72) / 920, (innerHeight - 128) / 610);
    reader.style.setProperty('--compact-book-scale', String(Math.max(.72, scale)));
    const previous = $<HTMLButtonElement>('#prev-page'), next = $<HTMLButtonElement>('#next-page');
    const counter = $('.book-page-counter',bookNav);
    if (mode.mobilePortrait && counter.nextElementSibling !== next) counter.after(next);
    if (!mode.mobilePortrait && bookNav.lastElementChild !== next) bookNav.append(next);
    previous.textContent = mode.mobilePortrait ? '← 上一页' : '←';
    previous.setAttribute('aria-label', mode.mobilePortrait ? '上一页' : '上一对开');
    next.textContent = mode.mobilePortrait ? '下一页 →' : '→';
    next.setAttribute('aria-label', mode.mobilePortrait ? '下一页' : '下一对开');
    // Docked, unopened books only show a cover. Defer measuring the prose
    // until a reader needs pages, then reflow normally on viewport changes.
    if (measuredWidth !== -1) measurePrintedFaces();
  }

  function matchesPortraitMeasurement() {
    const viewport = document.documentElement;
    return viewport.clientWidth === viewportWidth && (viewport.clientHeight > viewportWidth) === viewportPortrait;
  }

  function initializePages() {
    $$<HTMLElement>('.spread').forEach(spread=>{spread.dataset.genrePage??='0';[...spread.children].forEach((page,i)=>{(page as HTMLElement).dataset.pageSide=i===0?'left':'right';});});
    $('.cover-back', book).replaceChildren();
  }

  function printedSpreads(){return $$<HTMLElement>(':scope > .spread',spreads);}
  function genreButtons(reveal = true){
    const total=printedSpreads().length;
    // Rapid input targets the new spread immediately. Printed indicators
    // stay with the old page until the turning leaf has uncovered the new one.
    $<HTMLButtonElement>('#prev-page').disabled=spreadIndex===0;
    $<HTMLButtonElement>('#next-page').disabled=spreadIndex===total-1;
    if (!reveal) return;
    $$('button[data-genre]').forEach(n=>n.toggleAttribute('aria-current',Number(n.dataset.genre)===genre));
    book.style.setProperty('--book-progress', String(spreadIndex / Math.max(1, total - 1)));
    const counter=$('.book-page-counter',bookNav), count=`${spreadIndex + 1} / ${total}`;
    if (counter.textContent !== count) counter.textContent=count;
    if (currentObject === 'handbook') $('h2',peerTop).textContent = `外拍手册 · ${genreName(genre)}`;
  }
  let activeTurn: ReturnType<typeof createPaperTurn> | null = null;
  const canAnimate = () => !mode.staticMode && !mode.reducedMotion;
  const reading = () => reader.open && currentObject === 'handbook' && reader.dataset.phase === 'reading';
  const canStep = (delta: number) => reading() && spreadIndex + delta >= 0 && spreadIndex + delta < printedSpreads().length;

  function cancelTurn() {
    clearPaperDrag(spreads);
    activeTurn?.cancel();
    activeTurn = null;
    leaf.style.display = 'none';
    if (reading() && spreads.querySelector('[data-under-leaf]')) layoutReader();
  }

  function selectSpread(index: number, publish: boolean) {
    retainedPosition = null;
    spreadIndex = clamp(index, 0, printedSpreads().length - 1);
    genre = Number(printedSpreads()[spreadIndex].dataset.genre);
    if (publish && genre !== lastPublishedGenre) onGenre(genre);
    lastPublishedGenre = genre;
  }

  function prepareTurn(previous: number, next: number) {
    const pages = printedSpreads();
    const earlier = pages[Math.min(previous, next)], later = pages[Math.max(previous, next)];
    const single = mode.mobilePortrait;
    // The two sheets under the leaf must not change as the hand reverses.
    // Only the right face of the earlier spread and the left of the later one move.
    for (const page of [earlier, later]) {
      page.inert = true;
      page.toggleAttribute('data-under-leaf', !single || page === later);
      if (!single) page.style.clipPath = page === earlier ? 'inset(0 50% 0 0)' : 'inset(0 0 0 50%)';
      else page.toggleAttribute('data-lifted', page === earlier);
    }
    leaf.style.display = 'block';
    const motion = createPaperTurn({
      leaf, single, forward: next > previous, material: 'handbook',
      front: single ? earlier : earlier.children[1],
      back: single ? later : later.children[0],
      duration: single ? 320 : 420,
      onReveal: genreButtons,
    });
    activeTurn = motion;
    return motion;
  }

  function endTurn(motion: typeof activeTurn) {
    if (activeTurn !== motion || isDestroyed()) return;
    activeTurn = null;
    layoutReader();
  }

  function goSpread(index: number, publish = true) {
    cancelTurn();
    const previous = spreadIndex;
    selectSpread(index, publish);
    const animate = publish && previous !== spreadIndex && reading() && canAnimate();
    if (reader.open && currentObject === 'handbook') layoutReader(!animate);
    else genreButtons();
    if (animate) {
      const motion = prepareTurn(previous, spreadIndex);
      void motion.play().then(() => endTurn(motion));
    }
  }
  function goGenre(index:number,publish=true){
    const first=printedSpreads().findIndex(page=>Number(page.dataset.genre)===clamp(index,0,2));
    goSpread(Math.max(0,first),publish);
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
  let currentObject:'handbook'|'subscription'|null=null, returnFocus:HTMLElement|null=null;
  let returnScroll=0, subscriptionScroll=0, handbookScroll=0,returnTarget:string|null=null;
  function phase(value:string){reader.dataset.phase=value;if(currentObject)(currentObject==='handbook'?book:slip).dataset.phase=value;}
  function dockObjects(){
    getDock().append(book,slip);book.append(bookNav);
    book.classList.add('peer-docked');slip.classList.add('peer-docked');
    book.removeAttribute('style');slip.removeAttribute('style');cover.removeAttribute('style');
    book.style.setProperty('--book-open','0');book.dataset.open='0';
    spreads.style.clipPath=mode.mobilePortrait?'none':'inset(0 0 0 50%)';cover.style.display='block';
    activate(book,false);activate(slip,false);bookNav.style.visibility='hidden';
    bookTrigger.hidden=false;slipTrigger.hidden=false;
    book.dataset.phase=slip.dataset.phase='docked';
  }
  function layoutReader(reveal = true){
    if(!reader.open)return;
    if(currentObject==='handbook'){
      const navHost = mode.mobilePortrait ? reader : surface;
      if (bookNav.parentElement !== navHost) navHost.append(bookNav);
      printedSpreads().forEach((page, i) => {
        page.removeAttribute('data-under-leaf');
        page.removeAttribute('data-lifted');
        page.style.removeProperty('display');
        page.style.clipPath = 'none';
        activate(page, i === spreadIndex);
      });
      spreads.style.removeProperty('width');spreads.style.removeProperty('display');spreads.style.clipPath='none';
      leaf.style.display='none';bookNav.style.visibility='visible';
      book.dataset.open='1';book.style.setProperty('--book-open','1');cover.style.transform='rotateY(-180deg)';
      cover.style.zIndex='0';genreButtons(reveal);
    }
  }
  function setCoverLining() {
    const lining = $('.cover-back', book);
    lining.replaceChildren();
    if (!mode.mobilePortrait) lining.append(cloneInert(printedSpreads()[spreadIndex].children[0]));
  }
  async function hingeCover(opening: boolean, immediate: boolean) {
    const duration = opening ? 370 : 300;
    const pivot = (node: HTMLElement, start: number, end: number) => {
      const angles = opening ? [start, end] : [end, start];
      return objectMotion(node, angles.map(angle => ({transform: 'rotateY(' + angle + 'deg)'})), duration, immediate);
    };
    await Promise.all([pivot(cover, 0, -180), pivot($('.shell-left',book), 180, 0),
      pivot($('.paper-stack-left',book), 180, 0)]);
    $('.cover-back', book).replaceChildren();
  }
  async function openObject(value:'handbook'|'subscription',trigger:HTMLElement|null,immediate:boolean){
    if(isDestroyed())return;
    if (!immediate) {
      returnScroll = scrollY;
      revealBagForPeer();
    }
    if (value === 'handbook') measurePrintedFaces();
    const node=value==='handbook'?book:slip;
    returnFocus=trigger;
    if(trigger?.dataset.nav)returnTarget=`${trigger.closest('#newspaper')?'#newspaper':'.site-header'} [data-nav="${trigger.dataset.nav}"]${trigger.dataset.genreTarget ? `[data-genre-target="${trigger.dataset.genreTarget}"]` : ''}`;
    else returnTarget=value==='handbook'?'.handbook-pull':'.subscription-pull';
    currentObject=value;if(value==='subscription')$('h2',peerTop).textContent='订阅单';phase('extracting');lockModalPage(holder);
    const lift=dockLift(node);
    await objectMotion(node,[{transform:lift.pose},{transform:lift.raised}],220,immediate||activePeer()!==value);
    if(isDestroyed())return;
    node.style.transform=lift.raised;
    const raised = liftedCover(node);
    node.classList.remove('peer-docked');node.removeAttribute('style');surface.append(node);if(value==='handbook')surface.append(bookNav);
    reader.dataset.object=value;reader.showModal();activate(node,true);
    (value==='handbook'?bookTrigger:slipTrigger).hidden=true;
    surface.scrollTop=0;layoutReader();
    if(value==='handbook'){setCoverLining();cover.style.zIndex='8';cover.style.transform='rotateY(0deg)';book.style.setProperty('--book-open','0');spreads.style.clipPath=mode.mobilePortrait?'none':'inset(0 0 0 50%)';}
    const to=node.getBoundingClientRect();
    phase('travelling');surface.inert=true;
    if (value === 'handbook') await travelBookCover(book, raised, true, immediate || activePeer() !== value);
    else await objectMotion(node,[{transform:rectTransform(raised.box,to)},{transform:'none'}],260,immediate||activePeer()!==value);
    if(isDestroyed())return;
    phase('opening');
    if(value==='handbook'){
      book.style.setProperty('--book-open','1');
      await hingeCover(true, immediate || activePeer() !== value);
    }else await objectMotion(node,[{transform:'perspective(1200px) rotateX(-15deg)'},{transform:'none'}],220,immediate||activePeer()!==value);
    if(isDestroyed())return;
    layoutReader();phase('reading');surface.inert=false;
    surface.scrollTop=value==='handbook'?handbookScroll:subscriptionScroll;
    if(immediate)restoreDetailContext();
    if(!immediate)(value==='handbook'?bookNav.querySelector<HTMLElement>('[aria-current]'):mode.mobilePortrait?$('h2',peerTop):$<HTMLElement>('#place',slip))?.focus({preventScroll:true});
  }
  async function closeObject(immediate:boolean){
    if(isDestroyed()||!currentObject)return;
    const value=currentObject,node=value==='handbook'?book:slip;
    if(value==='handbook')handbookScroll=surface.scrollTop;else subscriptionScroll=surface.scrollTop;
    cancelTurn();surface.inert=true;phase('opening');
    if(value==='handbook'){
      if(!mode.mobilePortrait){
        // Carry the current printed left page on the cover's inward face.
        // Clip its stationary copy before the first closing frame is painted.
        setCoverLining();
        spreads.style.clipPath='inset(0 0 0 50%)';
      }
      cover.style.zIndex='8';bookNav.style.visibility='hidden';
      await hingeCover(false, immediate);
      if(isDestroyed())return;cover.style.zIndex='8';cover.style.transform='rotateY(0deg)';book.style.setProperty('--book-open','0');spreads.style.clipPath=mode.mobilePortrait?'none':'inset(0 0 0 50%)';bookNav.style.visibility='hidden';
    }else await objectMotion(node,[{transform:'none'},{transform:'perspective(1200px) rotateX(-15deg)'}],180,immediate);
    const from=node.getBoundingClientRect();
    // Measure both real bag positions, with the source behind the same leather lip.
    const before=node.nextSibling;getDock().append(node);node.classList.add('peer-docked');node.removeAttribute('style');
    const lift=dockLift(node);node.style.transform=lift.raised;const raised = liftedCover(node);
    node.classList.remove('peer-docked');node.removeAttribute('style');surface.insertBefore(node,before?.parentNode===surface?before:null);
    const to=node.getBoundingClientRect();
    phase('travelling');
    if (value === 'handbook') await travelBookCover(book, raised, false, immediate);
    else await objectMotion(node,[{transform:rectTransform(from,to)},{transform:rectTransform(raised.box,to)}],260,immediate);
    if(isDestroyed())return;
    reader.close();getDock().append(node);node.classList.add('peer-docked');node.removeAttribute('style');node.style.transform=lift.raised;activate(node,false);
    phase('extracting');await objectMotion(node,[{transform:lift.raised},{transform:lift.pose}],220,immediate);
    if(isDestroyed())return;
    unlockModalPage(holder);currentObject=null;surface.inert=false;dockObjects();
    const target=returnFocus?.isConnected?returnFocus:(returnTarget?document.querySelector<HTMLElement>(returnTarget):null);
    returnFromPeer(target, returnScroll);
    const fallback=value==='handbook'?bookTrigger:slipTrigger;
    const focus=target?.getClientRects().length&&!target.closest('[inert]')?target:fallback;
    focus.focus({preventScroll:true});
    phase('docked');
  }
  const unregister=[registerPeer('handbook',{open:(trigger,instant)=>openObject('handbook',trigger,instant),close:closeObject}),registerPeer('subscription',{open:(trigger,instant)=>openObject('subscription',trigger,instant),close:closeObject})];
  function step(delta: number) {
    if (!canStep(delta)) return false;
    goSpread(spreadIndex + delta);
    return true;
  }
  const unbindPaper = bindPaperGestures(spreads, step);
  const unbindCorners = bindPaperCorners(spreads, {
    single: () => mode.mobilePortrait,
    canStart: delta => !activeTurn && canStep(delta),
    start(delta) {
      const next = spreadIndex + delta;
      const motion = canAnimate() ? prepareTurn(spreadIndex, next) : null;
      return {
        move: (progress, corner, dy) => motion?.seek(progress, corner, dy),
        finish(commit) {
          if (commit) {
            selectSpread(next, true);
            genreButtons(!motion);
          }
          if (motion) void motion.settle(commit).then(() => endTurn(motion));
          else layoutReader();
        },
        cancel() {
          motion?.cancel();
          endTurn(motion);
        },
      };
    },
  });
  on(bookNav, 'keydown', event => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
    const delta = ['ArrowRight','PageDown'].includes(event.key) ? 1 : ['ArrowLeft','PageUp'].includes(event.key) ? -1 : 0;
    if (delta && step(delta)) event.preventDefault();
  });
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

  on($('#prev-page'),'click',()=>goSpread(spreadIndex-1));on($('#next-page'),'click',()=>goSpread(spreadIndex+1));

  const form=$<HTMLFormElement>('#subscription');
  on(form,'submit',e=>{
    e.preventDefault();const place=$<HTMLInputElement>('#place').value.trim();
    $<HTMLInputElement>('#place').setCustomValidity(place?'':'请填写关注地点。');if(!form.reportValidity())return;
    const slot=$<HTMLInputElement>('input[name="slot"]:checked',form).value;
    if(!['08:00','14:00'].includes(slot))return;
    $('#registration-text').textContent=`${place} · ${slot} 北京时间 / 简报摘要与对应地点网页入口的界面预览`;
    $('#registration').hidden=false;if(mode.mobilePortrait)$('#registration').scrollIntoView({block:'nearest',behavior:'instant'});$('#subscription-status').textContent='';scheduleScene();
  });
  on($<HTMLInputElement>('#place'),'input',()=>$<HTMLInputElement>('#place').setCustomValidity(''));
  on($('#edit-preview'),'click',()=>{$('#registration').hidden=true;$('#subscription-status').textContent='可调整地点与时段，再预览。';$<HTMLInputElement>('#place').focus();scheduleScene();});
  on($('#stop-preview'),'click',()=>{$('#registration').hidden=true;$('#registration-text').textContent='';$('#subscription-status').textContent='已停止本次预览。';$('button[type="submit"]',form).focus();scheduleScene();});

  function snapshot(): PeerSnapshot {
    const position = manualPosition();
    return {
      activeObject: activePeer(),
      genre,
      ...(measuredWidth !== -1 ? {
        spread: spreadIndex, manualAnchor: position.copy, withinGenreRatio: position.ratio,
      } : {}),
      place: $<HTMLInputElement>('#place').value,
      slot: $<HTMLInputElement>('input[name="slot"]:checked', slip).value,
      preview: !$('#registration').hidden,
      previewText: $('#registration-text').textContent ?? '',
      status: $('#subscription-status').textContent ?? '',
      returnScroll,
      returnTarget,
      handbookScroll: currentObject === 'handbook' ? surface.scrollTop : handbookScroll,
      subscriptionScroll: currentObject === 'subscription' ? surface.scrollTop : subscriptionScroll,
    };
  }

  function restoreState(saved: PeerSnapshot, detailOpener: string | null | undefined) {
    if (saved.spread !== undefined || saved.activeObject === 'handbook') measurePrintedFaces();
    genre=saved.genre;goGenre(genre,false);
    if(saved.manualAnchor || saved.withinGenreRatio !== undefined){
      const position={genre:saved.genre,copy:saved.manualAnchor ?? null,ratio:saved.withinGenreRatio ?? 0};
      goSpread(indexAt(position),false);
      retainedPosition=position;
    }else if(saved.spread!==undefined)goSpread(saved.spread,false);
    if(saved.activeObject==='handbook'&&detailOpener){
      const entry=document.querySelector(detailOpener);
      const page=entry?.matches('.journal-page-link')?entry.closest<HTMLElement>('.journal-spread'):null;
      if(page)goSpread(printedSpreads().indexOf(page),false);
    }
    $<HTMLInputElement>('#place').value=saved.place;
    const radio=slip.querySelector<HTMLInputElement>(`input[name="slot"][value="${saved.slot}"]`);if(radio)radio.checked=true;
    $('#registration').hidden=!saved.preview;$('#registration-text').textContent=saved.previewText;$('#subscription-status').textContent=saved.status;
    returnScroll=saved.returnScroll;returnTarget=saved.returnTarget;handbookScroll=saved.handbookScroll;subscriptionScroll=saved.subscriptionScroll;
  }

  return {
    initializePages,
    initializeGenre() {
      lastPublishedGenre = initialGenre;
      genre = initialGenre;
      // Measurement never publishes the initial landscape frame over a URL genre.
      goGenre(initialGenre, false);
    },
    setupViewport,
    matchesPortraitMeasurement,
    updateLayout() {
      if (!reader.open) dockObjects();
      else layoutReader();
    },
    cancelTurn,
    goGenre,
    selectGenre(value: number) {
      if (value !== lastPublishedGenre) {
        lastPublishedGenre = value;
        goGenre(value, false);
      }
    },
    followGenreLink(index: number) {
      handbookScroll = 0;
      goGenre(index);
    },
    findDetailOpener(kind: string) {
      return printedSpreads()[spreadIndex].querySelector<HTMLElement>(`[data-detail="${CSS.escape(kind)}"]`);
    },
    snapshot,
    restoreState,
    stop() {
      cancelTurn();
      unbindCorners();
      unbindPaper();
      unregister.forEach(fn => fn());
      forgetPeer('handbook');
      forgetPeer('subscription');
    },
    destroy() {
      [...reader.getAnimations({ subtree: true }), ...book.getAnimations(), ...slip.getAnimations()].forEach(animation => animation.cancel());
      reader.close();
      unlockModalPage(holder);
      reader.remove();
      document.body.style.removeProperty('--handbook-viewport-height');
    },
  };
}
