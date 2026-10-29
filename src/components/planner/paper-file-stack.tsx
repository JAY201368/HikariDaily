"use client";
import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { bindPaperGestures } from './paper-wheel';
export function mergePaperFiles<T extends {id:string}>(old:T[], next:T[]) { return [...new Map([...old,...next].map(item=>[item.id,item])).values()]; }
/** Browse independently; opening a file is always an explicit action. */
export function PaperFileStack<T extends {id:string}>({items,label,resetKey,currentId,render,onOpen,onMore,more,busy,error}: {items:T[];label:string;resetKey:string;currentId?:string;render:(item:T)=>ReactNode;onOpen:(item:T)=>void;onMore:()=>void;more:boolean;busy?:boolean;error?:string}) {
  const [positions,setPositions]=useState<Record<string,number>>({}), ref=useRef<HTMLDivElement>(null), pendingAdvance=useRef(false);
  const index=Math.min(typeof positions[resetKey]==='number'?positions[resetKey]:0,Math.max(0,items.length-1));
  const select=useCallback((next:number)=>setPositions(old=>({...old,[resetKey]:next})),[resetKey]);
  const move=useCallback((delta:number)=>{const target=index+delta;if(target<0)return false;if(target>=items.length){if(more){pendingAdvance.current=true;if(!busy)onMore();return true;}return false;}select(target);if(target>=items.length-3&&more&&!busy)onMore();return true;},[index,items.length,more,busy,onMore,select]);
  const latestMove=useRef(move),previous=useRef({key:resetKey,length:items.length});
  useLayoutEffect(()=>{latestMove.current=move;},[move]);
  useLayoutEffect(()=>{if(previous.current.key!==resetKey)pendingAdvance.current=false;else if(pendingAdvance.current&&items.length>previous.current.length){select(previous.current.length);pendingAdvance.current=false;}previous.current={key:resetKey,length:items.length};},[resetKey,items.length,select]);
  useLayoutEffect(()=>{const node=ref.current;if(node)return bindPaperGestures(node,delta=>latestMove.current(delta),true);},[]);
  return <div ref={ref} className="planner-file-stack" role="group" aria-label={label} tabIndex={0} data-file-position={items.length?index+1:0} data-file-count={items.length} onKeyDown={event=>{if(event.target===event.currentTarget&&event.key==='Enter'&&items[index]){event.preventDefault();onOpen(items[index]);}}}>
    <div className="planner-cover-flow">
      {items.length ? items.slice(Math.max(0,index-2),index+3).map(item=>{const offset=items.indexOf(item)-index;return <button key={item.id} className={`planner-file-top ${offset===0?'is-active':''} ${item.id===currentId?'is-current':''}`} style={{'--file-offset':offset,'--file-distance':Math.abs(offset),zIndex:3-Math.abs(offset)} as CSSProperties} tabIndex={offset===0?0:-1} aria-hidden={offset!==0||undefined} onClick={()=>offset===0?onOpen(item):move(offset)}>{render(item)}</button>;}) : <p className="planner-file-empty">{error?'档案暂不可读':busy?'正在整理档案…':`还没有${label.replace('目录','')}`}</p>}
    </div>
    <div className="planner-file-position" aria-live="polite"><small>{items.length?`${index+1} / ${items.length}${more?'＋':''}`:'空档案'}</small></div>
    {busy&&<small role="status">正在续取档案…</small>}{error&&<p role="alert">{error}<button onClick={onMore}>重试读取档案</button></p>}
  </div>;
}
