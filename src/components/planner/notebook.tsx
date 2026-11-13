"use client";
import { lockModalPage, unlockModalPage } from "./modal-lock";
import { useEffect, useRef } from "react";
import Image from "next/image";
import { CollaborativeWorkspace } from "./collaboration";
import { activePeer, dockLift, forgetPeer, objectMotion, preparePeerDock, registerPeer, requestPeer } from "../prototype-frontend/peer-objects";
/** Match the dock's transformed corners, including its tilt and the scene scale. */
function dockedCoverTransform(source:HTMLElement,target:DOMRect) {
  const points=[[0,0],[100,0],[0,100]].map(([left,top])=>{
    const marker=document.createElement('span');marker.style.cssText=`position:absolute;left:${left}%;top:${top}%;width:0;height:0;pointer-events:none`;source.append(marker);return marker;
  });
  const [origin,right,bottom]=points.map(point=>point.getBoundingClientRect());points.forEach(point=>point.remove());
  return `matrix(${(right.left-origin.left)/target.width},${(right.top-origin.top)/target.width},${(bottom.left-origin.left)/target.height},${(bottom.top-origin.top)/target.height},${origin.left-target.left},${origin.top-target.top})`;
}
/** Lives beside the imperative weather sheet, never inside its replaceable HTML. */
export function EmbeddedNotebook() {
  const dialog=useRef<HTMLDialogElement>(null),book=useRef<HTMLDivElement>(null),cover=useRef<HTMLDivElement>(null),flap=useRef<HTMLDivElement>(null),returnFocus=useRef<HTMLElement|null>(null),scrollLock=useRef(Symbol('notebook'));
  useEffect(()=>{
    const node=dialog.current!,motionBook=book.current!,art=cover.current!,paperCover=flap.current!,holder=scrollLock.current;
    let disposed=false,returnScroll=0,dockedClip='none';
    const fullClip='polygon(0% 0%,100% 0%,100% 100%,0% 100%)';
    const phase=(value:string)=>{node.dataset.phase=value;document.querySelector<HTMLElement>('.notebook-object')?.setAttribute('data-phase',value);node.querySelector<HTMLElement>('.notebook-page-holder')!.inert=value!=='reading';};
    const alignBook=()=>{
      const surface=node.querySelector<HTMLElement>('.planner-writing-page>.planner-paged-paper,.planner-welcome-page,.planner-loading');
      if(!surface)return;
      const rect=surface.getBoundingClientRect(),frame=node.getBoundingClientRect();
      Object.assign(motionBook.style,{left:`${rect.left-frame.left}px`,top:`${rect.top-frame.top}px`,width:`${rect.width}px`,height:`${rect.height}px`});
    };
    const turnCover=async(opening:boolean,immediate:boolean)=>{
      const frames:Keyframe[]=[{transform:'rotateY(0deg)'},{transform:'rotateY(-48deg) skewY(-.4deg)',offset:.32},{transform:'rotateY(-132deg) skewY(.3deg)',offset:.72},{transform:'rotateY(-180deg)'}];
      paperCover.style.transform=opening?'rotateY(-180deg)':'none';
      await objectMotion(paperCover,opening?frames:frames.map(frame=>({...frame,offset:frame.offset==null?undefined:1-frame.offset})).reverse(),520,immediate);
    };
    async function open(trigger:HTMLElement|null,immediate:boolean){
      if(disposed||node.open)return;
      returnFocus.current=trigger??document.activeElement as HTMLElement;
      returnScroll=scrollY;if(!immediate)preparePeerDock();
      const source=document.querySelector<HTMLElement>('.notebook-object');
      if(source)dockedClip=getComputedStyle(source).clipPath;
      paperCover.style.transform='none';
      phase('extracting');lockModalPage(holder);
      const lift=source?dockLift(source):null;
      if(source&&lift){await objectMotion(source,[{transform:lift.pose,clipPath:dockedClip},{transform:lift.raised,clipPath:fullClip}],280,immediate||activePeer()!=='planner');source.style.transform=lift.raised;}
      if(disposed)return;
      node.showModal();if(source)source.style.visibility='hidden';
      alignBook();
      const to=art.getBoundingClientRect();
      phase('travelling');await objectMotion(art,[{transform:source?dockedCoverTransform(source,to):'scale(.14)'},{transform:'none'}],260,immediate||activePeer()!=='planner');if(disposed)return;
      phase('opening');await turnCover(true,immediate||activePeer()!=='planner');if(disposed)return;
      phase('reading');node.focus({preventScroll:true});
      const url=new URL(location.href);url.searchParams.set('notebook','open');history.replaceState(null,'',url);
    }
    async function close(immediate:boolean){
      if(disposed||!node.open)return;
      alignBook();
      phase('opening');
      await turnCover(false,immediate);if(disposed)return;
      const source=document.querySelector<HTMLElement>('.notebook-object'),to=art.getBoundingClientRect();
      if(source)source.style.transform='';const lift=source?dockLift(source):null;
      if(source&&lift)source.style.transform=lift.raised;
      phase('travelling');await objectMotion(art,[{transform:'none'},{transform:source?dockedCoverTransform(source,to):'scale(.14)'}],260,immediate);if(disposed)return;
      node.close();if(source)source.style.visibility='';phase('extracting');
      if(source&&lift)await objectMotion(source,[{transform:lift.raised,clipPath:fullClip},{transform:lift.pose,clipPath:dockedClip}],280,immediate);
      if(disposed)return;
      if(source)source.style.transform='';unlockModalPage(holder);phase('docked');scrollTo({top:returnScroll,behavior:'instant'});
      const url=new URL(location.href);url.searchParams.delete('notebook');history.replaceState(null,'',url);
      const focus=[returnFocus.current,document.querySelector<HTMLElement>('.notebook-object'),document.querySelector<HTMLElement>('.site-header .brand')].find(target=>target?.isConnected&&target.getClientRects().length&&!target.closest('[inert]'));
      focus?.focus({preventScroll:true});
    }
    const unregister=registerPeer('planner',{open,close});
    const click=(event:MouseEvent)=>{const target=(event.target as Element).closest<HTMLElement>('[data-open-notebook]');if(target){event.preventDefault();requestPeer('planner',target);}};
    const navigate=()=>{if(new URL(location.href).searchParams.get('notebook')==='open')requestPeer('planner');};
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!node.open&&node.dataset.phase!=='docked'){event.preventDefault();requestPeer(null);}};
    const cancel=(event:Event)=>{if(event.target!==node)return;event.preventDefault();requestPeer(null);};
    const isContent=(target:EventTarget|null)=>target instanceof Element&&!!target.closest('.planner-directory,.planner-writing-page,.planner-pad-pull,.planner-mobile-directory,.planner-welcome-page,.planner-agent-dialog,.planner-tools-dialog');
    let backgroundPointerDown=false;
    const backgroundPointer=(event:PointerEvent)=>{backgroundPointerDown=!isContent(event.target);};
    const backgroundClick=(event:MouseEvent)=>{
      if(node.dataset.phase!=='reading')return;
      if(backgroundPointerDown&&!isContent(event.target))requestPeer(null);
      backgroundPointerDown=false;
    };
    document.addEventListener('click',click);document.addEventListener('keydown',escape);window.addEventListener('popstate',navigate);node.addEventListener('cancel',cancel);node.addEventListener('pointerdown',backgroundPointer);node.addEventListener('click',backgroundClick);navigate();
    return()=>{disposed=true;unregister();forgetPeer('planner');node.getAnimations({subtree:true}).forEach(a=>a.cancel());node.close();unlockModalPage(holder);document.removeEventListener('click',click);document.removeEventListener('keydown',escape);window.removeEventListener('popstate',navigate);node.removeEventListener('cancel',cancel);node.removeEventListener('pointerdown',backgroundPointer);node.removeEventListener('click',backgroundClick);};
  },[]);
  return <dialog ref={dialog} className="notebook-dialog" data-phase="docked" aria-label="摄影策划簿" tabIndex={-1}>
    <div ref={book} className="notebook-motion-book" aria-hidden="true">
      <div className="notebook-motion-paper"/>
      <div ref={cover} className="notebook-motion-cover"><div ref={flap} className="notebook-motion-flap">
        <div className="notebook-closed-cover"><Image src="/objects/planner/sewn-journal-closed-v1.png" width={1106} height={1422} loading="eager" unoptimized alt=""/><span className="notebook-cover-title">摄影<br/>策划簿</span></div>
        <div className="notebook-motion-back"/>
      </div></div>
    </div>
    <div className="notebook-page-holder"><CollaborativeWorkspace /></div>
  </dialog>;
}
