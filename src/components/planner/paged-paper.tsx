"use client";
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode, type CSSProperties } from "react";
import { pageAt, pageCount, spreadStart } from "./pagination";
type Reading = { page: number; count: number; visible: number; turn: (delta: number) => void; go: (target: string | Element) => void };
const Pages = createContext<Reading | null>(null);
export function usePaperPages() { return useContext(Pages); }
export function turnToPaperAnchor(node: Element | null) { node?.dispatchEvent(new CustomEvent("paper:anchor", { bubbles: true, detail: node })); }
function textRect(node: Element, offset: number) {
  const walker=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);let text=walker.nextNode();
  while(text){const length=text.textContent?.length||0;if(offset<length){const range=document.createRange();range.setStart(text,offset);range.setEnd(text,offset+1);return range.getClientRects()[0];}offset-=length;text=walker.nextNode();}
  return null;
}
function columnTextOffset(node: Element, left: number) {
  let low=0,high=node.textContent?.length||0;
  while(low<high){const middle=Math.floor((low+high)/2),rect=textRect(node,middle);if(rect&&rect.left<left-1)low=middle+1;else high=middle;}
  return low;
}
function columnLeft(viewport: HTMLElement, rect: DOMRect) {
  const frame=viewport.getBoundingClientRect(),scale=frame.width/viewport.clientWidth||1;
  return (rect.left-frame.left)/scale+viewport.scrollLeft;
}

/** CSS fragments the continuously mounted semantic stream; only the reading window moves. */
export function PagedPaper({ children, axis = "horizontal", label, resetKey }: { children: ReactNode; axis?: "horizontal" | "vertical"; label: string; resetKey?: string }) {
  const viewport = useRef<HTMLDivElement>(null), flow = useRef<HTMLDivElement>(null), remembered = useRef<{ node: Element; offset: number } | null>(null);
  const followCaret=useRef(false);
  const geometry = useRef({ width: 1, gap: 44, visible: 1, count: 1, page: 0 });
  const [reading, setReading] = useState({ page: 0, count: 1, visible: 1 });
  const goPage = useCallback((page: number) => {
    const g = geometry.current, start = spreadStart(page, g.count, g.visible); g.page = start;
    if (viewport.current) { viewport.current.scrollLeft = start * (g.width + g.gap); viewport.current.scrollTop = 0; }
    setReading(old => old.page === start && old.count === g.count && old.visible === g.visible ? old : { page: start, count: g.count, visible: g.visible });
  }, []);
  const go = useCallback((target: string | Element) => {
    const node = typeof target === "string" ? flow.current?.querySelector(target) : target;
    if (!node || !viewport.current) return;
    followCaret.current=false;
    const rect = node.getClientRects()[0]; if (!rect) return;
    const left = columnLeft(viewport.current,rect);
    remembered.current = { node, offset: 0 }; goPage(pageAt(left+geometry.current.gap/2, geometry.current.width, geometry.current.gap));
  }, [goPage]);
  useLayoutEffect(() => {
    const v = viewport.current, f = flow.current; if (!v || !f) return;
    let frame = 0;
    const measure = () => {
      if (!v.clientWidth || !v.clientHeight) return;
      const visible = axis === "vertical" || matchMedia("(max-width: 700px)").matches ? 1 : 2, gap = visible === 2 ? Math.max(52, v.clientWidth * .12) : 32;
      const width = (v.clientWidth - gap * (visible - 1)) / visible;
      if (f.style.columnWidth !== `${width}px`) f.style.columnWidth = `${width}px`;
      if (f.style.columnGap !== `${gap}px`) f.style.columnGap = `${gap}px`;
      if (f.style.height !== `${v.clientHeight}px`) f.style.height = `${v.clientHeight}px`;
      if (f.style.width !== `${v.clientWidth}px`) f.style.width = `${v.clientWidth}px`;
      v.style.setProperty("--paper-height", `${v.clientHeight}px`);
      geometry.current = { ...geometry.current, width, gap, visible, count: pageCount(f.scrollWidth, width, gap) };
      const selection = window.getSelection();
      const caret = selection?.rangeCount && f.contains(selection.focusNode) ? selection.getRangeAt(0).cloneRange() : null;
      if (followCaret.current && caret && document.activeElement?.matches("[contenteditable=plaintext-only]")) {
        caret.collapse(false); const rect = caret.getClientRects()[0];
        if (rect) { goPage(pageAt(columnLeft(v,rect), width, gap)); return; }
      }
      if (remembered.current?.node.isConnected && f.contains(remembered.current.node)) {
        const {node,offset}=remembered.current,rect=textRect(node,offset)||node.getClientRects()[0];
        if(rect)goPage(pageAt(columnLeft(v,rect)+gap/2,width,gap));else goPage(geometry.current.page);
      }
      else goPage(geometry.current.page);
    };
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
    const resize = new ResizeObserver(schedule); resize.observe(v);
    const mutation = new MutationObserver(schedule); mutation.observe(f, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["open", "hidden", "src", "style"] });
    const anchor = (event: Event) => go((event as CustomEvent<Element>).detail);
    const focus = (event: FocusEvent) => {
      if (!(event.target instanceof Element)) return;
      if(event.target.matches('[contenteditable=plaintext-only]')) {followCaret.current=true;schedule();return;}
      const frame=v.getBoundingClientRect(),rect=event.target.getBoundingClientRect();
      // Pointer focus on an already visible ink action must not move it between down/up.
      if(rect.left>=frame.left-3&&rect.right<=frame.right+3&&rect.top>=frame.top-3&&rect.bottom<=frame.bottom+3)remembered.current={node:event.target,offset:0};
      else go(event.target);
    };
    const caret = () => { if (document.activeElement && f.contains(document.activeElement) && document.activeElement.matches('[contenteditable=plaintext-only]')) {followCaret.current=true;schedule();} };
    const input=()=>{followCaret.current=true;schedule();};
    f.addEventListener("paper:anchor", anchor); f.addEventListener("focusin", focus); f.addEventListener("load", schedule, true);
    document.addEventListener('selectionchange',caret);
    f.addEventListener('input',input);
    document.fonts?.ready.then(schedule); measure();
    return () => { cancelAnimationFrame(frame); resize.disconnect(); mutation.disconnect(); f.removeEventListener("paper:anchor", anchor); f.removeEventListener("focusin", focus); f.removeEventListener("load", schedule, true); document.removeEventListener('selectionchange',caret);f.removeEventListener('input',input); };
  }, [axis, go, goPage]);
  useLayoutEffect(() => { remembered.current = null; goPage(0); }, [resetKey, goPage]);
  function turn(delta: number) {
    followCaret.current=false;remembered.current = null; goPage(geometry.current.page + delta * geometry.current.visible);
    const f = flow.current, v = viewport.current; if (!f || !v) return;
    if(!matchMedia('(prefers-reduced-motion:reduce)').matches)v.animate([{opacity:.45,transform:axis==='vertical'?`translateY(${delta*14}px)`:`translateX(${delta*14}px)`},{opacity:1,transform:'none'}],{duration:180,easing:'ease-out'});
    const boundary = v.getBoundingClientRect().left;
    const first = Array.from(f.querySelectorAll(".planner-paper-writing, p, h2, h3, summary, [data-page-anchor]")).find(n => Array.from(n.getClientRects()).some(r => r.left >= boundary - 1 && r.left < boundary + geometry.current.width));
    if (first) remembered.current = { node: first, offset: columnTextOffset(first,boundary) };
  }
  return <Pages.Provider value={{ ...reading, turn, go }}><div className={`planner-paged-paper ${axis}`} aria-label={label} data-page={reading.page + 1} data-pages={reading.count} data-visible-pages={reading.visible} style={{ "--visible-pages": reading.visible } as CSSProperties}>
    <div ref={viewport} className="planner-page-window" onScroll={e => { if (e.currentTarget.scrollTop) e.currentTarget.scrollTop = 0; }}><div ref={flow} className="planner-page-flow">{children}</div></div>
    <nav className="planner-page-turns" aria-label={`${label}翻页`}><button aria-label={`${label === "拍纸本对话" ? "拍纸本" : label}上一页`} disabled={reading.page === 0} onClick={() => turn(-1)}>{axis === "vertical" ? "↑" : "←"}</button><output aria-live="polite">{reading.page + 1}{reading.visible === 2 && reading.page + 1 < reading.count ? `–${Math.min(reading.count, reading.page + 2)}` : ""} / {reading.count}</output><button aria-label={`${label === "拍纸本对话" ? "拍纸本" : label}下一页`} disabled={reading.page + reading.visible >= reading.count} onClick={() => turn(1)}>{axis === "vertical" ? "↓" : "→"}</button></nav>
  </div></Pages.Provider>;
}
