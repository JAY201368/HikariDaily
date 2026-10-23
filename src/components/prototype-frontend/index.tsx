"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { BriefingResult } from '../../server/briefing-service';
import type { Briefing, Genre } from '../../domain/types';
import { shanghaiIso } from '../../domain/time';
import { BriefingController, MEMORY_KEY } from '../briefing-client/controller';
import { genres, genreNames, pageHtml, fixture, states } from './adapter';
import { mountPrototype } from './runtime';
import { LocationPicker } from './location-picker';

function PrototypeSheet({briefing,controller,hour,genre}:{briefing:Briefing;controller:BriefingController;hour:number|null;genre:Genre}) {
 const initialHour=hour??Number(shanghaiIso(briefing.generatedAt).slice(11,13));
 const html=useMemo(()=>pageHtml(briefing,Number(shanghaiIso(briefing.generatedAt).slice(11,13))),[briefing]);
 const host=useRef<HTMLDivElement>(null);
 const actions=useRef<ReturnType<typeof mountPrototype>|null>(null);
 const readingMode=useRef<boolean|null>(null);
 // The authored subtree belongs to the transplanted native controller. React owns its single host.
 // Rebuild on a whole Briefing replacement; selection updates use the native controller only.
 const latest=useRef({initialHour,genre});
 useLayoutEffect(()=>{latest.current={initialHour,genre};},[initialHour,genre]);
 useLayoutEffect(()=>{
  const node=host.current!;
  node.innerHTML=html;
  const runtime=mountPrototype(briefing,latest.current.initialHour,genres.indexOf(latest.current.genre),h=>controller.selectHour(h),g=>controller.selectGenre(genres[g]),readingMode.current);
  actions.current=runtime;
  return ()=>{readingMode.current=runtime.isStatic();runtime.destroy();actions.current=null;};
 },[briefing,controller,html]);
 useEffect(()=>{if(hour!==null)actions.current?.selectHour(hour);},[hour]);
 useEffect(()=>{actions.current?.selectGenre(genres.indexOf(genre));},[genre]);
 return <div ref={host} data-frontend="prototype" dangerouslySetInnerHTML={{__html:html}} />;
}
export function BriefingClient({initialPlace,initialGenre,initialResult}:{initialPlace:string|null;initialGenre:Genre;initialResult:BriefingResult|null}) {
 const [controller]=useState(()=>new BriefingController({place:initialPlace,genre:initialGenre,result:initialResult}));
 const state=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot);
 const picker=useRef<HTMLDialogElement>(null),locationButton=useRef<HTMLButtonElement>(null);
 const b=state.result?.data;
 useEffect(()=>{
  const stop=controller.start({now:Date.now,fetch:window.fetch.bind(window),visible:()=>document.visibilityState==='visible',timer:(callback,ms)=>{const id=window.setTimeout(callback,ms);return()=>window.clearTimeout(id);},readUrl:()=>window.location.href,writeUrl:({place,genre},replace)=>{const url=new URL(window.location.href);if(place===null)url.searchParams.delete('place');else url.searchParams.set('place',place);url.searchParams.set('genre',genre);window.history[replace?'replaceState':'pushState'](null,'',url);},readMemory:()=>window.localStorage.getItem(MEMORY_KEY),writeMemory:v=>window.localStorage.setItem(MEMORY_KEY,v)});
  const navigate=()=>controller.navigate();
  document.addEventListener('visibilitychange',controller.visibilityChanged);window.addEventListener('popstate',navigate);
  return()=>{document.removeEventListener('visibilitychange',controller.visibilityChanged);window.removeEventListener('popstate',navigate);stop();};
 },[controller]);
 return <>
  <a className="skip" href={b?'#newspaper':'#location-heading'}>跳到日报内容</a>
  <header className="site-header">
   <a className="brand" href="#newspaper" data-nav="paper">逐光<span>HIKARI DAILY</span></a>
   <div className="fixture-label">{b?.localDate??'北京时间'}<b>{b?(fixture(b)?'人工合成演示':states[b.state]):'先选拍摄地点'}</b></div>
   <button className="header-location" ref={locationButton} onClick={()=>picker.current?.showModal()} aria-label="选择拍摄地点">{b?.location.name??'选择拍摄地点'} ↗</button>
   {state.place!==null&&<button className="header-refresh" onClick={controller.retry} disabled={state.loading}>刷新 / 重试简报</button>}
   {b&&<nav aria-label="章节"><a href="#newspaper" data-nav="paper">01 日报</a><a href="#instruments" data-nav="bag">02 皮包</a><a href="#handbook" data-nav="book">03 手册</a><a href="#subscribe" data-nav="subscribe">04 订阅单</a></nav>}
   {b&&<button id="motion-toggle" type="button" aria-pressed="false">静态阅读</button>}
  </header>
  <dialog ref={picker} aria-labelledby="location-picker-heading" onClose={()=>locationButton.current?.focus({preventScroll:true})}>
   <div className="dialog-top"><span>逐光 · 拍摄地点</span><button aria-label="关闭地点选择" onClick={()=>picker.current?.close()}>×</button></div>
   <LocationPicker onSelect={id=>{controller.selectPlace(id);picker.current?.close();}} />
  </dialog>
  {state.loading&&<p className="empty-state" role="status">{b?'正在刷新；以下为上次完整简报，时间与来源以其标注为准。':'正在加载所选地点当天简报…'}</p>}
  {state.place===null&&<main className="empty-state"><h1 id="location-heading">尚未选择地点</h1><p>请选择中国大陆城市或区域后，阅读当天的 24 小时简报。</p><p>地点搜索使用行政上下文区分同名地点；区县查不到时请选择所属城市。</p><button className="ink-button" onClick={()=>picker.current?.showModal()}>搜索城市或区县 ↗</button></main>}
  {state.result?.error&&<section className="empty-state" role="alert"><h2>简报暂不可用</h2><p>{state.result.error.message}</p><p>错误代码：{state.result.error.code}</p><button className="text-button" onClick={()=>controller.selectPlace(null)}>返回地点入口</button></section>}
  {b&&<><p className="sr-only" aria-live="polite">当前题材：{genreNames[state.genre]}。{fixture(b)?'演示数据：人工合成，非真实预报或观测。':''}</p><PrototypeSheet briefing={b} controller={controller} hour={state.selectedHour} genre={state.genre} /></>}
 </>;
}
