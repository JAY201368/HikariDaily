"use client";
/* eslint-disable @next/next/no-img-element -- Private original blobs retain native EXIF orientation and never enter an optimizer/cache. */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { PlanAnnotation, PlanAsset, PlanBlock } from "@/domain/workspace/plans";
import { PaperWriting } from "./paper-writing";
import { usePlanner } from "./context";
import { imagePoint, translate, resize, cornerPoint, type Corner, type Point } from "./image-geometry";
import { WorkspaceError } from "./api";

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
      onDone(envelope.data); setFile(null); request.current = null; setRetry(false); setMessage("原图已上传并加入栏目");
    } catch (error) { if (alive.current) setMessage(`${(error as Error).message}；文件和说明已保留，可重试`); }
    finally { if (alive.current) setBusy(false); }
  }
  return <details className="planner-upload">
    <summary>＋ 添加图片</summary>
    <label>原图<input aria-label={`${section} 上传原图`} type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={e => { setFile(e.target.files?.[0] || null); request.current = null; setRetry(false); setMessage(""); }} />
    </label>
    <label>图片说明<PaperWriting aria-label="图片说明" value={caption} maxLength={2000} disabled={busy || retry} onChange={e => setCaption(e.target.value)} />
    </label>
    <label>来源<PaperWriting aria-label="来源" value={source} maxLength={2000} disabled={busy || retry} onChange={e => setSource(e.target.value)} />
    </label>
    <label>使用许可或授权记录<PaperWriting aria-label="使用许可或授权记录" value={permission} maxLength={2000} disabled={busy || retry} onChange={e => setPermission(e.target.value)} />
    </label>{file && <small>已保留：{file.name}。切换计划后重新打开，仍可继续上传。</small>}<button type="button" disabled={!file || busy} onClick={() => void upload()}>{busy ? "上传中…" : retry ? "重试原图上传" : "上传并加入栏目"}</button>
    <p role="status">{message}</p>
  </details>;
}
export function AnnotatedImage({ block }: { block: PlanBlock; }) {
  const { editor, state, select, selection } = usePlanner();
  const [src, setSrc] = useState(""), [asset, setAsset] = useState<PlanAsset | null>(null), [error, setError] = useState("");
  const [mode, setMode] = useState<"select" | PlanAnnotation["type"]>("select"), [text, setText] = useState("");
  const [preview,setPreview]=useState<{id:string|null;type:PlanAnnotation["type"];points:Point[]}|null>(null);
  const surface=useRef<HTMLDivElement>(null), image=useRef<HTMLImageElement>(null);
  type Gesture={pointer:number;rect:DOMRect;start:Point;points:Point[];id:string|null;type:PlanAnnotation["type"];corner?:Corner;};
  const gesture=useRef<Gesture|null>(null);
  function cancel(){const g=gesture.current;gesture.current=null;setPreview(null);if(g&&surface.current?.hasPointerCapture(g.pointer))surface.current.releasePointerCapture(g.pointer);}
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
  function choose(id:string|null){select({blockId:block.id,assetId:block.assetId,annotationId:id});}
  function commit(points:Point[],type:PlanAnnotation["type"],id:string|null){
    if (!points.length) return;
    if (type !== "note" && (!points[1] || (Math.abs(points[0].x-points[1].x)<.002 && Math.abs(points[0].y-points[1].y)<.002))) return;
    const nextId=id||crypto.randomUUID();
    editor!.edit(d=>{if(id){const a=d.annotations.find(a=>a.id===id);if(a)a.points=points;}else d.annotations.push({id:nextId,assetId:block.assetId!,type,points,text});});choose(nextId);
  }
  function begin(e:PointerEvent,annotation?:PlanAnnotation,corner?:Corner){
    if(gesture.current||!e.isPrimary||e.button!==0||!image.current||!surface.current)return;
    const rect=image.current.getBoundingClientRect(),p=imagePoint(e.clientX,e.clientY,rect);if(!p)return;
    if(mode==='select'&&!annotation){choose(null);return;}
    e.preventDefault();e.stopPropagation();surface.current.focus({preventScroll:true});
    const g:Gesture={pointer:e.pointerId,rect,start:p,points:annotation?annotation.points.map(p=>({...p})):[p],id:annotation?.id||null,type:annotation?.type||(mode==='select'?'note':mode),corner};
    gesture.current=g;choose(g.id);surface.current.setPointerCapture(e.pointerId);setPreview({id:g.id,type:g.type,points:g.points});
  }
  function nextPoints(g:Gesture,p:Point){return g.id?(g.corner?resize(g.points,g.corner,p):translate(g.points,p.x-g.start.x,p.y-g.start.y)):g.type==='note'?[p]:[g.start,p];}
  function move(e:PointerEvent){const g=gesture.current;if(!g||g.pointer!==e.pointerId)return;const p=imagePoint(e.clientX,e.clientY,g.rect);if(p)setPreview({id:g.id,type:g.type,points:nextPoints(g,p)});}
  function finish(e:PointerEvent){const g=gesture.current;if(!g||g.pointer!==e.pointerId)return;const p=imagePoint(e.clientX,e.clientY,g.rect);cancel();if(p)commit(nextPoints(g,p),g.type,g.id);}
  function keyboard(e:KeyboardEvent,annotation?:PlanAnnotation,corner?:Corner){
    if(e.key==='Escape'&&gesture.current){e.preventDefault();e.stopPropagation();cancel();return;}
    const step=e.shiftKey?.05:.01,dx=e.key==='ArrowLeft'?-step:e.key==='ArrowRight'?step:0,dy=e.key==='ArrowUp'?-step:e.key==='ArrowDown'?step:0;
    if(annotation&&(dx||dy)){e.preventDefault();e.stopPropagation();const p=corner&&cornerPoint(annotation.points,corner);commit(p?resize(annotation.points,corner!,{x:p.x+dx,y:p.y+dy}):translate(annotation.points,dx,dy),annotation.type,annotation.id);}
    else if(!annotation&&mode!=='select'&&(e.key==='Enter'||e.key===' ')){e.preventDefault();commit(mode==='note'?[{x:.5,y:.5}]:[{x:.3,y:.3},{x:.7,y:.7}],mode,null);}
  }
  const selected=annotations.find(a=>a.id===selection.annotationId), shown=selected&&preview?.id===selected.id?{...selected,points:preview.points}:selected;
  return <div className="planner-image-editor">
    <div className="planner-image-unit"><div className="planner-image-toolbar" aria-label="图片标注工具">{([["select","选取","↖"],["note","点注","⊙"],["line","画线","╱"],["rectangle","方框","▱"]] as const).map(([id,label,icon])=><button type="button" title={label} aria-label={label} aria-pressed={mode===id} key={id} onClick={()=>{cancel();setMode(id);}}><span aria-hidden="true">{icon}</span></button>)}</div>
    {src?<div ref={surface} tabIndex={0} aria-label="图片批注画布" className={`planner-image-surface ${mode!=="select"?"is-drawing":""}`} onKeyDown={e=>{if(e.key==="Escape"&&gesture.current){e.preventDefault();e.stopPropagation();cancel();}else if(e.target===e.currentTarget)keyboard(e);}} onPointerDown={e=>begin(e)} onPointerMove={move} onPointerUp={finish} onPointerCancel={cancel} onLostPointerCapture={()=>{if(gesture.current)cancel();}}>
      <img ref={image} src={src} alt={asset?.metadata.caption||"计划样片"} draggable={false}/>
      <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-label="图上批注">{annotations.map((a,i)=><g key={a.id} tabIndex={mode==='select'?0:-1} role="button" aria-label={`选取批注 ${i+1}`} className={selection.annotationId===a.id?"is-selected":""} onFocus={e=>{e.stopPropagation();choose(a.id);}} onKeyDown={e=>keyboard(e,a)} onPointerDown={e=>{if(mode==='select')begin(e,a);}}><title>{a.text||a.type}</title><AnnotationShape type={a.type} points={preview?.id===a.id?preview.points:a.points}/><g className="annotation-hit"><AnnotationShape type={a.type} points={preview?.id===a.id?preview.points:a.points}/></g></g>)}{preview&&!preview.id&&<AnnotationShape type={preview.type} points={preview.points}/>}</svg>
      {mode==='select'&&shown&&shown.type!=='note'&&<AnnotationHandles points={shown.points} onBegin={(e,corner)=>begin(e,selected,corner)} onKey={(e,corner)=>keyboard(e,selected,corner)}/>}

    </div>:<p role="status">{error||"正在读取原图…"}</p>}
    </div><small className="planner-gesture-help">选工具后在图上操作；方向键移动，Shift 加大步幅，控制点调整大小，Enter / 空格落笔。</small>
    {asset&&<p className="planner-image-caption">{asset.metadata.caption}{asset.metadata.source&&` · 来源：${asset.metadata.source}`}{asset.metadata.permission&&` · 授权：${asset.metadata.permission}`}</p>}
    <label>新批注文字<PaperWriting aria-label="新批注文字" value={text} maxLength={20000} onChange={e=>setText(e.target.value)}/></label>
    <ul className="planner-annotations">{annotations.map((annotation,i)=><li key={annotation.id} onFocus={e=>{e.stopPropagation();choose(annotation.id);}} className={selection.annotationId===annotation.id?"is-selected":""}><button type="button" onClick={()=>choose(annotation.id)}>{({note:"点注",line:"线",rectangle:"框"})[annotation.type]} {i+1}</button><PaperWriting aria-label={`批注 ${i+1} 文字`} value={annotation.text} maxLength={20000} onChange={e=>editor!.edit(d=>{d.annotations.find(a=>a.id===annotation.id)!.text=e.target.value;})}/><button type="button" onClick={()=>editor!.edit(d=>{d.annotations=d.annotations.filter(a=>a.id!==annotation.id);})}>删除批注</button></li>)}</ul>
  </div>;
}
function AnnotationShape({type,points}:{type:PlanAnnotation["type"];points:Point[]}){
  if(!points.length)return null;
  if(type==='rectangle'&&points[1])return <rect x={Math.min(points[0].x,points[1].x)} y={Math.min(points[0].y,points[1].y)} width={Math.abs(points[1].x-points[0].x)} height={Math.abs(points[1].y-points[0].y)}/>;
  if(type==='note')return <circle cx={points[0].x} cy={points[0].y} r="0.012"/>;
  return <polyline points={points.map(p=>`${p.x},${p.y}`).join(' ')}/>;
}

function AnnotationHandles({points,onBegin,onKey}:{points:Point[];onBegin:(e:PointerEvent<HTMLButtonElement>,corner:Corner)=>void;onKey:(e:KeyboardEvent<HTMLButtonElement>,corner:Corner)=>void}) { return <>{(['nw','ne','sw','se'] as Corner[]).map(c=>{const p=cornerPoint(points,c);return p&&<button key={c} type="button" className="annotation-handle" style={{left:`${p.x*100}%`,top:`${p.y*100}%`}} aria-label={`缩放批注 ${c}`} onPointerDown={e=>onBegin(e,c)} onFocus={e=>e.stopPropagation()} onKeyDown={e=>onKey(e,c)}><span/></button>;})}</>; }
