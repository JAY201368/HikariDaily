import { handleKnowledge } from "../../../../server/workspace/advice-routes";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (request: Request) => handleKnowledge(request);
