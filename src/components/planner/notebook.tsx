"use client";
import { lockModalPage, unlockModalPage } from "./modal-lock";
import { useCallback, useEffect, useRef, useState } from "react";
import { CollaborativeWorkspace } from "./collaboration";
import { useWorkspaceAccount } from "./account";
/** Lives beside the imperative weather sheet, never inside its replaceable HTML. */
export function EmbeddedNotebook() {
  const dialog = useRef<HTMLDialogElement>(null), returnFocus = useRef<HTMLElement | null>(null), scrollLock = useRef(Symbol("notebook"));
  const [opening,setOpening]=useState(false),openingTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const { openAccount } = useWorkspaceAccount();
  useEffect(() => { const holder = scrollLock.current; return () => {unlockModalPage(holder);if(openingTimer.current)clearTimeout(openingTimer.current);}; }, []);
  const open = useCallback(() => {
    if (dialog.current?.open) return;
    const reduced=matchMedia('(prefers-reduced-motion:reduce)').matches;setOpening(!reduced);
    if(openingTimer.current)clearTimeout(openingTimer.current);if(!reduced)openingTimer.current=setTimeout(()=>setOpening(false),740);
    returnFocus.current = document.activeElement as HTMLElement;
    dialog.current?.showModal(); lockModalPage(scrollLock.current);
    const source=returnFocus.current?.getBoundingClientRect(), destination=dialog.current?.getBoundingClientRect();
    if(source&&destination&&!reduced)dialog.current?.animate([{transform:`translate(${source.left+source.width/2-destination.left-destination.width/2}px,${source.top+source.height/2-destination.top-destination.height/2}px) scale(.14) rotate(-7deg)`,opacity:.35},{transform:'none',opacity:1}],{duration:420,easing:'cubic-bezier(.2,.75,.2,1)'});
    const url = new URL(window.location.href); url.searchParams.set("notebook", "open"); window.history.replaceState(null, "", url);
  }, []);
  useEffect(() => {
    const click = (event: MouseEvent) => { if ((event.target as Element).closest("[data-open-notebook]")) { event.preventDefault(); open(); } };
    const navigate = () => { if (new URL(window.location.href).searchParams.get("notebook") === "open") open(); };
    document.addEventListener("click", click); window.addEventListener("popstate", navigate); navigate();
    return () => { document.removeEventListener("click", click); window.removeEventListener("popstate", navigate); };
  }, [open]);
  function closed() {
    if (dialog.current?.open) return;
    if(openingTimer.current)clearTimeout(openingTimer.current);setOpening(false);
    unlockModalPage(scrollLock.current);
    const url = new URL(window.location.href); url.searchParams.delete("notebook"); window.history.replaceState(null, "", url);
    const trigger = returnFocus.current?.isConnected ? returnFocus.current : document.querySelector<HTMLElement>(".header-planner"); trigger?.focus({ preventScroll: true });
  }
  return <dialog ref={dialog} className="notebook-dialog" aria-labelledby="notebook-dialog-title" onAnimationEnd={e=>{if(e.animationName==='planner-cover-open')setOpening(false);}} onCancel={() => unlockModalPage(scrollLock.current)} onClose={closed}>
    <div className="notebook-dialog-heading"><div><span>HIKARI / FIELD NOTES</span><h1 id="notebook-dialog-title">摄影策划簿</h1></div><div><button onClick={openAccount}>账户与模型设置</button><button aria-label="合上策划簿" onClick={() => { unlockModalPage(scrollLock.current); dialog.current?.close(); }}>合上书本 ×</button></div></div>
    <div className="notebook-page-holder" inert={opening}><CollaborativeWorkspace /></div>
  </dialog>;
}
