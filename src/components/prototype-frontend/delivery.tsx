"use client";
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LocationPicker } from './location-picker';
import { buildFoldPanels, mobilePaperSplit } from './paper-fold';
import './delivery.css';

type Props = {
  name?: string; reduced?: boolean; ready: boolean; error?: string;
  select: (id: string, name: string) => void;
  retry: () => void; reset: () => void; finish: () => void;
};

function unfold(scene: HTMLElement, packet: HTMLElement, paper: HTMLElement, done: () => void) {
  const from = packet.getBoundingClientRect(), to = paper.getBoundingClientRect();
  const split = innerWidth < 768 ? mobilePaperSplit(paper,to) : 0;
  const width = paper.offsetWidth * (split ? 2 : 1);
  const height = Math.max(split, paper.offsetHeight - split);
  const startX = 2 * from.width / width, startY = 2 * from.height / height;
  const sheet = document.createElement('div');
  sheet.className = 'delivery-sheet';
  sheet.inert = true;
  sheet.setAttribute('aria-hidden','true');
  sheet.style.cssText = `width:${width}px;height:${height}px;--fold-paper-width:${width}px;--fold-paper-height:${height}px`;
  const panels = buildFoldPanels(sheet, (row,col) => {
    const copy = paper.cloneNode(true) as HTMLElement;
    copy.removeAttribute('id');
    copy.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
    copy.style.cssText = `position:absolute;left:${split ? 0 : -col*width/2}px;top:${-row*height/2-col*split}px;width:${paper.offsetWidth}px!important;transform:none;visibility:visible`;
    return copy;
  });
  const cover = packet.cloneNode(true) as HTMLElement;
  cover.style.fontSize = getComputedStyle(packet).fontSize;
  cover.style.width = from.width+'px';
  cover.style.transform = `scale(${1/startX},${1/startY})`;
  panels.reverse.append(cover);
  scene.append(sheet);
  scene.classList.add('opening');
  const pose = (x:number,y:number,s:number,sy=s) => `translate(${x}px,${y}px) scale(${s},${sy})`;
  const scale = Math.min(1,(innerWidth-32)/width, (innerHeight-100)/height);
  const center = (cols:number,rows:number) => pose((innerWidth-cols*width*scale/2)/2,(innerHeight-rows*height*scale/2)/2,scale);
  const key = (offset:number,transform:string) => ({offset,transform,easing:'ease-in-out'});
  const play = (node:HTMLElement,frames:Keyframe[]) => node.animate(frames,{duration:1180,fill:'both'});
  const travel = play(sheet,[key(0,pose(from.left,from.top,startX,startY)),key(.26,center(1,1)),
    key(.51,center(1,2)),key(.77,center(2,2)),key(1,pose(to.left,to.top,to.width/paper.offsetWidth))]);
  play(panels.lower,[key(0,'rotateX(180deg)'),key(.26,'rotateX(180deg)'),key(.51,'rotateX(0deg)'),key(1,'rotateX(0deg)')]);
  for(const right of panels.right) play(right,[key(0,'rotateY(-180deg)'),key(.51,'rotateY(-180deg)'),key(.77,'rotateY(0deg)'),key(1,'rotateY(0deg)')]);
  if (split) for (const right of panels.right) {
    play(right,[{opacity:1,offset:.78},{opacity:0,offset:1}]);
  }
  travel.onfinish = done;
  return () => { travel.onfinish=null; sheet.remove(); scene.classList.remove('opening'); };
}

export function Delivery({name,reduced,ready,error,select,retry,reset,finish}:Props) {
  const scene = useRef<HTMLElement>(null), packet = useRef<HTMLDivElement>(null);
  const [lifted,setLifted] = useState(false);
  const pending = !!name && !error;
  const complete = useRef(finish);
  useLayoutEffect(()=>{complete.current=finish;});
  useEffect(()=>{
    const viewport = window.visualViewport;
    const fit = () => {
      if (!viewport || !scene.current) return;
      scene.current.style.setProperty('--visible-height',viewport.height+'px');
      if (scene.current.contains(document.activeElement)) document.activeElement?.scrollIntoView({block:'center'});
    };
    fit();
    viewport?.addEventListener('resize',fit);
    return ()=>viewport?.removeEventListener('resize',fit);
  },[]);
  useLayoutEffect(()=>{
    if (!pending) return;
    window.scrollTo(0,0);
    if (reduced || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const lift = packet.current!.animate([{transform:'translateY(0)'},{transform:'translateY(-69%)'}],
      {delay:220,duration:430,easing:'cubic-bezier(.4,0,.2,1)',fill:'both'});
    lift.onfinish=()=>setLifted(true);
    return ()=>{lift.onfinish=null;lift.cancel();setLifted(false);};
  },[pending,reduced]);
  useLayoutEffect(()=>{
    if (!ready) return;
    const paper=document.getElementById('newspaper');
    const done=()=>{complete.current();paper?.focus({preventScroll:true});};
    if (!paper || reduced || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const frame=requestAnimationFrame(()=>{complete.current();document.getElementById("newspaper")?.focus({preventScroll:true});});
      return ()=>cancelAnimationFrame(frame);
    }
    if (!lifted) return;
    const cleanup=unfold(scene.current!,packet.current!,paper,done);
    window.addEventListener('resize',done);
    return ()=>{cleanup();window.removeEventListener('resize',done);};
  },[ready,lifted,reduced]);
  return <main id="location-heading" data-reduced={reduced} ref={scene} className={'delivery'+(pending?' pending':'')} aria-label="日刊投递">
    <div className="delivery-stage">
      <div className="mailbox" aria-hidden="true">
        <div ref={packet} className="delivery-packet">逐光日刊</div>
        <div className="mailbox-front"/>
      </div>
      <div className="delivery-slip">
        {!name ? <LocationPicker onSelect={select}/> : <>
          <h2>日刊投递登记单</h2><div className="delivery-name">投递地点　{name}</div>
          {error ? <section role="alert"><p>{error}</p><button onClick={retry}>重新读取</button><button onClick={reset}>改选地点</button></section>
            : <><strong className="delivery-stamp">已登记</strong><p role="status">正在取报…</p></>}
        </>}
      </div>
    </div>
  </main>;
}
