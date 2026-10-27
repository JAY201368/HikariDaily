import { handleInternalJobs } from "@/server/workspace/assessment-routes";
export const runtime = "nodejs";
export const maxDuration = 120;
export const POST = handleInternalJobs;
