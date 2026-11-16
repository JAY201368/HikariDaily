import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { chmod, mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { codexSubscription, recoverCodexRuntime } from "../../src/server/journal/model/codex";
import type { CodexCall } from "../../src/server/journal/model/codex";

// Explicit process fixture, never a live model/authentication or production executable.
const fixture = `#!${process.execPath}
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url));
const args=process.argv.slice(2);
const mode=fs.readFileSync(path.join(root,'mode'),'utf8');
if(args.includes('--version')) {console.log(mode==='version'?'codex-cli unverified':'codex-cli 0.165.0');process.exit();}
if(args.includes('models')) {console.log(JSON.stringify({models:[{slug:'gpt-6-luna',supported_reasoning_levels:[{effort:'max'}],tool_mode:'code_mode_only',multi_agent_version:'v2'}]}));process.exit();}
const config=Object.fromEntries(args.filter(x=>x.includes('=')).map(x=>{const n=x.indexOf('=');let value=x.slice(n+1);try{value=JSON.parse(value)}catch{};return [x.slice(0,n),value]}));
if(args.includes('prompt-input')) {
 console.log(JSON.stringify([{type:'message',role:'developer',content:[{type:'input_text',text:fs.readFileSync(config.model_instructions_file,'utf8')}]},{type:'message',role:'user',content:[{type:'input_text',text:'HIKARI_ISOLATION_PREFLIGHT'}]},...(mode==='preflight'?[{type:'additional_tools',tools:[{name:'shell'}]}]:[])]));process.exit();
}
let prompt='';for await(const chunk of process.stdin)prompt+=chunk;
fs.appendFileSync(path.join(root,'dispatch.jsonl'),JSON.stringify({args,envKeys:Object.keys(process.env),prompt,config,cwd:process.cwd(),authGeneration:JSON.parse(fs.readFileSync(path.join(process.env.CODEX_HOME,'auth.json'),'utf8')).generation??0})+'\\n');
if(mode==='tool'){console.log(JSON.stringify({type:'item.started',item:{type:'command_execution',command:'harmless-fixture'}}));setInterval(()=>{},1000);}
else if(mode==='hang'){setInterval(()=>{},1000);}
else if(mode==='refresh-hang'){
 const authPath=path.join(process.env.CODEX_HOME,'auth.json');const auth=JSON.parse(fs.readFileSync(authPath,'utf8'));auth.generation=(auth.generation??0)+1;fs.writeFileSync(authPath,JSON.stringify(auth),{mode:0o600});
 fs.writeFileSync(path.join(root,'running.json'),JSON.stringify({pid:process.pid,supervisorPid:process.ppid}));setInterval(()=>{},1000);
}
else if(mode==='refresh-conflict'){
 const authPath=path.join(process.env.CODEX_HOME,'auth.json');const auth=JSON.parse(fs.readFileSync(authPath,'utf8'));auth.generation=(auth.generation??0)+1;fs.writeFileSync(authPath,JSON.stringify(auth),{mode:0o600});const current=JSON.parse(fs.readFileSync(path.join(root,'auth/auth.json'),'utf8'));current.generation=999;fs.writeFileSync(path.join(root,'auth/auth.json'),JSON.stringify(current),{mode:0o600});
 console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'{}'}}));console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:1,output_tokens:1}}));
}
else if(mode==='overflow'){process.stdout.write('x'.repeat(300000));setInterval(()=>{},1000);}
else if(mode==='quota'){console.log(JSON.stringify({type:'error',message:'quota exhausted fixture-secret'}));process.exitCode=1;}
else {
 const authPath=path.join(process.env.CODEX_HOME,'auth.json');const auth=JSON.parse(fs.readFileSync(authPath,'utf8'));auth.generation=(auth.generation??0)+1;fs.writeFileSync(authPath,JSON.stringify(auth),{mode:0o600});
 if(fs.existsSync(path.join(root,'active')))fs.writeFileSync(path.join(root,'overlap'),'bad');fs.writeFileSync(path.join(root,'active'),'active');
 await new Promise(resolve=>setTimeout(resolve,60));
 fs.unlinkSync(path.join(root,'active'));
 const events=[{type:'thread.started',thread_id:'fixture'}, {type:'turn.started'}, {type:'item.completed',item:{type:'agent_message',text:JSON.stringify({answer:'摄影'})}}, {type:'turn.completed',usage:{input_tokens:12,cached_input_tokens:3,output_tokens:4}}];
 const bytes=Buffer.from(events.map(x=>JSON.stringify(x)).join('\\n')+'\\n');
 for(let offset=0;offset<bytes.length;offset+=7){process.stdout.write(bytes.subarray(offset,offset+7));await new Promise(resolve=>setImmediate(resolve));}
}
`;

describe("Codex runner process boundary (injected CLI fixture, no external inference)", () => {
    let root: string, authDirectory: string, executable: string;
    const previous = process.env.HIKARI_CODEX_RUNTIMES;
    const processes: number[] = [];
    async function startCrashHarness(timeoutMs = 2000) {
        await rm(path.join(root, "running.json"), { force: true });
        await writeFile(path.join(root, "mode"), "refresh-hang");
        const harness = path.join(root, "parent.mts");
        await writeFile(harness, `import {codexSubscription} from ${JSON.stringify(path.resolve("src/server/journal/model/codex.ts"))};
await codexSubscription({model:"gpt-6-luna",effort:"max",runtimeRef:"fixture",prompt:"{}",schema:{type:"object"},signal:new AbortController().signal,deadline:Date.now()+${timeoutMs},authorize:async dispatch=>dispatch()});`);
        const parent = spawn(process.execPath, ["--conditions=react-server", "--import", "tsx", harness], { cwd: process.cwd(), env: { ...process.env }, stdio: "ignore" });
        processes.push(parent.pid!);
        const deadline = Date.now() + 3000;
        while (Date.now() < deadline) {
            try {
                const running = JSON.parse(await readFile(path.join(root, "running.json"), "utf8")) as {pid:number;supervisorPid:number};
                processes.push(running.pid, running.supervisorPid);
                return { parent, ...running };
            } catch { await new Promise(resolve => setTimeout(resolve, 10)); }
        }
        throw Error("Fixture process did not enter inference");
    }
    const kill = (pid: number, group = false) => { try { process.kill(group ? -pid : pid, "SIGKILL"); } catch {} };
    const generation = async () => JSON.parse(await readFile(path.join(authDirectory, "auth.json"), "utf8")).generation ?? 0;
    const call = (signal = new AbortController().signal): CodexCall => ({ model: "gpt-6-luna", effort: "max", runtimeRef: "fixture", prompt: '{"publicEvidence":42}', schema: { type: "object", properties: { answer: { type: "string" } }, required: ["answer"], additionalProperties: false }, signal, authorize: async dispatch => dispatch() });
    beforeAll(async () => {
        root = await mkdtemp(path.join(tmpdir(), "hikari-codex-fixture-")); await chmod(root, 0o700);
        authDirectory = path.join(root, "auth"); await mkdir(authDirectory, { mode: 0o700 });
        await writeFile(path.join(authDirectory, "auth.json"), JSON.stringify({ auth_mode: "chatgpt", tokens: { access_token: "fixture-access", refresh_token: "fixture-refresh" } }), { mode: 0o600 });
        executable = path.join(root, "fake-cli.mjs"); await writeFile(executable, fixture, { mode: 0o700 });
        process.env.HIKARI_CODEX_RUNTIMES = JSON.stringify({ fixture: { executable, authDirectory } });
    });
    afterAll(async () => { if (previous === undefined) delete process.env.HIKARI_CODEX_RUNTIMES; else process.env.HIKARI_CODEX_RUNTIMES = previous; for (const pid of processes) { kill(pid, true); kill(pid); } await rm(root, { recursive: true, force: true }); });
    it("passes only public stdin and controlled environment; schema/catalog/effort are fixed and unreported metadata stays null", async () => {
        await writeFile(path.join(root, "mode"), "success");
        const result = await codexSubscription(call());
        expect(JSON.parse(result.text)).toEqual({ answer: "摄影" });
        expect(result).toMatchObject({ observed: { model: null, effort: null }, runtimeVersion: "codex-cli 0.165.0", usage: { inputTokens: 12, cachedInputTokens: 3, outputTokens: 4, totalTokens: 16 }, isolation: { toolCount: 0, policyVersion: "codex-tool-free-v1" } });
        const details = JSON.parse((await readFile(path.join(root, "dispatch.jsonl"), "utf8")).trim().split("\n").at(-1)!);
        expect(details.envKeys.filter((name: string) => name !== "__CF_USER_TEXT_ENCODING").sort()).toEqual(["PATH", "HOME", "CODEX_HOME", "TMPDIR", "LANG", "NODE_ENV"].sort());
        expect(details.args).toEqual(expect.arrayContaining(["--ignore-user-config", "--ignore-rules", "--ephemeral", "--output-schema", "--sandbox", "read-only"]));
        expect(details.config).toMatchObject({ model: "gpt-6-luna", model_reasoning_effort: "max", web_search: "disabled", "features.shell_tool": false });
        expect(details.prompt).not.toMatch(/fixture-access|fixture-refresh|auth.json/);
        expect(details.cwd).not.toContain("HikariDaily");
        expect((await stat(path.join(authDirectory, "auth.json"))).mode & 0o777).toBe(0o600);
        expect(JSON.parse(await readFile(path.join(authDirectory, "auth.json"), "utf8")).generation).toBe(1);
    });
    it("serializes the same credential across concurrent calls and persists the newest refreshed bundle", async () => {
        await writeFile(path.join(root, "mode"), "success");
        await Promise.all([codexSubscription(call()), codexSubscription(call())]);
        const details = (await readFile(path.join(root, "dispatch.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
        expect(details.slice(-2).map(value => value.authGeneration)).toEqual([1, 2]);
        expect(JSON.parse(await readFile(path.join(authDirectory, "auth.json"), "utf8")).generation).toBe(3);
        expect(await readdir(root)).not.toContain("overlap");
        expect(await readdir(authDirectory)).not.toContain(".hikari-inference.lock");
    });
    it("rejects runtime drift or inherited tool definitions before any dispatch", async () => {
        const before = await readFile(path.join(root, "dispatch.jsonl"), "utf8");
        for (const mode of ["version", "preflight"]) {
            await writeFile(path.join(root, "mode"), mode);
            await expect(codexSubscription(call())).rejects.toMatchObject({ code: "SITE_MODEL_ISOLATION_FAILED" });
        }
        expect(await readFile(path.join(root, "dispatch.jsonl"), "utf8")).toBe(before);
    });
    it.each([["tool", "SITE_MODEL_ISOLATION_FAILED"], ["overflow", "SITE_MODEL_BUDGET_EXCEEDED"], ["quota", "SITE_MODEL_QUOTA_EXCEEDED"]])("bounds actual runtime event mode %s", async (mode, code) => {
        await writeFile(path.join(root, "mode"), mode);
        await expect(codexSubscription(call())).rejects.toMatchObject({ code });
        expect(await readdir(authDirectory)).not.toContain(".hikari-inference.lock");
    });
    it("recovers a durable refresh after the JS parent crashes; the supervisor enforces its own deadline", async () => {
        const before = await generation();
        const running = await startCrashHarness(1500);
        kill(running.parent.pid!);
        await expect(recoverCodexRuntime("fixture", { timeoutMs: 200 })).rejects.toMatchObject({ code: "SITE_MODEL_TIMEOUT" });
        const recovered = await recoverCodexRuntime("fixture", { timeoutMs: 3000 });
        expect(recovered.recoveredRuns).toBeGreaterThanOrEqual(0);
        expect(await generation()).toBe(before + 1);
    }, 10000);
    it("the CLI inherits flock and prevents recovery while alive even if both parents are gone", async () => {
        const before = await generation();
        const running = await startCrashHarness(10000);
        kill(running.parent.pid!); kill(running.supervisorPid);
        await expect(recoverCodexRuntime("fixture", { timeoutMs: 200 })).rejects.toMatchObject({ code: "SITE_MODEL_TIMEOUT" });
        expect(await generation()).toBe(before);
        kill(running.pid);
        expect((await recoverCodexRuntime("fixture", { timeoutMs: 2000 })).recoveredRuns).toBe(1);
        expect(await generation()).toBe(before + 1);
    }, 10000);
    it("recovers after the complete old process group is killed and resumes using its latest auth", async () => {
        const before = await generation();
        const running = await startCrashHarness(10000);
        kill(running.parent.pid!); kill(running.supervisorPid, true);
        expect((await recoverCodexRuntime("fixture", { timeoutMs: 2000 })).recoveredRuns).toBe(1);
        expect(await generation()).toBe(before + 1);
        await writeFile(path.join(root, "mode"), "success"); await codexSubscription(call());
        expect(await generation()).toBe(before + 2);
    }, 10000);
    it("retains a refreshed bundle and external login on conflict; explicit recovery can keep the current login", async () => {
        const before = await generation();
        await writeFile(path.join(root, "mode"), "refresh-conflict");
        await expect(codexSubscription(call())).rejects.toMatchObject({ code: "SITE_MODEL_AUTH_FAILED" });
        expect(await generation()).toBe(999);
        await expect(recoverCodexRuntime("fixture")).rejects.toMatchObject({ code: "SITE_MODEL_AUTH_FAILED" });
        const runIds = await readdir(path.join(authDirectory, "runs"));
        const recovered = await Promise.all(runIds.map(async id => ({ manifest: JSON.parse(await readFile(path.join(authDirectory, "runs", id, "manifest.json"), "utf8")), auth: JSON.parse(await readFile(path.join(authDirectory, "runs", id, "home/auth.json"), "utf8")) })));
        expect(recovered.some(value => value.manifest.state === "conflict" && value.auth.generation === before + 1)).toBe(true);
        expect(await recoverCodexRuntime("fixture", { conflictResolution: "keep-current-auth" })).toMatchObject({ retainedConflictRuns: 1 });
        expect(await generation()).toBe(999);
        expect((await readdir(path.join(authDirectory, "runs"))).length).toBeGreaterThan(0);
        await writeFile(path.join(root, "mode"), "success"); await codexSubscription(call());
        expect(await generation()).toBe(1000);
    });

    it("cancels a running process and a queued credential lock within the caller deadline", async () => {
        await writeFile(path.join(root, "mode"), "hang");
        const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 500);
        try { await expect(codexSubscription(call(controller.signal))).rejects.toMatchObject({ code: "SITE_MODEL_CANCELLED" }); }
        finally { clearTimeout(timer); }
        expect(await readdir(authDirectory)).not.toContain(".hikari-inference.lock");
        await mkdir(path.join(authDirectory, ".hikari-inference.lock"));
        const queued = new AbortController(); const queuedTimer = setTimeout(() => queued.abort(), 100);
        try { await expect(codexSubscription(call(queued.signal))).rejects.toMatchObject({ code: "SITE_MODEL_CANCELLED" }); }
        finally { clearTimeout(queuedTimer); await rm(path.join(authDirectory, ".hikari-inference.lock"), { recursive: true }); }
    });
});
