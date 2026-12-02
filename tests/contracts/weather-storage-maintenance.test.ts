import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { DAY_MS, HOUR_MS } from "../../src/domain/schemas/primitives";
import { DEFAULT_WEATHER_RETENTION as retention, pruneWeatherStorage, readStorageTelemetry } from "../../src/server/cache/maintenance";

const url = process.env.HIKARI_TEST_DATABASE_URL;
const now = Date.parse("2026-12-01T08:06:01+08:00");
const past = (age: number) => new Date(now - age);
const immutable = ["journal_editions", "journal_evidence", "journal_checks", "journal_artifact_objects"];

(url ? describe : describe.skip)("PostgreSQL weather storage maintenance", () => {
  let admin: Pool, pool: Pool, reader: Pool;
  const schema = "storage_test_" + randomUUID().replaceAll("-", "");
  beforeAll(async () => {
    if (!/test/i.test(new URL(url!).pathname)) throw new Error("ISOLATED_TEST_DATABASE_REQUIRED");
    admin = new Pool({ connectionString: url });
    await admin.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({ connectionString: url, options: `-c search_path=${schema} -c statement_timeout=3000` });
    reader = new Pool({ connectionString: url, options: `-c search_path=${schema} -c default_transaction_read_only=on` });
  });
  afterAll(async () => {
    await reader?.end(); await pool?.end();
    if (admin) { await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await admin.end(); }
  });
  const journalRecords = () => Promise.all(immutable.map(async table => (await pool.query(
    `SELECT xmin::text AS version, to_jsonb(t) AS record FROM ${table} t ORDER BY 2`)).rows));

  it("skips absent tables on older schemas", async () => {
    const telemetry = await readStorageTelemetry(reader, now);
    expect(telemetry).toMatchObject({ relations: [], weatherEntries: null, staleRunningV3Runs: null });
    expect(telemetry.databaseBytes).toBeGreaterThan(0);
  });

  it("prunes in bounded FK order, skips locked rows, preserves journal objects and reports exact sizes", async () => {
    for (const migration of ["013_source_cache", "020_journal", "023_weather_evidence_runtime",
      "024_journal_artifact_reuse", "029_journal_v2_checkpoints", "030_journal_v3_checkpoints", "033_met_forecast_retention"]) {
      await pool.query(await readFile(new URL(`../../src/server/workspace/migrations/${migration}.sql`, import.meta.url), "utf8"));
    }
    await pool.query(`
      INSERT INTO journal_places (id,target) VALUES ('city','{}');
      INSERT INTO journal_days (place_id,local_date) VALUES ('city','2026-12-01');
      INSERT INTO journal_artifact_objects VALUES (repeat('a',64),'weather','canonical-json-gzip-v1','w',1,1),
        (repeat('b',64),'analysis','canonical-json-gzip-v1','a',1,1);
    `);
    await pool.query(`
      INSERT INTO journal_evidence (id,place_id,local_date,source_identity,projection,captured_at,storage_format,
        weather_object_digest,analysis_object_digest,analysis_codec)
        VALUES ('e','city','2026-12-01','source','{}',now(),'objects-v1',repeat('a',64),repeat('b',64),'v1');
      INSERT INTO journal_checks (id,place_id,local_date,check_hour,sequence,checked_at,evidence_id)
        VALUES (gen_random_uuid(),'city','2026-12-01',8,1,now(),'e');
      INSERT INTO journal_jobs (id,place_id,local_date,kind,dedupe_key,target_identity,generation_version,evidence_id,
        versions,status,available_at,created_at,updated_at)
        SELECT gen_random_uuid(),'city','2026-12-01','generate',s,'target',1,'e','{}',s,now(),now(),now()
        FROM unnest(ARRAY['published','queued']) s;
      INSERT INTO journal_editions (id,place_id,local_date,edition,job_id,operation_id,generation_version,identity,
        evidence_id,digest,payload,content_generated_at,weather_checked_at,published_at,validation_version,validated_at)
        SELECT gen_random_uuid(),'city','2026-12-01',1,id,gen_random_uuid(),1,'target','e','hash','{}',now(),now(),now(),'v1',now()
        FROM journal_jobs WHERE status='published';
      UPDATE journal_days SET head_id=(SELECT id FROM journal_editions),latest_evidence_id='e';
    `);
    for (const [job, status, protocol, offset] of [
      ["published", "running", 3, 1], ["queued", "assembled", 3, 0], ["queued", "running", 3, 1],
      ["published", "completed", 3, 0], ["published", "running", 2, 0],
    ] as const) {
      await pool.query(`INSERT INTO journal_v2_runs (run_id,job_id,place_id,local_date,generation_version,evidence_id,
        config_version,knowledge_digest,protocol_version,deadline_at,status)
        SELECT gen_random_uuid(),id,'city','2026-12-01',1,'e',1,$1,$2,$3,$4 FROM journal_jobs WHERE status=$5`,
        [randomUUID(), "journal-pipeline-v" + protocol, new Date(now + offset), status, job]);
    }

    const journalBefore = await journalRecords();
    expect(journalBefore.map(rows => rows.length)).toEqual([1, 1, 1, 2]);
    const expired = now - retention.expiredEntryGraceMs;
    for (const [key, record] of Object.entries({
      settled: { validUntil: expired }, reserved: { validUntil: expired }, recentRequest: { validUntil: expired },
      lease: { validUntil: expired }, grace: { validUntil: expired + 1 }, invalid: { validUntil: "2026-88-90" },
      backoff: { validUntil: 0, retryAt: now + HOUR_MS }, empty: null, virgin: null,
    })) {
      await pool.query("INSERT INTO weather_runtime_entries(cache_key,record,fence) VALUES($1,$2,$3)",
        [key, record, key === "virgin" ? 0 : 1]);
    }
    await pool.query("UPDATE weather_runtime_entries SET lease_owner=gen_random_uuid(),lease_until=$1 WHERE cache_key='lease'", [new Date(now + 1)]);
    await pool.query("INSERT INTO weather_runtime_accounts VALUES('account')");
    for (const [key, state, completed] of [
      ["settled", "released", past(retention.settledRequestMs)], ["settled", "dispatched", null],
      ["reserved", "reserved", null], ["recentRequest", "dispatched", past(DAY_MS)],
    ] as const) {
      await pool.query(`INSERT INTO weather_runtime_requests (id,account_bucket,cache_key,fence,request_kind,state,
        units,windows,limits,reserved_at,expires_at,dispatched_at,completed_at)
        VALUES (gen_random_uuid(),'account',$1,1,'weather',$2,1,'{}','{}',$3,$3,$3,$4)`,
        [key, state, past(8 * DAY_MS), completed]);
    }
    for (const period of ["minute", "hour", "day", "month"] as const) {
      const age = retention[`${period}UsageMs`];
      await pool.query("INSERT INTO weather_runtime_usage VALUES ('account',$1,$2,1),('account',$1,$3,1)",
        [period, past(age), past(age - 1)]);
    }
    await pool.query("INSERT INTO source_cache_entries VALUES ('old','{}',$1),('recent','{}',$2),('locked','{}',$1)",
      [past(retention.sourceCacheGraceMs), past(retention.sourceCacheGraceMs - 1)]);
    await pool.query(`INSERT INTO met_forecast_http(request_key,purge_at,lease_owner,lease_until)
      VALUES ('idle',$1,NULL,NULL),('leased',$1,gen_random_uuid(),$2),('later',$2,NULL,NULL)`, [past(0), new Date(now + 1)]);
    await pool.query(`INSERT INTO met_forecast_days SELECT request_key,'2026-12-01','{}',purge_at FROM met_forecast_http`);

    const before = await readStorageTelemetry(reader, now);
    expect(before.weatherEntries).toEqual({ total: 9, expiredUnleased: 5 });
    expect(before.staleRunningV3Runs).toBe(2);

    const locker = await pool.connect();
    try {
      await locker.query("BEGIN");
      await locker.query("SELECT 1 FROM source_cache_entries WHERE cache_key='locked' FOR UPDATE");
      // Both requests reference the same expired parent. It survives the first bounded batch.
      const first = await pruneWeatherStorage(pool, now, { batchSize: 1 });
      expect(first).toEqual({ deletedRequests: 1, deletedEntries: 1, deletedUsage: 1, deletedSourceCache: 1, deletedMetHttp: 1, deletedMetDays: 1 });
      expect((await pool.query("SELECT 1 FROM weather_runtime_entries WHERE cache_key='settled'")).rowCount).toBe(1);
      expect(await pruneWeatherStorage(pool, now)).toEqual({
        deletedRequests: 1, deletedEntries: 1, deletedUsage: 3, deletedSourceCache: 0, deletedMetHttp: 0, deletedMetDays: 0,
      });
    } finally {
      await locker.query("ROLLBACK"); locker.release();
    }
    expect((await pruneWeatherStorage(pool, now)).deletedSourceCache).toBe(1);
    const keys = async (table: string, column = "cache_key") =>
      (await pool.query(`SELECT ${column} AS key FROM ${table} ORDER BY 1`)).rows.map(row => row.key);
    expect(await keys("weather_runtime_entries")).toEqual(["backoff","grace","invalid","lease","recentRequest","reserved","virgin"]);
    expect(await keys("weather_runtime_requests")).toEqual(["recentRequest","reserved"]);
    expect(await keys("source_cache_entries")).toEqual(["recent"]);
    for (const t of ["met_forecast_http", "met_forecast_days"]) expect(await keys(t, "request_key")).toEqual(["later", "leased"]);
    expect(await journalRecords()).toEqual(journalBefore);
    const after = await readStorageTelemetry(reader, now);
    expect(after.weatherEntries).toEqual({ total: 7, expiredUnleased: 3 });
    for (const { table, totalBytes, rowCount } of after.relations) {
      const actual = await reader.query(`SELECT pg_total_relation_size($1)::float8 AS size,count(*)::int AS n FROM ${table}`, [table]);
      expect(actual.rows[0]).toEqual({ size: totalBytes, n: rowCount });
    }
    expect(after.relations.map(r => r.table)).toEqual(expect.arrayContaining(["journal_artifact_objects", "journal_v2_items", "weather_runtime_entries"]));
  });
});
