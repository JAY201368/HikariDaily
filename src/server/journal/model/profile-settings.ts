/**
 * 文件作用：定义站点 Codex 与 HTTP 模型配置档的模式、有效参数与脱敏视图，兼容旧配置并按配置档标识封装凭据。
 *
 * 模块调用关系：
 * - 上游调用方：model/config、model/index、model/http、profile-migration，以及引用参数类型的 v3/engine。
 * - 下游依赖：workspace/credentials 提供加解密，model/errors 统一配置错误。
 */
import "server-only";
import { z } from "zod";
import { decryptCredential, encryptCredential } from "../../workspace/credentials";
import { SiteModelError } from "./errors";

export const SITE_MODEL_BUDGET = Object.freeze({ timeoutMs: 180_000, inputBytes: 256 * 1024, outputBytes: 256 * 1024, totalUsageLimit: null });
export const LEGACY_PROFILE_NAME = "default";
export const LEGACY_CREDENTIAL_ID = "hikari:site-inference:site";
export const siteVersion = z.int32().nonnegative();
export const profileRevision = z.int32().positive();
export const profileName = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const model = z.string().trim().min(1).max(200).regex(/^[^\x00-\x1f\x7f]+$/);
const timeoutMs = z.number().int().min(1000).max(900_000);
const effort = z.enum(["low", "medium", "high", "xhigh", "max"]);
const serviceTier = z.enum(["standard", "fast"]);
const runtimeRef = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const endpoint = z.string().min(1).max(2048);
const apiKey = z.string().min(1).max(4096).regex(/^[\x21-\x7e]+$/);
export const siteHttpOutputMode = z.enum(["text", "json_object", "json_schema"]);
export type SiteHttpOutputMode = z.infer<typeof siteHttpOutputMode>;
const httpConcurrency = z.int32().min(1).max(8);
export const httpMaxTokens = z.int32().positive();
export const httpReasoningEffort = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/);
const stageOptions = z.strictObject({ maxTokens: httpMaxTokens.optional(), reasoningEffort: httpReasoningEffort.optional() }).optional();
const stageParams = z.strictObject({ analysis: stageOptions, editorial: stageOptions, review: stageOptions });
export type SiteHttpStageParams = z.infer<typeof stageParams>;
const httpTuning = {
    outputMode: siteHttpOutputMode.default("text"), stageParams: stageParams.default({}), escalationModel: model.nullable().default(null),
};

const sharedInput = { model, timeoutMs: timeoutMs.default(SITE_MODEL_BUDGET.timeoutMs) };
const codexInput = { ...sharedInput, provider: z.literal("codex-subscription"), model: model.default("gpt-6-luna"), effort: effort.default("max"), serviceTier: serviceTier.default("standard"), runtimeRef };
const httpInput = { ...sharedInput, ...httpTuning, provider: z.literal("openai-compatible"), maxInFlightPerRun: httpConcurrency.default(4) };

export const siteConfigInputSchema = z.discriminatedUnion("provider", [
    z.strictObject({ ...codexInput, baseVersion: siteVersion }),
    z.strictObject({ ...httpInput, baseVersion: siteVersion, endpoint, apiKey }),
]);
export type SiteConfigInput = z.input<typeof siteConfigInputSchema>;

const saveCAS = { baseRevision: siteVersion, baseVersion: siteVersion.optional() };
export const profileInputSchema = z.discriminatedUnion("provider", [
    z.strictObject({ ...codexInput, ...saveCAS }),
    z.strictObject({ ...httpInput, ...saveCAS, baseUrl: endpoint.optional(), endpoint: endpoint.optional(), apiKey: apiKey.optional() })
        .refine(value => (value.baseUrl === undefined) !== (value.endpoint === undefined)),
]);

export const codexSettingsSchema = z.strictObject({ settingsVersion: z.literal(1), timeoutMs, effort, serviceTier: serviceTier.default("standard"), runtimeRef: runtimeRef.optional() });
// Migration 028 accepted any positive int32. Keep archived settings readable within the new concurrency limit.
export const effectiveHttpConcurrency = z.int32().positive().default(1).transform(value => Math.min(value, 8));
export const httpSettingsSchema = z.strictObject({ ...httpTuning, settingsVersion: z.literal(1), timeoutMs, endpoint, maxInFlightPerRun: effectiveHttpConcurrency });
export type CodexSettings = z.infer<typeof codexSettingsSchema>;
export type HttpSettings = z.infer<typeof httpSettingsSchema>;
export type Credential = ReturnType<typeof encryptCredential>;
export type Profile = { id: string; name: string; revision: number; model: string } & (
    { provider: "codex-subscription"; settings: CodexSettings; credential: null } |
    { provider: "openai-compatible"; settings: HttpSettings; credential: Credential | null }
);
export type ProfileRow = Omit<Profile, "provider" | "model" | "settings"> & {
    provider: Profile["provider"] | null; model: string | null; settings: unknown;
};
export function readProfile(row: ProfileRow | undefined): Profile | null {
    if (!row?.provider) return null;
    const identity = { id: row.id, name: row.name, revision: row.revision, model: row.model! };
    if (row.provider === "codex-subscription") {
        const settings = codexSettingsSchema.safeParse(row.settings);
        if (!settings.success) throw new SiteModelError("SITE_MODEL_UNAVAILABLE");
        return { ...identity, provider: row.provider, settings: settings.data, credential: null };
    }
    const settings = httpSettingsSchema.safeParse(row.settings);
    if (!settings.success) throw new SiteModelError("SITE_MODEL_UNAVAILABLE");
    return { ...identity, provider: row.provider, settings: settings.data, credential: row.credential };
}
function profileCredentialId(id: string) {
    return `${LEGACY_CREDENTIAL_ID}:profile:${id}`;
}
export function readProfileCredential(id: string, revision: number, credential: Credential): string {
    try { return decryptCredential(profileCredentialId(id), revision, credential); }
    catch { throw new SiteModelError("SITE_MODEL_UNAVAILABLE"); }
}
export function wrapProfileCredential(id: string, revision: number, secret: string): Credential {
    try {
        const credential = encryptCredential(profileCredentialId(id), revision, secret);
        if (readProfileCredential(id, revision, credential) !== secret) throw Error();
        return credential;
    } catch { throw new SiteModelError("SITE_MODEL_UNAVAILABLE"); }
}
export function mentionsKey(value: string, key: string | undefined) {
    return key !== undefined && (key.length >= 8 ? value.includes(key) : value === key);
}
export function maskedSettings(profile: Profile) {
    const { timeoutMs } = profile.settings;
    if (profile.provider === "codex-subscription") return { timeoutMs, effort: profile.settings.effort, serviceTier: profile.settings.serviceTier };
    const { outputMode, maxInFlightPerRun, stageParams, escalationModel } = profile.settings;
    return { timeoutMs, outputMode, maxInFlightPerRun, stageParams, escalationModel };
}
