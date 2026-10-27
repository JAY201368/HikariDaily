import "server-only";
import { z } from "zod";
import { requireAccount } from "./auth";
import { json, mutation, readJson, route } from "./http";
import { deleteFeedback, listFeedback, saveFeedback } from "./feedback";
import { extractFeedbackCandidates } from "./feedback-extraction";
import { libraryMutationSchema, libraryKindSchema } from "../../domain/workspace/library";
import { getLibraryEntry, listLibraryVersions, mutateLibrary, searchLibrary } from "./library";
import { parse } from "./plans";
import { invalid } from "./errors";

export function handleFeedback(method: "GET" | "POST" | "PATCH" | "DELETE", request: Request, planId: string) {
  return route(async () => {
    if (method !== "GET") await mutation(request, "feedback", 60);
    const { id: ownerId } = await requireAccount(request);
    if (method === "GET") return json(await listFeedback(ownerId, planId));
    const raw = await readJson(request, 256 * 1024);
    if (method === "DELETE") return json(await deleteFeedback(ownerId, planId, raw));
    if (method === "POST") {
      const body = parse(z.strictObject({ action: z.enum(["save", "extract"]), input: z.unknown() }), raw);
      if (body.action === "extract") return json(await extractFeedbackCandidates(ownerId, planId, body.input, { signal: request.signal }));
      return json(await saveFeedback(ownerId, planId, body.input), 201);
    }
    return json(await saveFeedback(ownerId, planId, raw));
  });
}
export function handleLibrary(method: "GET" | "POST" | "PATCH" | "DELETE", request: Request) {
  return route(async () => {
    if (method !== "GET") await mutation(request, "library", 120);
    const { id: ownerId } = await requireAccount(request);
    if (method === "GET") {
      const params = Object.fromEntries(new URL(request.url).searchParams);
      if ("id" in params) { const filter = parse(z.strictObject({ id: z.uuid(), kind: libraryKindSchema, history: z.literal("1").optional() }), params); return json(await (filter.history ? listLibraryVersions(ownerId, filter.kind, filter.id) : getLibraryEntry(ownerId, filter.kind, filter.id))); }
      return json(await searchLibrary(ownerId, params));
    }
    const input = parse(libraryMutationSchema, await readJson(request, 256 * 1024));
    const allowed = method === "POST" ? ["create", "candidate", "adopt", "merge", "reuse"] : method === "PATCH" ? ["update", "withdraw"] : ["delete"];
    if (!allowed.includes(input.action)) throw invalid();
    return json(await mutateLibrary(ownerId, input), method === "POST" ? 201 : 200);
  });
}
