import "server-only";
import { agentRequestSchema } from "../../domain/workspace/agent";
import { requireAccount } from "./auth";
import { acceptAgentProposal, listAgentTurns, runAgentTurn } from "./agent";
import { json, mutation, readJson, route } from "./http";
import { parse } from "./plans";
export function handleAgent(request: Request, planId: string) {
  return route(async () => {
    if (request.method === "POST") await mutation(request, "agent", 30);
    const { id: ownerId } = await requireAccount(request);
    if (request.method === "GET") return json(await listAgentTurns(ownerId, planId));
    const body = parse(agentRequestSchema, await readJson(request, 256 * 1024));
    return json(body.action === "accept" ? await acceptAgentProposal(ownerId, planId, body.input) : await runAgentTurn(ownerId, planId, body.input, { signal: request.signal }));
  });
}
