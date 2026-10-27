import { handlePlans } from "@/server/workspace/plan-routes";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export const GET = async (request: Request, context: Context) => handlePlans("history", request, (await context.params).id);
export const POST = async (request: Request, context: Context) => handlePlans("revise", request, (await context.params).id);
