/** Read-only replay of saved actual provider responses against the normal validator. */
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {resolve} from 'node:path';
import {AIAnalysisSchema} from '../../src/server/journal/generation/contracts';
import {validateAIAnalysis} from '../../src/server/journal/generation/validation';
import {analyzeEvidencePhotography} from '../../src/domain/photography/evidence-analysis';
import {calculateSolarEvents} from '../../src/domain/solar';
import {cache,evidenceFor,evaluationCache,json,root,sha} from './run_models';
const id=process.argv[2]??'OLUOL-2022-04-02';
const series=process.env.HIKARI_EVALUATION_AI_SERIES??'ai';
if(!/^ai(?:-[a-z0-9-]{1,24})?$/.test(series))throw Error('INVALID_AI_SERIES');
const reportPath=resolve(root,'evaluation',process.argv[3]??id+'-analysis-validation-issues.json');
if(existsSync(reportPath))throw Error('EXISTING_REPLAY_REPORT_IS_IMMUTABLE_USE_A_NEW_REPORT_NAME');
const manifest=json(resolve(root,'evaluation',series,id+'.json')),bytes=readFileSync(resolve(cache,manifest.asset.cachePath));
if(sha(bytes)!==manifest.asset.sha256)throw Error('ACTUAL_AI_DIGEST_MISMATCH');
const record=JSON.parse(gunzipSync(bytes).toString()),audit=record.outcome.audit;
if(!audit)throw Error('NO_FAILURE_AUDIT');
const evidence=evidenceFor(id),solar=calculateSolarEvents(evidence.target.localDate,evidence.target);
const sunset=JSON.parse(gunzipSync(readFileSync(resolve(evaluationCache,'normal',id+'.json.gz'))).toString());
const models={schemaVersion:'journal-model-artifact-v1' as const,evidence,solar,
  photography:analyzeEvidencePhotography({evidence,solar,now:evidence.requestedRange.start,pointId:'observer'}),sunset};
const outputs=audit.outputs.filter((o:{purpose:string})=>o.purpose==='journal-analysis').map((o:{output:unknown;digest:string})=>{
  const analysis=AIAnalysisSchema.parse(o.output),issues=validateAIAnalysis(analysis,models,audit.knowledge,audit.supportIndex);
  return {digest:o.digest,issues,analysis};
});
const result={version:'t09-actual-ai-validation-replay-v1',caseId:id,actualArtifactSha256:manifest.asset.sha256,
  originalStatus:record.outcome.status,originalFailure:record.outcome.code,originalAuditChecks:audit.checks,
  auditChecksMeaning:'Foundation content checks after the invalid-analysis fallback; independent of AI analysis validity',
  correctionInputs:audit.prompts.map((p:{input:{correction?:unknown}})=>p.input.correction??null),outputs,
  replayIdentity:{parameterVersion:sunset.parameterVersion,evidenceHash:sunset.input.evidenceHash,analysisFunction:'validateAIAnalysis',providerCalls:0}};
writeFileSync(reportPath,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({caseId:id,originalFailure:record.outcome.code,outputs:outputs.map((o:{digest:string;issues:string[]})=>({digest:o.digest,issues:o.issues})),correctionInputs:result.correctionInputs}));
