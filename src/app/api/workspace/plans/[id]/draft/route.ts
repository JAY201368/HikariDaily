import { handlePlans } from "@/server/workspace/plan-routes";
export const runtime = "nodejs";
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) { return handlePlans("draft-get", request, (await context.params).id); }
export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) { return handlePlans("draft-stash", request, (await context.params).id); }
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) { return handlePlans("draft-revise", request, (await context.params).id); }
