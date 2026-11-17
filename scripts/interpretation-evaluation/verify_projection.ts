/** Exact cache reuse check against the normal full geometry/model entry. */
import {writeFileSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
import {assessPhysicalSunset} from '../../src/domain/photography/sunset-physics';
import {calculateSolarEvents} from '../../src/domain/solar';
import {evidenceFor,evaluationCache,json,root,sha} from './run_models';
import {projectPhysical,rawFor} from './model-projection';

const id=process.argv[2]??'OLUOL-2022-04-02',parameters=json(resolve(root,'evaluation/physical-parameters.json'));
const evidence=evidenceFor(id),solar=calculateSolarEvents(evidence.target.localDate,evidence.target),start=Date.now();
const normal=assessPhysicalSunset({evidence,solar,now:evidence.requestedRange.start,pointId:'observer',parameters});
const cached=projectPhysical(rawFor(id),parameters);
let maximumError=0;
function same(a:number|null,b:number|null){if(a===null||b===null){if(a!==b)throw Error('NULL_SUPPORT_CHANGED');return;}
  maximumError=Math.max(maximumError,Math.abs(a-b));if(Math.abs(a-b)>1e-12)throw Error('CACHE_PROJECTION_NOT_EQUIVALENT');}
same(normal.overall.score,cached.overall.score);
if(normal.overall.level!==cached.overall.level||normal.sequence.length!==cached.frames.length)throw Error('LEVEL_OR_SEQUENCE_MISMATCH');
for(let i=0;i<normal.sequence.length;i++){
  const f=normal.sequence[i],c=cached.frames[i];same(f.score,c.score);
  if(JSON.stringify(f.range)!==JSON.stringify(c.range)||JSON.stringify(f.extent.sectors)!==JSON.stringify(c.sectors)||f.level!==c.level)throw Error('FRAME_MISMATCH');
  f.directions.flatMap(d=>d.cells).forEach((cell,j)=>same(cell.score,c.cells[j].score));
}
mkdirSync(resolve(evaluationCache,'normal'),{recursive:true});const bytes=gzipSync(JSON.stringify(normal));
writeFileSync(resolve(evaluationCache,'normal',id+'.json.gz'),bytes);
writeFileSync(resolve(root,'evaluation',id+'-projection-verification.json'),JSON.stringify({caseId:id,normalEntry:'assessPhysicalSunset',
  durationMs:Date.now()-start,frames:normal.sequence.length,cells:normal.sequence.reduce((s,f)=>s+f.directions.reduce((s,d)=>s+d.cells.length,0),0),
  maximumAbsoluteError:maximumError,result:'exact-within-1e-12',input:normal.input,parameters:normal.parameters,
  cacheAsset:{cachePath:'T09/normal/'+id+'.json.gz',sha256:sha(bytes),bytes:bytes.length}},null,2)+'\n');
console.log(JSON.stringify({id,maximumError,durationMs:Date.now()-start}));
