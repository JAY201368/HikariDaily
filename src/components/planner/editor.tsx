"use client";
import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { planSections, type PlanBlock, type PlanContent } from "@/domain/workspace/plans";
import { PaperWriting } from "./paper-writing";
import { turnToPaperAnchor } from "./paged-paper";
import { usePlanner } from "./context";
import { AnnotatedImage, ImageUpload } from "./images";
export const sectionNames = { theme: "主题与场景", time: "时间与行程", equipment: "器材与镜头", styling: "道具与妆造", references: "样片与灵感", notes: "备注与准备" };
export const statusNames = { draft: "草稿", scheduled: "已安排", completed: "已完成", cancelled: "已取消", archived: "已归档" };
function localTime(value: string | null) { return value ? new Date(Date.parse(value) + 8 * 3600000).toISOString().slice(0, 16) : ""; }
export function PlanEditor() {
  const { state, editor, openLocations } = usePlanner(); if (!state || !editor) return <div className="planner-empty">
    <h2>今天想拍些什么？</h2>
    <p>新建一页计划，从一句想法或一张样片开始。</p>
  </div>;
  const draft = state.draft;
  function field<K extends keyof PlanContent>(key: K, value: PlanContent[K]) { editor!.edit(d => { d[key] = value; }); }
  return <>
    <nav className="planner-page-index" aria-label="书页栏目"><span>本页</span>{Object.entries(sectionNames).map(([id, name], i) => <button key={id} onClick={e => turnToPaperAnchor(e.currentTarget.closest(".planner-page-flow")?.querySelector(`[data-section="${id}"]`) || null)}>{String(i + 1).padStart(2, "0")} {name}</button>)}</nav>
    <div className="planner-plan-heading">
      <p className="planner-eyebrow">SHOOTING NOTEBOOK / 北京时间</p>
      <label className="planner-title-label">计划名称<input aria-label="计划名称" className="planner-title-input" value={draft.title} maxLength={200} onChange={e => field("title", e.target.value)} />
      </label>
      <div className="planner-fields">
        <label>题材<input value={draft.genre || ""} maxLength={200} onChange={e => field("genre", e.target.value || null)} placeholder="人像 / 街拍 / 风光…" />
        </label>
        <label>计划状态<select aria-label="计划状态" value={draft.status} onChange={e => field("status", e.target.value as PlanContent["status"])}>{Object.entries(statusNames).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
        </label>
        <label className="planner-span">审美目标<PaperWriting aria-label="审美目标" value={draft.aesthetic || ""} maxLength={20000} onChange={e => field("aesthetic", e.target.value || null)} placeholder="想保留的气氛、光线、色彩" />
        </label>
        <label className="planner-span">器材（每行一项）<PaperWriting aria-label="器材（每行一项）" value={draft.equipment.join("\n")} onChange={e => field("equipment", e.target.value.split("\n").slice(0, 100).map(v => v.slice(0, 500)))} />
        </label>
        <label>地点<input value={draft.location?.name || ""} maxLength={500} onChange={e => field("location", { name: e.target.value || null, latitude: draft.location?.latitude ?? null, longitude: draft.location?.longitude ?? null, placeId: draft.location?.placeId ?? null, spotId: draft.location?.spotId ?? null })} />
        </label>
        <button className="planner-location-picker" aria-haspopup="dialog" onClick={e=>openLocations?.(e.currentTarget)}>选择地点与机位 ↗</button>
        <div className="planner-coordinates">{([["latitude", "纬度", -90, 90], ["longitude", "经度", -180, 180]] as const).map(([key, name, min, max]) => <label key={key}>{name}<input aria-label={name} type="number" min={min} max={max} step="any" value={draft.location?.[key] ?? ""} onChange={e => field("location", { name: draft.location?.name ?? null, latitude: draft.location?.latitude ?? null, longitude: draft.location?.longitude ?? null, placeId: draft.location?.placeId ?? null, spotId: draft.location?.spotId ?? null, [key]: e.target.value === "" ? null : Number(e.target.value) })} />
        </label>)}</div>{([["departureAt", "出发时间"], ["shootStart", "拍摄开始"], ["shootEnd", "拍摄结束"]] as const).map(([key, name]) => <label key={key}>{name}<input aria-label={name} type="datetime-local" value={localTime(draft[key])} onChange={e => field(key, e.target.value ? `${e.target.value}:00+08:00` : null)} />
        </label>)}</div>
    </div>{planSections.map((section, index) => <Section key={section} section={section} index={index} />)}</>;
}
function Section({ section, index }: { section: PlanBlock["section"]; index: number; }) {
  const { editor, state, select } = usePlanner();
  const blocks = state!.draft.blocks.filter(b => b.section === section).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  function add(type: PlanBlock["type"], assetId: string | null = null) { const block: PlanBlock = { id: crypto.randomUUID(), section, type, order: Math.max(-1, ...blocks.map(b => b.order)) + 1, layout: { x: 0, y: 0, width: 1 }, text: "", assetId, locked: false, items: [] }; editor!.edit(d => { d.blocks.push(block); }); select({ blockId: block.id, assetId, annotationId: null }); }
  return <section className="planner-section" data-section={section} aria-label={sectionNames[section]}>
    <header>
      <span>{String(index + 1).padStart(2, "0")}</span>
      <h2>{sectionNames[section]}</h2>
      <button type="button" onClick={() => add("text")}>{section==="theme"?"＋ 场景":"＋ 文字"}</button>
      <button type="button" onClick={() => add("checklist")}>＋ 清单</button>
    </header>
    <ImageUpload section={section} onDone={asset => add("image", asset.id)} />
    <div className="planner-canvas">{blocks.map((block, i) => <Block key={block.id} block={block} ordinal={i} siblings={blocks} />)}{!blocks.length && <p className="planner-section-empty">留一点空白，也可以从这里开始。</p>}</div>
  </section>;
}
function Block({ block, ordinal, siblings }: { block: PlanBlock; ordinal: number; siblings: PlanBlock[]; }) {
  const { editor, select, selection } = usePlanner(); const [preview,setPreview]=useState<PlanBlock["layout"]|null>(null); const drag = useRef<{ pointer:number; x: number; y: number; layout: PlanBlock["layout"]; width: number; mode: "move" | "resize"; } | null>(null);
  function update(fn: (b: PlanBlock) => void) { editor!.edit(d => { const b = d.blocks.find(v => v.id === block.id); if (b) fn(b); }); }
  function cancel(e?:PointerEvent<HTMLButtonElement>){drag.current=null;setPreview(null);if(e?.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);}
  function begin(e: PointerEvent<HTMLButtonElement>, mode: "move" | "resize") { if (drag.current||!e.isPrimary||e.button !== 0) return; const width = e.currentTarget.closest(".planner-block")!.getClientRects()[0].width / block.layout.width;if(!width)return;e.preventDefault();drag.current = { pointer:e.pointerId,x: e.clientX, y: e.clientY, layout: { ...block.layout }, width, mode }; e.currentTarget.setPointerCapture(e.pointerId); select({ blockId: block.id, assetId: block.assetId, annotationId: null }); }
  function geometry(start:NonNullable<typeof drag.current>,x:number,y:number){const dx=(x-start.x)/start.width,dy=y-start.y;return start.mode==='move'?{...start.layout,x:Math.max(0,Math.min(1-start.layout.width,start.layout.x+dx)),y:Math.max(0,Math.min(10000,start.layout.y+dy))}:{...start.layout,width:Math.max(.15,Math.min(1-start.layout.x,start.layout.width+dx))};}
  function move(e:PointerEvent<HTMLButtonElement>){const start=drag.current;if(start?.pointer===e.pointerId)setPreview(geometry(start,e.clientX,e.clientY));}
  function finish(e:PointerEvent<HTMLButtonElement>){const start=drag.current;if(start?.pointer!==e.pointerId)return;const next=geometry(start,e.clientX,e.clientY);cancel(e);update(b=>{b.layout=next;});}
  function keyboard(e:KeyboardEvent<HTMLButtonElement>,mode:'move'|'resize'){
    if(e.key==='Escape'&&drag.current){e.preventDefault();e.stopPropagation();drag.current=null;setPreview(null);return;}
    const step=e.shiftKey?.05:.01,dx=e.key==='ArrowLeft'?-step:e.key==='ArrowRight'?step:0,dy=e.key==='ArrowUp'?-(e.shiftKey?30:6):e.key==='ArrowDown'?(e.shiftKey?30:6):0;if(!dx&&!dy)return;e.preventDefault();update(b=>{b.layout=mode==='move'?{...b.layout,x:Math.max(0,Math.min(1-b.layout.width,b.layout.x+dx)),y:Math.max(0,Math.min(10000,b.layout.y+dy))}:{...b.layout,width:Math.max(.15,Math.min(1-b.layout.x,b.layout.width+dx))};});
  }
  function reorder(direction: number) { const neighbor = siblings[ordinal + direction]; if (!neighbor) return; editor!.edit(d => { const a = d.blocks.find(b => b.id === block.id)!, b = d.blocks.find(v => v.id === neighbor.id)!; const order = a.order; a.order = b.order; b.order = order; if (a.order === b.order) { siblings.forEach((v, i) => { d.blocks.find(item => item.id === v.id)!.order = i * 2; }); a.order = (ordinal + direction) * 2; b.order = ordinal * 2; } }); }
  const layout=preview||block.layout;
  return <article className={`planner-block ${selection.blockId === block.id ? "is-selected" : ""}`} data-page-anchor={`block-${block.id}`} data-block-id={block.id} data-y={layout.y} style={{ "--block-x": `${layout.x * 100}%`, "--block-y": `${Math.min(120, Math.max(0,layout.y - (siblings[ordinal-1]?.layout.y || 0)))}px`, "--block-width": `${layout.width * 100}%` } as CSSProperties} onFocus={e => {if(!(e.target as Element).closest(".planner-image-editor"))select({ blockId: block.id, assetId: block.assetId, annotationId: null });}}>
    <div className="planner-block-head">
      <button type="button" className="planner-drag" aria-label={`拖动内容块 ${ordinal + 1}`} onPointerDown={e => begin(e, "move")} onPointerMove={move} onPointerUp={finish} onPointerCancel={cancel} onLostPointerCapture={()=>{if(drag.current){drag.current=null;setPreview(null);}}} onKeyDown={e=>keyboard(e,"move")}>⠿ 移动</button>
      <button type="button" aria-label={`选取${block.section==="theme"?"场景":"内容块"} ${ordinal+1}`} onClick={()=>select({blockId:block.id,assetId:block.assetId,annotationId:null})}>{block.section==="theme"?"场景":"内容"} {ordinal+1}</button><span>{({ text: "文字", image: "图片", checklist: "清单" })[block.type]} {ordinal + 1}</span>
      <label className="planner-inline">
        <input type="checkbox" checked={block.locked} onChange={e => update(b => { b.locked = e.target.checked; })} />协作锁定</label>
      <button type="button" aria-label={`删除内容块 ${ordinal + 1}`} onClick={() => editor!.edit(d => { d.blocks = d.blocks.filter(b => b.id !== block.id); if (block.assetId && !d.blocks.some(b => b.assetId === block.assetId)) d.annotations = d.annotations.filter(a => a.assetId !== block.assetId); })}>删除</button>
    </div>{block.type === "image" && <AnnotatedImage key={block.assetId} block={block} />}<label>{block.type === "image" ? "图旁说明" : block.type === "checklist" ? "清单标题或说明" : "正文"}<PaperWriting aria-label={`${sectionNames[block.section]} ${block.type === "image" ? "图旁说明" : "正文"} ${ordinal + 1}`} value={block.text} maxLength={20000} rows={block.type === "text" ? 5 : 2} onChange={e => update(b => { b.text = e.target.value; })} />
    </label>{block.type === "checklist" && <div className="planner-checklist">{block.items.map((item, i) => <div key={item.id}>
      <input aria-label={`事项 ${i + 1} 完成`} type="checkbox" checked={item.checked} onChange={e => update(b => { b.items.find(v => v.id === item.id)!.checked = e.target.checked; })} />
      <PaperWriting aria-label={`事项 ${i + 1}`} value={item.text} maxLength={2000} onChange={e => update(b => { b.items.find(v => v.id === item.id)!.text = e.target.value; })} />
      <button type="button" onClick={() => update(b => { b.items = b.items.filter(v => v.id !== item.id); })}>移除</button>
    </div>)}<button type="button" disabled={block.items.length >= 200} onClick={() => update(b => { b.items.push({ id: crypto.randomUUID(), text: "", checked: false }); })}>＋ 事项</button>
    </div>}<details className="planner-layout">
      <summary>排版与阅读顺序</summary>
      <small>拖动移动柄或右下角调整；聚焦后用方向键，Shift 加大步幅。</small>
      <button type="button" disabled={ordinal === 0} onClick={() => reorder(-1)}>阅读顺序前移</button>
      <button type="button" disabled={ordinal === siblings.length - 1} onClick={() => reorder(1)}>阅读顺序后移</button>
    </details>
    <button type="button" className="planner-resize" aria-label={`拖动宽度 ${ordinal + 1}`} onPointerDown={e => begin(e, "resize")} onPointerMove={move} onPointerUp={finish} onPointerCancel={cancel} onLostPointerCapture={()=>{if(drag.current){drag.current=null;setPreview(null);}}} onKeyDown={e=>keyboard(e,"resize")}>↔</button>
  </article>;
}
