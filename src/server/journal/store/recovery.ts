/**
 * 文件作用：导出日刊专用逻辑备份并验证多代格式；将恢复数据隔离导入并核对候选和发布引用。
 *
 * 模块调用关系：
 * - 上游调用方：当前业务源码与脚本无直接调用；journal-runtime、journal-store 等契约测试调用导出和恢复接口。
 * - 下游依赖：store/artifacts 解码产物，store/reuse 校验天气和复用凭据，model/config 与 workspace/knowledge 核对恢复时的外部权威记录。
 */
import 'server-only';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { WeatherEvidenceSchema } from '../../../domain/schemas/evidence';
import { weatherEvidenceId } from '../../cache/evidence-key';
import { SourceTargetSchema, InstantSchema } from '../../../domain/schemas/primitives';
import { assertSiteConfigVersion } from '../model/config';
import { assertKnowledgeActive } from '../../workspace/knowledge';
import { CandidateHandoffSchema, CandidateRecoverySchema, GenerationVersionsSchema, RunMetadataSchema, digest, candidateDigest, generationAnalysisDigest, fail, parsePublic, type CandidateRecovery } from './contracts';
import type { JournalStore } from './index';
import { AttemptDiagnostics } from './diagnostics';
import { materializeEvidence, decodeArtifact, type ArtifactObject, type EvidenceRecord } from './artifacts';
import { ComputationInputsSchema, WeatherValidationSchema, reconstructVerifiedWeather, validateWeatherReceipt, checkVerificationDigest } from './reuse';

// Fixed journal-only allowlist: no pg_restore of accounts, site config, knowledge or whole application DB.
const columns = {
  journal_places: ['id','target','pinned','last_visited_at','active_until'],
  journal_days: ['place_id','local_date','check_sequence','latest_check_sequence','latest_evidence_id','generation_evidence_id','generation_version','desired_identity','head_id','weather_checked_at'],
  journal_artifact_objects: ['digest','kind','codec','compressed','compressed_length','uncompressed_length'],
  journal_evidence: ['id','place_id','local_date','source_identity','weather','analysis','projection','captured_at','storage_format','weather_object_digest','analysis_object_digest','analysis_codec','computation_inputs','computation_identity'],
  journal_checks: ['id','place_id','local_date','check_hour','sequence','checked_at','evidence_id','projection','computation_identity','verification','verification_digest','check_revision','recheck_of_sequence','recheck_event','recheck_reason'],
  journal_jobs: ['id','place_id','local_date','kind','dedupe_key','target_identity','check_id','generation_version','evidence_id','versions','status','attempt','retry_cycle','fence','lease_token','lease_expires_at','available_at','created_at','updated_at','failure','reprint_edition_id','reprint_genres'],
  journal_attempts: ['job_id','attempt','retry_cycle','fence','started_at','finished_at','outcome','failure','diagnostics'],
  journal_candidates: ['job_id','fence','digest','payload','content_generated_at','saved_at','validation','validation_version','validated_at','generation_analysis_digest'],
  journal_generation_analysis: ['digest','job_id','fence','evidence_id','candidate_digest','payload','saved_at'],
  journal_runtime_queue: ['place_id','last_turn','first_waiting_at','last_attempt_at','last_published_at','longest_success_gap_ms','cancelled_ms','successful_editions','blocked_config_version'],
  journal_refresh_requests: ['event_id','place_id','local_date','reason','event_key','original_identity','latest_evidence_id','check_sequence','generation_version','generation_identity','generation_evidence_id','requested_at','consumed_at','result_evidence_id','result_job_id'],
  journal_reuse_audits: ['id','place_id','local_date','original_identity','check_sequence','evidence_id','projected_event','version','applicable','reasons','references_map','assessed_at'],
  journal_editions: ['id','place_id','local_date','edition','job_id','operation_id','generation_version','identity','evidence_id','digest','payload','content_generated_at','weather_checked_at','published_at','validation_version','validated_at','generation_analysis_digest'],
} as const;
type Table = keyof typeof columns;
type Tables = Record<Table,Record<string,unknown>[]>;
export type JournalBackup = {schemaVersion:'journal-backup-v5';createdAt:string;tables:Tables;checksum:string};
type RuntimeTable = 'journal_runtime_queue'|'journal_refresh_requests'|'journal_reuse_audits';
type V4Tables = Omit<Tables,RuntimeTable>;
export type JournalBackupV4 = {schemaVersion:'journal-backup-v4';createdAt:string;tables:V4Tables;checksum:string};
type LegacyTables = Omit<V4Tables,'journal_artifact_objects'>;
export type JournalBackupV3 = {schemaVersion:'journal-backup-v3';createdAt:string;tables:LegacyTables;checksum:string};
export type JournalBackupV2 = {schemaVersion:'journal-backup-v2';createdAt:string;tables:LegacyTables;checksum:string};
export type JournalBackupV1 = {schemaVersion:'journal-backup-v1';createdAt:string;tables:Omit<LegacyTables,'journal_generation_analysis'>;checksum:string};
export type AnyJournalBackup = JournalBackup | JournalBackupV4 | JournalBackupV3 | JournalBackupV2 | JournalBackupV1;
const newEvidenceColumns = ['storage_format','weather_object_digest','analysis_object_digest','analysis_codec','computation_inputs','computation_identity'];
const newCheckColumns = ['projection','computation_identity','verification','verification_digest'];
const tables = Object.keys(columns) as Table[];
async function identity(client: PoolClient) {
  return (await client.query<{database:string;schema:string;instance:string}>("SELECT current_database() AS database,current_schema() AS schema,pg_postmaster_start_time()::text AS instance")).rows[0];
}
/** Consistent logical backup. Never logs or exports any non-journal table or connection secret. */
export async function exportJournalBackup<B,A,P,G>(store: JournalStore<B,A,P,G>): Promise<JournalBackup> {
  return store.transaction(async client => {
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    const data = {} as Tables;
    for (const table of tables) {
      data[table] = (await client.query<{row:Record<string,unknown>}>(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY to_jsonb(t)::text`)).rows.map(r => r.row);
      // V5 snapshots without reprints keep their original column set.
      if (table === 'journal_jobs') for (const row of data[table]) if (!row.reprint_edition_id) {
        delete row.reprint_edition_id;
        delete row.reprint_genres;
      }
      if (table === 'journal_attempts') for (const row of data[table]) if (row.diagnostics === null) delete row.diagnostics;
      if (table === 'journal_artifact_objects') for (const row of data[table]) {
        const bytes=Buffer.from((row.compressed as string).slice(2),'hex');
        row.compressed={encoding:'base64',data:bytes.toString('base64'),length:bytes.length};
      }
    }
    const body = {schemaVersion:'journal-backup-v5' as const,createdAt:store.instant().toISOString(),tables:data};
    return {...body,checksum:digest(body)};
  });
}
async function validateBackup<B,A,P,G>(store: JournalStore<B,A,P,G>, input: AnyJournalBackup): Promise<JournalBackup> {
  const legacy = input.schemaVersion === 'journal-backup-v1';
  const v5 = input.schemaVersion === 'journal-backup-v5';
  const v4 = v5 || input.schemaVersion === 'journal-backup-v4';
  const runtimeTables: RuntimeTable[] = ['journal_runtime_queue','journal_refresh_requests','journal_reuse_audits'];
  const sourceTables = tables.filter(t => (v5 || !runtimeTables.includes(t as RuntimeTable)) && (v4 || t !== 'journal_artifact_objects') && (!legacy || t !== 'journal_generation_analysis'));
  const shape = z.strictObject({schemaVersion:z.enum(['journal-backup-v1','journal-backup-v2','journal-backup-v3','journal-backup-v4','journal-backup-v5']),createdAt:InstantSchema,tables:z.strictObject(Object.fromEntries(sourceTables.map(t => [t,z.array(z.record(z.string(),z.unknown()))]))),checksum:z.string().regex(/^[a-f0-9]{64}$/)});
  parsePublic(shape,input);
  const {checksum,...body} = input;
  if (digest(body)!==checksum) fail('RESTORE_INVALID');
  for (const table of sourceTables) for (const row of (input.tables as Tables)[table]) {
    const expected: readonly string[] = columns[table].filter(c =>
      (!['reprint_edition_id','reprint_genres'].includes(c) || v5 && Object.hasOwn(row,'reprint_edition_id')) &&
      (c !== 'diagnostics' || v5 && Object.hasOwn(row,c)) && (v5 || table!=='journal_checks' || !['check_revision','recheck_of_sequence','recheck_event','recheck_reason'].includes(c)) && (!legacy || c !== 'generation_analysis_digest') && (['journal-backup-v3','journal-backup-v4','journal-backup-v5'].includes(input.schemaVersion) || c !== 'generation_evidence_id') && (v4 || !(table === 'journal_evidence' && newEvidenceColumns.includes(c) || table === 'journal_checks' && newCheckColumns.includes(c))));
    if (Object.keys(row).length!==expected.length || Object.keys(row).some(k => !expected.includes(k))) fail('RESTORE_INVALID');
    if (table === 'journal_attempts' && row.diagnostics != null) parsePublic(AttemptDiagnostics,row.diagnostics);
  }
  const data: Tables = structuredClone({...input.tables,journal_generation_analysis:legacy ? [] : (input as JournalBackup).tables.journal_generation_analysis,journal_artifact_objects:v4 ? (input as JournalBackup).tables.journal_artifact_objects : [],journal_runtime_queue:v5 ? (input as JournalBackup).tables.journal_runtime_queue : [],journal_refresh_requests:v5 ? (input as JournalBackup).tables.journal_refresh_requests : [],journal_reuse_audits:v5 ? (input as JournalBackup).tables.journal_reuse_audits : []});
  for (const job of data.journal_jobs) {
    if (!Object.hasOwn(job,'reprint_edition_id')) Object.assign(job,{reprint_edition_id:null,reprint_genres:[]});
    else {
      const genres = parsePublic(z.array(z.enum(['landscape','portrait','street'])).min(1).max(3),job.reprint_genres);
      const seed = data.journal_editions.find(e => e.id === job.reprint_edition_id);
      if (job.kind !== 'generate' || genres.length !== new Set(genres).size || !seed ||
          seed.place_id !== job.place_id || seed.local_date !== job.local_date ||
          seed.evidence_id !== job.evidence_id || seed.identity !== job.target_identity ||
          Number(seed.generation_version) >= Number(job.generation_version) ||
          job.dedupe_key !== `reprint:${seed.id}:${genres[0]}`) fail('RESTORE_INVALID');
    }
  }
  if(!v5)for(const row of data.journal_checks)Object.assign(row,{check_revision:0,recheck_of_sequence:null,recheck_event:null,recheck_reason:null});
  if (!v4) {
    for (const row of data.journal_evidence) Object.assign(row,{storage_format:'inline-v1',weather_object_digest:null,analysis_object_digest:null,analysis_codec:null,computation_inputs:null,computation_identity:null});
    for (const row of data.journal_checks) Object.assign(row,{projection:null,computation_identity:null,verification:null,verification_digest:null});
  }
  const objectMap = new Map<string,ArtifactObject>();
  for (const row of data.journal_artifact_objects) {
    try {
      const binary=parsePublic(z.strictObject({encoding:z.literal('base64'),data:z.string().regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/),length:z.number().int().positive()}),row.compressed);
      const compressed=Buffer.from(binary.data,'base64');
      if (compressed.toString('base64') !== binary.data || compressed.length !== binary.length || compressed.length !== Number(row.compressed_length) || objectMap.has(row.digest as string)) fail('RESTORE_INVALID');
      const object={...row,compressed} as ArtifactObject;
      await decodeArtifact(object,object.kind);
      if (!['weather','analysis'].includes(object.kind)) fail('RESTORE_INVALID');
      objectMap.set(object.digest,object);
    } catch { fail('RESTORE_INVALID'); }
  }
  if (legacy) for (const row of [...data.journal_candidates,...data.journal_editions]) row.generation_analysis_digest=null;
  const sameDay = (a:Record<string,unknown>,b:Record<string,unknown>) => a.place_id===b.place_id && a.local_date===b.local_date;
  const byId = (rows:Record<string,unknown>[], field='id') => {
    const map = new Map(rows.map(r => [r[field],r]));
    if (map.size!==rows.length) fail('RESTORE_INVALID');
    return map;
  };
  const jobs=byId(data.journal_jobs), evidence=byId(data.journal_evidence), artifacts=byId(data.journal_generation_analysis,'digest'), editions=byId(data.journal_editions);
  const candidates=byId(data.journal_candidates.map(r=>({...r,key:`${r.job_id}:${r.fence}`})),'key');
  for (const row of data.journal_places) parsePublic(SourceTargetSchema,row.target);
  const logicalEvidence = new Map<string,Awaited<ReturnType<typeof materializeEvidence<A,P>>>>();
  for (const row of data.journal_evidence) {
    try {
      const logical=await materializeEvidence(row as EvidenceRecord,store.options,async id=>objectMap.get(id));
      if ((row.computation_inputs === null) !== (row.computation_identity === null)) fail('RESTORE_INVALID');
      if (row.computation_inputs !== null) {
        const inputs=parsePublic(ComputationInputsSchema,row.computation_inputs);
        if (digest(inputs) !== row.computation_identity || inputs.weatherContentIdentity !== weatherEvidenceId(logical.weather)) fail('RESTORE_INVALID');
      }
      logicalEvidence.set(row.id as string,logical);
    } catch { fail('RESTORE_INVALID'); }
  }
  // Every object must have a validated weather/analysis use; a digest-valid orphan
  // would otherwise evade the appropriate business schema or analysis codec.
  const referenced=new Set(data.journal_evidence.flatMap(e=>[e.weather_object_digest,e.analysis_object_digest]).filter(id=>typeof id==='string'));
  if ([...objectMap.keys()].some(id=>!referenced.has(id))) fail('RESTORE_INVALID');
  for (const row of data.journal_jobs) if (row.kind==='generate') {
    const versions=parsePublic(GenerationVersionsSchema,row.versions), e=evidence.get(row.evidence_id);
    if (!e || !sameDay(row,e) || digest({evidenceId:row.evidence_id,versions})!==row.target_identity || logicalEvidence.get(e.id as string)!.weather.schemaVersion!==versions.evidence) fail('RESTORE_INVALID');

  }
  const bodySchema = store.options.archivalBodySchema ? z.union([store.options.bodySchema,store.options.archivalBodySchema]) : store.options.bodySchema;
  for (const row of [...data.journal_candidates,...data.journal_editions]) {
    const payload = parsePublic(z.strictObject({schemaVersion:z.literal('journal-public-v1'),versions:GenerationVersionsSchema,body:bodySchema,runs:z.array(RunMetadataSchema)}),row.payload);
    const generatedAt=parsePublic(InstantSchema,row.content_generated_at), analysisDigest=parsePublic(z.string().regex(/^[a-f0-9]{64}$/).nullable(),row.generation_analysis_digest);
    const job=jobs.get(row.job_id);
    if (!job || job.kind!=='generate' || digest(payload.versions)!==digest(job.versions) || candidateDigest(row.payload,new Date(generatedAt).toISOString(),analysisDigest)!==row.digest) fail('RESTORE_INVALID');
    if (analysisDigest && !artifacts.has(analysisDigest)) fail('RESTORE_INVALID');
  }
  for (const row of data.journal_candidates) {
    if (!data.journal_attempts.some(a=>a.job_id===row.job_id && String(a.fence)===String(row.fence))) fail('RESTORE_INVALID');
    const a=row.generation_analysis_digest ? artifacts.get(row.generation_analysis_digest) : null;
    if (a && (a.job_id!==row.job_id || String(a.fence)!==String(row.fence) || a.candidate_digest!==row.digest)) fail('RESTORE_INVALID');
  }
  const parseArchivedAudit = (value: unknown) => {
    const active = store.options.generationAnalysisSchema;
    if (!active) return fail('RESTORE_INVALID');
    const archival = store.options.archivalGenerationAnalysisSchema;
    return parsePublic(archival ? z.union([active, archival]) : active, value);
  };
  for (const row of data.journal_generation_analysis) {
    const analysis=parseArchivedAudit(row.payload), job=jobs.get(row.job_id), c=candidates.get(`${row.job_id}:${row.fence}`), fence=Number(row.fence);
    if (!Number.isSafeInteger(fence) || fence<=0 || !job || job.kind!=='generate' || job.evidence_id!==row.evidence_id || !data.journal_attempts.some(a=>a.job_id===row.job_id && String(a.fence)===String(row.fence)) || generationAnalysisDigest(row.job_id as string,fence,row.evidence_id as string,row.payload)!==row.digest) fail('RESTORE_INVALID');
    if (row.candidate_digest===null ? !!c : !c || c.generation_analysis_digest!==row.digest || c.digest!==row.candidate_digest) fail('RESTORE_INVALID');
    const {recovery,handoff,...original} = analysis as {recovery?:unknown;handoff?:unknown};
    if (recovery && handoff) fail('RESTORE_INVALID');
    if (handoff) {
      const proof = parsePublic(CandidateHandoffSchema,handoff);
      const source = candidates.get(`${proof.source.jobId}:${proof.source.fence}`);
      const retained = candidates.get(`${proof.source.jobId}:${proof.retainedFence}`);
      const sourceJob = jobs.get(proof.source.jobId);
      const audit = artifacts.get(proof.source.analysisDigest);
      const retainedAudit = retained?.generation_analysis_digest ? artifacts.get(retained.generation_analysis_digest) : null;
      const check = data.journal_checks.find(check => sameDay(check,job!) && Number(check.sequence)===proof.check.sequence);
      if (!c || !source || !retained || !retainedAudit || !sourceJob || !audit || !check || !sameDay(job!,sourceJob) ||
        proof.target.jobId!==row.job_id || proof.target.fence!==fence || proof.target.identity!==job!.target_identity ||
        proof.target.generationVersion!==Number(job!.generation_version) || proof.target.evidenceId!==row.evidence_id ||
        proof.source.fence>proof.retainedFence || proof.retainedFence>=fence || Number(sourceJob.generation_version)>=proof.target.generationVersion ||
        proof.retainedFence!==proof.source.fence && digest((retainedAudit.payload as {recovery?:CandidateRecovery}).recovery?.source ?? null)!==digest(proof.source) ||
        proof.source.evidenceId!==sourceJob.evidence_id || digest(sourceJob.versions)!==digest(job!.versions) || source.generation_analysis_digest!==audit.digest ||
        source.digest!==proof.source.candidateDigest || source.validation!==proof.source.validation || !['pending','passed'].includes(proof.source.validation) ||
        source.validation_version!==proof.source.validationVersion ||
        (source.validated_at ? new Date(source.validated_at as string).toISOString() : null)!==proof.source.validatedAt ||
        new Date(source.content_generated_at as string).toISOString()!==proof.source.contentGeneratedAt ||
        c.content_generated_at!==source.content_generated_at || c.validation!=='passed' || c.validation_version!==proof.check.validator ||
        check.evidence_id!==proof.check.evidenceId || new Date(check.checked_at as string).toISOString()!==proof.check.weatherCheckedAt ||
        digest((c.payload as {body:unknown}).body)!==proof.bodyDigest || digest((c.payload as {runs:unknown}).runs)!==digest((source.payload as {runs:unknown}).runs) ||
        digest(original)!==digest(parseArchivedAudit(audit.payload))) fail('RESTORE_INVALID');
    }
    if (recovery) {
      const proof = parsePublic(CandidateRecoverySchema,recovery);
      const source = candidates.get(`${proof.source.jobId}:${proof.source.fence}`);
      const audit = artifacts.get(proof.source.analysisDigest);
      const check = data.journal_checks.find(check => sameDay(check,job!) && Number(check.sequence)===proof.check.sequence);
      if (!c || !source || !audit || !check || proof.source.jobId!==row.job_id || proof.source.fence>=fence ||
        proof.source.evidenceId!==row.evidence_id || source.generation_analysis_digest!==audit.digest ||
        source.digest!==proof.source.candidateDigest || source.validation!==proof.source.validation ||
        source.validation_version!==proof.source.validationVersion ||
        (source.validated_at ? new Date(source.validated_at as string).toISOString() : null)!==proof.source.validatedAt ||
        new Date(source.content_generated_at as string).toISOString()!==proof.source.contentGeneratedAt ||
        c.content_generated_at!==source.content_generated_at || c.validation!=='passed' || c.validation_version!==proof.check.validator ||
        check.evidence_id!==proof.check.evidenceId || new Date(check.checked_at as string).toISOString()!==proof.check.weatherCheckedAt ||
        digest(c.payload)!==digest(source.payload) || digest(original)!==digest(parseArchivedAudit(audit.payload))) fail('RESTORE_INVALID');
    }
  }
  for (const row of data.journal_editions) {
    const job=jobs.get(row.job_id)!;
    const c=data.journal_candidates.find(c=>c.job_id===row.job_id && c.digest===row.digest && c.generation_analysis_digest===row.generation_analysis_digest);
    if (!sameDay(row,job) || row.evidence_id!==job.evidence_id || row.identity!==job.target_identity || String(row.generation_version)!==String(job.generation_version) || !c || c.validation!=='passed' || c.validation_version!==row.validation_version || c.validated_at!==row.validated_at || c.content_generated_at!==row.content_generated_at || digest(c.payload)!==digest(row.payload)) fail('RESTORE_INVALID');
    if (row.generation_analysis_digest) {
      const a=artifacts.get(row.generation_analysis_digest)!;
      if (a.job_id!==row.job_id || a.evidence_id!==row.evidence_id || a.candidate_digest!==row.digest) fail('RESTORE_INVALID');
    }
  }
  const contentIdentity = (weather: unknown) => weatherEvidenceId(parsePublic(WeatherEvidenceSchema,weather));
  // v1/v2 used latest evidence as the target. Match the 022 upgrade exactly, without reviving jobs.
  if (!['journal-backup-v3','journal-backup-v4','journal-backup-v5'].includes(input.schemaVersion)) for (const row of data.journal_days) {
    const target=data.journal_jobs.find(j=>sameDay(row,j) && j.kind==='generate' && String(j.generation_version)===String(row.generation_version) && j.target_identity===row.desired_identity && j.evidence_id===row.latest_evidence_id);
    row.generation_evidence_id=target?.evidence_id ?? null;
    if (!target) row.desired_identity=null;
  }
  const completedKeys=new Set<string>();
  for (const row of data.journal_checks) {
    const e=row.evidence_id ? evidence.get(row.evidence_id) : null;
    const sequence=Number(row.sequence),hour=Number(row.check_hour);
    const key=`${row.place_id}:${row.local_date}:${sequence}`;
    if (!Number.isSafeInteger(sequence) || sequence<=0 || (!v5 && sequence !== hour+1) || hour < 0 || hour > 23 || !Number.isSafeInteger(Number(row.check_revision)) || Number(row.check_revision)<0 || completedKeys.has(key)) fail('RESTORE_INVALID');
    completedKeys.add(key);
    const revision=Number(row.check_revision);
    if(data.journal_checks.filter(c=>sameDay(c,row)&&c.check_hour===row.check_hour&&c.check_revision===row.check_revision).length!==1)fail('RESTORE_INVALID');
    if(revision===0 ? row.recheck_of_sequence!==null||row.recheck_event!==null||row.recheck_reason!==null : !data.journal_checks.some(c=>sameDay(c,row)&&Number(c.sequence)===Number(row.recheck_of_sequence)&&c.checked_at&&Number(c.check_hour)<=hour&&Number(c.sequence)<sequence)||typeof row.recheck_event!=='string'||typeof row.recheck_reason!=='string')fail('RESTORE_INVALID');
    if(revision>0){
      const original=data.journal_checks.find(c=>sameDay(c,row)&&Number(c.sequence)===Number(row.recheck_of_sequence))!;
      if(!/^[a-f0-9]{64}$/.test(String(row.recheck_event))||!/^[a-f0-9]{64}$/.test(String(row.recheck_reason))||digest({key:{placeId:row.place_id,localDate:row.local_date},expected:{evidenceId:original.evidence_id,checkSequence:Number(original.sequence)},event:row.recheck_reason})!==row.recheck_event)fail('RESTORE_INVALID');
    }
    if ((row.evidence_id === null) !== (row.checked_at === null) || row.evidence_id && (!e || !sameDay(row,e))) fail('RESTORE_INVALID');
    if (row.projection !== null) {
      if (!e || !row.checked_at) fail('RESTORE_INVALID');
      parsePublic(store.options.projectionSchema,row.projection);
    }
    if (row.verification === null) {
      if (row.verification_digest !== null || row.computation_identity !== null) fail('RESTORE_INVALID');
      if (e && row.projection !== null && digest(row.projection)!==digest(e.projection)) fail('RESTORE_INVALID');
    } else {
      try {
        if (!e || row.projection === null) fail('RESTORE_INVALID');
        const verification=parsePublic(WeatherValidationSchema,row.verification);
        const weather=logicalEvidence.get(e!.id as string)!.weather;
        if (row.computation_identity === null) {
          if (!v5 || digest(row.projection)!==digest(e!.projection)) fail('RESTORE_INVALID');
          validateWeatherReceipt(weather,verification);
        } else {
          if (row.computation_identity !== e!.computation_identity) fail('RESTORE_INVALID');
          reconstructVerifiedWeather(weather,verification);
        }
        if (checkVerificationDigest({checkId:row.id as string,placeId:row.place_id as string,localDate:row.local_date as string,checkSequence:sequence,weatherCheckedAt:new Date(row.checked_at as string).toISOString(),evidenceId:row.evidence_id as string,projection:row.projection,computationIdentity:row.computation_identity as string|null,verification}) !== row.verification_digest) fail('RESTORE_INVALID');
      } catch { fail('RESTORE_INVALID'); }
    }
    const checkJobs=data.journal_jobs.filter(j=>j.check_id===row.id);
    if (checkJobs.length !== 1 || checkJobs[0].kind !== 'check' || !sameDay(row,checkJobs[0]) || row.evidence_id && !['completed','superseded'].includes(checkJobs[0].status as string)) fail('RESTORE_INVALID');
  }
  for (const row of data.journal_days) {
    const e=row.latest_evidence_id ? evidence.get(row.latest_evidence_id) : null, head=row.head_id ? editions.get(row.head_id) : null;
    if ((row.latest_evidence_id && (!e || !sameDay(row,e))) || (row.head_id && (!head || !sameDay(row,head)))) fail('RESTORE_INVALID');
    if (e && !data.journal_checks.some(c=>sameDay(row,c) && String(c.sequence)===String(row.latest_check_sequence) && c.evidence_id===row.latest_evidence_id && c.checked_at===row.weather_checked_at)) fail('RESTORE_INVALID');
    const order=(a:Record<string,unknown>,b:Record<string,unknown>)=>Number(a.check_hour)-Number(b.check_hour)||Number(a.check_revision)-Number(b.check_revision);
    const dayChecks=data.journal_checks.filter(c=>sameDay(row,c)).sort(order),completed=dayChecks.filter(c=>c.evidence_id!==null);
    if(Number(row.check_sequence)!==Number(dayChecks.at(-1)?.sequence??0) || Number(row.latest_check_sequence)!==Number(completed.at(-1)?.sequence??0) ||
      (row.latest_evidence_id===null)!==(completed.length===0) || (row.latest_evidence_id===null)!==(row.weather_checked_at===null))fail('RESTORE_INVALID');
    const currentChecks=dayChecks.filter(c=>!data.journal_jobs.some(j=>j.check_id===c.id&&j.status==='superseded'));
    if(currentChecks.some((c,i)=>i>0&&Number(c.sequence)<=Number(currentChecks[i-1].sequence)))fail('RESTORE_INVALID');
    const generations=data.journal_jobs.filter(j=>sameDay(row,j) && j.kind==='generate').map(j=>Number(j.generation_version));
    if (generations.some(v=>!Number.isSafeInteger(v) || v<=0) || new Set(generations).size!==generations.length || Number(row.generation_version)!==Math.max(0,...generations)) fail('RESTORE_INVALID');
    if ((row.desired_identity === null) !== (row.generation_evidence_id === null)) fail('RESTORE_INVALID');
    if (row.generation_evidence_id) {
      const target=data.journal_jobs.find(j=>sameDay(row,j) && j.kind==='generate' && String(j.generation_version)===String(row.generation_version) && j.target_identity===row.desired_identity && j.evidence_id===row.generation_evidence_id);
      const original=evidence.get(row.generation_evidence_id);
      if (!target || !original || !e || !sameDay(row,original) || contentIdentity(logicalEvidence.get(e.id as string)!.weather)!==contentIdentity(logicalEvidence.get(original.id as string)!.weather)) fail('RESTORE_INVALID');
    }
  }
  const refreshIds=new Set<string>();
  for (const request of data.journal_refresh_requests) {
    const base=evidence.get(request.latest_evidence_id), oldCheck=data.journal_checks.find(c=>sameDay(c,request) && c.evidence_id===request.latest_evidence_id && String(c.sequence)===String(request.check_sequence));
    if (!base || !sameDay(base,request) || !oldCheck?.checked_at || !oldCheck.verification || !base.computation_inputs || !['time','authority'].includes(request.reason as string) || refreshIds.has(request.event_id as string)) fail('RESTORE_INVALID');
    const expected={evidenceId:request.latest_evidence_id,checkSequence:Number(request.check_sequence),generationVersion:Number(request.generation_version),identity:request.generation_identity,generationEvidenceId:request.generation_evidence_id};
    if(digest({key:{placeId:request.place_id,localDate:request.local_date},originalIdentity:request.original_identity,event:request.event_key,reason:request.reason,expected})!==request.event_id) fail('RESTORE_INVALID');
    refreshIds.add(request.event_id as string);
    parsePublic(InstantSchema,request.requested_at);
    if (request.consumed_at!==null) parsePublic(InstantSchema,request.consumed_at);
    if ((request.result_evidence_id===null)!==(request.result_job_id===null)) fail('RESTORE_INVALID');
    if (request.result_evidence_id!==null) {
      const result=evidence.get(request.result_evidence_id), job=jobs.get(request.result_job_id);
      if (!request.consumed_at || !result || !job || job.kind!=='generate' || !sameDay(result,request) || !sameDay(job,request) || job.evidence_id!==result.id || !result.computation_inputs ||
        contentIdentity(logicalEvidence.get(base!.id as string)!.weather)!==contentIdentity(logicalEvidence.get(result.id as string)!.weather) ||
        (request.reason==='time' && (evidence.get(request.generation_evidence_id)?.computation_identity??base!.computation_identity)!==result.computation_identity) || Number(job.generation_version)<=Number(request.generation_version) || job.created_at!==result.captured_at) fail('RESTORE_INVALID');
      const inputs=parsePublic(ComputationInputsSchema,result!.computation_inputs),versions=parsePublic(GenerationVersionsSchema,job!.versions);
      if(versions.siteConfig!==inputs.siteConfigVersion || versions.prompt!==inputs.promptVersion || digest(versions.models)!==digest(inputs.models) || digest(versions.knowledgeReferences)!==digest(inputs.knowledgeReferences) || versions.parameters.photography!==inputs.parameters.photography.parameterVersion || versions.parameters.sunset!==inputs.parameters.sunset.parameterVersion || versions.fusion!==inputs.parameters.fusion.version)fail('RESTORE_INVALID');
    }
  }
  for (const row of data.journal_evidence) {
    const checked=data.journal_checks.some(c=>sameDay(row,c) && c.evidence_id===row.id && Date.parse(c.checked_at as string)===Date.parse(row.captured_at as string) && digest(c.projection ?? row.projection)===digest(row.projection));
    if (!checked && !data.journal_refresh_requests.some(r=>r.result_evidence_id===row.id && r.result_job_id && r.consumed_at)) fail('RESTORE_INVALID');
  }
  const placeIds=new Set(data.journal_places.map(p=>p.id));
  for (const q of data.journal_runtime_queue) {
    if (!placeIds.has(q.place_id) || ['last_turn','longest_success_gap_ms','cancelled_ms','successful_editions'].some(k=>!Number.isSafeInteger(Number(q[k])) || Number(q[k])<0)) fail('RESTORE_INVALID');
  }
  for (const a of data.journal_reuse_audits) {
    const check=data.journal_checks.find(c=>sameDay(c,a) && c.evidence_id===a.evidence_id && String(c.sequence)===String(a.check_sequence));
    if (!check?.checked_at || a.version!=='journal-applicability-v1' || typeof a.applicable!=='boolean' || !Array.isArray(a.reasons) || !Array.isArray(a.references_map)) fail('RESTORE_INVALID');
    if(digest({key:{placeId:a.place_id,localDate:a.local_date},originalIdentity:a.original_identity,checkSequence:Number(a.check_sequence),evidenceId:a.evidence_id,event:a.projected_event,reasons:a.reasons,references:a.references_map})!==a.id) fail('RESTORE_INVALID');
  }
  return {schemaVersion:'journal-backup-v5',createdAt:input.createdAt,tables:data,checksum:input.checksum};
}
async function insert(client: PoolClient, table: Table, row: Record<string,unknown>) {
  const names: readonly string[] = columns[table];
  // Composite JSON population preserves JSON scalars/objects and absolute date/timestamp semantics.
  await client.query(`INSERT INTO ${table} (${names.join(',')}) SELECT ${names.join(',')} FROM jsonb_populate_record(NULL::${table},$1::jsonb)`,[JSON.stringify(table === 'journal_artifact_objects' ? {...row,compressed:'\\x'+Buffer.from((row.compressed as {data:string}).data,'base64').toString('hex')} : row)]);
}
/**
 * Quarantine restore, not a production promotion tool.
 * - target must be a different, explicitly isolated database/schema with empty journal tables;
 * - authority is the CURRENT environment, never the backed-up config/knowledge;
 * - no account/config/knowledge/plan rows are imported;
 * - all jobs are superseded, and only currently authorized edition heads are restored.
 * Operator must independently configure current site/knowledge in the isolated target before scheduling.
 */
export async function restoreJournalBackup<B,A,P,G>(store: JournalStore<B,A,P,G>, input: AnyJournalBackup, options: {authority: Pool; isolatedTarget: true}) {
  if (options.isolatedTarget!==true || options.authority===store.pool()) fail('RESTORE_REQUIRES_ISOLATION');
  const backup = await validateBackup(store,input), authority = await options.authority.connect();
  try {
    // SHARE row locks require a read/write transaction; no authority rows are modified.
    await authority.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    const source = await identity(authority);
    const result = await store.transaction(async target => {
      const destination = await identity(target);
      if (source.instance===destination.instance && source.database===destination.database && source.schema===destination.schema) fail('RESTORE_REQUIRES_ISOLATION');
      await target.query('SELECT pg_advisory_xact_lock(74190107)');
      // Acquire the same immutable table set so an empty-target check cannot race ordinary writes.
      await target.query(`LOCK TABLE ${tables.join(',')} IN ACCESS EXCLUSIVE MODE`);
      for (const table of tables) if ((await target.query(`SELECT 1 FROM ${table} LIMIT 1`)).rowCount) fail('RESTORE_REQUIRES_ISOLATION');
      const now = store.instant().toISOString();
      const data: Tables = structuredClone(backup.tables);
      const originalDays = structuredClone(data.journal_days);
      for (const d of data.journal_days) { d.head_id=null; d.latest_evidence_id=null; d.generation_evidence_id=null; d.desired_identity=null; }
      for (const c of data.journal_checks) { c.evidence_id=null; c.projection=null; }
      for (const j of data.journal_jobs) { j.status='superseded';j.lease_token=null;j.lease_expires_at=null;j.updated_at=now; }
      for (const a of data.journal_attempts) if (!a.finished_at) { a.finished_at=now;a.outcome='restored'; }
      for (const r of data.journal_refresh_requests) r.consumed_at=r.consumed_at ?? now;
      for (const table of tables) for (const row of data[table]) await insert(target,table,row);
      // Restore check history references after evidence import (including null ones).
      for (const c of backup.tables.journal_checks) await target.query('UPDATE journal_checks SET evidence_id=$2,projection=$3 WHERE id=$1',[c.id,c.evidence_id,c.projection === null ? null : JSON.stringify(c.projection)]);
      let restoredHeads=0, quarantinedHeads=0;
      for (const d of originalDays) {
        const head = backup.tables.journal_editions.find(e => e.id===d.head_id);
        let eligible=false;
        if (head) {
          const payload = head.payload as {versions:z.infer<typeof GenerationVersionsSchema>};
          // SAVEPOINT keeps a rejected authority assertion from aborting the authority transaction.
          await authority.query('SAVEPOINT journal_restore_authorization');
          try { await assertSiteConfigVersion(authority,payload.versions.siteConfig); await assertKnowledgeActive(authority,payload.versions.knowledgeReferences); eligible=true; }
          catch (error) {
            await authority.query('ROLLBACK TO SAVEPOINT journal_restore_authorization');
            if (!['SITE_CONFIG_CHANGED','KNOWLEDGE_CHANGED'].includes((error as {code?:string}).code ?? '')) throw error;
          } finally { await authority.query('RELEASE SAVEPOINT journal_restore_authorization'); }
          if (eligible) restoredHeads++; else quarantinedHeads++;
        }
        // Historical job/evidence bindings remain; quarantined jobs are never a live generation target.
        await target.query('UPDATE journal_days SET latest_evidence_id=$3,head_id=$4 WHERE place_id=$1 AND local_date=$2',[d.place_id,d.local_date,d.latest_evidence_id,eligible ? d.head_id : null]);
      }
      // Preserve strictly monotonic fencing even after restoring attempts with larger old fences.
      await target.query("SELECT setval('journal_fence_seq',GREATEST((SELECT last_value FROM journal_fence_seq),(SELECT COALESCE(MAX(fence),0)+1 FROM journal_jobs),(SELECT COALESCE(MAX(fence),0)+1 FROM journal_attempts)),true)");
      await target.query("SELECT setval('journal_runtime_turn_seq',GREATEST((SELECT last_value FROM journal_runtime_turn_seq),(SELECT COALESCE(MAX(last_turn),0)+1 FROM journal_runtime_queue)),true)");
      return {restoredHeads,quarantinedHeads,restoredJobs:data.journal_jobs.length,status:'quarantined' as const};
    });
    await authority.query('COMMIT'); return result;
  } catch (error) { await authority.query('ROLLBACK'); throw error; }
  finally { authority.release(); }
}
