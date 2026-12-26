/**
 * 文件作用：按批清理过期的天气缓存与运行账目，并从只读快照统计存储量。
 *
 * 模块调用关系：
 * - 上游调用方：scripts/journal-worker.ts 执行清理，scripts/journal-worker-status.ts 读取统计。
 * - 下游依赖：weather-runtime 提供事务封装，domain/schemas/primitives 提供保留期所需的时间单位。
 */
import "server-only";
import type { Pool, PoolClient } from "pg";
import { DAY_MS, HOUR_MS } from "../../domain/schemas/primitives";
import { transact } from "./weather-runtime";

export const DEFAULT_WEATHER_RETENTION = Object.freeze({
  settledRequestMs: 7 * DAY_MS,
  expiredEntryGraceMs: 24 * HOUR_MS,
  minuteUsageMs: 48 * HOUR_MS,
  hourUsageMs: 14 * DAY_MS,
  dayUsageMs: 90 * DAY_MS,
  monthUsageMs: 400 * DAY_MS,
  sourceCacheGraceMs: 24 * HOUR_MS,
  batchSize: 200,
});

type Retention = { [K in keyof typeof DEFAULT_WEATHER_RETENTION]: number };

// The writers store epoch milliseconds as JSON numbers. Comparing JSON numbers directly
// also handles very large numeric values without casting unchecked text to a timestamp.
const expiredRecord = (cutoff: string) => `(
  jsonb_typeof(e.record->'validUntil') = 'number'
  AND e.record->'validUntil' <= to_jsonb(${cutoff}::bigint)
  AND (NOT (e.record ? 'retryAt') OR (jsonb_typeof(e.record->'retryAt') = 'number'
    AND e.record->'retryAt' <= to_jsonb(${cutoff}::bigint)))
)`;
const unleased = "(e.lease_until IS NULL OR e.lease_until <= $1)";
const emptyOrphan = "(e.record IS NULL AND e.lease_until IS NULL AND e.fence > 0)";

/** One independently committed batch per table. Only these six cache/accounting tables are writable. */
export async function pruneWeatherStorage(pool: Pool, now = Date.now(), options: Partial<Retention> = {}) {
  const r = { ...DEFAULT_WEATHER_RETENTION, ...options };
  if (Object.values(r).some(v => !Number.isSafeInteger(v) || v < 0) || r.batchSize === 0)
    throw new Error("INVALID_WEATHER_RETENTION");
  const time = new Date(now);
  const cutoff = (ms: number) => new Date(now - ms);
  async function prune(table: string, where: string, params: (Date | number)[]) {
    return transact(pool, async client => {
      await client.query("SET LOCAL lock_timeout = '200ms'; SET LOCAL statement_timeout = '10s'");
      const { rows } = await client.query<{ ctid: string }>(
        `SELECT e.ctid FROM ${table} e WHERE ${where} LIMIT $${params.length + 1} FOR UPDATE OF e SKIP LOCKED`,
        [...params, r.batchSize]);
      if (!rows.length) return 0;
      // With the candidates locked, take a fresh snapshot of references/leases. A reservation
      // could have committed between the first snapshot and our lock on its parent entry.
      const result = await client.query(
        `DELETE FROM ${table} e WHERE e.ctid = ANY($${params.length + 1}::tid[]) AND ${where}`,
        [...params, rows.map(row => row.ctid)]);
      return result.rowCount ?? 0;
    });
  }
  const deletedRequests = await prune("weather_runtime_requests", `e.state IN ('dispatched','released')
    AND COALESCE(e.completed_at,e.dispatched_at,e.expires_at) <= $1`, [cutoff(r.settledRequestMs)]);
  const deletedEntries = await prune("weather_runtime_entries", `${unleased}
    AND NOT EXISTS (SELECT 1 FROM weather_runtime_requests req WHERE req.cache_key=e.cache_key)
    AND (${emptyOrphan} OR ${expiredRecord("$2")})`, [time, now - r.expiredEntryGraceMs]);
  const deletedUsage = await prune("weather_runtime_usage", `e.window_start <= CASE e.period
    WHEN 'minute' THEN $1::timestamptz WHEN 'hour' THEN $2::timestamptz
    WHEN 'day' THEN $3::timestamptz WHEN 'month' THEN $4::timestamptz END`,
    [r.minuteUsageMs, r.hourUsageMs, r.dayUsageMs, r.monthUsageMs].map(cutoff));
  const deletedSourceCache = await prune("source_cache_entries", "e.expires_at <= $1", [cutoff(r.sourceCacheGraceMs)]);
  const deletedMetHttp = await prune("met_forecast_http", `e.purge_at <= $1 AND ${unleased}`, [time]);
  const deletedMetDays = await prune("met_forecast_days", `e.purge_at <= $1 AND NOT EXISTS (
    SELECT 1 FROM met_forecast_http h WHERE h.request_key=e.request_key AND h.lease_until > $1)`, [time]);
  return { deletedRequests, deletedEntries, deletedUsage, deletedSourceCache, deletedMetHttp, deletedMetDays };
}

const operationalTables = [
  "journal_artifact_objects", "journal_evidence", "journal_editions", "journal_checks", "weather_runtime_entries",
  "weather_runtime_requests", "weather_runtime_usage", "met_forecast_http", "met_forecast_days",
  "source_cache_entries", "journal_v2_runs", "journal_v2_items",
];

/** Exact counts on one read-only snapshot. Absent tables on older schemas have no observations. */
export async function readStorageTelemetry(pool: Pool, now = Date.now()) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { rows: [sizes] } = await client.query<{ bytes: number; present: string[] }>(`
      SELECT pg_database_size(current_database())::float8 AS bytes,
        ARRAY(SELECT t FROM unnest($1::text[]) t WHERE to_regclass(t) IS NOT NULL) AS present`,
      [[...operationalTables, "journal_jobs"]]);
    const relations = [];
    let weatherEntries: { total: number; expiredUnleased: number } | null = null;
    for (const table of operationalTables) {
      if (!sizes.present.includes(table)) continue;
      const weather = table === "weather_runtime_entries";
      const { rows: [row] } = await client.query<{ totalBytes: number; rowCount: number; expired: number }>(`
        SELECT pg_total_relation_size('${table}'::regclass)::float8 AS "totalBytes", count(*)::float8 AS "rowCount"
        ${weather ? `, count(*) FILTER (WHERE ${unleased} AND (${emptyOrphan} OR ${expiredRecord("$2")}))::float8 AS expired` : ""}
        FROM ${table} e`, weather ? [new Date(now), now] : []);
      relations.push({ table, totalBytes: row.totalBytes, rowCount: row.rowCount });
      if (weather) weatherEntries = { total: row.rowCount, expiredUnleased: row.expired };
    }
    let staleRunningV3Runs: number | null = null;
    if (sizes.present.includes("journal_v2_runs") && sizes.present.includes("journal_jobs")) {
      staleRunningV3Runs = await countStaleRuns(client, now);
    }
    await client.query("COMMIT");
    return { databaseBytes: sizes.bytes, relations, weatherEntries, staleRunningV3Runs };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/** Frequent probes need only this count, never a full storage inventory. */
export async function countStaleRuns(client: Pool | PoolClient, now: number) {
  const { rows: [row] } = await client.query<{ count: number }>(`SELECT count(*)::float8 AS count
        FROM journal_v2_runs r JOIN journal_jobs j ON j.id=r.job_id
        WHERE r.protocol_version='journal-pipeline-v3' AND r.status IN ('running','assembled')
        AND (j.status IN ('failed','superseded','published') OR r.deadline_at <= $1)`, [new Date(now)]);
  return row.count;
}
