"use client";
/**
 * 文件作用：渲染地点登记和投递场景，协调选址、取刊、退回、错误重试及折页动画。
 *
 * 模块调用关系：
 * - 上游调用方：daily-journal/index.tsx 在登记、投递或退回状态下挂载。
 * - 下游依赖：location-picker 搜索并选中地点，interactions/paper-fold 构造折页面板，delivery.css 提供场景样式。
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { LocationPicker } from './location-picker';
import { buildFoldPanels } from '../interactions/paper-fold';
import './delivery.css';

type Props = {
  name?: string; returning: boolean; reduced?: boolean; ready: boolean; error?: string;
  select: (id: string, name: string) => void;
  retry: () => void; reset: () => void; finish: () => void;
};

function animateFolds(scene: HTMLElement, packet: HTMLElement, paper: HTMLElement, done: () => void, returning = false) {
  const from = packet.getBoundingClientRect(), to = paper.getBoundingClientRect();
  const mobile = document.body.classList.contains('mobile-portrait');
  const width = mobile ? to.width : paper.offsetWidth;
  const height = mobile ? to.height : paper.offsetHeight;
  const startX = 2 * from.width / width, startY = 2 * from.height / height;
  const sheet = document.createElement('div');
  sheet.className = 'delivery-sheet';
  sheet.inert = true;
  sheet.setAttribute('aria-hidden','true');
  sheet.style.cssText = `width:${width}px;height:${height}px;--fold-paper-width:${width}px;--fold-paper-height:${height}px`;
  const panels = buildFoldPanels(sheet, (row,col) => {
    const copy = paper.cloneNode(true) as HTMLElement;
    if (mobile) copy.classList.add('mobile-fold-copy');
    copy.removeAttribute('id');
    copy.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
    copy.style.cssText = `position:absolute;left:${-col*width/2}px;top:${-row*height/2}px;width:${width}px!important;transform:none;visibility:visible`;
    return copy;
  });
  const cover = packet.cloneNode(true) as HTMLElement;
  cover.style.visibility='visible';
  cover.style.fontSize = getComputedStyle(packet).fontSize;
  cover.style.width = from.width+'px';
  cover.style.transform = `scale(${1/startX},${1/startY})`;
  panels.reverse.append(cover);
  scene.append(sheet);
  if (!returning) scene.classList.add('opening');
  const pose = (x:number,y:number,s:number,sy=s) => `translate(${x}px,${y}px) scale(${s},${sy})`;
  const scale = Math.min(1,(innerWidth-32)/width, (innerHeight-100)/height);
  const center = (cols:number,rows:number) => pose((innerWidth-cols*width*scale/2)/2,(innerHeight-rows*height*scale/2)/2,scale);
  const key = (offset:number,transform:string) => ({offset,transform,easing:'ease-in-out'});
  const play = (node:HTMLElement,frames:Keyframe[]) => node.animate(frames,{duration:1180,fill:'both',direction:returning ? 'reverse' : 'normal'});
  const travel = play(sheet,[key(0,pose(from.left,from.top,startX,startY)),key(.26,center(1,1)),
    key(.51,center(1,2)),key(.77,center(2,2)),key(1,pose(to.left,to.top,to.width/width))]);
  play(panels.lower,[key(0,'rotateX(180deg)'),key(.26,'rotateX(180deg)'),key(.51,'rotateX(0deg)'),key(1,'rotateX(0deg)')]);
  for(const right of panels.right) play(right,[key(0,'rotateY(-180deg)'),key(.51,'rotateY(-180deg)'),key(.77,'rotateY(0deg)'),key(1,'rotateY(0deg)')]);
  travel.onfinish = done;
  return () => { travel.onfinish=null; sheet.remove(); scene.classList.remove('opening'); };
}

function returnPaper(scene: HTMLElement, packet: HTMLElement, paper: HTMLElement, done: () => void) {
  const stage = scene.querySelector<HTMLElement>('.delivery-stage')!;
  const box = scene.querySelector<HTMLElement>('.mailbox')!;
  const inBag = !paper.offsetWidth || getComputedStyle(paper).visibility === 'hidden';
  const travelTime = inBag ? 640 : 1180;
  const reveal = stage.animate([{opacity:0},{opacity:1}], {
    delay:travelTime * .48, duration:travelTime * .47, fill:'both', easing:'ease-in-out'
  });
  // Measure the raised packet in the real slot, then hand it back to the
  // mailbox stacking context before it crosses the front lip.
  const settle = {duration:430, fill:'both', easing:'ease-in-out'} as const;
  const boxMotion = box.animate([{transform:'translateY(18%)'},{transform:'none'}],settle);
  const drop = packet.animate([{transform:'translateY(-69%)'},{transform:'none'}],settle);
  for (const motion of [boxMotion,drop]) { motion.pause(); motion.currentTime=0; }
  packet.style.visibility='hidden';
  const insert = () => {
    clearTravel();
    packet.style.visibility='';
    boxMotion.play();
    drop.play();
    box.classList.add('flag-lowering');
  };
  drop.onfinish=done;
  let clearTravel: () => void;
  if (inBag) {
    const pocket = document.querySelector<HTMLElement>(paper.offsetWidth ? '#folding .lower-back' : '.mobile-folded-paper');
    const origin = pocket?.getBoundingClientRect();
    const target = packet.getBoundingClientRect();
    const copy = packet.cloneNode(true) as HTMLElement;
    copy.style.cssText = `position:fixed;left:${target.left}px;top:${target.top}px;width:${target.width}px;font-size:${getComputedStyle(packet).fontSize}`;
    scene.append(copy);
    const x = origin?.width ? origin.left : innerWidth*.35;
    const y = origin?.width ? origin.top : innerHeight*.5;
    const scale = origin?.width ? origin.width/target.width : .45;
    const move = copy.animate([{transform:`translate(${x-target.left}px,${y-target.top}px) scale(${scale})`},
      {transform:'none'}],{duration:travelTime,easing:'ease-in-out',fill:'both'});
    move.onfinish=insert;
    clearTravel=()=>{move.onfinish=null;copy.remove();};
  } else {
    clearTravel=animateFolds(scene,packet,paper,insert,true);
  }
  return ()=>{
    clearTravel();
    drop.onfinish=null;
    for (const motion of [drop,boxMotion,reveal]) motion.cancel();
    box.classList.remove('flag-lowering');
    packet.style.visibility='';
  };
}

export function Delivery({name,returning,reduced,ready,error,select,retry,reset,finish}:Props) {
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
    if (!returning) return;
    const done=()=>complete.current();
    const paper=document.getElementById('newspaper');
    if (!paper) {done();return;}
    const cleanup=returnPaper(scene.current!,packet.current!,paper,done);
    window.addEventListener('resize',done);
    return ()=>{cleanup();window.removeEventListener('resize',done);};
  },[returning]);
  useLayoutEffect(()=>{
    if (!ready || returning) return;
    const paper=document.getElementById('newspaper');
    const done=()=>{complete.current();paper?.focus({preventScroll:true});};
    if (!paper || reduced || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const frame=requestAnimationFrame(()=>{complete.current();document.getElementById("newspaper")?.focus({preventScroll:true});});
      return ()=>cancelAnimationFrame(frame);
    }
    if (!lifted) return;
    const cleanup=animateFolds(scene.current!,packet.current!,paper,done);
    window.addEventListener('resize',done);
    return ()=>{cleanup();window.removeEventListener('resize',done);};
  },[ready,lifted,reduced,returning]);
  return <main id="location-heading" data-reduced={reduced} ref={scene} className={'delivery'+(returning?' returning':pending?' pending':'')} aria-label="日刊投递">
    <div className="delivery-stage" inert={returning} aria-hidden={returning}>
      <div className="mailbox" aria-hidden="true">
        <div ref={packet} className="delivery-packet">逐光日刊</div>
        <div className="mailbox-front"/>
        <span className="mailbox-flag" aria-hidden="true"><span className="mailbox-flag-arm"/></span>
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
