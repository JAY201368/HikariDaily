import { handleAssets } from "@/server/workspace/plan-routes";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export const GET = async (request: Request, context: Context) => handleAssets("get", request, (await context.params).id);
export const DELETE = async (request: Request, context: Context) => handleAssets("delete", request, (await context.params).id);
