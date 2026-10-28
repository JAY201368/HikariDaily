export type PaperGeometry = {width:number;gap:number;visible:number;count:number;page:number};
/** Pure geometry also drives tests: a forward front is the outgoing right page. */
export function leafPages(old:number,next:number,visible:number) {
  const forward=next>old;
  return {forward,front:forward?old+visible-1:old,back:forward?next:next+visible-1,stationary:forward?old:old+visible-1};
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
export function animatePaperLeaf(stage:HTMLElement,flow:HTMLElement,g:PaperGeometry,next:number,axis:'horizontal'|'vertical',done:()=>void) {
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
  const end=axis==='vertical'?(pages.forward?180:-180):(pages.forward?-180:180);
  const transform=(angle:number)=>`${axis==='vertical'?'rotateX':'rotateY'}(${angle}deg)`;
  const animation=leaf.animate([{transform:transform(0)},{transform:transform(end)}],{duration:660,easing:'cubic-bezier(.3,.12,.25,1)',fill:'forwards'});
  let stopped=false;
  const cleanup=()=>{if(stopped)return;stopped=true;animation.cancel();shades.forEach(shade=>shade.cancel());overlay.remove();done();};
  animation.finished.then(cleanup,()=>{});return cleanup;
}
