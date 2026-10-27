import { handleAgent } from "@/server/workspace/agent-routes";
export const runtime = "nodejs";
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) { return handleAgent(request, (await context.params).id); }
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) { return handleAgent(request, (await context.params).id); }
