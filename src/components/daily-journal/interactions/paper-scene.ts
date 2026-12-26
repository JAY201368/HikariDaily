/**
 * 文件作用：管理日刊从展开阅读到折叠入袋的场景，包括桌面滚动进度、移动端页面切换和阅读位置恢复。
 *
 * 模块调用关系：
 * - 上游调用方：daily-journal/runtime.ts 创建场景并保存、恢复纸张状态。
 * - 下游依赖：paper-fold 提供折页结构和动画，mobile-timeline 投影竖屏时段，dom 提供节点与锚点工具，shared/modal-lock 管理场景弹窗锁。
 */

import { lockModalPage, unlockModalPage } from '../../shared/modal-lock';
import { $, $$, activate, clamp, cloneInert, el, readingAnchor, type Listen, type ReadingAnchor } from './dom';
import { mobileTimeline } from './mobile-timeline';
import { animateMobileFold, buildFoldPanels } from './paper-fold';

const desktopFoldStart = .035;
const desktopBagReady = .39;
const overviewReady = .08;
const overviewFoldStart = .10;

const range=(p:number,a:number,b:number)=>clamp((p-a)/(b-a));
const ease=(t:number)=>t*t*(3-2*t);
const mix=(a:number,b:number,t:number)=>a+(b-a)*t;
type MobilePage = 'paper' | 'bag';

export type PaperSnapshot = {
  mobilePage?: MobilePage;
  paperPeriod?: string;
  scroll?: number;
  progress?: number;
  reading?: number | null;
  paperAnchor?: ReadingAnchor | null;
};

type PaperSceneOptions = {
  initialStatic: boolean | null;
  getHour: () => number;
  isDestroyed: () => boolean;
  endDialGesture: () => void;
  beforeModeChange: () => void;
  updatePeerViewport: () => void;
  layoutPeerReader: () => void;
  syncDetailLayout: () => void;
  syncOpenSourceScrollHint: () => void;
  matchesHandbookPortraitMeasurement: () => boolean;
};

export function createPaperScene(on: Listen, {
  initialStatic, getHour, isDestroyed, endDialGesture, beforeModeChange, updatePeerViewport,
  layoutPeerReader, syncDetailLayout, syncOpenSourceScrollHint, matchesHandbookPortraitMeasurement,
}: PaperSceneOptions) {
  let rafId = 0;
  let framePending = false;
  let paperHeight = 760;
  let progress = 0;

  const compactQuery = matchMedia('(max-width:1099px), (max-height:819px)');
  const mobilePortraitQuery = matchMedia('(max-width: 767px)');
  let mobilePortrait = false;
  const reducedQuery = matchMedia('(prefers-reduced-motion: reduce)');
  let compact = compactQuery.matches, staticMode = initialStatic ?? reducedQuery.matches;
  let widePaperFlow = false;
  let paperStart={x:0,y:0,scale:1};
  let paperOverview=paperStart;
  let paperReadingFraction:number|null=0;
  let resizeAnchor:{p:number;reading:number|null}|null=null;
  const newspaper = $('#newspaper'), paperObject = $('#paper-object'), folding = $('#folding');
  const watch = $('.pocket-watch');
  const bagClip = $('.clip-bag'), paperClip = $('.clip-paper', newspaper);
  const bag = $('#instruments'), front = $('#bag-front'), bagLight = $('#bag-light');
  const journey = $('#journey'), stage = $('#stage'), world = $('#world');
  const mobileHome = $('#mobile-paper-home');
  const caption = $('#scroll-caption'), bagControls = $('.bag-controls'), sceneTitle = $('.scene-title');
  caption.textContent='打开摄影包 ↓';
  const chapterLinks = $$('.site-header nav [data-nav]');
  let panels: ReturnType<typeof buildFoldPanels> | null = null;
  let paperWidth = 0;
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
  // Start the bag artwork as the reader approaches the last part of the paper.
  // Use the same CSS variables as the masks so DPR selection stays consistent.
  const warmBag = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    warmBag.disconnect();
    const style = getComputedStyle(document.documentElement);
    for (const name of ['--bag-back', '--bag-mid', '--bag-front', '--handbook-art']) {
      const url = /url\(["']?([^"')]+)["']?\)/.exec(style.getPropertyValue(name))?.[1];
      if (url) new Image().src = url;
    }
    for (const image of $$<HTMLImageElement>('.devices img', bag)) image.loading = 'eager';
  }, {rootMargin:'400px 0px'});
  warmBag.observe(handoff);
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
      timeline?.draw(getHour());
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
      timeline?.draw(getHour());
      scrollTo({top:0,behavior:'instant'});
    }
    const reading = newspaper.getBoundingClientRect();
    const header = $$('.daily-header,.header-refresh-bar')
      .map(node => ({node, top:node.getBoundingClientRect().top}))
      .filter(({node,top}) => top + node.offsetHeight > 0 && top < reading.top);
    showMobilePage('bag');
    if (openingBag) bag.scrollIntoView({block:'start',behavior:'instant'});
    else scrollTo({top:bagScroll,behavior:'instant'});
    mobilePage = page; // Snapshots and interruptions settle at the requested destination.
    activate(bag,false);
    document.body.classList.add('mobile-fold-running');
    lockModalPage(foldLock);
    cancelFold = animateMobileFold({paper:newspaper, reading, header, canvas, pocket:foldedButton,
      openingBag, clone:cloneInert, finish:()=>settleMobileFold(page)});
  }
  on(newspaper, 'click', event => {
    if (!mobilePortrait || !(event.target instanceof Element)) return;
    const tab = event.target.closest<HTMLElement>('[data-paper-period]');
    if (tab) timeline?.selectPeriod(tab.dataset.paperPeriod!, getHour());
    const anchor = event.target.closest<HTMLElement>('[data-paper-anchor]');
    if (anchor) scrollPaperObject($(`[data-reading-anchor="${anchor.dataset.paperAnchor}"]`, newspaper));
  });

  function measureFolds() {
    panels = null;
    folding.replaceChildren();
    // Layout dimensions, never the dimensions after the scene's camera scale.
    paperHeight = newspaper.offsetHeight;
    const width = paperWidth = newspaper.offsetWidth;
    paperObject.style.width = `${width}px`; paperObject.style.height = `${paperHeight}px`;
    paperObject.style.left = compact ? `${(world.clientWidth - width) / 2}px` : '0px';
    folding.style.setProperty('--fold-paper-width', `${width}px`);
    folding.style.setProperty('--fold-paper-height', `${paperHeight}px`);
  }

  // The flat reading view needs dimensions only. Create the four inert copies
  // on the first fold and reuse their hinges in both scroll directions.
  function foldPanels() {
    if (panels) return panels;
    panels = buildFoldPanels(folding, (row,col) => {
      const clone = cloneInert(newspaper);
      clone.style.visibility='visible';clone.style.position='absolute';
      clone.style.left = `${-col*paperWidth/2}px`;clone.style.top = `${-row*paperHeight/2}px`;
      return clone;
    });
    panels.reverse.append(el('span', 'folded-paper-masthead', foldedMasthead));
    panels.upper.style.zIndex='1';
    panels.lower.style.zIndex='2';
    return panels;
  }

  function setupMode() {
    if(isDestroyed())return;
    const anchor=resizeAnchor;resizeAnchor=null;
    if (cancelFold) settleMobileFold(mobilePage);
    beforeModeChange();
    mobilePortrait = mobilePortraitQuery.matches;
    compact = compactQuery.matches && !mobilePortrait;
    document.body.classList.toggle('mobile-portrait', mobilePortrait);
    document.body.classList.toggle('static',staticMode);
    document.body.classList.toggle('compact',compact);
    if (mobilePortrait) document.body.dataset.mobilePage = mobilePage;
    document.body.classList.add('peer-objects');
    if (bagLight.parentElement === bag) front.after(bagLight);
    updatePeerViewport();
    mobileHome.style.minHeight='';newspaper.style.position='';newspaper.style.top='';
    $('#motion-toggle').setAttribute('aria-pressed',String(staticMode));
    $('#motion-toggle').textContent=staticMode?'恢复动态':'减少动态';
    paperClip.style.removeProperty('translate');
    if (mobilePortrait) {
      if (!canvas.isConnected) bag.append(bagClip);
      activate(bagClip,true);
      widePaperFlow = false;
      document.body.classList.remove('flow-paper','bag-footer-visible');
      mobileHome.classList.remove('mobile-intro');
      mobileHome.append(newspaper);
      newspaper.append(handoff);
      newspaper.style.visibility = 'visible';
      panels = null;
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
      for (const node of [watch,bag,front,bagLight,world]) node.style.removeProperty('transform');
      watch.style.setProperty('--watch-ui','1');
      activate(watch,true);
      showMobilePage(mobilePage);
      bagControls.style.visibility='visible';
      $$('.devices [data-device]',bag).forEach(n=>n.tabIndex=-1);
      timeline?.draw(getHour());
      layoutPeerReader();
      syncDetailLayout();
      return;
    }
    if (canvas.isConnected) {
      timeline?.reset(getHour());
      syncDetailLayout();
      delete document.body.dataset.mobilePage;
      handoff.remove(); foldedButton.remove(); unfoldButton.remove();
      bag.after(front, bagLight);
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
    if(staticMode){
      bag.append(watch, bagLight, bagClip); activate(bagClip,true);
      watch.style.transform=compact?'translate(14px,414px)':'translate(824px,182px)';
      watch.style.setProperty('--watch-ui','1');activate(watch,true);
      bag.style.transform=front.style.transform=bagLight.style.transform='none';
      activate(bag,true);activate(newspaper,true);
    }
    else{
      world.append(watch,bagClip);world.style.transform=compact?'none':`scale(${cameraScale})`;
      const viewport = stage.getBoundingClientRect(), camera = world.getBoundingClientRect();
      const scale = camera.width > 0 && world.offsetWidth > 0 ? camera.width / world.offsetWidth : 1;
      world.style.setProperty('--bag-light-x', `${(viewport.left - camera.left) / scale - front.offsetLeft}px`);
      world.style.setProperty('--bag-light-y', `${(viewport.top - camera.top) / scale - front.offsetTop}px`);
      world.style.setProperty('--bag-light-scale', String(1 / scale));
      measureFolds();measurePaperStart();
      if(anchor&&anchor.p<desktopBagReady)scrollTo({top:anchor.reading!==null?journey.offsetTop*anchor.reading:journey.offsetTop+readingDistance*anchor.p,behavior:'instant'});
      renderScene();
    }
    layoutPeerReader();
  }

  function measurePaperStart(){
    const worldBounds=world.getBoundingClientRect(), stageBounds=stage.getBoundingClientRect();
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
      const storedScale=220/paperHeight, paperLeft=(world.clientWidth-newspaper.getBoundingClientRect().width)/2;
      const fold1=ease(range(p,.035,.13)),fold2=ease(range(p,.14,.22));
      const gatheredScale=Math.min(.6,(innerHeight-200)/paperHeight),scale=mix(1,gatheredScale,shrink);
      const centreY=93+(innerHeight-93)/2-(world.getBoundingClientRect().top-stage.getBoundingClientRect().top);
      const x=(world.clientWidth-newspaper.offsetWidth*(1-fold1/2)*scale)/2-paperObject.offsetLeft;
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
    if(isDestroyed())return;
    if(rafId){cancelAnimationFrame(rafId);rafId=0;}
    framePending = false;
    if (mobilePortrait||staticMode||resizeAnchor) return;
    const top = journey.offsetTop;
    const p = clamp((scrollY - top) / readingDistance);
    const paperReading = (compact||widePaperFlow) ? scrollY<=top : p<=desktopFoldStart;
    paperReadingFraction=paperReading ? ((compact||widePaperFlow)?clamp(scrollY/Math.max(1,top)):0) : null;
    progress=p;
    const foldProgress=widePaperFlow ? mix(desktopFoldStart,desktopBagReady,range(p,overviewFoldStart,desktopBagReady)) : p;
    const geo = scenePosition(foldProgress,range(p,0,overviewReady));
    stage.dataset.progress=p.toFixed(4);
    const bagEnter = compact ? mix(650,0,ease(range(p,.04,.29))) : mix(900,0,ease(range(foldProgress,.24,.34)));
    const bagInset = compact ? 0 : -40;
    const bagY = bagEnter + bagInset;
    bag.style.transform=bagY===0?'none':`translateY(${bagY}px)`;
    front.style.transform=bagLight.style.transform=`translateY(${bagY}px)`;
    world.style.setProperty('--bag-light-shift', `${bagY}px`);
    const paperY = geo.y + bagInset*ease(range(foldProgress,.30,.35));
    paperObject.style.clipPath = 'none';
    paperObject.style.transform=`translate(${geo.x}px,${paperY}px) scale(${geo.scale}) rotate(${geo.rotation}deg)`;
    paperObject.style.visibility='visible';
    paperObject.style.zIndex=geo.aligned?'30':'45';
    paperObject.dataset.aligned=String(geo.aligned);
    newspaper.style.visibility=paperReading?'visible':'hidden';
    folding.style.display=paperReading?'none':'block';
    if (!paperReading) {
      const {right,lower} = foldPanels();
      for (const panel of right) panel.style.transform=`rotateY(${-180*geo.fold1}deg)`;
      lower.style.transform=`rotateX(${180*geo.fold2}deg)`;
      folding.style.setProperty('--hinge-v', Math.sin(Math.PI*geo.fold1).toFixed(5));
      folding.style.setProperty('--hinge-h', Math.sin(Math.PI*geo.fold2).toFixed(5));
    }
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
    activate(bagClip,bagReading);
    activate(watch,bagReading);
    watch.style.setProperty('--watch-ui',String(watchTravel));
    watch.dataset.lift=watchLift.toFixed(5); watch.dataset.travel=watchTravel.toFixed(5);
    activate(bag,bagReading);bagControls.style.visibility=bagReading?'visible':'hidden';sceneTitle.style.visibility=foldProgress> (compact?.26:.34)?'visible':'hidden';
    activate(newspaper,paperReading);
    const chapter=bagReading?'bag':'paper';
    chapterLinks.forEach(n=>n.toggleAttribute('aria-current',n.dataset.nav===chapter));
    if (caption.hidden !== bagReading) caption.hidden=bagReading;
    document.body.classList.toggle('bag-footer-visible',bagReading);
  }

  function goProgress(p:number){scrollTo({top:journey.offsetTop+readingDistance*p,behavior:'instant'});renderScene();}

  on($('#motion-toggle'),'click',()=>{staticMode=!staticMode;setupMode();});
  on(mobilePortraitQuery,'change',scheduleResize);
  on(compactQuery,'change',scheduleResize);
  on(reducedQuery,'change',()=>{staticMode=reducedQuery.matches;setupMode();});
  function scheduleScene(){if(!mobilePortrait&&!staticMode&&!isDestroyed()&&!framePending&&!resizeAnchor){framePending=true;rafId=requestAnimationFrame(renderScene);}}
  function pinPaperClip() {
    if (mobilePortrait) return;
    const rect = newspaper.getBoundingClientRect();
    if (rect.bottom < 0) return;
    const dy = Math.min(Math.max(0,64 - rect.top),Math.max(0,rect.height - 168));
    paperClip.style.translate = `0 ${dy}px`;
  }
  on(window,'scroll',pinPaperClip,{passive:true});
  on(window,'scroll',scheduleScene,{passive:true});
  let resizeTimer:ReturnType<typeof setTimeout> | undefined;
  function scheduleResize(){
    syncOpenSourceScrollHint();
    // Keyboard and browser chrome height changes leave the natural portrait
    // layout intact, including an extraction, a dial drag or an open TOC.
    if (mobilePortrait && mobilePortraitQuery.matches && matchesHandbookPortraitMeasurement()) {
      syncDetailLayout();
      return;
    }
    resizeAnchor??={p:progress,reading:paperReadingFraction};clearTimeout(resizeTimer);resizeTimer=setTimeout(setupMode,100);}
  on(window,'resize',scheduleResize);

  on(window,'load',()=>{
    if(mobilePortrait || staticMode) return;
    if(newspaper.offsetHeight !== paperHeight || newspaper.offsetWidth !== paperWidth) measureFolds();
    measurePaperStart();
    renderScene();
  });

  function navigate(target: MobilePage) {
    if (mobilePortrait) turnMobilePage(target);
    else if (staticMode) ({ paper: newspaper, bag })[target].scrollIntoView({ block: 'start', behavior: 'instant' });
    else if (target === 'paper') {
      scrollTo({ top: 0, behavior: 'instant' });
      renderScene();
    } else goProgress(compact ? .43 : .46);
  }

  function revealBagForPeer() {
    if (mobilePortrait) {
      showMobilePage('bag');
      canvas.scrollIntoView({ block: 'center', behavior: 'instant' });
    } else if (staticMode) bag.scrollIntoView({ block: 'center', behavior: 'instant' });
    else goProgress(compact ? .43 : .46);
  }

  function preparePeerDock() {
    if (mobilePortrait) {
      showMobilePage('bag');
      bag.scrollIntoView({ block: 'start', behavior: 'instant' });
    } else if (staticMode) bag.scrollIntoView({ block: 'center', behavior: 'instant' });
    else goProgress(compact ? .43 : .46);
  }

  function returnFromPeer(target: HTMLElement | null, returnScroll: number) {
    // A focused guide on the sticky sheet can scroll past its handoff before
    // the next frame starts the fold. Return it to the readable side.
    if (mobilePortrait && newspaper.contains(target)) {
      showMobilePage('paper');
      timeline?.draw(getHour());
    }
    const paperReturn = !staticMode && (widePaperFlow || compact) && newspaper.contains(target);
    scrollTo({ top: paperReturn ? Math.min(returnScroll, journey.offsetTop) : returnScroll, behavior: 'instant' });
    renderScene();
  }

  function snapshot(): PaperSnapshot {
    return {
      mobilePage: mobilePortrait ? mobilePage : undefined,
      scroll: cancelFold ? 0 : scrollY,
      paperPeriod: newspaper.querySelector<HTMLElement>('[data-paper-period][aria-pressed="true"]')?.dataset.paperPeriod,
      progress,
      reading: paperReadingFraction,
      paperAnchor: mobilePortrait && (cancelFold || mobilePage === 'bag')
        ? null
        : readingAnchor(newspaper, '[data-reading-anchor]', 80),
    };
  }

  function restorePage(saved: PaperSnapshot) {
    if (mobilePortrait) showMobilePage(saved.mobilePage ?? 'paper');
    if (mobilePortrait && saved.paperPeriod) timeline?.selectPeriod(saved.paperPeriod, getHour());
  }

  function restoreScroll(saved: PaperSnapshot) {
    if (saved.scroll !== undefined) scrollTo({ top: saved.scroll, behavior: 'instant' });
    if (!mobilePortrait && !staticMode && saved.progress !== undefined && (saved.reading === null || saved.progress >= desktopBagReady)) {
      goProgress(saved.progress);
    } else if (saved.paperAnchor && (!mobilePortrait || newspaper.getBoundingClientRect().bottom > 0)) {
      const { key, offset } = saved.paperAnchor;
      const node = $$('[data-reading-anchor]', newspaper).find(item => item.dataset.readingAnchor === key);
      if (node) scrollBy({ top: node.getBoundingClientRect().top - 80 - offset, behavior: 'instant' });
    }
    renderScene();
  }

  return {
    get mobilePortrait() { return mobilePortrait; },
    get compact() { return compact; },
    get staticMode() { return staticMode; },
    get reducedMotion() { return reducedQuery.matches; },
    getDock: () => mobilePortrait ? canvas : bag,
    markerSheets: [newspaper, folding, pocketPaper],
    selectTimelineHour: (hour: number) => timeline?.selectHour(hour),
    setupMode,
    scheduleScene,
    navigate,
    turnMobilePage,
    revealBagForPeer,
    preparePeerDock,
    returnFromPeer,
    snapshot,
    restorePage,
    restoreScroll,
    stopFold() {
      cancelFold?.();
      unlockModalPage(foldLock);
      delete document.body.dataset.mobilePage;
      document.body.classList.remove('mobile-fold-running');
    },
    stopScheduling() {
      clearTimeout(resizeTimer);
      if (rafId) cancelAnimationFrame(rafId);
    },
    destroy() {
      warmBag.disconnect();
      pocketPaper.remove();
      bagLight.style.removeProperty('transform');
      for (const name of ['x', 'y', 'scale', 'shift']) world.style.removeProperty(`--bag-light-${name}`);
      document.body.classList.remove('mobile-portrait','compact','flow-paper','peer-objects','bag-footer-visible');
      document.body.classList.add('static');
    },
  };
}
