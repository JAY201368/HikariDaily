import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only',()=>({}));
import { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { z } from 'zod';
import { migrate } from '../../src/server/workspace/migrate';
import { closeDatabase } from '../../src/server/workspace/db';
import { createJournalStore, digest, candidateDigest, generationAnalysisDigest, type DayKey, type GenerationVersions, type Lease } from '../../src/server/journal/store';
import { exportJournalBackup, restoreJournalBackup, type JournalBackup, type JournalBackupV1 } from '../../src/server/journal/store/recovery';
import { nextRetry } from '../../src/server/journal/jobs/policy';
import type { WeatherEvidence } from '../../src/domain/schemas/evidence';

const bodySchema=z.strictObject({headline:z.string(),lead:z.string()});
const analysisSchema=z.strictObject({schemaVersion:z.literal('store-test-model-v1'),values:z.array(z.number()),note:z.string()});
const projectionSchema=z.strictObject({risk:z.enum(['unknown','rain','none']),phases:z.array(z.string()),asOf:z.iso.datetime()});
const body={headline:'雨后云隙',lead:'选择开阔的西侧天空。'};
const analysis={schemaVersion:'store-test-model-v1' as const,values:[1,2],note:'Explicit storage fixture'};
const generationAnalysisSchema=z.strictObject({schemaVersion:z.literal('audit-fixture-v1'),summary:z.string(),reasons:z.array(z.string())});
const generationAnalysis={schemaVersion:'audit-fixture-v1' as const,summary:'保存同一证据的融合理由',reasons:['云隙与剩余时段']};
const localDate='2026-11-17';
const initial=Date.parse('2026-11-17T02:00:00Z');
let clock=initial, placeCounter=880000000;
const now=()=>new Date(clock);
const key=(placeId:string,date=localDate):DayKey=>({placeId,localDate:date});
const target=(placeId:string,date=localDate)=>({locationId:placeId,localDate:date,latitude:28.68,longitude:115.86});
const weather=(placeId:string,id='fixture-weather-v1',date=localDate):WeatherEvidence=>({
  schemaVersion:'weather-evidence-v1',id,target:target(placeId,date),requestedRange:{start:`${date}T00:00:00+08:00`,end:`${date}T23:59:59+08:00`},
  samplingPlan:{id:'fixture',version:'v1',points:[{id:'observer',latitude:28.68,longitude:115.86}],pressureLevelsHpa:[]},
  actualCoverage:[],series:[],comparisons:[],failures:[],
});
const versions=(extra:Partial<GenerationVersions>={}):GenerationVersions=>({evidence:'weather-evidence-v1',models:{light:'v1',sunset:'v1'},parameters:{sunset:'p1'},fusion:'f1',knowledge:'k1',prompt:'p1',siteConfig:1,knowledgeReferences:[],...extra});
const testUrl=process.env.HIKARI_TEST_DATABASE_URL;
const database=testUrl?describe:describe.skip;
const schemas:string[]=[];
let admin:Pool,pool:Pool;
let store:ReturnType<typeof makeStore>;
const makeStore=(p:Pool|null)=>createJournalStore({pool:p,now,bodySchema,analysisSchema,projectionSchema});
const makeAuditStore=(p:Pool)=>createJournalStore({pool:p,now,bodySchema,analysisSchema,projectionSchema,generationAnalysisSchema});
async function auditReady(id:string) {
  await checked(id);const s=makeAuditStore(pool),lease=await claim('generate',s);await s.transition(lease,'generating');
  const candidate=await s.saveCandidate(lease,body,{generatedAt:now().toISOString(),runs:[]},generationAnalysis);
  await s.transition(lease,'validating');const validated=await s.validateCandidate(lease,{passed:true,version:'audit-validator-v1'});
  expect(validated.generationAnalysisDigest).toBe(candidate.generationAnalysisDigest);
  return {s,lease,candidate,operation:{operationId:randomUUID(),expectedDigest:candidate.digest}};
}
const migrationDirectory=new URL('../../src/server/workspace/migrations/',import.meta.url);
async function applyMigrations(p:Pool,through='999') {
  const client=await p.connect();
  try {
    await client.query('BEGIN');
    await client.query('CREATE TABLE IF NOT EXISTS workspace_migrations(version text PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
    for (const file of (await readdir(migrationDirectory)).filter(f=>/^\d+_[\w-]+\.sql$/.test(f)&&f.slice(0,3)<=through).sort()) {
      if ((await client.query('SELECT 1 FROM workspace_migrations WHERE version=$1',[file])).rowCount) continue;
      await client.query(await readFile(new URL(file,migrationDirectory),'utf8'));
      await client.query('INSERT INTO workspace_migrations(version) VALUES($1)',[file]);
    }
    await client.query('COMMIT');
  } catch(error) { await client.query('ROLLBACK');throw error; }
  finally { client.release(); }
}
async function isolatedPool() {
  const name=`journal_test_${randomUUID().replaceAll('-','')}`;schemas.push(name);
  await admin.query(`CREATE SCHEMA ${name}`);
  return new Pool({connectionString:testUrl,options:`-c search_path=${name}`,max:12});
}
async function place() {const id=`geonames:${++placeCounter}`;await store.visit(target(id));return id;}
async function claim(kind:'check'|'generate',s=store):Promise<Lease> {const lease=await s.claim({kind,leaseMs:60_000});expect(lease).not.toBeNull();return lease!;}
async function checked(id:string,hour=10,gen:GenerationVersions|null=versions(),evidence=weather(id),a=analysis) {
  const scheduled=await store.enqueueCheck(key(id,evidence.target.localDate),hour), lease=await claim('check');
  expect(lease.jobId).toBe(scheduled.jobId);
  const result=await store.completeCheck(lease,{weather:evidence,analysis:a,projection:{risk:'unknown',phases:['day'],asOf:now().toISOString()},generation:gen});
  return {...result,lease};
}
async function ready(id:string,gen=versions()) {
  await checked(id,10,gen);
  const lease=await claim('generate');await store.transition(lease,'generating');
  const candidate=await store.saveCandidate(lease,body,{generatedAt:now().toISOString(),runs:[]});
  await store.transition(lease,'validating');await store.validateCandidate(lease,{passed:true,version:'store-test-validator-v1'});
  return {lease,operation:{operationId:randomUUID(),expectedDigest:candidate.digest}};
}
async function head(id:string) {const read=await store.read(key(id));expect(read.status).toBe('available');if(read.status!=='available')throw Error();return read;}

// No application DB or credentials are printed by these tests.
database('journal storage isolated PostgreSQL concurrency and recovery',()=>{
  const ownerId=randomUUID(), deletedOwner=randomUUID();
  beforeAll(async()=>{
    if(!testUrl||process.env.HIKARI_DATABASE_URL!==testUrl||!/test/i.test(new URL(testUrl).pathname))throw Error('Explicit isolated test database required');
    admin=new Pool({connectionString:testUrl,max:4});pool=await isolatedPool();store=makeStore(pool);
    await applyMigrations(pool,'019');
    await pool.query('INSERT INTO accounts(id,username,password_hash) VALUES($1,$2,$3)',[ownerId,'preexisting-account','preserved-password-hash']);
    await pool.query('INSERT INTO planner_notebooks(owner_id,revision,document) VALUES($1,7,$2)',[ownerId,JSON.stringify({version:1,plans:[{title:'private-plan-sentinel'}],trash:[]})]);
    await pool.query("INSERT INTO account_deletions(owner_id,subject,identity_user_id,stage) VALUES($1,'deleted-subject','deleted-user','complete')",[deletedOwner]);
    await applyMigrations(pool);
    const version=(await pool.query('SHOW server_version')).rows[0].server_version;
    console.log(`Journal isolated PostgreSQL ${version}; Node ${process.version}; journal-only schema fixtures`);
  });
  beforeEach(async()=>{
    clock=initial;
    await pool.query("UPDATE journal_jobs SET status='superseded',lease_token=NULL,lease_expires_at=NULL WHERE status NOT IN ('completed','published','superseded')");
    await pool.query("UPDATE site_inference_configs SET version=1,enabled=true,provider='codex-subscription',model='gpt-6-luna',settings='{}',credential=NULL WHERE id='site'");
  });
  afterAll(async()=>{
    await pool?.end();await closeDatabase();
    for(const name of schemas)await admin?.query(`DROP SCHEMA ${name} CASCADE`);
    await admin?.end();
  });
  it('applies new and upgraded schemas repeatedly and preserves existing accounts, tombstones and plans',async()=>{
    await applyMigrations(pool);await applyMigrations(pool);
    expect((await pool.query('SELECT password_hash FROM accounts WHERE id=$1',[ownerId])).rows[0].password_hash).toBe('preserved-password-hash');
    expect((await pool.query('SELECT revision,document FROM planner_notebooks WHERE owner_id=$1',[ownerId])).rows[0]).toMatchObject({revision:7,document:{plans:[{title:'private-plan-sentinel'}]}});
    expect((await pool.query('SELECT stage FROM account_deletions WHERE owner_id=$1',[deletedOwner])).rows[0].stage).toBe('complete');
    const fresh=await isolatedPool();
    try{await applyMigrations(fresh);await applyMigrations(fresh);expect((await fresh.query('SELECT count(*)::int AS n FROM journal_jobs')).rows[0].n).toBe(0);}finally{await fresh.end();}
    // Exercise the real directory-discovery migrator too, on the explicit test DB only.
    await migrate();await migrate();
  });
  it('deduplicates concurrent visits/check scheduling/claims and keeps heartbeat exclusive',async()=>{
    const id=`geonames:${++placeCounter}`;
    const visits=await Promise.all(Array.from({length:12},()=>store.visit(target(id))));expect(new Set(visits.map(v=>v.activeUntil)).size).toBe(1);
    const checks=await Promise.all(Array.from({length:20},()=>store.enqueueCheck(key(id),10)));
    expect(checks.filter(c=>c.created)).toHaveLength(1);expect(new Set(checks.map(c=>c.jobId)).size).toBe(1);
    const claims=await Promise.all(Array.from({length:12},()=>store.claim({kind:'check',leaseMs:60000})));
    expect(claims.filter(Boolean)).toHaveLength(1);
    const lease=claims.find(Boolean)!;clock+=30000;
    expect((await store.heartbeat(lease,60000)).expiresAt).toBe(nowPlus(60000));
    await expect(store.heartbeat({...lease,token:randomUUID()},60000)).rejects.toMatchObject({code:'LEASE_LOST'});
  });
  it('renews real visits for 72 hours, never renews background reads, and pins independently',async()=>{
    const id=await place();const first=(await store.listActivePlaces()).find(p=>p.placeId===id)!;
    clock+=3600000;await store.listActivePlaces();expect((await store.listActivePlaces()).find(p=>p.placeId===id)?.activeUntil).toBe(first.activeUntil);
    const renewed=await store.visit(target(id));expect(renewed.activeUntil).toBe(nowPlus(72*3600000));
    clock-=2*3600000;expect((await store.visit(target(id))).activeUntil).toBe(renewed.activeUntil);
    clock=initial+80*3600000;expect((await store.listActivePlaces()).some(p=>p.placeId===id)).toBe(false);
    const pinned=`geonames:${++placeCounter}`;expect(await store.setPinned(target(pinned),true)).toMatchObject({lastVisitedAt:null,activeUntil:null});
    expect((await store.listActivePlaces()).some(p=>p.placeId===pinned)).toBe(true);
    await store.setPinned(target(pinned),false);expect((await store.listActivePlaces()).some(p=>p.placeId===pinned)).toBe(false);
    expect((await store.visit(target(id))).activeUntil).toBe(nowPlus(72*3600000));
  });
  it('uses explicit Shanghai dates across midnight without changing earlier day heads',async()=>{
    const id=await place();clock=Date.parse('2026-11-17T15:59:59Z');await store.enqueueCurrentCheck(id);
    clock+=1000;await store.enqueueCurrentCheck(id);
    const rows=(await pool.query("SELECT to_char(local_date,'YYYY-MM-DD') AS date,check_hour FROM journal_checks WHERE place_id=$1 ORDER BY local_date",[id])).rows;
    expect(rows).toEqual([{date:'2026-11-17',check_hour:23},{date:'2026-11-18',check_hour:0}]);
    const day1=await claim('check'),day2=await claim('check');expect(day1.localDate).toBe('2026-11-17');expect(day2.localDate).toBe('2026-11-18');
  });
  it('recovers a crashed check with a higher fence and refuses late heartbeat/completion',async()=>{
    const id=await place();await store.enqueueCheck(key(id),10);const old=await claim('check');clock+=60000;
    await expect(store.heartbeat(old,60000)).rejects.toMatchObject({code:'LEASE_LOST'});
    expect(await store.claim({kind:'check',leaseMs:60000})).toBeNull();clock+=60000;
    const recovered=await claim('check',makeStore(pool));expect(recovered.fence).toBeGreaterThan(old.fence);expect(recovered.attempt).toBe(2);
    await expect(store.completeCheck(old,{weather:weather(id),analysis,projection:{risk:'unknown',phases:[],asOf:now().toISOString()},generation:null})).rejects.toMatchObject({code:'LEASE_LOST'});
    expect((await pool.query('SELECT outcome FROM journal_attempts WHERE job_id=$1 ORDER BY attempt',[old.jobId])).rows).toEqual([{outcome:'lease_expired'},{outcome:null}]);
  });
  it('does not allow an older hourly check to replace a newer scheduled or completed context',async()=>{
    const id=await place();await store.enqueueCheck(key(id),10);const late=await claim('check');await store.enqueueCheck(key(id),11);
    await expect(store.completeCheck(late,{weather:weather(id),analysis,projection:{risk:'unknown',phases:[],asOf:now().toISOString()},generation:null})).rejects.toMatchObject({code:'LEASE_LOST'});
    const newer=await claim('check');await store.completeCheck(newer,{weather:weather(id,'newer'),analysis,projection:{risk:'rain',phases:[],asOf:now().toISOString()},generation:null});
    const evidenceId=(await head(id)).latest?.evidenceId;
    await store.enqueueCheck(key(id),9);expect(await store.claim({kind:'check',leaseMs:60000})).toBeNull();
    expect((await head(id)).latest?.evidenceId).toBe(evidenceId);
  });
  it('honors 1/5/15 minute retries and longer Retry-After, retains failure history, and restarts explicitly',async()=>{
    const id=await place();const check=await store.enqueueCheck(key(id),10);
    for(let attempt=1;attempt<=4;attempt++){
      const lease=await claim('check');expect(lease.attempt).toBe(attempt);
      const retryAfter=attempt===1?120000:0,result=await store.failAttempt(lease,{code:'rate-limited',retryAfterMs:retryAfter});
      if(attempt<4){const delay=[120000,300000,900000][attempt-1];expect(result.availableAt).toBe(nowPlus(delay));expect(await store.claim({kind:'check',leaseMs:60000})).toBeNull();clock+=delay;}
      else expect(result).toEqual({status:'failed',availableAt:null});
    }
    expect(await store.claim({kind:'check',leaseMs:60000})).toBeNull();
    expect((await pool.query('SELECT count(*)::int AS n FROM journal_attempts WHERE job_id=$1',[check.jobId])).rows[0].n).toBe(4);
    expect(await store.restartFailed(key(id),check.jobId)).toMatchObject({retryCycle:1});const restarted=await claim('check');expect(restarted.attempt).toBe(1);
    expect((await pool.query('SELECT count(*)::int AS n FROM journal_attempts WHERE job_id=$1',[check.jobId])).rows[0].n).toBe(5);
  });
  it('exhausts repeated crash leases without an implicit fifth attempt',async()=>{
    const id=await place();await store.enqueueCheck(key(id),10);
    for(let n=1;n<=4;n++){expect((await claim('check')).attempt).toBe(n);clock+=60000+([60000,300000,900000,0][n-1]);}
    expect(await store.claim({kind:'check',leaseMs:60000})).toBeNull();
    expect((await head(id)).jobs).toContainEqual({kind:'check',status:'failed',attempt:4});
  });
  for(const crashed of ['leased','generating','validating','ready'] as const)it(`recovers generate crash at ${crashed} without accepting its old candidate/fence`,async()=>{
    const id=await place();await checked(id);const old=await claim('generate');
    if(crashed!=='leased')await store.transition(old,'generating');
    if(crashed==='validating'||crashed==='ready'){
      await store.saveCandidate(old,body,{generatedAt:now().toISOString(),runs:[]});await store.transition(old,'validating');
    }
    if(crashed==='ready')await store.validateCandidate(old,{passed:true,version:'v1'});
    clock+=120000;const renewed=await claim('generate');expect(renewed.fence).toBeGreaterThan(old.fence);
    await expect(store.transition(old,'generating')).rejects.toMatchObject({code:'LEASE_LOST'});
    await expect(store.publish(renewed,{operationId:randomUUID(),expectedDigest:'0'.repeat(64)})).rejects.toMatchObject({code:'INVALID_TRANSITION'});
  });
  it('publishes exactly one immutable edition for concurrent identical operations and detects conflicts',async()=>{
    const id=await place(),candidate=await ready(id);clock+=1000;
    const editions=await Promise.all(Array.from({length:12},()=>store.publish(candidate.lease,candidate.operation)));
    expect(new Set(editions.map(e=>e.id)).size).toBe(1);expect(editions[0].edition).toBe(1);
    expect((await head(id)).edition?.id).toBe(editions[0].id);
    expect(editions[0]).toMatchObject({contentGeneratedAt:new Date(initial).toISOString(),publishedAt:now().toISOString(),validation:{status:'passed',version:'store-test-validator-v1'}});
    await expect(store.publish(candidate.lease,{...candidate.operation,expectedDigest:'f'.repeat(64)})).rejects.toMatchObject({code:'PUBLISH_CONFLICT'});
    await expect(pool.query('UPDATE journal_editions SET edition=2 WHERE id=$1',[editions[0].id])).rejects.toMatchObject({code:'55000'});
    await expect(pool.query('DELETE FROM journal_editions WHERE id=$1',[editions[0].id])).rejects.toMatchObject({code:'55000'});
    await expect(pool.query("UPDATE journal_evidence SET source_identity='tampered' WHERE id=$1",[editions[0].evidenceId])).rejects.toMatchObject({code:'55000'});
  });
  it('rejects invalid transitions, failed validation and mismatched publication content',async()=>{
    const id=await place();await checked(id);const lease=await claim('generate');
    await expect(store.transition(lease,'validating')).rejects.toMatchObject({code:'INVALID_TRANSITION'});
    await store.transition(lease,'generating');await expect(store.transition(lease,'validating')).rejects.toMatchObject({code:'INVALID_TRANSITION'});
    const candidate=await store.saveCandidate(lease,body,{generatedAt:now().toISOString(),runs:[]});
    await expect(store.saveCandidate(lease,{...body,lead:'different'},{generatedAt:now().toISOString(),runs:[]})).rejects.toMatchObject({code:'PUBLISH_CONFLICT'});
    await store.transition(lease,'validating');await store.validateCandidate(lease,{passed:false,version:'v1'});
    await expect(store.publish(lease,{operationId:randomUUID(),expectedDigest:candidate.digest})).rejects.toMatchObject({code:'INVALID_TRANSITION'});
    await store.failAttempt(lease,{code:'validation-failed'});
  });
  it('rejects late generations after evidence, model, parameter, fusion, knowledge, prompt or config target changes',async()=>{
    for(const change of [{models:{sunset:'v2'}},{parameters:{sunset:'p2'}},{fusion:'f2'},{knowledge:'k2'},{prompt:'p2'},{siteConfig:2}]){
      const id=await place(),old=await ready(id);clock+=1000;
      await checked(id,11,versions(change),weather(id,'newer'));
      await expect(store.publish(old.lease,old.operation)).rejects.toMatchObject({code:'LEASE_LOST'});
      expect((await head(id)).edition).toBeNull();
      // Keep this fixture from being claimed by the next variant.
      await pool.query("UPDATE journal_jobs SET status='superseded',lease_token=NULL,lease_expires_at=NULL WHERE place_id=$1 AND status NOT IN ('published','completed')",[id]);
    }
  });
  it('checks current site config and knowledge inside publish and rolls all failed writes back',async()=>{
    const id=await place(),candidate=await ready(id);
    await pool.query("UPDATE site_inference_configs SET version=2,enabled=false WHERE id='site'");
    await expect(store.publish(candidate.lease,candidate.operation)).rejects.toMatchObject({code:'SITE_CONFIG_CHANGED'});
    expect((await head(id)).edition).toBeNull();
    expect((await pool.query('SELECT status FROM journal_jobs WHERE id=$1',[candidate.lease.jobId])).rows[0].status).toBe('ready');
    await pool.query("UPDATE site_inference_configs SET version=1,enabled=true WHERE id='site'");
    await store.publish(candidate.lease,candidate.operation);
    const source=`store-knowledge-${randomUUID()}`;
    await pool.query('INSERT INTO knowledge_sources(id,current_version) VALUES($1,1)',[source]);
    await pool.query("INSERT INTO knowledge_versions(source_id,version,metadata) VALUES($1,1,'{}')",[source]);
    await pool.query("INSERT INTO knowledge_chunks(source_id,version,id,data) VALUES($1,1,'chunk','{}')",[source]);
    const other=await place(),knowledgeCandidate=await ready(other,versions({knowledgeReferences:[{sourceId:source,version:1,chunkId:'chunk'}]}));
    await pool.query('UPDATE knowledge_sources SET active=false WHERE id=$1',[source]);
    await expect(store.publish(knowledgeCandidate.lease,knowledgeCandidate.operation)).rejects.toMatchObject({code:'KNOWLEDGE_CHANGED'});
    expect((await head(other)).edition).toBeNull();
  });
  it('rolls back edition insertion when head switching fails, then retries the same operation safely',async()=>{
    const id=await place(),candidate=await ready(id);
    await pool.query("CREATE FUNCTION journal_test_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.head_id IS NOT NULL THEN RAISE EXCEPTION 'injected fault'; END IF; RETURN NEW; END $$");
    await pool.query('CREATE TRIGGER journal_test_failure BEFORE UPDATE ON journal_days FOR EACH ROW EXECUTE FUNCTION journal_test_failure()');
    try{await expect(store.publish(candidate.lease,candidate.operation)).rejects.toThrow('injected fault');}finally{await pool.query('DROP TRIGGER journal_test_failure ON journal_days');await pool.query('DROP FUNCTION journal_test_failure()');}
    expect((await head(id)).edition).toBeNull();expect((await pool.query('SELECT 1 FROM journal_editions WHERE operation_id=$1',[candidate.operation.operationId])).rowCount).toBe(0);
    expect((await store.publish(candidate.lease,candidate.operation)).edition).toBe(1);
  });
  it('reuses content while advancing weather checks and exposes latest risk independently',async()=>{
    const id=await place(),candidate=await ready(id),published=await store.publish(candidate.lease,candidate.operation);
    clock+=3600000;await checked(id,11,null,weather(id,'newer-risk'));
    const read=await head(id);expect(read.edition?.contentGeneratedAt).toBe(published.contentGeneratedAt);expect(read.edition?.publishedAt).toBe(published.publishedAt);
    expect(read.latest?.weatherCheckedAt).toBe(now().toISOString());expect(read.edition?.weatherCheckedAt).toBe(published.weatherCheckedAt);
    expect(read.latest?.evidenceId).not.toBe(read.edition?.evidenceId);
  });
  it('deduplicates unchanged targets and supports returning to a prior evidence/version identity',async()=>{
    const id=await place(),first=await checked(id);
    await checked(id,11);expect((await head(id)).generation.version).toBe(1);
    expect((await pool.query("SELECT count(*)::int AS n FROM journal_jobs WHERE place_id=$1 AND kind='generate'",[id])).rows[0].n).toBe(1);
    await checked(id,12,versions({prompt:'p2'}));expect((await head(id)).generation.version).toBe(2);
    await checked(id,13);expect((await head(id)).generation.version).toBe(3);
    expect((await pool.query("SELECT count(*)::int AS n FROM journal_jobs WHERE place_id=$1 AND kind='generate'",[id])).rows[0].n).toBe(3);
    expect(first.generationJobId).toBeTruthy();
  });
  it('advances generation targets without repeating an hourly check and deduplicates concurrent requests',async()=>{
    const id=await place(),previous=await ready(id),evidenceId=(await head(id)).latest!.evidenceId;
    const requested=await Promise.all(Array.from({length:12},()=>store.requireGeneration(key(id),{evidenceId,versions:versions({prompt:'p2'})})));
    expect(new Set(requested.map(r=>r.jobId)).size).toBe(1);expect((await head(id)).generation.version).toBe(2);
    await expect(store.publish(previous.lease,previous.operation)).rejects.toMatchObject({code:'LEASE_LOST'});
    await expect(store.requireGeneration(key(id),{evidenceId:'0'.repeat(64),versions:versions()})).rejects.toMatchObject({code:'TARGET_CHANGED'});
    const job=await store.inspectJob(requested[0].jobId);expect(job).toMatchObject({status:'queued',versions:{prompt:'p2'},attempts:[]});expect(JSON.stringify(job)).not.toMatch(/lease_token|token|credential/);
  });
  it('rechecks expiry after publication guards and rolls back an expired publication',async()=>{
    const id=await place(),candidate=await ready(id),original=store.options.now;let reads=0;
    store.options.now=()=>new Date(clock+(reads++>=1?61000:0));
    try{await expect(store.publish(candidate.lease,candidate.operation)).rejects.toMatchObject({code:'LEASE_LOST'});}finally{store.options.now=original;}
    expect((await head(id)).edition).toBeNull();expect((await pool.query('SELECT 1 FROM journal_editions WHERE operation_id=$1',[candidate.operation.operationId])).rowCount).toBe(0);
  });
  it('retains artifacts above 6 MB while ordinary reads return only the compact projection/body',async()=>{
    const id=await place(),large={...analysis,note:'x'.repeat(7*1024*1024)};
    const check=await checked(id,10,versions(),weather(id),large);
    const evidence=await store.getEvidence(check.evidenceId);expect(evidence?.analysis.note.length).toBe(large.note.length);
    expect(JSON.stringify(await head(id)).length).toBeLessThan(3000);
  });
  it('rejects private fields and credentials at every public JSON boundary before any persistence',async()=>{
    const id=await place();await store.enqueueCheck(key(id),10);const check=await claim('check');
    for(const bad of [{...analysis,ownerId:'private-owner'},{...analysis,account:{email:'private@example.invalid'}},{...analysis,plans:[{title:'private'}]},{...analysis,note:'Bearer secret-token'},{...analysis,note:'sk-secret-test-token'},{...analysis,values:[NaN]}]){
      await expect(store.completeCheck(check,{weather:weather(id),analysis:bad,projection:{risk:'unknown',phases:[],asOf:now().toISOString()},generation:versions()})).rejects.toMatchObject({code:'INVALID_PUBLIC_PAYLOAD'});
    }
    await store.completeCheck(check,{weather:weather(id),analysis,projection:{risk:'unknown',phases:[],asOf:now().toISOString()},generation:versions()});
    const lease=await claim('generate');await store.transition(lease,'generating');
    for(const bad of [{...body,owner_id:'private-owner'},{...body,images:['private.jpg']},{...body,lead:'Bearer token-here'}])await expect(store.saveCandidate(lease,bad,{generatedAt:now().toISOString(),runs:[]})).rejects.toMatchObject({code:'INVALID_PUBLIC_PAYLOAD'});
    const backup=JSON.stringify(await exportJournalBackup(store));expect(backup).not.toMatch(/private-plan-sentinel|preserved-password-hash|deleted-subject|private-owner|secret-token/);
    const relations=(await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name LIKE 'journal_%'")).rows.map(r=>r.column_name);
    expect(relations).not.toContain('owner_id');expect(relations).not.toContain('credential');
  });
  it('restores only journal tables in quarantine, keeps current revocations and deleted accounts authoritative',async()=>{
    const valid=await place(),candidate=await ready(valid);await store.publish(candidate.lease,candidate.operation);
    const invalid=await place(),revoked=await ready(invalid,versions({siteConfig:1}));await store.publish(revoked.lease,revoked.operation);
    const backup=await exportJournalBackup(store);
    // Simulate current revocation after the backup: none of the old configuration heads may return.
    await pool.query("UPDATE site_inference_configs SET version=2,enabled=false WHERE id='site'");
    const destination=await isolatedPool();await applyMigrations(destination);const restored=makeStore(destination);
    try{
      const report=await restoreJournalBackup(restored,backup,{authority:pool,isolatedTarget:true});expect(report.status).toBe('quarantined');expect(report.restoredHeads).toBe(0);expect(report.quarantinedHeads).toBeGreaterThanOrEqual(2);
      const read=await restored.read(key(valid));expect(read.status==='available'&&read.edition).toBeNull();
      expect((await destination.query("SELECT 1 FROM journal_jobs WHERE status<>'superseded' OR lease_token IS NOT NULL")).rowCount).toBe(0);
      expect((await destination.query('SELECT 1 FROM accounts')).rowCount).toBe(0);expect((await destination.query('SELECT 1 FROM planner_notebooks')).rowCount).toBe(0);
      expect((await destination.query("SELECT version,enabled FROM site_inference_configs WHERE id='site'")).rows[0]).toEqual({version:0,enabled:false});
      expect((await pool.query('SELECT stage FROM account_deletions WHERE owner_id=$1',[deletedOwner])).rows[0].stage).toBe('complete');expect((await pool.query('SELECT 1 FROM accounts WHERE id=$1',[deletedOwner])).rowCount).toBe(0);
      expect(await restored.claim({kind:'generate',leaseMs:60000})).toBeNull();
      await expect(restoreJournalBackup(restored,backup,{authority:pool,isolatedTarget:true})).rejects.toMatchObject({code:'RESTORE_REQUIRES_ISOLATION'});
    }finally{await destination.end();}
  });
  it('does not revive withdrawn knowledge from a journal backup',async()=>{
    const source=`restore-knowledge-${randomUUID()}`;
    await pool.query('INSERT INTO knowledge_sources(id,current_version) VALUES($1,1)',[source]);
    await pool.query("INSERT INTO knowledge_versions(source_id,version,metadata) VALUES($1,1,'{}')",[source]);
    await pool.query("INSERT INTO knowledge_chunks(source_id,version,id,data) VALUES($1,1,'chunk','{}')",[source]);
    const id=await place(),candidate=await ready(id,versions({knowledgeReferences:[{sourceId:source,version:1,chunkId:'chunk'}]}));await store.publish(candidate.lease,candidate.operation);
    const backup=await exportJournalBackup(store);await pool.query('UPDATE knowledge_sources SET active=false WHERE id=$1',[source]);
    const destination=await isolatedPool();await applyMigrations(destination);const restored=makeStore(destination);
    try{
      const report=await restoreJournalBackup(restored,backup,{authority:pool,isolatedTarget:true});expect(report.quarantinedHeads).toBeGreaterThan(0);
      const read=await restored.read(key(id));expect(read.status==='available'&&read.edition).toBeNull();
      expect((await destination.query('SELECT 1 FROM knowledge_sources')).rowCount).toBe(0);expect((await pool.query('SELECT active FROM knowledge_sources WHERE id=$1',[source])).rows[0].active).toBe(false);
    }finally{await destination.end();}
  });
  it('restores authorized heads, rejects tampered backups atomically, and advances fences after restore',async()=>{
    const id=await place(),candidate=await ready(id),published=await store.publish(candidate.lease,candidate.operation),backup=await exportJournalBackup(store);
    const destination=await isolatedPool();await applyMigrations(destination);const restored=makeStore(destination);
    try{
      const tampered=structuredClone(backup);tampered.tables.journal_editions.find(e=>e.id===published.id)!.digest='f'.repeat(64);
      await expect(restoreJournalBackup(restored,tampered,{authority:pool,isolatedTarget:true})).rejects.toMatchObject({code:'RESTORE_INVALID'});
      expect((await destination.query('SELECT 1 FROM journal_places')).rowCount).toBe(0);
      const report=await restoreJournalBackup(restored,backup,{authority:pool,isolatedTarget:true});expect(report.restoredHeads).toBeGreaterThan(0);
      const read=await restored.read(key(id));expect(read.status==='available'&&read.edition?.id).toBe(published.id);
      await restored.enqueueCheck(key(id),11);const lease=await claim('check',restored);expect(lease.fence).toBeGreaterThan(candidate.lease.fence);
      await expect(restoreJournalBackup(store,backup,{authority:pool,isolatedTarget:true})).rejects.toMatchObject({code:'RESTORE_REQUIRES_ISOLATION'});
      const schema=(await pool.query('SELECT current_schema() AS name')).rows[0].name;
      const alias=new Pool({connectionString:testUrl,options:`-c search_path=${schema}`,max:1});
      try{await expect(restoreJournalBackup(makeStore(alias),backup,{authority:pool,isolatedTarget:true})).rejects.toMatchObject({code:'RESTORE_REQUIRES_ISOLATION'});}finally{await alias.end();}
      const forbidden={...backup,tables:{...backup.tables,accounts:[]}} as JournalBackup;
      await expect(restoreJournalBackup(restored,forbidden,{authority:pool,isolatedTarget:true})).rejects.toMatchObject({code:'INVALID_PUBLIC_PAYLOAD'});
    }finally{await destination.end();}
  });
  it('imports a genuine v1-shaped backup with explicit null audit bindings, including with strict new schemas',async()=>{
    const id=await place(),r=await ready(id),published=await store.publish(r.lease,r.operation);
    expect(published.generationAnalysisDigest).toBeNull();
    expect((await head(id)).edition?.generationAnalysisDigest).toBeNull();
    const exported=await exportJournalBackup(store), {journal_generation_analysis:omitted,...oldTables}=structuredClone(exported.tables);
    expect(omitted).toHaveLength(0);
    for(const row of [...oldTables.journal_candidates,...oldTables.journal_editions])delete row.generation_analysis_digest;
    const content={schemaVersion:'journal-backup-v1' as const,createdAt:exported.createdAt,tables:oldTables};
    const old:JournalBackupV1={...content,checksum:digest(content)},destination=await isolatedPool();await applyMigrations(destination);
    try{
      const restored=makeAuditStore(destination);await restoreJournalBackup(restored,old,{authority:pool,isolatedTarget:true});
      const read=await restored.read(key(id));expect(read.status==='available'&&read.edition?.generationAnalysisDigest).toBeNull();
      expect((await destination.query('SELECT 1 FROM journal_generation_analysis')).rowCount).toBe(0);
      expect((await destination.query("SELECT 1 FROM journal_jobs WHERE status<>'superseded'")).rowCount).toBe(0);
    }finally{await destination.end();}
  });
  it('requires a strict safe audit when configured, and rejects an unconfigured fourth argument',async()=>{
    const id=await place();await checked(id);const lease=await claim('generate'),s=makeAuditStore(pool);await s.transition(lease,'generating');
    const metadata={generatedAt:now().toISOString(),runs:[]};
    await expect(s.saveCandidate(lease,body,metadata)).rejects.toMatchObject({code:'INVALID_PUBLIC_PAYLOAD'});
    for(const bad of [{...generationAnalysis,extra:true},{...generationAnalysis,reasons:[3]},{...generationAnalysis,ownerId:'private'},{...generationAnalysis,summary:'Bearer secret-token'}]){
      await expect(s.saveCandidate(lease,body,metadata,bad as typeof generationAnalysis)).rejects.toMatchObject({code:'INVALID_PUBLIC_PAYLOAD'});
    }
    await expect(store.saveCandidate(lease,body,metadata,generationAnalysis)).rejects.toMatchObject({code:'INVALID_PUBLIC_PAYLOAD'});
    expect((await pool.query('SELECT 1 FROM journal_candidates WHERE job_id=$1',[lease.jobId])).rowCount).toBe(0);
  });
  it('binds immutable analysis, validation and publication to one digest without widening normal reads',async()=>{
    const id=await place(),r=await auditReady(id),published=await r.s.publish(r.lease,r.operation);
    expect(published.generationAnalysisDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(published.generationAnalysisDigest).toBe(r.candidate.generationAnalysisDigest);
    const artifact=await r.s.getGenerationAnalysis(published.generationAnalysisDigest!);
    expect(artifact).toEqual({digest:published.generationAnalysisDigest,jobId:r.lease.jobId,fence:r.lease.fence,evidenceId:r.lease.evidenceId,candidateDigest:published.digest,analysis:generationAnalysis});
    const read=await r.s.read(key(id));expect(read.status==='available'&&read.edition).toEqual(published);
    expect(JSON.stringify(read)).not.toContain(generationAnalysis.summary);expect(JSON.stringify(read).length).toBeLessThan(4000);
    expect(await r.s.getGenerationAnalysis('0'.repeat(64))).toBeNull();
    await expect(pool.query('UPDATE journal_generation_analysis SET payload=$2 WHERE digest=$1',[artifact!.digest,JSON.stringify({...generationAnalysis,summary:'changed'})])).rejects.toMatchObject({code:'55000'});
    await expect(pool.query('DELETE FROM journal_generation_analysis WHERE digest=$1',[artifact!.digest])).rejects.toMatchObject({code:'55000'});
    await expect(pool.query('UPDATE journal_candidates SET generation_analysis_digest=NULL WHERE job_id=$1',[r.lease.jobId])).rejects.toMatchObject({code:'55000'});
    expect(await r.s.publish(r.lease,r.operation)).toEqual(published);
  });
  it('deduplicates identical audit writes, rejects conflicts, and rolls back both halves on failure or expiry',async()=>{
    const id=await place();await checked(id);const s=makeAuditStore(pool),lease=await claim('generate');await s.transition(lease,'generating');
    const metadata={generatedAt:now().toISOString(),runs:[]};
    await pool.query("CREATE FUNCTION journal_test_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit injected fault'; END $$");
    await pool.query('CREATE TRIGGER journal_test_audit_failure BEFORE INSERT ON journal_generation_analysis FOR EACH ROW EXECUTE FUNCTION journal_test_audit_failure()');
    try{await expect(s.saveCandidate(lease,body,metadata,generationAnalysis)).rejects.toThrow('audit injected fault');}
    finally{await pool.query('DROP TRIGGER journal_test_audit_failure ON journal_generation_analysis');await pool.query('DROP FUNCTION journal_test_audit_failure()');}
    expect((await pool.query('SELECT 1 FROM journal_candidates WHERE job_id=$1',[lease.jobId])).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM journal_generation_analysis WHERE job_id=$1',[lease.jobId])).rowCount).toBe(0);
    const original=s.options.now;let reads=0;s.options.now=()=>new Date(clock+(reads++>=1?61000:0));
    try{await expect(s.saveCandidate(lease,body,metadata,generationAnalysis)).rejects.toMatchObject({code:'LEASE_LOST'});}finally{s.options.now=original;}
    expect((await pool.query('SELECT 1 FROM journal_candidates WHERE job_id=$1',[lease.jobId])).rowCount).toBe(0);
    const first=await s.saveCandidate(lease,body,metadata,generationAnalysis);
    expect(await s.saveCandidate(lease,{lead:body.lead,headline:body.headline},metadata,generationAnalysis)).toEqual(first);
    await expect(s.saveCandidate(lease,body,metadata,{...generationAnalysis,summary:'different'})).rejects.toMatchObject({code:'PUBLISH_CONFLICT'});
    await expect(s.saveCandidate(lease,{...body,lead:'different'},metadata,generationAnalysis)).rejects.toMatchObject({code:'PUBLISH_CONFLICT'});
    expect((await pool.query('SELECT 1 FROM journal_generation_analysis WHERE job_id=$1',[lease.jobId])).rowCount).toBe(1);
    clock+=60000;await s.claim({kind:'generate',leaseMs:60000});clock+=60000;const newer=await claim('generate',s);await s.transition(newer,'generating');
    await expect(s.saveCandidate(lease,body,metadata,generationAnalysis)).rejects.toMatchObject({code:'LEASE_LOST'});
    const second=await s.saveCandidate(newer,body,{generatedAt:now().toISOString(),runs:[]},generationAnalysis);
    expect(second.generationAnalysisDigest).not.toBe(first.generationAnalysisDigest);
  });
  it('persists failed generation audits without candidates and preserves historical fences across retry and restore',async()=>{
    const id=await place();await checked(id);const s=makeAuditStore(pool),lease=await claim('generate',s);await s.transition(lease,'generating');
    const failureAudit={...generationAnalysis,summary:'输出校验失败，已取得调用用量'};
    const saved=await s.saveGenerationAnalysis(lease,failureAudit);
    expect(saved).toMatchObject({candidateDigest:null,evidenceId:lease.evidenceId});
    expect(await s.saveGenerationAnalysis(lease,failureAudit)).toEqual(saved);
    expect((await pool.query('SELECT 1 FROM journal_candidates WHERE job_id=$1',[lease.jobId])).rowCount).toBe(0);
    await expect(s.saveGenerationAnalysis(lease,generationAnalysis)).rejects.toMatchObject({code:'PUBLISH_CONFLICT'});
    await expect(s.saveCandidate(lease,body,{generatedAt:now().toISOString(),runs:[]},failureAudit)).rejects.toMatchObject({code:'PUBLISH_CONFLICT'});
    await s.failAttempt(lease,{code:'invalid-output'});
    await expect(s.saveGenerationAnalysis(lease,failureAudit)).rejects.toMatchObject({code:'LEASE_LOST'});
    clock+=60000;const retry=await claim('generate',s);expect(retry.fence).toBeGreaterThan(lease.fence);await s.transition(retry,'generating');
    const candidate=await s.saveCandidate(retry,body,{generatedAt:now().toISOString(),runs:[]},generationAnalysis);
    await expect(s.saveGenerationAnalysis(retry,generationAnalysis)).rejects.toMatchObject({code:'PUBLISH_CONFLICT'});
    await s.transition(retry,'validating');await s.validateCandidate(retry,{passed:true,version:'retry-validator'});
    const published=await s.publish(retry,{operationId:randomUUID(),expectedDigest:candidate.digest});
    const backup=await exportJournalBackup(s),destination=await isolatedPool();await applyMigrations(destination);const restored=makeAuditStore(destination);
    try{
      const changed=structuredClone(backup),record=changed.tables.journal_generation_analysis.find(a=>a.digest===saved.digest)!;record.fence=retry.fence;
      const {checksum,...content}=changed;void checksum;changed.checksum=digest(content);
      await expect(restoreJournalBackup(restored,changed,{authority:pool,isolatedTarget:true})).rejects.toMatchObject({code:'RESTORE_INVALID'});
      await restoreJournalBackup(restored,backup,{authority:pool,isolatedTarget:true});
      expect(await restored.getGenerationAnalysis(saved.digest)).toMatchObject({jobId:lease.jobId,fence:lease.fence,candidateDigest:null,analysis:failureAudit});
      const read=await restored.read(key(id));expect(read.status==='available'&&read.edition?.generationAnalysisDigest).toBe(published.generationAnalysisDigest);
      expect((await destination.query("SELECT 1 FROM journal_jobs WHERE status<>'superseded'")).rowCount).toBe(0);
    }finally{await destination.end();}
  });
  it('rejects independent audit writes from check leases, expired leases or an obsolete target and rolls back expiry',async()=>{
    const id=await place(),s=makeAuditStore(pool);await store.enqueueCheck(key(id),10);const check=await claim('check');
    await expect(s.saveGenerationAnalysis(check,generationAnalysis)).rejects.toMatchObject({code:'INVALID_TRANSITION'});
    await store.completeCheck(check,{weather:weather(id),analysis,projection:{risk:'unknown',phases:[],asOf:now().toISOString()},generation:versions()});
    const lease=await claim('generate',s);await s.transition(lease,'generating');
    const original=s.options.now;let reads=0;s.options.now=()=>new Date(clock+(reads++>=1?61000:0));
    try{await expect(s.saveGenerationAnalysis(lease,generationAnalysis)).rejects.toMatchObject({code:'LEASE_LOST'});}finally{s.options.now=original;}
    expect((await pool.query('SELECT 1 FROM journal_generation_analysis WHERE job_id=$1',[lease.jobId])).rowCount).toBe(0);
    clock+=60000;await expect(s.saveGenerationAnalysis(lease,generationAnalysis)).rejects.toMatchObject({code:'LEASE_LOST'});clock-=60000;
    await store.requireGeneration(key(id),{evidenceId:lease.evidenceId!,versions:versions({prompt:'next'})});
    await expect(s.saveGenerationAnalysis(lease,generationAnalysis)).rejects.toMatchObject({code:'LEASE_LOST'});
  });
  it('exports v2 artifacts and rejects recomputed-checksum digest or relationship tampering before isolated import',async()=>{
    const id=await place(),r=await auditReady(id),published=await r.s.publish(r.lease,r.operation),backup=await exportJournalBackup(r.s);
    expect(backup.schemaVersion).toBe('journal-backup-v2');expect(backup.tables.journal_generation_analysis.length).toBeGreaterThan(0);
    const destination=await isolatedPool();await applyMigrations(destination);const restored=makeAuditStore(destination);
    const tamper=(mutate:(b:JournalBackup)=>void)=>{const b=structuredClone(backup);mutate(b);const {checksum,...content}=b;void checksum;b.checksum=digest(content);return b;};
    const artifact=(b:JournalBackup)=>b.tables.journal_generation_analysis.find(a=>a.digest===published.generationAnalysisDigest)!;
    const candidate=(b:JournalBackup)=>b.tables.journal_candidates.find(c=>c.job_id===r.lease.jobId)!;
    const edition=(b:JournalBackup)=>b.tables.journal_editions.find(e=>e.id===published.id)!;
    try{
      for(const mutate of [
        (b:JournalBackup)=>{(artifact(b).payload as typeof generationAnalysis).summary='tampered';},
        (b:JournalBackup)=>{artifact(b).job_id=randomUUID();},
        (b:JournalBackup)=>{artifact(b).fence=Number(artifact(b).fence)+1;},
        (b:JournalBackup)=>{artifact(b).evidence_id='0'.repeat(64);},
        (b:JournalBackup)=>{artifact(b).candidate_digest='0'.repeat(64);},
        // All content hashes remain valid, but the audit now cites another real job/attempt/evidence.
        (b:JournalBackup)=>{
          const a=artifact(b),c=candidate(b),e=edition(b),other=b.tables.journal_jobs.find(j=>j.kind==='generate'&&j.id!==r.lease.jobId)!;
          const attempt=b.tables.journal_attempts.find(t=>t.job_id===other.id)!;
          a.job_id=other.id;a.fence=attempt.fence;a.evidence_id=other.evidence_id;
          a.digest=generationAnalysisDigest(a.job_id as string,Number(a.fence),a.evidence_id as string,a.payload);
          c.generation_analysis_digest=a.digest;c.digest=candidateDigest(c.payload,new Date(c.content_generated_at as string).toISOString(),a.digest as string);
          a.candidate_digest=c.digest;e.generation_analysis_digest=a.digest;e.digest=c.digest;
        },
        (b:JournalBackup)=>{candidate(b).generation_analysis_digest=null;},
        (b:JournalBackup)=>{edition(b).generation_analysis_digest=null;},
        (b:JournalBackup)=>{b.tables.journal_generation_analysis=b.tables.journal_generation_analysis.filter(a=>a.digest!==published.generationAnalysisDigest);},
        (b:JournalBackup)=>{edition(b).job_id=b.tables.journal_jobs.find(j=>j.kind==='check')!.id;},
      ]){
        await expect(restoreJournalBackup(restored,tamper(mutate),{authority:pool,isolatedTarget:true})).rejects.toMatchObject({code:'RESTORE_INVALID'});
        expect((await destination.query('SELECT 1 FROM journal_places')).rowCount).toBe(0);
      }
      const report=await restoreJournalBackup(restored,backup,{authority:pool,isolatedTarget:true});expect(report.restoredHeads).toBeGreaterThan(0);
      expect(await restored.getGenerationAnalysis(published.generationAnalysisDigest!)).toEqual(await r.s.getGenerationAnalysis(published.generationAnalysisDigest!));
      const read=await restored.read(key(id));expect(read.status==='available'&&read.edition).toEqual(published);
      expect((await destination.query("SELECT 1 FROM journal_jobs WHERE status<>'superseded' OR lease_token IS NOT NULL")).rowCount).toBe(0);
      await expect(restored.saveCandidate(r.lease,body,{generatedAt:now().toISOString(),runs:[]},generationAnalysis)).rejects.toMatchObject({code:'LEASE_LOST'});
    }finally{await destination.end();}
  });

});
function nowPlus(ms:number){return new Date(clock+ms).toISOString();}
describe('journal storage unavailable and retry policy',()=>{
  it('returns an explicit foundation fallback status without a database',async()=>{
    const disabled=makeStore(null);expect(await disabled.read(key('geonames:1799962'))).toEqual({status:'storage-unavailable'});
    await expect(disabled.visit(target('geonames:1799962'))).rejects.toMatchObject({code:'STORAGE_UNAVAILABLE'});
  });
  it('returns explicit storage status for a refused PostgreSQL connection',async()=>{
    const disconnected=new Pool({host:'127.0.0.1',port:1,database:'journal_test_unavailable',connectionTimeoutMillis:200});
    try{expect(await makeStore(disconnected).read(key('geonames:1799962'))).toEqual({status:'storage-unavailable'});}finally{await disconnected.end();}
  });
  it('uses canonical digests and bounded retries without losing nulls',()=>{
    expect(digest({b:null,a:1})).toBe(digest({a:1,b:null}));
    expect(nextRetry(1,new Date(0))?.getTime()).toBe(60000);expect(nextRetry(2,new Date(0))?.getTime()).toBe(300000);expect(nextRetry(3,new Date(0))?.getTime()).toBe(900000);expect(nextRetry(4,new Date(0))).toBeNull();
  });
});
