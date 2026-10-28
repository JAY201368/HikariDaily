import "server-only";
import { createPlanDraft, getPlanDraft, stashPlanDraft, commitPlanDraft, revisePlanDraft } from "./drafts";
import { requireAccount } from "./auth";
import { collectOrphanAssets, deleteAsset, getAsset, readImageBody, uploadAsset } from "./assets";
import { json, mutation, readJson, route } from "./http";
import { applyPlanOperations, createPlan, deletePlan, getPlan, listPlanRevisions, listPlans, parse, revisePlan } from "./plans";
import { invalid } from "./errors";
import { z } from "zod";

export function handlePlans(action: "list" | "create" | "get" | "apply" | "delete" | "history" | "revise" | "draft-create" | "draft-get" | "draft-stash" | "draft-commit" | "draft-revise", request: Request, id?: string) {
    return route(async () => {
        if (!["list", "get", "history", "draft-get"].includes(action)) await mutation(request, "plans", 120);
        const { id: ownerId } = await requireAccount(request);
        if (action === "list") {
            const params = new URL(request.url).searchParams;
            const input = parse(z.object({ search: z.string().max(200).optional(), status: z.enum(["draft", "scheduled", "completed", "cancelled", "archived"]).optional(), limit: z.coerce.number().int().min(1).max(100).optional(), offset: z.coerce.number().int().min(0).max(100000).optional() }).strict(), Object.fromEntries(params));
            return json(await listPlans(ownerId, input));
        }
        if (action === "draft-get") return json(await getPlanDraft(ownerId, id!));
        if (action === "get") return json(await getPlan(ownerId, id!));
        if (action === "history") return json(await listPlanRevisions(ownerId, id!));
        const input = await readJson(request, 1024 * 1024);
        if (action === "draft-create") return json(await createPlanDraft(ownerId, input), 201);
        if (action === "draft-stash") return json(await stashPlanDraft(ownerId, id!, input));
        if (action === "draft-commit") return json(await commitPlanDraft(ownerId, id!, input));
        if (action === "draft-revise") return json(await revisePlanDraft(ownerId, id!, input));
        if (action === "create") return json(await createPlan(ownerId, input), 201);
        if (action === "apply") return json(await applyPlanOperations(ownerId, id!, input));
        if (action === "delete") return json(await deletePlan(ownerId, id!, input));
        return json(await revisePlan(ownerId, id!, input));
    });
}
export function handleAssets(action: "upload" | "get" | "delete", request: Request, id?: string) {
    return route(async () => {
        if (action !== "get") await mutation(request, "assets", 60);
        const { id: ownerId } = await requireAccount(request);
        if (action === "get") {
            const { asset, bytes } = await getAsset(ownerId, id!);
            if (new URL(request.url).searchParams.get("metadata") === "1") return json(asset);
            return new Response(new Uint8Array(bytes), { headers: { "Content-Type": asset.mimeType, "Content-Length": String(bytes.length), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": `inline; filename="${asset.id}.${asset.mimeType === "image/jpeg" ? "jpg" : asset.mimeType.split("/")[1]}"` } });
        }
        if (action === "delete") return json(await deleteAsset(ownerId, id!, await readJson(request)));
        let metadata: unknown = {};
        try { if (request.headers.has("x-asset-metadata")) metadata = JSON.parse(decodeURIComponent(request.headers.get("x-asset-metadata")!)); } catch { throw invalid(); }
        const input = { id: request.headers.get("x-asset-id"), operationId: request.headers.get("x-operation-id"), baseVersion: request.headers.has("x-base-version") ? Number(request.headers.get("x-base-version")) : -1, metadata };
        const bytes = await readImageBody(request);
        await collectOrphanAssets(ownerId);
        const result = await uploadAsset(ownerId, input, bytes, request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "");
        return json(result, 201);
    });
}
