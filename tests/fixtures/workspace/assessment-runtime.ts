/** Explicit deterministic test injection; production worker never imports this module. */
import { getTargetFacts } from "../../../src/server/workspace/target-facts";
import { parseGfs } from "../../../src/server/providers/open-meteo";
import { shanghaiDayBounds } from "../../../src/domain/time";
import { openMeteoFixture, SOURCE_TARGET } from "../weather-sources";
import type { ModelTransport } from "../../../src/server/workspace/transport";
import type { KnowledgeEvidence } from "../../../src/domain/workspace/knowledge";
import type { LibraryEntry } from "../../../src/domain/workspace/library";
export const assessmentFacts: typeof getTargetFacts = input => getTargetFacts(input, { load: async target => {
  const raw = openMeteoFixture(48);
  const shift = (shanghaiDayBounds(target.localDate).start - shanghaiDayBounds(SOURCE_TARGET.localDate).start) / 1000;
  raw.hourly.time = raw.hourly.time.map(t => t + shift);
  return { snapshots: [parseGfs(raw, target, Date.now())], mode: "live", cacheStatus: "degraded", warnings: ["Explicit synthetic worker-test forecast; backup disabled"] };
} });
export function assessmentResponse(body: unknown, conclusion = "feasible", reasons = ["按计划安排窗边人像，并保留主体与背景的层次。"]): unknown {
  const input = JSON.parse((body as { messages: { role: string; content: string }[] }).messages.find(m => m.role === "user")!.content) as { knowledge: KnowledgeEvidence[]; private: LibraryEntry[] };
  return { choices: [{ message: { content: JSON.stringify({ conclusion, reasons, adjustments: ["将备用拍摄点放在有遮雨处。"], knowledge: input.knowledge.map(e => ({ sourceId: e.source.id, chunkId: e.id, version: e.source.version })), private: input.private.map(e => ({ kind: e.content.kind, id: e.id, version: e.version })) }) } }], usage: { total_tokens: 10 } };
}
export const assessmentTransport: ModelTransport = async (_url, _key, body, _signal, authorize) => { await authorize?.(() => {}); return assessmentResponse(body); };
