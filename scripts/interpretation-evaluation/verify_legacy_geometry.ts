/** Historical invalid scoring is replayed only after legal normal-path geometry. */
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {assessPhysicalSunset} from '../../src/domain/photography/sunset-physics';
import {validatePhysicalSunsetParameters,PHYSICAL_SUNSET_PARAMETER_VALIDATION_VERSION} from '../../src/domain/photography/sunset-physics/parameters';
import {calculateSolarEvents} from '../../src/domain/solar';
import {evidenceFor,json,root,normalGeometryParameters} from './run_models';
import {rawFor} from './model-projection';

const id='OLUOL-2022-04-02',evidence=evidenceFor(id),original=rawFor(id),solar=calculateSolarEvents(evidence.target.localDate,evidence.target);
let rejected=false;try{validatePhysicalSunsetParameters(original.parameters);}catch{rejected=true;}
if(!rejected)throw Error('HISTORICAL_CONTRADICTION_WAS_NOT_REJECTED');
const rebuilt=assessPhysicalSunset({evidence,solar,now:evidence.requestedRange.start,pointId:'observer',parameters:normalGeometryParameters});
let maximum=0,layerCount=0;
if(original.sequence.length!==rebuilt.sequence.length)throw Error('GEOMETRY_FRAME_COUNT_CHANGED');
for(let i=0;i<original.sequence.length;i++){
  const a=original.sequence[i],b=rebuilt.sequence[i];
  if(JSON.stringify(a.range)!==JSON.stringify(b.range)||a.coverageFraction!==b.coverageFraction)throw Error('GEOMETRY_TIME_OR_COVERAGE_CHANGED');
  const al=a.directions.flatMap(d=>d.cells.flatMap(c=>c.layers)),bl=b.directions.flatMap(d=>d.cells.flatMap(c=>c.layers));
  for(let j=0;j<al.length;j++){
    layerCount++;
    for(const key of ['radiance','sunPath','viewPath','columnSupportIds','state','unknowns'] as const)
      if(JSON.stringify(al[j][key])!==JSON.stringify(bl[j][key]))throw Error('LAYER_GEOMETRY_OR_SUPPORT_CHANGED:'+key);
    const ar=al[j].radiance,br=bl[j].radiance;
    if(ar&&br)for(let k=0;k<3;k++)maximum=Math.max(maximum,Math.abs(ar[k]-br[k]));
  }
}
const verification=json(resolve(root,'evaluation/normal-calibration-verification.json'));
validatePhysicalSunsetParameters(verification.parameters);
verification.parameterValidationAtOriginalRun??='physical-sunset-parameter-validation-v1';
verification.subsequentParameterValidation={version:PHYSICAL_SUNSET_PARAMETER_VALIDATION_VERSION,cases:verification.rows.length,
  scope:'Validate the shared complete parameter object of32 saved normal cases; original normal inference records and caches unchanged'};
writeFileSync(resolve(root,'evaluation/normal-calibration-verification.json'),JSON.stringify(verification,null,2)+'\n');
writeFileSync(resolve(root,'evaluation/legacy-geometry-rebuild-verification.json'),JSON.stringify({version:'t09-historical-scoring-replay-v2',caseId:id,
  oldInvalidScoringRejected:rejected,normalValidationVersion:PHYSICAL_SUNSET_PARAMETER_VALIDATION_VERSION,
  originalParameters:original.parameters,rebuildParameters:rebuilt.parameters,frames:rebuilt.sequence.length,layers:layerCount,
  maximumRadianceAbsoluteError:maximum,result:'identical-layer-radiance-optical-paths-and-support',
  scoringBoundary:'Historical level/cell settings evaluated only by pure projectPhysical; never sent to normal validator'},null,2)+'\n');
console.log(JSON.stringify({caseId:id,frames:rebuilt.sequence.length,layers:layerCount,maximumRadianceAbsoluteError:maximum,result:'passed'}));
