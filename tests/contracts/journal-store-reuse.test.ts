import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
import { seedJournalSiteConfig } from '../fixtures/journal-generation/site-config';
vi.mock('server-only',()=>({}));
import {Pool} from 'pg';
import {randomUUID} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import {z} from 'zod';
import {createJournalStore,digest,type ComputationInputs,type RetainGeneration} from '../../src/server/journal/store';
import {decodeArtifact,encodeArtifact,insertArtifact,materializeEvidence,type EvidenceRecord} from '../../src/server/journal/store/artifacts';
import {exportJournalBackup,restoreJournalBackup,type JournalBackup} from '../../src/server/journal/store/recovery';
import {journalComputationInputs} from '../../src/server/journal/generation/persistence';
import {createWeatherValidation} from '../../src/server/source-loader/validation';
import {weatherEvidenceId} from '../../src/server/cache/evidence-key';
import {generationFixture} from '../fixtures/journal-generation/synthetic';

const testUrl=process.env.HIKARI_TEST_DATABASE_URL,database=testUrl?describe:describe.skip;
const schemas:string[]=[];
const initial=Date.parse('2026-11-16T16:00:00Z');
let clock=initial,counter=895000000,admin:Pool,pool:Pool;
const now=()=>new Date(clock);
const bodySchema=z.strictObject({headline:z.string()});
const analysisSchema=z.strictObject({assessedAt:z.iso.datetime(),inputHash:z.string(),note:z.string()});
const projectionSchema=z.strictObject({asOf:z.iso.datetime(),hour:z.number(),risk:z.string()});
const makeStore=(p:Pool)=>createJournalStore({pool:p,now,bodySchema,analysisSchema,projectionSchema});
let store:ReturnType<typeof makeStore>;
async function isolated() {
  const schema=`journal_reuse_test_${randomUUID().replaceAll('-','')}`;schemas.push(schema);await admin.query(`CREATE SCHEMA ${schema}`);
  const p=new Pool({connectionString:testUrl,options:`-c search_path=${schema}`,max:12});
  const directory=new URL('../../src/server/workspace/migrations/',import.meta.url);
  for(const file of (await readdir(directory)).filter(f=>/^\d+_[\w-]+\.sql$/.test(f)).sort())await p.query(await readFile(new URL(file,directory),'utf8'));
  return p;
}
async function claim(kind:'check'|'generate',leaseMs=60000) {const lease=await store.claim({kind,leaseMs});expect(lease).not.toBeNull();return lease!;}
function projection(hour:number) {return {asOf:now().toISOString(),hour,risk:hour%2?'clear':'unknown'};}
async function setup(note='reuse storage fixture',inputsPatch?:Partial<ComputationInputs>) {
  const input=generationFixture('explicit reuse fixture');input.evidence.target.locationId=`geonames:${++counter}`;
  for(const series of input.evidence.series)series.fetchedAt=series.checkedAt=now().toISOString();
  input.evidence.id=weatherEvidenceId(input.evidence);input.now=now().toISOString();
  const key={placeId:input.evidence.target.locationId,localDate:input.evidence.target.localDate};
  const computationInputs={...journalComputationInputs(input,[]),...inputsPatch};
  const generation={evidence:input.evidence.schemaVersion,models:computationInputs.models,parameters:{photography:computationInputs.parameters.photography.parameterVersion,sunset:computationInputs.parameters.sunset.parameterVersion},fusion:computationInputs.parameters.fusion.version,knowledge:'fixture',prompt:computationInputs.promptVersion,siteConfig:1,knowledgeReferences:computationInputs.knowledgeReferences};
  const analysis={assessedAt:now().toISOString(),inputHash:digest(input.evidence),note};
  await store.visit(input.evidence.target);await store.enqueueCheck(key,0);const lease=await claim('check');
  const verification=createWeatherValidation(input.evidence,clock,[]);
  const saved=await store.completeCheck(lease,{weather:input.evidence,analysis,projection:projection(0),generation,reuseContext:{computationInputs,verification}});
  const read=await store.read(key);if(read.status!=='available')throw Error('Unavailable fixture');
  const retainGeneration:RetainGeneration={generationVersion:read.generation.version,targetIdentity:read.generation.identity!,evidenceId:read.generation.evidenceId!,versions:read.generation.versions!};
  return {input,key,analysis,computationInputs,saved,retainGeneration};
}
async function next(f:Awaited<ReturnType<typeof setup>>,hour=1) {
  clock=initial+hour*3600000;await store.enqueueCheck(f.key,hour);const lease=await claim('check');
  const weather=structuredClone(f.input.evidence);for(const series of weather.series)series.checkedAt=now().toISOString();
  const read=await store.read(f.key);if(read.status!=='available')throw Error();
  return {lease,input:{expectedLatest:{evidenceId:read.latest!.evidenceId,checkSequence:read.latest!.checkSequence},evidenceId:f.saved.evidenceId,weather,projection:projection(hour),computationInputs:f.computationInputs,verification:createWeatherValidation(weather,clock,[]),retainGeneration:f.retainGeneration}};
}
async function unchanged(f:Awaited<ReturnType<typeof setup>>) {const read=await store.read(f.key);expect(read.status==='available'&&read.latest?.checkSequence).toBe(1);}
function rehash(b:JournalBackup) {const {checksum,...body}=b;void checksum;b.checksum=digest(body);return b;}

describe('journal artifact codec integrity without database',()=>{
  it('validates canonical JSON, gzip, length, digest and codec and has no lossy roundtrip',async()=>{
    const value={z:[null,1,'中文'],a:{n:4}},object=await encodeArtifact('analysis',value);
    expect(await decodeArtifact(object,'analysis')).toEqual(value);
    for(const bad of [{...object,kind:'weather' as const},{...object,codec:'unknown'},{...object,digest:'0'.repeat(64)},{...object,uncompressed_length:Number(object.uncompressed_length)+1},{...object,uncompressed_length:1},{...object,compressed_length:1},{...object,compressed:Buffer.from('broken')},
      {...object,compressed:gzipSync(JSON.stringify(value)),compressed_length:gzipSync(JSON.stringify(value)).length}])
      await expect(decodeArtifact(bad,'analysis')).rejects.toMatchObject({code:'INVALID_PUBLIC_PAYLOAD'});
    const malformed=Buffer.concat([Buffer.from('{"a":"'),Buffer.from([0x80]),Buffer.from('"}')]),bytes=gzipSync(malformed);
    await expect(decodeArtifact({...object,compressed:bytes,compressed_length:bytes.length,uncompressed_length:malformed.length,digest:digest({a:'�'})},'analysis')).rejects.toMatchObject({code:'INVALID_PUBLIC_PAYLOAD'});
  });
});
database('journal object reuse and independent hourly receipts in isolated PostgreSQL',()=>{
  beforeAll(async()=>{
    if(!testUrl||process.env.HIKARI_DATABASE_URL!==testUrl||!/test/i.test(new URL(testUrl).pathname))throw Error('Explicit isolated database required');
    admin=new Pool({connectionString:testUrl});pool=await isolated();store=makeStore(pool);
    console.log(`T07C PostgreSQL ${(await pool.query('SHOW server_version')).rows[0].server_version}; Node ${process.version}; isolated schemas`);
  });
  beforeEach(async()=>{
    clock=initial;
    await pool.query("UPDATE journal_jobs SET status='superseded',lease_token=NULL,lease_expires_at=NULL WHERE status NOT IN ('completed','published','superseded')");
    await seedJournalSiteConfig(pool);
  });
  afterAll(async()=>{await pool?.end();for(const schema of schemas)await admin?.query(`DROP SCHEMA ${schema} CASCADE`);await admin?.end();});
  it('keeps large objects and original model hashes unchanged for 24 checks while projections and real receipts grow',async()=>{
    const f=await setup('storage fixture '.repeat(300000)),original=await store.getEvidence(f.saved.evidenceId);
    const lease=await claim('generate',24*3600000);await store.transition(lease,'generating');
    const candidate=await store.saveCandidate(lease,{headline:'fixture'},{generatedAt:now().toISOString(),runs:[]});
    const counts=async()=>(await pool.query('SELECT count(*)::int AS objects,sum(compressed_length)::int AS compressed_bytes,sum(uncompressed_length)::int AS raw_bytes FROM journal_artifact_objects WHERE digest IN (SELECT weather_object_digest FROM journal_evidence WHERE id=$1 UNION SELECT analysis_object_digest FROM journal_evidence WHERE id=$1)',[f.saved.evidenceId])).rows[0];
    const before=await counts();
    for(let hour=1;hour<24;hour++) {
      const n=await next(f,hour);n.input.weather.series[0].fetchedAt=now().toISOString();n.input.verification=createWeatherValidation(n.input.weather,clock,[]);
      expect((await store.completeReusedCheck(n.lease,n.input)).evidenceId).toBe(f.saved.evidenceId);
      const check=await store.getCompletedCheck(f.key,hour+1);
      expect(check?.weather).toEqual(n.input.weather);expect(check?.verification).toEqual(n.input.verification);
      expect((await store.read(f.key))).toMatchObject({latest:{checkSequence:hour+1,projection:projection(hour)},generation:{evidenceId:f.saved.evidenceId}});
    }
    expect(await counts()).toEqual(before);expect(await store.getEvidence(f.saved.evidenceId)).toEqual(original);
    expect((await pool.query('SELECT count(*)::int AS n FROM journal_evidence WHERE place_id=$1',[f.key.placeId])).rows[0].n).toBe(1);
    const growth=(await pool.query('SELECT count(*)::int AS checks,sum(pg_column_size(projection))::int AS projection_bytes,sum(pg_column_size(verification))::int AS receipt_bytes FROM journal_checks WHERE place_id=$1',[f.key.placeId])).rows[0];
    expect(growth.checks).toBe(24);expect(growth.receipt_bytes).toBeGreaterThan(0);
    console.log('T07C 24-check measured fixture storage',JSON.stringify({before,after:await counts(),...growth}));
    await store.transition(lease,'validating');await store.validateCandidate(lease,{passed:true,version:'fixture-v1'});
    const edition=await store.publish(lease,{operationId:randomUUID(),expectedDigest:candidate.digest});
    expect(edition.contentGeneratedAt).toBe(new Date(initial).toISOString());expect(edition.weatherCheckedAt).toBe(now().toISOString());
  });
  it('deduplicates equal canonical content across different valid gzip representations',async()=>{
    const value={fixture:'alternate gzip '.repeat(2000)},object=await encodeArtifact('analysis',value);
    const raw=Buffer.from((await import('../../src/server/journal/store/contracts')).canonical(value));
    const alternate=gzipSync(raw,{level:1});expect(alternate.equals(object.compressed)).toBe(false);
    const destination=await isolated(),isolatedStore=makeStore(destination);
    try {await isolatedStore.transaction(async client=>{
      await client.query('INSERT INTO journal_artifact_objects(digest,kind,codec,compressed,compressed_length,uncompressed_length) VALUES($1,$2,$3,$4,$5,$6)',[object.digest,object.kind,object.codec,alternate,alternate.length,raw.length]);
      await insertArtifact(client,object);
    });
    const old=(await destination.query('SELECT * FROM journal_artifact_objects WHERE digest=$1',[object.digest])).rows[0];
    expect(old.compressed.equals(alternate)).toBe(true);expect(await decodeArtifact(old,'analysis')).toEqual(value);
    } finally {await destination.end();}
  });
  it('invalidates the same-evidence current generation when explicit retainGeneration is omitted',async()=>{
    const f=await setup(),n=await next(f);const {retainGeneration:omitted,...input}=n.input;void omitted;
    await store.completeReusedCheck(n.lease,input);
    expect(await store.read(f.key)).toMatchObject({generation:{evidenceId:null,identity:null},latest:{evidenceId:f.saved.evidenceId,checkSequence:2}});
    expect((await store.inspectJob(f.saved.generationJobId!))?.status).toBe('superseded');
  });
  it('rejects actual weather changes even if supplied IDs are unchanged',async()=>{
    const f=await setup(),n=await next(f);
    const mutations=[(w:typeof n.input.weather)=>{w.series[0].samples[0].value=37;},(w:typeof n.input.weather)=>{w.series[0].samples[0].state='missing';w.series[0].samples[0].value=null;w.series[0].samples[0].reasonCode='fixture';},
      (w:typeof n.input.weather)=>{w.series[0].issuedAt='2026-11-16T00:00:00Z';w.series[0].runIdentity='exact-run';},(w:typeof n.input.weather)=>{w.series[0].sourceId='changed';},(w:typeof n.input.weather)=>{w.samplingPlan.version='changed';},(w:typeof n.input.weather)=>{w.requestedRange.end='2026-11-17T22:00:00+08:00';}];
    for(const mutate of mutations) {const weather=structuredClone(n.input.weather);mutate(weather);
      const computationInputs={...n.input.computationInputs,weatherContentIdentity:weatherEvidenceId(weather)};
      await expect(store.completeReusedCheck(n.lease,{...n.input,weather,computationInputs,verification:createWeatherValidation(weather,clock,[])})).rejects.toMatchObject({code:'TARGET_CHANGED'});
      await unchanged(f);
    }
  });
  it('rejects full parameter, model, prompt, solar, goals and knowledge content changes under unchanged versions',async()=>{
    const f=await setup(),n=await next(f),c=n.input.computationInputs;
    const changes:ComputationInputs[]=[{...c,parameters:{...c.parameters,photography:{...c.parameters.photography,minimumMinutes:16}}},
      {...c,parameters:{...c.parameters,sunset:{...c.parameters.sunset,brightnessReference:.17}}},{...c,parameters:{...c.parameters,fusion:{...c.parameters.fusion,imageMaximumDelta:1.3}}},
      {...c,solar:{...c.solar,notes:['changed']}},{...c,goals:c.goals.slice(1)},{...c,models:{...c.models,sunset:'changed'}},{...c,promptVersion:'changed'},{...c,knowledgeContentDigest:'f'.repeat(64)}];
    for(const computationInputs of changes) {await expect(store.completeReusedCheck(n.lease,{...n.input,computationInputs})).rejects.toMatchObject({code:'TARGET_CHANGED'});await unchanged(f);}
    const partial={...c,parameters:{...c.parameters,photography:{parameterVersion:c.parameters.photography.parameterVersion}}};
    await expect(store.completeReusedCheck(n.lease,{...n.input,computationInputs:partial as ComputationInputs})).rejects.toMatchObject({code:'INVALID_PUBLIC_PAYLOAD'});
  });
  it('requires exact receipt clocks and source-loader schema including metadataValidations',async()=>{
    const f=await setup(),n=await next(f);
    const badClocks=structuredClone(n.input.verification);badClocks.observedSeriesClocks[0].checkedAt=new Date(initial).toISOString();
    const duplicate=structuredClone(n.input.verification);duplicate.observedSeriesClocks.push(duplicate.observedSeriesClocks[0]);
    const missing=structuredClone(n.input.verification);missing.observedSeriesClocks.pop();
    const {metadataValidations:omitted,...oldSchema}=n.input.verification;void omitted;
    for(const verification of [badClocks,duplicate,missing,oldSchema,{...n.input.verification,privateKey:'forbidden'}]) {
      await expect(store.completeReusedCheck(n.lease,{...n.input,verification:verification as typeof n.input.verification})).rejects.toMatchObject({code:'INVALID_PUBLIC_PAYLOAD'});
      await expect(store.completeCheck(n.lease,{weather:n.input.weather,analysis:f.analysis,projection:n.input.projection,
        generation:null,verification:verification as typeof n.input.verification})).rejects.toMatchObject({code:'INVALID_PUBLIC_PAYLOAD'});
    }
    await expect(store.completeCheck(n.lease,{weather:n.input.weather,analysis:f.analysis,projection:n.input.projection,
      generation:null,verification:badClocks,reuseContext:{verification:n.input.verification,computationInputs:f.computationInputs}}))
      .rejects.toMatchObject({code:'INVALID_PUBLIC_PAYLOAD'});
    await unchanged(f);await store.completeReusedCheck(n.lease,n.input);
  });
  it('enforces latest-check CAS, single completion, full retained target CAS and late leases',async()=>{
    const f=await setup(),n=await next(f);
    for(const expectedLatest of [{...n.input.expectedLatest,checkSequence:4},{...n.input.expectedLatest,evidenceId:'0'.repeat(64)}])
      await expect(store.completeReusedCheck(n.lease,{...n.input,expectedLatest})).rejects.toMatchObject({code:'TARGET_CHANGED'});
    for(const retainGeneration of [{...f.retainGeneration,generationVersion:2},{...f.retainGeneration,targetIdentity:'0'.repeat(64)},{...f.retainGeneration,versions:{...f.retainGeneration.versions,prompt:'changed'}}])
      await expect(store.completeReusedCheck(n.lease,{...n.input,retainGeneration})).rejects.toMatchObject({code:'TARGET_CHANGED'});
    await expect(store.completeReusedCheck({...n.lease,fence:n.lease.fence+1},n.input)).rejects.toMatchObject({code:'LEASE_LOST'});
    const results=await Promise.allSettled([store.completeReusedCheck(n.lease,n.input),store.completeReusedCheck(n.lease,n.input)]);
    expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
    expect(results.find(r=>r.status==='rejected')).toMatchObject({reason:{code:'LEASE_LOST'}});
    const later=await next(f,2);clock+=60001;
    await expect(store.completeReusedCheck(later.lease,later.input)).rejects.toMatchObject({code:'LEASE_LOST'});
  });
  it('rejects cross-place/day reuse and checks current configuration even without a retained target',async()=>{
    const f=await setup(),n=await next(f);
    for(const lease of [{...n.lease,placeId:'geonames:999999999'},{...n.lease,localDate:'2026-11-18'}])
      await expect(store.completeReusedCheck(lease,n.input)).rejects.toMatchObject({code:'TARGET_CHANGED'});
    await pool.query("UPDATE site_inference_configs SET version=2,enabled=false WHERE id='site'");
    const {retainGeneration:omitted,...input}=n.input;void omitted;
    await expect(store.completeReusedCheck(n.lease,input)).rejects.toMatchObject({code:'SITE_CONFIG_CHANGED'});await unchanged(f);
  });
  it('rechecks expiry after authority guards and rolls back every new check field',async()=>{
    const f=await setup(),n=await next(f),original=store.options.now;let reads=0;
    store.options.now=()=>new Date(clock+(reads++>=1?61000:0));
    try {await expect(store.completeReusedCheck(n.lease,n.input)).rejects.toMatchObject({code:'LEASE_LOST'});} finally {store.options.now=original;}
    await unchanged(f);
    expect((await pool.query('SELECT checked_at,evidence_id,projection,verification,verification_digest FROM journal_checks WHERE place_id=$1 AND sequence=2',[f.key.placeId])).rows[0]).toEqual({checked_at:null,evidence_id:null,projection:null,verification:null,verification_digest:null});
    await store.completeReusedCheck(n.lease,n.input);
  });
  it('refuses withdrawn knowledge and a concurrent replacement generation target',async()=>{
    const source=`reuse-knowledge-${randomUUID()}`;
    await pool.query('INSERT INTO knowledge_sources(id,current_version) VALUES($1,1)',[source]);
    await pool.query("INSERT INTO knowledge_versions(source_id,version,metadata) VALUES($1,1,'{}')",[source]);
    await pool.query("INSERT INTO knowledge_chunks(source_id,version,id,data) VALUES($1,1,'chunk','{}')",[source]);
    const f=await setup('knowledge fixture',{knowledgeReferences:[{sourceId:source,version:1,chunkId:'chunk'}]}),n=await next(f);
    await pool.query('UPDATE knowledge_sources SET active=false WHERE id=$1',[source]);
    await expect(store.completeReusedCheck(n.lease,n.input)).rejects.toMatchObject({code:'KNOWLEDGE_CHANGED'});await unchanged(f);
    await pool.query('UPDATE knowledge_sources SET active=true WHERE id=$1',[source]);
    await store.requireGeneration(f.key,{evidenceId:f.saved.evidenceId,versions:{...f.retainGeneration.versions,prompt:'replacement'}});
    await expect(store.completeReusedCheck(n.lease,n.input)).rejects.toMatchObject({code:'TARGET_CHANGED'});await unchanged(f);
  });
  it('reads unchanged old inline evidence but refuses explicit reuse without original computation inputs',async()=>{
    const f=await setup(),original=(await store.getEvidence(f.saved.evidenceId))!;
    const row=(await pool.query("SELECT *,to_char(local_date,'YYYY-MM-DD') AS local_date FROM journal_evidence WHERE id=$1",[f.saved.evidenceId])).rows[0];
    const legacy={...row,weather:original.weather,analysis:original.analysis,storage_format:'inline-v1',weather_object_digest:null,analysis_object_digest:null,analysis_codec:null} as EvidenceRecord;
    expect(await materializeEvidence(legacy,store.options,async()=>undefined)).toEqual(original);
    // A true old inline row imported through the strict v3 format has no computation context.
    const b=await exportJournalBackup(store),tables=structuredClone(b.tables);delete (tables as Partial<typeof tables>).journal_artifact_objects;for(const name of ['journal_runtime_queue','journal_refresh_requests','journal_reuse_audits'] as const)delete (tables as Partial<typeof tables>)[name];
    for(const e of tables.journal_evidence) {const logical=(await store.getEvidence(e.id as string))!;e.weather=logical.weather;e.analysis=logical.analysis;for(const k of ['storage_format','weather_object_digest','analysis_object_digest','analysis_codec','computation_inputs','computation_identity'])delete e[k];}
    for(const attempt of tables.journal_attempts)delete attempt.diagnostics;
    for(const c of tables.journal_checks)for(const k of ['projection','computation_identity','verification','verification_digest','check_revision','recheck_of_sequence','recheck_event','recheck_reason'])delete c[k];
    const oldBody={schemaVersion:'journal-backup-v3' as const,createdAt:b.createdAt,tables},destination=await isolated();
    try {const restored=makeStore(destination);await restoreJournalBackup(restored,{...oldBody,checksum:digest(oldBody)},{authority:pool,isolatedTarget:true});
      expect(await restored.getEvidence(f.saved.evidenceId)).toEqual(original);
      // Identical old callers remain compatible and never manufacture orphan objects.
      clock+=3600000;await restored.enqueueCheck(f.key,1);const oldLease=(await restored.claim({kind:'check',leaseMs:60000}))!;
      await restored.completeCheck(oldLease,{weather:original.weather,analysis:original.analysis,projection:original.projection,generation:null});
      expect((await destination.query('SELECT 1 FROM journal_artifact_objects')).rowCount).toBe(0);
      clock+=3600000;await restored.enqueueCheck(f.key,2);const lease=(await restored.claim({kind:'check',leaseMs:60000}))!;
      await expect(restored.completeReusedCheck(lease,{evidenceId:f.saved.evidenceId,expectedLatest:{evidenceId:f.saved.evidenceId,checkSequence:2},weather:f.input.evidence,projection:projection(2),computationInputs:f.computationInputs,verification:createWeatherValidation(f.input.evidence,clock,[])})).rejects.toMatchObject({code:'TARGET_CHANGED'});
    } finally {await destination.end();}
  });
  it('validates object and check relationships after an attacker recomputes the outer v4 checksum',async()=>{
    const f=await setup(),n=await next(f);await store.completeReusedCheck(n.lease,n.input);
    const backup=await exportJournalBackup(store),destination=await isolated(),restored=makeStore(destination);
    const orphan=await encodeArtifact('weather',{unreferenced:'schema bypass fixture'}),orphanRow={...orphan,compressed:{encoding:'base64',data:orphan.compressed.toString('base64'),length:orphan.compressed.length}};
    const evidence=(b:JournalBackup)=>b.tables.journal_evidence.find(e=>e.id===f.saved.evidenceId)!;
    const check=(b:JournalBackup)=>b.tables.journal_checks.find(c=>c.place_id===f.key.placeId&&Number(c.sequence)===2)!;
    const object=(b:JournalBackup)=>b.tables.journal_artifact_objects.find(o=>o.digest===evidence(b).weather_object_digest)!;
    const mutations=[(b:JournalBackup)=>{b.tables.journal_artifact_objects.push(orphanRow);},(b:JournalBackup)=>{b.tables.journal_artifact_objects=b.tables.journal_artifact_objects.filter(o=>o.digest!==evidence(b).weather_object_digest);},
      (b:JournalBackup)=>{object(b).codec='unknown';},(b:JournalBackup)=>{object(b).uncompressed_length=1;},(b:JournalBackup)=>{(object(b).compressed as {data:string}).data='AAAA';},
      (b:JournalBackup)=>{evidence(b).analysis_codec='unknown';},(b:JournalBackup)=>{evidence(b).analysis_object_digest=evidence(b).weather_object_digest;},
      (b:JournalBackup)=>{evidence(b).computation_identity='0'.repeat(64);},(b:JournalBackup)=>{(check(b).projection as {hour:number}).hour=19;},
      (b:JournalBackup)=>{check(b).verification_digest='0'.repeat(64);},(b:JournalBackup)=>{(check(b).verification as {observedSeriesClocks:unknown[]}).observedSeriesClocks=[];},
      (b:JournalBackup)=>{check(b).checked_at='2026-11-17T05:00:00Z';b.tables.journal_days.find(d=>d.place_id===f.key.placeId)!.weather_checked_at=check(b).checked_at;},(b:JournalBackup)=>{check(b).sequence=8;},(b:JournalBackup)=>{check(b).evidence_id='0'.repeat(64);},(b:JournalBackup)=>{b.tables.journal_days.find(d=>d.place_id===f.key.placeId)!.latest_check_sequence=1;}];
    try {
      for(const mutate of mutations) {const bad=structuredClone(backup);mutate(bad);await expect(restoreJournalBackup(restored,rehash(bad),{authority:pool,isolatedTarget:true})).rejects.toMatchObject({code:'RESTORE_INVALID'});expect((await destination.query('SELECT 1 FROM journal_places')).rowCount).toBe(0);}
      await restoreJournalBackup(restored,backup,{authority:pool,isolatedTarget:true});
      expect(await restored.getEvidence(f.saved.evidenceId)).toEqual(await store.getEvidence(f.saved.evidenceId));
      expect(await restored.getCompletedCheck(f.key,2)).toEqual(await store.getCompletedCheck(f.key,2));
      expect(await restored.read(f.key)).toMatchObject({latest:{checkSequence:2,projection:n.input.projection},generation:{evidenceId:null,identity:null}});
      expect((await destination.query("SELECT 1 FROM journal_jobs WHERE status<>'superseded' OR lease_token IS NOT NULL OR lease_expires_at IS NOT NULL")).rowCount).toBe(0);
      expect(await restored.claim({kind:'generate',leaseMs:60000})).toBeNull();
    } finally {await destination.end();}
  });
});
