/**
 * 文件作用：驱动逐时数据表的小时放大镜，处理拖动、键盘选时和纸面折射预览，保持弹窗内的选时独立于仪表。
 *
 * 模块调用关系：
 * - 上游调用方：detail-dialog.ts 在逐时数据详情中挂载。
 * - 下游依赖：无项目内部依赖，使用浏览器 DOM、Canvas 和调用方传入的小时说明。
 */

const verticalTravel=14;

/** Cache the printed hour strip at high resolution. Only the 66px glass moves. */
function createRefraction(lens:HTMLElement, buttons:HTMLButtonElement[]) {
  const surface=document.createElement('canvas');
  const strip=document.createElement('canvas');
  const scale=4, radius=33*scale, size=radius*2;
  surface.width=surface.height=size;
  const output=surface.getContext('2d');
  const ink=strip.getContext('2d',{willReadFrequently:true});
  if(!output || !ink)return;
  lens.prepend(surface);
  const frame=output.createImageData(size,size);
  const pixels=new Uint32Array(frame.data.buffer);
  const offsets=new Int32Array(pixels.length);
  let source:Uint32Array|undefined;
  let origin=0;

  const measure=(lift:number)=>{
    const bounds=lens.getBoundingClientRect();
    if(!bounds.width)return;
    const first=buttons[0].closest('th')!.getBoundingClientRect().left;
    origin=first-lens.parentElement!.getBoundingClientRect().left;
    const right=buttons[buttons.length-1].closest('th')!.getBoundingClientRect().right;
    strip.width=Math.ceil((right-first)*scale)+size;
    const margin=verticalTravel*scale;
    strip.height=size+2*margin;
    ink.scale(scale,scale);
    ink.translate(radius/scale-first, verticalTravel-bounds.top+lift);
    const rule=getComputedStyle(lens.parentElement!.querySelector('th')!).borderTopColor;
    for(const button of buttons){
      const cell=button.closest('th')!;
      const box=cell.getBoundingClientRect();
      const type=getComputedStyle(button);
      const label=button.getBoundingClientRect();
      ink.fillStyle=getComputedStyle(cell).backgroundColor;
      ink.fillRect(box.x,box.y,box.width,box.height);
      ink.fillStyle=getComputedStyle(cell).borderRightColor;
      ink.fillRect(box.right-1,box.y,1,box.height);
      ink.fillStyle=rule;
      ink.fillRect(box.x,box.y,box.width,1);
      ink.font=type.fontWeight+' '+type.fontSize+' '+type.fontFamily;
      ink.textAlign='center';
      ink.textBaseline='middle';
      ink.fillStyle=type.color;
      ink.fillText(button.textContent??'',label.x+label.width/2,label.y+label.height/2);
    }
    source=new Uint32Array(ink.getImageData(0,0,strip.width,strip.height).data.buffer);
    // The raised 36px objective sits 2px right and 6px above the outer glass.
    // Its optical axis points at the printed hour, not the centre of the foot.
    const label=buttons[0].getBoundingClientRect();
    const axisY=(label.top+label.height/2-bounds.top+lift)*scale;
    for(let y=0;y<size;y++)for(let x=0;x<size;x++){
      const dx=x-radius,dy=y-radius;
      const u=dx-2*scale,v=dy+6*scale;
      const distance2=(u*u+v*v)/(18*scale)**2;
      if(distance2<=1.04){
        // Strong magnification on axis, tapering towards the brass rim.
        const ratio=.54+.21*distance2;
        offsets[y*size+x]=Math.round(axisY+v*ratio)*strip.width+Math.round(scale+u*ratio);
        continue;
      }
      const r=Math.hypot(dx,dy)/radius;
      const bend=1-0.25*Math.sin(Math.PI*Math.max(0,Math.min(1,(r-.49)/.51)));
      const row=Math.max(0,Math.min(size-1,Math.round(radius+dy*bend)));
      offsets[y*size+x]=row*strip.width+Math.round(dx*bend);
    }
  };
  const paint=(x:number,lift:number)=>{
    if(!source)return;
    const start=Math.round((verticalTravel+lift)*scale)*strip.width+radius+Math.round((x-origin-1)*scale);
    for(let i=0;i<pixels.length;i++)pixels[i]=source[start+offsets[i]];
    output.putImageData(frame,0,0);
  };
  return {measure,paint};
}

/** Keep the inspection hour local to the sheet, independent of the instrument dial. */
export function mountHourLoupe(root:HTMLElement, initial:number, explain:(index:number)=>string) {
  const region=root.querySelector<HTMLElement>('.hours-scroll')!;
  const track=region.querySelector<HTMLElement>('.hours-track')!;
  const lens=track.querySelector<HTMLElement>('.hour-loupe')!;
  const buttons=Array.from(track.querySelectorAll<HTMLButtonElement>('.hour-open'));
  const optics=createRefraction(lens,buttons);
  const rows=Array.from(track.querySelectorAll('tr[data-metric]'));
  const bands=track.querySelectorAll('rect');
  const reading=root.querySelector<HTMLElement>('#hour-reading')!;
  const scope=new AbortController();
  const options={signal:scope.signal};
  const last=buttons.length-1;
  let selected=initial, frame=0, lift=0;
  let drag:{id:number;x:number;offset:number;startY:number}|undefined;
  const clamp=(index:number)=>Math.max(0,Math.min(last,index));
  const center=(i:number)=>{
    const box=buttons[i].closest('th')!.getBoundingClientRect();
    return box.left+box.width/2;
  };
  function position(x=center(selected),y=0){
    const left=x-track.getBoundingClientRect().left;
    lens.style.left=left+'px';
    lift=y;
    lens.style.translate='0 '+lift+'px';
    optics?.paint(left,lift);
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
    if(!drag){cancelAnimationFrame(frame);position();}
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
    position(x,lift);
  }
  lens.addEventListener('pointerdown',event=>{
    if(drag || !event.isPrimary || event.button!==0)return;
    event.preventDefault();
    lens.setPointerCapture(event.pointerId);
    cancelAnimationFrame(frame);
    const box=lens.getBoundingClientRect();
    drag={id:event.pointerId,x:event.clientX,offset:event.clientX-box.left-box.width/2,startY:event.clientY-lift};
    lens.classList.add('dragging');
  },options);
  lens.addEventListener('pointermove',event=>{
    if(drag?.id!==event.pointerId)return;
    drag.x=event.clientX;
    lift=Math.max(-verticalTravel,Math.min(verticalTravel,event.clientY-drag.startY));
    move();
  },options);
  function finish(event:PointerEvent){
    if(drag?.id!==event.pointerId)return;
    cancelAnimationFrame(frame);
    drag=undefined;
    lens.classList.remove('dragging');
    const box=lens.getBoundingClientRect();
    const dx=box.left+box.width/2-center(selected), dy=lift;
    reveal();
    buttons[selected].focus({preventScroll:true});
    if(matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.classList.contains('static')){
      position();
      return;
    }
    const start=performance.now();
    function settle(now:number){
      const remaining=Math.max(0,1-Math.max(0,now-start)/160)**3;
      position(center(selected)+dx*remaining,dy*remaining);
      if(remaining>0)frame=requestAnimationFrame(settle);
    }
    frame=requestAnimationFrame(settle);
  }
  for(const type of ['pointerup','pointercancel','lostpointercapture'] as const)
    lens.addEventListener(type,finish,options);
  const observer=new ResizeObserver(()=>{
    optics?.measure(lift);
    if(drag)move();
    else position();
  });
  observer.observe(track);
  select(initial);
  return {select,get selected(){return selected;},destroy(){
    scope.abort();
    observer.disconnect();
    cancelAnimationFrame(frame);
  }};
}
