/**
 * 文件作用：在迁移事务中把旧站点模型配置升级为配置档，按新配置档身份重新封装历史凭据。
 *
 * 模块调用关系：
 * - 上游调用方：workspace/migrate 在执行对应 SQL 迁移后调用。
 * - 下游依赖：workspace/credentials 解密旧凭据，workspace/endpoint 规范化端点，profile-settings 生成新配置结构与凭据。
 */
import "server-only";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { decryptCredential } from "../../workspace/credentials";
import { normalizeEndpoint } from "../../workspace/endpoint";
import { SiteModelError } from "./errors";
import {
    LEGACY_CREDENTIAL_ID, LEGACY_PROFILE_NAME, codexSettingsSchema, httpSettingsSchema, maskedSettings, wrapProfileCredential,
    type Credential, type Profile,
} from "./profile-settings";

type LegacyRow = {
    version: number; enabled: boolean; provider: Profile["provider"] | null; model: string | null;
    settings: Record<string, unknown>; credential: Credential | null;
};
function rewrap(row: LegacyRow): Profile {
    const identity = { id: randomUUID(), name: LEGACY_PROFILE_NAME, revision: 1, model: row.model! };
    const { timeoutMs, runtimeRef, effort, endpoint } = row.settings;
    if (row.provider === "codex-subscription") {
        const settings = codexSettingsSchema.required().parse({ settingsVersion: 1, timeoutMs, runtimeRef, effort, serviceTier: "standard" });
        return { ...identity, provider: row.provider, settings, credential: null };
    }
    if (row.provider !== "openai-compatible" || !row.credential || typeof endpoint !== "string")
        throw new SiteModelError("SITE_MODEL_UNAVAILABLE");
    const settings = httpSettingsSchema.parse({
        settingsVersion: 1, timeoutMs, endpoint: normalizeEndpoint(endpoint), outputMode: "json_schema", maxInFlightPerRun: 1,
    });
    const secret = decryptCredential(LEGACY_CREDENTIAL_ID, row.version, row.credential);
    return { ...identity, provider: row.provider, settings, credential: wrapProfileCredential(identity.id, identity.revision, secret) };
}

/** Runs within the migration transaction, after 028 has locked the singleton table. */
export async function migrateSiteModelProfiles(client: PoolClient) {
    try {
        const { rows: [legacy] } = await client.query<LegacyRow>(
            "SELECT version,enabled,provider,model,settings,credential FROM site_inference_configs WHERE id='site'",
        );
        if (legacy?.enabled) {
            const profile = rewrap(legacy);
            await client.query(`
                INSERT INTO site_inference_profiles (id,name,revision,provider,model,settings,credential)
                VALUES ($1,$2,$3,$4,$5,$6,$7)`,
                [profile.id, profile.name, profile.revision, profile.provider, profile.model, profile.settings, profile.credential]);
            await client.query(`
                UPDATE site_inference_configs SET active_profile_id=$1,active_profile_revision=$2,settings=$3 WHERE id='site'`,
                [profile.id, profile.revision, maskedSettings(profile)]);
        } else {
            await client.query("UPDATE site_inference_configs SET settings=settings-'endpoint'-'runtimeRef' WHERE id='site'");
        }
        await client.query("SET CONSTRAINTS site_inference_active_profile_fk IMMEDIATE");
        await client.query("ALTER TABLE site_inference_configs VALIDATE CONSTRAINT site_inference_enabled_profile");
        await client.query("ALTER TABLE site_inference_configs DROP COLUMN credential");
    } catch {
        throw new SiteModelError("SITE_MODEL_UNAVAILABLE");
    }
}
