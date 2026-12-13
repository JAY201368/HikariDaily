/**
 * 文件作用：提供首页摄影建议入口所需的账户与模型配置状态。
 *
 * 模块调用关系：
 * - 上游调用方：/api/workspace/advice/context。
 * - 下游依赖：auth 验证账户，config 读取模型配置，http 统一响应。
 */
import "server-only";
import type { AdviceContext } from "../../domain/workspace/advice";
import { requireAccount } from "./auth";
import { getModelConfig } from "./config";
import { json, route } from "./http";

export async function getAdviceContext(request: Request): Promise<AdviceContext> {
  const account = await requireAccount(request), config = await getModelConfig(account.id);
  const reason = !config.configured ? "MODEL_NOT_CONFIGURED" : config.capabilities.text === "untested" ? "TEXT_CAPABILITY_UNVERIFIED" : config.capabilities.text !== "available" ? "TEXT_CAPABILITY_UNAVAILABLE" : null;
  return { ownerId: account.id, configVersion: config.version, enabled: reason === null, reason };
}
export const handleAdviceContext = (request: Request) => route(async () => json(await getAdviceContext(request)));
