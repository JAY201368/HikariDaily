import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { Pool } from "pg";
import { z } from "zod";
import {
    activateSiteModelProfile, assertSiteConfigVersion, decryptSiteCredential, disableSiteConfig, getSiteConfigView,
    listSiteModelProfiles, loadSiteConfig, removeSiteModelProfile, saveSiteModelProfile,
} from "../../src/server/journal/model/config";
import { createSiteModelGateway, createSiteModelService, type SiteModelOriginal, type SiteModelResult } from "../../src/server/journal/model";
import { createGenerationStore, executeLeasedJournalGeneration, prepareJournalCheck } from "../../src/server/journal/generation";
import { closeDatabase, transaction } from "../../src/server/workspace/db";
import type { PinnedModelTransport } from "../../src/server/workspace/transport";
import { decryptCredential, encryptCredential } from "../../src/server/workspace/credentials";
import { pinnedReply } from "../fixtures/journal-generation/model-transport";
import { codexCliFixture } from "../fixtures/journal-generation/codex-cli";
import { emptyKnowledge, generationFixture, outputFor } from "../fixtures/journal-generation/synthetic";

const testUrl = process.env.HIKARI_TEST_DATABASE_URL;
const database = testUrl ? describe : describe.skip;
const migration = "028_site_inference_profiles.sql";
const legacyId = "hikari:site-inference:site";
const old = randomBytes(32).toString("base64");
const next = randomBytes(32).toString("base64");
const oldRing = JSON.stringify({ old });
const rotatedRing = JSON.stringify({ next, old });
const newRing = JSON.stringify({ next });
const keyA = "fixture-first-key-keep-private";
const keyB = "fixture-second-key-keep-private";
const privateRuntime = "private-fixture-runtime";
const httpA = { provider: "openai-compatible", baseUrl: "https://8.8.8.8/prefix/v1", model: "gateway/a:2026", apiKey: keyA } as const;
const httpB = { provider: "openai-compatible", baseUrl: "https://1.1.1.1/another-prefix/chat/completions/", model: "gateway-b", apiKey: keyB } as const;
const codex = { provider: "codex-subscription", model: "gpt-6-luna", effort: "max", runtimeRef: privateRuntime } as const;
const answer = { model: "fixture-reported-model", choices: [{ message: { content: '{"value":7}' } }], usage: { total_tokens: 5 } };
const request = (configVersion: number) => ({
    configVersion, requestId: randomUUID(), purpose: "fixture-generation", promptVersion: "fixture-v1",
    input: { weather: "fixture" }, outputSchema: z.object({ value: z.number() }).strict(),
});

function signal<T = void>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(done => { resolve = done; });
    return { promise, resolve };
}
async function waitFor(probe: () => Promise<boolean>) {
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
        if (await probe()) return;
        await setTimeout(20);
    }
    throw Error("Isolated migration process did not reach the expected transaction boundary");
}
function childEnvironment(url: string, ring: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
    return { PATH: process.env.PATH, NODE_ENV: "test", TZ: "Asia/Shanghai", HIKARI_DATABASE_URL: url, HIKARI_CREDENTIAL_KEYS: ring, ...extra };
}
const nodeScript = (script: string, args: string[] = []) => ["--conditions=react-server", "--import", "tsx", script, ...args];

database("named journal model profiles in isolated PostgreSQL", () => {
    let schema: string, url: string, admin: Pool, pool: Pool;
    let privateDir: string | undefined;
    async function setup(migrateFromLegacy = false) {
        if (!testUrl || process.env.HIKARI_DATABASE_URL !== testUrl || !/test/i.test(new URL(testUrl).pathname))
            throw Error("Explicit isolated test database required");
        schema = `journal_profiles_test_${randomUUID().replaceAll("-", "")}`;
        admin = new Pool({ connectionString: testUrl });
        await admin.query(`CREATE SCHEMA ${schema}`);
        const selected = new URL(testUrl);
        selected.searchParams.set("options", `-c search_path=${schema}`);
        selected.searchParams.set("application_name", schema);
        url = selected.href;
        selected.searchParams.set("application_name", "profile-test-observer");
        pool = new Pool({ connectionString: selected.href });
        vi.stubEnv("HIKARI_DATABASE_URL", url);
        vi.stubEnv("HIKARI_CREDENTIAL_KEYS", oldRing);
        if (migrateFromLegacy) {
            const directory = new URL("../../src/server/workspace/migrations/", import.meta.url);
            await pool.query("CREATE TABLE workspace_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
            for (const file of (await readdir(directory)).filter(file => /^\d+_[\w-]+\.sql$/.test(file) && file < migration).sort()) {
                await pool.query(await readFile(new URL(file, directory), "utf8"));
                await pool.query("INSERT INTO workspace_migrations(version) VALUES($1)", [file]);
            }
        } else expect(migrate().status).toBe(0);
    }
    afterEach(async () => {
        await closeDatabase();
        await pool?.end();
        await admin?.query(`DROP SCHEMA ${schema} CASCADE`);
        await admin?.end();
        if (privateDir) await rm(privateDir, { recursive: true, force: true });
        privateDir = undefined;
        vi.unstubAllEnvs();
    });
    const migrate = (ring = oldRing) => spawnSync(process.execPath, nodeScript("scripts/workspace-migrate.ts"), {
        env: childEnvironment(url, ring), encoding: "utf8", timeout: 8000,
    });
    function cli(args: string[], input?: unknown, ring = oldRing, extra?: Record<string, string>) {
        return spawnSync(process.execPath, nodeScript("scripts/journal-model-config.ts", args), {
            env: childEnvironment(url, ring, extra), encoding: "utf8", timeout: 8000,
            input: input === undefined ? undefined : JSON.stringify(input),
        });
    }
    function json(command: ReturnType<typeof cli>) {
        expect(command.status, command.stderr).toBe(0);
        expect(command.stderr).toBe("");
        for (const secret of [keyA, keyB, privateRuntime, "8.8.8.8", "1.1.1.1", "credential", "apiKey", "authDirectory"])
            expect(command.stdout).not.toContain(secret);
        return JSON.parse(command.stdout);
    }
    async function legacyHttp(version: number, ciphertextVersion = version) {
        const credential = encryptCredential(legacyId, ciphertextVersion, keyA);
        const settings = { endpoint: "https://8.8.8.8/prefix/v1/chat/completions", timeoutMs: 420_000 };
        await pool.query(`
            UPDATE site_inference_configs SET version=$1,enabled=true,provider='openai-compatible',
                model=$2,settings=$3,credential=$4 WHERE id='site'`, [version, httpA.model, settings, credential]);
        return credential;
    }
    async function migrationDidRollBack(version: number, credential: ReturnType<typeof encryptCredential>, ciphertextVersion = version) {
        expect((await pool.query("SELECT to_regclass('site_inference_profiles') AS relation")).rows[0].relation).toBeNull();
        expect((await pool.query("SELECT 1 FROM workspace_migrations WHERE version=$1", [migration])).rowCount).toBe(0);
        const { rows: [row] } = await pool.query("SELECT version,enabled,credential FROM site_inference_configs WHERE id='site'");
        expect(row).toEqual({ version, enabled: true, credential });
        expect(decryptCredential(legacyId, ciphertextVersion, row.credential)).toBe(keyA);
    }
    async function activeHttp(version: number) {
        const active = await loadSiteConfig(version);
        if (active.provider !== "openai-compatible") throw Error("Expected the fixture HTTP profile");
        return active;
    }
    it("migrates a new database repeatedly and preserves the explicit unconfigured state", async () => {
        await setup();
        expect(migrate().status).toBe(0);
        expect((await pool.query("SELECT version FROM workspace_migrations WHERE version=$1", [migration])).rowCount).toBe(1);
        expect(await listSiteModelProfiles()).toEqual([]);
        expect(await getSiteConfigView()).toMatchObject({ configured: false, version: 0, enabled: false, activeProfile: null });
        await expect(loadSiteConfig(0)).rejects.toMatchObject({ code: "SITE_MODEL_NOT_CONFIGURED" });
    });
    it("migrates enabled HTTP at the same activity version, decrypts old AAD and verifies the rotated new binding", async () => {
        await setup(true);
        const credential = await legacyHttp(11);
        expect(decryptCredential(legacyId, 11, credential)).toBe(keyA);
        const result = migrate(rotatedRing);
        expect(result.status).toBe(0);
        expect(result.stdout + result.stderr).not.toContain(keyA);
        vi.stubEnv("HIKARI_CREDENTIAL_KEYS", newRing);
        const active = await activeHttp(11);
        expect(active).toMatchObject({ profileRevision: 1, model: httpA.model, outputMode: "json_schema", maxInFlightPerRun: 1, timeoutMs: 420_000, credential: { keyId: "next" } });
        expect(decryptSiteCredential(active)).toBe(keyA);
        expect(() => decryptCredential(legacyId, 11, active.credential)).toThrow();
        expect(() => decryptSiteCredential({ ...active, profileRevision: 2 })).toThrow();
        expect(() => decryptSiteCredential({ ...active, profileId: randomUUID() })).toThrow();
        expect((await pool.query("SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='site_inference_configs' AND column_name='credential'")).rowCount).toBe(0);
        expect(json(cli(["status"], undefined, newRing))).toMatchObject({ activeProfile: { name: "default", revision: 1 }, version: 11 });
        expect(migrate(newRing).status).toBe(0);
        expect(await activeHttp(11)).toEqual(active);
        expect(active).toMatchObject({ stageParams: {}, escalationModel: null });
        await pool.query("UPDATE site_inference_profiles SET settings=jsonb_set(settings,'{maxInFlightPerRun}','31')");
        await pool.query("UPDATE site_inference_configs SET settings=jsonb_set(settings,'{maxInFlightPerRun}','31')");
        expect(await activeHttp(11)).toMatchObject({ maxInFlightPerRun: 8, outputMode: "json_schema", stageParams: {}, escalationModel: null });
        expect(json(cli(["status"], undefined, newRing))).toMatchObject({ version: 11, maxInFlightPerRun: 8 });
        expect((await pool.query("SELECT settings->>'maxInFlightPerRun' AS value FROM site_inference_profiles")).rows).toEqual([{ value: "31" }]);
    });
    it.each([
        { label: "enabled Codex", version: 9, enabled: true, provider: "codex-subscription", model: "gpt-6-luna", settings: { runtimeRef: privateRuntime, effort: "max", timeoutMs: 240_000 } },
        { label: "disabled HTTP", version: 12, enabled: false, provider: "openai-compatible", model: "legacy-off", settings: { timeoutMs: 260_000 } },
        { label: "unconfigured", version: 0, enabled: false, provider: null, model: null, settings: {} },
    ])("preserves the $label legacy identity and version", async legacy => {
        await setup(true);
        await pool.query("UPDATE site_inference_configs SET version=$1,enabled=$2,provider=$3,model=$4,settings=$5 WHERE id='site'",
            [legacy.version, legacy.enabled, legacy.provider, legacy.model, legacy.settings]);
        expect(migrate("{}").status).toBe(0);
        expect(await getSiteConfigView()).toMatchObject({ configured: legacy.provider !== null, version: legacy.version, enabled: legacy.enabled, provider: legacy.provider, model: legacy.model });
        if (legacy.enabled) {
            expect(await loadSiteConfig(legacy.version)).toMatchObject({ provider: legacy.provider, runtimeRef: privateRuntime, effort: "max", timeoutMs: 240_000, maxInFlightPerRun: 1 });
            expect(await listSiteModelProfiles()).toMatchObject([{ name: "default", revision: 1, active: true }]);
        } else {
            expect(await listSiteModelProfiles()).toEqual([]);
            await expect(loadSiteConfig(legacy.version)).rejects.toMatchObject({ code: legacy.provider ? "SITE_MODEL_DISABLED" : "SITE_MODEL_NOT_CONFIGURED" });
        }
    });
    it("rolls back on wrong source version, missing old key and failure after rewrap, then retries successfully", async () => {
        await setup(true);
        const wrongCredential = await legacyHttp(3, 2);
        const badVersion = migrate(rotatedRing);
        expect(badVersion.status).toBe(1);
        expect(badVersion.stderr).not.toContain(keyA);
        await migrationDidRollBack(3, wrongCredential, 2);
        const correct = await legacyHttp(3);
        const missingKey = migrate(newRing);
        expect(missingKey.status).toBe(1);
        expect(missingKey.stderr).not.toContain(keyA);
        await migrationDidRollBack(3, correct);
        await pool.query(`
            CREATE FUNCTION fail_migration_marker() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN RAISE EXCEPTION 'fixture migration marker failure'; END $$;
            CREATE TRIGGER fail_migration_marker BEFORE INSERT ON workspace_migrations
            FOR EACH ROW WHEN (NEW.version = '028_site_inference_profiles.sql') EXECUTE FUNCTION fail_migration_marker()
        `);
        const failed = migrate(rotatedRing);
        expect(failed.status).toBe(1);
        expect(failed.stdout + failed.stderr).not.toContain(keyA);
        expect(failed.stderr).not.toContain("fixture migration marker failure");
        await migrationDidRollBack(3, correct);
        await pool.query("DROP TRIGGER fail_migration_marker ON workspace_migrations");
        expect(migrate(rotatedRing).status).toBe(0);
        vi.stubEnv("HIKARI_CREDENTIAL_KEYS", newRing);
        expect(decryptSiteCredential(await activeHttp(3))).toBe(keyA);
    }, 15_000);
    it("rolls back when the migration process exits before committing its marker", async () => {
        await setup(true);
        const credential = await legacyHttp(8);
        await pool.query(`
            CREATE FUNCTION hold_migration_marker() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN PERFORM pg_advisory_xact_lock(74190228); RETURN NEW; END $$;
            CREATE TRIGGER hold_migration_marker BEFORE INSERT ON workspace_migrations
            FOR EACH ROW WHEN (NEW.version = '028_site_inference_profiles.sql') EXECUTE FUNCTION hold_migration_marker()
        `);
        const lock = await pool.connect();
        const activity = await pool.connect();
        await lock.query("SELECT pg_advisory_lock(74190228)");
        const child = spawn(process.execPath, nodeScript("scripts/workspace-migrate.ts"), { env: childEnvironment(url, rotatedRing), stdio: "ignore" });
        const exited = new Promise<NodeJS.Signals | null>((resolve, reject) => {
            child.once("error", reject);
            child.once("exit", (_status, reason) => resolve(reason));
        });
        const busy = async (blocked: boolean) => (await activity.query(`
            SELECT 1 FROM pg_stat_activity WHERE application_name=$1
            AND (NOT $2 OR (wait_event='advisory' AND query LIKE 'INSERT INTO workspace_migrations%'))`,
            [schema, blocked])).rowCount !== 0;
        try {
            await waitFor(() => busy(true));
            expect(child.kill("SIGKILL")).toBe(true);
            expect(await exited).toBe("SIGKILL");
        } finally {
            if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
            await lock.query("SELECT pg_advisory_unlock(74190228)");
            lock.release();
            try { await waitFor(async () => !await busy(false)); }
            finally { activity.release(); }
        }
        await migrationDidRollBack(8, credential);
        await pool.query("DROP TRIGGER hold_migration_marker ON workspace_migrations");
        expect(migrate(rotatedRing).status).toBe(0);
        vi.stubEnv("HIKARI_CREDENTIAL_KEYS", newRing);
        expect(decryptSiteCredential(await activeHttp(8))).toBe(keyA);
    }, 15_000);

    it("saves two HTTP profiles and a Codex profile through the CLI, then round-trips the normal model service", async () => {
        await setup();
        privateDir = await mkdtemp(join(tmpdir(), "hikari-profile-test-"));
        const file = join(privateDir, "settings.json");
        const stageParams = { analysis: { maxTokens: 512, reasoningEffort: "high" }, editorial: { maxTokens: 1024 }, review: { reasoningEffort: "low" } };
        const escalationModel = "gateway-b/strong";
        await writeFile(file, JSON.stringify({ ...httpB, baseRevision: 0, outputMode: "json_object", maxInFlightPerRun: 2, stageParams, escalationModel }), { mode: 0o600 });
        for (const options of [{ maxInFlightPerRun: 9 }, { maxInFlightPerRun: 0 }, { stageParams: { review: { maxTokens: 0 } } }, { escalationModel: keyA }]) {
            const rejected = cli(["profile", "save", "invalid", "-"], { ...httpA, baseRevision: 0, ...options });
            expect(rejected.status).toBe(1);
            expect(JSON.parse(rejected.stderr)).toEqual({ code: "SITE_MODEL_INVALID_INPUT" });
        }
        expect(json(cli(["profile", "save", "A", "-"], { ...httpA, baseRevision: 0 }))).toMatchObject({ name: "A", revision: 1, active: false });
        expect(json(cli(["profile", "save", "B", file]))).toMatchObject({ name: "B", revision: 1, active: false });
        expect(json(cli(["profile", "save", "runner", "-"], { ...codex, baseRevision: 0 }))).toMatchObject({ revision: 1, active: false });
        expect(json(cli(["profile", "list"]))).toMatchObject([{ name: "A" }, { name: "B" }, { name: "runner" }]);
        expect(json(cli(["status"]))).toMatchObject({ configured: false, version: 0, enabled: false });

        const observed: unknown[] = [];
        const run = createSiteModelService({
            transport: async (endpoint, apiKey, body, _abort, authorize) => {
                await authorize?.(() => observed.push({ endpoint, apiKey, model: z.object({ model: z.string() }).parse(body).model }));
                return pinnedReply(answer);
            },
            codex: async call => {
                await call.authorize(() => observed.push({ provider: "codex-subscription", runtimeRef: call.runtimeRef, model: call.model }));
                return { text: '{"value":7}', observed: { model: null, effort: null }, runtimeVersion: "codex-cli fixture", usage: { inputTokens: null, cachedInputTokens: null, outputTokens: null, totalTokens: null } };
            },
        });
        let version = 0;
        for (const name of ["A", "B", "A", "runner", "A"]) {
            const expected = name === "A" ? { outputMode: "text", maxInFlightPerRun: 4, stageParams: {}, escalationModel: null }
                : name === "B" ? { outputMode: "json_object", maxInFlightPerRun: 2, stageParams, escalationModel }
                : { outputMode: null, maxInFlightPerRun: 1, stageParams: null, escalationModel: null };
            expect(json(cli(["activate", name, "1", String(version)]))).toMatchObject({ version: version + 1, activeProfile: { name, revision: 1 }, ...expected });
            const result = await run(request(++version));
            expect(result).toMatchObject({ configVersion: version, output: { value: 7 } });
            if (name !== "runner") expect(await activeHttp(version)).toMatchObject(expected);
        }
        const a = { endpoint: "https://8.8.8.8/prefix/v1/chat/completions", apiKey: keyA, model: httpA.model };
        expect(observed).toEqual([a,
            { endpoint: "https://1.1.1.1/another-prefix/chat/completions", apiKey: keyB, model: httpB.model },
            a, { provider: "codex-subscription", runtimeRef: privateRuntime, model: codex.model }, a]);
        expect(json(cli(["activate", "A", "1", String(version)]))).toMatchObject({ version });
        const bad = cli(["activate", "A", "1", "0"]);
        expect(bad.status).toBe(1);
        expect(JSON.parse(bad.stderr)).toEqual({ code: "SITE_CONFIG_CONFLICT", currentVersion: version });

        const stub = vi.fn<PinnedModelTransport>(async (_endpoint, _key, _body, _signal, authorize) => {
            await authorize?.(() => {});
            return pinnedReply(answer);
        });
        const gateway = createSiteModelGateway({ transport: stub });
        const call = (modelOverride: string, configVersion: number) => gateway({
            ...request(configVersion), modelOverride, generationRunId: randomUUID(), operation: "repair", allowedWriteKeys: ["b1"], responseSchema: {},
        });
        await expect(call(escalationModel, version)).rejects.toMatchObject({ code: "SITE_MODEL_INVALID_INPUT" });
        expect(json(cli(["activate", "B", "1", String(version)]))).toMatchObject({ escalationModel, stageParams });
        version++;
        await expect(call(httpB.model, version)).rejects.toMatchObject({ code: "SITE_MODEL_INVALID_INPUT" });
        expect(stub).not.toHaveBeenCalled();
        await expect(call(escalationModel, version)).resolves.toMatchObject({ requested: { model: escalationModel }, payload: '{"value":7}' });
        expect(stub).toHaveBeenCalledExactlyOnceWith("https://1.1.1.1/another-prefix/chat/completions", keyB,
            expect.objectContaining({ model: escalationModel }), expect.any(AbortSignal), expect.any(Function), expect.any(Function), undefined);
    }, 20_000);
    it("switches Codex to default text and back through CLI and the normal leased whole-edition entry", async () => {
        await setup();
        privateDir = await mkdtemp(join(tmpdir(), "hikari-t04-runner-"));
        const executable = join(privateDir, "codex.mjs"), authDirectory = join(privateDir, "auth"), logPath = join(privateDir, "dispatch.jsonl");
        const modePath = join(privateDir, "mode");
        await mkdir(authDirectory, { mode: 0o700 });
        await writeFile(join(authDirectory, "auth.json"), JSON.stringify({ auth_mode: "chatgpt", tokens: { access_token: "synthetic-access", refresh_token: "synthetic-refresh" } }), { mode: 0o600 });
        await writeFile(executable, codexCliFixture, { mode: 0o700 });
        await writeFile(modePath, "whole-journal");
        vi.stubEnv("HIKARI_CODEX_RUNTIMES", JSON.stringify({ [privateRuntime]: { executable, authDirectory } }));
        json(cli(["profile", "save", "runner", "-"], { ...codex, baseRevision: 0 }));
        const { baseUrl, apiKey, model: modelId } = httpA;
        expect(json(cli(["profile", "save", "text", "-"], { provider: "openai-compatible", baseRevision: 0, baseUrl, apiKey, model: modelId }))).toMatchObject({ name: "text", revision: 1 });
        const store = createGenerationStore({ pool, now: () => new Date() });
        const http: { endpoint: string; key: string; body: unknown }[] = [];
        const replies = new Map<string, string>();
        const gateway = createSiteModelGateway({ transport: async (endpoint, key, body, signal, authorize, receive, sse) => {
            await authorize?.(() => {signal.throwIfAborted(); http.push({endpoint, key, body});});
            const {messages} = z.object({messages: z.array(z.object({content: z.string()})).length(2)}).parse(body);
            const event = {model: "fixture-observed-text", choices: [{index: 0, delta: {
                content: replies.get(messages.map(message => message.content).join("\n\n")),
            }, finish_reason: "stop"}], usage: {prompt_tokens: 7, completion_tokens: 3, total_tokens: 10, prompt_tokens_details: {cached_tokens: 0}}};
            expect(sse).toBeDefined();
            sse!.onHeaders();
            sse!.onEvent(event);
            const response = pinnedReply(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`, {eventStream: {malformed: false}});
            receive?.(response);
            return response;
        }});
        let version = 0;
        for (const profile of ["runner", "text", "runner"]) {
            const selected = json(cli(["activate", profile, "1", String(version)]));
            expect(selected).toMatchObject({ version: ++version, activeProfile: { name: profile, revision: 1 } });
            const config = await loadSiteConfig(version);
            const asOf = new Date();
            const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", dateStyle: "short" }).format(asOf);
            const input = generationFixture(`t04-whole-${version}`, date);
            input.now = asOf.toISOString();
            for (const series of input.evidence.series) series.fetchedAt = series.checkedAt = input.now;
            input.evidence.target.locationId = `geonames:${891900000 + version}`;
            input.configVersion = version;
            const deps = { knowledge: emptyKnowledge, clock: Date.now };
            const checked = await prepareJournalCheck(input, deps);
            const { locationId: placeId, localDate } = input.evidence.target;
            await store.visit(input.evidence.target);
            await store.enqueueCheck({ placeId, localDate }, 10);
            await store.completeCheck((await store.claim({ kind: "check", leaseMs: 60_000 }))!, checked);
            const lease = (await store.claim({ kind: "generate", leaseMs: 60_000 }))!;
            expect(lease.placeId).toBe(placeId);
            const executions: SiteModelResult[] = [];
            const result = await executeLeasedJournalGeneration(store, lease, input, { ...deps, callModel: async request => {
                const prompt = request.prompt!;
                // Text mode embeds the schema in the user message. Codex gets it via --output-schema.
                const suffix = profile === "text"
                    ? `\n\n请只返回符合以下 JSON Schema 的 JSON 对象。\n${JSON.stringify(request.responseSchema)}`
                    : "";
                const text = `${prompt.system}\n\n${prompt.user}${suffix}`;
                replies.set(text, JSON.stringify(outputFor(request)));
                if (profile === "runner")
                    await writeFile(join(privateDir!, "outputs.json"), JSON.stringify(Object.fromEntries(replies)), {mode: 0o600});
                const execution = await gateway(request);
                executions.push(execution);
                return execution;
            }});
            const auditRow = (await pool.query("SELECT digest FROM journal_generation_analysis WHERE job_id=$1", [lease.jobId])).rows[0];
            const audit = await store.getGenerationAnalysis(auditRow.digest);
            expect(audit?.analysis.v3Audit?.usage).toMatchObject({calls: executions.length, unknownUsageCalls: 0});
            expect(executions.length).toBe(6);
            for (const execution of executions) {
                expect(execution).toMatchObject({requested: {model: config.model, provider: config.provider}, receipt: {
                    generationRunId: audit?.analysis.v3Audit?.runId, configVersion: version,
                    profileId: config.profileId, profileRevision: 1, outputMode: profile === "text" ? "text" : null,
                    dispatchState: "dispatched", usageState: "reported", responseComplete: true,
                }});
                expect(execution.receipt?.providerDurationMs).toBeGreaterThanOrEqual(0);
                if (profile === "runner") {
                    expect(execution.receipt?.lockWaitMs).toBeGreaterThanOrEqual(0);
                    expect(execution.observed.model).toBeNull();
                } else expect(execution.observed.model).toBe("fixture-observed-text");
            }
            const edition = await store.publish(result.candidate!.lease, { operationId: randomUUID(), expectedDigest: result.candidate!.digest });
            const read = await store.read({ placeId, localDate });
            expect(read.status === "available" && read.edition?.id).toBe(edition.id);
        }
        const actualCli = (await readFile(logPath, "utf8")).trim().split("\n").map(line => JSON.parse(line));
        expect(actualCli.length).toBe(12);
        expect(actualCli.filter(record => record.prompt.includes("有合格窗口的目标各写一次"))).toHaveLength(2);
        for (const record of actualCli) {
            expect(record.config).toMatchObject({ model: "gpt-6-luna", model_reasoning_effort: "max", "features.shell_tool": false });
            expect(record.args).toContain("--output-schema");
            expect(record.prompt).not.toMatch(/synthetic-access|synthetic-refresh|auth.json/);
        }
        expect(http.length).toBe(6);
        for (const observed of http) {
            expect(observed).toMatchObject({ endpoint: "https://8.8.8.8/prefix/v1/chat/completions", key: keyA, body: { model: modelId, stream: true } });
            expect(observed.body).not.toHaveProperty("response_format");
            expect(observed.body).not.toHaveProperty("tools");
        }
        expect((await pool.query("SELECT tablename FROM pg_tables WHERE schemaname=$1 AND tablename LIKE 'journal%block%'", [schema])).rows).toEqual([]);

        await writeFile(modePath, "reported-then-invalid");
        const receive = vi.fn<(value: SiteModelOriginal) => void>();
        const result = await createSiteModelGateway()({ ...request(version), generationRunId: randomUUID(), operation: "review",
            allowedWriteKeys: [], responseSchema: { type: "object" }, onOriginal: receive }).catch(error => error);
        expect(result).toMatchObject({ code: "SITE_MODEL_INVALID_RESPONSE", execution: {
            receipt: { operation: "review", dispatchState: "dispatched", usageState: "reported" },
            usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 4, totalTokens: 4 },
        } });
        expect(receive).toHaveBeenCalledExactlyOnceWith({ source: "codex-message", bytes: new Uint8Array(Buffer.from('{"answer":42}')), complete: true });
        expect(JSON.stringify(result)).not.toContain(privateDir);

        await writeFile(modePath, "hang");
        const call = createSiteModelGateway(), stopHolder = new AbortController();
        const reviewRequest = () => ({ ...request(version), generationRunId: randomUUID(), operation: "review" as const, allowedWriteKeys: [] as const, responseSchema: { type: "object" } });
        const holder = call({ ...reviewRequest(), signal: stopHolder.signal }).catch(error => error);
        try {
            await waitFor(async () => (await readFile(logPath, "utf8")).trim().split("\n").length === actualCli.length + 2);
            const queued = await call({ ...reviewRequest(), deadline: Date.now() + 150 }).catch(error => error);
            expect(queued).toMatchObject({ code: "SITE_MODEL_TIMEOUT", execution: { receipt: {
                dispatchState: "not-dispatched", usageState: "not-dispatched", providerDurationMs: null, lockWaitMs: null,
            } } });
            expect(queued.execution.receipt.dispatchWaitMs).toBeGreaterThanOrEqual(140);
            expect((await readFile(logPath, "utf8")).trim().split("\n")).toHaveLength(actualCli.length + 2);
        } finally { stopHolder.abort(); }
        expect(await holder).toMatchObject({ code: "SITE_MODEL_CANCELLED", execution: { receipt: {
            dispatchState: "dispatched", usageState: "unknown", responseBytes: null,
        } } });
    }, 60_000);
    it("rejects exposed input paths and malformed payloads while preserving legacy update and recover-runtime", async () => {
        await setup();
        privateDir = await mkdtemp(join(tmpdir(), "hikari-profile-test-"));
        const file = join(privateDir, "fixture-private-path.json");
        const link = join(privateDir, "linked-config");
        const payload = { baseVersion: 0, provider: "openai-compatible", endpoint: httpA.baseUrl, model: "legacy-model", apiKey: keyA, outputMode: "json_schema" };
        await writeFile(file, JSON.stringify(payload));
        await chmod(file, 0o644);
        await symlink(file, link);
        for (const result of [cli(["update", file]), cli(["profile", "save", "A", link]), cli(["update", "-"], { ...payload, apiKey: keyA + "\n" })]) {
            expect(result.status).toBe(1);
            expect(JSON.parse(result.stderr)).toEqual({ code: "SITE_MODEL_INVALID_INPUT" });
            expect(result.stdout + result.stderr).not.toMatch(/fixture-first-key|linked-config|fixture-private-path/);
        }
        await chmod(file, 0o600);
        expect(json(cli(["update", file]))).toMatchObject({ version: 1, activeProfile: { name: "default", revision: 1 }, outputMode: "json_schema" });
        const authDirectory = join(privateDir, "private-auth");
        await mkdir(authDirectory, { mode: 0o700 });
        await writeFile(join(authDirectory, "auth.json"), JSON.stringify({ auth_mode: "chatgpt", tokens: { access_token: keyA, refresh_token: keyB } }), { mode: 0o600 });
        const env = { HIKARI_CODEX_RUNTIMES: JSON.stringify({ [privateRuntime]: { executable: "/usr/bin/false", authDirectory } }) };
        for (const args of [["recover-runtime", privateRuntime], ["recover-runtime", privateRuntime, "--keep-current-auth"]])
            expect(json(cli(args, undefined, oldRing, env))).toEqual({ recoveredRuns: 0, retainedConflictRuns: 0 });
    }, 15_000);

    it("CAS protects concurrent saves, active revisions, rewrap and stale names across removal", async () => {
        await setup();
        const contenders = await Promise.allSettled([
            saveSiteModelProfile("A", { ...httpA, baseRevision: 0 }),
            saveSiteModelProfile("A", { ...httpA, baseRevision: 0 }),
        ]);
        expect(contenders.filter(result => result.status === "fulfilled")).toHaveLength(1);
        expect(contenders.find(result => result.status === "rejected")).toMatchObject({ reason: { code: "SITE_CONFIG_CONFLICT" } });
        await saveSiteModelProfile("B", { ...httpB, baseRevision: 0 });
        await activateSiteModelProfile("A", 1, 0);
        const original = await activeHttp(1);
        const edit = {...httpA, apiKey: undefined};
        await expect(saveSiteModelProfile("A", { ...edit, baseRevision: 1 })).rejects.toMatchObject({ code: "SITE_CONFIG_CONFLICT" });
        await expect(saveSiteModelProfile("A", { ...edit, baseRevision: 1, baseVersion: 0 })).rejects.toMatchObject({ code: "SITE_CONFIG_CONFLICT" });
        await expect(saveSiteModelProfile("A", { ...edit, baseUrl: httpB.baseUrl, baseRevision: 1, baseVersion: 1 })).rejects.toMatchObject({ code: "SITE_MODEL_INVALID_INPUT" });
        vi.stubEnv("HIKARI_CREDENTIAL_KEYS", newRing);
        await expect(saveSiteModelProfile("A", { ...edit, baseRevision: 1, baseVersion: 1 })).rejects.toMatchObject({ code: "SITE_MODEL_UNAVAILABLE" });
        await expect(activateSiteModelProfile("B", 1, 1)).rejects.toMatchObject({ code: "SITE_MODEL_UNAVAILABLE" });
        expect(await activeHttp(1)).toEqual(original);
        vi.stubEnv("HIKARI_CREDENTIAL_KEYS", rotatedRing);
        expect(await saveSiteModelProfile("A", { ...edit, baseUrl: "https://8.8.8.8/new-path", baseRevision: 1, baseVersion: 1 })).toMatchObject({ revision: 2, active: true });
        const current = await activeHttp(2);
        expect(current.credential.keyId).toBe("next");
        expect(decryptSiteCredential(current)).toBe(keyA);
        expect(() => decryptSiteCredential({ ...current, credential: original.credential })).toThrow();
        await expect(activateSiteModelProfile("A", 1, 2)).rejects.toMatchObject({ code: "SITE_CONFIG_CONFLICT" });

        expect(json(cli(["profile", "remove", "B", "1"], undefined, rotatedRing))).toMatchObject({ version: 2, activeProfile: { name: "A", revision: 2 } });
        expect(await listSiteModelProfiles()).toMatchObject([{ name: "A" }]);
        expect(await saveSiteModelProfile("B", { ...httpB, baseRevision: 0 })).toMatchObject({ revision: 2 });
        await expect(activateSiteModelProfile("B", 1, 2)).rejects.toMatchObject({ code: "SITE_CONFIG_CONFLICT" });
        await expect(removeSiteModelProfile("A", 2)).rejects.toMatchObject({ code: "SITE_CONFIG_CONFLICT" });
        await expect(removeSiteModelProfile("A", 2, 1)).rejects.toMatchObject({ code: "SITE_CONFIG_CONFLICT" });
        expect(json(cli(["profile", "remove", "A", "2", "2"], undefined, rotatedRing))).toMatchObject({ enabled: false, version: 3, activeProfile: null });
        expect((await pool.query("SELECT provider,model,settings,credential FROM site_inference_profiles WHERE name='A'")).rows[0]).toEqual({ provider: null, model: null, settings: {}, credential: null });
        await expect(loadSiteConfig(2)).rejects.toMatchObject({ code: "SITE_CONFIG_CHANGED" });
    });

    it("revokes in-flight and late results across processes, then forbids old publication after switching back", async () => {
        await setup();
        await saveSiteModelProfile("A", { ...httpA, baseRevision: 0 });
        await saveSiteModelProfile("B", { ...httpB, baseRevision: 0 });
        await activateSiteModelProfile("A", 1, 0);
        const beforeDispatch = signal(), dispatch = signal(), beforeReply = signal(), reply = signal();
        const sent = vi.fn();
        const staleDispatch = createSiteModelService({ transport: async (_endpoint, _key, _body, _signal, authorize) => {
            beforeDispatch.resolve(); await dispatch.promise;
            await authorize?.(sent); return pinnedReply(answer);
        } })(request(1));
        const staleReply = createSiteModelService({ transport: async (_endpoint, _key, _body, _signal, authorize) => {
            await authorize?.(() => {}); beforeReply.resolve();
            await reply.promise; return pinnedReply(answer);
        } })(request(1));
        const dispatchRejected = expect(staleDispatch).rejects.toMatchObject({ code: "SITE_CONFIG_CHANGED" });
        const replyRejected = expect(staleReply).rejects.toMatchObject({ code: "SITE_CONFIG_CHANGED", execution: { usage: { totalTokens: 5 } } });
        await Promise.all([beforeDispatch.promise, beforeReply.promise]);
        expect(json(cli(["activate", "B", "1", "1"]))).toMatchObject({ version: 2 });
        dispatch.resolve(); reply.resolve();
        await Promise.all([dispatchRejected, replyRejected]);
        expect(sent).not.toHaveBeenCalled();

        const race = await Promise.allSettled([activateSiteModelProfile("A", 1, 2), activateSiteModelProfile("B", 1, 2)]);
        // A true change wins unless the idempotent reselect obtains the lock first.
        expect(race[0]).toMatchObject({ status: "fulfilled", value: { version: 3 } });
        await expect(transaction(client => assertSiteConfigVersion(client, 1))).rejects.toMatchObject({ code: "SITE_CONFIG_CHANGED" });
        await expect(transaction(client => assertSiteConfigVersion(client, 3))).resolves.toBeUndefined();
        await saveSiteModelProfile("runner", { ...codex, baseRevision: 0 });
        const competing = await Promise.allSettled([activateSiteModelProfile("B", 1, 3), activateSiteModelProfile("runner", 1, 3)]);
        expect(competing.filter(result => result.status === "fulfilled")).toHaveLength(1);
        expect(competing.find(result => result.status === "rejected")).toMatchObject({ reason: { code: "SITE_CONFIG_CONFLICT", currentVersion: 4 } });
    });
    it("clears the active credential or runtime reference on disable while keeping other named profiles", async () => {
        await setup();
        await saveSiteModelProfile("A", { ...httpA, baseRevision: 0 });
        await saveSiteModelProfile("runner", { ...codex, baseRevision: 0 });
        await activateSiteModelProfile("A", 1, 0);
        const started = signal();
        let cancelled: AbortSignal | undefined;
        const pending = createSiteModelService({ transport: async (_endpoint, _key, _body, signal, authorize) => {
            await authorize?.(() => {}); cancelled = signal; started.resolve();
            return new Promise(() => {});
        } })(request(1));
        const rejected = expect(pending).rejects.toMatchObject({ code: "SITE_CONFIG_CHANGED" });
        await started.promise;
        expect(await disableSiteConfig(1)).toMatchObject({ enabled: false, version: 2 });
        await rejected;
        expect(cancelled?.aborted).toBe(true);
        expect(await listSiteModelProfiles()).toMatchObject([{ name: "A", active: false, revision: 2, ready: false }, { name: "runner", ready: true }]);
        await expect(activateSiteModelProfile("A", 2, 2)).rejects.toMatchObject({ code: "SITE_MODEL_INVALID_INPUT" });
        await expect(loadSiteConfig(2)).rejects.toMatchObject({ code: "SITE_MODEL_DISABLED" });
        expect((await pool.query("SELECT credential FROM site_inference_profiles WHERE name='A'")).rows[0].credential).toBeNull();
        await activateSiteModelProfile("runner", 1, 2);
        expect(await disableSiteConfig(3)).toMatchObject({ enabled: false, version: 4 });
        expect((await pool.query("SELECT settings FROM site_inference_profiles WHERE name='runner'")).rows[0].settings).not.toHaveProperty("runtimeRef");
        await expect(activateSiteModelProfile("runner", 2, 4)).rejects.toMatchObject({ code: "SITE_MODEL_INVALID_INPUT" });
        await saveSiteModelProfile("A", { ...httpA, baseRevision: 2 });
        expect(await activateSiteModelProfile("A", 3, 4)).toMatchObject({ enabled: true, version: 5 });
    });
});
