/**
 * 文件作用：处理工作区摄影建议与公开知识搜索的 HTTP 请求，执行鉴权和限流并装配请求上下文。
 *
 * 模块调用关系：
 * - 上游调用方：/api/workspace/advice 与 /api/workspace/knowledge。
 * - 下游依赖：workspace/auth、http 处理账户与请求边界，briefing-service 读取日刊，advice 生成建议，knowledge/retrieval 查询公开资料。
 */
import "server-only";
import { z } from "zod";
import { isReadableJournal } from "../../shared/journal-read";
import { adviceInputSchema } from "../../domain/workspace/advice";
import { requireAccount } from "./auth";
import { invalid, WorkspaceError } from "./errors";
import { json, rateLimit, readJson, requireSameOrigin, route } from "./http";
import { getBriefing } from "../briefing-service";
import { enhanceJournalAdvice } from "./advice";
import { createPublicKnowledgeGateway, queryPublicKnowledge, type PublicKnowledgeGateway } from "./knowledge/retrieval";
import { GenreSchema } from "../../domain/schemas";
type KnowledgeDependencies = { knowledge?: PublicKnowledgeGateway };
export function handleAdvice(request: Request, dependencies: KnowledgeDependencies & {
  getBriefing?: typeof getBriefing; enhanceJournalAdvice?: typeof enhanceJournalAdvice;
} = {}) {
  return route(async () => {
    requireSameOrigin(request);
    const account = await requireAccount(request);
    await rateLimit(`advice:${account.id}`, 12);
    const input = adviceInputSchema.safeParse(await readJson(request)); if (!input.success) throw invalid();
    const base = await (dependencies.getBriefing ?? getBriefing)(input.data.place);
    if (!isReadableJournal(base.journal)) {
      throw new WorkspaceError(base.error?.code ?? "BRIEFING_UNAVAILABLE", base.status === 200 ? 503 : base.status, base.error?.message ?? "天气简报暂不可用");
    }
    return json(await (dependencies.enhanceJournalAdvice ?? enhanceJournalAdvice)(account.id, base.journal, {
      signal: request.signal, knowledge: dependencies.knowledge,
    }));
  });
}
/** Authenticated read-only shared evidence search. Private sources have a separate T04 boundary. */
export function handleKnowledge(request: Request, dependencies: KnowledgeDependencies = {}) {
  return route(async () => {
    await requireAccount(request);
    const params = Object.fromEntries(new URL(request.url).searchParams);
    const input = z.strictObject({ genre: GenreSchema, query: z.string().max(200).default("") }).safeParse(params); if (!input.success) throw invalid();
    const gateway = dependencies.knowledge ?? createPublicKnowledgeGateway();
    const result = await queryPublicKnowledge(gateway, {
      context: { genre: input.data.genre, phases: ["unknown"], characters: ["unknown"], weather: ["unknown"], equipment: [], aesthetics: [], risks: [] },
      terms: input.data.query, scope: { opportunityIds: [], windowIds: [] },
    }, 10, request.signal);
    if (result.coverage === "unavailable") throw new WorkspaceError("KNOWLEDGE_UNAVAILABLE", 503, "知识检索暂不可用");
    const { evidence } = result;
    return json({ evidence, coverage: evidence.length ? "covered" : "not-covered" });
  });
}
