import { handlePlans } from "@/server/workspace/plan-routes";
export const runtime = "nodejs";
export const GET = (request: Request) => handlePlans("list", request);
export const POST = (request: Request) => handlePlans("create", request);
