/** Recompute all32 calibration cases through the normal production entry. */
import {writeFileSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
import {assessPhysicalSunset} from '../../src/domain/photography/sunset-physics';
import {calculateSolarEvents} from '../../src/domain/solar';
import {PHYSICAL_SUNSET_PARAMETER_VALIDATION_VERSION} from '../../src/domain/photography/sunset-physics/parameters';
import {createPhysicalSunsetInterpretation} from '../../src/content/interpret/sunset-words';
import {evidenceFor,evaluationCache,json,root,sha} from './run_models';
import {projectPhysical,rawFor} from './model-projection';

const parameters=json(resolve(root,'evaluation/physical-parameters.json'));
const rows=[];mkdirSync(resolve(evaluationCache,'normal'),{recursive:true});
for(const row of json(resolve(root,'cohort.json')).candidates.filter((c:{split:string;tier:string})=>c.split==='calibration'&&c.tier==='initial')){
  const evidence=evidenceFor(row.id),solar=calculateSolarEvents(evidence.target.localDate,evidence.target),start=Date.now();
  const result=assessPhysicalSunset({evidence,solar,now:evidence.requestedRange.start,pointId:'observer',parameters}),cached=projectPhysical(rawFor(row.id),parameters);
  let maximumError=0;
  const same=(a:number|null,b:number|null)=>{if(a===null||b===null){if(a!==b)throw Error('SUPPORT_MISMATCH');return;} maximumError=Math.max(maximumError,Math.abs(a-b));if(Math.abs(a-b)>1e-12)throw Error('PROJECTION_MISMATCH');};
  same(result.overall.score,cached.overall.score);
  const contradictions=[];
  if(result.overall.level!==null&&result.overall.level>=2&&(!result.overall.extent.sectors.length||!result.overall.activeMinutes))contradictions.push('overall-colored-with-empty-extent');
  for(let i=0;i<result.sequence.length;i++){
    const frame=result.sequence[i],p=cached.frames[i];same(frame.score,p.score);
    if(frame.level!==p.level||JSON.stringify(frame.extent.sectors)!==JSON.stringify(p.sectors))throw Error('FRAME_PROJECTION_MISMATCH');
    if(frame.level!==null&&frame.level>=2&&!frame.extent.sectors.length)contradictions.push('frame-colored-with-empty-extent:'+frame.id);
    frame.directions.flatMap(d=>d.cells).forEach((cell,j)=>same(cell.score,p.cells[j].score));
  }
  for(const window of result.windows)if(!window.extent.sectors.length)contradictions.push('window-without-extent:'+window.id);
  const bytes=gzipSync(JSON.stringify(result));writeFileSync(resolve(evaluationCache,'normal',row.id+'.json.gz'),bytes);
  rows.push({caseId:row.id,durationMs:Date.now()-start,input:result.input,overall:result.overall,windows:result.windows,selection:result.selection,
    reader:createPhysicalSunsetInterpretation(result),maximumProjectionAbsoluteError:maximumError,contradictions,
    cacheAsset:{cachePath:'T09/normal/'+row.id+'.json.gz',sha256:sha(bytes),bytes:bytes.length}});
  console.log(JSON.stringify({caseId:row.id,durationMs:Date.now()-start,maximumError,contradictions}));
}
writeFileSync(resolve(root,'evaluation/normal-calibration-verification.json'),JSON.stringify({version:'t09-normal-calibration-v3',parameterValidationAtOriginalRun:PHYSICAL_SUNSET_PARAMETER_VALIDATION_VERSION,parameters,
  rows,contradictionCount:rows.reduce((s,r)=>s+r.contradictions.length,0)},null,2)+'\n');
if(rows.some(r=>r.contradictions.length))process.exitCode=1;
