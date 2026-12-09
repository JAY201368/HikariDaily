/**
 * 文件作用：处理工作区模型配置读写与能力探测请求，校验账户、端点与待保存配置。
 *
 * 模块调用关系：
 * - 上游调用方：/api/workspace/model 和 /api/workspace/model/probe。
 * - 下游依赖：auth 与 http 处理账户和请求边界，config 管理配置，probe 验证模型能力，endpoint 校验地址。
 */
import "server-only";
import { z } from "zod";
import { requireAccount } from "./auth";
import { deleteModelConfig, getModelConfig, putModelConfig } from "./config";
import { invalid, WorkspaceError } from "./errors";
import { json, rateLimit, readJson, requireSameOrigin, route } from "./http";
import { probeModel, verifyCandidateModel } from "./probe";
import { modelInputSchema } from "@/domain/workspace/model";
import { pinEndpoint } from "./endpoint";
import type { ModelTransport } from "./transport";
export function handleModel(action: "get" | "put" | "delete" | "probe", request: Request, options: { transport?: ModelTransport } = {}) {
    return route(async () => {
        if (action !== "get")
            requireSameOrigin(request);
        const account = await requireAccount(request);
        if (action === "get")
            return json(await getModelConfig(account.id));
        await rateLimit(`model:${action}:${account.id}`, action === "probe" ? 5 : 30);
        if (action === "probe")
            return json(await probeModel(account.id, { signal: request.signal }));
        if (action === "put") {
            const parsed = modelInputSchema.safeParse(await readJson(request));
            if (!parsed.success) throw invalid();
            const { url } = await pinEndpoint(parsed.data.baseUrl);
            const current = await getModelConfig(account.id);
            if (current.version !== parsed.data.baseVersion)
                throw new WorkspaceError("VERSION_CONFLICT", 409, "配置已更新，请重新载入", { currentVersion: current.version });
            await verifyCandidateModel({ endpoint: url.href, model: parsed.data.model, apiKey: parsed.data.apiKey }, { transport: options.transport, signal: request.signal });
            if (request.signal.aborted) throw new WorkspaceError("MODEL_CANCELLED", 408, "模型调用已停止");
            return json(await putModelConfig(account.id, parsed.data, { text: "available", image: "untested", tools: "untested" }));
        }
        const input = z.object({ baseVersion: z.number().int().nonnegative() }).strict().safeParse(await readJson(request));
        if (!input.success)
            throw invalid();
        return json(await deleteModelConfig(account.id, input.data.baseVersion));
    });
}
