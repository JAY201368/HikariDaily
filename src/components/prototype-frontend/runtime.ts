import { sourceGroups, sourceRecordHtml, sourceTableHtml, sourceMetricHtml, groupFor, fieldKeys, type FieldKey, type SourceGroup } from './sources-view';
// Native actions directly transplanted from prototype/app.js. Fixture rendering is replaced by adapter.ts.
import type { AdviceEnhancementResult } from '../../domain/workspace/advice';
import type { Briefing } from '../../domain/types';
import { detailHtml, hourDetailHtml, selectedHourSummary, time, visibleDataNote } from './adapter';
export function mountPrototype(briefing:Briefing, initialHour:number, initialGenre:number, onHour:(hour:number)=>void, onGenre:(genre:number)=>void, initialStatic:boolean|null=null, advice:AdviceEnhancementResult|null=null) {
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
  const reducedQuery = matchMedia('(prefers-reduced-motion: reduce)');
  let compact = compactQuery.matches, staticMode = initialStatic??reducedQuery.matches, hour = initialHour, genre = initialGenre;
  let genreArmed = false, widePaperFlow=false;
  let printedProgress:number|null=null, printedFrameTime=0;
  let opener: HTMLElement | null = null, activeDetail = '', framePending = false, paperHeight = 760, progress = 0;
  let paperStart={x:0,y:0,scale:1};
  let paperReadingFraction:number|null=0;
  let resizeAnchor:{p:number;reading:number|null}|null=null;
  const newspaper = $('#newspaper'), paperObject = $('#paper-object'), folding = $('#folding');
  const watch = $('.pocket-watch');
  const bag = $('#instruments'), front = $('#bag-front'), book = $('#handbook'), bookNav = $('#book-nav');
  const spreads = $('#spreads'), cover = $('#book-cover'), leaf = $('#turn-leaf'), journey = $('#journey');
  const mobileHome = $('#mobile-paper-home');
  const mobileBookHome = el('div', 'mobile-book-home');
  mobileBookHome.id = 'mobile-book-home';
  journey.after(mobileBookHome);
  const mobileReader = el('div', 'mobile-book-reader');
  mobileBookHome.append(mobileReader);
  const slip = $('#subscription'), slipHome = $('#slip-home'), subscribe = $('#subscribe');
  const intro = $('.subscribe-intro'), introHome = $('.intro-home');
  const discovery = el('div', 'discovery-page');
  const extraLeaf = el('div', 'discovery-leaf');
  const extraFront = el('div', 'discovery-front'), extraBack = el('div', 'discovery-back');
  extraLeaf.append(extraFront,extraBack);
  [discovery,extraLeaf].forEach(n=>{n.setAttribute('aria-hidden','true');n.inert=true;subscribe.prepend(n);});
  let extraSource: Element | null = null;
  let readingDistance = 0, slipStart = 0, slipEnd = 0, mobileBase = 1450;
  let compactChoice = 0;
  const pocketBook = el('div', 'static-pocket-book');
  pocketBook.setAttribute('aria-hidden', 'true'); pocketBook.inert = true;
  bag.append(pocketBook);
  const pocketPaper = foldBack();
  pocketPaper.classList.add('static-pocket-paper');
  pocketPaper.setAttribute('aria-hidden','true'); pocketPaper.inert = true;
  bag.append(pocketPaper);

  function foldBack() {
    return el('div','lower-back');
  }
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
    $$('.spread').forEach(spread=>[...spread.children].forEach((page,i)=>{(page as HTMLElement).dataset.pageSide=i===0?'left':'right';}));
    $('.cover-back').replaceChildren(cloneInert($('.spread .book-page')));
    pocketBook.replaceChildren(cloneInert($('.cover-front')));
  }
  function setHour(h:number) {
    hour = ((Math.round(Number(h)) % 24) + 24) % 24;
    renderReadings(); onHour(hour);
  }
  const dial = $('#hour-dial');
  let dialPointer: number | null = null;
  function selectDialPoint(event:PointerEvent) {
    // Rendered local coordinates, never unscaled scene offsets (also handles resize).
    const rect = dial.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width - .5;
    const y = (event.clientY - rect.top) / rect.height - .5;
    if (Math.hypot(x,y) < .09) return; // A press on the pivot has no defined angle.
    setHour(Math.atan2(x,-y) * 12 / Math.PI);
  }
  function endDialGesture(event?:PointerEvent) {
    if (dialPointer === null || (event && event.pointerId !== dialPointer)) return;
    const id = dialPointer; dialPointer = null;
    dial.classList.remove('dragging');
    if (dial.hasPointerCapture(id)) dial.releasePointerCapture(id);
  }
  on(dial,'pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || dialPointer !== null) return;
    dialPointer = event.pointerId; dial.setPointerCapture(dialPointer);
    dial.focus({preventScroll:true}); dial.classList.add('dragging');
    selectDialPoint(event); event.preventDefault();
  });
  on(dial,'pointermove', event => { if (event.pointerId === dialPointer) selectDialPoint(event); });
  (['pointerup','pointercancel','lostpointercapture'] as const).forEach(type => on(dial,type,endDialGesture));
  on(window,'blur', () => endDialGesture());
  on(dial,'keydown', event => {
    const change = ({ArrowRight:1,ArrowUp:1,ArrowLeft:-1,ArrowDown:-1} as Record<string,number>)[event.key];
    if (change) { event.preventDefault(); setHour(hour + change); }
    else if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); setHour(event.key === 'Home' ? 0 : 23); }
  });
  on($('#prev-hour'),'click', () => setHour(hour - 1));
  on($('#next-hour'),'click', () => setHour(hour + 1));
  function renderReadings() {
    const h=briefing.hours[hour], r=briefing.interpretation.hours[hour], selectedTime=time(h.start);
    text('.selected-time',selectedTime);
    const labelsByValue={'wind-label':r.wind.label,'wind-short':r.wind.short,'sun-label':r.sun.label,
      'light-label':r.light.label,'light-short':r.light.short,'sky-label':r.sky.label,
      'rain-label':r.rain.label,'visibility-label':r.visibility.label,'air-label':r.air.label};
    Object.entries(labelsByValue).forEach(([key,value])=>text(`[data-value="${key}"]`,value));
    $$('.sun-dial').forEach(n=>{n.classList.toggle('sun-unknown',h.light.azimuth===null);if(h.light.azimuth===null)n.style.removeProperty('--sun-angle');else n.style.setProperty('--sun-angle',`${h.light.azimuth}deg`);});
    text('.card-source',`预报 · ${time(briefing.generatedAt)}`);
    $('.reading-index').replaceChildren(...selectedHourSummary(r).map((sentence,index)=>{
      const paragraph=el('p','',sentence);if(index===0)paragraph.id='weather-index';return paragraph;
    }));
    const stateNote=$('#state-note');
    const dataNote=visibleDataNote(briefing);
    stateNote.hidden=briefing.state==='ready'||!dataNote;
    stateNote.textContent=stateNote.hidden?'':dataNote??'';
    dial.setAttribute('aria-valuenow',String(hour));
    dial.setAttribute('aria-valuetext',`${String(hour).padStart(2,'0')} 时，${r.sky.label}，${r.light.label}`);
    dial.style.setProperty('--hour-angle',`${hour*15}deg`);
    const labels:Record<string,string>={wind:'风温湿仪',direction:'太阳方位仪',light:'经典测光表',weather:'气象记录卡'};
    $$('[data-device]').forEach(n=>n.setAttribute('aria-label',`${labels[n.dataset.device!] }，${selectedTime}，打开说明`));
    if($<HTMLDialogElement>('#detail').open&&activeDetail)renderDetail(activeDetail);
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
    ['upper','lower'].forEach((name,row) => {
      const group = el('div',`fold-row ${name}`);
      [0,1].forEach(col => {
        const panel = el('div',`fold-panel ${col ? 'right' : 'left'}`), face = el('div','fold-face front'), back = el('div','fold-face back');
        const clone = cloneInert(newspaper);clone.style.visibility='visible';clone.style.position='absolute';clone.style.left = `${-col*width/2}px`;clone.style.top = `${-row*paperHeight/2}px`;
        face.append(clone);
        panel.append(face,back);group.append(panel);
      });
      if (row) group.append(foldBack());
      folding.append(group);
    });
  }

  function setupMode() {
    if(destroyed)return;
    const anchor=resizeAnchor;resizeAnchor=null;
    endDialGesture();compactChoice=lastPublishedGenre;
    // Keep the same form DOM and the last horizontally chosen genre across reflow.
    if (compact && spreads.clientWidth && spreads.scrollLeft > 0) compactChoice = genre;
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    compact = compactQuery.matches;
    slip.removeAttribute('style'); slipHome.style.height = '';
    discovery.hidden = extraLeaf.hidden = true; extraSource = null;
    printedProgress=null; printedFrameTime=0;
    intro.removeAttribute('style'); intro.removeAttribute('aria-hidden'); introHome.style.height='';
    $$<HTMLElement>(':scope > *',intro).forEach(n=>n.removeAttribute('style'));
    activate(slip,true);
    document.body.classList.toggle('static',staticMode);
    document.body.classList.toggle('compact',compact);
    mobileHome.style.minHeight='';newspaper.style.position='';newspaper.style.top='';
    $('#motion-toggle').setAttribute('aria-pressed',String(staticMode));
    $('#motion-toggle').textContent = staticMode ? '动态阅读' : '静态阅读';
    const cameraScale=Math.min(1,(innerWidth-60)/1120,(innerHeight-125)/780);
    const availableHeight=innerHeight-144;
    widePaperFlow=!compact&&!staticMode&&newspaper.offsetHeight*cameraScale>availableHeight/.75;
    document.body.classList.toggle('flow-paper',widePaperFlow);
    mobileHome.classList.toggle('mobile-intro',compact && !staticMode);
    mobileBookHome.hidden = !compact || staticMode;
    if (compact && !staticMode) {
      mobileHome.append(newspaper); mobileReader.append(book,bookNav);
      mobileBookHome.style.setProperty('--handoff-y', `${innerHeight / 2 - 241}px`);
      journey.style.marginTop = `${-(innerHeight-64)}px`;
      mobileBookHome.style.minHeight = '';
    } else {
      if(widePaperFlow){mobileHome.append(newspaper);journey.style.marginTop=`-${innerHeight-64}px`;}
      else {paperObject.prepend(newspaper);journey.style.marginTop='0';}
      $('#world').append(book,bookNav);
    }
    if((compact||widePaperFlow)&&!staticMode){
      // Hold the final viewport for reading and keyboard/dialog focus before the
      // same sheet enters the sticky scene. No wheel or touch interception.
      mobileHome.style.minHeight=`${mobileHome.offsetHeight+innerHeight*.55}px`;
      newspaper.style.position='sticky';
      newspaper.style.top=`${innerHeight-64-newspaper.offsetHeight}px`;
    }
    readingDistance = innerHeight * (compact ? 6.8 : 9);
    journey.dataset.readingDistance = String(readingDistance);
    if (compact && !staticMode) {
      // Measure the normal reader before the same book returns to the animation host.
      book.style.height='auto'; book.style.width='100%';
      spreads.style.display='flex'; spreads.style.width='100%';
      $$('.spread').forEach(n=>{n.style.display='grid';});
      mobileBase = Math.max(1450, mobileReader.offsetHeight + 80);
      mobileBookHome.style.height = `${mobileBase + innerHeight * 2.5}px`;
      mobileReader.style.top = `${innerHeight - mobileBase}px`;
      spreads.scrollLeft = compactChoice * spreads.clientWidth;
    }
    mobileReader.style.transform = '';
    [newspaper,bag,book,bookNav].forEach(n => {activate(n,true);n.style.visibility='visible';});
    if (staticMode) {
      bag.append(watch);activate(watch,true);
      const paperBounds = newspaper.getBoundingClientRect();
      pocketPaper.style.left = `${compact ? 220 : 260}px`;
      pocketPaper.style.transform = compact ? `rotate(90deg) scale(${220/paperBounds.height})` : 'scale(.3392857142857143)';
      pocketPaper.style.width = `${(compact ? paperBounds.width : 1120) / 2}px`;
      pocketPaper.style.height = `${(compact ? paperBounds.height : 760) / 2}px`;
      paperObject.style.clipPath='none';paperObject.style.left='0px';
      book.style.width='100%'; book.style.height='auto'; spreads.style.display=''; spreads.style.width='';
      $('#book-block').style.overflow='visible';
      paperObject.style.visibility='visible';
      paperObject.style.zIndex='30';front.style.visibility='visible';bag.style.transform='none';
      $$('.spread').forEach(n=>{n.style.display='grid';n.style.clipPath='none';activate(n,true);});
      spreads.style.clipPath='none'; cover.style.display='none';
      bookNav.style.visibility='visible'; $('#world').style.transform='none';
      genreButtons();
      subscribe.classList.remove('slip-ready');
      slipHome.style.height='';
    } else {
      $('#world').append(watch);
      book.style.width=compact?'320px':'460px'; book.style.height=compact?'550px':'610px';
      spreads.style.display='';spreads.style.width=compact?'320px':'920px';
      cover.style.display='block';
      $('#world').style.transform=compact?'none':`scale(${cameraScale})`;
      buildFolds();
      measurePaperStart();
      if(anchor&&anchor.p<.39)scrollTo({top:anchor.reading!==null?journey.offsetTop*anchor.reading:journey.offsetTop+readingDistance*anchor.p,behavior:'instant'});
      renderScene();
    }
    if(focused?.isConnected){const safe=!focused.closest('[inert]')&&focused.getClientRects().length; (safe?focused:$('#motion-toggle')).focus({preventScroll:true});}
  }

  function currentProgress() {
    return clamp((scrollY - journey.offsetTop) / readingDistance);
  }
  function measurePaperStart(){
    const world=$('#world'), worldBounds=world.getBoundingClientRect(), stageBounds=$('#stage').getBoundingClientRect();
    const scale=worldBounds.width/world.offsetWidth;
    if(compact||widePaperFlow){
      // At scroll == journey.offsetTop the sticky stage starts. Match the last
      // naturally scrolled sheet in that exact viewport, in both directions.
      const r=newspaper.getBoundingClientRect();
      paperStart={x:(r.left-worldBounds.left)/scale-paperObject.offsetLeft,
        y:(innerHeight-64-paperHeight-(worldBounds.top-stageBounds.top))/scale,scale:1/scale};
    }else{
      const fit=Math.min(1,(innerHeight-144)/(paperHeight*scale));
      const top=64+(innerHeight-64-paperHeight*scale*fit)/2;
      paperStart={x:1120*(1-fit)/2,y:(top-(worldBounds.top-stageBounds.top))/scale,scale:fit};
    }
    journey.dataset.paperHandoff=String(journey.offsetTop);
  }
  function scenePosition(p:number) {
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
      return {fold1,fold2,x:mix(x,220-paperLeft,align),y:mix(y,230,align)+46*descend,scale:mix(scale,storedScale,align),rotation:90*align,aligned:align===1};
    }
    const align=ease(range(p,.30,.35)),descend=ease(range(p,.35,.39));
    const gather=ease(range(p,.035,.28));
    const fold1=ease(range(p,.035,.15)),fold2=ease(range(p,.165,.28));
    const scale=widePaperFlow?mix(paperStart.scale,Math.min(1,700/paperHeight),gather)
      :paperStart.scale*(1-.055*Math.sin(Math.PI*fold1)-.025*Math.sin(Math.PI*fold2));
    // Track the centre of the remaining footprint while each hinge closes.
    // A little room at the steepest angles keeps the lifted edge below the header.
    const x=widePaperFlow?paperStart.x:560-1120*(1-fold1/2)*scale/2;
    const y=widePaperFlow?mix(paperStart.y,0,gather)
      :paperStart.y+paperHeight*paperStart.scale/2-paperHeight*(1-fold2/2)*scale/2;
    return {fold1,fold2,x:mix(x,260,align),y:mix(y,360,align)+105*descend,scale:mix(scale,190/560,align),rotation:0,aligned:align===1};
  }
  function renderScene() {
    if(destroyed)return;
    if(rafId){cancelAnimationFrame(rafId);rafId=0;}
    framePending = false;
    if (staticMode||resizeAnchor) return;
    const p = currentProgress();progress=p;
    $('#stage').dataset.progress=p.toFixed(4);
    const geo = scenePosition(p);
    const exit = ease(range(p,compact?.69:.66,compact?.79:.75));
    const bagEnter = compact ? mix(650,0,ease(range(p,.04,.29))) : mix(900,0,ease(range(p,.24,.34)));
    const bagY = bagEnter + exit*(compact?740:1050);
    bag.style.transform=`translateY(${bagY}px)`;front.style.transform=`translateY(${bagY}px)`;
    const paperY = geo.y + exit*(compact?740:1050);
    paperObject.style.clipPath = 'none';
    paperObject.style.transform=`translate(${geo.x}px,${paperY}px) scale(${geo.scale}) rotate(${geo.rotation}deg)`;
    paperObject.style.visibility='visible';
    paperObject.style.zIndex=geo.aligned?'30':'45';
    paperObject.dataset.aligned=String(geo.aligned);
    const paperReading = (compact||widePaperFlow) ? scrollY<=journey.offsetTop : p<=.035;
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
    const bagReading = p >= (compact?.34:.39) && p <= (compact?.59:.57);
    if (!bagReading) endDialGesture();
    // The watch remains rendered while the bag is inert: occlusion, never visibility,
    // reveals the same case. It first lifts vertically clear, then travels/grows.
    const watchLift = ease(range(p,compact?.23:.305,compact?.28:.35));
    const watchTravel = ease(range(p,compact?.28:.35,compact?.34:.39));
    const watchStart = compact ? {x:64,y:260,s:.43,clear:85} : {x:175,y:470,s:.42,clear:130};
    const watchX = mix(watchStart.x,compact?14:824,watchTravel);
    const watchY = mix(mix(watchStart.y,watchStart.clear,watchLift),compact?414:182,watchTravel);
    const watchScale = mix(watchStart.s,1,watchTravel);
    watch.style.transform=`translate(${watchX}px,${watchY+bagY}px) scale(${watchScale})`;
    // Once its entire case has cleared every front surface, it passes in front
    // of the side wall during travel. At the layer change there is no overlap.
    watch.style.zIndex=watchLift===1?'45':'33';
    activate(watch,bagReading);
    watch.style.setProperty('--watch-ui',String(watchTravel));
    watch.dataset.lift=watchLift.toFixed(5); watch.dataset.travel=watchTravel.toFixed(5);
    activate(bag,bagReading);$('.bag-controls').style.visibility=bagReading?'visible':'hidden';$('.scene-title').style.visibility=p> (compact?.26:.34)&&p<.64?'visible':'hidden';
    activate(newspaper,paperReading);
    const extract= ease(range(p,compact?.59:.57,compact?.69:.65));
    const travel= ease(range(p,compact?.69:.65,compact?.77:.70));
    const open=ease(range(p,compact?.77:.70,compact?.87:.75));
    book.style.setProperty('--book-open',String(open));
    book.dataset.open=String(open);
    const initial = compact ? {x:230,y:168,s:.14,r:3} : {x:495,y:285,s:.19,r:3};
    const clearY = compact ? 58 : 90;
    const bx=mix(initial.x,compact?20:560,travel), by=mix(mix(initial.y,clearY,extract),compact?34:70,travel);
    const bs=mix(initial.s,1,travel), br=mix(initial.r,0,travel);
    if(extract<1){if(book.parentElement!==bag)bag.append(book);}else if(!compact||p<1){if(book.parentElement!==$('#world'))$('#world').append(book);}
    if (compact) {
      // The exact book DOM moves to the normal reading host only once the opening finishes.
      if (p<1) {
        if(extract===1&&book.parentElement!==$('#world')) $('#world').append(book); if(bookNav.parentElement!==$('#world'))$('#world').append(bookNav);
        const settle = ease(range(p,.87,1));
        const handoffX = mobileBookHome.getBoundingClientRect().left + 16 - $('#world').getBoundingClientRect().left;
        book.style.width = `${mix(320, mobileBookHome.clientWidth - 32, settle)}px`;
        spreads.style.width = '100%';
        book.style.transform=`translate(${mix(bx,handoffX,settle)}px,${by}px) scale(${bs}) rotate(${br}deg)`;
        book.style.height='550px';
        bookNav.style.visibility='hidden';activate(book,false);activate(bookNav,false);
        spreads.style.display='block';spreads.style.clipPath='none';
        $$('.spread').forEach((n,i)=>{n.style.display=i===0?'grid':'none';n.style.visibility='visible';activate(n,false);});
        cover.style.display=open===1?'none':'block';cover.style.transform=`rotateY(${-180*open}deg)`;
        $('#book-block').style.overflow=p<.87?'hidden':'visible';
      } else {
        if(book.parentElement!==mobileReader) {
          mobileReader.append(book,bookNav);
          spreads.scrollLeft = compactChoice * spreads.clientWidth;
        }
        book.style.height='auto';book.style.width='100%';book.style.transform='none';cover.style.display='none';
        $('#book-block').style.overflow='visible';spreads.style.display='flex';
        $$('.spread').forEach(n=>{n.style.display='grid';n.style.clipPath='none';activate(n,true);});
        activate(book,true);activate(bookNav,true);bookNav.style.visibility='visible';
      }
      book.style.zIndex=extract===1?'55':'24';
    } else {
      book.style.transform=`translate(${bx}px,${by}px) scale(${bs}) rotate(${br}deg)`;
      book.style.zIndex=extract===1?'55':'24';
      cover.style.transform=`rotateY(${-180*open}deg)`;
      // The opened cover stays beneath the printed block, never disappears.
      cover.style.display='block';cover.style.zIndex=open===1?'0':'8';
      cover.style.setProperty('--cover-shade',String(Math.sin(Math.PI*open)));
      spreads.style.clipPath=open===1?'none':'inset(0 0 0 50%)';
      const bookReading = p>=.75;
      activate(book,bookReading);activate(bookNav,bookReading);bookNav.style.visibility=bookReading?'visible':'hidden';
      renderPageTurn(p);
      // Fixed printed surfaces share a spine; complete long advice opens outside
      // the object, so neither the paper nor its printed text needs to scroll.
      leaf.style.height='610px';
      const scale=Math.min(1,(innerWidth-60)/1120,(innerHeight-125)/780);
      $('#world').style.transform=`scale(${scale})`;
    }
    renderSlip();
    const chapter=scrollY >= slipEnd-2 ? 'subscribe' : p<(compact?.34:.39)?'paper':p<(compact?.69:.68)?'bag':'book';
    $$('[data-nav]').forEach(n=>{if(n.closest('nav'))n.toggleAttribute('aria-current',n.dataset.nav===chapter);});
    $('#scroll-caption').textContent = p < (compact?.34:.39) ? '往下滚动 · 折好日报 ↓' : p<(compact?.59:.57) ? '选一个小时，或继续抽出手册 ↓' : p<.75 ? '沿袋口抽出 · 展开手册 ↓' : compact ? '继续向下阅读 · 手册可横向滑动 ↓' : '滚动翻页 · 也可使用题材导航 ↓';
  }
  let leafPair='';
  function renderPageTurn(target:number) {
    // Native wheel events may cross the entire landing interval in one step.
    // Keep rendering the same leaf until its visual position reaches the target;
    // never exchange an inclined face for the resting page on that input frame.
    const now=performance.now();
    if(printedProgress===null||target<.75||printedProgress<.75){printedProgress=target;}
    else{
      const dt=Math.min(16.7,Math.max(0,now-printedFrameTime));
      let next=mix(printedProgress,target,1-Math.exp(-dt/55));
      // Bound angular travel even after an idle wheel notch or a large jump.
      // Reading holds can be crossed quickly; each physical turn must be drawn.
      const step=.0015*dt/16.7;
      for(const [start,end] of [[.83,.855],[.91,.935]]){
        if(next>printedProgress&&printedProgress<end&&next>start)next=Math.min(next,Math.max(printedProgress,start)+step);
        if(next<printedProgress&&printedProgress>start&&next<end)next=Math.max(next,Math.min(printedProgress,end)-step);
      }
      printedProgress=next;
      if(Math.abs(target-printedProgress)<.000001)printedProgress=target;
      else scheduleScene();
    }
    printedFrameTime=now;
    const p=printedProgress;
    book.dataset.pageProgress=String(p);
    let base=0,t=0;
    if(p>=.91){base=1;t=range(p,.91,.935);}else if(p>=.83){base=0;t=range(p,.83,.855);}
    genre=t===1?base+1:base;
    const pages=$$('.spread');
    pages.forEach((n,i)=>{n.style.display=i===genre?'grid':'none';n.style.clipPath='none';activate(n,p>=.75&&i===genre);});
    if(t>0&&t<1){
      pages[base].style.display='grid';pages[base].style.clipPath='inset(0 50% 0 0)';
      pages[base+1].style.display='grid';pages[base+1].style.clipPath='inset(0 0 0 50%)';
      activate(pages[base],false);activate(pages[base+1],false);
      if(leafPair!==String(base)){
        $('.leaf-front').replaceChildren(cloneInert(pages[base].children[1]));
        $('.leaf-back').replaceChildren(cloneInert(pages[base+1].children[0]));leafPair=String(base);
      }
      leaf.style.display='block';leaf.style.transform=`rotateY(${-180*ease(t)}deg)`;
      leaf.style.setProperty('--turn-shade',String(Math.sin(Math.PI*t)));
    }else {leaf.style.display='none';leafPair='';}
    genreButtons();
  }
  function genreButtons(){
    if(genreArmed && scrollY>=journey.offsetTop+readingDistance*.75 && genre!==lastPublishedGenre){lastPublishedGenre=genre;onGenre(genre);}
    $$('[data-genre]').forEach(n=>n.toggleAttribute('aria-current',Number(n.dataset.genre)===genre));
    $<HTMLButtonElement>('#prev-page').disabled=genre===0;$<HTMLButtonElement>('#next-page').disabled=genre===2;
  }
  function goProgress(p:number){printedProgress=null;scrollTo({top:journey.offsetTop+readingDistance*p,behavior:'instant'});renderScene();}
  function goGenre(i:number,publish=true){
    genre=clamp(i,0,2);if(publish&&genre!==lastPublishedGenre)onGenre(genre);lastPublishedGenre=genre;
    if(compact){
      if(!staticMode && currentProgress()<1)goProgress(1);
      const target=$$('.spread')[genre];spreads.scrollTo({left:target.offsetLeft,behavior:'instant'});
      if(!staticMode)mobileBookHome.scrollIntoView({block:'start',behavior:'instant'});
      genreButtons();
    }else if(staticMode){$$('.spread')[genre].scrollIntoView({block:'center',behavior:'instant'});genreButtons();}
    else goProgress([.785,.875,.96][genre]);
  }
  function navigate(target:'paper'|'bag'|'book'|'subscribe'){
    $$('nav [data-nav]').forEach(n=>n.toggleAttribute('aria-current',n.dataset.nav===target));
    if(target==='subscribe'){
      if(staticMode)subscribe.scrollIntoView({block:'start',behavior:'instant'});
      else {
        // Resolve the compact normal reader first; never reset its horizontal selection.
        if(compact && currentProgress()<1)goProgress(1);
        renderScene(); scrollTo({top:slipEnd+2,behavior:'instant'});renderScene();
      }
      return;
    }
    if(staticMode){({paper:newspaper,bag,book})[target].scrollIntoView({block:'start',behavior:'instant'});return;}
    if(compact && target==='paper'){scrollTo({top:0,behavior:'instant'});return;}
    if(compact && target==='book'){goProgress(1);mobileBookHome.scrollIntoView({block:'start',behavior:'instant'});return;}
    if(target==='book'){goGenre(lastPublishedGenre,false);return;}
    if(target==='paper'){scrollTo({top:0,behavior:'instant'});renderScene();return;}
    goProgress({bag:compact?.43:.46,book:.785}[target]);
  }

  const sourceDialog=$<HTMLDialogElement>('#source-record');
  let sourceOpener:HTMLElement|null=null,sourceParentTop=0;
  function closeSourceRecord(restore=true){
    const button=sourceOpener;sourceOpener=null;
    if(sourceDialog.open)sourceDialog.close();
    const parent=$<HTMLDialogElement>('#detail');
    if(restore&&!destroyed&&parent.open&&button?.isConnected){button.focus({preventScroll:true});parent.scrollTop=sourceParentTop;}
  }
  function openSourceRecord(button:HTMLElement){
    const index=Number(button.dataset.sourceRecord);
    if(!$<HTMLDialogElement>('#detail').open||!Number.isInteger(index)||!briefing.sources[index])return;
    sourceOpener=button;sourceParentTop=$<HTMLDialogElement>('#detail').scrollTop;
    $('#source-record-body').innerHTML=sourceRecordHtml(briefing,index);
    $('#source-record-body h2').id='source-record-title';
    sourceDialog.showModal();sourceDialog.scrollTop=0;$('#close-source-record').focus({preventScroll:true});
  }
  on($('#close-source-record'),'click',()=>closeSourceRecord());
  on(sourceDialog,'cancel',event=>{event.preventDefault();closeSourceRecord();});
  on(sourceDialog,'close',()=>{if(!sourceDialog.open&&sourceOpener)closeSourceRecord();});
  on(sourceDialog,'click',event=>{
    if(event.target!==sourceDialog)return;
    const r=sourceDialog.getBoundingClientRect();
    if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)closeSourceRecord();
  });
  on(sourceDialog,'keydown',event=>{
    if(event.key!=='Tab')return;
    const controls=$$('button,a[href]',sourceDialog).filter(n=>n.getClientRects().length);
    const first=controls[0],last=controls[controls.length-1];
    if((event.shiftKey&&document.activeElement===first)||(!event.shiftKey&&document.activeElement===last)){event.preventDefault();(event.shiftKey?last:first).focus();}
  });
  const hourDialog=$<HTMLDialogElement>('#hour-detail');
  let hourReturn:{button:HTMLElement;top:number;left:number;scrollTop:number}|null=null;
  function closeHourDetail(restore=true){
    const saved=hourReturn;hourReturn=null;
    if(hourDialog.open)hourDialog.close();
    const parent=$<HTMLDialogElement>('#detail');
    if(restore&&!destroyed&&parent.open&&saved?.button.isConnected){
      saved.button.focus({preventScroll:true});parent.scrollTop=saved.top;
      const region=$('.hours-scroll',parent);region.scrollLeft=saved.left;region.scrollTop=saved.scrollTop;
    }
  }
  function openHourDetail(button:HTMLElement){
    const index=Number(button.dataset.hourDetail),parent=$<HTMLDialogElement>('#detail');
    if(!parent.open||activeDetail!=='hours'||!Number.isInteger(index)||index<0||index>=briefing.hours.length)return;
    const region=$('.hours-scroll',parent);
    hourReturn={button,top:parent.scrollTop,left:region.scrollLeft,scrollTop:region.scrollTop};
    $('#hour-detail-body').innerHTML=hourDetailHtml(briefing,index);
    hourDialog.showModal();hourDialog.scrollTop=0;$('#close-hour-detail').focus({preventScroll:true});
  }
  on($('#close-hour-detail'),'click',()=>closeHourDetail());
  on(hourDialog,'cancel',event=>{event.preventDefault();closeHourDetail();});
  on(hourDialog,'close',()=>{if(!hourDialog.open&&hourReturn)closeHourDetail();});
  on(hourDialog,'keydown',event=>{
    // This dialog has one control; keep Tab within the topmost modal.
    if(event.key==='Tab'){event.preventDefault();$('#close-hour-detail').focus({preventScroll:true});}
  });
  on(hourDialog,'click',event=>{
    if(event.target!==hourDialog)return;
    const r=hourDialog.getBoundingClientRect();
    if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)closeHourDetail();
  });
  let sourceGroup:SourceGroup='weather', sourceFilter=false;
  type SourcePosition={html:string;top:number;left:number;focus:string;label:string};
  let sourceOverview:SourcePosition|null=null,sourceTable:SourcePosition|null=null;
  const sourcePositions=new Map<string,SourcePosition>();
  function sourcePosition(button:HTMLElement):SourcePosition {
    const dialog=$<HTMLDialogElement>('#detail');
    const token=`source-return-${Date.now()}`;button.id=token;
    return {html:$('#detail-body').innerHTML,top:dialog.scrollTop,left:dialog.querySelector('.source-table-scroll')?.scrollLeft??0,focus:token,label:$('#detail .dialog-top span').textContent??''};
  }
  function showSource(html:string,label='24 小时数据表'){
    $('#detail-body').innerHTML=html;
    $('#detail .dialog-top span').textContent=`逐光 · ${label}`;
    const heading=$('#detail-body h2');heading.id='detail-title';heading.setAttribute('tabindex','-1');
    $<HTMLDialogElement>('#detail').scrollTop=0;heading.focus({preventScroll:true});
  }
  function restoreSource(saved:SourcePosition|null){
    if(!saved)return;
    $('#detail-body').innerHTML=saved.html;
    $('#detail .dialog-top span').textContent=saved.label;
    const button=document.getElementById(saved.focus);button?.focus({preventScroll:true});
    const region=$<HTMLDialogElement>('#detail').querySelector('.source-table-scroll');if(region)region.scrollLeft=saved.left;
    $<HTMLDialogElement>('#detail').scrollTop=saved.top;pinSourceHeader();
  }
  function pinSourceHeader(){
    const dialog=$<HTMLDialogElement>('#detail'),table=dialog.querySelector<HTMLTableElement>('.source-data .source-table');
    if(!table?.tHead)return;
    const top=table.getBoundingClientRect().top+(table.caption?.offsetHeight??0);
    const offset=Math.max(0,Math.min(dialog.getBoundingClientRect().top-top,table.offsetHeight-table.tHead.offsetHeight-(table.caption?.offsetHeight??0)));
    for(const cell of table.tHead.querySelectorAll<HTMLElement>('th'))cell.style.transform=`translateY(${offset}px)`;
  }
  on($<HTMLDialogElement>('#detail'),'scroll',pinSourceHeader,{passive:true});
  function renderSourceTable(){showSource(sourceTableHtml(briefing,sourceGroup,sourceFilter,hour));}

  function sourceAction(target:Element){
    const button=target.closest<HTMLElement>('[data-source-table],[data-source-jump],[data-source-group],[data-source-filter],[data-source-locate],[data-source-cell],[data-source-back]');
    if(!button||!$<HTMLDialogElement>('#detail').open||!$('#detail-body').contains(button))return false;
    if(button.hasAttribute('data-source-table')||button.hasAttribute('data-source-jump')){
      sourceOverview=sourcePosition(button);sourceGroup='weather';sourceFilter=false;
      const key=button.dataset.sourceJump as FieldKey|undefined;
      if(key&&fieldKeys.includes(key))sourceGroup=groupFor(key);
      renderSourceTable();
      if(key){const cell=$<HTMLElement>(`[data-source-cell="${key}"][data-source-hour="${button.dataset.sourceHour}"]`);cell.focus();}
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
      const row=$(`[data-source-row="${hour}"]`);row.scrollIntoView({block:'center',behavior:'instant'});const cell=row.querySelector<HTMLElement>('button');cell?.focus({preventScroll:true});
    }else if(button.dataset.sourceCell){
      const key=button.dataset.sourceCell as FieldKey|'light',index=Number(button.dataset.sourceHour);
      if((key==='light'||fieldKeys.includes(key))&&Number.isInteger(index)&&index>=0&&index<24){sourceTable=sourcePosition(button);showSource(sourceMetricHtml(briefing,index,key),key==='light'?'光线依据':'指标依据');}
    }else if(button.dataset.sourceBack==='table')restoreSource(sourceTable);
    else if(button.dataset.sourceBack==='overview')restoreSource(sourceOverview);
    return true;
  }
  function renderDetail(kind:string){
    closeSourceRecord(false);
    closeHourDetail(false);
    const labels:Record<string,string>={overview:'天气概览',sources:'数据与出处',sunset:'晚霞判断',hours:'24 小时明细',wind:'风温湿说明',direction:'太阳位置说明',light:'光线说明',weather:'天色与空气说明','advice-landscape':'风光建议','advice-portrait':'人像建议','advice-street':'街拍建议'};
    $('#detail .dialog-top span').textContent=`逐光 · ${labels[kind]??'详情'}`;
    const content=el('div','dialog-content');
    // detailHtml escapes all data; it contains no user-authored markup.
    content.innerHTML=detailHtml(briefing,kind,hour,advice);
    const heading=content.querySelector('h2'); if(heading)heading.id='detail-title';
    if(['wind','direction','light','weather'].includes(kind)){
      content.classList.add('device-detail');
      const copy=cloneInert($(`[data-device="${kind}"]`));copy.removeAttribute('data-device');
      const art=el('div','detail-art');art.append(copy);
      const column=el('div');while(content.firstChild)column.append(content.firstChild);
      content.append(art,column);
    }
    $('#detail-body').replaceChildren(content);
  }
  function openDetail(kind:string,button:HTMLElement){
    const dialog=$<HTMLDialogElement>('#detail');
    // An in-dialog source link replaces only the content. Retain the connected
    // instrument opener so Escape returns to the instrument after this switch.
    if(!dialog.open){opener=button;button.focus({preventScroll:true});}
    sourceOverview=null;sourceTable=null;sourcePositions.clear();sourceGroup='weather';sourceFilter=false;
    activeDetail=kind;renderDetail(kind);
    if(!dialog.open)dialog.showModal();
    dialog.scrollTop=0;$('#close-detail').focus();
  }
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
    closeHourDetail(false);
    closeSourceRecord(false);
    activeDetail='';
    const needsReturn=document.activeElement===document.body||$<HTMLDialogElement>('#detail').contains(document.activeElement);
    if(needsReturn&&opener?.isConnected&&!opener.closest('[inert]'))opener.focus({preventScroll:true});
  });
  on($<HTMLDialogElement>('#detail'),'click',e=>{if(e.target===$<HTMLDialogElement>('#detail')){const r=$<HTMLDialogElement>('#detail').getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)$<HTMLDialogElement>('#detail').close();}});
  on(document,'click',e=>{
    if(!(e.target instanceof Element))return;
    const sourceRecord=e.target.closest<HTMLElement>('[data-source-record]');
    if(sourceRecord){openSourceRecord(sourceRecord);return;}
    if(sourceAction(e.target))return;
    const hourly=e.target.closest<HTMLElement>('[data-hour-detail]');
    if(hourly){openHourDetail(hourly);return;}
    const detail=e.target.closest<HTMLElement>('[data-detail]'), device=e.target.closest<HTMLElement>('[data-device]'),nav=e.target.closest<HTMLElement>('[data-nav]'),gn=e.target.closest<HTMLElement>('button[data-genre]');
    if(detail)openDetail(detail.dataset.detail!,detail);
    else if(device)openDetail(device.dataset.device!,device);
    else if(nav){e.preventDefault();navigate(nav.dataset.nav as 'paper'|'bag'|'book'|'subscribe');}
    else if(gn)goGenre(Number(gn.dataset.genre));
  });
  on($('#prev-page'),'click',()=>goGenre(genre-1));on($('#next-page'),'click',()=>goGenre(genre+1));
  on(spreads,'scroll',()=>{if(compact && (staticMode || book.parentElement===mobileReader)){const next=clamp(Math.round(spreads.scrollLeft/spreads.clientWidth),0,2);genre=next;compactChoice=genre;
    // A horizontal swipe is an explicit choice; it must not wait for the vertical reading gate, whose reach depends on page height.
    if(genreArmed&&genre!==lastPublishedGenre){lastPublishedGenre=genre;onGenre(genre);}
    genreButtons();scheduleScene();}},{passive:true});
  on($('#motion-toggle'),'click',()=>{
    const previous=progress, atSlip=staticMode ? scrollY>=subscribe.offsetTop-200 : scrollY>=slipStart;
    staticMode=!staticMode;setupMode();
    if(atSlip)navigate('subscribe');
    else if(staticMode)navigate(previous<.3?'paper':previous<.68?'bag':'book');else navigate('paper');
  });
  on(compactQuery,'change',scheduleResize);
  on(reducedQuery,'change',()=>{staticMode=reducedQuery.matches;setupMode();});
  function scheduleScene(){if(!destroyed&&!framePending&&!resizeAnchor){framePending=true;rafId=requestAnimationFrame(renderScene);}}
  on(window,'scroll',scheduleScene,{passive:true});
  let resizeTimer:ReturnType<typeof setTimeout> | undefined;
  function scheduleResize(){resizeAnchor??={p:progress,reading:paperReadingFraction};clearTimeout(resizeTimer);resizeTimer=setTimeout(setupMode,100);}
  on(window,'resize',scheduleResize);

  const form=$<HTMLFormElement>('#subscription');
  on(form,'submit',e=>{
    e.preventDefault();const place=$<HTMLInputElement>('#place').value.trim();
    $<HTMLInputElement>('#place').setCustomValidity(place?'':'请填写关注地点。');if(!form.reportValidity())return;
    const slot=$<HTMLInputElement>('input[name="slot"]:checked',form).value;
    if(!['07:00','12:00'].includes(slot))return;
    $('#registration-text').textContent=`${place} · ${slot} 北京时间 / 简报摘要与对应地点网页入口的界面预览`;
    $('#registration').hidden=false;$('#subscription-status').textContent='';scheduleScene();
  });
  on($<HTMLInputElement>('#place'),'input',()=>$<HTMLInputElement>('#place').setCustomValidity(''));
  on($('#edit-preview'),'click',()=>{$('#registration').hidden=true;$('#subscription-status').textContent='可调整地点与时段，再预览。';$<HTMLInputElement>('#place').focus();scheduleScene();});
  on($('#stop-preview'),'click',()=>{$('#registration').hidden=true;$('#registration-text').textContent='';$('#subscription-status').textContent='已停止本次预览。';$('button[type="submit"]',form).focus();scheduleScene();});

  // The canonical form is the complete loose sheet, covered by one extra leaf.
  // All phases use the same native-scroll q in both directions; no clipped slit.
  function renderSlip(){
    mobileReader.style.transform='none';
    slipEnd = subscribe.offsetTop;
    slipStart = compact ? mobileBookHome.offsetTop + mobileBase - innerHeight : journey.offsetTop + readingDistance;
    const q=range(scrollY,slipStart,slipEnd);
    subscribe.dataset.extraction=q.toFixed(5);
    subscribe.dataset.extractionStart=String(slipStart);
    subscribe.dataset.extractionEnd=String(slipEnd);
    const available = compact ? progress===1 : (printedProgress??progress)>=.935;
    const turn=ease(range(q,.04,.34)), lift=ease(range(q,.46,.62));
    const travel=ease(range(q,.62,compact?.82:.90));
    const settle=compact?ease(range(q,.82,.96)):travel;
    const ready = q===1;
    subscribe.classList.toggle('slip-ready',ready);
    subscribe.dataset.leafTurn=turn.toFixed(5);
    subscribe.dataset.slipLift=lift.toFixed(5);
    subscribe.dataset.slipSettle=settle.toFixed(5);
    // Reserve both final columns before fixing either object, preserving layout.
    slipHome.style.height=`${slip.offsetHeight}px`;
    intro.removeAttribute('style');
    introHome.style.height=`${intro.offsetHeight}px`;
    const introRect=intro.getBoundingClientRect();
    const introY=introRect.top+scrollY-slipEnd;
    if(!ready)intro.style.cssText=`position:fixed;left:${introRect.left}px;top:${introY}px;width:${introRect.width}px;z-index:4;`;
    intro.setAttribute('aria-hidden',String(!ready));
    $$<HTMLElement>(':scope > *',intro).forEach((n,i)=>{
      const entrance=ease(range(q,compact?.82+i*.025:.66+i*.04,compact?.88+i*.035:.79+i*.055));
      n.style.opacity=String(entrance);
      n.style.transform=`translateY(${(1-entrance)*18}px)`;
    });
    // Do not replace the last printed page until the extra leaf actually moves.
    // At rest the live page remains the only visible copy.
    discovery.hidden=extraLeaf.hidden=!available||ready||q<=.04;
    if(ready){
      slip.removeAttribute('style'); activate(slip,true);
    }else{
      activate(slip,false);
      const page=$$('.spread')[compact ? compactChoice : 2].lastElementChild as HTMLElement;
      const r=page.getBoundingClientRect(), home=slipHome.getBoundingClientRect();
      const width=home.width, height=slip.offsetHeight;
      // Fit every edge of the whole paper onto the real page, including a saved preview.
      const scale=Math.min((r.width-48)/width,(r.height-52)/height,.76);
      const sx=r.left+(r.width-width*scale)/2, sy=r.top+(r.height-height*scale)/2;
      const targetY=home.top+scrollY-slipEnd;
      const x=mix(sx+lift*12,home.left,travel);
      const liftedY=compact?mix(sy,Math.max(128,sy-32),lift):sy-lift*74;
      const y=mix(liftedY,targetY+(compact?14:0),travel)-(compact?14*settle:0);
      const s=mix(scale*(1+lift*.07),1,travel), rotation=-2.5*lift*(1-travel);
      slip.style.cssText=`position:fixed;left:0;top:0;width:${width}px;margin:0;transform-origin:0 0;transform:translate(${x}px,${y}px) scale(${s}) rotate(${rotation}deg);visibility:${available&&q>.04?'visible':'hidden'};z-index:2;--slip-lift:${lift};`;
      if(extraSource!==page){
        extraFront.replaceChildren(cloneInert(page)); extraSource=page;
      }
      const leave=travel*(compact?-innerHeight*1.1:innerHeight);
      // Layout clones in source CSS pixels, then apply the same camera scale.
      // Using the screen rect as layout width reflowed and enlarged street text.
      const sourceWidth=page.offsetWidth||r.width, sourceHeight=page.offsetHeight||r.height;
      const camera=sourceWidth?r.width/sourceWidth:1;
      const surface=`left:${r.left}px;top:${r.top+leave}px;width:${sourceWidth}px;height:${sourceHeight}px;transform-origin:0 0;`;
      discovery.style.cssText=surface+`transform:scale(${camera});`;
      extraLeaf.style.cssText=surface+`transform:scale(${camera}) perspective(6000px) rotateY(${-180*turn}deg);--leaf-shade:${Math.sin(Math.PI*turn)};`;
    }
    if(compact)mobileReader.style.transform=travel===0?'none':`translateY(${-travel*innerHeight*1.1}px)`;
    else book.style.transform+=` translateY(${travel*innerHeight}px)`;
    if(q>0){activate(book,false);activate(bookNav,false);bookNav.style.visibility='hidden';}
    $('#scroll-caption').style.visibility=q>0?'hidden':'visible';
  }

  renderHours();renderReadings();setupMode();
  lastPublishedGenre=initialGenre; compactChoice=initialGenre; genre=initialGenre;
  // Measurement never publishes the initial landscape frame over a URL genre.
  if(initialGenre>0) goGenre(initialGenre,false);
  genreArmed=true;
  on(window,'load',()=>{if(!staticMode){buildFolds();measurePaperStart();renderScene();}});
  return {
    isStatic(){return staticMode;},
    selectHour(value:number){hour=value;renderReadings();},
    selectGenre(value:number){if(value!==lastPublishedGenre){lastPublishedGenre=value;goGenre(value,false);}},
    destroy(){destroyed=true;closeSourceRecord(false);closeHourDetail(false);endDialGesture();scope.abort();clearTimeout(resizeTimer);if(rafId)cancelAnimationFrame(rafId);const dialog=$<HTMLDialogElement>('#detail');if(dialog.open)dialog.close();mobileBookHome.remove();discovery.remove();extraLeaf.remove();pocketBook.remove();pocketPaper.remove();document.body.classList.remove('compact','flow-paper');document.body.classList.add('static');}
  };
}
