/** Keep the inspection hour local to the sheet, independent of the instrument dial. */
export function mountHourLoupe(root:HTMLElement, initial:number, explain:(index:number)=>string) {
  const region=root.querySelector<HTMLElement>('.hours-scroll')!;
  const track=region.querySelector<HTMLElement>('.hours-track')!;
  const lens=track.querySelector<HTMLElement>('.hour-loupe')!;
  const glass=lens.querySelector('span')!;
  const buttons=Array.from(track.querySelectorAll<HTMLButtonElement>('.hour-open'));
  const rows=Array.from(track.querySelectorAll('tr[data-metric]'));
  const bands=track.querySelectorAll('rect');
  const reading=root.querySelector<HTMLElement>('#hour-reading')!;
  const scope=new AbortController();
  const options={signal:scope.signal};
  const last=buttons.length-1;
  let selected=initial, frame=0;
  let drag:{id:number;x:number;offset:number}|undefined;
  const clamp=(index:number)=>Math.max(0,Math.min(last,index));
  const center=(i:number)=>{
    const box=buttons[i].closest('th')!.getBoundingClientRect();
    return box.left+box.width/2;
  };
  function position(x=center(selected)){
    lens.style.left=(x-track.getBoundingClientRect().left)+'px';
  }
  function mark(i:number,active:boolean){
    buttons[i].setAttribute('aria-pressed',String(active));
    buttons[i].closest('th')!.classList.toggle('hour-selected',active);
    for(const row of rows) row.children[i+1].classList.toggle('hour-selected',active);
    bands[i].classList.toggle('hour-selected',active);
  }
  function select(index:number){
    const next=clamp(index);
    if(next!==selected){
      mark(selected,false);
      selected=next;
      mark(selected,true);
      reading.innerHTML=explain(selected);
    }
    glass.replaceChildren(buttons[selected].querySelector('time')!.cloneNode(true));
    if(!drag) position();
  }
  function reveal(){
    const bounds=region.getBoundingClientRect();
    const left=track.querySelector('th')!.getBoundingClientRect().right;
    const x=center(selected);
    region.scrollLeft+=Math.min(0,x-left-31)+Math.max(0,x-bounds.right+31);
  }
  buttons.forEach((button,i)=>{
    button.addEventListener('click',()=>{select(i);reveal();},options);
  });
  region.addEventListener('keydown',event=>{
    if(drag || event.altKey || event.ctrlKey || event.metaKey)return;
    const current=buttons.indexOf(event.target as HTMLButtonElement);
    const start=current<0?selected:current;
    const next=({ArrowLeft:start-1,ArrowRight:start+1,Home:0,End:last} as Record<string,number>)[event.key];
    if(typeof next!=='number')return;
    event.preventDefault();
    select(next);
    buttons[selected].focus({preventScroll:true});
    reveal();
  },options);

  // Pointer coordinates stay in viewport space while the table scrolls underneath.
  function move(){
    if(!drag)return;
    cancelAnimationFrame(frame);
    const left=track.querySelector('th')!.getBoundingClientRect().right;
    const right=region.getBoundingClientRect().right;
    const pointer=drag.x-drag.offset;
    const step=pointer<left+28?-6:pointer>right-28?6:0;
    const before=region.scrollLeft;
    if(step)region.scrollLeft+=step;
    if(before!==region.scrollLeft)frame=requestAnimationFrame(move);
    const first=center(0),end=center(last);
    const x=Math.max(first,Math.min(end,Math.max(left+20,Math.min(right-20,pointer))));
    const index=Math.round((x-first)*last/(end-first));
    if(index!==selected)select(index);
    position(x);
  }
  lens.addEventListener('pointerdown',event=>{
    if(drag || !event.isPrimary || event.button!==0)return;
    event.preventDefault();
    lens.setPointerCapture(event.pointerId);
    drag={id:event.pointerId,x:event.clientX,offset:event.clientX-center(selected)};
    lens.classList.add('dragging');
  },options);
  lens.addEventListener('pointermove',event=>{
    if(drag?.id!==event.pointerId)return;
    drag.x=event.clientX;
    move();
  },options);
  function finish(event:PointerEvent){
    if(drag?.id!==event.pointerId)return;
    cancelAnimationFrame(frame);
    drag=undefined;
    lens.classList.remove('dragging');
    position();
    reveal();
    buttons[selected].focus({preventScroll:true});
  }
  for(const type of ['pointerup','pointercancel','lostpointercapture'] as const)
    lens.addEventListener(type,finish,options);
  const observer=new ResizeObserver(()=>{if(!drag)position();});
  observer.observe(track);
  select(initial);
  return {select,get selected(){return selected;},destroy(){
    scope.abort();
    observer.disconnect();
    cancelAnimationFrame(frame);
  }};
}
