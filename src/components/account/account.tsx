"use client";
import { lockModalPage, unlockModalPage } from "../shared/modal-lock";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { ModelConfigView } from "@/domain/workspace/model";
import { workspaceApi, WorkspaceError } from "./api";
import { Settings } from "./settings";
import { purgePlannerAccount } from "../shooting-planner/storage";
import { authAction } from "./navigation";
export const WORKSPACE_EVENT = "hikari:workspace-invalidated";
export const WORKSPACE_STORAGE = "hikari:workspace:invalidate";
export function announceWorkspaceChange() {
  window.dispatchEvent(new Event(WORKSPACE_EVENT));
  try { localStorage.setItem(WORKSPACE_STORAGE, crypto.randomUUID()); } catch { }
}
type Account = { id: string; username: string; email: string; deletionStage?: string };
type AccountContext = { owner: Account | null; config: ModelConfigView | null; booting: boolean; epoch: number;
  accountBusy: boolean; runAccountAction: (task: () => Promise<unknown>) => Promise<void>; refreshConfig: () => Promise<void>; openAccount: () => void;
  requestPlannerSync: () => void; registerPlannerSync: (handler: () => void) => () => void; };
const Context = createContext<AccountContext | null>(null);
export function useWorkspaceAccount() { const value = useContext(Context); if (!value) throw Error("WorkspaceAccountProvider missing"); return value; }
/** One authoritative client identity; private readers still fence every resource response. */
export function WorkspaceAccountProvider({ children }: { children: ReactNode }) {
  const [formEpoch, setFormEpoch] = useState(0);
  const [dirty, setDirty] = useState(false), [confirmClose, setConfirmClose] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false), [accountBusy, setAccountBusy] = useState(false);
  const mutation = useRef(false);
  const runAccountAction = useCallback(async (task: () => Promise<unknown>) => {
    if (mutation.current) throw new Error("账户操作正在处理，请等待完成");
    mutation.current = true; setAccountBusy(true);
    try { await task(); } finally { mutation.current = false; setAccountBusy(false); }
  }, []);
  const [owner, setOwner] = useState<Account | null>(null), [config, setConfig] = useState<ModelConfigView | null>(null);
  const [booting, setBooting] = useState(true), [epoch, setEpoch] = useState(0), [message, setMessage] = useState("");
  const latestConfig = useRef<ModelConfigView | null>(null);
  const ownerRef = useRef<Account | null>(null), generation = useRef(0), request = useRef(0), modelRequest = useRef(0);
  const dialog = useRef<HTMLDialogElement>(null), closeButton = useRef<HTMLButtonElement>(null), returnFocus = useRef<HTMLElement | null>(null), scrollLock = useRef(Symbol("account"));
  const plannerSyncAction = useRef<(() => void) | null>(null);
  const replaceOwner = useCallback((next: Account | null) => {
    if (ownerRef.current?.id === next?.id && ownerRef.current?.deletionStage === next?.deletionStage) { ownerRef.current = next; setOwner(next); return; }
    generation.current++; modelRequest.current++;
    ownerRef.current = next; latestConfig.current = null; setOwner(next); setConfig(null); setEpoch(generation.current);
  }, []);
  const refreshConfig = useCallback(async () => {
    const account = ownerRef.current, token = generation.current, modelToken = ++modelRequest.current; if (!account || account.deletionStage) return;
    try { const next = await workspaceApi<ModelConfigView>("model"); if (token === generation.current && modelToken === modelRequest.current) { if (!latestConfig.current || latestConfig.current.version <= next.version) latestConfig.current = next; setConfig(latestConfig.current); } }
    catch (error) { if (token === generation.current && modelToken === modelRequest.current) { if ((error as WorkspaceError).code === "UNAUTHORIZED") replaceOwner(null); else setMessage((error as Error).message); } }
  }, [replaceOwner]);
  const revalidate = useCallback(async () => {
    const token = ++request.current;
    try { const next = await workspaceApi<Account>("auth/session"); if (token !== request.current) return; replaceOwner(next); await refreshConfig(); }
    catch (error) { if (token === request.current) { if ((error as WorkspaceError).code === "UNAUTHORIZED") { replaceOwner(null); const deleted = sessionStorage.getItem("hikari:deleting-owner"); if (deleted) { await purgePlannerAccount(deleted); sessionStorage.removeItem("hikari:deleting-owner"); } } else setMessage((error as Error).message); } }
    finally { if (token === request.current) setBooting(false); }
  }, [replaceOwner, refreshConfig]);
  const invalidateRequests = useCallback(() => { request.current++; modelRequest.current++; }, []);
  const registerPlannerSync = useCallback((handler: () => void) => {
    plannerSyncAction.current = handler;
    return () => { if (plannerSyncAction.current === handler) plannerSyncAction.current = null; };
  }, []);
  const requestPlannerSync = useCallback(() => {
    if (plannerSyncAction.current) plannerSyncAction.current();
    else setMessage("拍摄计划本正在载入，请稍后重试");
  }, []);
  useEffect(() => {
    queueMicrotask(() => void revalidate()); const changed = () => { setConfig(null); void revalidate(); };
    const storage = (event: StorageEvent) => { if (event.key === WORKSPACE_STORAGE || event.key === null) changed(); };
    window.addEventListener("focus", revalidate); window.addEventListener("storage", storage); window.addEventListener(WORKSPACE_EVENT, changed);
    return () => { invalidateRequests(); window.removeEventListener("focus", revalidate); window.removeEventListener("storage", storage); window.removeEventListener(WORKSPACE_EVENT, changed); };
  }, [revalidate, invalidateRequests]);
  useEffect(() => { const holder = scrollLock.current; return () => unlockModalPage(holder); }, []);
  const openAccount = useCallback(() => { returnFocus.current = document.activeElement as HTMLElement; setMessage(""); if (!ownerRef.current) { void runAccountAction(() => authAction("sign-in/social")).catch(error => { setMessage(error.message); setAccountOpen(true); dialog.current?.showModal(); lockModalPage(scrollLock.current); }); return; } if (dialog.current?.open) return; returnFocus.current = document.activeElement as HTMLElement; setFormEpoch(n => n + 1); setAccountOpen(true); dialog.current?.showModal(); lockModalPage(scrollLock.current); }, [runAccountAction]);
  const close = () => { setDirty(false); setConfirmClose(false); unlockModalPage(scrollLock.current); setAccountOpen(false); dialog.current?.close(); };
  const requestClose = () => { if (dirty) setConfirmClose(true); else close(); };
  const keepEditing = () => { setConfirmClose(false); requestAnimationFrame(() => closeButton.current?.focus()); };
  function signedOut() { request.current++; replaceOwner(null); announceWorkspaceChange(); }
  function deleted() { signedOut(); setMessage("账户与私人资料已注销"); }
  return <Context.Provider value={{ owner, config, booting, epoch, refreshConfig, openAccount, accountBusy, runAccountAction, requestPlannerSync, registerPlannerSync }}>{children}
    <dialog ref={dialog} className="workspace-account-dialog account-app" aria-label="全局账户与模型设置" onCancel={event => { event.preventDefault(); if (confirmClose) keepEditing(); else requestClose(); }} onClose={() => { if (dialog.current?.open) return; setAccountOpen(false); unlockModalPage(scrollLock.current); const target = returnFocus.current?.isConnected ? returnFocus.current : document.querySelector<HTMLElement>(".header-account"); target?.focus({ preventScroll: true }); }}>
      <div className="workspace-account-heading"><span>逐光 · 账户设置</span><button ref={closeButton} aria-label="关闭账户设置" onClick={requestClose}>×</button></div>
      {accountOpen && (owner ? <Settings key={`${owner.id}:${epoch}:${formEpoch}`} onDirtyChange={setDirty} onDeleted={deleted} /> : <section className="account-gate"><h1>登录逐光</h1><button onClick={() => { close(); openAccount(); }}>重新连接登录页</button></section>)}
      {message && <p role="alert">{message}</p>}
      {confirmClose && <div className="account-confirm-shade"><div className="account-confirm" onKeyDown={event => { if (event.key !== "Tab") return; const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"); if (event.shiftKey && document.activeElement === buttons[0]) { event.preventDefault(); buttons[buttons.length - 1]?.focus(); } else if (!event.shiftKey && document.activeElement === buttons[buttons.length - 1]) { event.preventDefault(); buttons[0]?.focus(); } }} role="alertdialog" aria-modal="true" aria-labelledby="account-confirm-title" aria-describedby="account-confirm-copy"><p className="account-kicker">UNSAVED CHANGES</p><h2 id="account-confirm-title">还有未保存的修改</h2><p id="account-confirm-copy">关闭后，本次模型配置的修改将被放弃。</p><div className="account-actions"><button className="account-primary" autoFocus onClick={keepEditing}>继续编辑</button><button className="account-secondary account-danger" onClick={close}>放弃并关闭</button></div></div></div>}
    </dialog>
  </Context.Provider>;
}
export function WorkspaceAccountButton() {
  const { owner, booting, openAccount, accountBusy, runAccountAction } = useWorkspaceAccount();
  const [menuOpen, setMenuOpen] = useState(false), [error, setError] = useState("");
  const menu = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    function outside(event: PointerEvent) { if (!menu.current?.contains(event.target as Node)) setMenuOpen(false); }
    function escape(event: KeyboardEvent) { if (event.key === "Escape") { setMenuOpen(false); trigger.current?.focus(); } }
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [menuOpen]);
  if (!owner) return <button className="header-account" onClick={openAccount} disabled={booting || accountBusy}>{accountBusy ? "正在连接…" : booting ? "账户…" : "登录 / 注册"}</button>;
  const mark = Array.from(owner.username?.trim() || owner.email || "逐")[0];
  return <div className="account-menu-wrap" ref={menu}>
    <button ref={trigger} className="header-account account-avatar" aria-label="账户菜单" aria-expanded={menuOpen} aria-controls="account-menu" disabled={accountBusy} onClick={() => { setError(""); setMenuOpen(open => !open); }}>{mark}</button>
    {menuOpen && <div className="account-menu" id="account-menu" aria-label="账户菜单">
      <div className="account-menu-identity"><span className="account-menu-avatar" aria-hidden="true">{mark}</span><div><strong>{owner.username}</strong><span>{owner.email}</span></div></div>
      <button type="button" onClick={() => { setMenuOpen(false); trigger.current?.focus(); openAccount(); }}>账户设置 <span aria-hidden="true">→</span></button>
      <button type="button" disabled={accountBusy} onClick={() => { setError(""); void runAccountAction(async () => { await authAction("sign-out"); announceWorkspaceChange(); }).then(() => setMenuOpen(false)).catch((err: Error) => setError(err.message)); }}>退出登录 <span aria-hidden="true">↗</span></button>
      {error && <p role="alert">{error}</p>}
    </div>}
  </div>;
}
