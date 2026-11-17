/** Fixed T08 trusted analysis boundary. No labels or observer images are loaded. */
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
import {z} from 'zod';
import {analyzeJournalEvidence,JournalGenerationError} from '../../src/server/journal/generation/service';
import {JOURNAL_PROMPT_VERSION,JOURNAL_VALIDATOR_VERSION} from '../../src/server/journal/generation/contracts';
import {generateStructured,getSiteConfigView} from '../../src/server/journal/model';
import {calculateSolarEvents} from '../../src/domain/solar';
import {PHYSICAL_SUNSET_PARAMETER_VALIDATION_VERSION} from '../../src/domain/photography/sunset-physics/parameters';
import {evidenceFor,evaluationCache,json,root,sha,assertFrozenParameters} from './run_models';
import {prepareRuntimeDiagnostics,readRuntimeDiagnostics} from './runtime_diagnostics';
import {createPublicStateGuard,guardedInvocation} from './public_state_guard';
import {publicEvaluationState} from './snapshot_external';

const split=process.argv[2]??'calibration', only=process.argv[3];
const series=process.env.HIKARI_EVALUATION_AI_SERIES??'ai';
if(!/^ai(?:-[a-z0-9-]{1,24})?$/.test(series))throw Error('INVALID_AI_SERIES');
const runTag=Date.now().toString(36);
if(!['calibration','independent'].includes(split))throw Error('SPLIT_REQUIRED');
const frozen=split==='independent'?assertFrozenParameters():null;
const cohortFile=resolve(root,'evaluation/ai-cohort.json'),cohort=json(cohortFile);
const seriesRecord=json(resolve(root,'evaluation',series,'series.json'));
if(seriesRecord.executionState!=='ready-for-provider-calls')throw Error('AI_SERIES_NOT_RELEASED_FOR_PROVIDER_CALLS');
if(seriesRecord.promptVersion!==JOURNAL_PROMPT_VERSION||seriesRecord.validatorVersion!==JOURNAL_VALIDATOR_VERSION)throw Error('AI_SERIES_VERSION_CHANGED');
for(const [name,digest] of Object.entries(seriesRecord.sourceSha256))if(sha(readFileSync(name))!==digest)throw Error('AI_SERIES_SOURCE_CHANGED:'+name);
const external=seriesRecord.externalRuntimeContract as {path:string;sha256:string}|undefined;
if(!external||!/^evaluation\/[a-zA-Z0-9./_-]+\.json$/.test(external.path)||external.path.split('/').includes('..')||!/^[a-f0-9]{64}$/.test(external.sha256))
  throw Error('EVALUATION_PUBLIC_STATE_CONTRACT_REQUIRED');
const contractPath=resolve(root,external.path);
if(process.env.HIKARI_EVALUATION_EXTERNAL_CONTRACT&&resolve(process.env.HIKARI_EVALUATION_EXTERNAL_CONTRACT)!==contractPath)throw Error('EVALUATION_EXTERNAL_CONTRACT_PATH_CHANGED');
if(frozen&&frozen.sealedFiles[external.path]!==external.sha256)throw Error('EXTERNAL_CONTRACT_NOT_IN_PARAMETER_FREEZE');
const parameters=json(resolve(root,'evaluation/physical-parameters.json'));
const config=await getSiteConfigView();
if(config.model!=='gpt-6-luna'||config.effort!=='max'||!config.enabled)throw Error('PRE_REGISTERED_SITE_MODEL_NOT_AVAILABLE');
mkdirSync(resolve(root,'evaluation',series),{recursive:true});mkdirSync(resolve(evaluationCache,series),{recursive:true});
let stopAfterCurrent=false;
process.on('SIGTERM',()=>{stopAfterCurrent=true;});
process.on('SIGINT',()=>{stopAfterCurrent=true;});
for(const row of cohort.orderedCases.filter((c:{split:string;id:string})=>c.split===split&&(!only||c.id===only))){
  if(stopAfterCurrent)break;
  const manifestPath=resolve(root,'evaluation',series,row.id+'.json');
  if(existsSync(manifestPath)){console.log(JSON.stringify({caseId:row.id,cached:true}));continue;}
  const evidence=evidenceFor(row.id),solar=calculateSolarEvents(evidence.target.localDate,evidence.target),start=Date.now();
  const diagnostic=seriesRecord.diagnosticTracing?prepareRuntimeDiagnostics(resolve(evaluationCache,series,row.id+'-'+runTag+'-diagnostics')):null;
  if(diagnostic)process.env.HIKARI_CODEX_SUPERVISOR_PATH=diagnostic.supervisorPath;
  const captured:unknown[]=[];
  const publicGuard=createPublicStateGuard({contractPath,contractSha256:external.sha256,readState:publicEvaluationState});
  const saveProgress=()=>writeFileSync(resolve(evaluationCache,series,row.id+'-'+runTag+'-progress.json.gz'),gzipSync(JSON.stringify({caseId:row.id,
    startedAt:new Date(start).toISOString(),cohortSha256:sha(readFileSync(cohortFile)),captured})));
  let outcome:unknown;
  try{
    const result=await analyzeJournalEvidence({evidence,solar,now:evidence.requestedRange.start,pointId:'observer',configVersion:config.version,
      requestId:'t09-'+runTag+'-'+row.id,sunsetParameters:parameters}, {model:async request=>{
        const envelope={purpose:request.purpose,promptVersion:request.promptVersion,input:request.input,instructions:request.instructions,
          outputSchema:z.toJSONSchema(request.outputSchema)};
        return guardedInvocation(publicGuard,()=>generateStructured(request),settlement=>{
          if(settlement.kind==='succeeded')captured.push({envelope,result:settlement.result});
          else captured.push({envelope,errorCode:(settlement.error as {code?:string}).code??'unknown',execution:(settlement.error as {execution?:unknown}).execution??null});
          saveProgress();
        },settlement=>{
          if(settlement.kind==='failed')return (settlement.error as {execution?:unknown}).execution;
          const {output,...execution}=settlement.result;return execution;
        });
      }});
    outcome={status:'succeeded',result};
  }catch(error){const guardFailure=publicGuard.checks.find(check=>!check.passed)?.failureCode;
    outcome={status:'failed',code:guardFailure??(error instanceof JournalGenerationError?error.code:(error as {code?:string}).code??'unknown'),
      programFailure:guardFailure&&error instanceof JournalGenerationError?error.code:null,audit:error instanceof JournalGenerationError?error.audit??null:null};}
  const record={version:'t09-ai-actual-run-v1',physicalParameterValidationVersion:PHYSICAL_SUNSET_PARAMETER_VALIDATION_VERSION,caseId:row.id,split,series,runTag,cohortSha256:sha(readFileSync(cohortFile)),
    promptVersion:JOURNAL_PROMPT_VERSION,validatorVersion:JOURNAL_VALIDATOR_VERSION,seriesManifestSha256:sha(readFileSync(resolve(root,'evaluation',series,'series.json'))),
    physicalSelectionSha256:sha(readFileSync(resolve(root,'evaluation/physical-parameters.json'))),
    startedAt:new Date(start).toISOString(),finishedAt:new Date().toISOString(),durationMs:Date.now()-start,config,captured,outcome,
    runtimeDiagnostics:diagnostic?{...diagnostic,invocations:readRuntimeDiagnostics(diagnostic.directory)}:null,publicStateChecks:publicGuard.checks};
  const bytes=gzipSync(JSON.stringify(record));
  const target=resolve(evaluationCache,series,row.id+'-'+runTag+'.json.gz');writeFileSync(target,bytes);
  const o=outcome as {status:string;code?:string;result?:{runs:unknown[];calls:number;analysis:unknown;versions:unknown};audit?:{attempts:unknown[];runs?:unknown[]}};
  writeFileSync(manifestPath,JSON.stringify({version:record.version,physicalParameterValidationVersion:record.physicalParameterValidationVersion,caseId:row.id,split,series,runTag,cohortSha256:record.cohortSha256,
    promptVersion:record.promptVersion,validatorVersion:record.validatorVersion,seriesManifestSha256:record.seriesManifestSha256,newProviderCalls:captured.length,
    physicalSelectionSha256:record.physicalSelectionSha256,durationMs:record.durationMs,config,
    status:o.status,code:o.code??null,runs:o.result?.runs??o.audit?.runs??null,calls:o.result?.calls??captured.length,
    attempts:o.audit?.attempts??null,analysis:o.result?.analysis??null,versions:o.result?.versions??null,
    runtimeDiagnostics:record.runtimeDiagnostics,
    publicStateChecks:record.publicStateChecks,
    asset:{cachePath:'T09/'+series+'/'+row.id+'-'+runTag+'.json.gz',sha256:sha(bytes),bytes:bytes.length}},null,2)+'\n');
  console.log(JSON.stringify({caseId:row.id,status:o.status,code:o.code,durationMs:record.durationMs,calls:captured.length}));
  if(o.status==='failed'&&o.code!=='invalid-analysis'){
    console.log(JSON.stringify({queuePaused:true,caseId:row.id,code:o.code}));
    process.exitCode=2;
    break;
  }
}
process.exit(process.exitCode??0);
