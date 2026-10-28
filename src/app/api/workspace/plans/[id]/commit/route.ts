import { handlePlans } from "@/server/workspace/plan-routes";
export const runtime = "nodejs";
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) { return handlePlans("draft-commit", request, (await context.params).id); }
