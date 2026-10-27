import { handlePlans } from "@/server/workspace/plan-routes";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export const GET = async (request: Request, context: Context) => handlePlans("get", request, (await context.params).id);
export const PATCH = async (request: Request, context: Context) => handlePlans("apply", request, (await context.params).id);
export const DELETE = async (request: Request, context: Context) => handlePlans("delete", request, (await context.params).id);
