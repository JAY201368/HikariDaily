import { activateSiteModelProfile, getSiteConfigView, listSiteModelProfiles } from '../src/server/journal/model/config';
import { SiteModelError } from '../src/server/journal/model/errors';
import { closeDatabase } from '../src/server/workspace/db';

try {
    const database = new URL(process.env.HIKARI_DATABASE_URL ?? '');
    if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname))
        throw new Error('The local launcher requires a local database');
    const site = await getSiteConfigView();
    const name = process.env.HIKARI_LOCAL_MODEL_PROFILE ?? 'local-deepseek';
    const profile = (await listSiteModelProfiles()).find(item => item.name === name);
    if (!profile?.ready || profile.provider !== 'openai-compatible')
        throw new SiteModelError('SITE_MODEL_NOT_CONFIGURED');
    const active = await activateSiteModelProfile(profile.name, profile.revision, site.version);
    console.log(`日刊模型：${active.model}（${profile.name}）`);
} catch (error) {
    const code = error instanceof SiteModelError ? error.code : 'SITE_MODEL_UNAVAILABLE';
    console.error(`无法启用本地日刊模型（${code}）。请检查数据库、迁移和站点模型配置。`);
    process.exitCode = 1;
} finally {
    await closeDatabase();
}
