"use client";
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { bindPaperGestures } from './paper-wheel';
export function mergePaperFiles<T extends {id:string}>(old:T[], next:T[]) { return [...new Map([...old,...next].map(item=>[item.id,item])).values()]; }
/** The stack cursor browses files; only the native top-file button opens one. */
export function PaperFileStack<T extends {id:string}>({items,label,resetKey,currentId,render,onOpen,onMore,more,busy,error}: {items:T[];label:string;resetKey:string;currentId?:string;render:(item:T)=>ReactNode;onOpen:(item:T)=>void;onMore:()=>void;more:boolean;busy?:boolean;error?:string}) {
  const [position,setPosition]=useState({key:resetKey,index:0}), ref=useRef<HTMLDivElement>(null);
  const index=Math.min(position.key===resetKey?position.index:0,Math.max(0,items.length-1));
  const move=useCallback((delta:number)=>{const target=index+delta;if(target<0)return false;if(target>=items.length){if(more&&!busy)onMore();return false;}setPosition({key:resetKey,index:target});if(target>=items.length-3&&more&&!busy)onMore();return true;},[index,items.length,more,busy,onMore,resetKey]);
  const latestMove=useRef(move);
  useLayoutEffect(()=>{latestMove.current=move;},[move]);
  useLayoutEffect(()=>{const node=ref.current;if(node)return bindPaperGestures(node,delta=>latestMove.current(delta));},[]);
  const active=items[index];
  return <div ref={ref} className="planner-file-stack" role="group" aria-label={label} tabIndex={0} data-file-position={index+1} data-file-count={items.length}>
    <div className="planner-file-layers" aria-hidden="true"><i/><i/><i/></div>
    {active ? <button className={`planner-file-top ${active.id===currentId?'is-current':''}`} onClick={()=>onOpen(active)}>{render(active)}</button> : <p className="planner-file-empty">{error?'档案暂不可读':busy?'正在整理档案…':`还没有${label.replace('目录','')}`}</p>}
    <div className="planner-file-position"><small>{active?`${index+1} / ${items.length}${more?'＋':''}`:'空档案'}</small><input type="range" aria-label={`浏览${label}`} min={0} max={Math.max(0,items.length-1)} value={index} disabled={!items.length} onChange={e=>{const next=Number(e.target.value);setPosition({key:resetKey,index:next});if(next>=items.length-3&&more&&!busy)onMore();}}/></div>
    {busy&&<small role="status">正在续取档案…</small>}{error&&<p role="alert">{error}<button onClick={onMore}>重试读取档案</button></p>}
  </div>;
}
