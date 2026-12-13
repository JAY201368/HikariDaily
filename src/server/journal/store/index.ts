/**
 * 文件作用：日刊的 PostgreSQL 持久化核心，管理地点、天气检查、生成租约、候选和已发布版本，并在事务中核验发布资格。
 *
 * 模块调用关系：
 * - 上游调用方：generation/store 创建专用实例，briefing-service/shared-service 与 runtime/weather-recovery 使用其辅助接口。
 * - 下游依赖：workspace/db 提供连接，artifacts、reuse 与 diagnostics 管理产物、复用及诊断，model/config 与 workspace/knowledge 核验配置版本和知识生效状态。
 */
import 'server-only';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { z } from 'zod';
import { scheduledCheckHour, visitCheckHour } from '../../../shared/journal-schedule';
import { SourceTargetSchema } from '../../../domain/schemas/primitives';
import { WeatherEvidenceSchema, type WeatherEvidence } from '../../../domain/schemas/evidence';
import type { SourceTarget } from '../../../domain/normalization/snapshot';
import { weatherEvidenceId } from '../../cache/evidence-key';
import { getPool } from '../../workspace/db';
import { assertKnowledgeActive } from '../../workspace/knowledge';
import { assertSiteConfigVersion } from '../model/config';
import { LEASED_STATES, MAX_ATTEMPTS, nextRetry } from '../jobs/policy';
import { encodeArtifact, insertArtifact, readEvidence, FULL_ANALYSIS_CODEC, type AnalysisStorageCodec } from './artifacts';
import { ComputationInputsSchema, ReuseContextSchema, WeatherValidationSchema, validateReuseContext, validateWeatherReceipt, reconstructVerifiedWeather, checkVerificationDigest, type ReuseContext, type ComputationInputs, type WeatherValidation } from './reuse';
import { CandidateMetadataSchema, CandidateHandoffSchema, CandidateRecoverySchema, RecoverySourceSchema, RetainGenerationSchema, DayKeySchema, FailureSchema, GenerationVersionsSchema, LeaseSchema, RunMetadataSchema,
  JournalStoreError, digest, candidateDigest, generationAnalysisDigest, fail, parsePublic, shanghaiDay,
  type CandidateHandoff, type CandidateRecovery, type RetainGeneration, type DayKey, type Failure, type GenerationVersions, type JobStatus, type Lease, type RecoverySource } from './contracts';
import { appendAttemptDiagnostic, AttemptDiagnostics, diagnosticFailure, JournalTargetChangedError, targetVersionChanges, type DiagnosticEvent, type RecoveryRejection, type TargetDimension } from './diagnostics';
import { LruCache } from './lru';
export * from './contracts';
export * from './reuse';
export type { AnalysisStorageCodec } from './artifacts';

type DayRow = QueryResultRow & { place_id: string; local_date: Date; local_date_text: string; check_sequence: string; latest_check_sequence: string; latest_evidence_id: string | null; generation_evidence_id: string | null; generation_version: string; desired_identity: string | null; head_id: string | null; weather_checked_at: Date | null };
type JobRow = QueryResultRow & { reprint_edition_id: string | null; reprint_genres: string[]; id: string; place_id: string; local_date: Date; kind: 'check' | 'generate'; dedupe_key: string; target_identity: string | null; retry_cycle: number; check_id: string | null; generation_version: string | null; evidence_id: string | null; versions: GenerationVersions | null; status: JobStatus; attempt: number; fence: string; lease_token: string | null; lease_expires_at: Date | null };
type CandidateRow = QueryResultRow & { generation_analysis_digest: string | null; digest: string; payload: unknown; content_generated_at: Date; validation: 'pending' | 'passed' | 'failed'; validation_version: string | null; validated_at: Date | null };
export type PublicSnapshot<B> = { schemaVersion: 'journal-public-v1'; versions: GenerationVersions; body: B; runs: z.infer<typeof CandidateMetadataSchema>['runs'] };
export type SavedCandidateSource<B,G> = {
  source: RecoverySource;
  payload: PublicSnapshot<B>;
  analysis: G;
  day: DayKey;
  targetIdentity: string;
  jobStatus: JobStatus;
  attemptOutcome: string | null;
};
type CandidateSourceResult<B,G> = {candidate: SavedCandidateSource<B,G>} | {reason: RecoveryRejection};
type SourceAttempt = {jobId:string;fence:number};
type CompletedCheck<P> = {
  checkSequence: number;
  evidenceId: string;
  weatherCheckedAt: string;
  projection: P;
  verification: WeatherValidation | null;
  weather: WeatherEvidence;
};
const IN_FLIGHT_STATES: JobStatus[] = ['generating','validating','ready'];
export const WEATHER_CHECK_SPACING_MS = 60_000;
const recoverySourcesSQL = `FROM journal_candidates c
  JOIN journal_attempts a USING(job_id,fence)
  WHERE c.job_id=$1 AND c.fence<$2 AND c.validation IN ('pending','passed')
    AND (a.outcome='lease_expired' OR (a.outcome='retry_wait' AND a.failure->>'code' IN ('lease-expired','cancelled','worker-error','upstream-unavailable')))`;
export type Edition<B> = DayKey & { id: string; edition: number; jobId: string; operationId: string; generationVersion: number; identity: string; evidenceId: string; digest: string; generationAnalysisDigest: string | null; payload: PublicSnapshot<B>; contentGeneratedAt: string; weatherCheckedAt: string; publishedAt: string; validation: { status: 'passed'; version: string; validatedAt: string } };
export type ReadResult<B,P> = { status: 'storage-unavailable' } | { status: 'available'; edition: Edition<B> | null; latest: { evidenceId: string; checkSequence: number; weatherCheckedAt: string; projection: P } | null; generation: { version: number; identity: string | null; evidenceId: string | null; versions: GenerationVersions | null }; jobs: { kind: string; status: JobStatus; attempt: number }[] };
export type JournalStoreOptions<B,A,P,G=unknown> = {
  /** null deliberately disables storage; undefined reuses the workspace connection boundary. */
  pool?: Pool | null;
  /** Bound each artifact cache independently. One full-day analysis can span tens of MB. */
  cacheEntries?: number;
  now: () => Date;
  /** Pass server-owned strict schemas. Never derive them from an HTTP request. */
  bodySchema: z.ZodType<B>; analysisSchema: z.ZodType<A>; projectionSchema: z.ZodType<P>; generationAnalysisSchema?: z.ZodType<G>;
  archivalBodySchema?: z.ZodType;
  archivalGenerationAnalysisSchema?: z.ZodType;
  analysisStorageCodec?: AnalysisStorageCodec<A>;
  candidateRecoveryValidator?: string;
  pendingReprints?: (body: B) => readonly string[];
};
const unavailableCodes = new Set(['ECONNREFUSED','ECONNRESET','ETIMEDOUT','ENOTFOUND','57P01','57P02','57P03','42P01','42703','53300','57014','WORKSPACE_UNAVAILABLE']);
export function databaseUnavailable(error: unknown): boolean {
  if (error instanceof JournalStoreError) return error.code === 'STORAGE_UNAVAILABLE';
  const { code, syscall } = (error ?? {}) as NodeJS.ErrnoException;
  if (syscall === 'connect' && (code === 'EPERM' || code === 'EACCES')) return true;
  if (code && (unavailableCodes.has(code) || code.startsWith('08'))) return true;
  return /Connection terminated unexpectedly|Connection terminated due to connection timeout|timeout exceeded when trying to connect/i.test((error as {message?:string})?.message ?? '');
}
function asSafeNumber(value: string | number): number { const n = Number(value); if (!Number.isSafeInteger(n)) fail('INVALID_TRANSITION'); return n; }
function iso(value: Date): string { return value.toISOString(); }
const InstantDiagnostic = z.string().transform(value => iso(new Date(value)));
function edition<B>(row: QueryResultRow): Edition<B> {
  return { placeId: row.place_id, localDate: row.local_date_text, id: row.id, edition: row.edition, jobId: row.job_id, operationId: row.operation_id,
    generationVersion: asSafeNumber(row.generation_version), identity: row.identity, evidenceId: row.evidence_id, digest: row.digest, generationAnalysisDigest: row.generation_analysis_digest ?? null, payload: row.payload,
    contentGeneratedAt: iso(row.content_generated_at), weatherCheckedAt: iso(row.weather_checked_at), publishedAt: iso(row.published_at),
    validation: { status: 'passed', version: row.validation_version, validatedAt: iso(row.validated_at) } };
}
export class JournalStore<B,A,P,G=unknown> {
  private readonly evidenceCache: LruCache<string, NonNullable<Awaited<ReturnType<typeof readEvidence<A,P>>>>>;
  private readonly inFlightEvidence = new Map<string, ReturnType<typeof readEvidence<A,P>>>();
  private readonly completedCheckCache: LruCache<string, {
    projection: unknown;
    verification: unknown;
    check: CompletedCheck<P>;
  }>;
  private readonly generationAnalysisCache: LruCache<string, NonNullable<Awaited<ReturnType<JournalStore<B,A,P,G>['readGenerationAnalysis']>>>>;

  constructor(readonly options: JournalStoreOptions<B,A,P,G>) {
    this.evidenceCache = new LruCache(options.cacheEntries);
    this.completedCheckCache = new LruCache(options.cacheEntries);
    this.generationAnalysisCache = new LruCache(options.cacheEntries);
  }
  pool(): Pool {
    if (this.options.pool === null) return fail('STORAGE_UNAVAILABLE');
    if (this.options.pool) return this.options.pool;
    if (!process.env.HIKARI_DATABASE_URL) return fail('STORAGE_UNAVAILABLE');
    return getPool();
  }
  instant(): Date { const now = this.options.now(); if (!(now instanceof Date) || !Number.isFinite(now.getTime())) fail('INVALID_PUBLIC_PAYLOAD'); return new Date(now); }
  async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool().connect();
    try { await client.query('BEGIN'); const result = await work(client); await client.query('COMMIT'); return result; }
    catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }
  private async lockDay(client: PoolClient, key: DayKey): Promise<DayRow> {
    const row = (await client.query<DayRow>("SELECT *,to_char(local_date,'YYYY-MM-DD') AS local_date_text FROM journal_days WHERE place_id=$1 AND local_date=$2 FOR UPDATE", [key.placeId,key.localDate])).rows[0];
    if (!row) return fail('TARGET_CHANGED'); return row;
  }
  private assertAlive(job: JobRow): Date {
    const now = this.instant();
    if (!job.lease_expires_at || job.lease_expires_at.getTime()<=now.getTime()) fail('LEASE_LOST');
    return now;
  }
  private async currentJob(client: PoolClient, day: DayRow, job: JobRow): Promise<boolean> {
    if (job.kind === 'generate') return day.desired_identity === job.target_identity && day.generation_evidence_id === job.evidence_id && day.generation_version === job.generation_version;
    const check = (await client.query('SELECT sequence FROM journal_checks WHERE id=$1', [job.check_id])).rows[0];
    return check?.sequence === day.check_sequence;
  }
  /** Every write takes the day lock before the job lock. No I/O occurs inside these locks. */
  private async lockedLease(client: PoolClient, input: Lease, work = false): Promise<{ day: DayRow; job: JobRow; now: Date }> {
    const lease = LeaseSchema.parse(input);
    const day = await this.lockDay(client, lease);
    const job = (await client.query<JobRow>('SELECT * FROM journal_jobs WHERE id=$1 AND place_id=$2 AND local_date=$3 FOR UPDATE', [lease.jobId,lease.placeId,lease.localDate])).rows[0];
    const now = this.instant();
    if (!job || !LEASED_STATES.includes(job.status) || job.lease_token !== lease.token || asSafeNumber(job.fence) !== lease.fence || !job.lease_expires_at || job.lease_expires_at.getTime() <= now.getTime()) fail('LEASE_LOST');
    if (job.reprint_edition_id && day.head_id !== job.reprint_edition_id) fail('TARGET_CHANGED');
    const current = await this.currentJob(client,day,job);
    const guardedWork = work && job.kind === 'generate' && this.options.candidateRecoveryValidator;
    if (!current && !(guardedWork && IN_FLIGHT_STATES.includes(job.status)))
      throw new JournalTargetChangedError(this.dayTargetChanges(day,job));
    if (guardedWork) await this.assertGenerationAuthority(client,lease,now);
    return {day,job,now};
  }
  private async assertGenerationAuthority(client: PoolClient, lease: Lease, now: Date) {
    if (shanghaiDay(now) !== lease.localDate) throw new JournalTargetChangedError(['date']);
    if (!(await client.query('SELECT 1 FROM journal_places WHERE id=$1 AND (pinned OR active_until>$2) FOR SHARE',[lease.placeId,now])).rowCount)
      throw new JournalTargetChangedError(['place-inactive']);
    await assertSiteConfigVersion(client,lease.versions!.siteConfig);
    await assertKnowledgeActive(client,lease.versions!.knowledgeReferences);
  }
  async assertGenerationDispatch(client: PoolClient, lease: Lease) {
    const now = this.instant();
    const result = await client.query(`SELECT 1 FROM journal_jobs j JOIN journal_days d ON d.place_id=j.place_id AND d.local_date=j.local_date
      WHERE j.id=$1 AND j.lease_token=$2 AND j.fence=$3 AND j.lease_expires_at>$4 AND j.status='generating' AND j.attempt<=$5
      AND (j.reprint_edition_id IS NULL OR (j.reprint_edition_id=d.head_id AND j.generation_version=d.generation_version)) FOR SHARE OF j`,
      [lease.jobId,lease.token,lease.fence,now,MAX_ATTEMPTS]);
    if (!result.rowCount) fail('LEASE_LOST');
    await this.assertGenerationAuthority(client,lease,now);
  }
  async visit(targetInput: SourceTarget) {
    const target = parsePublic(SourceTargetSchema,targetInput);
    return this.transaction(async client => {
      const now = this.instant(), until = new Date(now.getTime() + 72 * 3600000);
      const row = (await client.query(`INSERT INTO journal_places(id,target,last_visited_at,active_until) VALUES($1,$2,$3,$4)
        ON CONFLICT(id) DO UPDATE SET target=EXCLUDED.target,last_visited_at=GREATEST(journal_places.last_visited_at,EXCLUDED.last_visited_at),active_until=GREATEST(journal_places.active_until,EXCLUDED.active_until) RETURNING *`, [target.locationId,JSON.stringify(target),now,until])).rows[0];
      return this.placeView(row);
    });
  }
  /** Operator/scheduler controls pinning; this never counts as a real visit. */
  async setPinned(targetInput: SourceTarget, pinned: boolean) {
    const target = parsePublic(SourceTargetSchema,targetInput); z.boolean().parse(pinned);
    const row = (await this.pool().query(`INSERT INTO journal_places(id,target,pinned) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET target=EXCLUDED.target,pinned=EXCLUDED.pinned RETURNING *`, [target.locationId,JSON.stringify(target),pinned])).rows[0];
    return this.placeView(row);
  }
  private placeView(row: QueryResultRow) { return { placeId: row.id as string, target: row.target as SourceTarget, pinned: row.pinned as boolean, lastVisitedAt: row.last_visited_at ? iso(row.last_visited_at) : null, activeUntil: row.active_until ? iso(row.active_until) : null }; }
  async listActivePlaces(visitedSince?: Date) {
    const now = this.instant();
    return (await this.pool().query(`SELECT * FROM journal_places WHERE (pinned OR active_until>$1)
      AND ($2::timestamptz IS NULL OR (last_visited_at>=$2 AND active_until>$1)) ORDER BY id`,[now,visitedSince ?? null])).rows.map(r => this.placeView(r));
  }
  /** One hourly check per place / Shanghai date / hour, including concurrent first visits. */
  async enqueueCheck(keyInput: DayKey, hour: number) {
    const key=DayKeySchema.parse(keyInput);z.number().int().min(0).max(23).parse(hour);
    return this.transaction(async client=>{
      await client.query('INSERT INTO journal_days(place_id,local_date) VALUES($1,$2) ON CONFLICT DO NOTHING',[key.placeId,key.localDate]);
      await this.lockDay(client,key);
      const existing=(await client.query('SELECT j.id,c.sequence FROM journal_checks c JOIN journal_jobs j ON j.check_id=c.id WHERE c.place_id=$1 AND c.local_date=$2 AND c.check_hour=$3 AND c.check_revision=0',[key.placeId,key.localDate,hour])).rows[0];
      if(existing)return {jobId:existing.id as string,sequence:asSafeNumber(existing.sequence),created:false};
      return this.insertCheck(client,key,hour,0,null,null,null);
    });
  }
  private async insertCheck(client:PoolClient,key:DayKey,hour:number,revision:number,recheckOf:number|null,event:string|null,reason:string|null,availableAt?: Date) {
    const previous=(await client.query('SELECT COALESCE(MAX(sequence),0) AS sequence,COALESCE(MAX(check_hour),-1) AS hour,COALESCE(MAX(check_revision),0) AS revision FROM journal_checks WHERE place_id=$1 AND local_date=$2',[key.placeId,key.localDate])).rows[0];
    const occupied=(await client.query("SELECT 1 FROM journal_checks WHERE place_id=$1 AND local_date=$2 AND sequence=$3",[key.placeId,key.localDate,hour+1])).rowCount;
    const sequence=revision===0 && Number(previous.revision)===0 && !occupied ? hour+1:Math.max(Number(previous.sequence)+1,hour+1),current=hour>=Number(previous.hour),now=this.instant();
    const checkId=randomUUID(),jobId=randomUUID();
    await client.query('INSERT INTO journal_checks(id,place_id,local_date,check_hour,sequence,check_revision,recheck_of_sequence,recheck_event,recheck_reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[checkId,key.placeId,key.localDate,hour,sequence,revision,recheckOf,event,reason]);
    await client.query(`INSERT INTO journal_jobs(id,place_id,local_date,kind,dedupe_key,check_id,available_at,created_at,updated_at) VALUES($1,$2,$3,'check',$4,$5,$7,$6,$6)`,[jobId,key.placeId,key.localDate,revision===0?String(hour):`${hour}:r${revision}`,checkId,now,availableAt && availableAt > now ? availableAt : now]);
    if(current){await client.query('UPDATE journal_days SET check_sequence=$3 WHERE place_id=$1 AND local_date=$2',[key.placeId,key.localDate,sequence]);await this.supersedeOld(client,key,'check',jobId,now);}
    else await client.query("UPDATE journal_jobs SET status='superseded' WHERE id=$1",[jobId]);
    return {jobId,sequence,created:true};
  }
  async enqueueCurrentCheck(placeId:string){
    const now=this.instant();
    return this.enqueueCheck({placeId,localDate:shanghaiDay(now)},visitCheckHour(now));
  }
  async enqueueScheduledCheck(placeId:string){
    const now=this.instant(),hour=scheduledCheckHour(now);
    if(hour===null)return {jobId:null,sequence:null,created:false};
    return this.enqueueCheck({placeId,localDate:shanghaiDay(now)},hour);
  }
  /** Register a supplemental weather check against the latest completed evidence. */
  async requestWeatherRecheck(keyInput:DayKey,{evidenceId,checkSequence}:{evidenceId:string;checkSequence:number},event:string,options?:{oncePerCheckHour?:boolean;availableAt?:Date}){
    const key=DayKeySchema.parse(keyInput);z.string().regex(/^[a-f0-9]{64}$/).parse(event);
    const expected={evidenceId,checkSequence};
    const requestedAt=this.instant(),hour=visitCheckHour(requestedAt);
    if(key.localDate!==shanghaiDay(requestedAt))fail('TARGET_CHANGED');
    await this.enqueueCheck(key,hour);
    return this.transaction(async client=>{
      const day=await this.lockDay(client,key),now=this.instant();
      if(key.localDate!==shanghaiDay(now) || visitCheckHour(now)!==hour || day.latest_evidence_id!==expected.evidenceId || asSafeNumber(day.latest_check_sequence)!==expected.checkSequence)fail('TARGET_CHANGED');
      if(!(await client.query('SELECT 1 FROM journal_places WHERE id=$1 AND(pinned OR active_until>$2) FOR SHARE',[key.placeId,now])).rowCount)fail('TARGET_CHANGED');
      if (options?.oncePerCheckHour) {
        const used = (await client.query(`SELECT j.id,c.sequence FROM journal_checks c JOIN journal_jobs j ON j.check_id=c.id
          WHERE c.place_id=$1 AND c.local_date=$2 AND c.check_hour=$3 AND c.recheck_reason=$4 LIMIT 1`,[key.placeId,key.localDate,hour,event])).rows[0];
        if (used) return {jobId:used.id as string,sequence:asSafeNumber(used.sequence),created:false};
        if (!(await client.query('SELECT 1 FROM journal_checks WHERE place_id=$1 AND local_date=$2 AND check_hour=$3 AND sequence=$4',
          [key.placeId,key.localDate,hour,expected.checkSequence])).rowCount) fail('TARGET_CHANGED');
      }
      const current=(await client.query('SELECT j.id,j.status,c.sequence,c.check_revision,c.recheck_reason FROM journal_checks c JOIN journal_jobs j ON j.check_id=c.id WHERE c.place_id=$1 AND c.local_date=$2 AND c.sequence=$3',[key.placeId,key.localDate,day.check_sequence])).rows[0];
      if(current && Number(current.check_revision)>0 && current.recheck_reason===event)return {jobId:current.id as string,sequence:Number(current.sequence),created:false};
      if(current && current.status!=='completed' && current.status!=='superseded')return {jobId:current.id as string,sequence:Number(current.sequence),created:false};
      const identity=digest({key,expected,event});
      const old=(await client.query('SELECT j.id,c.sequence FROM journal_checks c JOIN journal_jobs j ON j.check_id=c.id WHERE c.place_id=$1 AND c.local_date=$2 AND c.recheck_event=$3',[key.placeId,key.localDate,identity])).rows[0];
      if(old)return {jobId:old.id as string,sequence:Number(old.sequence),created:false};
      const revision=Number((await client.query('SELECT COALESCE(MAX(check_revision),0)+1 AS revision FROM journal_checks WHERE place_id=$1 AND local_date=$2 AND check_hour=$3',[key.placeId,key.localDate,hour])).rows[0].revision);
      return this.insertCheck(client,key,hour,revision,expected.checkSequence,identity,event,options?.availableAt);
    });
  }
  private dayTargetChanges(day: DayRow, job: JobRow): TargetDimension[] {
    if (job.kind === 'check') return ['check-sequence'];
    const changes: TargetDimension[] = [];
    if (day.desired_identity !== job.target_identity) changes.push('target-identity');
    if (day.generation_evidence_id !== job.evidence_id) changes.push('generation-evidence');
    if (day.generation_version !== job.generation_version) changes.push('generation-version');
    return changes;
  }
  /** Trusted worker progress for the exact attempt, including late receipts
   * after supersession. This write grants no lease or publication rights. */
  async recordDiagnostic(input: Lease, event: DiagnosticEvent) {
    const lease = LeaseSchema.parse(input);
    if (lease.kind !== 'generate') return;
    await appendAttemptDiagnostic(this.pool(),lease.jobId,lease.fence,event,this.instant());
  }
  private async finishAttempt(client: PoolClient, job: JobRow, now: Date, outcome: Extract<DiagnosticEvent, {step:'attempt-finished'}>['outcome'], failure: Failure | null = null, dimensions: TargetDimension[] = []) {
    const result = await client.query('UPDATE journal_attempts SET finished_at=$3,outcome=$4,failure=$5 WHERE job_id=$1 AND attempt=$2 AND retry_cycle=$6 AND finished_at IS NULL',[job.id,job.attempt,now,outcome,failure ? JSON.stringify(failure) : null,job.retry_cycle]);
    if (result.rowCount)
      await appendAttemptDiagnostic(client,job.id,job.fence,{step:'attempt-finished',outcome,reason:failure?.code ?? null,dimensions},now);
    else if (outcome === 'superseded' && asSafeNumber(job.fence) > 0)
      await appendAttemptDiagnostic(client,job.id,job.fence,{step:'target-changed',dimensions},now);
  }
  private async closeOpenV3Runs(client: PoolClient, jobIds: readonly string[], status: 'completed'|'failed'|'superseded', now: Date) {
    await client.query(`UPDATE journal_v2_runs SET status=$2,version=version+1,updated_at=$3
      WHERE job_id=ANY($1::uuid[]) AND status IN ('running','assembled')`,[jobIds,status,now]);
  }
  private async retireWork(client: PoolClient, day: DayRow, job: JobRow, now: Date, diagnostic?: DiagnosticEvent) {
    if (diagnostic) await appendAttemptDiagnostic(client,job.id,job.fence,diagnostic,now);
    await client.query("UPDATE journal_jobs SET status='superseded',lease_token=NULL,lease_expires_at=NULL,updated_at=$2 WHERE id=$1",[job.id,now]);
    if (job.kind === 'generate') await this.closeOpenV3Runs(client,[job.id],'superseded',now);
    await this.finishAttempt(client,job,now,'superseded',null,this.dayTargetChanges(day,job));
  }
  private async supersedeOld(client: PoolClient, key: DayKey, kind: 'check' | 'generate', keepId: string, now: Date, replacement?: {identity:string;evidenceId:string;versions:GenerationVersions;dimensions:TargetDimension[]}, retainWork = false) {
    const rows = (await client.query<JobRow>(`UPDATE journal_jobs SET status='superseded',lease_token=NULL,lease_expires_at=NULL,updated_at=$5
      WHERE place_id=$1 AND local_date=$2 AND kind=$3 AND id<>$4 AND status NOT IN ('completed','published','superseded')
        AND NOT ($6 AND status=ANY($7::text[]) AND (lease_expires_at>$5 OR EXISTS(SELECT 1 FROM journal_candidates c
          WHERE c.job_id=journal_jobs.id AND c.fence=journal_jobs.fence AND c.validation IN ('pending','passed')))) RETURNING *`,
      [key.placeId,key.localDate,kind,keepId,now,retainWork,IN_FLIGHT_STATES])).rows;
    if (kind === 'generate' && rows.length) await this.closeOpenV3Runs(client,rows.map(job => job.id),'superseded',now);
    for (const job of rows) {
      const dimensions: TargetDimension[] = [];
      if (kind === 'check') dimensions.push('check-sequence');
      else if (replacement) {
        if (job.target_identity !== replacement.identity) dimensions.push('target-identity');
        dimensions.push('generation-version');
        if (job.evidence_id !== replacement.evidenceId) dimensions.push('generation-evidence');
        if (job.versions) dimensions.push(...targetVersionChanges(job.versions,replacement.versions));
        dimensions.push(...replacement.dimensions);
      } else dimensions.push('target-cleared','target-identity','generation-evidence');
      await this.finishAttempt(client,job,now,'superseded',null,[...new Set(dimensions)]);
    }
  }
  /** SKIP LOCKED skips whole locked days; work on another place/date can continue. */
  async claim(options: { kind?: 'check' | 'generate'; leaseMs: number; placeId?: string; currentActiveOnly?: boolean; visitedSince?: Date; paceWeatherChecks?: boolean }): Promise<Lease | null> {
    z.strictObject({kind:z.enum(['check','generate']).optional(),leaseMs:z.number().int().positive(),placeId:z.string().optional(),currentActiveOnly:z.boolean().optional(),visitedSince:z.date().optional(),paceWeatherChecks:z.boolean().optional()}).parse(options);
    let cleaned = false;
    const result = await this.transaction(async client => {
      const now = this.instant();
      const runnable = `((j.status IN ('queued','retry_wait') AND j.available_at<=$1) OR (j.status=ANY($2::text[]) AND j.lease_expires_at<=$1))`;
      const targetOnly = options.kind === 'generate' && options.currentActiveOnly && this.options.candidateRecoveryValidator;
      const currentGeneration = targetOnly ? 'AND j.generation_version=(SELECT generation_version FROM journal_days d WHERE d.place_id=j.place_id AND d.local_date=j.local_date)' : '';
      const days = (await client.query<DayRow>(`SELECT d.*,to_char(d.local_date,'YYYY-MM-DD') AS local_date_text FROM journal_days d
        WHERE EXISTS (SELECT 1 FROM journal_jobs j WHERE j.place_id=d.place_id AND j.local_date=d.local_date AND ${runnable} AND ($3::text IS NULL OR j.kind=$3) ${currentGeneration})
          AND ($4::text IS NULL OR d.place_id=$4)
          AND (NOT $5::boolean OR d.local_date=$6)
          AND (NOT $5::boolean AND $7::timestamptz IS NULL OR EXISTS(
            SELECT 1 FROM journal_places p WHERE p.id=d.place_id
              AND (NOT $5::boolean OR p.pinned OR p.active_until>$1)
              AND ($7::timestamptz IS NULL OR (p.last_visited_at>=$7 AND p.active_until>$1))
          )) ORDER BY d.local_date,d.place_id FOR UPDATE OF d SKIP LOCKED LIMIT 1`,
        [now,LEASED_STATES,options.kind ?? null,options.placeId ?? null,options.currentActiveOnly ?? false,shanghaiDay(now),options.visitedSince ?? null])).rows;
      if (!days[0]) return null;
      const day = days[0];
      const jobs = (await client.query<JobRow>(`SELECT j.* FROM journal_jobs j WHERE j.place_id=$4 AND j.local_date=$5 AND ${runnable} AND ($3::text IS NULL OR j.kind=$3) ${currentGeneration} ORDER BY j.available_at,j.created_at,j.id FOR UPDATE SKIP LOCKED`,[now,LEASED_STATES,options.kind ?? null,day.place_id,day.local_date_text])).rows;
      for (const job of jobs) {
        const current = await this.currentJob(client,day,job);
        if (current && LEASED_STATES.includes(job.status))
          await this.finishAttempt(client,job,now,'lease_expired',{code:'lease-expired'});
        const recoveryOnly = current && this.options.candidateRecoveryValidator && job.kind === 'generate' && job.attempt >= MAX_ATTEMPTS &&
          LEASED_STATES.includes(job.status) &&
          (await client.query(`SELECT 1 ${recoverySourcesSQL} LIMIT 1`,[job.id,asSafeNumber(job.fence)+1])).rowCount;
        if (!current || (job.attempt >= MAX_ATTEMPTS && !recoveryOnly)) {
          cleaned = true;
          if (!current) await this.finishAttempt(client,job,now,'superseded',null,this.dayTargetChanges(day,job));
          await client.query('UPDATE journal_jobs SET status=$2,lease_token=NULL,lease_expires_at=NULL,updated_at=$3,failure=$4 WHERE id=$1',[job.id,current ? 'failed' : 'superseded',now,current ? JSON.stringify({code:'lease-expired'}) : null]);
          if (job.kind === 'generate') await this.closeOpenV3Runs(client,[job.id],current ? 'failed' : 'superseded',now);
          if (current && job.reprint_edition_id && day.head_id === job.reprint_edition_id)
            await this.queueReprint(client,job,day.local_date_text,job.reprint_edition_id,job.reprint_genres.slice(1),now);
          continue;
        }
        if (LEASED_STATES.includes(job.status)) {
          const retry = nextRetry(job.attempt,job.lease_expires_at!);
          if (retry && retry.getTime()>now.getTime()) {
            cleaned = true;
            await client.query("UPDATE journal_jobs SET status='retry_wait',available_at=$2,lease_token=NULL,lease_expires_at=NULL,failure=$3,updated_at=$4 WHERE id=$1",[job.id,retry,JSON.stringify({code:'lease-expired'}),now]);
            continue;
          }
        }
        if (job.kind === 'check' && options.paceWeatherChecks) {
          const started = this.instant();
          const next = new Date(started.getTime() + WEATHER_CHECK_SPACING_MS);
          const permit = await client.query(`INSERT INTO journal_runtime_control(id,wake_requested_at,acknowledged_at,next_weather_check_at)
            VALUES('worker',$1,$1,$2) ON CONFLICT(id) DO UPDATE SET next_weather_check_at=EXCLUDED.next_weather_check_at
            WHERE journal_runtime_control.next_weather_check_at IS NULL OR journal_runtime_control.next_weather_check_at<=$1`,[started,next]);
          if (!permit.rowCount) return null;
        }
        const token = randomUUID(), expires = new Date(now.getTime()+options.leaseMs), attempt = job.attempt+1;
        const row = (await client.query<JobRow>(`UPDATE journal_jobs SET status='leased',attempt=$2,fence=nextval('journal_fence_seq'),lease_token=$3,lease_expires_at=$4,updated_at=$5 WHERE id=$1 RETURNING *`,[job.id,attempt,token,expires,now])).rows[0];
        await client.query('INSERT INTO journal_attempts(job_id,attempt,fence,started_at,retry_cycle) VALUES($1,$2,$3,$4,$5)',[job.id,attempt,row.fence,now,row.retry_cycle]);
        await appendAttemptDiagnostic(client,job.id,row.fence,{step:'claimed'},now);
        return {placeId:job.place_id,localDate:day.local_date_text,jobId:job.id,kind:job.kind,token,fence:asSafeNumber(row.fence),attempt,expiresAt:iso(expires),generationVersion:row.generation_version ? asSafeNumber(row.generation_version) : null,evidenceId:row.evidence_id,versions:row.versions};
      }
      return null;
    });
    // Cleanup commits before trying another day, keeping every claiming transaction short.
    return !result && cleaned ? this.claim(options) : result;
  }
  async heartbeat(lease: Lease, leaseMs: number) {
    z.number().int().positive().parse(leaseMs);
    return this.transaction(async client => {
      const {job,now} = await this.lockedLease(client,lease,true);
      const expires = new Date(Math.max(job.lease_expires_at!.getTime(),now.getTime()+leaseMs));
      await client.query('UPDATE journal_jobs SET lease_expires_at=$2,updated_at=$3 WHERE id=$1',[job.id,expires,now]);
      this.assertAlive({...job,lease_expires_at:expires});
      return { ...lease, expiresAt: iso(expires) };
    });
  }
  async failAttempt(lease: Lease, input: Failure, diagnostic?: DiagnosticEvent, options?: { terminal?: boolean }) {
    const failure = parsePublic(FailureSchema,input);
    const policy = z.strictObject({ terminal: z.boolean().optional() }).optional().parse(options);
    return this.transaction(async client => {
      const {day,job,now} = await this.lockedLease(client,lease,true);
      if (job.kind === 'generate' && !await this.currentJob(client,day,job)) {
        await this.retireWork(client,day,job,now,diagnostic);
        return {status:'superseded' as const,availableAt:null};
      }
      const retry = policy?.terminal ? null : nextRetry(job.attempt,now,failure.retryAfterMs);
      const status = retry ? 'retry_wait' : 'failed';
      await client.query('UPDATE journal_jobs SET status=$2,available_at=$3,lease_token=NULL,lease_expires_at=NULL,failure=$4,updated_at=$5 WHERE id=$1',[job.id,status,retry ?? now,JSON.stringify(failure),now]);
      if (!retry && job.kind === 'generate') await this.closeOpenV3Runs(client,[job.id],'failed',now);
      if (diagnostic && job.kind === 'generate') await appendAttemptDiagnostic(client,job.id,job.fence,diagnostic,now);
      await this.finishAttempt(client,job,now,status,failure);
      if (!retry && job.reprint_edition_id) await this.queueReprint(client,job,day.local_date_text,job.reprint_edition_id,job.reprint_genres.slice(1),now);
      this.assertAlive(job);
      return {status,availableAt:retry ? iso(retry) : null};
    });
  }
  /** Explicit bounded scheduler recovery, never an implicit fifth attempt. */
  async restartFailed(keyInput: DayKey, jobId: string) {
    const key = DayKeySchema.parse(keyInput); z.uuid().parse(jobId);
    return this.transaction(async client => {
      const day = await this.lockDay(client,key);
      const job = (await client.query<JobRow>('SELECT * FROM journal_jobs WHERE id=$1 AND place_id=$2 AND local_date=$3 FOR UPDATE',[jobId,key.placeId,key.localDate])).rows[0];
      if (!job || job.status !== 'failed' || !await this.currentJob(client,day,job)) fail('INVALID_TRANSITION');
      if (job.kind === 'generate') {
        await assertSiteConfigVersion(client,job.versions!.siteConfig);
        await assertKnowledgeActive(client,job.versions!.knowledgeReferences);
      }
      const now = this.instant();
      await client.query("UPDATE journal_jobs SET status='queued',attempt=0,retry_cycle=retry_cycle+1,failure=NULL,available_at=$2,updated_at=$2 WHERE id=$1",[job.id,now]);
      return {jobId:job.id,retryCycle:job.retry_cycle+1};
    });
  }
  async completeCheck(lease: Lease, input: { weather: WeatherEvidence; analysis: A; projection: P; generation: GenerationVersions | null; retainGeneration?: RetainGeneration; reuseContext?: ReuseContext; verification?: WeatherValidation; retainInFlight?: boolean }) {
    // Schema checks, canonicalization, hashing and asynchronous gzip precede all day/job locks.
    const parsed = parsePublic(z.strictObject({weather:WeatherEvidenceSchema,analysis:this.options.analysisSchema,projection:this.options.projectionSchema,generation:GenerationVersionsSchema.nullable(),retainGeneration:RetainGenerationSchema.optional(),reuseContext:ReuseContextSchema.optional(),verification:WeatherValidationSchema.optional(),retainInFlight:z.boolean().optional()}),input);
    const {weather,analysis,projection,generation:versions,retainGeneration} = parsed;
    const context = parsed.reuseContext ? validateReuseContext(weather,parsed.reuseContext) : null;
    if (parsed.verification && context) fail('INVALID_PUBLIC_PAYLOAD');
    if (parsed.verification) validateWeatherReceipt(weather,parsed.verification);
    const verification = context?.verification ?? parsed.verification ?? null;
    if (weather.target.locationId !== lease.placeId || weather.target.localDate !== lease.localDate || (versions && versions.evidence !== weather.schemaVersion)) fail('INVALID_PUBLIC_PAYLOAD');
    if (retainGeneration && versions !== null || parsed.retainInFlight && (!context || !versions || !this.options.candidateRecoveryValidator)) fail('INVALID_PUBLIC_PAYLOAD');
    if (context && versions && (versions.siteConfig !== context.computationInputs.siteConfigVersion || versions.prompt !== context.computationInputs.promptVersion || digest(versions.models) !== digest(context.computationInputs.models) || digest(versions.knowledgeReferences) !== digest(context.computationInputs.knowledgeReferences) || versions.parameters.photography !== context.computationInputs.parameters.photography.parameterVersion || versions.parameters.sunset !== context.computationInputs.parameters.sunset.parameterVersion || versions.fusion !== context.computationInputs.parameters.fusion.version)) fail('INVALID_PUBLIC_PAYLOAD');
    const evidenceId = digest({weather,analysis,projection}), computationIdentity = context ? digest(context.computationInputs) : null;
    const encoded = this.options.analysisStorageCodec ? this.options.analysisStorageCodec.encode(analysis,weather) : analysis;
    const [weatherObject,analysisObject] = await Promise.all([encodeArtifact('weather',weather),encodeArtifact('analysis',encoded)]);
    // Existing inline/other registered representations stay immutable and do not
    // create unreferenced replacement objects on an identical logical write.
    await this.getEvidence(evidenceId);
    const original = retainGeneration ? await this.getEvidence(retainGeneration.evidenceId) : null;
    const retainedWeatherMatches = !!original && weatherEvidenceId(original.weather) === weatherEvidenceId(weather);
    return this.transaction(async client => {
      const {day,job,now} = await this.lockedLease(client,lease);
      if (job.kind !== 'check' || job.status !== 'leased') fail('INVALID_TRANSITION');
      if (context) await this.assertComputationAuthority(client,context.computationInputs);
      if (retainGeneration) await this.assertRetainedGeneration(client,day,retainGeneration,retainedWeatherMatches);
      const existing=(await client.query('SELECT id FROM journal_evidence WHERE id=$1',[evidenceId])).rows[0];
      if (!existing) {
        await insertArtifact(client,weatherObject); await insertArtifact(client,analysisObject);
        await client.query(`INSERT INTO journal_evidence(id,place_id,local_date,source_identity,weather,analysis,projection,captured_at,storage_format,weather_object_digest,analysis_object_digest,analysis_codec,computation_inputs,computation_identity)
        VALUES($1,$2,$3,$4,NULL,NULL,$5,$6,'objects-v1',$7,$8,$9,$10,$11) ON CONFLICT(id) DO NOTHING`,
        [evidenceId,lease.placeId,lease.localDate,weather.id,JSON.stringify(projection),now,weatherObject.digest,analysisObject.digest,this.options.analysisStorageCodec?.id ?? FULL_ANALYSIS_CODEC,context ? JSON.stringify(context.computationInputs) : null,computationIdentity]);
      }
      if (context) {
        const old = (await client.query('SELECT computation_identity,computation_inputs FROM journal_evidence WHERE id=$1',[evidenceId])).rows[0];
        if (old.computation_identity !== computationIdentity || digest(old.computation_inputs) !== computationIdentity) fail('TARGET_CHANGED');
      }
      return this.finishCheck(client,lease,day,job,now,evidenceId,projection,computationIdentity,verification,versions,retainGeneration,false,parsed.retainInFlight);
    });
  }
  /** Explicit reuse requires actual current weather and the exact full computation inputs. */
  async completeReusedCheck(lease: Lease, input: {expectedLatest:{evidenceId:string;checkSequence:number};evidenceId:string;weather:WeatherEvidence;projection:P;computationInputs:ComputationInputs;verification:WeatherValidation;retainGeneration?:RetainGeneration}) {
    const idSchema = z.string().regex(/^[a-f0-9]{64}$/);
    const parsed = parsePublic(z.strictObject({expectedLatest:z.strictObject({evidenceId:idSchema,checkSequence:z.number().int().positive()}),evidenceId:idSchema,weather:WeatherEvidenceSchema,projection:this.options.projectionSchema,computationInputs:ComputationInputsSchema,verification:WeatherValidationSchema,retainGeneration:RetainGenerationSchema.optional()}),input);
    const context = validateReuseContext(parsed.weather,{computationInputs:parsed.computationInputs,verification:parsed.verification});
    const original = await this.getEvidence(parsed.evidenceId);
    const stored = (await this.pool().query('SELECT computation_inputs,computation_identity FROM journal_evidence WHERE id=$1',[parsed.evidenceId])).rows[0];
    if (!original || !stored?.computation_inputs || !stored.computation_identity || digest(parsePublic(ComputationInputsSchema,stored.computation_inputs)) !== stored.computation_identity ||
      stored.computation_identity !== digest(context.computationInputs) || weatherEvidenceId(original.weather) !== context.computationInputs.weatherContentIdentity ||
      original.weather.target.locationId !== lease.placeId || original.weather.target.localDate !== lease.localDate || parsed.weather.target.locationId !== lease.placeId || parsed.weather.target.localDate !== lease.localDate) fail('TARGET_CHANGED');
    const retained = parsed.retainGeneration ? parsed.retainGeneration.evidenceId === parsed.evidenceId ? original : await this.getEvidence(parsed.retainGeneration.evidenceId) : null;
    const retainedWeatherMatches = !!retained && weatherEvidenceId(retained.weather) === context.computationInputs.weatherContentIdentity;
    return this.transaction(async client=>{
      const {day,job,now} = await this.lockedLease(client,lease);
      if (job.kind !== 'check' || job.status !== 'leased') fail('INVALID_TRANSITION');
      if (day.latest_evidence_id !== parsed.expectedLatest.evidenceId || asSafeNumber(day.latest_check_sequence) !== parsed.expectedLatest.checkSequence) fail('TARGET_CHANGED');
      await this.assertComputationAuthority(client,context.computationInputs);
      if (parsed.retainGeneration) await this.assertRetainedGeneration(client,day,parsed.retainGeneration,retainedWeatherMatches);
      return this.finishCheck(client,lease,day,job,now,parsed.evidenceId,parsed.projection,stored.computation_identity,context.verification,null,parsed.retainGeneration,true);
    });
  }
  private async assertComputationAuthority(client: PoolClient, inputs: ComputationInputs) {
    await assertSiteConfigVersion(client,inputs.siteConfigVersion);
    await assertKnowledgeActive(client,inputs.knowledgeReferences);
  }
  private async finishCheck(client: PoolClient, lease: Lease, day: DayRow, job: JobRow, now: Date, evidenceId: string, projection: P, computationIdentity: string | null, verification: WeatherValidation | null, versions: GenerationVersions | null, retainGeneration?: RetainGeneration, explicitReuse = false, retainInFlight = false) {
    const verificationDigest = verification ? checkVerificationDigest({checkId:job.check_id!,placeId:lease.placeId,localDate:lease.localDate,checkSequence:asSafeNumber(day.check_sequence),weatherCheckedAt:iso(now),evidenceId,projection,computationIdentity,verification}) : null;
    await client.query('UPDATE journal_checks SET checked_at=$2,evidence_id=$3,projection=$4,computation_identity=$5,verification=$6,verification_digest=$7 WHERE id=$1',[job.check_id,now,evidenceId,JSON.stringify(projection),computationIdentity,verification ? JSON.stringify(verification) : null,verificationDigest]);
    await client.query('UPDATE journal_days SET latest_check_sequence=check_sequence,latest_evidence_id=$3,weather_checked_at=$4 WHERE place_id=$1 AND local_date=$2',[lease.placeId,lease.localDate,evidenceId,now]);
    let generationJobId: string | null = null;
    if (versions) generationJobId=await this.targetGeneration(client,day,lease,evidenceId,versions,now,[],retainInFlight);
    else if (!retainGeneration && (explicitReuse || day.latest_evidence_id !== evidenceId || day.generation_evidence_id !== evidenceId)) {
      await client.query('UPDATE journal_days SET generation_evidence_id=NULL,desired_identity=NULL WHERE place_id=$1 AND local_date=$2',[lease.placeId,lease.localDate]);
      await this.supersedeOld(client,lease,'generate','00000000-0000-0000-0000-000000000000',now);
    }
    this.assertAlive(job);
    await client.query("UPDATE journal_jobs SET status='completed',lease_token=NULL,lease_expires_at=NULL,failure=NULL,updated_at=$2 WHERE id=$1",[job.id,now]);
    await appendAttemptDiagnostic(client,job.id,job.fence,{step:'check-completed',evidenceId,checkSequence:asSafeNumber(day.check_sequence)},now);
    await this.finishAttempt(client,job,now,'completed');
    return {evidenceId,generationJobId,weatherCheckedAt:iso(now)};
  }
  private async assertRetainedGeneration(client: PoolClient, day: DayRow, expected: RetainGeneration, weatherMatches: boolean) {
    if (asSafeNumber(day.generation_version) !== expected.generationVersion || day.desired_identity !== expected.targetIdentity || day.generation_evidence_id !== expected.evidenceId) fail('TARGET_CHANGED');
    const target = (await client.query<JobRow>("SELECT * FROM journal_jobs WHERE place_id=$1 AND local_date=$2 AND kind='generate' AND generation_version=$3 FOR UPDATE",[day.place_id,day.local_date_text,day.generation_version])).rows[0];
    if (!target || target.status === 'superseded' || target.target_identity !== expected.targetIdentity || target.evidence_id !== expected.evidenceId || digest(target.versions) !== digest(expected.versions)) fail('TARGET_CHANGED');
    await assertSiteConfigVersion(client,target.versions!.siteConfig);
    await assertKnowledgeActive(client,target.versions!.knowledgeReferences);
    if (!weatherMatches) fail('TARGET_CHANGED');
  }
  private async targetGeneration(client: PoolClient, day: DayRow, key: DayKey, evidenceId: string, versions: GenerationVersions, now: Date, dimensions: TargetDimension[] = [], retainInFlight = false): Promise<string> {
    const identity=digest({evidenceId,versions});
    if (day.desired_identity===identity && day.generation_evidence_id===evidenceId) {
      const previous=(await client.query("SELECT id,status FROM journal_jobs WHERE place_id=$1 AND local_date=$2 AND kind='generate' AND target_identity=$3 AND generation_version=$4",[key.placeId,key.localDate,identity,day.generation_version])).rows[0];
      if (!previous) return fail('TARGET_CHANGED');
      if (previous.status !== 'superseded') return previous.id as string;
    }
    const compatible = retainInFlight && shanghaiDay(now) === key.localDate && !!(await client.query(`SELECT 1 FROM journal_jobs j
      JOIN journal_evidence previous ON previous.id=j.evidence_id JOIN journal_evidence next ON next.id=$4
      JOIN journal_places p ON p.id=j.place_id
      WHERE j.place_id=$1 AND j.local_date=$2 AND j.kind='generate' AND j.generation_version=$3
        AND j.versions=$5::jsonb AND previous.computation_inputs-'weatherContentIdentity'=next.computation_inputs-'weatherContentIdentity'
        AND (p.pinned OR p.active_until>$6) FOR SHARE OF p`,
      [key.placeId,key.localDate,day.generation_version,evidenceId,JSON.stringify(versions),now])).rowCount;
    const next=asSafeNumber(day.generation_version)+1, jobId=randomUUID();
    await client.query('UPDATE journal_days SET generation_version=$3,desired_identity=$4,generation_evidence_id=$5 WHERE place_id=$1 AND local_date=$2',[key.placeId,key.localDate,next,identity,evidenceId]);
    await client.query(`INSERT INTO journal_jobs(id,place_id,local_date,kind,dedupe_key,generation_version,evidence_id,versions,available_at,created_at,updated_at,target_identity) VALUES($1,$2,$3,'generate',$4,$5,$6,$7,$8,$8,$8,$9)`,[jobId,key.placeId,key.localDate,`${identity}:${next}`,next,evidenceId,JSON.stringify(versions),now,identity]);
    if (day.generation_evidence_id && day.generation_evidence_id !== evidenceId) {
      const identities = (await client.query(`SELECT computation_inputs->>'weatherContentIdentity' AS weather, projection->>'asOf' AS projected_at FROM journal_evidence WHERE id=ANY($1::text[])`,[[day.generation_evidence_id,evidenceId]])).rows;
      if (identities.length === 2) {
        if (identities.every(row => row.weather) && identities[0].weather !== identities[1].weather)
          dimensions = [...dimensions,'weather-content'];
        if (identities.every(row => row.projected_at) && identities[0].projected_at !== identities[1].projected_at)
          dimensions = [...dimensions,'time-projection'];
      }
    }
    await this.supersedeOld(client,key,'generate',jobId,now,{identity,evidenceId,versions,dimensions},compatible);
    return jobId;
  }
  /** Scheduler may advance configuration/model targets without repeating an already completed hourly check. */
  async requireGeneration(keyInput: DayKey, input: {evidenceId:string;versions:GenerationVersions}) {
    const key=DayKeySchema.parse(keyInput), parsed=parsePublic(z.strictObject({evidenceId:z.string().regex(/^[a-f0-9]{64}$/),versions:GenerationVersionsSchema}),input);
    const artifact = await this.getEvidence(parsed.evidenceId);
    return this.transaction(async client=>{
      const day=await this.lockDay(client,key);
      if (day.latest_evidence_id!==parsed.evidenceId) fail('TARGET_CHANGED');
      if (!artifact || artifact.weather.schemaVersion!==parsed.versions.evidence) fail('INVALID_PUBLIC_PAYLOAD');
      return {jobId:await this.targetGeneration(client,day,key,parsed.evidenceId,parsed.versions,this.instant())};
    });
  }
  /** Time-only refresh is prepared outside locks at actual dequeue time. Weather
   * clocks stay attached to the completed upstream check, never this operation. */
  async refreshTimeTarget(keyInput: DayKey, input: {eventId:string; expected:{evidenceId:string;checkSequence:number;generationVersion:number;identity:string|null;generationEvidenceId:string|null};weather:WeatherEvidence;analysis:A;projection:P;versions:GenerationVersions;computationInputs:ComputationInputs;inFlightProjection?:boolean}) {
    const key=DayKeySchema.parse(keyInput);
    const parsed=parsePublic(z.strictObject({eventId:z.string().regex(/^[a-f0-9]{64}$/),expected:z.strictObject({evidenceId:z.string(),checkSequence:z.number().int().positive(),generationVersion:z.number().int().nonnegative(),identity:z.string().nullable(),generationEvidenceId:z.string().nullable()}),weather:WeatherEvidenceSchema,analysis:this.options.analysisSchema,projection:this.options.projectionSchema,versions:GenerationVersionsSchema,computationInputs:ComputationInputsSchema,inFlightProjection:z.boolean().optional()}),input);
    if(parsed.computationInputs.weatherContentIdentity!==weatherEvidenceId(parsed.weather) || parsed.versions.evidence!==parsed.weather.schemaVersion)fail('INVALID_PUBLIC_PAYLOAD');
    const original=await this.getEvidence(parsed.expected.evidenceId);
    if (!original || weatherEvidenceId(original.weather)!==weatherEvidenceId(parsed.weather) || parsed.weather.target.locationId!==key.placeId || parsed.weather.target.localDate!==key.localDate) fail('TARGET_CHANGED');
    const previous=(await this.pool().query('SELECT computation_inputs FROM journal_evidence WHERE id=$1',[parsed.expected.generationEvidenceId ?? parsed.expected.evidenceId])).rows[0];
    if (!previous?.computation_inputs) fail('TARGET_CHANGED');
    const evidenceId=digest({weather:parsed.weather,analysis:parsed.analysis,projection:parsed.projection});
    const [weatherObject,analysisObject]=await Promise.all([encodeArtifact('weather',parsed.weather),encodeArtifact('analysis',this.options.analysisStorageCodec ? this.options.analysisStorageCodec.encode(parsed.analysis,parsed.weather):parsed.analysis)]);
    return this.transaction(async client=>{
      const day=await this.lockDay(client,key), now=this.instant();
      if (shanghaiDay(now)!==key.localDate || !(await client.query('SELECT 1 FROM journal_places WHERE id=$1 AND (pinned OR active_until>$2) FOR SHARE',[key.placeId,now])).rowCount) fail('TARGET_CHANGED');
      const expected=parsed.expected;
      if (day.latest_evidence_id!==expected.evidenceId || asSafeNumber(day.latest_check_sequence)!==expected.checkSequence || asSafeNumber(day.generation_version)!==expected.generationVersion || day.desired_identity!==expected.identity || day.generation_evidence_id!==expected.generationEvidenceId) fail('TARGET_CHANGED');
      const request=(await client.query('SELECT * FROM journal_refresh_requests WHERE event_id=$1 AND place_id=$2 AND local_date=$3 FOR UPDATE',[parsed.eventId,key.placeId,key.localDate])).rows[0];
      if (!request || request.consumed_at || request.latest_evidence_id!==expected.evidenceId || Number(request.check_sequence)!==expected.checkSequence || Number(request.generation_version)!==expected.generationVersion || request.generation_identity!==expected.identity || request.generation_evidence_id!==expected.generationEvidenceId) fail('TARGET_CHANGED');
      if (parsed.inFlightProjection) {
        const current = (await client.query("SELECT id,status FROM journal_jobs WHERE place_id=$1 AND local_date=$2 AND kind='generate' AND generation_version=$3",[key.placeId,key.localDate,expected.generationVersion])).rows[0];
        if (!current || !IN_FLIGHT_STATES.includes(current.status)) {
          // A concurrent publication served this projection. Consume the event
          // so it cannot reopen the target on the next queue turn.
          if (current?.status === 'published')
            await client.query('UPDATE journal_refresh_requests SET consumed_at=$2 WHERE event_id=$1',[parsed.eventId,now]);
          return null;
        }
      }
      if (request.reason==='time' && digest(previous.computation_inputs)!==digest(parsed.computationInputs)) fail('TARGET_CHANGED');
      await this.assertComputationAuthority(client,parsed.computationInputs);
      if (digest(parsed.versions.models)!==digest(parsed.computationInputs.models) || parsed.versions.siteConfig!==parsed.computationInputs.siteConfigVersion || parsed.versions.prompt!==parsed.computationInputs.promptVersion || digest(parsed.versions.knowledgeReferences)!==digest(parsed.computationInputs.knowledgeReferences) || parsed.versions.parameters.photography!==parsed.computationInputs.parameters.photography.parameterVersion || parsed.versions.parameters.sunset!==parsed.computationInputs.parameters.sunset.parameterVersion || parsed.versions.fusion!==parsed.computationInputs.parameters.fusion.version) fail('INVALID_PUBLIC_PAYLOAD');
      // A completed target may never silently absorb a new time event.
      if (evidenceId===day.generation_evidence_id) fail('TARGET_CHANGED');
      await insertArtifact(client,weatherObject); await insertArtifact(client,analysisObject);
      await client.query(`INSERT INTO journal_evidence(id,place_id,local_date,source_identity,weather,analysis,projection,captured_at,storage_format,weather_object_digest,analysis_object_digest,analysis_codec,computation_inputs,computation_identity)
        VALUES($1,$2,$3,$4,NULL,NULL,$5,$6,'objects-v1',$7,$8,$9,$10,$11) ON CONFLICT(id) DO NOTHING`,[evidenceId,key.placeId,key.localDate,parsed.weather.id,JSON.stringify(parsed.projection),now,weatherObject.digest,analysisObject.digest,this.options.analysisStorageCodec?.id ?? FULL_ANALYSIS_CODEC,JSON.stringify(parsed.computationInputs),digest(parsed.computationInputs)]);
      const jobId=await this.targetGeneration(client,day,key,evidenceId,parsed.versions,now,[request.reason === 'time' ? 'time-projection' : 'authority-refresh'],request.reason === 'time');
      await client.query('UPDATE journal_refresh_requests SET consumed_at=$2,result_evidence_id=$3,result_job_id=$4 WHERE event_id=$1',[parsed.eventId,now,evidenceId,jobId]);
      return {evidenceId,jobId};
    });
  }
  async transition(lease: Lease, target: 'generating' | 'validating') {
    z.enum(['generating','validating']).parse(target);
    return this.transaction(async client => {
      const {job,now} = await this.lockedLease(client,lease,true);
      if (job.kind !== 'generate' || !((job.status === 'leased' && target === 'generating' && job.attempt <= MAX_ATTEMPTS) || (job.status === 'generating' && target === 'validating'))) fail('INVALID_TRANSITION');
      if (target === 'generating' && this.options.candidateRecoveryValidator)
        await this.supersedeOld(client,lease,'generate',job.id,now,{identity:job.target_identity!,evidenceId:job.evidence_id!,versions:job.versions!,dimensions:[]});
      if (target === 'validating' && !(await client.query('SELECT 1 FROM journal_candidates WHERE job_id=$1 AND fence=$2',[job.id,job.fence])).rowCount) fail('INVALID_TRANSITION');
      await client.query('UPDATE journal_jobs SET status=$2,updated_at=$3 WHERE id=$1',[job.id,target,now]);
      await appendAttemptDiagnostic(client,job.id,job.fence,{step:target},now);
      this.assertAlive(job);
    });
  }
  async saveCandidate(lease: Lease, bodyInput: B, metadataInput: z.infer<typeof CandidateMetadataSchema>, generationAnalysisInput?: G) {
    const body = parsePublic(this.options.bodySchema,bodyInput), metadata = parsePublic(CandidateMetadataSchema,metadataInput);
    const analysis = this.options.generationAnalysisSchema
      ? parsePublic(this.options.generationAnalysisSchema,generationAnalysisInput)
      : generationAnalysisInput === undefined ? null : fail('INVALID_PUBLIC_PAYLOAD');
    if (this.options.generationAnalysisSchema && generationAnalysisInput === undefined) fail('INVALID_PUBLIC_PAYLOAD');
    return this.transaction(async client => {
      const {job,now} = await this.lockedLease(client,lease,true);
      if (job.kind !== 'generate' || job.status !== 'generating' || job.attempt > MAX_ATTEMPTS || Date.parse(metadata.generatedAt)>now.getTime()) fail('INVALID_TRANSITION');
      const snapshot: PublicSnapshot<B> = {schemaVersion:'journal-public-v1',versions:job.versions!,body,runs:metadata.runs};
      const analysisDigest = this.options.generationAnalysisSchema ? generationAnalysisDigest(job.id,asSafeNumber(job.fence),job.evidence_id!,analysis) : null;
      const contentDigest = candidateDigest(snapshot,new Date(metadata.generatedAt).toISOString(),analysisDigest);
      const old = (await client.query<CandidateRow>('SELECT * FROM journal_candidates WHERE job_id=$1 AND fence=$2',[job.id,job.fence])).rows[0];
      const artifact = (await client.query('SELECT digest,candidate_digest FROM journal_generation_analysis WHERE job_id=$1 AND fence=$2',[job.id,job.fence])).rows[0];
      if (artifact && (artifact.digest !== analysisDigest || artifact.candidate_digest !== contentDigest)) fail('PUBLISH_CONFLICT');
      if (old && (old.digest !== contentDigest || old.generation_analysis_digest !== analysisDigest)) fail('PUBLISH_CONFLICT');
      await client.query(`INSERT INTO journal_candidates(job_id,fence,digest,payload,content_generated_at,saved_at,validation,generation_analysis_digest) VALUES($1,$2,$3,$4,$5,$6,'pending',$7) ON CONFLICT DO NOTHING`,[job.id,job.fence,contentDigest,JSON.stringify(snapshot),metadata.generatedAt,now,analysisDigest]);
      if (analysisDigest) await client.query(`INSERT INTO journal_generation_analysis(digest,job_id,fence,evidence_id,candidate_digest,payload,saved_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,[analysisDigest,job.id,job.fence,job.evidence_id,contentDigest,JSON.stringify(analysis),now]);
      if (!old) await appendAttemptDiagnostic(client,job.id,job.fence,{step:'candidate-saved',candidateDigest:contentDigest,auditDigest:analysisDigest},now);
      this.assertAlive(job);
      return {digest:contentDigest,evidenceId:job.evidence_id!,generationAnalysisDigest:analysisDigest};
    });
  }
  /** Save a failed generation attempt's audit before failAttempt; never manufactures a candidate. */
  async saveGenerationAnalysis(lease: Lease, analysisInput: G) {
    if (!this.options.generationAnalysisSchema) return fail('INVALID_PUBLIC_PAYLOAD');
    const analysis = parsePublic(this.options.generationAnalysisSchema,analysisInput);
    return this.transaction(async client => {
      const {job,now} = await this.lockedLease(client,lease,true);
      if (job.kind !== 'generate') fail('INVALID_TRANSITION');
      if ((await client.query('SELECT 1 FROM journal_candidates WHERE job_id=$1 AND fence=$2',[job.id,job.fence])).rowCount) fail('PUBLISH_CONFLICT');
      const analysisDigest = generationAnalysisDigest(job.id,asSafeNumber(job.fence),job.evidence_id!,analysis);
      const old = (await client.query('SELECT digest,candidate_digest FROM journal_generation_analysis WHERE job_id=$1 AND fence=$2',[job.id,job.fence])).rows[0];
      if (old && (old.digest !== analysisDigest || old.candidate_digest !== null)) fail('PUBLISH_CONFLICT');
      await client.query(`INSERT INTO journal_generation_analysis(digest,job_id,fence,evidence_id,candidate_digest,payload,saved_at) VALUES($1,$2,$3,$4,NULL,$5,$6) ON CONFLICT DO NOTHING`,[analysisDigest,job.id,job.fence,job.evidence_id,JSON.stringify(analysis),now]);
      if (!old) await appendAttemptDiagnostic(client,job.id,job.fence,{step:'audit-saved',auditDigest:analysisDigest},now);
      this.assertAlive(job);
      return {digest:analysisDigest,evidenceId:job.evidence_id!,candidateDigest:null};
    });
  }
  async validateCandidate(lease: Lease, result: { passed: boolean; version: string }) {
    parsePublic(z.strictObject({passed:z.boolean(),version:z.string().min(1)}),result);
    return this.transaction(async client => {
      const {job,now} = await this.lockedLease(client,lease,true);
      if (job.status !== 'validating' || job.kind !== 'generate') fail('INVALID_TRANSITION');
      const candidate = await client.query(`UPDATE journal_candidates SET validation=$3,validation_version=$4,validated_at=$5 WHERE job_id=$1 AND fence=$2 AND validation='pending' RETURNING digest,generation_analysis_digest`,[job.id,job.fence,result.passed ? 'passed' : 'failed',result.version,now]);
      if (!candidate.rowCount) fail('INVALID_TRANSITION');
      // A rejected candidate remains validating; failAttempt records bounded recovery separately.
      if (result.passed) await client.query("UPDATE journal_jobs SET status='ready',updated_at=$2 WHERE id=$1",[job.id,now]);
      await appendAttemptDiagnostic(client,job.id,job.fence,{step:'candidate-validated',candidateDigest:candidate.rows[0].digest,passed:result.passed},now);
      this.assertAlive(job);
      return {digest:candidate.rows[0].digest as string,generationAnalysisDigest:candidate.rows[0].generation_analysis_digest as string|null,status:result.passed ? 'ready' : 'validating'};
    });
  }
  /** A displaced attempt can be inspected, while only its job's current lease can bind it. */
  async candidateSource(jobId: string, fence: number): Promise<CandidateSourceResult<B,G>> {
    z.uuid().parse(jobId);
    z.number().int().positive().parse(fence);
    return this.readCandidateSource(this.pool(),jobId,fence);
  }
  private async readCandidateSource(client: Pool | PoolClient, jobId: string, fence: number, inFlight = false): Promise<CandidateSourceResult<B,G>> {
    const row = (await client.query(`SELECT c.*,j.kind,j.status,j.place_id,to_char(j.local_date,'YYYY-MM-DD') AS local_date_text,
      j.evidence_id,j.target_identity,j.versions,a.outcome,a.finished_at,a.failure
      FROM journal_candidates c JOIN journal_jobs j ON j.id=c.job_id
      LEFT JOIN journal_attempts a ON a.job_id=c.job_id AND a.fence=c.fence
      WHERE c.job_id=$1 AND c.fence=$2`,[jobId,fence])).rows[0];
    if (!row) return {reason:'source-missing'};
    const validAttempt = inFlight ? IN_FLIGHT_STATES.includes(row.status) && !row.finished_at && !row.outcome : row.finished_at && row.outcome;
    if (row.kind !== 'generate' || !validAttempt) return {reason:'source-binding'};
    if (!row.generation_analysis_digest) return {reason:'analysis-missing'};
    let source: RecoverySource, payload: PublicSnapshot<B>;
    try {
      source = parsePublic(RecoverySourceSchema,{
        jobId,fence,candidateDigest:row.digest,analysisDigest:row.generation_analysis_digest,evidenceId:row.evidence_id,
        contentGeneratedAt:iso(row.content_generated_at),validation:row.validation,
        validationVersion:row.validation_version,validatedAt:row.validated_at ? iso(row.validated_at) : null,
      });
      payload = parsePublic(z.strictObject({
        schemaVersion:z.literal('journal-public-v1'),versions:GenerationVersionsSchema,body:this.options.bodySchema,runs:z.array(RunMetadataSchema),
      }),row.payload);
      if (candidateDigest(row.payload,source.contentGeneratedAt,source.analysisDigest) !== source.candidateDigest)
        return {reason:'candidate-digest'};
      if (digest(payload.versions) !== digest(row.versions) || digest({evidenceId:source.evidenceId,versions:payload.versions}) !== row.target_identity)
        return {reason:'source-binding'};
    } catch (error) {
      if (error instanceof JournalStoreError) return {reason:'candidate-digest'};
      throw error;
    }
    try {
      const audit = await this.readGenerationAnalysis(client,source.analysisDigest);
      if (!audit) return {reason:'analysis-missing'};
      if (audit.jobId !== jobId || audit.fence !== fence || audit.evidenceId !== source.evidenceId || audit.candidateDigest !== source.candidateDigest)
        return {reason:'source-binding'};
      return {candidate:{
        source,payload,analysis:audit.analysis,day:{placeId:row.place_id,localDate:row.local_date_text},
        targetIdentity:row.target_identity,jobStatus:row.status,attemptOutcome:row.outcome,
      }};
    } catch (error) {
      if (error instanceof JournalStoreError) return {reason:'analysis-digest'};
      throw error;
    }
  }
  async findRecoverySources(lease: Lease): Promise<number[]> {
    const rows = (await this.pool().query(`SELECT c.fence ${recoverySourcesSQL} ORDER BY c.fence DESC`,[lease.jobId,lease.fence])).rows;
    return rows.map(row => asSafeNumber(row.fence));
  }
  /** Superseded targets have no claim path. An older work-only attempt can
   * supply a saved artifact to the currently claimed target. */
  async findHandoffSource(lease: Lease) {
    const row = (await this.pool().query(`SELECT j.id,j.fence FROM journal_jobs j JOIN journal_candidates c ON c.job_id=j.id AND c.fence=j.fence
      WHERE j.place_id=$1 AND j.local_date=$2 AND j.kind='generate' AND j.generation_version<$3
        AND j.reprint_edition_id IS NULL AND EXISTS(SELECT 1 FROM journal_jobs t WHERE t.id=$5 AND t.reprint_edition_id IS NULL)
        AND j.status=ANY($4::text[]) AND c.validation IN ('pending','passed') ORDER BY j.generation_version DESC LIMIT 1`,
      [lease.placeId,lease.localDate,lease.generationVersion,IN_FLIGHT_STATES,lease.jobId])).rows[0];
    if (!row) return null;
    const source = {jobId:row.id as string,fence:asSafeNumber(row.fence)};
    return {source,read:await this.readHandoffSource(this.pool(),source)};
  }
  private async readHandoffSource(client: Pool | PoolClient, retained: SourceAttempt): Promise<CandidateSourceResult<B,G>> {
    const read = await this.readCandidateSource(client,retained.jobId,retained.fence,true);
    if (!('candidate' in read)) return read;
    const {recovery,handoff,...rest} = read.candidate.analysis as {recovery?:CandidateRecovery;handoff?:CandidateHandoff};
    if (handoff) return {reason:'source-binding'};
    if (!recovery) return read;
    if (recovery.source.jobId !== retained.jobId || recovery.source.fence >= retained.fence) return {reason:'source-binding'};
    const original = await this.readCandidateSource(client,retained.jobId,recovery.source.fence);
    if (!('candidate' in original)) return original;
    if (digest(recovery.source) !== digest(original.candidate.source) || digest(original.candidate.analysis) !== digest(rest) ||
      digest(original.candidate.payload) !== digest(read.candidate.payload)) return {reason:'source-binding'};
    return original;
  }
  private async lockHandoffJob(client: PoolClient, lease: Lease, source: SourceAttempt) {
    const job = (await client.query<JobRow>(`SELECT * FROM journal_jobs WHERE id=$1 AND fence=$2 AND place_id=$3 AND local_date=$4
      AND reprint_edition_id IS NULL AND kind='generate' AND generation_version<$5 AND status=ANY($6::text[]) FOR UPDATE`,
      [source.jobId,source.fence,lease.placeId,lease.localDate,lease.generationVersion,IN_FLIGHT_STATES])).rows[0];
    if (!job) return fail('PUBLISH_CONFLICT');
    return job;
  }
  async rejectHandoff(lease: Lease, source: SourceAttempt, check: CandidateRecovery['check'], diagnostic: DiagnosticEvent) {
    return this.transaction(async client => {
      const {day,job,now} = await this.lockedLease(client,lease);
      if (job.status !== 'leased') fail('INVALID_TRANSITION');
      this.assertRecoveryCheck(day,{check});
      const retired = await this.lockHandoffJob(client,lease,source);
      await this.retireWork(client,day,retired,now,diagnostic);
    });
  }
  private assertRecoveryCheck(day: DayRow, recovery: Pick<CandidateRecovery,'check'>) {
    const dimensions: TargetDimension[] = [];
    if (day.latest_evidence_id !== recovery.check.evidenceId) dimensions.push('latest-evidence');
    if (asSafeNumber(day.latest_check_sequence) !== recovery.check.sequence ||
      !day.weather_checked_at || iso(day.weather_checked_at) !== recovery.check.weatherCheckedAt) dimensions.push('check-sequence');
    if (dimensions.length) throw new JournalTargetChangedError(dimensions);
  }
  handoffCandidate(lease: Lease, source: SavedCandidateSource<B,G>, handoff: CandidateHandoff, body: B) {
    if (!this.options.generationAnalysisSchema) return fail('INVALID_PUBLIC_PAYLOAD');
    const audit = parsePublic(this.options.generationAnalysisSchema,{...source.analysis,handoff});
    const snapshot: PublicSnapshot<B> = { ...source.payload, versions:lease.versions!, body:parsePublic(this.options.bodySchema,body) };
    if (digest(snapshot.body) !== handoff.bodyDigest) fail('PUBLISH_CONFLICT');
    const auditDigest = generationAnalysisDigest(lease.jobId,lease.fence,lease.evidenceId!,audit);
    return {audit,snapshot,auditDigest,digest:candidateDigest(snapshot,source.source.contentGeneratedAt,auditDigest)};
  }
  private async installHandoff(client: PoolClient, lease: Lease, day: DayRow, job: JobRow, now: Date, handoff: CandidateHandoff, body: B, expectedDigest: string) {
    if (job.status !== 'leased' || job.reprint_edition_id || job.attempt > MAX_ATTEMPTS) fail('INVALID_TRANSITION');
    if (digest(handoff.target) !== digest({jobId:job.id,fence:asSafeNumber(job.fence),generationVersion:asSafeNumber(job.generation_version!),evidenceId:job.evidence_id,identity:job.target_identity}) ||
      handoff.source.fence > handoff.retainedFence || handoff.retainedFence >= lease.fence || handoff.check.validator !== this.options.candidateRecoveryValidator ||
      Date.parse(handoff.check.assessedAt) > now.getTime() || Date.parse(handoff.check.assessedAt) < Date.parse(handoff.check.weatherCheckedAt) ||
      Date.parse(handoff.source.contentGeneratedAt) > now.getTime()) fail('PUBLISH_CONFLICT');
    this.assertRecoveryCheck(day,handoff);
    const retained = {jobId:handoff.source.jobId,fence:handoff.retainedFence};
    const original = await this.lockHandoffJob(client,lease,retained);
    const source = await this.readHandoffSource(client,retained);
    if (!('candidate' in source) || digest(source.candidate.source) !== digest(handoff.source) ||
      !['pending','passed'].includes(handoff.source.validation) || digest(original.versions) !== digest(job.versions)) return fail('PUBLISH_CONFLICT');
    const {recovery, handoff: priorHandoff} = source.candidate.analysis as {recovery?:CandidateRecovery;handoff?:CandidateHandoff};
    if (recovery || priorHandoff) fail('PUBLISH_CONFLICT');
    const bound = this.handoffCandidate(lease,source.candidate,handoff,body);
    if (bound.digest !== expectedDigest) fail('PUBLISH_CONFLICT');
    await client.query(`INSERT INTO journal_candidates(job_id,fence,digest,payload,content_generated_at,saved_at,validation,validation_version,validated_at,generation_analysis_digest)
      VALUES($1,$2,$3,$4,$5,$6,'passed',$7,$6,$8)`,[job.id,job.fence,bound.digest,JSON.stringify(bound.snapshot),handoff.source.contentGeneratedAt,now,handoff.check.validator,bound.auditDigest]);
    await client.query(`INSERT INTO journal_generation_analysis(digest,job_id,fence,evidence_id,candidate_digest,payload,saved_at)
      VALUES($1,$2,$3,$4,$5,$6,$7)`,[bound.auditDigest,job.id,job.fence,job.evidence_id,bound.digest,JSON.stringify(bound.audit),now]);
    await appendAttemptDiagnostic(client,job.id,job.fence,{
      step:'candidate-recovered',sourceJobId:original.id,sourceFence:handoff.source.fence,
      sourceCandidateDigest:handoff.source.candidateDigest,sourceAnalysisDigest:handoff.source.analysisDigest,
      candidateDigest:bound.digest,auditDigest:bound.auditDigest,checkSequence:handoff.check.sequence,evidenceId:handoff.check.evidenceId,
    },now);
    return original;
  }
  /** Atomically bind the rechecked original to this attempt, without modifying either old artifact. */
  async bindRecoveredCandidate(lease: Lease, proof: CandidateRecovery): Promise<{digest:string}> {
    const recovery = parsePublic(CandidateRecoverySchema,proof);
    return this.transaction(async client => {
      const {day,job,now} = await this.lockedLease(client,lease);
      if (job.kind !== 'generate' || job.status !== 'leased') fail('INVALID_TRANSITION');
      if (recovery.source.jobId !== job.id || recovery.source.fence >= asSafeNumber(job.fence)) fail('PUBLISH_CONFLICT');
      if (recovery.check.validator !== this.options.candidateRecoveryValidator ||
        Date.parse(recovery.check.assessedAt) > now.getTime() ||
        Date.parse(recovery.check.assessedAt) < Date.parse(recovery.check.weatherCheckedAt) ||
        Date.parse(recovery.source.contentGeneratedAt) > now.getTime()) fail('INVALID_PUBLIC_PAYLOAD');
      if (shanghaiDay(now) !== lease.localDate) throw new JournalTargetChangedError(['date']);
      this.assertRecoveryCheck(day,recovery);
      const eligible = await client.query(`SELECT 1 ${recoverySourcesSQL} AND c.fence=$3`,[job.id,job.fence,recovery.source.fence]);
      const read = await this.readCandidateSource(client,job.id,recovery.source.fence);
      if (!eligible.rowCount || !('candidate' in read) || digest(read.candidate.source) !== digest(recovery.source) || read.candidate.targetIdentity !== job.target_identity)
        return fail('PUBLISH_CONFLICT');
      const {payload,analysis} = read.candidate;
      if ((analysis as {recovery?: CandidateRecovery}).recovery) fail('PUBLISH_CONFLICT');
      if (!this.options.generationAnalysisSchema) return fail('INVALID_PUBLIC_PAYLOAD');
      const audit = parsePublic(this.options.generationAnalysisSchema,Object.assign({},analysis,{recovery}));
      if (digest((audit as {recovery?: CandidateRecovery}).recovery ?? null) !== digest(recovery)) fail('INVALID_PUBLIC_PAYLOAD');
      await this.assertGenerationAuthority(client,lease,now);
      const auditDigest = generationAnalysisDigest(job.id,asSafeNumber(job.fence),job.evidence_id!,audit);
      const contentDigest = candidateDigest(payload,recovery.source.contentGeneratedAt,auditDigest);
      await client.query(`INSERT INTO journal_candidates(job_id,fence,digest,payload,content_generated_at,saved_at,validation,validation_version,validated_at,generation_analysis_digest)
        VALUES($1,$2,$3,$4,$5,$6,'passed',$7,$6,$8)`,[job.id,job.fence,contentDigest,JSON.stringify(payload),recovery.source.contentGeneratedAt,now,recovery.check.validator,auditDigest]);
      await client.query(`INSERT INTO journal_generation_analysis(digest,job_id,fence,evidence_id,candidate_digest,payload,saved_at)
        VALUES($1,$2,$3,$4,$5,$6,$7)`,[auditDigest,job.id,job.fence,job.evidence_id,contentDigest,JSON.stringify(audit),now]);
      await client.query("UPDATE journal_jobs SET status='ready',updated_at=$2 WHERE id=$1",[job.id,now]);
      await appendAttemptDiagnostic(client,job.id,job.fence,{
        step:'candidate-recovered',sourceJobId:recovery.source.jobId,sourceFence:recovery.source.fence,
        sourceCandidateDigest:recovery.source.candidateDigest,sourceAnalysisDigest:recovery.source.analysisDigest,
        candidateDigest:contentDigest,auditDigest,checkSequence:recovery.check.sequence,evidenceId:recovery.check.evidenceId,
      },now);
      this.assertAlive(job);
      return {digest:contentDigest};
    });
  }
  private async publicationReceipt(client: Pool | PoolClient, lease: Lease, operation: {operationId:string;expectedDigest:string}) {
    const previous = (await client.query("SELECT *,to_char(local_date,'YYYY-MM-DD') AS local_date_text FROM journal_editions WHERE operation_id=$1",[operation.operationId])).rows[0];
    if (!previous) return null;
    if (previous.job_id !== lease.jobId || previous.digest !== operation.expectedDigest || previous.place_id !== lease.placeId || previous.local_date_text !== lease.localDate) fail('PUBLISH_CONFLICT');
    return edition<B>(previous);
  }
  private async queueReprint(client: PoolClient, job: JobRow, localDate: string, headId: string, genres: readonly string[], now: Date) {
    if (!genres.length) return;
    const next = asSafeNumber(job.generation_version!) + 1;
    const target = await client.query(`UPDATE journal_days SET generation_version=$3 WHERE place_id=$1 AND local_date=$2
      AND generation_version=$4 AND head_id=$5 AND desired_identity=$6 AND generation_evidence_id=$7`,
      [job.place_id,localDate,next,job.generation_version,headId,job.target_identity,job.evidence_id]);
    if (target.rowCount !== 1) return fail('TARGET_CHANGED');
    await client.query(`INSERT INTO journal_jobs(id,place_id,local_date,kind,dedupe_key,generation_version,evidence_id,versions,
      available_at,created_at,updated_at,target_identity,reprint_edition_id,reprint_genres) VALUES($1,$2,$3,'generate',$4,$5,$6,$7,$8,$8,$8,$9,$10,$11)`,
      [randomUUID(),job.place_id,localDate,`reprint:${headId}:${genres[0]}`,next,job.evidence_id,JSON.stringify(job.versions),now,job.target_identity,headId,genres]);
  }
  async reprintEdition(lease: Lease): Promise<{edition:Edition<B>; genre:string} | null> {
    return this.transaction(async client => {
      const {job} = await this.lockedLease(client, lease);
      if (!job.reprint_edition_id) return null;
      const row = (await client.query(`SELECT *,to_char(local_date,'YYYY-MM-DD') AS local_date_text FROM journal_editions
        WHERE id=$1 AND place_id=$2 AND local_date=$3 AND evidence_id=$4 AND identity=$5`,
        [job.reprint_edition_id,lease.placeId,lease.localDate,lease.evidenceId,job.target_identity])).rows[0];
      return row ? {edition: edition<B>(row), genre: job.reprint_genres[0]} : fail('TARGET_CHANGED');
    });
  }
  /** Resolve a lost commit acknowledgment without repeating authorization or changing the head. */
  async getPublicationReceipt(lease: Lease, operation: {operationId:string;expectedDigest:string}) {
    return this.publicationReceipt(this.pool(),lease,operation);
  }
  async publish(lease: Lease, operation: {operationId: string; expectedDigest: string}, authorize?: (client: PoolClient) => Promise<void>, transfer?: {proof:CandidateHandoff;body:B}): Promise<Edition<B>> {
    parsePublic(z.strictObject({operationId:z.uuid(),expectedDigest:z.string().regex(/^[a-f0-9]{64}$/)}),operation);
    const handoff = transfer && parsePublic(CandidateHandoffSchema,transfer.proof);
    return this.transaction(async client => {
      // Idempotent acknowledgment survives process exit/lease expiry or a later head.
      await this.lockDay(client,DayKeySchema.parse({placeId:lease.placeId,localDate:lease.localDate}));
      const previous = await this.publicationReceipt(client,lease,operation);
      if (previous) return previous;
      const {day,job,now} = await this.lockedLease(client,lease);
      if (job.kind !== 'generate' || (handoff ? job.status !== 'leased' || !authorize : job.status !== 'ready')) fail('INVALID_TRANSITION');
      const handoffSource = handoff ? await this.installHandoff(client,lease,day,job,now,handoff,transfer!.body,operation.expectedDigest) : null;
      const candidate = (await client.query<CandidateRow>('SELECT * FROM journal_candidates WHERE job_id=$1 AND fence=$2',[job.id,job.fence])).rows[0];
      if (!candidate || candidate.validation !== 'passed' || candidate.digest !== operation.expectedDigest || !candidate.validation_version || !candidate.validated_at) return fail('PUBLISH_CONFLICT');
      const snapshot = candidate.payload as PublicSnapshot<B>;
      if (candidateDigest(snapshot,iso(candidate.content_generated_at),candidate.generation_analysis_digest) !== candidate.digest || digest(snapshot.versions) !== digest(job.versions)) fail('PUBLISH_CONFLICT');
      if (this.options.generationAnalysisSchema && !candidate.generation_analysis_digest) fail('PUBLISH_CONFLICT');
      if (candidate.generation_analysis_digest) {
        const record = await this.readGenerationAnalysis(client,candidate.generation_analysis_digest);
        if (!record || record.jobId !== job.id || record.fence !== asSafeNumber(job.fence) || record.evidenceId !== job.evidence_id || record.candidateDigest !== candidate.digest) return fail('PUBLISH_CONFLICT');
        const {recovery,handoff:bound,...original} = record.analysis as {recovery?: CandidateRecovery;handoff?:CandidateHandoff};
        if (digest(bound ?? null) !== digest(handoff ?? null)) fail('PUBLISH_CONFLICT');
        if (recovery) {
          this.assertRecoveryCheck(day,recovery);
          const source = await this.readCandidateSource(client,recovery.source.jobId,recovery.source.fence);
          if (!authorize || shanghaiDay(now) !== lease.localDate || recovery.source.jobId !== job.id || recovery.source.fence >= asSafeNumber(job.fence) ||
            !('candidate' in source) || digest(source.candidate.source) !== digest(recovery.source) || digest(source.candidate.payload) !== digest(snapshot) ||
            digest(source.candidate.analysis) !== digest(original) || iso(candidate.content_generated_at) !== recovery.source.contentGeneratedAt ||
            candidate.validation_version !== recovery.check.validator || recovery.check.validator !== this.options.candidateRecoveryValidator) fail('PUBLISH_CONFLICT');
        } else if (job.attempt > MAX_ATTEMPTS) fail('PUBLISH_CONFLICT');
      }
      await assertSiteConfigVersion(client,job.versions!.siteConfig);
      await assertKnowledgeActive(client,job.versions!.knowledgeReferences);
      await authorize?.(client);
      const publishedAt=this.assertAlive(job);
      // Authorization completes the assembled source run used by a handoff.
      if (handoffSource) await this.retireWork(client,day,handoffSource,publishedAt);
      if (publishedAt.getTime()<candidate.content_generated_at.getTime() || publishedAt.getTime()<candidate.validated_at.getTime()) fail('INVALID_TRANSITION');
      const number = (await client.query('SELECT COALESCE(MAX(edition),0)+1 AS next FROM journal_editions WHERE place_id=$1 AND local_date=$2',[lease.placeId,lease.localDate])).rows[0].next;
      const row = (await client.query(`INSERT INTO journal_editions(id,place_id,local_date,edition,job_id,operation_id,generation_version,identity,evidence_id,digest,payload,content_generated_at,weather_checked_at,published_at,validation_version,validated_at,generation_analysis_digest)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *,to_char(local_date,'YYYY-MM-DD') AS local_date_text`,[randomUUID(),lease.placeId,lease.localDate,number,job.id,operation.operationId,job.generation_version,job.target_identity,job.evidence_id,candidate.digest,JSON.stringify(candidate.payload),candidate.content_generated_at,day.weather_checked_at,publishedAt,candidate.validation_version,candidate.validated_at,candidate.generation_analysis_digest])).rows[0];
      await client.query('UPDATE journal_days SET head_id=$3 WHERE place_id=$1 AND local_date=$2',[lease.placeId,lease.localDate,row.id]);
      await client.query("UPDATE journal_jobs SET status='published',lease_token=NULL,lease_expires_at=NULL,failure=NULL,updated_at=$2 WHERE id=$1",[job.id,publishedAt]);
      await this.closeOpenV3Runs(client,[job.id],'completed',publishedAt);
      await appendAttemptDiagnostic(client,job.id,job.fence,{step:'published',candidateDigest:candidate.digest,editionId:row.id,edition:Number(number)},publishedAt);
      await this.finishAttempt(client,job,publishedAt,'published');
      const missing = this.options.pendingReprints?.(snapshot.body) ?? [];
      const remaining = job.reprint_edition_id ? job.reprint_genres.slice(1).filter(g => missing.includes(g)) : missing;
      await this.queueReprint(client,job,lease.localDate,row.id,remaining,publishedAt);
      this.assertAlive(job);
      return edition<B>(row);
    });
  }
  /** Normal reader fetches only the body and compact projection, never complete weather/model artifacts. */
  async read(keyInput: DayKey): Promise<ReadResult<B,P>> {
    const key = DayKeySchema.parse(keyInput);
    try {
      return await this.transaction(async client => {
        // One statement gives a coherent head+projection under the publisher's atomic switch.
        const row = (await client.query(`SELECT d.generation_version,d.desired_identity,d.generation_evidence_id,g.versions AS generation_versions,d.weather_checked_at,d.latest_evidence_id,d.latest_check_sequence,COALESCE(c.projection,e.projection) AS projection,
          CASE WHEN p.id IS NULL THEN NULL ELSE to_jsonb(p)||jsonb_build_object('local_date_text',to_char(p.local_date,'YYYY-MM-DD')) END AS edition,
          COALESCE((SELECT jsonb_agg(jsonb_build_object('kind',j.kind,'status',j.status,'attempt',j.attempt)) FROM journal_jobs j WHERE j.place_id=d.place_id AND j.local_date=d.local_date AND j.status NOT IN ('completed','published','superseded')
            AND (j.kind='check' OR (j.generation_version=d.generation_version AND j.target_identity=d.desired_identity AND j.evidence_id=d.generation_evidence_id))),'[]'::jsonb) AS jobs
          FROM journal_days d LEFT JOIN journal_jobs g ON g.place_id=d.place_id AND g.local_date=d.local_date AND g.kind='generate' AND g.generation_version=d.generation_version AND g.target_identity=d.desired_identity AND g.evidence_id=d.generation_evidence_id LEFT JOIN journal_evidence e ON e.id=d.latest_evidence_id LEFT JOIN journal_checks c ON c.place_id=d.place_id AND c.local_date=d.local_date AND c.sequence=d.latest_check_sequence AND c.evidence_id=d.latest_evidence_id AND c.checked_at=d.weather_checked_at LEFT JOIN journal_editions p ON p.id=d.head_id WHERE d.place_id=$1 AND d.local_date=$2`,[key.placeId,key.localDate])).rows[0];
        if (!row) return {status:'available',edition:null,latest:null,generation:{version:0,identity:null,evidenceId:null,versions:null},jobs:[]};
        let published: Edition<B> | null = null;
        if (row.edition) {
          const p = row.edition;
          // to_jsonb timestamps are strings; turn only the four timestamp fields back into Dates.
          for (const k of ['content_generated_at','weather_checked_at','published_at','validated_at']) p[k] = new Date(p[k]);
          published = edition<B>(p);
        }
        return {status:'available',edition:published,latest:row.latest_evidence_id ? {evidenceId:row.latest_evidence_id,checkSequence:asSafeNumber(row.latest_check_sequence),weatherCheckedAt:iso(row.weather_checked_at),projection:parsePublic(this.options.projectionSchema,row.projection)} : null,generation:{version:asSafeNumber(row.generation_version),identity:row.desired_identity,evidenceId:row.generation_evidence_id,versions:row.generation_versions ?? null},jobs:row.jobs};
      });
    } catch (error) { if (databaseUnavailable(error)) return {status:'storage-unavailable'}; throw error; }
  }
  /** Server-only diagnostics/recovery view; raw credentials, prompts and lease tokens never appear. */
  async inspectJob(jobId: string) {
    z.uuid().parse(jobId);
    const row=(await this.pool().query(`SELECT j.*,to_char(j.local_date,'YYYY-MM-DD') AS local_date_text,
      COALESCE((SELECT jsonb_agg(to_jsonb(a) || jsonb_build_object(
        'fence',a.fence::text,'auditDigest',g.digest,'generationFailure',g.payload->>'failure',
        'candidateDigest',c.digest,'candidateValidation',c.validation,'candidateValidationVersion',c.validation_version,
        'editionId',e.id,'edition',e.edition) ORDER BY a.retry_cycle,a.attempt)
        FROM journal_attempts a
        LEFT JOIN journal_generation_analysis g ON g.job_id=a.job_id AND g.fence=a.fence
        LEFT JOIN journal_candidates c ON c.job_id=a.job_id AND c.fence=a.fence
        LEFT JOIN journal_editions e ON e.job_id=a.job_id AND e.digest=c.digest
        WHERE a.job_id=j.id),'[]'::jsonb) AS history,
      COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'runId',r.run_id,'protocolVersion',r.protocol_version,'status',r.status,'deadlineAt',r.deadline_at,
        'technicalRetriesUsed',r.technical_retries_used,'usage',r.usage_summary,'createdAt',r.created_at,'updatedAt',r.updated_at,
        'items',COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'itemKey',i.item_key,'kind',i.kind,'physicalState',i.state,
          'logicalState',COALESCE(i.payload_json->>'state',CASE WHEN i.item_key='director' THEN
            CASE WHEN i.payload_json->>'plan' IS NULL THEN 'PENDING' ELSE 'VERIFIED' END END),
          'attempts',i.payload_json->'attempts','repairCount',GREATEST(i.repair_count,(i.payload_json->>'attempts')::int-1),
          'issues',COALESCE(i.payload_json->'issues',i.payload_json->'envelopeIssues',i.issues_json),'updatedAt',i.updated_at) ORDER BY i.item_key)
          FROM journal_v2_items i WHERE i.run_id=r.run_id),'[]'::jsonb)) ORDER BY r.created_at,r.run_id)
        FROM journal_v2_runs r WHERE r.job_id=j.id AND r.protocol_version='journal-pipeline-v3'),'[]'::jsonb) AS v3_runs
      FROM journal_jobs j WHERE j.id=$1`,[jobId])).rows[0];
    if (!row) return null;
    const historical = z.array(z.object({
      attempt:z.number(),retry_cycle:z.number(),fence:z.string(),started_at:InstantDiagnostic,
      finished_at:InstantDiagnostic.nullable(),outcome:z.string().nullable(),failure:FailureSchema.nullable(),
      diagnostics:AttemptDiagnostics.nullish(),auditDigest:z.string().nullable(),generationFailure:z.string().nullable(),
      candidateDigest:z.string().nullable(),candidateValidation:z.enum(['pending','passed','failed']).nullable(),
      candidateValidationVersion:z.string().nullable(),editionId:z.uuid().nullable(),edition:z.number().nullable(),
    })).parse(row.history);
    const v3Runs = z.array(z.object({
      runId:z.uuid(), protocolVersion:z.literal('journal-pipeline-v3'), status:z.string(), deadlineAt:InstantDiagnostic,
      technicalRetriesUsed:z.number(), usage:z.record(z.string(),z.number().nullable()), createdAt:InstantDiagnostic, updatedAt:InstantDiagnostic,
      items:z.array(z.object({
        itemKey:z.string(), kind:z.string(), physicalState:z.string(), logicalState:z.string().nullable(),
        attempts:z.number().nullable(), repairCount:z.number(), issues:z.array(z.string()), updatedAt:InstantDiagnostic,
      })),
    })).parse(row.v3_runs);
    return {jobId:row.id as string,placeId:row.place_id as string,localDate:row.local_date_text as string,kind:row.kind as 'check'|'generate',status:row.status as JobStatus,attempt:row.attempt as number,retryCycle:row.retry_cycle as number,evidenceId:row.evidence_id as string|null,targetIdentity:row.target_identity as string|null,versions:row.versions as GenerationVersions|null,generationVersion:row.generation_version ? asSafeNumber(row.generation_version) : null,availableAt:iso(row.available_at),leaseExpiresAt:row.lease_expires_at ? iso(row.lease_expires_at) : null,failure:row.failure as Failure|null,
      v3Runs, attempts:historical.map(a=>({attempt:a.attempt,retryCycle:a.retry_cycle,fence:asSafeNumber(a.fence),startedAt:a.started_at,finishedAt:a.finished_at,outcome:a.outcome,failure:a.failure,diagnostics:a.diagnostics ?? null,auditDigest:a.auditDigest,generationFailure:diagnosticFailure(a.generationFailure),candidateDigest:a.candidateDigest,candidateValidation:a.candidateValidation,candidateValidationVersion:a.candidateValidationVersion,editionId:a.editionId,edition:a.edition}))};
  }
  /** Audit-only tombstone for a call cancelled by a newer weather/authority
   * target. Historical attempt fencing is checked; no candidate or execution
   * right can be created or revived through this path. */
  async saveRetiredGenerationAnalysis(leaseInput: Lease, input: G) {
    const lease=LeaseSchema.parse(leaseInput);
    if(!this.options.generationAnalysisSchema || lease.kind!=='generate' || !lease.evidenceId) fail('INVALID_PUBLIC_PAYLOAD');
    const analysis=parsePublic(this.options.generationAnalysisSchema!,input);
    const record=analysis as {failure?:unknown;storedEvidenceId?:unknown};
    if(typeof record.failure!=='string' || record.storedEvidenceId!==lease.evidenceId) fail('INVALID_PUBLIC_PAYLOAD');
    return this.transaction(async client=>{
      const day=await this.lockDay(client,lease);
      const job=(await client.query<JobRow>('SELECT * FROM journal_jobs WHERE id=$1 AND local_date=$2 FOR UPDATE',[lease.jobId,lease.localDate])).rows[0];
      const attempt=(await client.query('SELECT * FROM journal_attempts WHERE job_id=$1 AND fence=$2 AND attempt=$3',[lease.jobId,lease.fence,lease.attempt])).rows[0];
      const now=this.instant();
      if(!job || !attempt || job.kind!=='generate' || job.place_id!==lease.placeId || job.evidence_id!==lease.evidenceId || digest(job.versions)!==digest(lease.versions)) fail('LEASE_LOST');
      if (!(job.status==='superseded' || Number(job.fence)!==lease.fence || job.lease_expires_at && job.lease_expires_at<=now)) {
        let dimensions: TargetDimension[];
        try {
          await this.assertGenerationAuthority(client,lease,now);
          return fail('LEASE_LOST');
        } catch (error) {
          const code=(error as {code?:string}).code;
          if (error instanceof JournalTargetChangedError) dimensions=error.dimensions;
          else if (code==='SITE_CONFIG_CHANGED' || code==='KNOWLEDGE_CHANGED') dimensions=[code==='SITE_CONFIG_CHANGED' ? 'site-config' : 'knowledge'];
          else throw error;
        }
        await this.retireWork(client,day,job,now,{step:'target-changed',dimensions});
      }
      if((await client.query('SELECT 1 FROM journal_candidates WHERE job_id=$1 AND fence=$2',[lease.jobId,lease.fence])).rowCount) fail('PUBLISH_CONFLICT');
      const analysisDigest=generationAnalysisDigest(lease.jobId,lease.fence,lease.evidenceId!,analysis);
      const existing=(await client.query('SELECT digest FROM journal_generation_analysis WHERE job_id=$1 AND fence=$2',[lease.jobId,lease.fence])).rows[0];
      if(existing && existing.digest!==analysisDigest) fail('PUBLISH_CONFLICT');
      await client.query('INSERT INTO journal_generation_analysis(digest,job_id,fence,evidence_id,candidate_digest,payload,saved_at) VALUES($1,$2,$3,$4,NULL,$5,$6) ON CONFLICT(digest) DO NOTHING',[analysisDigest,lease.jobId,lease.fence,lease.evidenceId,JSON.stringify(analysis),now]);
      if (!existing) await appendAttemptDiagnostic(client,job.id,lease.fence,{step:'audit-saved',auditDigest:analysisDigest},now);
      return {digest:analysisDigest};
    });
  }
  private async readGenerationAnalysis(client: Pool | PoolClient, analysisDigest: string) {
    const row = (await client.query('SELECT digest,job_id,fence,evidence_id,candidate_digest,payload FROM journal_generation_analysis WHERE digest=$1',[analysisDigest])).rows[0];
    if (!row) return null;
    // Full artifact reads require the current trusted business schema.
    if (!this.options.generationAnalysisSchema) return fail('INVALID_PUBLIC_PAYLOAD');
    const fence = asSafeNumber(row.fence);
    if (generationAnalysisDigest(row.job_id,fence,row.evidence_id,row.payload) !== row.digest) fail('PUBLISH_CONFLICT');
    const analysis = parsePublic(this.options.generationAnalysisSchema,row.payload);
    return {digest:row.digest as string,jobId:row.job_id as string,fence,evidenceId:row.evidence_id as string,candidateDigest:row.candidate_digest as string|null,analysis};
  }
  /** Trusted server-only artifact reader. The ordinary reader exposes only its digest. */
  async getGenerationAnalysis(analysisDigest: string): ReturnType<JournalStore<B,A,P,G>['readGenerationAnalysis']> {
    z.string().regex(/^[a-f0-9]{64}$/).parse(analysisDigest);
    const pool = this.pool();
    const cached = this.generationAnalysisCache.get(analysisDigest);
    if (cached) {
      if ((await pool.query('SELECT 1 FROM journal_generation_analysis WHERE digest=$1',[analysisDigest])).rowCount)
        return cached;
      this.generationAnalysisCache.delete(analysisDigest);
      return null;
    }
    const record = await this.readGenerationAnalysis(pool,analysisDigest);
    if (record) this.generationAnalysisCache.set(analysisDigest,record);
    return record;
  }
  async getCompletedCheck(keyInput: DayKey, checkSequence: number): Promise<CompletedCheck<P> | null> {
    const key=DayKeySchema.parse(keyInput); z.number().int().positive().parse(checkSequence);
    const row=(await this.pool().query("SELECT *,to_char(local_date,'YYYY-MM-DD') AS local_date FROM journal_checks WHERE place_id=$1 AND local_date=$2 AND sequence=$3 AND checked_at IS NOT NULL",[key.placeId,key.localDate,checkSequence])).rows[0];
    if (!row) return null;
    const weatherCheckedAt = iso(row.checked_at);
    const cacheKey = `${row.id}:${row.evidence_id}:${weatherCheckedAt}:${row.verification_digest ?? 'null'}:${row.computation_identity ?? 'null'}:${key.placeId}:${key.localDate}:${checkSequence}`;
    const cached = this.completedCheckCache.get(cacheKey);
    // Completed check rows have no immutability trigger. Compare the fields covered by the receipt.
    if (cached && isDeepStrictEqual(cached.projection,row.projection) && isDeepStrictEqual(cached.verification,row.verification))
      return cached.check;
    this.completedCheckCache.delete(cacheKey);
    const evidence=await this.getEvidence(row.evidence_id); if (!evidence) return fail('INVALID_PUBLIC_PAYLOAD');
    const projection=parsePublic(this.options.projectionSchema,row.projection ?? evidence.projection);
    const verification = row.verification === null ? null : parsePublic(WeatherValidationSchema,row.verification);
    if (verification && checkVerificationDigest({checkId:row.id,placeId:key.placeId,localDate:key.localDate,checkSequence,weatherCheckedAt,evidenceId:row.evidence_id,projection,computationIdentity:row.computation_identity,verification}) !== row.verification_digest) fail('INVALID_PUBLIC_PAYLOAD');
    const check = {checkSequence,evidenceId:row.evidence_id as string,weatherCheckedAt,projection,verification,weather:verification ? reconstructVerifiedWeather(evidence.weather,verification) : evidence.weather};
    this.completedCheckCache.set(cacheKey,{projection:row.projection,verification:row.verification,check});
    return check;
  }
  /** Server-only detailed evidence endpoint; callers decide access/serialization, not the default reader. */
  async getEvidence(evidenceId: string) {
    z.string().regex(/^[a-f0-9]{64}$/).parse(evidenceId);
    const pool = this.pool();
    const cached = this.evidenceCache.get(evidenceId);
    if (cached) {
      if ((await pool.query('SELECT 1 FROM journal_evidence WHERE id=$1',[evidenceId])).rowCount)
        return cached;
      this.evidenceCache.delete(evidenceId);
      return null;
    }
    const pending = this.inFlightEvidence.get(evidenceId);
    if (pending) return pending;
    const read = readEvidence(pool,evidenceId,this.options).then(result => {
      if (result) this.evidenceCache.set(evidenceId,result);
      return result;
    }).finally(() => this.inFlightEvidence.delete(evidenceId));
    this.inFlightEvidence.set(evidenceId,read);
    return read;
  }
}
export function createJournalStore<B,A,P,G=unknown>(options: JournalStoreOptions<B,A,P,G>): JournalStore<B,A,P,G> { return new JournalStore(options); }
