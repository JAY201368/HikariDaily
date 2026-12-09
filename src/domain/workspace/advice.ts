/**
 * 文件作用：定义工作区个性化摄影建议的输入、约束、叙事与增强结果契约，包含知识引用、风险、胶片卡和快照一致性校验。
 *
 * 模块调用关系：
 * - 上游调用方：server/workspace/advice、advice-policy、advice-routes 和 home-advice 使用建议契约。
 * - 下游依赖：knowledge 校验知识来源、片段和引用，domain/schemas 校验时间与风险，shared/journal-editorial 定义胶片卡，snapshot 提供规范化快照编码。
 */
import { z } from "zod";
import { knowledgeReferenceSchema, knowledgeChunkSchema, knowledgeSourceSchema } from "./knowledge";
import { InstantSchema, LocalDateSchema, RiskNoteSchema } from "../schemas";
import { GenreFilmCardSchema } from "../../shared/journal-editorial";
import { canonicalSnapshot } from "./snapshot";
const plain = z.string().trim().min(4).max(320).refine(v => !/[<>\u0000-\u001f\u007f]/u.test(v), "仅允许纯文本");
export const adviceClaims = ["neutral", "direct-light", "diffuse-light", "night", "clear-distance", "rain-forecast", "sunset-future"] as const;
function facet(shortLimit: number) {
  return z.strictObject({ text: plain, short: plain.refine(v => Array.from(v).length <= shortLimit, "短文超出纸面预算"),
    factIds: z.array(z.string().max(100)).min(1).max(12),
    knowledge: z.array(knowledgeReferenceSchema).max(5), claims: z.array(z.enum(adviceClaims)).min(1).max(7),
  }).refine(v => v.text.split(/(?<=[。！？])/u).map(s => s.trim()).includes(v.short) && /[。！？]$/u.test(v.short), "短文须是全文中的完整原句");
}
/** Separate narrative only; cannot receive a GenreAdvice or mutate rules. */
export const genreNarrativeSchema = z.strictObject({
  timing: facet(52), light: facet(44), subject: facet(36), composition: facet(44),
  viewpoint: facet(44), alternative: facet(28), film: facet(45),
});
export const adviceNarrativeSchema = z.strictObject({ landscape: z.unknown().optional(), portrait: z.unknown().optional(), street: z.unknown().optional() });
export type GenreNarrative = z.infer<typeof genreNarrativeSchema>;
export type NarrativeFacet = GenreNarrative[keyof GenreNarrative];
export const ADVICE_PROMPT_VERSION = "advice-journal-v4";
export const ADVICE_QUALITY_VERSION = "quality-2026-10-v1";
export const adviceInputSchema = z.strictObject({ place: z.string().regex(/^geonames:[1-9]\d*$/) });
export const adviceContextSchema = z.strictObject({ ownerId: z.uuid(), configVersion: z.number().int().nonnegative(), enabled: z.boolean(), reason: z.string().nullable() });
export type AdviceContext = z.infer<typeof adviceContextSchema>;
export const adviceConstraintsSchema = z.strictObject({
  status: z.enum(["now", "upcoming", "passed", "none"]),
  timing: z.string(),
  limitations: z.array(z.string()),
  film: GenreFilmCardSchema.nullable(),
  dataNote: z.string().nullable(),
  risks: z.array(RiskNoteSchema),
});
export type AdviceConstraints = z.infer<typeof adviceConstraintsSchema>;
const enhancementSchema = z.strictObject({
  status: z.enum(["generated", "fallback"]), reason: z.string().nullable(), full: genreNarrativeSchema.nullable(),
  short: z.strictObject({ newspaper: z.string(), manual: z.strictObject({ timing: z.string(), light: z.string(), opportunity: z.string(), film: z.string(), alternative: z.string() }) }).nullable(),
  constraints: adviceConstraintsSchema,
  evidence: z.array(knowledgeChunkSchema.extend({ source: knowledgeSourceSchema })).max(36),
});
const snapshotSchema = z.strictObject({
  locationId: z.string().min(1), localDate: LocalDateSchema, projectedAt: InstantSchema,
  evidenceId: z.string().min(1), editionId: z.string().min(1).nullable(),
});
export const adviceResultSchema = z.strictObject({
  snapshot: snapshotSchema, factsHash: z.string().regex(/^[a-f0-9]{64}$/),
  enhancement: z.strictObject({ landscape: enhancementSchema, portrait: enhancementSchema, street: enhancementSchema }),
  metadata: z.strictObject({
    ownerId: z.uuid(), locationId: z.string(), localDate: LocalDateSchema, snapshotGeneratedAt: InstantSchema, generatedAt: InstantSchema,
    promptVersion: z.string(), qualityVersion: z.string(), configVersion: z.number().int().nonnegative().nullable(), model: z.string().nullable(),
    knowledgeVersions: z.array(z.strictObject({ sourceId: z.string(), version: z.number().int() })), durationMs: z.number().nullable(),
    usage: z.strictObject({ prompt_tokens: z.number().optional(), completion_tokens: z.number().optional(), total_tokens: z.number().optional() }).nullable(),
  }),
}).superRefine((result, ctx) => {
  const { snapshot, metadata } = result;
  let valid = metadata.locationId === snapshot.locationId && metadata.localDate === snapshot.localDate && metadata.snapshotGeneratedAt === snapshot.projectedAt;
  for (const x of Object.values(result.enhancement)) {
    const full = x.full;
    if (x.status === "fallback") valid &&= full === null && x.short === null && x.evidence.length === 0;
    else {
      valid &&= !!full && !!x.short && x.reason === null;
      if (full) {
        valid &&= canonicalSnapshot(x.short) === canonicalSnapshot({ newspaper: full.subject.short, manual: { timing: full.timing.short, light: full.light.short, opportunity: full.subject.short, film: full.film.short, alternative: full.alternative.short } });
        valid &&= Object.values(full).every(f => f.knowledge.every(k => x.evidence.some(e => e.id === k.chunkId && e.source.id === k.sourceId && e.source.version === k.version)));
      }
    }
  }
  if (!valid) ctx.addIssue({ code: "custom", message: "建议与事实或依据不匹配" });
});
export type GenreEnhancement = z.infer<typeof enhancementSchema>;
export type AdviceEnhancementResult = z.infer<typeof adviceResultSchema>;
