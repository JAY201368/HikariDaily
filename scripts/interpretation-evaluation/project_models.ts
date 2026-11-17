import {mkdirSync,writeFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {resolve} from 'node:path';
import {geometryParameters,json,root,sha} from './run_models';
import {baselineFor,projectPhysical,rawFor} from './model-projection';

const split=process.argv[2]??'calibration';
if(!['calibration','independent'].includes(split))throw Error('INVALID_SPLIT');
const candidates=json(resolve(root,'cohort.json')).candidates.filter((c:{split:string;tier:string})=>c.tier==='initial'&&c.split===split);
const camera=json(resolve(root,'evaluation/camera-support.json'));
const rows=[];
for(const c of candidates){
  const raw=rawFor(c.id), weights=camera.cases.find((r:{caseId:string})=>r.caseId===c.id).cells;
  const variants=[.04,.08,.16].map(brightness=>{
    const p={...structuredClone(geometryParameters),brightnessReference:brightness};
    const projected=projectPhysical(raw,p);
    return {brightnessReference:brightness,overall:projected.overall,frames:projected.frames.map(f=>({
      range:f.range,at:f.at,score:f.score,level:f.level,coverageFraction:f.coverageFraction,
      qualification:f.qualification,cells:f.cells.map((cell,i)=>({...weights[i],score:cell.score,knownScoreLowerBound:cell.knownScore})),
    }))};
  });
  const baseline=baselineFor(c.id);
  rows.push({caseId:c.id,split,rawInput:raw.input,rawParameters:raw.parameters,rawOverall:raw.overall,
    parameterVariants:variants,baseline});
  console.log(JSON.stringify({caseId:c.id,baselineFrames:baseline.frames.length}));
}
mkdirSync(resolve(root,'evaluation'),{recursive:true});
const bytes=JSON.stringify({version:'t09-projected-models-v1',split,labelsRead:false,rows},null,2)+'\n';
writeFileSync(resolve(root,'evaluation',split+'-models.json.gz'),gzipSync(bytes));
console.log(JSON.stringify({rows:rows.length,sha256:sha(bytes),bytes:Buffer.byteLength(bytes)}));
