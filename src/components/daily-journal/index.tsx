"use client";
/**
 * 文件作用：承接首页日刊快照，在登记、投递和阅读之间切换，并在快照重建时恢复阅读状态。
 *
 * 模块调用关系：
 * - 上游调用方：app/page.tsx 挂载 BriefingClient。
 * - 下游依赖：briefing-client/controller 管理选址和刷新，adapter 与 runtime 生成并驱动阅读区，delivery 承接投递，account 与 shooting-planner 提供账户和计划本入口。
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { isReadableJournal, type JournalReadResult, type ReadableJournal } from '../../shared/journal-read';
import type { Genre } from '../../domain/types';
import { shanghaiIso } from '../../domain/time';
import { BriefingController, MEMORY_KEY } from '../briefing-client/controller';
import { genres, genreNames, pageHtml, fixture } from './adapter';
import { mountJournalRuntime, type ObjectSnapshot } from './runtime';
import { Delivery } from './delivery/delivery';
import { WorkspaceAccountProvider, WorkspaceAccountButton } from '../account/account';
import '../account/account.css';
import './interactions/desk-light.css';
import './interactions/instruments-motion.css';
import './interactions/paper-print.css';
import { ShootingPlanner } from '../shooting-planner';
import { editionSlotLabel, scheduledEditionSlot } from '../../shared/journal-schedule';

type JournalReadingContext = { key: string; readingMode: boolean; objects: ObjectSnapshot | null } | null;
function JournalSheet({journal,controller,hour,genre,readingContext}:{
 journal: ReadableJournal; readingContext: RefObject<JournalReadingContext>;
 controller: BriefingController; hour: number | null; genre: Genre;
}) {
 const initialHour=hour??Number(shanghaiIso(journal.projectedAt).slice(11,13));
 const html=useMemo(()=>pageHtml(journal),[journal]);
 const [initialHtml]=useState(html);
 const host=useRef<HTMLDivElement>(null);
 const actions=useRef<ReturnType<typeof mountJournalRuntime>|null>(null);
 const readingKey=`${journal.location.id}/${journal.localDate}`;
 // The journal runtime owns the authored subtree. React owns its single host.
 // Rebuild on a new journal snapshot; selection updates use the native controller only.
 const latest=useRef({initialHour,genre});
 useLayoutEffect(()=>{latest.current={initialHour,genre};},[initialHour,genre]);
 useLayoutEffect(()=>{
  const node=host.current!;
  node.innerHTML=html;
  const saved=readingContext.current?.key===readingKey?readingContext.current:null;
  const runtime=mountJournalRuntime(journal,latest.current.initialHour,genres.indexOf(latest.current.genre),h=>controller.selectHour(h),g=>controller.selectGenre(genres[g]),readingContext.current?.readingMode??null);
  actions.current=runtime;
  if(saved?.objects)runtime.restore(saved.objects);
  return ()=>{readingContext.current={key:readingKey,readingMode:runtime.isStatic(),objects:runtime.snapshot()};runtime.destroy();actions.current=null;};
 },[controller,html,journal,readingContext,readingKey]);
 useEffect(()=>{if(hour!==null)actions.current?.selectHour(hour);},[hour]);
 useEffect(()=>{actions.current?.selectGenre(genres.indexOf(genre));},[genre]);
 return <div ref={host} data-frontend="journal" data-journal-edition={journal.edition?.id} data-journal-status={journal.status} data-journal-projected-at={journal.projectedAt} dangerouslySetInnerHTML={{__html:initialHtml}} />;
}
function subscribePortrait(notify: () => void) {
 const query = matchMedia('(max-width: 767px)');
 query.addEventListener('change', notify);
 return () => query.removeEventListener('change', notify);
}
function BriefingContent({initialPlace,initialGenre,initialResult,initialVisitRegistered=false}:{initialPlace:string|null;initialGenre:Genre;initialResult:JournalReadResult|null;initialVisitRegistered?:boolean}) {
 const [controller]=useState(()=>new BriefingController({place:initialPlace,genre:initialGenre,result:initialResult,visitRegistered:initialVisitRegistered}));
 const state=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot);
 const readingContext=useRef<JournalReadingContext>(null);
 const [order,setOrder]=useState<{id:string;name:string;reduced:boolean}|null>(null);
 const [returning,setReturning]=useState(false);
 const delivery=returning || state.place===null || order?.id===state.place;
 function returnToDelivery() {
  if (state.place===null) {
   document.getElementById('delivery-query')?.focus();
   return;
  }
  if (!delivery && state.result?.journal?.weather && !document.body.classList.contains('static')
      && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
   setReturning(true);
   return;
  }
  showRegistration();
 }
 function showRegistration() {
  setReturning(false);
  setOrder(null);
  controller.selectPlace(null);
  window.scrollTo(0,0);
 }
 const current=state.result?.journal;
 const journal=isReadableJournal(current) && !(delivery && state.result?.error) ? current : null;

 useEffect(()=>{
  const stop=controller.start({now:Date.now,fetch:window.fetch.bind(window),visible:()=>document.visibilityState==='visible',timer:(callback,ms)=>{const id=window.setTimeout(callback,ms);return()=>window.clearTimeout(id);},readUrl:()=>window.location.href,writeUrl:({place,genre},replace)=>{const url=new URL(window.location.href);if(place===null)url.searchParams.delete('place');else url.searchParams.set('place',place);url.searchParams.set('genre',genre);window.history[replace?'replaceState':'pushState'](null,'',url);},readMemory:()=>window.localStorage.getItem(MEMORY_KEY),writeMemory:v=>window.localStorage.setItem(MEMORY_KEY,v)});
  const navigate=()=>{setReturning(false);setOrder(null);controller.navigate();};
  const visible=()=>{controller.visibilityChanged();if(document.visibilityState==='visible')controller.focusChanged();};
  document.addEventListener('visibilitychange',visible);window.addEventListener('popstate',navigate);window.addEventListener('focus',controller.focusChanged);
  return()=>{document.removeEventListener('visibilitychange',visible);window.removeEventListener('popstate',navigate);window.removeEventListener('focus',controller.focusChanged);stop();};
 },[controller]);
 const mobile = useSyncExternalStore(subscribePortrait, () => matchMedia('(max-width: 767px)').matches, () => false);
 const refreshNotice = state.refreshFailed&&journal&&<div className="header-refresh-bar">
     <span className="briefing-notice" role="status">简报更新失败 · 显示北京时间 <time dateTime={journal.projectedAt}>{shanghaiIso(journal.projectedAt).slice(11,19)}</time> 的简报</span>
     <button type="button" className="text-button header-refresh" onClick={controller.retry} disabled={state.loading}>重新读取</button>
    </div>;
 return <>
  <a className="skip" href={journal?'#newspaper':'#location-heading'}>跳到日报内容</a>
  <header className="site-header daily-header">
   <a className="brand" href="#newspaper" data-nav="paper">逐光<span>HIKARI DAILY</span></a>
   <div className="fixture-label">{current?.localDate??'北京时间'}{journal&&fixture(journal)&&<b>人工合成演示</b>}</div>
   <button className="header-location" disabled={returning} onClick={returnToDelivery} aria-label="选择拍摄地点">{current?.location.name??'选择拍摄地点'} →</button>
   <div className="header-actions">
    {!mobile && refreshNotice}
    {journal&&<button id="motion-toggle" type="button" aria-pressed="false">减少动态</button>}
    <WorkspaceAccountButton />
   </div>
  </header>
  {mobile && refreshNotice}
  {delivery && <Delivery returning={returning} reduced={order?.reduced} name={order?.name} ready={!!journal} error={state.loading ? undefined : state.result?.error?.message}
    select={(id,name)=>{
     const previous=readingContext.current;
     if(previous) previous.objects=null;
     setOrder({id,name,reduced:previous?.readingMode??false});
     controller.selectPlace(id);
    }}
    retry={controller.retry} reset={returnToDelivery} finish={returning ? showRegistration : ()=>setOrder(null)} />}
  {!delivery&&state.loading&&!journal&&<p className="empty-state" role="status">正在加载所选地点当天简报…</p>}
  {state.visitError&&<p className="empty-state" role="status">{state.visitError}<button type="button" className="text-button" onClick={controller.retry} disabled={state.loading}>重试登记</button></p>}
  {!delivery&&state.result?.error&&<section className="empty-state" role="alert"><h2>简报暂不可用</h2><p>{state.result.error.message}</p><p>错误代码：{state.result.error.code}</p><button type="button" className="text-button" onClick={controller.retry} disabled={state.loading}>重新读取</button><button className="text-button" onClick={returnToDelivery}>返回地点入口</button></section>}
  {journal&&<><p className="sr-only" aria-live="polite">当前题材：{genreNames[state.genre]}。{fixture(journal)?'演示数据：人工合成，非真实预报或观测。':''}</p>
   <aside className="sr-only" aria-label="共享日刊状态"><span role="status">
    {journal.status === 'preparing'
     ? (scheduledEditionSlot(journal.projectedAt) === null ? '正在准备当地天气数据。'
      : journal.latest ? '当地天气已就绪，日刊正在准备。' : '正在准备当地天气与首期日刊。')
     : journal.status === 'updating' ? '正在更新日刊，当前展示天气与摄影数据版。'
      : journal.edition ? `${editionSlotLabel(journal.edition.slot)} · 内容生成 ${shanghaiIso(journal.contentGeneratedAt!).slice(11,16)}`
       : '当前展示天气与摄影数据版。'}
    {journal.backgroundUpdating?' · 后台正在检查或更新':''}
    {journal.weatherCheckedAt?` · 天气检查 ${shanghaiIso(journal.weatherCheckedAt).slice(11,16)}`:''}
   </span></aside>
   <JournalSheet journal={journal} readingContext={readingContext} controller={controller} hour={state.selectedHour} genre={state.genre} /></>}
  <ShootingPlanner journal={journal} hour={state.selectedHour} genre={state.genre} />
 </>;
}

export function BriefingClient(props: Parameters<typeof BriefingContent>[0]) { return <WorkspaceAccountProvider><BriefingContent {...props} /></WorkspaceAccountProvider>; }
