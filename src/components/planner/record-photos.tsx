"use client";
/* eslint-disable @next/next/no-img-element -- Authenticated private blobs are never cached by an image optimizer. */
import { useEffect, useRef, useState } from "react";
import { workspaceApi } from "./api";
import type { PlanAsset } from "@/domain/workspace/plans";
import { PaperWriting } from "./paper-writing";
import { usePlanner } from "./context";
import { useNavigationLock, usePanelGuard } from "./panel-shared";
export function PrivatePhoto({ id, index }: { id: string; index: number }) {
  const [url, setUrl] = useState("");
  useEffect(() => { const controller = new AbortController(); let objectUrl = "", live = true; void fetch(`/api/workspace/assets/${id}`, { cache: "no-store", signal: controller.signal }).then(r => { if (!r.ok) throw Error(); return r.blob(); }).then(blob => { if (live) { objectUrl = URL.createObjectURL(blob); setUrl(objectUrl); } }).catch(() => {}); return () => { live = false; controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); }; }, [id]);
  return url ? <img className="planner-record-photo" src={url} alt={`私人照片 ${index + 1}`} /> : <span>照片 {index + 1} 读取中</span>;
}
export function RecordPhotos({ photos, onChange, disabled = false, onPendingChange }: { photos: string[]; onChange: (ids: string[]) => void; disabled?: boolean; onPendingChange: (value: boolean) => void }) {
  const c = usePlanner(), guard = usePanelGuard(); const [file, setFile] = useState<File | null>(null), [busy, setBusy] = useState(false), [message, setMessage] = useState(""), [caption, setCaption] = useState(""), [retry,setRetry] = useState(false);
  const pending = useRef<{ id: string; operationId: string; file: File; caption: string } | null>(null);
  useNavigationLock("待上传的私人照片", !!file || busy || !!caption);
  useEffect(() => { onPendingChange(!!file || busy || !!caption); return () => onPendingChange(false); }, [file, busy, caption, onPendingChange]);
  async function upload() {
    if (!file || busy) return;
    if (!pending.current) pending.current = { id: crypto.randomUUID(), operationId: crypto.randomUUID(), file, caption };
    const input = pending.current;
    if (!['image/jpeg','image/png','image/webp'].includes(input.file.type) || input.file.size > 8388608) { setMessage("请选择不超过8 MiB 的 JPEG、PNG 或 WebP"); return; }
    setRetry(true); setBusy(true);
    try { const r = await fetch("/api/workspace/assets", { method: "POST", cache: "no-store", headers: { "Content-Type": input.file.type, "x-asset-id": input.id, "x-operation-id": input.operationId, "x-base-version": "0", "x-asset-metadata": encodeURIComponent(JSON.stringify({ caption: input.caption, source: "用户上传", permission: "私人策划资料" })) }, body: input.file }); const body = await r.json(); if (!r.ok || body.error) throw Error(body.error?.message || "图片上传未确认"); if (!guard()) return; onChange([...photos, body.data.id]); pending.current = null; setRetry(false); setFile(null); setCaption(""); setMessage("原图已上传，请保存所属记录"); } catch (e) { if (guard()) setMessage(`${(e as Error).message}；原文件和请求编号已保留`); } finally { if (guard()) setBusy(false); }
  }
  return <fieldset disabled={disabled || busy}><legend>私人照片（最多20张）</legend><div className="planner-photo-list">{photos.map((id, i) => <div key={id}><PrivatePhoto id={id} index={i} /><button type="button" onClick={() => onChange(photos.filter(p => p !== id))}>移除照片 {i + 1}</button></div>)}</div>{c.state?.saved.blocks.filter(b => b.assetId && !photos.includes(b.assetId)).map((b, i) => <button type="button" key={b.id} disabled={photos.length >= 20} onClick={() => onChange([...photos, b.assetId!])}>附上计划图片 {i + 1} · {b.text.slice(0, 30)}</button>)}<label>上传私人照片<input aria-label="上传私人照片" type="file" accept="image/jpeg,image/png,image/webp" disabled={retry || photos.length >= 20} onChange={e => { onPendingChange(!!e.target.files?.length || !!caption); setFile(e.target.files?.[0] || null); }} /></label><label>照片说明<PaperWriting aria-label="照片说明" value={caption} disabled={retry} maxLength={2000} onChange={e => setCaption(e.target.value)} /></label><button type="button" disabled={!file || photos.length >= 20} onClick={() => void upload()}>{retry ? "确认并重试照片上传" : "上传照片"}</button>{(file || caption) && <button type="button" onClick={() => { pending.current = null; setRetry(false); setFile(null); setCaption(""); onPendingChange(false); }}>放弃待上传文件</button>}<p role="status">{message}</p></fieldset>;
}
export async function validateSelectedImages(ids: string[]) { if (ids.length > 4) throw Error("单次最多选择4张图片"); const assets = await Promise.all(ids.map(id => workspaceApi<PlanAsset>(`assets/${id}?metadata=1`))); if (assets.reduce((n, a) => n + a.size, 0) > 8388608) throw Error("所选原图合计超过8 MiB，请减少图片"); }
