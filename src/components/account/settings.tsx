"use client";
import { useEffect, useRef, useState } from "react";
import { workspaceApi } from "./api";
import type { ModelConfigView } from "@/domain/workspace/model";
import { prepareAuthNavigation, clearDeletedAccount } from "./navigation";
import { purgePlannerAccount } from "../shooting-planner/storage";
import { announceWorkspaceChange, useWorkspaceAccount } from "./account";

type Section = "account" | "planner" | "model";

export function Settings({ onDeleted, onDirtyChange }: { onDeleted: () => void; onDirtyChange: (dirty: boolean) => void }) {
  const { owner, config, refreshConfig, accountBusy, runAccountAction, requestPlannerSync } = useWorkspaceAccount();
  const [section, setSection] = useState<Section>("account");
  const [deleting, setDeleting] = useState(!!owner?.deletionStage), [deleteView, setDeleteView] = useState(!!owner?.deletionStage), [codeSent, setCodeSent] = useState(false);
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
    catch (error) { if (life.current) { if ((error as { code?: string }).code === "DELETE_PENDING") { setDeleting(true); setDeleteView(true); setSection("account"); sessionStorage.setItem("hikari:deleting-owner", owner!.id); } setMessage((error as Error).message); await refreshConfig(); } }
    finally { if (life.current) setBusy(false); }
  }
  const blocked = busy || accountBusy;
  function selectSection(next: Section) { setSection(next); setDeleteView(deleting); setMessage(""); }
  return <section className="account-settings" aria-label="账户设置">
    <nav className="account-tabs" aria-label="设置分类">
      {([["account", "账户", "01"], ["planner", "拍摄计划", "02"], ["model", "模型", "03"]] as const).map(([id, label, number]) =>
        <button key={id} type="button" className="account-tab" aria-current={section === id ? "page" : undefined} disabled={deleting && id !== "account"} onClick={() => selectSection(id)}><small>{number}</small><span>{label}</span></button>)}
    </nav>
    <div className="account-sheet">
      <div className="account-sheet-heading"><span>HIKARI DAILY / ACCOUNT</span><span>{section === "account" ? "01" : section === "planner" ? "02" : "03"}</span></div>
      {section === "account" && !deleteView && <div className="account-content">
        <p className="account-kicker">YOUR ACCOUNT</p><h2>账户</h2><p className="account-intro">管理你的逐光账户。</p>
        <div className="account-identity"><span className="account-identity-mark" aria-hidden="true">{Array.from(owner?.username?.trim() || owner?.email || "逐")[0]}</span><div><strong>{owner?.username}</strong><span>{owner?.email}</span></div></div>
        <div className="account-entry"><div><h3>个人资料</h3><p>在账户中心管理个人资料。</p></div><a className="account-secondary" href="/api/workspace/auth/profile">管理资料 <span aria-hidden="true">↗</span></a></div>
        <div className="account-entry account-entry-danger"><div><h3>注销账户</h3><p>删除账户及其私人资料。</p></div><button type="button" className="account-secondary account-danger" onClick={() => { setDeleteView(true); setMessage(""); }}>注销账户 <span aria-hidden="true">→</span></button></div>
      </div>}
      {section === "account" && deleteView && <div className="account-content">
        {!deleting && <button type="button" className="account-back" onClick={() => { setDeleteView(false); setMessage(""); }}>← 返回账户</button>}
        <p className="account-kicker">ACCOUNT DELETION</p><h2>注销账户</h2>
        <p className="account-intro">{deleting ? "账户正在注销，私人功能已停用。重试将继续完成身份与私人资料清理。" : "注销将删除登录身份、模型配置、账户计划和图片。本机游客计划保留。"}</p>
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
      {section === "planner" && <div className="account-content"><p className="account-kicker">SHOOTING PLANNER</p><h2>拍摄计划</h2><p className="account-intro">导入本机计划并开启账户同步，或继续在此浏览器使用。</p><div className="account-rule" /><h3>导入与同步</h3><p>选择如何处理本机计划与账户中的计划。</p><div className="account-actions"><button type="button" className="account-primary" disabled={blocked} onClick={requestPlannerSync}>导入与同步 <span aria-hidden="true">→</span></button></div></div>}
      {section === "model" && <div className="account-content">
        {editing && <button type="button" className="account-back" onClick={() => { setEditing(false); setMessage(""); }}>← 返回模型概览</button>}
        <p className="account-kicker">SHARED MODEL</p><h2>{editing ? "模型配置" : "共用模型"}</h2>
        {editing ? <form className="account-form" onSubmit={e => { e.preventDefault(); void action(async () => { await workspaceApi<ModelConfigView>("model", "PUT", { baseVersion: config?.version ?? 0, baseUrl: url, model, apiKey: key }); setKey(""); urlEdited.current = false; modelEdited.current = false; announceWorkspaceChange(); }, "配置已保存；请检测所需能力"); }}>
          <p>同一配置用于报纸和摄影手册的 AI 摄影建议。生成建议时，相关天气、太阳、摄影规则结果与检索到的摄影知识将发送至你配置的模型服务。</p>
          <label>服务地址<input type="url" value={url} onChange={e => { urlEdited.current = true; setUrl(e.target.value); }} placeholder="https://…/v1" required /></label>
          <label>模型名称<input value={model} onChange={e => { modelEdited.current = true; setModel(e.target.value); }} required maxLength={200} /></label>
          <label>API Key（每次更新需重新输入）<input type="password" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} required maxLength={4096} /></label>
          <div className="account-actions"><button className="account-primary" disabled={blocked}>保存配置</button>{config?.configured && <button type="button" className="account-secondary account-danger" disabled={blocked} onClick={() => void action(async () => { await workspaceApi("model", "DELETE", { baseVersion: config.version }); setKey(""); setUrl(""); setModel(""); urlEdited.current = false; modelEdited.current = false; announceWorkspaceChange(); setEditing(false); }, "模型配置已移除")}>移除配置</button>}</div>
        </form> : <>
          <p className="account-intro">同一配置用于报纸和摄影手册的 AI 摄影建议。</p>
          <div className="account-model-status"><span>配置状态</span><strong>{config ? config.configured ? `已配置 · 版本 ${config.version}` : "当前为规则建议 · 尚未配置模型" : "正在读取模型配置…"}</strong>{config?.configured && <small>{config.model}</small>}</div>
          <h3 className="account-capability-title">模型能力</h3><ul className="account-capabilities">{([["text", "文本"], ["image", "图像"], ["tools", "工具"]] as const).map(([id, name]) => <li key={id}><span>{name}</span><strong>{config ? ({ available: "可用", unavailable: "检测未通过", untested: "未检测" })[config.capabilities[id] || "untested"] : "读取中…"}</strong></li>)}</ul>
          <div className="account-actions"><button type="button" className="account-primary" disabled={!config || blocked} onClick={() => { setEditing(true); setMessage(""); }}>{config?.configured ? "修改配置" : "配置模型"} <span aria-hidden="true">→</span></button><button type="button" className="account-secondary" disabled={blocked || !config?.configured} onClick={() => void action(async () => { await workspaceApi("model/probe", "POST"); announceWorkspaceChange(); }, "能力检测已完成")}>检测三项能力</button></div>
          <small className="account-note">能力检测会向所配置服务发送文本、图像、工具三次请求。</small>
        </>}
      </div>}
      <p className="account-feedback" role="status" aria-live="polite">{busy ? "正在处理…" : message}</p>
    </div>
  </section>;
}
