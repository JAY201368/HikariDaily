import "server-only";
import type { ProviderResult, TokenUsage } from "./codex";

/** Safe execution facts for trusted server consumers; never includes generated content. */
export type SiteModelExecution = {
    configVersion: number; requestId: string; purpose: string; promptVersion: string;
    requested: { provider: "codex-subscription" | "openai-compatible"; model: string; effort: string | null };
    observed: { model: string | null; effort: string | null }; runtimeVersion: string | null;
    usage: TokenUsage; durationMs: number; finishedAt: string;
    isolation: ProviderResult["isolation"] | null;
};
export type SiteModelErrorCode =
    | "SITE_MODEL_NOT_CONFIGURED" | "SITE_MODEL_DISABLED" | "SITE_CONFIG_CONFLICT" | "SITE_CONFIG_CHANGED"
    | "SITE_MODEL_INVALID_INPUT" | "SITE_MODEL_BUDGET_EXCEEDED" | "SITE_MODEL_TIMEOUT" | "SITE_MODEL_CANCELLED"
    | "SITE_MODEL_UNAVAILABLE" | "SITE_MODEL_AUTH_FAILED" | "SITE_MODEL_QUOTA_EXCEEDED" | "SITE_MODEL_RATE_LIMITED"
    | "SITE_MODEL_REDIRECT_REJECTED" | "SITE_MODEL_REQUEST_REJECTED" | "SITE_MODEL_INVALID_OUTPUT"
    | "SITE_MODEL_RUNTIME_UNAVAILABLE" | "SITE_MODEL_ISOLATION_FAILED";
const messages: Record<SiteModelErrorCode, string> = {
    SITE_MODEL_NOT_CONFIGURED: "站点模型尚未配置", SITE_MODEL_DISABLED: "站点模型已停用",
    SITE_CONFIG_CONFLICT: "站点模型配置版本冲突", SITE_CONFIG_CHANGED: "站点模型配置已变更",
    SITE_MODEL_INVALID_INPUT: "站点模型输入无效", SITE_MODEL_BUDGET_EXCEEDED: "单次模型输入或输出超出预算",
    SITE_MODEL_TIMEOUT: "单次模型调用超时", SITE_MODEL_CANCELLED: "模型调用已取消",
    SITE_MODEL_UNAVAILABLE: "站点模型调用失败", SITE_MODEL_AUTH_FAILED: "站点模型认证失败",
    SITE_MODEL_QUOTA_EXCEEDED: "站点模型额度已耗尽", SITE_MODEL_RATE_LIMITED: "站点模型调用受限",
    SITE_MODEL_REDIRECT_REJECTED: "站点模型端点重定向已拒绝", SITE_MODEL_REQUEST_REJECTED: "站点模型请求不兼容",
    SITE_MODEL_INVALID_OUTPUT: "模型输出不符合结构约定", SITE_MODEL_RUNTIME_UNAVAILABLE: "站点模型运行器未就绪",
    SITE_MODEL_ISOLATION_FAILED: "站点模型运行器隔离检查失败",
};
/** Never carries provider error bodies, paths, prompts or credentials. */
export class SiteModelError extends Error {
    constructor(readonly code: SiteModelErrorCode, readonly currentVersion?: number, readonly execution?: SiteModelExecution) {
        super(messages[code]); this.name = "SiteModelError";
    }
}
