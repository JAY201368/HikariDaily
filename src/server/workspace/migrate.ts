/**
 * 文件作用：按顺序执行并记录工作区 SQL 迁移，并在相应迁移事务中转换旧的站点模型配置档。
 *
 * 模块调用关系：
 * - 上游调用方：scripts/workspace-migrate.ts。
 * - 下游依赖：db 提供 PostgreSQL 连接，journal/model/profile-migration 迁移模型配置与凭据。
 */
import "server-only";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { transaction } from "./db";
import { migrateSiteModelProfiles } from "../journal/model/profile-migration";
/** Add monotonically named SQL files; applied contents are immutable. */
export async function migrate() {
    const directory = fileURLToPath(new URL("./migrations/", import.meta.url));
    const files = (await readdir(directory)).filter(name => /^\d+_[\w-]+\.sql$/.test(name)).sort();
    await transaction(async (client) => {
        await client.query("SELECT pg_advisory_xact_lock(74190101)");
        await client.query("CREATE TABLE IF NOT EXISTS workspace_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
        for (const file of files) {
            if ((await client.query("SELECT 1 FROM workspace_migrations WHERE version=$1", [file])).rowCount)
                continue;
            await client.query(await readFile(`${directory}/${file}`, "utf8"));
            if (file === "028_site_inference_profiles.sql") await migrateSiteModelProfiles(client);
            await client.query("INSERT INTO workspace_migrations(version) VALUES($1)", [file]);
        }
    });
}
