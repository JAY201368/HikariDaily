"use client";
import { lockModalPage, unlockModalPage } from "./modal-lock";
import { useEffect, useRef } from "react";
import { CollaborativeWorkspace } from "./collaboration";
import { activePeer, dockLift, forgetPeer, objectMotion, preparePeerDock, rectTransform, registerPeer, requestPeer } from "../prototype-frontend/peer-objects";
/** Lives beside the imperative weather sheet, never inside its replaceable HTML. */
export function EmbeddedNotebook() {
  const dialog=useRef<HTMLDialogElement>(null),cover=useRef<HTMLDivElement>(null),returnFocus=useRef<HTMLElement|null>(null),scrollLock=useRef(Symbol('notebook'));
  useEffect(()=>{
    const node=dialog.current!,art=cover.current!,holder=scrollLock.current;
    let disposed=false,returnScroll=0;
    const phase=(value:string)=>{node.dataset.phase=value;document.querySelector<HTMLElement>('.notebook-object')?.setAttribute('data-phase',value);node.querySelector<HTMLElement>('.notebook-page-holder')!.inert=value!=='reading';};
    async function open(trigger:HTMLElement|null,immediate:boolean){
      if(disposed||node.open)return;
      returnFocus.current=trigger??document.activeElement as HTMLElement;
      returnScroll=scrollY;if(!immediate)preparePeerDock();
      const source=document.querySelector<HTMLElement>('.notebook-object');
      phase('extracting');lockModalPage(holder);
      const lift=source?dockLift(source):null;
      if(source&&lift){await objectMotion(source,[{transform:lift.pose},{transform:lift.raised}],220,immediate||activePeer()!=='planner');source.style.transform=lift.raised;}
      if(disposed)return;
      const from=source?.getBoundingClientRect();
      node.showModal();if(source)source.style.visibility='hidden';
      const to=art.getBoundingClientRect();
      phase('travelling');await objectMotion(art,[{transform:from?rectTransform(from,to):'scale(.14)'},{transform:'none'}],260,immediate||activePeer()!=='planner');if(disposed)return;
      phase('opening');await objectMotion(art,[{transform:'perspective(1800px) rotateY(0deg)',opacity:1},{transform:'perspective(1800px) rotateY(-100deg)',opacity:0}],280,immediate||activePeer()!=='planner');if(disposed)return;
      phase('reading');node.focus({preventScroll:true});
      const url=new URL(location.href);url.searchParams.set('notebook','open');history.replaceState(null,'',url);
    }
    async function close(immediate:boolean){
      if(disposed||!node.open)return;
      phase('opening');
      await objectMotion(art,[{transform:'perspective(1800px) rotateY(-100deg)',opacity:0},{transform:'none',opacity:1}],240,immediate);if(disposed)return;
      const source=document.querySelector<HTMLElement>('.notebook-object'),to=art.getBoundingClientRect();
      if(source)source.style.transform='';const lift=source?dockLift(source):null;
      if(source&&lift)source.style.transform=lift.raised;
      const raised=source?.getBoundingClientRect();
      phase('travelling');await objectMotion(art,[{transform:'none'},{transform:raised?rectTransform(raised,to):'scale(.14)'}],260,immediate);if(disposed)return;
      node.close();if(source)source.style.visibility='';phase('extracting');
      if(source&&lift)await objectMotion(source,[{transform:lift.raised},{transform:lift.pose}],220,immediate);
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
    <div ref={cover} className="notebook-motion-cover" aria-hidden="true" />
    <div className="notebook-page-holder"><CollaborativeWorkspace /></div>
  </dialog>;
}
