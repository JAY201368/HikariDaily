/**
 * 文件作用：挂载日刊阅读区，接管整页导航的服务端版面，更新时恢复阅读状态。
 *
 * 模块调用关系：
 * - 上游调用方：daily-journal/index.tsx 在选址时与简报并行加载本模块。
 * - 下游依赖：adapter 提供交互版与无脚本全文，runtime 管理原生交互和快照。
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { ReadableJournal } from '../../shared/journal-read';
import type { Genre } from '../../domain/types';
import { shanghaiIso } from '../../domain/time';
import type { BriefingController } from '../briefing-client/controller';
import { genres, interactivePageHtml, pageHtml } from './adapter';
import { mountJournalRuntime, type ObjectSnapshot } from './runtime';

export type JournalReadingContext = { key: string; readingMode: boolean; objects: ObjectSnapshot | null } | null;
export default function JournalSheet({journal,controller,hour,genre,readingContext,onReady}:{
 onReady?: (place: string) => void;
 journal: ReadableJournal; readingContext: RefObject<JournalReadingContext>;
 controller: BriefingController; hour: number | null; genre: Genre;
}) {
 const initialHour=hour??Number(shanghaiIso(journal.projectedAt).slice(11,13));
 // The browser adopts the server's parsed tree. Only a client navigation,
 // snapshot replacement or StrictMode remount needs to build fresh markup.
 const [initialHtml]=useState(()=>typeof window === 'undefined' ? pageHtml(journal) : '');
 const mounted=useRef(false);
 const host=useRef<HTMLDivElement>(null);
 const actions=useRef<ReturnType<typeof mountJournalRuntime>|null>(null);
 const readingKey=`${journal.location.id}/${journal.localDate}`;
 // The journal runtime owns the authored subtree. React owns its single host.
 // Rebuild on a new journal snapshot; selection updates use the native controller only.
 const latest=useRef({initialHour,genre});
 useLayoutEffect(()=>{latest.current={initialHour,genre};},[initialHour,genre]);
 useLayoutEffect(()=>{
  const node=host.current!;
  if(mounted.current || !node.firstElementChild) node.innerHTML=interactivePageHtml(journal);
  mounted.current=true;
  const saved=readingContext.current?.key===readingKey?readingContext.current:null;
  const runtime=mountJournalRuntime(journal,latest.current.initialHour,genres.indexOf(latest.current.genre),h=>controller.selectHour(h),g=>controller.selectGenre(genres[g]),readingContext.current?.readingMode??null);
  actions.current=runtime;
  if(saved?.objects)runtime.restore(saved.objects);
  return ()=>{readingContext.current={key:readingKey,readingMode:runtime.isStatic(),objects:runtime.snapshot()};runtime.destroy();actions.current=null;};
 },[controller,journal,readingContext,readingKey]);
 useEffect(()=>{onReady?.(journal.location.id);},[journal.location.id,onReady]);
 useEffect(()=>{if(hour!==null)actions.current?.selectHour(hour);},[hour]);
 useEffect(()=>{actions.current?.selectGenre(genres.indexOf(genre));},[genre]);
 return <div ref={host} data-frontend="journal" data-journal-edition={journal.edition?.id} data-journal-status={journal.status} data-journal-projected-at={journal.projectedAt} suppressHydrationWarning dangerouslySetInnerHTML={{__html:initialHtml}} />;
}
