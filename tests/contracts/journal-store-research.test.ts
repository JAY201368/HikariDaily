import {homedir} from 'node:os';
import {describe,it,expect,vi} from 'vitest';
import { seedJournalSiteConfig } from '../fixtures/journal-generation/site-config';
vi.mock('server-only',()=>({}));
import {readFile,readdir,writeFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {createHash,randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {z} from 'zod';
import {WeatherEvidenceSchema} from '../../src/domain/schemas/evidence';
import {calculateSolarEvents} from '../../src/domain/solar';
import {analyzeEvidencePhotography} from '../../src/domain/photography/evidence-analysis';
import {fuseJournalAnalysis} from '../../src/domain/photography/fusion';
import {PhysicalSunsetSchema} from '../../src/server/journal/generation/model-schemas';
import {JournalProjectionSchema} from '../../src/server/journal/generation/contracts';
import {projectJournalModels} from '../../src/server/journal/generation/service';
import {journalComputationInputs} from '../../src/server/journal/generation/persistence';
import {createJournalStore} from '../../src/server/journal/store';
import {encodeArtifact} from '../../src/server/journal/store/artifacts';
import {createWeatherValidation} from '../../src/server/source-loader/validation';

// Opt-in, exact calibration assets only. No independent labels, network, or physical rerun.
const measure=process.env.HIKARI_JOURNAL_RESEARCH_MEASURE==='1'?describe:describe.skip;
measure('T07C approved 209-point historical asset storage measurement',()=>{
  it('measures actual weather/physical compression, peak RSS and PostgreSQL storage over 24 replay checks',async()=>{
    const url=process.env.HIKARI_TEST_DATABASE_URL;
    if(!url||process.env.HIKARI_DATABASE_URL!==url||!/test/i.test(new URL(url).pathname))throw Error('Explicit isolated database required');
    const cache=process.env.HIKARI_EVALUATION_CACHE ?? `${homedir()}/Library/Caches/HikariDaily/interpretation-evaluation`;
    const manifest=JSON.parse(await readFile(new URL('../../research/interpretation/exports-spatial/OLUOL-2022-04-02.json',import.meta.url),'utf8')) as {asset:{cachePath:string;sha256:string}};
    expect(manifest.asset.cachePath).toBe('objects/73/73b3518ac5281b3b2012996b2582a8055dba34d5de1c0a4ac211c988dc14e30c');
    const baselinePeak=process.resourceUsage().maxRSS*1024;
    const weatherGzip=await readFile(`${cache}/${manifest.asset.cachePath}`),physicalGzip=await readFile(`${cache}/T09/normal/OLUOL-2022-04-02.json.gz`);
    expect(createHash('sha256').update(weatherGzip).digest('hex')).toBe(manifest.asset.sha256);
    const weatherRaw=gunzipSync(weatherGzip),physicalRaw=gunzipSync(physicalGzip);
    const weather=WeatherEvidenceSchema.parse(JSON.parse(weatherRaw.toString())),physical=PhysicalSunsetSchema.parse(JSON.parse(physicalRaw.toString()));
    expect(weather.samplingPlan.points).toHaveLength(209);expect(weather.series).toHaveLength(12540);
    expect(physical.input.evidenceId).toBe(weather.id);
    const solar=calculateSolarEvents(weather.target.localDate,weather.target);
    const photography=analyzeEvidencePhotography({evidence:weather,solar,now:physical.assessedAt,pointId:physical.input.pointId});
    const projection=projectJournalModels({schemaVersion:'journal-model-artifact-v1',evidence:weather,solar,photography,sunset:physical},fuseJournalAnalysis(photography,physical,null));
    const started=performance.now();const [w,a]=await Promise.all([encodeArtifact('weather',weather),encodeArtifact('analysis',physical)]);const compressionMs=performance.now()-started;
    const schema=`journal_research_test_${randomUUID().replaceAll('-','')}`,admin=new Pool({connectionString:url});let pool:Pool|undefined;
    let clock=new Date('2026-11-17T00:00:00Z');
    try {
      await admin.query(`CREATE SCHEMA ${schema}`);pool=new Pool({connectionString:url,options:`-c search_path=${schema}`});
      const directory=new URL('../../src/server/workspace/migrations/',import.meta.url);
      for(const file of (await readdir(directory)).filter(f=>/^\d+_[\w-]+\.sql$/.test(f)).sort())await pool.query(await readFile(new URL(file,directory),'utf8'));
      await seedJournalSiteConfig(pool);
      const store=createJournalStore({pool,now:()=>clock,bodySchema:z.strictObject({note:z.string()}),analysisSchema:PhysicalSunsetSchema,projectionSchema:JournalProjectionSchema});
      const key={placeId:weather.target.locationId,localDate:weather.target.localDate};
      const computationInputs=journalComputationInputs({evidence:weather,solar,pointId:physical.input.pointId,configVersion:1,sunsetParameters:physical.parameters},[]);
      await store.visit(weather.target);await store.enqueueCheck(key,0);const lease=(await store.claim({kind:'check',leaseMs:60000}))!;
      const saved=await store.completeCheck(lease,{weather,analysis:physical,projection,generation:null,reuseContext:{computationInputs,verification:createWeatherValidation(weather,clock.getTime(),[])}});
      const objectSize=async()=>(await pool!.query("SELECT count(*)::int AS objects,sum(compressed_length)::bigint AS compressed_bytes,sum(pg_column_size(compressed))::bigint AS stored_payload_bytes,pg_total_relation_size('journal_artifact_objects') AS total_relation_bytes FROM journal_artifact_objects")).rows[0];
      const before=await objectSize(),reuseStarted=performance.now();
      for(let hour=1;hour<24;hour++) {
        clock=new Date(clock.getTime()+3600000);await store.enqueueCheck(key,hour);const current=(await store.claim({kind:'check',leaseMs:60000}))!;
        // Explicit replay checking clocks, retaining the historical actual fetchedAt values.
        const checked={...weather,series:weather.series.map(s=>({...s,checkedAt:clock.toISOString()}))};
        await store.completeReusedCheck(current,{expectedLatest:{evidenceId:saved.evidenceId,checkSequence:hour},evidenceId:saved.evidenceId,weather:checked,projection,computationInputs,verification:createWeatherValidation(checked,clock.getTime(),[])});
      }
      const after=await objectSize();expect(after.objects).toBe(before.objects);expect(after.compressed_bytes).toBe(before.compressed_bytes);expect(after.stored_payload_bytes).toBe(before.stored_payload_bytes);
      const checkSize=(await pool.query("SELECT count(*)::int AS checks,sum(pg_column_size(projection))::bigint AS projection_bytes,sum(pg_column_size(verification))::bigint AS receipt_bytes,pg_total_relation_size('journal_checks') AS total_relation_bytes FROM journal_checks")).rows[0];
      expect(checkSize.checks).toBe(24);expect((await store.getEvidence(saved.evidenceId))?.analysis.input.hash).toBe(physical.input.hash);
      const metrics={caseId:'OLUOL-2022-04-02',targetDate:weather.target.localDate,points:weather.samplingPlan.points.length,series:weather.series.length,physicalFrames:physical.sequence.length,
        sourceSha256:{weatherGzip:manifest.asset.sha256,physicalGzip:createHash('sha256').update(physicalGzip).digest('hex'),weatherJson:createHash('sha256').update(weatherRaw).digest('hex'),physicalJson:createHash('sha256').update(physicalRaw).digest('hex')},
        range:weather.requestedRange,weatherRangeMinutes:(Date.parse(weather.requestedRange.end)-Date.parse(weather.requestedRange.start))/60000,physicalEvaluationRanges:physical.evaluationRanges,physicalFrameRange:{start:physical.sequence[0]?.at,end:physical.sequence.at(-1)?.at},sourceGzipBytes:{weather:weatherGzip.length,physical:physicalGzip.length},sourceJsonBytes:{weather:weatherRaw.length,physical:physicalRaw.length},
        canonicalGzipBytes:{weather:w.compressed.length,physical:a.compressed.length},canonicalRawBytes:{weather:Number(w.uncompressed_length),physical:Number(a.uncompressed_length)},compressionMs,
        reuse23ChecksMs:performance.now()-reuseStarted,baselinePeakRssBytes:baselinePeak,peakRssBytes:process.resourceUsage().maxRSS*1024,objectsBefore:before,objectsAfter:after,checkStorage:checkSize,
        projection:{schemaVersion:projection.schemaVersion,asOf:projection.asOf,windows:projection.windows.length,eligibility:projection.eligibility.length,risks:projection.risks.length,logicalJsonBytes:Buffer.byteLength(JSON.stringify(projection))},
        scope:'Approved 209-point, 12-layer historical weather (105 minute requested range) + cached 24-frame physical output, stored as generic full physical analysis (not production JournalAnalysis codec). Photography/fusion/projection computed once at original assessedAt; 24 rows replay that real JournalProjectionSchema structure with its original asOf. Check clocks are explicit replay fixtures; fetchedAt is preserved. No AI, physical rerun or labels. Current-time projection semantics belong to T10. This is not final full-day production capacity.'};
      await writeFile('/tmp/hikari-t07c-research-measure.json',JSON.stringify(metrics,null,2)+'\n');
      console.log('T07C approved research measurement',JSON.stringify(metrics));
    } finally {await pool?.end();await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await admin.end();}
  },300000);
});
