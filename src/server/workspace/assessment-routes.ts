import "server-only";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { markNotificationSchema } from "../../domain/workspace/assessments";
import { requireAccount } from "./auth";
import { listAssessments, listNotifications, manualRecheck, markNotification, runAssessmentBatch } from "./assessments";
import { WorkspaceError } from "./errors";
import { json, mutation, readJson, route } from "./http";
import { parse } from "./plans";
export function handleAssessments(request: Request, planId: string) {
  return route(async () => {
    if (request.method === "POST") await mutation(request, "assessment", 20);
    const { id } = await requireAccount(request);
    return json(request.method === "GET" ? await listAssessments(id, planId, Object.fromEntries(new URL(request.url).searchParams)) : await manualRecheck(id, planId, await readJson(request), { signal: request.signal }));
  });
}
export function handleNotifications(request: Request) {
  return route(async () => {
    if (request.method === "PATCH") await mutation(request, "notifications");
    const { id } = await requireAccount(request);
    if (request.method === "GET") {
      const p = new URL(request.url).searchParams;
      const input = parse(z.strictObject({ planId: z.uuid().optional(), unread: z.enum(["0", "1"]).optional(), limit: z.coerce.number().int().min(1).max(100).optional(), offset: z.coerce.number().int().min(0).max(100000).optional() }), Object.fromEntries(p));
      return json(await listNotifications(id, { ...input, unread: input.unread === "1" }));
    }
    const input = parse(markNotificationSchema, await readJson(request)); return json(await markNotification(id, input.id, input.read));
  });
}
export function authorizeJobs(request: Request) {
  const secret = process.env.HIKARI_JOB_SECRET;
  // Require an operator-generated >=256-bit token; no insecure development default.
  if (!secret || !/^[A-Za-z0-9_+/=-]{43,256}$/.test(secret) || new Set(secret).size < 12) throw new WorkspaceError("JOB_SECRET_REQUIRED", 503, "后台任务鉴权尚未配置");
  const supplied = request.headers.get("authorization") ?? "";
  const expected = Buffer.from(`Bearer ${secret}`), actual = Buffer.from(supplied);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new WorkspaceError("UNAUTHORIZED", 401, "后台任务鉴权失败");
}
export function handleInternalJobs(request: Request) {
  return route(async () => { authorizeJobs(request); return json(await runAssessmentBatch({ signal: request.signal, limit: 3, maxDurationMs: 90000 })); });
}
