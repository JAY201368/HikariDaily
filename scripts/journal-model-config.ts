import { readFile } from "node:fs/promises";
import { closeDatabase } from "../src/server/workspace/db";
import { getSiteConfigView, updateSiteConfig, disableSiteConfig } from "../src/server/journal/model/config";
import { recoverCodexRuntime } from "../src/server/journal/model/codex";
import { SiteModelError } from "../src/server/journal/model/errors";
// Operator-only process. No web route exposes these mutations. Secrets arrive from stdin/private files, never argv.
try {
    const [command, argument, ...extra] = process.argv.slice(2);
    if (extra.length && !(command === "recover-runtime" && extra.length === 1 && extra[0] === "--keep-current-auth")) throw new SiteModelError("SITE_MODEL_INVALID_INPUT");
    if (command === "status" && argument === undefined) console.info(JSON.stringify(await getSiteConfigView(), null, 2));
    else if (command === "update" && argument) {
        let bytes: string;
        if (argument === "-") {
            const chunks: Buffer[] = []; let size = 0;
            for await (const chunk of process.stdin) {
                const buffer = Buffer.from(chunk); size += buffer.length;
                if (size > 16 * 1024) throw new SiteModelError("SITE_MODEL_INVALID_INPUT");
                chunks.push(buffer);
            }
            bytes = Buffer.concat(chunks).toString("utf8");
        } else bytes = await readFile(argument, "utf8");
        if (Buffer.byteLength(bytes) > 16 * 1024) throw new SiteModelError("SITE_MODEL_INVALID_INPUT");
        console.info(JSON.stringify(await updateSiteConfig(JSON.parse(bytes)), null, 2));
    } else if (command === "recover-runtime" && argument) console.info(JSON.stringify(await recoverCodexRuntime(argument, { conflictResolution: extra.length ? "keep-current-auth" : undefined })));
    else if (command === "disable" && argument && /^\d+$/.test(argument)) console.info(JSON.stringify(await disableSiteConfig(Number(argument)), null, 2));
    else {
        console.error("Usage: pnpm journal:model status | update <private-json-file|-> | disable <baseVersion> | recover-runtime <runtimeRef> [--keep-current-auth]");
        process.exitCode = 1;
    }
} catch (error) {
    console.error(JSON.stringify(error instanceof SiteModelError ? { code: error.code, currentVersion: error.currentVersion } : { code: "SITE_MODEL_UNAVAILABLE" }));
    process.exitCode = 1;
} finally { await closeDatabase(); }
