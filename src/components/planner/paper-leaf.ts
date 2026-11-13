import { attachTurningChapterTabs } from "./paper-chapters";
export type PaperGeometry = {width:number;gap:number;visible:number;count:number;page:number};
/** Pure geometry also drives tests: a forward front is the outgoing right page. */
export function leafPages(old:number,next:number,visible:number) {
  const forward=next>old;
  return {forward,front:forward?old+visible-1:old,back:forward?next:next+visible-1,stationary:forward?old:old+visible-1};
}
/** Back-face slices meet in the opposite order after a sheet crosses the sewn fold. */
export function sewnLeafSlices(width:number,forward:boolean) {
  return Array.from({length:4},(_,index)=>{
    const size=width/4,left=forward?index*size:width-(index+1)*size;
    return {left,back:width-left-size,width:size};
  });
}
export function snapshotPaperFlow(source:HTMLElement) {
  const copy=source.cloneNode(true) as HTMLElement;
  const originals=[source,...source.querySelectorAll<HTMLElement>('*')], clones=[copy,...copy.querySelectorAll<HTMLElement>('*')];
  originals.forEach((original,i)=>{
    const clone=clones[i];
    if(original instanceof HTMLInputElement && clone instanceof HTMLInputElement) {if(original.type!=='file')clone.value=original.value;clone.checked=original.checked;}
    if(original instanceof HTMLTextAreaElement && clone instanceof HTMLTextAreaElement) {clone.value=original.value;clone.textContent=original.value;}
    if(original instanceof HTMLSelectElement && clone instanceof HTMLSelectElement) {clone.selectedIndex=original.selectedIndex;Array.from(clone.options).forEach((option,j)=>option.selected=original.options[j].selected);}
    clone.removeAttribute('id');clone.removeAttribute('name');clone.removeAttribute('for');clone.removeAttribute('autofocus');clone.removeAttribute('aria-labelledby');clone.removeAttribute('aria-describedby');clone.removeAttribute('aria-controls');
    if(clone.matches('input,textarea,select,button,a,[tabindex],[contenteditable]'))clone.tabIndex=-1;
    if(clone.hasAttribute('contenteditable'))clone.contentEditable='false';
  });
  copy.inert=true;copy.setAttribute('aria-hidden','true');return copy;
}
function animateSewnLeaf(stage:HTMLElement,flow:HTMLElement,g:PaperGeometry,next:number,frame:HTMLElement,done:()=>void) {
  const style=getComputedStyle(frame),book=frame.getBoundingClientRect(),window=stage.getBoundingClientRect(),scale=window.width/stage.clientWidth||1;
  const bookWidth=book.width/scale,bookHeight=book.height/scale,bookLeft=(book.left-window.left)/scale,bookTop=(book.top-window.top)/scale;
  const fraction=(name:string)=>Number(style.getPropertyValue(`--journal-paper-${name}`));
  const left=bookLeft+bookWidth*fraction('left'),seam=bookLeft+bookWidth/2,top=bookTop+bookHeight*fraction('top');
  const width=bookWidth*(fraction('right')-.5),height=bookHeight*(fraction('bottom')-fraction('top'));
  const pages=leafPages(g.page,next,g.visible),pitch=g.width+g.gap;
  const overlay=document.createElement('div');overlay.className='planner-turn-overlay sewn';overlay.inert=true;overlay.setAttribute('aria-hidden','true');
  const animations:Animation[]=[];
  const surface=(page:number,side:'left'|'right',slice:number,size:number,turning=true)=>{
    const face=document.createElement('div');face.className='planner-turn-face';face.style.width=`${size+1}px`;face.style.left='-.5px';
    // Sample inside the paper: the stationary asset's cover lip and stacked edges
    // belong to the book, while the moving object is one thin sheet.
    const textureWidth=turning?width/.42:bookWidth,textureHeight=turning?height/.78:bookHeight;
    const textureLeft=turning?(side==='left' ? .075 : .505):(side==='left'?fraction('left'):.5),textureTop=turning ? .11 : fraction('top');
    face.style.backgroundImage=style.backgroundImage;face.style.backgroundSize=`${textureWidth}px ${textureHeight}px`;
    face.style.backgroundPosition=`${-textureWidth*textureLeft-slice+.5}px ${-textureHeight*textureTop}px`;
    const crop=document.createElement('div');crop.className='planner-turn-crop';crop.dataset.snapshotPage=String(page);crop.style.left=`${-slice+.5}px`;crop.style.width=`${width}px`;
    if(page<g.count){
      const copy=snapshotPaperFlow(flow);Object.assign(copy.style,{position:'absolute',left:`${(side==='left'?-left:pitch-seam)-page*pitch}px`,top:`${-top}px`,margin:'0'});crop.append(copy);
    }
    face.append(crop);return face;
  };
  const still=surface(pages.stationary,pages.forward?'left':'right',0,width,false);still.className='planner-turn-stationary planner-sewn-stationary';
  Object.assign(still.style,{left:`${pages.forward?left:seam}px`,top:`${top}px`,height:`${height}px`});overlay.append(still);
  const leaf=document.createElement('div');leaf.className=`planner-turn-leaf horizontal ${pages.forward?'is-forward':'is-reverse'}`;
  Object.assign(leaf.style,{left:`${pages.forward?seam:left}px`,top:`${top}px`,width:`${width}px`,height:`${height}px`});
  let parent=leaf;
  for(const [index,slice] of sewnLeafSlices(width,pages.forward).entries()){
    const strip=document.createElement('div');strip.className=`planner-sewn-strip ${pages.forward?'':'is-reverse'}`;
    strip.style.width=`${slice.width}px`;strip.style[pages.forward?'left':'right']=index?'100%':'0';
    for(const [side,page,position] of [['front',pages.front,slice.left],['back',pages.back,slice.back]] as const){
      const face=surface(page,side==='front'?(pages.forward?'right':'left'):(pages.forward?'left':'right'),position,slice.width);
      face.classList.add(`planner-turn-${side}`);const shade=document.createElement('div');shade.className='planner-turn-shade';face.append(shade);strip.append(face);
      animations.push(shade.animate([{opacity:0},{opacity:.11+index*.003,offset:.5},{opacity:0}],{duration:660,fill:'both'}));
    }
    parent.append(strip);parent=strip;
    // Connected narrow bands bend slightly, then settle flat on the receiving page.
    if(index)animations.push(strip.animate([{transform:'rotateY(0deg)'},{transform:`rotateY(${(pages.forward?1:-1)*(4+index*1.5)}deg)`,offset:.5},{transform:'rotateY(0deg)'}],{duration:660,easing:'ease-in-out',fill:'both'}));
  }
  overlay.append(leaf);stage.append(overlay);
  const restoreTabs=attachTurningChapterTabs(stage,leaf,g,next,pages);
  const animation=leaf.animate([{transform:'rotateY(0deg)'},{transform:`rotateY(${pages.forward?-180:180}deg)`}],{duration:660,easing:'cubic-bezier(.3,.12,.25,1)',fill:'both'});
  let stopped=false;const cleanup=()=>{if(stopped)return;stopped=true;animation.cancel();animations.forEach(value=>value.cancel());overlay.remove();restoreTabs();done();};
  animation.finished.then(cleanup,()=>{});return cleanup;
}
export function animatePaperLeaf(stage:HTMLElement,flow:HTMLElement,g:PaperGeometry,next:number,axis:'horizontal'|'vertical',done:()=>void) {
  const book=stage.closest<HTMLElement>('.planner-writing-page>.planner-paged-paper');
  if(axis==='horizontal'&&g.visible===2&&book)return animateSewnLeaf(stage,flow,g,next,book,done);
  const overlay=document.createElement('div');overlay.className='planner-turn-overlay';overlay.inert=true;overlay.setAttribute('aria-hidden','true');
  const pages=leafPages(g.page,next,g.visible),pitch=g.width+g.gap;
  const cut=(page:number)=>{
    const crop=document.createElement('div');crop.className='planner-turn-crop';crop.dataset.snapshotPage=String(page);
    if(page<g.count){const copy=snapshotPaperFlow(flow);copy.style.position='absolute';copy.style.left=`${-page*pitch}px`;copy.style.top='0';copy.style.margin='0';crop.append(copy);}
    return crop;
  };
  const leaf=document.createElement('div');leaf.className=`planner-turn-leaf ${pages.forward?'is-forward':'is-reverse'} ${axis}`;
  const position=g.visible===2?(pages.forward?pitch:0):0;
  leaf.style.width=`${g.width}px`;leaf.style.left=`${position}px`;
  if(g.visible===2&&axis==='horizontal')leaf.style.transformOrigin=`${pages.forward?-g.gap/2:g.width+g.gap/2}px center`;
  if(g.visible===2){const still=document.createElement('div');still.className='planner-turn-stationary';still.style.width=`${g.width}px`;still.style.left=`${pages.forward?0:pitch}px`;still.append(cut(pages.stationary));overlay.append(still);}
  const shades:Animation[]=[];
  for(const [face,page] of [['front',pages.front],['back',pages.back]] as const){const surface=document.createElement('div');surface.className=`planner-turn-face planner-turn-${face}`;surface.append(cut(page));const shadow=document.createElement('div');shadow.className='planner-turn-shade';surface.append(shadow);shades.push(shadow.animate([{opacity:0},{opacity:.18,offset:.5},{opacity:0}],{duration:660,fill:'forwards'}));leaf.append(surface);}
  overlay.append(leaf);stage.append(overlay);
  const restoreTabs=axis==='horizontal'?attachTurningChapterTabs(stage,leaf,g,next,pages):()=>{};
  const end=axis==='vertical'?(pages.forward?180:-180):(pages.forward?-180:180);
  const transform=(angle:number)=>`${axis==='vertical'?'rotateX':'rotateY'}(${angle}deg)`;
  const animation=leaf.animate([{transform:transform(0)},{transform:transform(end)}],{duration:660,easing:'cubic-bezier(.3,.12,.25,1)',fill:'forwards'});
  let stopped=false;
  const cleanup=()=>{if(stopped)return;stopped=true;animation.cancel();shades.forEach(shade=>shade.cancel());overlay.remove();restoreTabs();done();};
  animation.finished.then(cleanup,()=>{});return cleanup;
}
