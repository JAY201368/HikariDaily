/** Offline quantity/scope evidence for a saved run. Does not read any labels. */
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {AIAnalysisSchema,JOURNAL_VALIDATOR_VERSION} from '../../src/server/journal/generation/contracts';
import {validateAIAnalysis} from '../../src/server/journal/generation/validation';
import {parseQuantityText,componentQuantities} from '../../src/server/journal/generation/quantities';
import {analyzeEvidencePhotography} from '../../src/domain/photography/evidence-analysis';
import {calculateSolarEvents} from '../../src/domain/solar';
import {cache,evaluationCache,evidenceFor,json,root,sha} from './run_models';

const id=process.argv[2],series=process.argv[3]??'ai-v5';
if(!id||!/^ai(?:-[a-z0-9-]{1,24})?$/.test(series))throw Error('CASE_AND_VALID_SERIES_REQUIRED');
const path=resolve(root,'evaluation',id+'-'+series+'-analysis-diagnostics.json');
if(existsSync(path))throw Error('DIAGNOSTIC_ALREADY_EXISTS');
const manifest=json(resolve(root,'evaluation',series,id+'.json')),bytes=readFileSync(resolve(cache,manifest.asset.cachePath));
if(sha(bytes)!==manifest.asset.sha256)throw Error('ACTUAL_AI_ARTIFACT_CHANGED');
const actual=JSON.parse(gunzipSync(bytes).toString()),audit=actual.outcome.audit;
if(!audit)throw Error('FAILURE_AUDIT_REQUIRED');
const evidence=evidenceFor(id),solar=calculateSolarEvents(evidence.target.localDate,evidence.target);
const models={schemaVersion:'journal-model-artifact-v1' as const,evidence,solar,
  photography:analyzeEvidencePhotography({evidence,solar,now:evidence.requestedRange.start,pointId:'observer'}),
  sunset:JSON.parse(gunzipSync(readFileSync(resolve(evaluationCache,'normal',id+'.json.gz'))).toString())};
const outputs=audit.outputs.filter((row:{purpose:string})=>row.purpose==='journal-analysis').map((row:{digest:string;output:unknown},index:number)=>{
  const analysis=AIAnalysisSchema.parse(row.output),issues=validateAIAnalysis(analysis,models,audit.knowledge,audit.supportIndex);
  return {index,rawResponseDigest:row.digest,issues,
    sunset:{...analysis.sunset,parsed:parseQuantityText(analysis.sunset.reason)},
    opportunities:analysis.opportunities.map(o=>({...o,parsed:parseQuantityText(o.reason)})),
    tradeoffs:analysis.tradeoffs.map(w=>({...w,parsed:parseQuantityText(w.reason)}))};
});
const fields=['visibility','aerosolOpticalDepth550','directFraction','shortwaveRadiation'];
const result={version:'t09-ai-scope-and-quantity-diagnostics-v1',caseId:id,series,providerCalls:0,independentLabelsRead:false,
  originalArtifactSha256:manifest.asset.sha256,originalStatus:manifest.status,originalFailure:manifest.code,config:manifest.config,
  promptVersion:audit.promptVersion,replayValidatorVersion:JOURNAL_VALIDATOR_VERSION,analysisChecks:audit.analysisChecks,fallbackChecks:audit.checks,
  physical:{overallLevel:models.sunset.overall.level,peakLevel:models.sunset.peak?.level,activeMinutes:models.sunset.overall.activeMinutes,
    colouredAreaMinutes:models.sunset.overall.colouredAreaMinutes,colouredAreaMinutesUnit:'sky-solid-angle fraction times minutes; not event duration'},
  components:models.photography.components.map((component,index)=>({factId:'light:'+index,range:component.range,
    programQuantities:componentQuantities(models,component).filter(quantity=>fields.includes(quantity.field))})),
  windows:models.photography.windows.map(window=>({id:window.id,opportunityId:window.opportunityId,range:window.range,
    durationMinutes:(Date.parse(window.range.end)-Date.parse(window.range.start))/60000,
    remainingDurationMinutes:window.remainingRange?(Date.parse(window.remainingRange.end)-Date.parse(window.remainingRange.start))/60000:null})),outputs,
  sourceSha256:Object.fromEntries(['src/server/journal/generation/validation.ts','src/server/journal/generation/quantities.ts',
    'src/server/journal/generation/quantity-phrases.ts','src/server/journal/generation/contracts.ts','scripts/interpretation-evaluation/diagnose_ai.ts']
    .map(name=>[name,sha(readFileSync(name))]))};
writeFileSync(path,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({path,caseId:id,providerCalls:0,physical:result.physical,outputs:outputs.map((o:{index:number;issues:string[]})=>({index:o.index,issues:o.issues})),
  windows:result.windows.map(window=>({id:window.id,durationMinutes:window.durationMinutes}))}));
