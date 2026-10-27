import { handleFeedback } from "@/server/workspace/library-routes";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export const GET = async (request: Request, context: Context) => handleFeedback("GET", request, (await context.params).id);
export const POST = async (request: Request, context: Context) => handleFeedback("POST", request, (await context.params).id);
export const PATCH = async (request: Request, context: Context) => handleFeedback("PATCH", request, (await context.params).id);
export const DELETE = async (request: Request, context: Context) => handleFeedback("DELETE", request, (await context.params).id);
