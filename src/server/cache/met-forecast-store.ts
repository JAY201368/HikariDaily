/**
 * 文件作用：维护 MET 预报的逐日保留记录与 HTTP 验证状态，使用租约栅栏保护合并写入。
 *
 * 模块调用关系：
 * - 上游调用方：source-loader/met-retention 执行读写，evidence-service 与 source-loader/index 注入存储实现。
 * - 下游依赖：workspace/db 和 weather-runtime 提供连接与事务，domain/time 计算上海日界，providers/shared/http 与 values 提供 HTTP 元数据和目标校验。
 */
import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { ADAPTER_VERSIONS } from "../../domain/normalization/snapshot";
import type { MetCapture } from "../../domain/schemas/primitives";
import { DAY_MS } from "../../domain/schemas/primitives";
import { shanghaiDayBounds } from "../../domain/time";
import type { MetEntity, MetRow } from "../providers/met-norway";
import { ENDPOINTS } from "../providers/shared/http";
import { coordinate } from "../providers/shared/values";
import { getPool } from "../workspace/db";
import { transact, type WeatherLease } from "./weather-runtime";

export function metRequestKey(latitude: number, longitude: number) {
  return createHash("sha256").update(JSON.stringify([ENDPOINTS.met, coordinate(latitude), coordinate(longitude), ADAPTER_VERSIONS.crosscheck])).digest("hex");
}
export type RetainedRow = MetRow & { capture: MetCapture; periodCapture?: MetCapture; entitySeq: number };
export type RetainedDay = { version: "met-retained-day-v1"; rows: Record<string, RetainedRow> };
export type MetHttp = {
  entity: (MetEntity & { entitySeq: number }) | null; lastModified: string | null;
  expiresAt: number | null; lastDispatchedAt: number | null; lastCheckedAt: number | null;
  nextAllowedAt: number | null; lastError: string | null;
};
export type MetState = { http: MetHttp; days: Record<string, RetainedDay> };
type Update = { http: MetHttp; localDates: string[]; merge: (date: string, current?: RetainedDay) => RetainedDay };
export interface MetForecastStore {
  readState(key: string, localDates: string[], now: number): Promise<MetState>;
  claim(key: string, now: number, leaseMs: number): Promise<({ lease: WeatherLease } | { busyUntil: number }) & { http: MetHttp }>;
  finish(lease: WeatherLease, update: Update, now: number): Promise<MetState | null>;
  release(lease: WeatherLease): Promise<void>;
}
const blank = (): MetHttp => ({ entity: null, lastModified: null, expiresAt: null, lastDispatchedAt: null, lastCheckedAt: null, nextAllowedAt: null, lastError: null });
const dayExpiry = (date: string) => shanghaiDayBounds(date).end + 3 * DAY_MS;
const httpExpiry = (http: MetHttp, now: number) => Math.max(now + 7 * DAY_MS, http.nextAllowedAt ?? 0);
const dateOrNull = (time: number | null) => time === null ? null : new Date(time);
const columns = `entity,last_modified AS "lastModified",last_error AS "lastError",
  (extract(epoch FROM expires_at)*1000)::float8 AS "expiresAt",
  (extract(epoch FROM last_dispatched_at)*1000)::float8 AS "lastDispatchedAt",
  (extract(epoch FROM last_checked_at)*1000)::float8 AS "lastCheckedAt",
  (extract(epoch FROM next_allowed_at)*1000)::float8 AS "nextAllowedAt"`;

export function createPostgresMetForecastStore(options: { pool?: Pool } = {}): MetForecastStore {
  const pool = () => options.pool ?? getPool();
  return {
    async readState(key, dates, now) {
      // Both projections share one MVCC snapshot, including during a concurrent finish.
      const { rows: [state] } = await pool().query<MetState>(`SELECT
        (SELECT row_to_json(h) FROM (SELECT ${columns} FROM met_forecast_http
          WHERE request_key=$1 AND purge_at>$3) h) AS http,
        (SELECT coalesce(jsonb_object_agg(local_date::text,record),'{}') FROM met_forecast_days
          WHERE request_key=$1 AND local_date=ANY($2::date[]) AND purge_at>$3) AS days`, [key, dates, new Date(now)]);
      return { http: state.http ?? blank(), days: state.days };
    },
    async claim(key, now, leaseMs) {
      if (!Number.isFinite(leaseMs) || leaseMs <= 0 || leaseMs > 120_000) throw new Error("INVALID_MET_LEASE");
      return transact(pool(), async client => {
        const time = new Date(now);
        await client.query(`DELETE FROM met_forecast_http WHERE request_key IN (
          SELECT request_key FROM met_forecast_http WHERE purge_at <= $1 AND (lease_until IS NULL OR lease_until <= $1)
          ORDER BY purge_at LIMIT 100 FOR UPDATE SKIP LOCKED)`, [time]);
        await client.query(`DELETE FROM met_forecast_days WHERE (request_key,local_date) IN (
          SELECT d.request_key,d.local_date FROM met_forecast_days d WHERE d.purge_at <= $1
          AND NOT EXISTS (SELECT 1 FROM met_forecast_http h WHERE h.request_key=d.request_key AND h.lease_until>$1)
          ORDER BY d.purge_at LIMIT 100 FOR UPDATE OF d SKIP LOCKED)`, [time]);
        await client.query("INSERT INTO met_forecast_http(request_key,purge_at) VALUES($1,$2) ON CONFLICT DO NOTHING", [key, new Date(now + 7 * DAY_MS)]);
        const result = await client.query<MetHttp & { lease_until: Date | null; purge_at: Date; fence: string }>(`SELECT ${columns},lease_until,purge_at,fence FROM met_forecast_http WHERE request_key=$1 FOR UPDATE`, [key]);
        const { lease_until, purge_at, fence, ...stored } = result.rows[0];
        const http = purge_at.getTime() > now ? stored : blank();
        if (lease_until && lease_until.getTime() > now) return { busyUntil: lease_until.getTime(), http };
        const lease = { key, fence: Number(fence) + 1, owner: randomUUID(), until: now + leaseMs };
        if (!Number.isSafeInteger(lease.fence)) throw new Error("INVALID_MET_FENCE");
        await client.query("UPDATE met_forecast_http SET lease_owner=$2,lease_until=$3,fence=$4 WHERE request_key=$1", [key, lease.owner, new Date(lease.until), lease.fence]);
        return { lease, http };
      });
    },
    async finish(lease, update, now) {
      return transact(pool(), async client => {
        const valid = await client.query("SELECT 1 FROM met_forecast_http WHERE request_key=$1 AND lease_owner=$2 AND fence=$3 AND lease_until>$4 FOR UPDATE",
          [lease.key, lease.owner, lease.fence, new Date(now)]);
        if (!valid.rowCount) return null;
        const locked = await client.query<{ date: string; record: RetainedDay }>(
          "SELECT local_date::text AS date,record FROM met_forecast_days WHERE request_key=$1 AND local_date=ANY($2::date[]) AND purge_at>$3 FOR UPDATE", [lease.key, update.localDates, new Date(now)]);
        const days: MetState["days"] = Object.fromEntries(locked.rows.map(row => [row.date, row.record]));
        for (const date of update.localDates) {
          days[date] = update.merge(date, days[date]);
          await client.query(`INSERT INTO met_forecast_days(request_key,local_date,record,purge_at) VALUES($1,$2,$3,$4)
            ON CONFLICT(request_key,local_date) DO UPDATE SET record=excluded.record,purge_at=excluded.purge_at`,
            [lease.key, date, days[date], new Date(dayExpiry(date))]);
        }
        const h = update.http;
        await client.query(`UPDATE met_forecast_http SET entity=$2,last_modified=$3,expires_at=$4,last_dispatched_at=$5,
          last_checked_at=$6,next_allowed_at=$7,last_error=$8,purge_at=$9,lease_owner=NULL,lease_until=NULL WHERE request_key=$1`,
          [lease.key, h.entity, h.lastModified, dateOrNull(h.expiresAt), dateOrNull(h.lastDispatchedAt), dateOrNull(h.lastCheckedAt), dateOrNull(h.nextAllowedAt), h.lastError, new Date(httpExpiry(h, now))]);
        return { http: h, days };
      });
    },
    async release(lease) {
      await pool().query("UPDATE met_forecast_http SET lease_owner=NULL,lease_until=NULL WHERE request_key=$1 AND lease_owner=$2 AND fence=$3", [lease.key, lease.owner, lease.fence]);
    },
  };
}

/** Test dependency with the same atomic merge/fence contract. */
export function createMemoryMetForecastStore(): MetForecastStore {
  const states = new Map<string, MetState & { lease?: WeatherLease; fence: number; expiry: number }>();
  return {
    async readState(key, dates, now) {
      const state = states.get(key);
      return structuredClone({
        http: state && state.expiry > now ? state.http : blank(),
        days: Object.fromEntries(dates.filter(date => state?.days[date] && dayExpiry(date) > now).map(date => [date, state!.days[date]]))
      });
    },
    async claim(key, now, leaseMs) {
      const state = states.get(key) ?? { http: blank(), days: {}, fence: 0, expiry: now };
      if (state.lease && state.lease.until > now) return { busyUntil: state.lease.until, http: structuredClone(state.http) };
      if (state.expiry <= now) state.http = blank();
      state.lease = { key, owner: randomUUID(), fence: ++state.fence, until: now + leaseMs };
      states.set(key, state);
      return structuredClone({ lease: state.lease, http: state.http });
    },
    async finish(lease, update, now) {
      const state = states.get(lease.key);
      if (!state?.lease || state.lease.owner !== lease.owner || state.fence !== lease.fence || state.lease.until <= now) return null;
      const days = Object.fromEntries(update.localDates.map(date => [date, update.merge(date, structuredClone(state.days[date]))]));
      Object.assign(state.days, structuredClone(days));
      Object.assign(state, { http: structuredClone(update.http), lease: undefined, expiry: httpExpiry(update.http, now) });
      return structuredClone({ http: state.http, days });
    },
    async release(lease) {
      const state = states.get(lease.key);
      if (state?.lease?.owner === lease.owner && state.fence === lease.fence) delete state.lease;
    },
  };
}
