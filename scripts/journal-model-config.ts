import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { closeDatabase } from "../src/server/workspace/db";
import {
    activateSiteModelProfile, disableSiteConfig, getSiteConfigView, listSiteModelProfiles, removeSiteModelProfile,
    saveSiteModelProfile, updateSiteConfig,
} from "../src/server/journal/model/config";
import { recoverCodexRuntime } from "../src/server/journal/model/codex";
import { SiteModelError } from "../src/server/journal/model/errors";

const inputLimit = 16 * 1024;
async function readStdin() {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of process.stdin) {
        const bytes = Buffer.from(chunk);
        size += bytes.length;
        if (size > inputLimit) throw new SiteModelError("SITE_MODEL_INVALID_INPUT");
        chunks.push(bytes);
    }
    return Buffer.concat(chunks);
}
async function readPrivateFile(path: string) {
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0 || stat.size > inputLimit)
            throw new SiteModelError("SITE_MODEL_INVALID_INPUT");
        const buffer = Buffer.alloc(inputLimit + 1);
        let size = 0;
        while (size < buffer.length) {
            const { bytesRead } = await handle.read(buffer, size, buffer.length - size, null);
            if (bytesRead === 0) break;
            size += bytesRead;
        }
        if (size > inputLimit) throw new SiteModelError("SITE_MODEL_INVALID_INPUT");
        return buffer.subarray(0, size);
    } finally { await handle.close(); }
}
async function readInput(source: string): Promise<unknown> {
    try {
        const bytes = source === "-" ? await readStdin() : await readPrivateFile(source);
        return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch {
        throw new SiteModelError("SITE_MODEL_INVALID_INPUT");
    }
}
function integer(value: string) {
    if (!/^\d+$/.test(value)) throw new SiteModelError("SITE_MODEL_INVALID_INPUT");
    return Number(value);
}
async function run(args: string[]) {
    const [command, first, second, third, fourth] = args;
    if (command === "status" && args.length === 1) return getSiteConfigView();
    if (command === "profile" && first === "list" && args.length === 2) return listSiteModelProfiles();
    if (command === "profile" && first === "save" && args.length === 4) return saveSiteModelProfile(second, await readInput(third));
    if (command === "profile" && first === "remove" && (args.length === 4 || args.length === 5))
        return removeSiteModelProfile(second, integer(third), fourth === undefined ? undefined : integer(fourth));
    if (command === "activate" && args.length === 4) return activateSiteModelProfile(first, integer(second), integer(third));
    if (command === "update" && args.length === 2) return updateSiteConfig(await readInput(first));
    if (command === "disable" && args.length === 2) return disableSiteConfig(integer(first));
    if (command === "recover-runtime" && (args.length === 2 || (args.length === 3 && second === "--keep-current-auth")))
        return recoverCodexRuntime(first, { conflictResolution: second ? "keep-current-auth" : undefined });
    throw new SiteModelError("SITE_MODEL_INVALID_INPUT");
}

// Operator-only process. Secret values arrive from stdin or an owner-only file.
try {
    console.info(JSON.stringify(await run(process.argv.slice(2)), null, 2));
} catch (error) {
    console.error(JSON.stringify(error instanceof SiteModelError ? { code: error.code, currentVersion: error.currentVersion } : { code: "SITE_MODEL_UNAVAILABLE" }));
    process.exitCode = 1;
} finally { await closeDatabase(); }
