import { z } from "zod";
import { writeIdentitySchema } from "./plans";

const id = z.uuid();
const text = z.string().max(12000);
const tags = z.array(z.string().min(1).max(100)).max(30);
const instant = z.iso.datetime({ offset: true }).nullable();
export function canonicalGenre(value: string): string { return ({ 人像: "portrait", 风光: "landscape", 街拍: "street" } as Record<string, string>)[value] ?? value; }
export const privateConditionsSchema = z.strictObject({
  genres: tags.default([]), seasons: tags.default([]), weather: tags.default([]), equipment: tags.default([]),
  phases: tags.default([]), aesthetics: tags.default([]),
});
export const privateContextSchema = privateConditionsSchema;
export const recordedLocationSchema = z.strictObject({
  name: z.string().max(500).nullable().default(null), latitude: z.number().min(-90).max(90).nullable().default(null),
  longitude: z.number().min(-180).max(180).nullable().default(null),
}).refine(v => (v.latitude === null) === (v.longitude === null), "coordinates require a pair");
const common = { label: z.string().min(1).max(300), text, conditions: privateConditionsSchema.default(() => privateConditionsSchema.parse({})), photos: z.array(id).max(20).default([]) };
const locationFields = {
  location: recordedLocationSchema.default(() => recordedLocationSchema.parse({})),
  direction: z.number().min(0).lt(360).nullable().default(null), obstructions: tags.default([]),
  access: z.strictObject({ conditions: z.string().max(3000).nullable().default(null), verifiedAt: instant.default(null), source: z.string().max(1000).nullable().default(null), confirmed: z.boolean().default(false) }).default(() => ({ conditions: null, verifiedAt: null, source: null, confirmed: false })),
};
export const libraryContentSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("memory"), ...common, memoryType: z.enum(["preference", "gear-habit", "observation", "experience"]) }),
  z.strictObject({ kind: z.literal("place"), ...common, ...locationFields }),
  z.strictObject({ kind: z.literal("spot"), ...common, ...locationFields, placeId: id.nullable().default(null) }),
]);
export const evidenceSchema = z.strictObject({ sourceKind: z.enum(["feedback", "plan", "draft"]), sourceId: id, version: z.number().int().positive(), field: z.string().min(1).max(100), quote: z.string().min(1).max(3000) });
export const feedbackContentSchema = z.strictObject({
  planVersion: z.number().int().positive(), assessmentId: id.nullable().default(null), assessmentVersion: z.number().int().positive().nullable().default(null),
  actualStart: instant.default(null), actualEnd: instant.default(null), actualPlace: recordedLocationSchema.nullable().default(null),
  actualPlacePrecision: z.enum(["unknown", "place", "spot"]).default("unknown"), actualDirection: z.number().min(0).lt(360).nullable().default(null),
  execution: z.enum(["completed", "partial", "cancelled", "not-recorded"]).default("not-recorded"),
  observations: text.default(""), adviceRating: z.number().int().min(1).max(5).nullable().default(null), reasons: z.array(z.string().max(3000)).max(30).default([]),
  photos: z.array(id).max(20).default([]),
}).refine(v => !v.actualStart || !v.actualEnd || Date.parse(v.actualEnd) >= Date.parse(v.actualStart), "end precedes start")
  .refine(v => (v.assessmentId === null) === (v.assessmentVersion === null), "assessment requires version");
export const saveFeedbackSchema = writeIdentitySchema.extend({ id, feedback: feedbackContentSchema }).strict();
export const deleteFeedbackSchema = writeIdentitySchema.extend({ id }).strict();
export const extractFeedbackSchema = writeIdentitySchema.extend({ id, planVersion: z.number().int().positive(), analyzeImages: z.boolean().default(false), imageIds: z.array(id).max(4).default([]) }).strict().refine(v => v.analyzeImages || !v.imageIds.length);
export const libraryKindSchema = z.enum(["memory", "place", "spot"]);
const target = { id, kind: libraryKindSchema };
export const libraryMutationSchema = z.discriminatedUnion("action", [
  writeIdentitySchema.extend({ action: z.enum(["create", "candidate"]), id, content: libraryContentSchema, source: evidenceSchema.nullable().default(null) }).strict(),
  writeIdentitySchema.extend({ action: z.literal("adopt"), ...target }).strict(),
  writeIdentitySchema.extend({ action: z.literal("update"), ...target, content: libraryContentSchema }).strict(),
  writeIdentitySchema.extend({ action: z.enum(["withdraw", "delete"]), ...target }).strict(),
  writeIdentitySchema.extend({ action: z.literal("merge"), ...target, sourceId: id, sourceVersion: z.number().int().positive() }).strict(),
  writeIdentitySchema.extend({ action: z.literal("reuse"), ...target, planId: id, planVersion: z.number().int().nonnegative(), baseDraftVersion: z.number().int().positive() }).strict(),
]);
export type LibraryContent = z.infer<typeof libraryContentSchema>;
export type PrivateContext = z.infer<typeof privateContextSchema>;
export type PrivateEvidence = z.infer<typeof evidenceSchema>;
export type LibraryKind = z.infer<typeof libraryKindSchema>;
export type FeedbackContent = z.infer<typeof feedbackContentSchema>;
export interface Feedback extends FeedbackContent { id: string; version: number; planId: string; createdAt: string; updatedAt: string }
export interface LibraryEntry {
  id: string; version: number; content: LibraryContent; status: "candidate" | "adopted" | "withdrawn";
  origin: "user-record" | "model-inference"; evidence: PrivateEvidence[]; planId: string | null;
  mergedInto: string | null; mergedSources: { id: string; version: number; content: LibraryContent; evidence: PrivateEvidence[] }[];
  ownPhotos: string[]; ownEvidence: PrivateEvidence[];
  generation: { model: string; configVersion: number; promptVersion: string; generatedAt: string; analyzedImageIds: string[]; sources: PrivateEvidence[]; metrics: { durationMs: number; usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } } | null } | null;
  createdAt: string; updatedAt: string;
}
/** Strict model output: citations are validated against the current saved source, never model assertions. */
export const extractionOutputSchema = z.strictObject({ candidates: z.array(z.strictObject({ content: libraryContentSchema, evidence: z.array(evidenceSchema).min(1).max(10) })).max(12) });
