"use client";
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode, type CSSProperties } from "react";
import { pageAt, pageCount, spreadStart } from "./pagination";
import { animatePaperLeaf } from "./paper-leaf";
import { bindPaperGestures } from "./paper-wheel";
import { chapterEdge, type MeasuredChapter, type PaperChapter } from "./paper-chapters";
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
export function PagedPaper({ children, axis = "horizontal", label, resetKey, singlePage = false, toolbar, chapters }: { toolbar?: ReactNode; children: ReactNode; axis?: "horizontal" | "vertical"; label: string; resetKey?: string; singlePage?: boolean; chapters?: readonly PaperChapter[] }) {
  const viewport = useRef<HTMLDivElement>(null), flow = useRef<HTMLDivElement>(null), remembered = useRef<{ node: Element; offset: number } | null>(null);
  const followCaret=useRef(false), stage=useRef<HTMLDivElement>(null), cancelTurn=useRef<(() => void) | null>(null);
  const cancel=useCallback(()=>{cancelTurn.current?.();cancelTurn.current=null;},[]);
  const geometry = useRef({ width: 1, gap: 44, visible: 1, count: 1, page: 0 });
  const [reading, setReading] = useState({ page: 0, count: 1, visible: 1 });
  const [chapterPages, setChapterPages] = useState<MeasuredChapter[]>([]);
  const goPage = useCallback((page: number) => {
    const g = geometry.current, start = spreadStart(page, g.count, g.visible); g.page = start;
    if (viewport.current) { viewport.current.scrollLeft = start * (g.width + g.gap); viewport.current.scrollTop = 0; }
    setReading(old => old.page === start && old.count === g.count && old.visible === g.visible ? old : { page: start, count: g.count, visible: g.visible });
  }, []);
  const go = useCallback((target: string | Element) => {
    const node = typeof target === "string" ? flow.current?.querySelector(target) : target;
    if (!node || !viewport.current) return;
    cancel(); followCaret.current=false;
    const rect = node.getClientRects()[0]; if (!rect) return;
    const left = columnLeft(viewport.current,rect);
    remembered.current = { node, offset: 0 }; goPage(pageAt(left+geometry.current.gap/2, geometry.current.width, geometry.current.gap));
  }, [goPage, cancel]);
  useLayoutEffect(()=>{const f=flow.current;if(!f)return;const anchor=(event:Event)=>go((event as CustomEvent<Element>).detail);f.addEventListener('paper:anchor',anchor);return()=>f.removeEventListener('paper:anchor',anchor);},[go]);
  useLayoutEffect(() => {
    const v = viewport.current, f = flow.current; if (!v || !f) return;
    let frame = 0;
    const measure = () => {
      if (!v.clientWidth || !v.clientHeight) return;
      const visible = singlePage || axis === "vertical" || matchMedia("(max-width: 700px)").matches ? 1 : 2, gap = visible === 2 ? Math.max(52, v.clientWidth * .12) : 32;
      const width = (v.clientWidth - gap * (visible - 1)) / visible;
      if(width!==geometry.current.width||gap!==geometry.current.gap||visible!==geometry.current.visible||f.style.height!==`${v.clientHeight}px`)cancel();
      if (f.style.columnWidth !== `${width}px`) f.style.columnWidth = `${width}px`;
      if (f.style.columnGap !== `${gap}px`) f.style.columnGap = `${gap}px`;
      if (f.style.height !== `${v.clientHeight}px`) f.style.height = `${v.clientHeight}px`;
      if (f.style.width !== `${v.clientWidth}px`) f.style.width = `${v.clientWidth}px`;
      v.style.setProperty("--paper-height", `${v.clientHeight}px`);
      const count=singlePage?1:pageCount(f.scrollWidth,width,gap);
      geometry.current = { ...geometry.current, width, gap, visible, count };
      const settlePage = (page: number) => {
        if (spreadStart(page, count, visible) !== geometry.current.page) cancel();
        goPage(page);
      };
      const measured = (chapters || []).flatMap(chapter => {
        const node = f.querySelector(chapter.target), rect = node?.getClientRects()[0];
        return rect ? [{ ...chapter, page: pageAt(columnLeft(v, rect) + gap / 2, width, gap) }] : [];
      });
      setChapterPages(previous => JSON.stringify(previous) === JSON.stringify(measured) ? previous : measured);
      const selection = window.getSelection();
      const caret = selection?.rangeCount && f.contains(selection.focusNode) ? selection.getRangeAt(0).cloneRange() : null;
      if (followCaret.current && caret && document.activeElement?.matches("[contenteditable=plaintext-only]")) {
        caret.collapse(false); const rect = caret.getClientRects()[0];
        if (rect) { settlePage(pageAt(columnLeft(v,rect), width, gap)); return; }
      }
      if (remembered.current?.node.isConnected && f.contains(remembered.current.node)) {
        const {node,offset}=remembered.current,rect=textRect(node,offset)||node.getClientRects()[0];
        if(rect)settlePage(pageAt(columnLeft(v,rect)+gap/2,width,gap));else settlePage(geometry.current.page);
      }
      else settlePage(geometry.current.page);
    };
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
    // Extraction briefly rotates the whole book; measure again once its paper is flat.
    const carrier = v.closest(".planner-writing-page");
    carrier?.addEventListener("animationend", schedule);
    carrier?.addEventListener("animationcancel", schedule);
    const resize = new ResizeObserver(schedule); resize.observe(v);
    const mutation = new MutationObserver(records=>{
      const changed=records.some(record=>{
        if(record.type!=="attributes"||record.attributeName!=="style")return true;
        if(record.target===f)return false; // Our measured column styles do not change content.
        const before=document.createElement('span').style,after=document.createElement('span').style;
        before.cssText=record.oldValue||'';after.cssText=(record.target as Element).getAttribute('style')||'';
        // Caret visibility is a paint-only change (also used by screenshot capture).
        before.removeProperty('caret-color');after.removeProperty('caret-color');
        return before.cssText!==after.cssText;
      });
      // A record loading elsewhere in the book must not interrupt the moving leaf.
      // Measurement cancels geometry changes; direct input still cancels immediately.
      if(changed)schedule();
    }); mutation.observe(f, { subtree: true, childList: true, characterData: true, attributes: true, attributeOldValue:true, attributeFilter: ["open", "hidden", "src", "style"] });
    const focus = (event: FocusEvent) => {
      if (!(event.target instanceof Element)) return;
      if(event.target.matches('[contenteditable=plaintext-only]')) {followCaret.current=true;schedule();return;}
      const frame=v.getBoundingClientRect(),rect=event.target.getBoundingClientRect();
      // Pointer focus on an already visible ink action must not move it between down/up.
      if(rect.left>=frame.left-3&&rect.right<=frame.right+3&&rect.top>=frame.top-3&&rect.bottom<=frame.bottom+3)remembered.current={node:event.target,offset:0};
      else go(event.target);
    };
    const caret = () => { if (document.activeElement && f.contains(document.activeElement) && document.activeElement.matches('[contenteditable=plaintext-only]')) {followCaret.current=true;schedule();} };
    const input=()=>{cancel();followCaret.current=true;schedule();};
    f.addEventListener("focusin", focus); f.addEventListener("load", schedule, true);
    document.addEventListener('selectionchange',caret);
    f.addEventListener('input',input);
    document.fonts?.ready.then(schedule); measure();
    return () => { cancel(); cancelAnimationFrame(frame); resize.disconnect(); mutation.disconnect(); carrier?.removeEventListener("animationend", schedule); carrier?.removeEventListener("animationcancel", schedule); f.removeEventListener("focusin", focus); f.removeEventListener("load", schedule, true); document.removeEventListener('selectionchange',caret);f.removeEventListener('input',input); };
  }, [axis, go, goPage, singlePage, cancel, chapters]);
  useLayoutEffect(() => { cancel(); remembered.current = null; goPage(0); }, [resetKey, goPage, cancel]);
  const turn=useCallback((delta: number) => {
    const g={...geometry.current}, next=spreadStart(g.page+delta*g.visible,g.count,g.visible);
    if(next===g.page)return false;
    if(cancelTurn.current)return true;
    followCaret.current=false;remembered.current=null;
    const f=flow.current,v=viewport.current;
    if(f&&v&&stage.current&&!matchMedia('(prefers-reduced-motion:reduce)').matches)cancelTurn.current=animatePaperLeaf(stage.current,f,g,next,axis,()=>{cancelTurn.current=null;});
    goPage(next);
    if(f&&v){const boundary=v.getBoundingClientRect().left;
      const first=Array.from(f.querySelectorAll('.planner-paper-writing,p,h2,h3,summary,[data-page-anchor]')).find(n=>Array.from(n.getClientRects()).some(r=>r.left>=boundary-1&&r.left<boundary+g.width));
      if(first)remembered.current={node:first,offset:columnTextOffset(first,boundary)};
    }
    return true;
  },[axis,goPage]);
  useLayoutEffect(()=>{const v=viewport.current;if(v)return bindPaperGestures(v,turn);},[turn]);
  useLayoutEffect(()=>{const dialog=viewport.current?.closest('dialog');if(!dialog)return;const observer=new MutationObserver(()=>{if(!dialog.open)cancel();});observer.observe(dialog,{attributes:true,attributeFilter:['open']});return()=>observer.disconnect();},[cancel]);
  function openChapter(chapter: MeasuredChapter) {
    const node = flow.current?.querySelector(chapter.target), f = flow.current, v = viewport.current, s = stage.current;
    if (!node || !f || !v || !s) return;
    cancel(); followCaret.current = false;
    const g = { ...geometry.current }, rect = node.getClientRects()[0];
    if (!rect) return;
    const next = spreadStart(pageAt(columnLeft(v, rect) + g.gap / 2, g.width, g.gap), g.count, g.visible);
    remembered.current = { node, offset: 0 };
    if (next !== g.page && !matchMedia('(prefers-reduced-motion:reduce)').matches) cancelTurn.current = animatePaperLeaf(s, f, g, next, axis, () => { cancelTurn.current = null; });
    goPage(next);
  }
  return <Pages.Provider value={{ ...reading, turn, go }}><div className={`planner-paged-paper ${axis}`} aria-label={label} data-page={reading.page + 1} data-pages={reading.count} data-visible-pages={reading.visible} style={{ "--visible-pages": reading.visible } as CSSProperties}>
    {toolbar}
    {!!chapters?.length && chapterPages.length > 0 && <nav className="planner-chapter-tabs" aria-label="章节便利贴">{chapterPages.map((chapter, index) => <button type="button" key={chapter.id} className="planner-chapter-tab" data-chapter={chapter.id} data-chapter-page={chapter.page} data-edge={chapterEdge(chapter.page, reading.page, reading.visible)} data-exposed={chapter.page >= reading.page && chapter.page < reading.page + reading.visible} aria-label={`翻到${chapter.label}`} aria-current={chapter.page < reading.page + reading.visible && (chapterPages[index + 1]?.page ?? reading.count) > reading.page ? "location" : undefined} style={{ "--chapter-index": index } as CSSProperties} onClick={() => openChapter(chapter)}><span className="planner-chapter-tab-head" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span><span className="planner-chapter-tab-label">{chapter.label}</span></button>)}</nav>}
    <div ref={stage} className="planner-page-stage"><div ref={viewport} tabIndex={0} className="planner-page-window" onScroll={e => { if (e.currentTarget.scrollTop) e.currentTarget.scrollTop = 0; }}><div ref={flow} className="planner-page-flow">{children}</div></div></div>
    {!singlePage && <nav className="planner-page-turns" aria-label={`${label}翻页`}><button aria-label={`${label === "拍纸本对话" ? "拍纸本" : label}上一页`} disabled={reading.page === 0} onClick={() => turn(-1)}>{axis === "vertical" ? "↑" : "←"}</button><output aria-live="polite">{reading.page + 1}{reading.visible === 2 && reading.page + 1 < reading.count ? `–${Math.min(reading.count, reading.page + 2)}` : ""} / {reading.count}</output><button aria-label={`${label === "拍纸本对话" ? "拍纸本" : label}下一页`} disabled={reading.page + reading.visible >= reading.count} onClick={() => turn(1)}>{axis === "vertical" ? "↓" : "→"}</button></nav>}
  </div></Pages.Provider>;
}
