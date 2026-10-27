import { handleLibrary } from "@/server/workspace/library-routes";
export const runtime = "nodejs";
export const GET = (request: Request) => handleLibrary("GET", request);
export const POST = (request: Request) => handleLibrary("POST", request);
export const PATCH = (request: Request) => handleLibrary("PATCH", request);
export const DELETE = (request: Request) => handleLibrary("DELETE", request);
