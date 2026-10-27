import { handleAssets } from "@/server/workspace/plan-routes";
export const runtime = "nodejs";
export const POST = (request: Request) => handleAssets("upload", request);
