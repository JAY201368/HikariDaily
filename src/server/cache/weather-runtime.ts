/**
 * 文件作用：用 PostgreSQL 管理天气访问配额、请求预留与扣账、共享缓存和资源租约，按账户串行更新配额。
 *
 * 模块调用关系：
 * - 上游调用方：source-loader/evidence-service 创建运行存储，metadata 使用其接口，cache/maintenance 与 met-forecast-store 复用事务。
 * - 下游依赖：workspace/db 提供连接池，source-loader/config 提供配额配置类型。
 */
import "server-only";
import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { getPool } from "../workspace/db";
import type { EvidenceQuotaLimits } from "../source-loader/config";

export type WeatherLease = { key: string; owner: string; fence: number; until: number };
export type WeatherReservation = { id: string; units: number; requestKind: "weather" | "metadata" };
export type ClaimResult = { lease: WeatherLease; record: unknown | null } | { busyUntil: number; record: unknown | null };
export interface WeatherRuntimeStore {
  get(key: string): Promise<unknown | null>;
  claim(key: string, now: number, leaseMs: number): Promise<ClaimResult>;
  finish(lease: WeatherLease, record: unknown, now: number): Promise<boolean>;
  release(lease: WeatherLease): Promise<void>;
  reserve(lease: WeatherLease, input: { accountBucket: string; requestKind: "weather" | "metadata"; units: number; limits: EvidenceQuotaLimits; now: number }): Promise<{ reservation: WeatherReservation } | { retryAt: number; code: "QUOTA_EXHAUSTED" | "LEASE_LOST" }>;
  dispatch(lease: WeatherLease, reservation: WeatherReservation, now: number): Promise<boolean | { code: "QUOTA_EXHAUSTED"; retryAt: number }>;
  settle(reservation: WeatherReservation, outcome: string, now: number): Promise<void>;
  cancel(reservation: WeatherReservation, now: number): Promise<void>;
}
type Period = keyof EvidenceQuotaLimits;
type Windows = Record<Period, { start: string; end: number; units: number }>;
export function quotaWindows(now: number, units: number, kind: "weather" | "metadata"): Windows {
  const minute = Math.floor(now / 60_000) * 60_000, hour = Math.floor(now / 3_600_000) * 3_600_000;
  const date = new Date(now), day = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const month = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1), nextMonth = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  return Object.fromEntries(([['minute', minute, minute + 60_000], ['hour', hour, hour + 3_600_000], ['day', day, day + 86_400_000], ['month', month, nextMonth]] as const)
    .map(([p, start, end]) => [p, { start: new Date(start).toISOString(), end, units: kind === "metadata" && (p === "day" || p === "month") ? 0 : units }])) as Windows;
}
const periods = ["minute", "hour", "day", "month"] as const;
export async function transact<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try { await client.query("BEGIN"); const value = await work(client); await client.query("COMMIT"); return value; }
  catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}
async function lockAccount(client: PoolClient, bucket: string) {
  await client.query("INSERT INTO weather_runtime_accounts(account_bucket) VALUES($1) ON CONFLICT DO NOTHING", [bucket]);
  await client.query("SELECT 1 FROM weather_runtime_accounts WHERE account_bucket=$1 FOR UPDATE", [bucket]);
}
async function refund(client: PoolClient, row: { id: string; account_bucket: string; windows: Windows }) {
  for (const p of periods) await client.query("UPDATE weather_runtime_usage SET used=used-$4::numeric WHERE account_bucket=$1 AND period=$2 AND window_start=$3", [row.account_bucket, p, row.windows[p].start, row.windows[p].units]);
  await client.query("UPDATE weather_runtime_requests SET state='released' WHERE id=$1 AND state='reserved'", [row.id]);
}
/** All quota writes lock the account first; resource fences never authorize a late write. */
export function createPostgresWeatherRuntimeStore(options: { pool?: Pool } = {}): WeatherRuntimeStore {
  const pool = () => options.pool ?? getPool();
  return {
    async get(key) { return (await pool().query<{ record: unknown }>("SELECT record FROM weather_runtime_entries WHERE cache_key=$1", [key])).rows[0]?.record ?? null; },
    async claim(key, now, leaseMs) {
      if (!Number.isFinite(now) || !Number.isFinite(leaseMs) || leaseMs <= 0 || leaseMs > 120_000) throw new Error("INVALID_WEATHER_LEASE");
      return transact(pool(), async (client) => {
        await client.query("INSERT INTO weather_runtime_entries(cache_key) VALUES($1) ON CONFLICT DO NOTHING", [key]);
        const row = (await client.query<{ record: unknown | null; fence: string; lease_until: Date | null }>("SELECT record,fence,lease_until FROM weather_runtime_entries WHERE cache_key=$1 FOR UPDATE", [key])).rows[0];
        if (row.lease_until && row.lease_until.getTime() > now) return { busyUntil: row.lease_until.getTime(), record: row.record };
        const owner = randomUUID(), fence = Number(row.fence) + 1, until = now + leaseMs;
        if (!Number.isSafeInteger(fence)) throw new Error("INVALID_WEATHER_FENCE");
        await client.query("UPDATE weather_runtime_entries SET fence=$2,lease_owner=$3,lease_until=$4 WHERE cache_key=$1", [key, fence, owner, new Date(until)]);
        return { lease: { key, owner, fence, until }, record: row.record };
      });
    },
    async finish(lease, record, now) {
      return (await pool().query("UPDATE weather_runtime_entries SET record=$4::jsonb,lease_owner=NULL,lease_until=NULL WHERE cache_key=$1 AND lease_owner=$2 AND fence=$3 AND lease_until>$5", [lease.key, lease.owner, lease.fence, JSON.stringify(record), new Date(now)])).rowCount === 1;
    },
    async release(lease) { await pool().query("UPDATE weather_runtime_entries SET lease_owner=NULL,lease_until=NULL WHERE cache_key=$1 AND lease_owner=$2 AND fence=$3", [lease.key, lease.owner, lease.fence]); },
    async reserve(lease, input) {
      if (!Number.isFinite(input.units) || input.units <= 0 || !Number.isFinite(input.now) || periods.some((p) => !Number.isFinite(input.limits[p]) || input.limits[p] <= 0)) throw new Error("INVALID_WEATHER_QUOTA");
      return transact(pool(), async (client) => {
        await lockAccount(client, input.accountBucket);
        // Recover only undispatched reservations. Dispatched requests are permanently counted.
        const expired = await client.query<{ id: string; account_bucket: string; windows: Windows }>("SELECT id,account_bucket,windows FROM weather_runtime_requests WHERE account_bucket=$1 AND state='reserved' AND expires_at<=$2 FOR UPDATE", [input.accountBucket, new Date(input.now)]);
        for (const row of expired.rows) await refund(client, row);
        const valid = await client.query("SELECT 1 FROM weather_runtime_entries WHERE cache_key=$1 AND lease_owner=$2 AND fence=$3 AND lease_until>$4 FOR UPDATE", [lease.key, lease.owner, lease.fence, new Date(input.now)]);
        if (!valid.rowCount) return { code: "LEASE_LOST" as const, retryAt: input.now };
        const windows = quotaWindows(input.now, input.units, input.requestKind);
        let retryAt = 0;
        for (const p of periods) {
          const w = windows[p];
          await client.query("INSERT INTO weather_runtime_usage(account_bucket,period,window_start,used) VALUES($1,$2,$3,0) ON CONFLICT DO NOTHING", [input.accountBucket, p, w.start]);
          const row = (await client.query<{ used: string }>("SELECT used FROM weather_runtime_usage WHERE account_bucket=$1 AND period=$2 AND window_start=$3", [input.accountBucket, p, w.start])).rows[0];
          if (Number(row.used) + w.units > input.limits[p]) retryAt = Math.max(retryAt, w.end);
        }
        if (retryAt) return { code: "QUOTA_EXHAUSTED" as const, retryAt };
        for (const p of periods) await client.query("UPDATE weather_runtime_usage SET used=used+$4::numeric WHERE account_bucket=$1 AND period=$2 AND window_start=$3", [input.accountBucket, p, windows[p].start, windows[p].units]);
        const id = randomUUID();
        await client.query("INSERT INTO weather_runtime_requests(id,account_bucket,cache_key,fence,request_kind,state,units,windows,limits,reserved_at,expires_at) VALUES($1,$2,$3,$4,$5,'reserved',$6,$7::jsonb,$8::jsonb,$9,$10)", [id, input.accountBucket, lease.key, lease.fence, input.requestKind, input.units, JSON.stringify(windows), JSON.stringify(input.limits), new Date(input.now), new Date(lease.until)]);
        return { reservation: { id, units: input.units, requestKind: input.requestKind } };
      });
    },
    async dispatch(lease, reservation, now) {
      return transact(pool(), async (client) => {
        // Same account→entry→request order as reserve/cancel prevents quota deadlocks.
        const row = (await client.query<{ account_bucket: string }>("SELECT account_bucket FROM weather_runtime_requests WHERE id=$1", [reservation.id])).rows[0];
        if (!row) return false;
        await lockAccount(client, row.account_bucket);
        const valid = await client.query("SELECT 1 FROM weather_runtime_entries WHERE cache_key=$1 AND lease_owner=$2 AND fence=$3 AND lease_until>$4 FOR UPDATE", [lease.key, lease.owner, lease.fence, new Date(now)]);
        if (!valid.rowCount) return false;
        const pending = (await client.query<{ id: string; account_bucket: string; windows: Windows; units: string; request_kind: "weather" | "metadata"; limits: EvidenceQuotaLimits }>("SELECT id,account_bucket,windows,units,request_kind,limits FROM weather_runtime_requests WHERE id=$1 AND cache_key=$2 AND fence=$3 AND state='reserved' AND expires_at>$4 FOR UPDATE", [reservation.id, lease.key, lease.fence, new Date(now)])).rows[0];
        if (!pending) return false;
        const actual = quotaWindows(now, Number(pending.units), pending.request_kind);
        let retryAt = 0;
        for (const p of periods) {
          if (actual[p].start === pending.windows[p].start) continue;
          await client.query("INSERT INTO weather_runtime_usage(account_bucket,period,window_start,used) VALUES($1,$2,$3,0) ON CONFLICT DO NOTHING", [pending.account_bucket, p, actual[p].start]);
          const current = (await client.query<{ used: string }>("SELECT used FROM weather_runtime_usage WHERE account_bucket=$1 AND period=$2 AND window_start=$3", [pending.account_bucket, p, actual[p].start])).rows[0];
          if (Number(current.used) + actual[p].units > pending.limits[p]) retryAt = Math.max(retryAt, actual[p].end);
        }
        if (retryAt) {
          await refund(client, pending);
          await client.query("UPDATE weather_runtime_requests SET completed_at=$2,outcome='QUOTA_EXHAUSTED' WHERE id=$1", [reservation.id, new Date(now)]);
          return { code: "QUOTA_EXHAUSTED" as const, retryAt };
        }
        for (const p of periods) {
          if (actual[p].start === pending.windows[p].start) continue;
          await client.query("UPDATE weather_runtime_usage SET used=used-$4::numeric WHERE account_bucket=$1 AND period=$2 AND window_start=$3", [pending.account_bucket, p, pending.windows[p].start, pending.windows[p].units]);
          await client.query("UPDATE weather_runtime_usage SET used=used+$4::numeric WHERE account_bucket=$1 AND period=$2 AND window_start=$3", [pending.account_bucket, p, actual[p].start, actual[p].units]);
        }
        await client.query("UPDATE weather_runtime_requests SET windows=$2::jsonb WHERE id=$1", [reservation.id, JSON.stringify(actual)]);
        return (await client.query("UPDATE weather_runtime_requests SET state='dispatched',dispatched_at=$4 WHERE id=$1 AND cache_key=$2 AND fence=$3 AND state='reserved' AND expires_at>$4", [reservation.id, lease.key, lease.fence, new Date(now)])).rowCount === 1;
      });
    },
    async settle(reservation, outcome, now) {
      if (!/^[A-Z_]+$/.test(outcome)) throw new Error("INVALID_WEATHER_OUTCOME");
      await pool().query("UPDATE weather_runtime_requests SET completed_at=$2,outcome=$3 WHERE id=$1 AND state='dispatched' AND completed_at IS NULL", [reservation.id, new Date(now), outcome]);
    },
    async cancel(reservation, now) {
      await transact(pool(), async (client) => {
        const bucket = (await client.query<{ account_bucket: string }>("SELECT account_bucket FROM weather_runtime_requests WHERE id=$1", [reservation.id])).rows[0]?.account_bucket;
        if (!bucket) return;
        await lockAccount(client, bucket);
        const row = (await client.query<{ id: string; account_bucket: string; windows: Windows }>("SELECT id,account_bucket,windows FROM weather_runtime_requests WHERE id=$1 AND state='reserved' FOR UPDATE", [reservation.id])).rows[0];
        if (row) { await refund(client, row); await client.query("UPDATE weather_runtime_requests SET completed_at=$2,outcome='ABORTED' WHERE id=$1", [reservation.id, new Date(now)]); }
      });
    },
  };
}
