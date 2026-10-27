"use client";
/* eslint-disable @next/next/no-img-element -- Private original blobs retain native EXIF orientation and never enter an optimizer/cache. */
import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { PlanAnnotation, PlanAsset, PlanBlock } from "@/domain/workspace/plans";
import { usePlanner } from "./context";
import { normalizedPoint } from "./editor-state";
import { WorkspaceError } from "./api";
type Point = { x: number; y: number; };
export function ImageUpload({ section, onDone }: { section: PlanBlock["section"]; onDone: (asset: PlanAsset) => void; }) {
  const { state, uploads, accountGeneration, resourceGeneration, isCurrent } = usePlanner();
  const uploadKey = `${state!.saved.id}:${section}`;
  const [initial] = useState(() => uploads.get(uploadKey));
  const [file, setFile] = useState<File | null>(initial?.file ?? null), [message, setMessage] = useState(""), [busy, setBusy] = useState(false), [retry, setRetry] = useState(!!initial?.request);
  const [caption, setCaption] = useState(initial?.caption ?? ""), [source, setSource] = useState(initial?.source ?? ""), [permission, setPermission] = useState(initial?.permission ?? "");
  const request = useRef<{ id: string; operationId: string; file: File; metadata: { caption: string; source: string; permission: string; }; } | null>(initial?.request ?? null);
  const alive = useRef(true);
  useEffect(() => { if (file) uploads.set(uploadKey, { file, caption, source, permission, request: request.current }); else uploads.delete(uploadKey); }, [file, caption, source, permission, retry, uploads, uploadKey]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  async function upload() {
    if (!file || busy) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) { setMessage("请选择不超过 8 MiB 的 JPEG、PNG 或 WebP 图片"); return; }
    if (!request.current) request.current = { id: crypto.randomUUID(), operationId: crypto.randomUUID(), file, metadata: { caption, source, permission } };
    const input = request.current; uploads.set(uploadKey, { file, caption, source, permission, request: input }); setRetry(true); setBusy(true); setMessage("正在上传原图…");
    try {
      const response = await fetch("/api/workspace/assets", { method: "POST", cache: "no-store", credentials: "same-origin", headers: { "Content-Type": input.file.type, "x-asset-id": input.id, "x-operation-id": input.operationId, "x-base-version": "0", "x-asset-metadata": encodeURIComponent(JSON.stringify(input.metadata)) }, body: input.file });
      const envelope = await response.json();
      if (!response.ok || envelope.error) throw new WorkspaceError(envelope.error?.message || "图片上传失败");
      if (!alive.current || !isCurrent(accountGeneration, resourceGeneration)) return;
      onDone(envelope.data); setFile(null); request.current = null; setRetry(false); setMessage("原图已上传，图文内容等待保存");
    } catch (error) { if (alive.current) setMessage(`${(error as Error).message}；文件和说明已保留，可重试`); }
    finally { if (alive.current) setBusy(false); }
  }
  return <details className="planner-upload">
    <summary>＋ 添加图片</summary>
    <label>原图<input aria-label={`${section} 上传原图`} type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={e => { setFile(e.target.files?.[0] || null); request.current = null; setRetry(false); setMessage(""); }} />
    </label>
    <label>图片说明<input value={caption} maxLength={2000} disabled={busy || retry} onChange={e => setCaption(e.target.value)} />
    </label>
    <label>来源<input value={source} maxLength={2000} disabled={busy || retry} onChange={e => setSource(e.target.value)} />
    </label>
    <label>使用许可或授权记录<input value={permission} maxLength={2000} disabled={busy || retry} onChange={e => setPermission(e.target.value)} />
    </label>{file && <small>已保留：{file.name}。切换计划后重新打开，仍可继续上传。</small>}<button type="button" disabled={!file || busy} onClick={() => void upload()}>{busy ? "上传中…" : retry ? "重试原图上传" : "上传并加入栏目"}</button>
    <p role="status">{message}</p>
  </details>;
}
export function AnnotatedImage({ block }: { block: PlanBlock; }) {
  const { editor, state, select, selection } = usePlanner();
  const [src, setSrc] = useState(""), [asset, setAsset] = useState<PlanAsset | null>(null), [error, setError] = useState("");
  const [mode, setMode] = useState<"select" | PlanAnnotation["type"]>("select"), [points, setPoints] = useState<Point[]>([]), [text, setText] = useState("");
  const [coordinates, setCoordinates] = useState({ x1: 10, y1: 10, x2: 80, y2: 80 });
  const drawing = useRef<Point[] | null>(null);
  useEffect(() => {
    const controller = new AbortController(); let url = "", active = true;
    void (async () => {
      try {
        const response = await fetch(`/api/workspace/assets/${block.assetId}`, { cache: "no-store", signal: controller.signal }); if (!response.ok) throw new Error("图片读取失败");
        const blob = await response.blob(); if (!active) return; url = URL.createObjectURL(blob); setSrc(url);
        const metadata = await fetch(`/api/workspace/assets/${block.assetId}?metadata=1`, { cache: "no-store", signal: controller.signal }); const envelope = await metadata.json(); if (active && metadata.ok) setAsset(envelope.data);
      } catch { if (active) setError("图片暂时无法读取，可重新打开计划重试"); }
    })();
    return () => { active = false; controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [block.assetId]);
  const annotations = state!.draft.annotations.filter(a => a.assetId === block.assetId);
  function add(next: Point[], type: PlanAnnotation["type"]) { const annotation: PlanAnnotation = { id: crypto.randomUUID(), assetId: block.assetId!, type, points: next, text }; editor!.edit(d => { d.annotations.push(annotation); }); select({ blockId: block.id, assetId: block.assetId, annotationId: annotation.id }); setPoints([]); }
  function point(event: PointerEvent<HTMLDivElement>) { return normalizedPoint(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect()); }
  return <div className="planner-image-editor">
    <div className="planner-image-toolbar" aria-label="图片标注工具">{([["select", "选取"], ["note", "点注"], ["line", "画线"], ["rectangle", "方框"]] as const).map(([id, label]) => <button type="button" aria-pressed={mode === id} key={id} onClick={() => { setMode(id); setPoints([]); }}>{label}</button>)}</div>{src ? <div className={`planner-image-surface ${mode !== "select" ? "is-drawing" : ""}`} onPointerDown={e => { if (mode === "select") { select({ blockId: block.id, assetId: block.assetId, annotationId: null }); return; } e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); const p = point(e); drawing.current = [p]; setPoints([p]); }} onPointerMove={e => { if (!drawing.current) return; const p = point(e); drawing.current = mode === "rectangle" ? [drawing.current[0], p] : mode === "note" ? [p] : [...drawing.current.slice(0, 498), p]; setPoints(drawing.current); }} onPointerUp={e => { if (!drawing.current || mode === "select") return; const p = point(e); const next = mode === "note" ? [p] : mode === "rectangle" ? [drawing.current[0], p] : [...drawing.current.slice(0, 499), p]; drawing.current = null; add(next, mode); }} onPointerCancel={() => { drawing.current = null; setPoints([]); }}>
      <img src={src} alt={asset?.metadata.caption || "计划样片"} draggable={false} />
      <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-label="图上批注">{annotations.map(a => <g key={a.id} className={selection.annotationId === a.id ? "is-selected" : ""} onPointerDown={e => { if (mode === "select") { e.stopPropagation(); select({ blockId: block.id, assetId: block.assetId, annotationId: a.id }); } }}>
        <title>{a.text || a.type}</title>
        <AnnotationShape type={a.type} points={a.points} />
      </g>)}{points.length > 0 && mode !== "select" && <AnnotationShape type={mode} points={points} />}</svg>
    </div> : <p role="status">{error || "正在读取原图…"}</p>}{asset && <p className="planner-image-caption">{asset.metadata.caption}{asset.metadata.source && ` · 来源：${asset.metadata.source}`}{asset.metadata.permission && ` · 授权：${asset.metadata.permission}`}</p>}<label>新批注文字<input aria-label="新批注文字" value={text} maxLength={20000} onChange={e => setText(e.target.value)} />
    </label>
    <details>
      <summary>用键盘输入批注坐标</summary>
      <p>坐标以图片左上为原点，横纵范围 0–100%。</p>
      <div className="planner-coordinates">{(["x1", "y1", "x2", "y2"] as const).map(key => <label key={key}>{key}<input aria-label={`批注 ${key}`} type="number" min={0} max={100} value={coordinates[key]} onChange={e => setCoordinates({ ...coordinates, [key]: Math.max(0, Math.min(100, Number(e.target.value))) })} />
      </label>)}</div>{([["note", "添加点注"], ["line", "添加直线"], ["rectangle", "添加方框"]] as const).map(([type, label]) => <button type="button" key={type} onClick={() => add([{ x: coordinates.x1 / 100, y: coordinates.y1 / 100 }, ...(type === "note" ? [] : [{ x: coordinates.x2 / 100, y: coordinates.y2 / 100 }])], type)}>{label}</button>)}</details>
    <ul className="planner-annotations">{annotations.map((annotation, i) => <li key={annotation.id} onFocus={event => { event.stopPropagation(); select({ blockId: block.id, assetId: block.assetId, annotationId: annotation.id }); }} className={selection.annotationId === annotation.id ? "is-selected" : ""}>
      <button type="button" onClick={() => select({ blockId: block.id, assetId: block.assetId, annotationId: annotation.id })}>{({ note: "点注", line: "线", rectangle: "框" })[annotation.type]} {i + 1}</button>
      <input aria-label={`批注 ${i + 1} 文字`} value={annotation.text} maxLength={20000} onChange={e => editor!.edit(d => { d.annotations.find(a => a.id === annotation.id)!.text = e.target.value; })} />
      <small>{annotation.points.map(p => `${Math.round(p.x * 100)},${Math.round(p.y * 100)}%`).join(" → ")}</small>
      <button type="button" onClick={() => editor!.edit(d => { d.annotations = d.annotations.filter(a => a.id !== annotation.id); })}>删除批注</button>
    {selection.annotationId === annotation.id && <AnnotationCoordinates key={annotation.id} annotation={annotation} onApply={next => editor!.edit(d => { const current = d.annotations.find(a => a.id === annotation.id); if (current) current.points = next; })} />}</li>)}</ul>
  </div>;
}
function AnnotationShape({ type, points }: { type: PlanAnnotation["type"]; points: Point[]; }) {
  if (!points.length) return null;
  if (type === "rectangle" && points[1]) return <rect x={Math.min(points[0].x, points[1].x)} y={Math.min(points[0].y, points[1].y)} width={Math.abs(points[1].x - points[0].x)} height={Math.abs(points[1].y - points[0].y)} />;
  if (type === "note") return <circle cx={points[0].x} cy={points[0].y} r="0.012" />;
  return <polyline points={points.map(p => `${p.x},${p.y}`).join(" ")} />;
}

function AnnotationCoordinates({ annotation, onApply }: { annotation: PlanAnnotation; onApply: (points: Point[]) => void }) {
  const [value, setValue] = useState(() => annotation.points.map(point => `${Math.round(point.x * 10000) / 100},${Math.round(point.y * 10000) / 100}`).join("\n"));
  const [message, setMessage] = useState("");
  function apply() {
    const points = value.trim() ? value.trim().split(/\n/).map(line => { const pair = line.split(/[,，]/).map(v => Number(v.trim())); return { x: pair.length === 2 ? pair[0] / 100 : NaN, y: pair.length === 2 ? pair[1] / 100 : NaN }; }) : [];
    if (points.length > 500 || (annotation.type === "note" && points.length > 1) || (annotation.type === "line" && points.length < 2) || (annotation.type === "rectangle" && points.length !== 2) || points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1)) { setMessage("每行输入 x,y（0–100）；点注最多 1 点、线至少 2 点、方框恰好 2 点"); return; }
    onApply(points); setMessage("批注坐标已修改，等待保存");
  }
  return <div className="planner-existing-coordinates"><label>编辑选中批注坐标<textarea aria-label="编辑选中批注坐标" value={value} rows={3} onChange={event => setValue(event.target.value)} /></label><small>每行 x,y，范围 0–100%。点注填写一点，线填写各节点，方框填写两个对角。</small><button type="button" onClick={apply}>应用批注坐标</button><p role="status">{message}</p></div>;
}
