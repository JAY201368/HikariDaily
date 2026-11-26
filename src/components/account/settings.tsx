"use client";
import { useEffect, useRef, useState } from "react";
import { workspaceApi } from "./api";
import type { ModelConfigView } from "@/domain/workspace/model";
import { prepareAuthNavigation, clearDeletedAccount, authAction } from "./navigation";
import { purgePlannerAccount } from "../shooting-planner/storage";
import { announceWorkspaceChange, useWorkspaceAccount } from "./account";

type Section = "account" | "planner" | "model";

export function Settings({ onDeleted, onDirtyChange, providerMessage, clearProviderMessage }: { onDeleted: () => void; onDirtyChange: (dirty: boolean) => void; providerMessage: string; clearProviderMessage: () => void }) {
  const { owner, config, refreshConfig, accountBusy, runAccountAction, plannerSync } = useWorkspaceAccount();
  const [section, setSection] = useState<Section>("account");
  const [deleting, setDeleting] = useState(!!owner?.deletionStage), [deleteOpen, setDeleteOpen] = useState(!!owner?.deletionStage), [codeSent, setCodeSent] = useState(false);
  const [editing, setEditing] = useState(false);
  const [resendAt, setResendAt] = useState(0), [clock, setClock] = useState(Date.now);
  const resendSeconds = Math.max(0, Math.ceil((resendAt - clock) / 1000));
  useEffect(() => { if (!resendAt) return; const timer = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(timer); }, [resendAt]);
  const [key, setKey] = useState(""), [url, setUrl] = useState(config?.baseUrl || ""), [model, setModel] = useState(config?.model || ""), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const urlEdited = useRef(false), modelEdited = useRef(false);
  useEffect(() => { if (!config) return; queueMicrotask(() => { if (!urlEdited.current) setUrl(config.baseUrl || ""); if (!modelEdited.current) setModel(config.model || ""); }); }, [config]);
  const dirty = !!key || url !== (config?.baseUrl || "") || model !== (config?.model || "");
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  const life = useRef(true);
  useEffect(() => { life.current = true; return () => { life.current = false; }; }, []);
  async function action(fn: () => Promise<unknown>, success: string) {
    setBusy(true); setMessage("");
    try { await runAccountAction(fn); await refreshConfig(); if (life.current) setMessage(success); }
    catch (error) { if (life.current) { if ((error as { code?: string }).code === "DELETE_PENDING") { setDeleting(true); setDeleteOpen(true); setSection("account"); sessionStorage.setItem("hikari:deleting-owner", owner!.id); } setMessage((error as Error).message); await refreshConfig(); } }
    finally { if (life.current) setBusy(false); }
  }
  const blocked = busy || accountBusy;
  function selectSection(next: Section) { setSection(next); setMessage(""); clearProviderMessage(); if (next === "planner") void plannerSync.refreshGuestCount(); }
  return <section className="account-settings" aria-label="账户设置">
    <nav className="account-tabs" aria-label="设置分类">
      {([["account", "账户"], ["planner", "拍摄计划"], ["model", "模型"]] as const).map(([id, label]) =>
        <button key={id} type="button" className="account-tab" aria-current={section === id ? "page" : undefined} disabled={deleting && id !== "account"} onClick={() => selectSection(id)}><span>{label}</span></button>)}
    </nav>
    <div className="account-sheet">
      {section === "account" && <div className="account-content">
        <h2>账户</h2>
        <div className="account-identity"><span className="account-identity-mark" aria-hidden="true">{Array.from(owner?.username?.trim() || owner?.email || "逐")[0]}</span><div><strong>{owner?.username?.trim() || owner?.email}</strong>{owner?.username?.trim() && owner.username.trim() !== owner.email && <span>{owner.email}</span>}</div></div>
        <div className="account-entry"><div><h3>个人资料</h3><p>在账户中心管理个人资料。</p></div><a className="account-secondary" href="/api/workspace/auth/profile">管理资料 <span aria-hidden="true">↗</span></a></div>
        <div className="account-entry"><div><h3>当前会话</h3><p>退出当前登录的逐光账户。</p></div><button type="button" className="account-secondary" disabled={blocked} onClick={() => void action(async () => { await authAction("sign-out"); announceWorkspaceChange(); }, "")}>退出登录</button></div>
        <div className="account-entry account-entry-danger"><div><h3>注销账户</h3><p>删除登录身份、模型配置、账户计划和图片。本机游客计划保留。</p></div>{!deleting && <button type="button" className="account-secondary account-danger" aria-expanded={deleteOpen} onClick={() => { setDeleteOpen(!deleteOpen); setMessage(""); }}>{deleteOpen ? "收起" : "注销账户"}</button>}</div>
        {(deleteOpen || deleting) && <div className="account-inline-panel">
        {deleting && <p>账户正在注销，私人功能已停用。重试将继续完成身份与私人资料清理。</p>}
        {!deleting && <button type="button" className="account-secondary" disabled={blocked || resendSeconds > 0} onClick={() => void action(async () => { try { await workspaceApi("auth/delete-code", "POST"); } catch (error) { const seconds = (error as { retryAfter?: number }).retryAfter; if (seconds) { setClock(Date.now()); setResendAt(Date.now() + seconds * 1000); } throw error; } setCodeSent(true); setClock(Date.now()); setResendAt(Date.now() + 60000); }, "注销验证码已发送至账户邮箱")}>{resendSeconds ? `${resendSeconds} 秒后可重发` : codeSent ? "重新发送验证码" : "发送注销验证码"}</button>}
        <form className="account-form" onSubmit={e => { e.preventDefault(); const data = new FormData(e.currentTarget); void action(async () => {
          await prepareAuthNavigation(); const ownerId = owner!.id;
          try { await workspaceApi("auth/account", "DELETE", deleting ? {} : { code: data.get("code") }); }
          catch (error) { if ((error as { code?: string }).code === "DELETE_PENDING") { setDeleting(true); announceWorkspaceChange(); } throw error; }
          sessionStorage.setItem("hikari:deleting-owner", ownerId); await clearDeletedAccount(ownerId); await purgePlannerAccount(ownerId); sessionStorage.removeItem("hikari:deleting-owner"); setKey(""); onDeleted(); announceWorkspaceChange();
        }, "账户与私人资料已注销"); }}>
          {!deleting && <label>邮箱验证码<input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required maxLength={6} /></label>}
          <div className="account-actions"><button className="account-primary account-primary-danger" disabled={blocked || (!deleting && !codeSent)}>{deleting ? "重试完成注销" : "验证并永久注销账户"}</button></div>
        </form>
        </div>}
      </div>}
      {section === "planner" && <div className="account-content"><h2>拍摄计划</h2>
        {!plannerSync.ready ? <p>拍摄计划本正在准备中，请稍候。</p> : <>
          <div className="account-model-status"><strong>{plannerSync.enabled ? "已开启账户同步" : "当前仅保存于本机"}</strong><p>{plannerSync.enabled ? `本机副本已与账户 ${owner?.username?.trim() || owner?.email} 同步。` : `本机共有 ${plannerSync.guestCount} 份计划。导入后，本机原稿继续保留，账户副本自动同步。`}</p></div>
          <div className="account-actions"><button type="button" className="account-primary" disabled={blocked || plannerSync.busy} onClick={() => void plannerSync.enableSync(true)}>导入本机计划并开启同步</button>{plannerSync.enabled ? <button type="button" className="account-secondary" disabled={blocked || plannerSync.busy} onClick={() => void plannerSync.disableSync()}>切换为仅使用本机计划</button> : <button type="button" className="account-secondary" disabled={blocked || plannerSync.busy} onClick={() => void plannerSync.enableSync(false)}>仅开启账户同步</button>}</div>
          {plannerSync.message && <p className="account-feedback" role="status">{plannerSync.message}</p>}
        </>}
      </div>}
      {section === "model" && <div className="account-content"><h2>共用模型</h2><p className="account-intro">同一配置用于报纸和摄影手册的 AI 摄影建议。</p>
        <div className="account-model-status">{!config ? <strong>正在读取模型配置…</strong> : config.configured ? <><span>已配置</span><strong>{config.model}</strong><small>{config.baseUrl}</small></> : <strong>当前为规则建议 · 尚未配置模型</strong>}</div>
        <h3 className="account-capability-title">模型能力</h3><ul className="account-capabilities">{([["text", "文本"], ["image", "图像"], ["tools", "工具"]] as const).map(([id, name]) => { const status = config?.capabilities[id] || "untested"; return <li key={id} data-status={status}><span>{name}</span><strong>{({ available: "可用", unavailable: "检测未通过", untested: "未检测" })[status]}</strong></li>; })}</ul>
        {config?.configured && <div className="account-actions"><button type="button" className="account-primary" disabled={blocked} onClick={() => void action(async () => { await workspaceApi("model/probe", "POST"); announceWorkspaceChange(); }, "能力检测已完成")}>检测三项能力</button><button type="button" className="account-secondary" disabled={blocked} onClick={() => { setEditing(true); setMessage(""); }}>修改配置</button></div>}
        {config && (!config.configured || editing || dirty) && <form className="account-form account-inline-panel" onSubmit={e => { e.preventDefault(); void action(async () => { await workspaceApi<ModelConfigView>("model", "PUT", { baseVersion: config.version, baseUrl: url, model, apiKey: key }); setKey(""); urlEdited.current = false; modelEdited.current = false; setEditing(false); announceWorkspaceChange(); }, "配置已保存；请检测所需能力"); }}>
          <p>生成建议时，相关天气、太阳、摄影规则结果与检索到的摄影知识将发送至你配置的模型服务。</p>
          <label>服务地址<input type="url" value={url} onChange={e => { urlEdited.current = true; setUrl(e.target.value); }} placeholder="https://api.example.com/v1" required /></label>
          <label>模型名称<input value={model} onChange={e => { modelEdited.current = true; setModel(e.target.value); }} placeholder="例如 deepseek-chat / gpt-4o-mini" required maxLength={200} /></label>
          <label>API Key（每次更新需重新输入）<input type="password" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} placeholder="输入新的 API Key" required maxLength={4096} /></label>
          <div className="account-actions"><button className="account-primary" disabled={blocked}>保存配置</button>{config.configured && <><button type="button" className="account-secondary" disabled={blocked} onClick={() => { setUrl(config.baseUrl || ""); setModel(config.model || ""); setKey(""); urlEdited.current = false; modelEdited.current = false; setEditing(false); setMessage(""); }}>取消</button><button type="button" className="account-secondary account-danger" disabled={blocked} onClick={() => void action(async () => { await workspaceApi("model", "DELETE", { baseVersion: config.version }); setKey(""); setUrl(""); setModel(""); urlEdited.current = false; modelEdited.current = false; announceWorkspaceChange(); setEditing(false); }, "模型配置已移除")}>移除配置</button></>}</div>
        </form>}
      </div>}
      <p className="account-feedback" role="status" aria-live="polite">{busy ? "正在处理…" : message || providerMessage}</p>
    </div>
  </section>;
}
