import { handleNotifications } from "@/server/workspace/assessment-routes";
export const runtime = "nodejs";
export const GET = handleNotifications;
export const PATCH = handleNotifications;
