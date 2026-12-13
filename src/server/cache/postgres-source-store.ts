/**
 * 文件作用：把地点缓存和天气证据缓存接入 PostgreSQL 的统一记录表与过期机制。
 *
 * 模块调用关系：
 * - 上游调用方：providers/geocoding/index 和 source-loader/index 选择 PostgreSQL 后端时创建适配器。
 * - 下游依赖：workspace/db 执行缓存读写，geocoding/cache 与 evidence-store 定义接口，weather-runtime 的运行存储工厂由此转出。
 */
import "server-only";
import { query } from "../workspace/db";
import type { LocationCacheStore } from "../providers/geocoding/cache";
import type { WeatherEvidenceStore } from "./evidence-store";
export { createPostgresWeatherRuntimeStore } from "./weather-runtime";

async function getRecord(key: string): Promise<unknown | null> {
  const result = await query<{ record: unknown }>(`
    WITH expired AS (
      SELECT cache_key FROM source_cache_entries
      WHERE expires_at <= now()
      ORDER BY expires_at
      LIMIT 100
    ), removed AS (
      DELETE FROM source_cache_entries AS cache
      USING expired
      WHERE cache.cache_key = expired.cache_key
      RETURNING cache.cache_key
    )
    SELECT cache.record
    FROM source_cache_entries AS cache
    CROSS JOIN (SELECT count(*) FROM removed) AS sweep
    WHERE cache.cache_key = $1 AND cache.expires_at > now()
  `, [key]);
  return result.rows[0]?.record ?? null;
}

async function setRecord(key: string, record: unknown, ttlSeconds: number): Promise<void> {
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) throw new Error("INVALID_SOURCE_CACHE_TTL");
  await query(`
    INSERT INTO source_cache_entries (cache_key, record, expires_at)
    VALUES ($1, $2::jsonb, now() + ($3::double precision * interval '1 second'))
    ON CONFLICT (cache_key) DO UPDATE
      SET record = EXCLUDED.record, expires_at = EXCLUDED.expires_at
  `, [key, JSON.stringify(record), ttlSeconds]);
}

export function createPostgresEvidenceStore(): WeatherEvidenceStore {
  return { get: getRecord, set: setRecord };
}

export function createPostgresLocationStore(): LocationCacheStore {
  return { get: getRecord, set: setRecord };
}
