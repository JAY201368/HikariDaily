import { z } from "zod";
import { knowledgeReferenceSchema } from "./knowledge";
const plain = z.string().trim().min(4).max(320).refine(v => !/[<>\u0000-\u001f\u007f]/u.test(v), "仅允许纯文本");
export const adviceClaims = ["neutral", "direct-light", "diffuse-light", "night", "clear-distance", "rain-forecast", "sunset-future"] as const;
function facet(shortLimit: number) {
  return z.strictObject({ text: plain, short: plain.refine(v => Array.from(v).length <= shortLimit, "短文超出纸面预算"),
    factIds: z.array(z.string().max(100)).min(1).max(12),
    knowledge: z.array(knowledgeReferenceSchema).min(1).max(5), claims: z.array(z.enum(adviceClaims)).min(1).max(7),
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
export const ADVICE_PROMPT_VERSION = "advice-2026-10-v1";
export const ADVICE_QUALITY_VERSION = "quality-2026-10-v1";
export const adviceInputSchema = z.strictObject({ place: z.string().regex(/^geonames:[1-9]\d*$/) });
export type GenreEnhancement = {
  status: "generated" | "fallback";
  reason: string | null;
  full: GenreNarrative | null;
  short: { newspaper: string; manual: { timing: string; light: string; opportunity: string; film: string; alternative: string } } | null;
  /** Always render with the narrative: these values are owned by deterministic rules. */
  constraints: { when: string; status: string; timing: string; limitations: string[]; filmCaveat: string; dataNote: string | null; risks: import("../types").Briefing["interpretation"]["risks"] };
  evidence: import("./knowledge").KnowledgeEvidence[];
};
export type AdviceEnhancementResult = {
  baseBriefing: import("../types").Briefing;
  factsHash: string;
  enhancement: Record<"landscape" | "portrait" | "street", GenreEnhancement>;
  metadata: {
    locationId: string; localDate: string; snapshotGeneratedAt: string; generatedAt: string; rulesVersion: string;
    promptVersion: string; qualityVersion: string; configVersion: number | null; model: string | null;
    knowledgeVersions: { sourceId: string; version: number }[];
    durationMs: number | null; usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null;
  };
};
