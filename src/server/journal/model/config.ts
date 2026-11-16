import "server-only";
import { z } from "zod";
import type { PoolClient } from "pg";
import { query, transaction } from "../../workspace/db";
import { decryptCredential, encryptCredential } from "../../workspace/credentials";
import { pinEndpoint } from "../../workspace/endpoint";
import { cancelSiteCalls } from "./inflight";
import { SiteModelError } from "./errors";

export const SITE_MODEL_BUDGET = Object.freeze({ timeoutMs: 180_000, inputBytes: 128 * 1024, outputBytes: 256 * 1024, totalUsageLimit: null });
const common = { baseVersion: z.number().int().nonnegative(), model: z.string().trim().min(1).max(200), timeoutMs: z.number().int().min(1000).max(900_000).default(SITE_MODEL_BUDGET.timeoutMs) };
export const siteConfigInputSchema = z.discriminatedUnion("provider", [
    z.object({ ...common, provider: z.literal("codex-subscription"), model: common.model.default("gpt-6-luna"), effort: z.enum(["low", "medium", "high", "xhigh", "max"]).default("max"), runtimeRef: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) }).strict(),
    z.object({ ...common, provider: z.literal("openai-compatible"), endpoint: z.string().max(2048), apiKey: z.string().min(1).max(4096).regex(/^[\x21-\x7e]+$/) }).strict(),
]);
export type SiteConfigInput = z.input<typeof siteConfigInputSchema>;
type Credential = ReturnType<typeof encryptCredential>;
type Row = { version: number; enabled: boolean; provider: "codex-subscription" | "openai-compatible" | null; model: string | null; settings: Record<string, unknown>; credential: Credential | null };
export type ActiveSiteConfig = { version: number; model: string; timeoutMs: number } & (
    { provider: "codex-subscription"; effort: string; runtimeRef: string } |
    { provider: "openai-compatible"; endpoint: string; credential: Credential }
);
const credentialIdentity = "hikari:site-inference:site";
function active(row: Row): ActiveSiteConfig {
    if (!row.provider) throw new SiteModelError("SITE_MODEL_NOT_CONFIGURED");
    if (!row.enabled) throw new SiteModelError("SITE_MODEL_DISABLED");
    const shared = { version: row.version, model: row.model!, timeoutMs: row.settings.timeoutMs as number };
    if (row.provider === "codex-subscription") return { ...shared, provider: row.provider, effort: row.settings.effort as string, runtimeRef: row.settings.runtimeRef as string };
    return { ...shared, provider: row.provider, endpoint: row.settings.endpoint as string, credential: row.credential! };
}
export async function getSiteConfigView() {
    const { rows } = await query<Row>("SELECT version,enabled,provider,model,settings FROM site_inference_configs WHERE id='site'");
    const row = rows[0];
    return { configured: !!row?.provider, enabled: row?.enabled ?? false, version: row?.version ?? 0, provider: row?.provider ?? null, model: row?.model ?? null, effort: row?.provider === "codex-subscription" ? row.settings.effort as string : null, timeoutMs: row?.settings.timeoutMs as number ?? SITE_MODEL_BUDGET.timeoutMs, inputBytes: SITE_MODEL_BUDGET.inputBytes, outputBytes: SITE_MODEL_BUDGET.outputBytes, totalUsageLimit: null };
}
/** Internal service read; never returned from an HTTP route or operator status. */
export async function loadSiteConfig(version?: number): Promise<ActiveSiteConfig> {
    const { rows } = await query<Row>("SELECT version,enabled,provider,model,settings,credential FROM site_inference_configs WHERE id='site'");
    const row = rows[0];
    if (version !== undefined && row?.version !== version) throw new SiteModelError("SITE_CONFIG_CHANGED");
    if (!row) throw new SiteModelError("SITE_MODEL_NOT_CONFIGURED");
    return active(row);
}
/** Keep this SHARE lock until the publishing transaction commits. Updates take the same row exclusively. */
export async function assertSiteConfigVersion(client: PoolClient, version: number) {
    const { rows } = await client.query<Row>("SELECT version,enabled FROM site_inference_configs WHERE id='site' FOR SHARE");
    if (!rows[0]?.enabled || rows[0].version !== version) throw new SiteModelError("SITE_CONFIG_CHANGED");
}
export async function checkSiteConfigVersion(version: number) {
    const { rows } = await query<Row>("SELECT version,enabled FROM site_inference_configs WHERE id='site'");
    if (!rows[0]?.enabled || rows[0].version !== version) throw new SiteModelError("SITE_CONFIG_CHANGED");
}
export function decryptSiteCredential(config: Extract<ActiveSiteConfig, {provider: "openai-compatible"}>) {
    return decryptCredential(credentialIdentity, config.version, config.credential);
}
async function lockVersion(client: PoolClient, baseVersion: number) {
    if (!Number.isSafeInteger(baseVersion) || baseVersion < 0) throw new SiteModelError("SITE_MODEL_INVALID_INPUT");
    const { rows } = await client.query<Row>("SELECT version FROM site_inference_configs WHERE id='site' FOR UPDATE");
    if (!rows[0] || rows[0].version !== baseVersion) throw new SiteModelError("SITE_CONFIG_CONFLICT", rows[0]?.version ?? 0);
    if (baseVersion >= 2_147_483_647) throw new SiteModelError("SITE_MODEL_UNAVAILABLE");
    return baseVersion + 1;
}
export async function updateSiteConfig(input: unknown) {
    const parsed = siteConfigInputSchema.safeParse(input);
    if (!parsed.success) throw new SiteModelError("SITE_MODEL_INVALID_INPUT");
    const value = parsed.data;
    let endpoint: string | undefined;
    if (value.provider === "openai-compatible") {
        try { endpoint = (await pinEndpoint(value.endpoint)).url.href; }
        catch { throw new SiteModelError("SITE_MODEL_INVALID_INPUT"); }
    }
    const version = await transaction(async client => {
        const version = await lockVersion(client, value.baseVersion);
        const settings = value.provider === "codex-subscription" ? { timeoutMs: value.timeoutMs, effort: value.effort, runtimeRef: value.runtimeRef } : { timeoutMs: value.timeoutMs, endpoint };
        const credential = value.provider === "openai-compatible" ? encryptCredential(credentialIdentity, version, value.apiKey) : null;
        await client.query("UPDATE site_inference_configs SET version=$1,enabled=true,provider=$2,model=$3,settings=$4,credential=$5,updated_at=now() WHERE id='site'", [version, value.provider, value.model, settings, credential]);
        return version;
    });
    cancelSiteCalls(version);
    return getSiteConfigView();
}
export async function disableSiteConfig(baseVersion: number) {
    const version = await transaction(async client => {
        const version = await lockVersion(client, baseVersion);
        // Keep provider/model for masked state, remove secret and private runtime settings.
        await client.query("UPDATE site_inference_configs SET version=$1,enabled=false,credential=NULL,settings=settings-'endpoint'-'runtimeRef',updated_at=now() WHERE id='site'", [version]);
        return version;
    });
    cancelSiteCalls(version);
    return getSiteConfigView();
}
