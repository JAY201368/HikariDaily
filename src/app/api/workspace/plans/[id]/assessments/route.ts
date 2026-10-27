import { handleAssessments } from "@/server/workspace/assessment-routes";
export const runtime = "nodejs";
export const maxDuration = 120;
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) { return handleAssessments(request, (await context.params).id); }
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) { return handleAssessments(request, (await context.params).id); }
