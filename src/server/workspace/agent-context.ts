import "server-only";
import sharp from "sharp";
import type { AgentInput } from "../../domain/workspace/agent";
import type { KnowledgeContext } from "../../domain/workspace/knowledge";
import { canonicalGenre, privateContextSchema } from "../../domain/workspace/library";
import type { ShootPlan } from "../../domain/workspace/plans";
import type { TargetFacts } from "../../domain/workspace/target-facts";
import { getAsset } from "./assets";
import { WorkspaceError } from "./errors";
import type { ChatMessage } from "./model";
import { assetIds, notFound } from "./plans";

export function validateSelection(plan: ShootPlan, input: AgentInput) {
  if (input.selection.blockIds.some(id => !plan.blocks.some(b => b.id === id)) || input.selection.annotationIds.some(id => !plan.annotations.some(a => a.id === id)) || input.selection.imageIds.some(id => !assetIds(plan).includes(id))) throw notFound();
  if (input.scope.imageIds.some(id => !assetIds(plan).includes(id))) throw notFound();
  if (input.scope.blockIds.some(id => !plan.blocks.some(b => b.id === id)) || input.scope.annotationIds.some(id => !plan.annotations.some(a => a.id === id))) throw notFound();
}
export function planContext(plan: ShootPlan, input: AgentInput) {
  const selected = new Set(input.selection.blockIds);
  const images = new Set(input.selection.imageIds);
  for (const a of plan.annotations.filter(a => input.selection.annotationIds.includes(a.id))) images.add(a.assetId);
  for (const b of plan.blocks.filter(b => selected.has(b.id) && b.assetId)) images.add(b.assetId!);
  return { id: plan.id, version: plan.version, title: plan.title, genre: plan.genre, aesthetic: plan.aesthetic, equipment: plan.equipment, location: plan.location, departureAt: plan.departureAt, shootStart: plan.shootStart, shootEnd: plan.shootEnd, timezone: plan.timezone, status: plan.status,
    blocks: plan.blocks.map(b => selected.has(b.id) || images.has(b.assetId ?? "") ? b : { id: b.id, section: b.section, type: b.type, locked: b.locked, order: b.order, layout: b.layout, textPreview: b.text.slice(0, 100) }), annotations: plan.annotations.filter(a => input.selection.annotationIds.includes(a.id) || images.has(a.assetId)), selection: input.selection, mode: input.mode, scope: input.scope };
}
export function retrievalContexts(plan: ShootPlan, facts?: TargetFacts | null) {
  const canonical = canonicalGenre(plan.genre ?? "");
  const genre = ["portrait", "landscape", "street"].includes(canonical) ? canonical as KnowledgeContext["genre"] : null;
  const hours = facts?.hours ?? [], distinct = (values: string[]) => [...new Set(values)];
  const metricKnown = (name: "cloudTotal" | "visibility" | "precipitation") => hours.length > 0 && hours.every(h => h.weather[name].state === "ok" && h.weather[name].value !== null);
  const phases = hours.length ? distinct(hours.map(h => h.light.phase)) : [];
  const characters = hours.length ? distinct(hours.map(h => h.light.character)) : [];
  if (hours.length && !metricKnown("cloudTotal")) characters.push("unknown");
  const weather: string[] = [];
  if (metricKnown("visibility") && hours.every(h => h.weather.visibility.value! >= 10000)) weather.push("clear-distance");
  if (metricKnown("precipitation") && hours.every(h => h.weather.precipitation.value! > 0)) weather.push("rain-forecast");
  if (hours.length && !weather.length) weather.push("unknown");
  const seasons = distinct((facts?.days ?? []).map(d => {
    const month = Number(d.target.localDate.slice(5, 7));
    return month >= 3 && month <= 5 ? "spring" : month >= 6 && month <= 8 ? "summer" : month >= 9 && month <= 11 ? "autumn" : "winter";
  }));
  const privateContext = privateContextSchema.parse({ genres: canonical ? [canonical] : [], equipment: plan.equipment, aesthetics: plan.aesthetic ? [plan.aesthetic] : [], phases, weather, seasons });
  const publicContext: KnowledgeContext | null = genre ? { genre, phases, characters: distinct(characters), weather, equipment: plan.equipment, aesthetics: plan.aesthetic ? [plan.aesthetic] : [], risks: distinct(hours.flatMap(h => h.risks.map(r => r.code))) } : null;
  return { privateContext, publicContext };
}
/** Compact meteorological metrics remain untouched, with source IDs and all null/state/risk fields. Raw snapshots stay in persisted evidence. */
export function compactFacts(facts: TargetFacts) {
  return { version: facts.version, rulesVersion: facts.rulesVersion, generatedAt: facts.generatedAt, timezone: facts.timezone, request: facts.request, status: facts.status, reasons: facts.reasons, priority: facts.priority,
    days: facts.days.map(d => ({ target: d.target, coverage: d.coverage, reasons: d.reasons, solar: d.solar, mode: d.mode, cacheStatus: d.cacheStatus, warnings: d.warnings,
      sources: d.snapshots.map(s => ({ source: s.source, adapterVersion: s.adapterVersion, grid: s.grid })),
      risks: [...new Map(d.hours.flatMap(h => h.risks).map(r => [JSON.stringify(r), r])).values()],
      light: d.hours.map(h => ({ start: h.start, end: h.end, phase: h.light.phase, character: h.light.character, sourceIds: h.light.sourceIds, limitations: h.light.limitations })),
      metrics: Object.fromEntries((["weather", "air"] as const).map(group => [group, Object.fromEntries(Object.keys(d.hours[0]?.[group] ?? {}).map(key => {
        const values = d.hours.map(h => ({ start: h.start, end: h.end, metric: (h[group] as Record<string, { value: number | null; state: string; sourceIds: string[] }>)[key] }));
        const available = values.flatMap(v => v.metric.value === null ? [] : [v.metric.value]);
        const nonOk: { start: string; end: string; state: string; sourceIds: string[] }[] = [];
        for (const v of values.filter(v => v.metric.state !== "ok")) {
          const previous = nonOk.at(-1);
          if (previous && previous.end === v.start && previous.state === v.metric.state && JSON.stringify(previous.sourceIds) === JSON.stringify(v.metric.sourceIds)) previous.end = v.end;
          else nonOk.push({ start: v.start, end: v.end, state: v.metric.state, sourceIds: v.metric.sourceIds });
        }
        return [key, { aggregation: "target-day-selected-hour-range", min: available.length ? Math.min(...available) : null, max: available.length ? Math.max(...available) : null, sourceIds: [...new Set(values.flatMap(v => v.metric.sourceIds))], coverage: values.length, available: available.length,
          nonOk }];
      }))])),
    })) };
}
/** Same authorization boundary for initial selection and read_image tool. Normalize transient pixels to browser EXIF orientation. */
export async function readPlanImage(ownerId: string, plan: ShootPlan, id: string) {
  if (!assetIds(plan).includes(id)) throw notFound();
  const image = await getAsset(ownerId, id);
  const rotated = await sharp(image.bytes).rotate().toBuffer({ resolveWithObject: true });
  return { bytes: rotated.data, mimeType: image.asset.mimeType, metadata: { assetId: id, caption: image.asset.metadata.caption, source: image.asset.metadata.source, width: rotated.info.width, height: rotated.info.height, annotations: plan.annotations.filter(a => a.assetId === id), blocks: plan.blocks.filter(b => b.assetId === id).map(b => ({ id: b.id, text: b.text, layout: b.layout })) } };
}
export async function imageParts(ownerId: string, plan: ShootPlan, ids: string[], sent: Set<string>, budget: { bytes: number }) {
  const parts: Exclude<ChatMessage["content"], string | null> = [];
  for (const id of [...new Set(ids)]) {
    if (sent.has(id)) { parts.push({ type: "text", text: JSON.stringify({ assetId: id, alreadyAnalyzedThisTurn: true }) }); continue; }
    if (sent.size >= 4) throw new WorkspaceError("MODEL_BUDGET_EXCEEDED", 413, "单轮最多分析4张图片");
    const image = await readPlanImage(ownerId, plan, id);
    budget.bytes += image.bytes.length;
    if (budget.bytes > 8 * 1024 * 1024) throw new WorkspaceError("MODEL_BUDGET_EXCEEDED", 413, "本轮图片总大小超过8MB");
    sent.add(id); parts.push({ type: "text", text: JSON.stringify(image.metadata) }, { type: "image_url", image_url: { url: `data:${image.mimeType};base64,${image.bytes.toString("base64")}` } });
  }
  return parts;
}
/** A subsequent model call keeps image captions/observations and tool transcript but never resends pixel bytes. */
export function stripPixels(messages: ChatMessage[]): ChatMessage[] {
  return messages.map(m => ({ ...m, content: Array.isArray(m.content) ? m.content.filter(p => p.type !== "image_url") : m.content }));
}
