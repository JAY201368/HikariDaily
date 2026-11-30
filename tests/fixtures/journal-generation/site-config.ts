import type { Pool } from "pg";

/** Enables the synthetic Codex model in an already isolated journal contract schema. */
export async function seedJournalSiteConfig(pool: Pool) {
    await pool.query(`
        WITH profile AS (
            INSERT INTO site_inference_profiles(id,name,revision,provider,model,settings)
            VALUES ('48d5eb0c-cb15-465c-9a16-499b73277fd5','fixture-site-model',1,'codex-subscription','gpt-6-luna',
                '{"settingsVersion":1,"timeoutMs":180000,"effort":"max","runtimeRef":"fixture"}')
            ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name
            RETURNING id,revision,provider,model
        )
        UPDATE site_inference_configs s SET version=1,enabled=true,provider=p.provider,model=p.model,
            settings='{"timeoutMs":180000,"effort":"max"}',active_profile_id=p.id,active_profile_revision=p.revision
        FROM profile p WHERE s.id='site'
    `);
}
