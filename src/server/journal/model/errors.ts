/**
 * 文件作用：统一站点模型错误码、重试分类及安全执行回执格式，供生成和运维记录使用。
 *
 * 模块调用关系：
 * - 上游调用方：Codex 适配器、模型网关、配置及迁移模块，以及日刊调度、诊断和站点模型脚本。
 * - 下游依赖：codex 提供模型用量类型，模式校验使用 Zod。
 */
import "server-only";
import { z } from "zod";
import type { ProviderResult, TokenUsage } from "./codex";

export type SiteModelOperation = "generation" | "repair" | "review";
const callId = z.string().regex(/^[A-Za-z0-9:_-]{1,128}$/);
const nonnegative = z.number().int().nonnegative();
export const SiteModelReceiptSchema = z.strictObject({
    generationRunId: callId, requestId: callId, configVersion: nonnegative, profileId: z.uuid(), profileRevision: nonnegative,
    operation: z.enum(["generation", "repair", "review"]), outputMode: z.enum(["text", "json_object", "json_schema"]).nullable(),
    dispatchState: z.enum(["not-dispatched", "possibly-dispatched", "dispatched"]),
    usageState: z.enum(["not-dispatched", "unknown", "partial", "reported"]),
    dispatchWaitMs: nonnegative, lockWaitMs: nonnegative.nullable(), providerDurationMs: nonnegative.nullable(),
    httpStatus: z.number().int().min(100).max(599).nullable(), retryAfterAt: z.iso.datetime().nullable(),
    finishReason: z.enum(["stop", "length", "content_filter", "tool_calls", "function_call", "unknown"]).nullable(),
    responseBytes: nonnegative.nullable(), responseComplete: z.boolean().nullable(),
});
export type SiteModelReceipt = z.infer<typeof SiteModelReceiptSchema>;

/** Safe execution facts for trusted server consumers; never includes generated content. */
export type SiteModelExecution = {
    configVersion: number; requestId: string; purpose: string; promptVersion: string;
    requested: { provider: "codex-subscription" | "openai-compatible"; model: string; effort: string | null };
    observed: { model: string | null; effort: string | null }; runtimeVersion: string | null;
    usage: TokenUsage; durationMs: number; finishedAt: string;
    isolation: ProviderResult["isolation"] | null;
    /** Optional only on the legacy structured/injected adapter surface. */
    receipt?: SiteModelReceipt;
};
export type SiteModelErrorCode =
    | "SITE_MODEL_NOT_CONFIGURED" | "SITE_MODEL_DISABLED" | "SITE_CONFIG_CONFLICT" | "SITE_CONFIG_CHANGED"
    | "SITE_MODEL_INVALID_INPUT" | "SITE_MODEL_BUDGET_EXCEEDED" | "SITE_MODEL_TIMEOUT" | "SITE_MODEL_CANCELLED"
    | "SITE_MODEL_UNAVAILABLE" | "SITE_MODEL_AUTH_FAILED" | "SITE_MODEL_QUOTA_EXCEEDED" | "SITE_MODEL_RATE_LIMITED"
    | "SITE_MODEL_REDIRECT_REJECTED" | "SITE_MODEL_REQUEST_REJECTED" | "SITE_MODEL_INVALID_OUTPUT"
    | "SITE_MODEL_INVALID_JSON" | "SITE_MODEL_NON_JSON_RESPONSE" | "SITE_MODEL_INVALID_RESPONSE"
    | "SITE_MODEL_OUTPUT_TRUNCATED" | "SITE_MODEL_OUTPUT_LIMIT" | "SITE_MODEL_REFUSED" | "SITE_MODEL_TOOLS_REJECTED"
    | "SITE_MODEL_INCOMPLETE_RESPONSE" | "SITE_MODEL_ENDPOINT_REJECTED" | "SITE_MODEL_DUPLICATE_REQUEST"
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
    SITE_MODEL_INVALID_JSON: "模型正文中的 JSON 无效", SITE_MODEL_NON_JSON_RESPONSE: "站点模型响应正文无法解析为 JSON",
    SITE_MODEL_INVALID_RESPONSE: "站点模型响应结构无效", SITE_MODEL_OUTPUT_TRUNCATED: "模型输出已截断",
    SITE_MODEL_OUTPUT_LIMIT: "模型响应超出字节限制",
    SITE_MODEL_REFUSED: "站点模型拒绝生成", SITE_MODEL_TOOLS_REJECTED: "站点模型返回了未经授权的工具动作",
    SITE_MODEL_INCOMPLETE_RESPONSE: "站点模型连接在完整响应前结束", SITE_MODEL_ENDPOINT_REJECTED: "站点模型端点未通过安全校验",
    SITE_MODEL_DUPLICATE_REQUEST: "站点模型调用标识正在使用",
    SITE_MODEL_ISOLATION_FAILED: "站点模型运行器隔离检查失败",
};
const formatErrors = new Set<SiteModelErrorCode>(["SITE_MODEL_INVALID_OUTPUT", "SITE_MODEL_INVALID_JSON", "SITE_MODEL_OUTPUT_TRUNCATED", "SITE_MODEL_OUTPUT_LIMIT"]);
const transientErrors = new Set<SiteModelErrorCode>(["SITE_MODEL_UNAVAILABLE", "SITE_MODEL_RATE_LIMITED", "SITE_MODEL_TIMEOUT", "SITE_MODEL_INCOMPLETE_RESPONSE"]);
function retryClass(code: SiteModelErrorCode): "format" | "transport" | "none" {
    if (formatErrors.has(code)) return "format";
    if (transientErrors.has(code)) return "transport";
    return "none";
}
/** Never carries provider error bodies, paths, prompts or credentials. */
export class SiteModelError extends Error {
    readonly retryClass: ReturnType<typeof retryClass>;
    constructor(readonly code: SiteModelErrorCode, readonly currentVersion?: number, readonly execution?: SiteModelExecution) {
        super(messages[code]); this.name = "SiteModelError"; this.retryClass = retryClass(code);
    }
}

export function isSiteModelErrorCode(code: unknown): code is SiteModelErrorCode {
    return typeof code === "string" && Object.hasOwn(messages, code);
}
