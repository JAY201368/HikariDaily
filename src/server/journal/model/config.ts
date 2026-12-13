/**
 * 文件作用：管理站点级模型配置档和活动版本，以版本校验保护生成及发布，并对外返回脱敏配置。
 *
 * 模块调用关系：
 * - 上游调用方：journal/model/index、generation/store、journal/reader、journal/store 与恢复模块，以及站点模型配置脚本。
 * - 下游依赖：workspace/db 管理事务，workspace/endpoint 校验地址，profile-settings 解析配置与凭据，inflight 取消受配置变更影响的调用。
 */
import "server-only";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { query, transaction } from "../../workspace/db";
import { pinEndpoint } from "../../workspace/endpoint";
import { cancelSiteCalls } from "./inflight";
import { SiteModelError } from "./errors";
import {
    LEGACY_PROFILE_NAME, SITE_MODEL_BUDGET, effectiveHttpConcurrency, maskedSettings, mentionsKey, profileInputSchema, profileName, profileRevision,
    readProfile, readProfileCredential, siteConfigInputSchema, siteVersion, wrapProfileCredential,
    type Credential, type HttpSettings, type Profile, type ProfileRow, type SiteHttpOutputMode, type SiteHttpStageParams,
} from "./profile-settings";

export { SITE_MODEL_BUDGET, siteConfigInputSchema } from "./profile-settings";
export type { SiteConfigInput, SiteHttpOutputMode, SiteHttpStageParams } from "./profile-settings";

type Selection = {
    version: number; enabled: boolean; active_profile_id: string | null; active_profile_revision: number | null;
};
type SiteRow = Selection & {
    provider: Profile["provider"] | null; model: string | null; settings: Record<string, unknown>; active_name: string | null;
};
type HttpOptions = Omit<HttpSettings, "settingsVersion" | "timeoutMs">;
export type ActiveSiteConfig = { version: number; profileId: string; profileRevision: number; model: string; timeoutMs: number } & (
    { provider: "codex-subscription"; effort: string; serviceTier: "standard" | "fast"; runtimeRef: string; maxInFlightPerRun: 1 } |
    ({ provider: "openai-compatible"; credential: Credential } & HttpOptions)
);
type ProfileView = Pick<Profile, "name" | "provider" | "model" | "revision"> & { active: boolean; ready: boolean };

function statusView(row: SiteRow | undefined) {
    return {
        configured: !!row?.provider, enabled: row?.enabled ?? false, version: row?.version ?? 0,
        provider: row?.provider ?? null, model: row?.model ?? null,
        effort: row?.provider === "codex-subscription" ? row.settings.effort as string ?? null : null,
        serviceTier: row?.provider === "codex-subscription" ? row.settings.serviceTier as string ?? "standard" : null,
        timeoutMs: row?.settings.timeoutMs as number ?? SITE_MODEL_BUDGET.timeoutMs,
        outputMode: row?.provider === "openai-compatible" ? row.settings.outputMode as SiteHttpOutputMode ?? null : null,
        maxInFlightPerRun: effectiveHttpConcurrency.safeParse(row?.settings.maxInFlightPerRun).data ?? 1,
        stageParams: row?.provider === "openai-compatible" ? row.settings.stageParams as SiteHttpStageParams ?? {} : null,
        escalationModel: row?.provider === "openai-compatible" ? row.settings.escalationModel as string ?? null : null,
        activeProfile: row?.enabled && row.active_name ? { name: row.active_name, revision: row.active_profile_revision! } : null,
        inputBytes: SITE_MODEL_BUDGET.inputBytes, outputBytes: SITE_MODEL_BUDGET.outputBytes, totalUsageLimit: null,
    };
}
const SELECT_STATUS = `
    SELECT s.version,s.enabled,s.provider,s.model,s.settings,s.active_profile_revision,p.name AS active_name
    FROM site_inference_configs s
    LEFT JOIN site_inference_profiles p ON (p.id,p.revision)=(s.active_profile_id,s.active_profile_revision)
    WHERE s.id='site'`;
export async function getSiteConfigView() {
    return statusView((await query<SiteRow>(SELECT_STATUS)).rows[0]);
}
export async function listSiteModelProfiles(): Promise<ProfileView[]> {
    const { rows } = await query<ProfileView>(`
        SELECT p.name,p.provider,p.model,p.revision,
            (s.enabled AND p.id IS NOT DISTINCT FROM s.active_profile_id AND p.revision=s.active_profile_revision) AS active,
            CASE p.provider WHEN 'openai-compatible' THEN p.credential IS NOT NULL ELSE p.settings ? 'runtimeRef' END AS ready
        FROM site_inference_profiles p CROSS JOIN site_inference_configs s
        WHERE s.id='site' AND p.provider IS NOT NULL ORDER BY p.name COLLATE "C"`);
    return rows;
}

/** One snapshot binds the active version to precisely the selected profile revision. */
export async function loadSiteConfig(version?: number): Promise<ActiveSiteConfig> {
    const { rows: [row] } = await query<Selection & { configured: boolean; profile: ProfileRow | null }>(`
        SELECT s.version,s.enabled,s.provider IS NOT NULL AS configured,
            CASE WHEN p.id IS NOT NULL THEN to_jsonb(p) ELSE NULL END AS profile
        FROM site_inference_configs s
        LEFT JOIN site_inference_profiles p ON (p.id,p.revision)=(s.active_profile_id,s.active_profile_revision)
        WHERE s.id='site'`);
    if (version !== undefined && row?.version !== version) throw new SiteModelError("SITE_CONFIG_CHANGED");
    if (!row?.configured) throw new SiteModelError("SITE_MODEL_NOT_CONFIGURED");
    if (!row.enabled) throw new SiteModelError("SITE_MODEL_DISABLED");
    const profile = readProfile(row.profile ?? undefined);
    if (!profile) throw new SiteModelError("SITE_MODEL_UNAVAILABLE");
    const shared = {
        version: row.version, profileId: profile.id, profileRevision: profile.revision,
        model: profile.model, timeoutMs: profile.settings.timeoutMs,
    };
    if (profile.provider === "codex-subscription" && profile.settings.runtimeRef) {
        return { ...shared, provider: profile.provider, effort: profile.settings.effort, serviceTier: profile.settings.serviceTier, runtimeRef: profile.settings.runtimeRef, maxInFlightPerRun: 1 };
    }
    if (profile.provider === "openai-compatible" && profile.credential) {
        const { endpoint, outputMode, maxInFlightPerRun, stageParams, escalationModel } = profile.settings;
        return { ...shared, provider: profile.provider, endpoint, credential: profile.credential, outputMode, maxInFlightPerRun, stageParams, escalationModel };
    }
    throw new SiteModelError("SITE_MODEL_UNAVAILABLE");
}
/** Keep this SHARE lock until the publishing transaction commits. Updates take the same row exclusively. */
export async function assertSiteConfigVersion(client: PoolClient, version: number) {
    const { rows: [row] } = await client.query<Selection>("SELECT version,enabled FROM site_inference_configs WHERE id='site' FOR SHARE");
    if (!row?.enabled || row.version !== version) throw new SiteModelError("SITE_CONFIG_CHANGED");
}
export async function checkSiteConfigVersion(version: number) {
    const { rows: [row] } = await query<Selection>("SELECT version,enabled FROM site_inference_configs WHERE id='site'");
    if (!row?.enabled || row.version !== version) throw new SiteModelError("SITE_CONFIG_CHANGED");
}
export function decryptSiteCredential(config: Extract<ActiveSiteConfig, { provider: "openai-compatible" }>) {
    return readProfileCredential(config.profileId, config.profileRevision, config.credential);
}

function conflict(site: Selection): never {
    throw new SiteModelError("SITE_CONFIG_CONFLICT", site.version);
}
async function lockSite(client: PoolClient): Promise<Selection> {
    const { rows: [row] } = await client.query<Selection>("SELECT version,enabled,active_profile_id,active_profile_revision FROM site_inference_configs WHERE id='site' FOR UPDATE");
    if (!row) throw new SiteModelError("SITE_MODEL_UNAVAILABLE");
    return row;
}
function nextVersion(version: number) {
    if (version >= 2_147_483_647) throw new SiteModelError("SITE_MODEL_UNAVAILABLE");
    return version + 1;
}
async function findProfile(client: PoolClient, name: string) {
    return (await client.query<ProfileRow>("SELECT id,name,revision,provider,model,settings,credential FROM site_inference_profiles WHERE name=$1", [name])).rows[0];
}
function isActive(site: Selection, profile: { id: string; revision: number } | null) {
    return !!profile && site.enabled && site.active_profile_id === profile.id && site.active_profile_revision === profile.revision;
}
function checkOptionalCAS(site: Selection, baseVersion: number | undefined, active: boolean) {
    if ((active || baseVersion !== undefined) && baseVersion !== site.version) conflict(site);
}
async function writeProfile(client: PoolClient, profile: Profile) {
    await client.query(`
        INSERT INTO site_inference_profiles(id,name,revision,provider,model,settings,credential) VALUES($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT(id) DO UPDATE SET revision=EXCLUDED.revision,provider=EXCLUDED.provider,model=EXCLUDED.model,
            settings=EXCLUDED.settings,credential=EXCLUDED.credential`,
        [profile.id, profile.name, profile.revision, profile.provider, profile.model, profile.settings, profile.credential]);
}
async function setActive(client: PoolClient, site: Selection, profile: Profile) {
    const version = nextVersion(site.version);
    await client.query(`
        UPDATE site_inference_configs SET version=$1,enabled=true,provider=$2,model=$3,settings=$4,
            active_profile_id=$5,active_profile_revision=$6,updated_at=now() WHERE id='site'`,
        [version, profile.provider, profile.model, maskedSettings(profile), profile.id, profile.revision]);
    return version;
}
async function clearActive(client: PoolClient, site: Selection) {
    const version = nextVersion(site.version);
    await client.query(`
        UPDATE site_inference_configs SET version=$1,enabled=false,active_profile_id=NULL,active_profile_revision=NULL,
            updated_at=now() WHERE id='site'`, [version]);
    return version;
}
async function readStatus(client: PoolClient) {
    return statusView((await client.query<SiteRow>(SELECT_STATUS)).rows[0]);
}

type ProfileInput =
    | { model: string; timeoutMs: number; provider: "codex-subscription"; runtimeRef: string; effort: "low" | "medium" | "high" | "xhigh" | "max"; serviceTier: "standard" | "fast" }
    | ({ model: string; timeoutMs: number; provider: "openai-compatible"; apiKey?: string } & HttpOptions);
function makeProfile(name: string, row: ProfileRow | undefined, input: ProfileInput): Profile {
    const { model, timeoutMs } = input;
    const shared = { name, id: row?.id ?? randomUUID(), revision: nextVersion(row?.revision ?? 0), model };
    if (input.provider === "codex-subscription") {
        return { ...shared, provider: input.provider, settings: { settingsVersion: 1, timeoutMs, effort: input.effort, serviceTier: input.serviceTier, runtimeRef: input.runtimeRef }, credential: null };
    }
    let key = input.apiKey;
    // An omitted key may stay with the same HTTPS origin across revisions.
    if (key === undefined) {
        const previous = readProfile(row);
        if (previous?.provider !== "openai-compatible" || !previous.credential ||
            new URL(input.endpoint).origin !== URL.parse(previous.settings.endpoint)?.origin)
            throw new SiteModelError("SITE_MODEL_INVALID_INPUT");
        key = readProfileCredential(previous.id, previous.revision, previous.credential);
    }
    const { endpoint, outputMode, maxInFlightPerRun, stageParams, escalationModel } = input;
    if ([model, escalationModel, ...Object.values(stageParams).map(stage => stage?.reasoningEffort)]
        .some(value => typeof value === "string" && mentionsKey(value, key))) throw new SiteModelError("SITE_MODEL_INVALID_INPUT");
    return {
        ...shared, provider: input.provider,
        settings: { settingsVersion: 1, timeoutMs, endpoint, outputMode, maxInFlightPerRun, stageParams, escalationModel },
        credential: wrapProfileCredential(shared.id, shared.revision, key),
    };
}
async function verifyEndpoint(endpoint: string) {
    try { return (await pinEndpoint(endpoint)).url.href; }
    catch { throw new SiteModelError("SITE_MODEL_INVALID_INPUT"); }
}

export async function saveSiteModelProfile(name: string, input: unknown): Promise<ProfileView> {
    const parsed = profileInputSchema.safeParse(input);
    if (!profileName.safeParse(name).success || !parsed.success) throw new SiteModelError("SITE_MODEL_INVALID_INPUT");
    const value = parsed.data;
    const settings = value.provider === "codex-subscription" ? value : { ...value, endpoint: await verifyEndpoint((value.baseUrl ?? value.endpoint)!) };
    const { result, changedVersion } = await transaction(async client => {
        const site = await lockSite(client);
        const row = await findProfile(client, name);
        if ((row?.provider ? row.revision : 0) !== value.baseRevision) conflict(site);
        const active = isActive(site, row ?? null);
        checkOptionalCAS(site, value.baseVersion, active);
        const profile = makeProfile(name, row, settings);
        await writeProfile(client, profile);
        const changedVersion = active ? await setActive(client, site, profile) : null;
        const result = { name, provider: profile.provider, model: profile.model, revision: profile.revision, active, ready: true };
        return { result, changedVersion };
    });
    if (changedVersion !== null) cancelSiteCalls(changedVersion);
    return result;
}

export async function activateSiteModelProfile(name: string, revision: number, baseVersion: number) {
    if (!profileName.safeParse(name).success || !profileRevision.safeParse(revision).success || !siteVersion.safeParse(baseVersion).success)
        throw new SiteModelError("SITE_MODEL_INVALID_INPUT");
    const { status, changedVersion } = await transaction(async client => {
        const site = await lockSite(client);
        if (site.version !== baseVersion) conflict(site);
        const row = await findProfile(client, name);
        if (!row?.provider || row.revision !== revision) conflict(site);
        const profile = readProfile(row)!;
        if (profile.provider === "openai-compatible") {
            if (!profile.credential) throw new SiteModelError("SITE_MODEL_INVALID_INPUT");
            readProfileCredential(profile.id, profile.revision, profile.credential);
        } else if (!profile.settings.runtimeRef) throw new SiteModelError("SITE_MODEL_INVALID_INPUT");
        const changedVersion = isActive(site, profile) ? null : await setActive(client, site, profile);
        return { status: await readStatus(client), changedVersion };
    });
    if (changedVersion !== null) cancelSiteCalls(changedVersion);
    return status;
}

export async function updateSiteConfig(input: unknown) {
    const parsed = siteConfigInputSchema.safeParse(input);
    if (!parsed.success) throw new SiteModelError("SITE_MODEL_INVALID_INPUT");
    const value = parsed.data;
    const settings = value.provider === "codex-subscription" ? value : { ...value, endpoint: await verifyEndpoint(value.endpoint) };
    const status = await transaction(async client => {
        const site = await lockSite(client);
        if (site.version !== value.baseVersion) conflict(site);
        const profile = makeProfile(LEGACY_PROFILE_NAME, await findProfile(client, LEGACY_PROFILE_NAME), settings);
        await writeProfile(client, profile);
        await setActive(client, site, profile);
        return readStatus(client);
    });
    cancelSiteCalls(status.version);
    return status;
}

export async function disableSiteConfig(baseVersion: number) {
    if (!siteVersion.safeParse(baseVersion).success) throw new SiteModelError("SITE_MODEL_INVALID_INPUT");
    const status = await transaction(async client => {
        const site = await lockSite(client);
        if (site.version !== baseVersion) conflict(site);
        if (site.enabled) {
            await client.query(`
                UPDATE site_inference_profiles SET revision=$2,credential=NULL,settings=settings-'runtimeRef'
                WHERE id=$1`, [site.active_profile_id, nextVersion(site.active_profile_revision!)]);
        }
        await clearActive(client, site);
        return readStatus(client);
    });
    cancelSiteCalls(status.version);
    return status;
}

export async function removeSiteModelProfile(name: string, revision: number, baseVersion?: number) {
    if (!profileName.safeParse(name).success || !profileRevision.safeParse(revision).success ||
        (baseVersion !== undefined && !siteVersion.safeParse(baseVersion).success))
        throw new SiteModelError("SITE_MODEL_INVALID_INPUT");
    const { status, changedVersion } = await transaction(async client => {
        const site = await lockSite(client);
        const profile = await findProfile(client, name);
        if (!profile?.provider || profile.revision !== revision) conflict(site);
        const active = isActive(site, profile);
        checkOptionalCAS(site, baseVersion, active);
        const changedVersion = active ? await clearActive(client, site) : null;
        // Keep the name and last revision so a stale activation cannot select a recreated profile.
        await client.query("UPDATE site_inference_profiles SET provider=NULL,model=NULL,settings='{}',credential=NULL WHERE id=$1", [profile.id]);
        return { status: await readStatus(client), changedVersion };
    });
    if (changedVersion !== null) cancelSiteCalls(changedVersion);
    return status;
}
