import { handlePlans } from "@/server/workspace/plan-routes";
export const runtime = "nodejs";
export const POST = (request: Request) => handlePlans("draft-create", request);
