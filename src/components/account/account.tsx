"use client";
/**
 * 文件作用：为日刊和计划本维护同一客户端账户与模型配置状态，提供登录入口、账户菜单及设置弹窗。
 *
 * 模块调用关系：
 * - 上游调用方：daily-journal/index.tsx 挂载提供者和账户按钮，shooting-planner/index.tsx 与 account/settings.tsx 消费账户上下文。
 * - 下游依赖：api 与 navigation 负责请求和身份跳转，settings 提供面板，shooting-planner/storage 清理账户副本，shared 下的焦点和弹窗工具管理交互。
 */

import { trackFocusModality } from '../shared/focus-modality';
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
export type PlannerSync = { ready: boolean; enabled: boolean; guestCount: number; busy: boolean; message: string; enableSync: (importLocal: boolean) => Promise<void>; disableSync: () => Promise<void>; refreshGuestCount: () => Promise<void> };
export const emptyPlannerSync: PlannerSync = { ready: false, enabled: false, guestCount: 0, busy: false, message: "", enableSync: async () => {}, disableSync: async () => {}, refreshGuestCount: async () => {} };
type AccountContext = { owner: Account | null; config: ModelConfigView | null; booting: boolean; epoch: number;
  accountBusy: boolean; runAccountAction: (task: () => Promise<unknown>) => Promise<void>; refreshConfig: () => Promise<void>; openAccount: () => void;
  plannerSync: PlannerSync; registerPlannerSync: (state: PlannerSync) => void; };
const Context = createContext<AccountContext | null>(null);
export function useWorkspaceAccount() { const value = useContext(Context); if (!value) throw Error("WorkspaceAccountProvider missing"); return value; }
/** One authoritative client identity; private readers still fence every resource response. */
export function WorkspaceAccountProvider({ children, disabled = false }: { children: ReactNode; disabled?: boolean }) {
  useEffect(() => { trackFocusModality(); }, []);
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
  const [plannerSync, setPlannerSync] = useState<PlannerSync>(emptyPlannerSync);
  const registerPlannerSync = useCallback((state: PlannerSync) => setPlannerSync(state), []);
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
  useEffect(() => {
    if (disabled) return;
    queueMicrotask(() => void revalidate()); const changed = () => { setConfig(null); void revalidate(); };
    const storage = (event: StorageEvent) => { if (event.key === WORKSPACE_STORAGE || event.key === null) changed(); };
    window.addEventListener("focus", revalidate); window.addEventListener("storage", storage); window.addEventListener(WORKSPACE_EVENT, changed);
    return () => { invalidateRequests(); window.removeEventListener("focus", revalidate); window.removeEventListener("storage", storage); window.removeEventListener(WORKSPACE_EVENT, changed); };
  }, [disabled, revalidate, invalidateRequests]);
  useEffect(() => { const holder = scrollLock.current; return () => unlockModalPage(holder); }, []);
  useEffect(() => {
    const viewport = window.visualViewport;
    const sheet = dialog.current;
    if (!confirmClose || !sheet || !viewport) return;
    const fit = () => {
      sheet.style.setProperty("--visible-height", viewport.height + "px");
      sheet.style.setProperty("--visible-top", viewport.offsetTop + "px");
    };
    fit();
    viewport.addEventListener("resize", fit);
    viewport.addEventListener("scroll", fit);
    return () => {
      viewport.removeEventListener("resize", fit);
      viewport.removeEventListener("scroll", fit);
      sheet.style.removeProperty("--visible-height");
      sheet.style.removeProperty("--visible-top");
    };
  }, [confirmClose]);
  const openAccount = useCallback(() => { returnFocus.current = document.activeElement as HTMLElement; setMessage(""); if (!ownerRef.current) { void runAccountAction(() => authAction("sign-in/social")).catch(error => { setMessage(error.message); setAccountOpen(true); dialog.current?.showModal(); lockModalPage(scrollLock.current); }); return; } if (dialog.current?.open) return; returnFocus.current = document.activeElement as HTMLElement; setFormEpoch(n => n + 1); setAccountOpen(true); dialog.current?.showModal(); lockModalPage(scrollLock.current); }, [runAccountAction]);
  const close = () => { setDirty(false); setConfirmClose(false); unlockModalPage(scrollLock.current); setAccountOpen(false); dialog.current?.close(); };
  const requestClose = () => { if (dirty) setConfirmClose(true); else close(); };
  const keepEditing = () => { setConfirmClose(false); requestAnimationFrame(() => closeButton.current?.focus()); };
  function signedOut() { request.current++; replaceOwner(null); announceWorkspaceChange(); }
  function deleted() { signedOut(); setMessage("账户与私人资料已注销"); }
  return <Context.Provider value={{ owner, config, booting, epoch, refreshConfig, openAccount, accountBusy, runAccountAction, plannerSync, registerPlannerSync }}>{children}
    {!disabled && <dialog ref={dialog} className="workspace-account-dialog account-app" aria-label="全局账户与模型设置" onClick={event => { if (event.target === event.currentTarget) { if (confirmClose) keepEditing(); else requestClose(); } }} onCancel={event => { event.preventDefault(); if (confirmClose) keepEditing(); else requestClose(); }} onClose={() => { if (dialog.current?.open) return; setAccountOpen(false); unlockModalPage(scrollLock.current); const target = returnFocus.current?.isConnected ? returnFocus.current : document.querySelector<HTMLElement>(".header-account"); target?.focus({ preventScroll: true }); }}>
      <div className="workspace-account-heading"><span>逐光 · 账户设置</span><button ref={closeButton} aria-label="关闭账户设置" onClick={requestClose}>×</button></div>
      {accountOpen && (owner ? <Settings key={`${owner.id}:${epoch}:${formEpoch}`} onDirtyChange={setDirty} onDeleted={deleted} providerMessage={message} clearProviderMessage={() => setMessage("")} /> : <section className="account-gate"><h1>登录逐光</h1><button onClick={() => { close(); openAccount(); }}>重新连接登录页</button></section>)}
      {message && !owner && <p role="alert">{message}</p>}
      {confirmClose && <div className="account-confirm-shade"><div className="account-confirm" onKeyDown={event => { if (event.key !== "Tab") return; const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"); if (event.shiftKey && document.activeElement === buttons[0]) { event.preventDefault(); buttons[buttons.length - 1]?.focus(); } else if (!event.shiftKey && document.activeElement === buttons[buttons.length - 1]) { event.preventDefault(); buttons[0]?.focus(); } }} role="alertdialog" aria-modal="true" aria-labelledby="account-confirm-title" aria-describedby="account-confirm-copy"><h2 id="account-confirm-title">还有未保存的修改</h2><p id="account-confirm-copy">关闭后，本次模型配置的修改将被放弃。</p><div className="account-actions"><button className="account-primary" autoFocus onClick={keepEditing}>继续编辑</button><button className="account-secondary account-danger" onClick={close}>放弃并关闭</button></div></div></div>}
    </dialog>}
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
      <div className="account-menu-identity"><span className="account-menu-avatar" aria-hidden="true">{mark}</span><div><strong>{owner.username?.trim() || owner.email}</strong>{owner.username?.trim() && owner.username.trim() !== owner.email && <span>{owner.email}</span>}</div></div>
      <button type="button" onClick={() => { setMenuOpen(false); trigger.current?.focus(); openAccount(); }}>账户设置 <span aria-hidden="true">→</span></button>
      <button type="button" disabled={accountBusy} onClick={() => { setError(""); void runAccountAction(async () => { await authAction("sign-out"); announceWorkspaceChange(); }).then(() => setMenuOpen(false)).catch((err: Error) => setError(err.message)); }}>退出登录</button>
      {error && <p role="alert">{error}</p>}
    </div>}
  </div>;
}
