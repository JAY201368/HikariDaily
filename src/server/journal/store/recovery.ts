import 'server-only';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { WeatherEvidenceSchema } from '../../../domain/schemas/evidence';
import { weatherEvidenceId } from '../../cache/evidence-key';
import { SourceTargetSchema, InstantSchema } from '../../../domain/schemas/primitives';
import { assertSiteConfigVersion } from '../model/config';
import { assertKnowledgeActive } from '../../workspace/knowledge';
import { GenerationVersionsSchema, RunMetadataSchema, digest, candidateDigest, generationAnalysisDigest, fail, parsePublic } from './contracts';
import type { JournalStore } from './index';
import { materializeEvidence, decodeArtifact, type ArtifactObject, type EvidenceRecord } from './artifacts';
import { ComputationInputsSchema, WeatherValidationSchema, reconstructVerifiedWeather, checkVerificationDigest } from './reuse';

// Fixed journal-only allowlist: no pg_restore of accounts, site config, knowledge or whole application DB.
const columns = {
  journal_places: ['id','target','pinned','last_visited_at','active_until'],
  journal_days: ['place_id','local_date','check_sequence','latest_check_sequence','latest_evidence_id','generation_evidence_id','generation_version','desired_identity','head_id','weather_checked_at'],
  journal_artifact_objects: ['digest','kind','codec','compressed','compressed_length','uncompressed_length'],
  journal_evidence: ['id','place_id','local_date','source_identity','weather','analysis','projection','captured_at','storage_format','weather_object_digest','analysis_object_digest','analysis_codec','computation_inputs','computation_identity'],
  journal_checks: ['id','place_id','local_date','check_hour','sequence','checked_at','evidence_id','projection','computation_identity','verification','verification_digest'],
  journal_jobs: ['id','place_id','local_date','kind','dedupe_key','target_identity','check_id','generation_version','evidence_id','versions','status','attempt','retry_cycle','fence','lease_token','lease_expires_at','available_at','created_at','updated_at','failure'],
  journal_attempts: ['job_id','attempt','retry_cycle','fence','started_at','finished_at','outcome','failure'],
  journal_candidates: ['job_id','fence','digest','payload','content_generated_at','saved_at','validation','validation_version','validated_at','generation_analysis_digest'],
  journal_generation_analysis: ['digest','job_id','fence','evidence_id','candidate_digest','payload','saved_at'],
  journal_editions: ['id','place_id','local_date','edition','job_id','operation_id','generation_version','identity','evidence_id','digest','payload','content_generated_at','weather_checked_at','published_at','validation_version','validated_at','generation_analysis_digest'],
} as const;
type Table = keyof typeof columns;
type Tables = Record<Table,Record<string,unknown>[]>;
export type JournalBackup = {schemaVersion:'journal-backup-v4';createdAt:string;tables:Tables;checksum:string};
type LegacyTables = Omit<Tables,'journal_artifact_objects'>;
export type JournalBackupV3 = {schemaVersion:'journal-backup-v3';createdAt:string;tables:LegacyTables;checksum:string};
export type JournalBackupV2 = {schemaVersion:'journal-backup-v2';createdAt:string;tables:LegacyTables;checksum:string};
export type JournalBackupV1 = {schemaVersion:'journal-backup-v1';createdAt:string;tables:Omit<LegacyTables,'journal_generation_analysis'>;checksum:string};
export type AnyJournalBackup = JournalBackup | JournalBackupV3 | JournalBackupV2 | JournalBackupV1;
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
      if (table === 'journal_artifact_objects') for (const row of data[table]) {
        const bytes=Buffer.from((row.compressed as string).slice(2),'hex');
        row.compressed={encoding:'base64',data:bytes.toString('base64'),length:bytes.length};
      }
    }
    const body = {schemaVersion:'journal-backup-v4' as const,createdAt:store.instant().toISOString(),tables:data};
    return {...body,checksum:digest(body)};
  });
}
async function validateBackup<B,A,P,G>(store: JournalStore<B,A,P,G>, input: AnyJournalBackup): Promise<JournalBackup> {
  const legacy = input.schemaVersion === 'journal-backup-v1';
  const v4 = input.schemaVersion === 'journal-backup-v4';
  const sourceTables = tables.filter(t => (v4 || t !== 'journal_artifact_objects') && (!legacy || t !== 'journal_generation_analysis'));
  const shape = z.strictObject({schemaVersion:z.enum(['journal-backup-v1','journal-backup-v2','journal-backup-v3','journal-backup-v4']),createdAt:InstantSchema,tables:z.strictObject(Object.fromEntries(sourceTables.map(t => [t,z.array(z.record(z.string(),z.unknown()))]))),checksum:z.string().regex(/^[a-f0-9]{64}$/)});
  parsePublic(shape,input);
  const {checksum,...body} = input;
  if (digest(body)!==checksum) fail('RESTORE_INVALID');
  for (const table of sourceTables) for (const row of (input.tables as Tables)[table]) {
    const expected: readonly string[] = columns[table].filter(c => (!legacy || c !== 'generation_analysis_digest') && (['journal-backup-v3','journal-backup-v4'].includes(input.schemaVersion) || c !== 'generation_evidence_id') && (v4 || !(table === 'journal_evidence' && newEvidenceColumns.includes(c) || table === 'journal_checks' && newCheckColumns.includes(c))));
    if (Object.keys(row).length!==expected.length || Object.keys(row).some(k => !expected.includes(k))) fail('RESTORE_INVALID');
  }
  const data: Tables = structuredClone({...input.tables,journal_generation_analysis:legacy ? [] : (input as JournalBackup).tables.journal_generation_analysis,journal_artifact_objects:v4 ? (input as JournalBackup).tables.journal_artifact_objects : []});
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
  for (const row of [...data.journal_candidates,...data.journal_editions]) {
    const payload = parsePublic(z.strictObject({schemaVersion:z.literal('journal-public-v1'),versions:GenerationVersionsSchema,body:store.options.bodySchema,runs:z.array(RunMetadataSchema)}),row.payload);
    const generatedAt=parsePublic(InstantSchema,row.content_generated_at), analysisDigest=parsePublic(z.string().regex(/^[a-f0-9]{64}$/).nullable(),row.generation_analysis_digest);
    const job=jobs.get(row.job_id);
    if (!job || job.kind!=='generate' || digest(payload.versions)!==digest(job.versions) || candidateDigest(payload,new Date(generatedAt).toISOString(),analysisDigest)!==row.digest) fail('RESTORE_INVALID');
    if (analysisDigest && !artifacts.has(analysisDigest)) fail('RESTORE_INVALID');
  }
  for (const row of data.journal_candidates) {
    if (!data.journal_attempts.some(a=>a.job_id===row.job_id && String(a.fence)===String(row.fence))) fail('RESTORE_INVALID');
    const a=row.generation_analysis_digest ? artifacts.get(row.generation_analysis_digest) : null;
    if (a && (a.job_id!==row.job_id || String(a.fence)!==String(row.fence) || a.candidate_digest!==row.digest)) fail('RESTORE_INVALID');
  }
  for (const row of data.journal_generation_analysis) {
    if (!store.options.generationAnalysisSchema) fail('RESTORE_INVALID');
    const analysis=parsePublic(store.options.generationAnalysisSchema!,row.payload), job=jobs.get(row.job_id), c=candidates.get(`${row.job_id}:${row.fence}`), fence=Number(row.fence);
    if (!Number.isSafeInteger(fence) || fence<=0 || !job || job.kind!=='generate' || job.evidence_id!==row.evidence_id || !data.journal_attempts.some(a=>a.job_id===row.job_id && String(a.fence)===String(row.fence)) || generationAnalysisDigest(row.job_id as string,fence,row.evidence_id as string,analysis)!==row.digest) fail('RESTORE_INVALID');
    if (row.candidate_digest===null ? !!c : !c || c.generation_analysis_digest!==row.digest || c.digest!==row.candidate_digest) fail('RESTORE_INVALID');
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
  const contentIdentity = (weather: unknown) => { const {id: _id,...content}=parsePublic(WeatherEvidenceSchema,weather); return weatherEvidenceId(content); };
  // v1/v2 used latest evidence as the target. Match the 022 upgrade exactly, without reviving jobs.
  if (!['journal-backup-v3','journal-backup-v4'].includes(input.schemaVersion)) for (const row of data.journal_days) {
    const target=data.journal_jobs.find(j=>sameDay(row,j) && j.kind==='generate' && String(j.generation_version)===String(row.generation_version) && j.target_identity===row.desired_identity && j.evidence_id===row.latest_evidence_id);
    row.generation_evidence_id=target?.evidence_id ?? null;
    if (!target) row.desired_identity=null;
  }
  const completedKeys=new Set<string>();
  for (const row of data.journal_checks) {
    const e=row.evidence_id ? evidence.get(row.evidence_id) : null;
    const sequence=Number(row.sequence),hour=Number(row.check_hour);
    const key=`${row.place_id}:${row.local_date}:${sequence}`;
    if (!Number.isSafeInteger(sequence) || sequence !== hour+1 || hour < 0 || hour > 23 || completedKeys.has(key)) fail('RESTORE_INVALID');
    completedKeys.add(key);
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
        if (!e || !row.projection || row.computation_identity !== e.computation_identity || !row.computation_identity) fail('RESTORE_INVALID');
        const verification=parsePublic(WeatherValidationSchema,row.verification);
        reconstructVerifiedWeather(logicalEvidence.get(e!.id as string)!.weather,verification);
        if (checkVerificationDigest({checkId:row.id as string,placeId:row.place_id as string,localDate:row.local_date as string,checkSequence:sequence,weatherCheckedAt:new Date(row.checked_at as string).toISOString(),evidenceId:row.evidence_id as string,projection:row.projection,computationIdentity:row.computation_identity as string,verification}) !== row.verification_digest) fail('RESTORE_INVALID');
      } catch { fail('RESTORE_INVALID'); }
    }
    const checkJobs=data.journal_jobs.filter(j=>j.check_id===row.id);
    if (checkJobs.length !== 1 || checkJobs[0].kind !== 'check' || !sameDay(row,checkJobs[0]) || row.evidence_id && !['completed','superseded'].includes(checkJobs[0].status as string)) fail('RESTORE_INVALID');
  }
  for (const row of data.journal_days) {
    const e=row.latest_evidence_id ? evidence.get(row.latest_evidence_id) : null, head=row.head_id ? editions.get(row.head_id) : null;
    if ((row.latest_evidence_id && (!e || !sameDay(row,e))) || (row.head_id && (!head || !sameDay(row,head)))) fail('RESTORE_INVALID');
    if (e && !data.journal_checks.some(c=>sameDay(row,c) && String(c.sequence)===String(row.latest_check_sequence) && c.evidence_id===row.latest_evidence_id && c.checked_at===row.weather_checked_at)) fail('RESTORE_INVALID');
    const dayChecks=data.journal_checks.filter(c=>sameDay(row,c)), completed=dayChecks.filter(c=>c.evidence_id!==null);
    if (Number(row.check_sequence)!==Math.max(0,...dayChecks.map(c=>Number(c.sequence))) || Number(row.latest_check_sequence)!==Math.max(0,...completed.map(c=>Number(c.sequence))) ||
      (row.latest_evidence_id===null)!==(completed.length===0) || (row.latest_evidence_id===null)!==(row.weather_checked_at===null)) fail('RESTORE_INVALID');
    const generations=data.journal_jobs.filter(j=>sameDay(row,j) && j.kind==='generate').map(j=>Number(j.generation_version));
    if (generations.some(v=>!Number.isSafeInteger(v) || v<=0) || new Set(generations).size!==generations.length || Number(row.generation_version)!==Math.max(0,...generations)) fail('RESTORE_INVALID');
    if ((row.desired_identity === null) !== (row.generation_evidence_id === null)) fail('RESTORE_INVALID');
    if (row.generation_evidence_id) {
      const target=data.journal_jobs.find(j=>sameDay(row,j) && j.kind==='generate' && String(j.generation_version)===String(row.generation_version) && j.target_identity===row.desired_identity && j.evidence_id===row.generation_evidence_id);
      const original=evidence.get(row.generation_evidence_id);
      if (!target || !original || !e || !sameDay(row,original) || contentIdentity(logicalEvidence.get(e.id as string)!.weather)!==contentIdentity(logicalEvidence.get(original.id as string)!.weather)) fail('RESTORE_INVALID');
    }
  }
  for (const row of data.journal_evidence) {
    if (!data.journal_checks.some(c=>sameDay(row,c) && c.evidence_id===row.id && Date.parse(c.checked_at as string)===Date.parse(row.captured_at as string) &&
      digest(c.projection ?? row.projection)===digest(row.projection))) fail('RESTORE_INVALID');
  }
  return {schemaVersion:'journal-backup-v4',createdAt:input.createdAt,tables:data,checksum:input.checksum};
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
      return {restoredHeads,quarantinedHeads,restoredJobs:data.journal_jobs.length,status:'quarantined' as const};
    });
    await authority.query('COMMIT'); return result;
  } catch (error) { await authority.query('ROLLBACK'); throw error; }
  finally { authority.release(); }
}
