/** Immutable actual-response references and usage accounting. No provider access. */
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve,sep} from 'node:path';
import {gunzipSync} from 'node:zlib';
import type {AIAnalysis,ModelArtifact} from '../../src/server/journal/generation/contracts';
import {ModelArtifactSchema} from '../../src/server/journal/generation/contracts';
import {analyzeEvidencePhotography} from '../../src/domain/photography/evidence-analysis';
import {revalidateLegacyQuantityAnalysis} from '../../src/server/journal/generation/legacy-quantity-revalidation';

export const sha256=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
export const jsonDigest=(value:unknown)=>sha256(JSON.stringify(value));
export type SavedOutput={digest:string;output:unknown;rawOutput?:unknown};
export type CheckedResponse={index:number;digest:string;decodedDigest:string;issues:string[]};
export function firstPassingResponse(outputs:SavedOutput[],validate:(output:unknown)=>string[]) {
  const checked=outputs.map((output,index)=>{
    if(jsonDigest(output.rawOutput??output.output)!==output.digest)throw Error('ORIGINAL_RESPONSE_DIGEST_CHANGED');
    return {index,digest:output.digest,decodedDigest:jsonDigest(output.output),issues:validate(output.output)};
  });
  const selected=checked.find(row=>row.issues.length===0);
  return {checked,selected:selected?{index:selected.index,digest:selected.digest,decodedDigest:selected.decodedDigest,analysis:outputs[selected.index].output as AIAnalysis}:null};
}
export function validateRevalidationSelection(outputs:SavedOutput[],checked:CheckedResponse[],selectedIndex:number|null){
  if(checked.length!==outputs.length||outputs.length===0)throw Error('REVALIDATION_CHECK_COVERAGE_CHANGED');
  checked.forEach((row,index)=>{
    const output=outputs[index];
    if(row.index!==index||row.digest!==output.digest||row.digest!==jsonDigest(output.rawOutput??output.output)||row.decodedDigest!==jsonDigest(output.output)||
      !Array.isArray(row.issues)||row.issues.some(issue=>typeof issue!=='string'))throw Error('REVALIDATION_CHECKED_RESPONSE_CHANGED');
  });
  if((checked.find(row=>row.issues.length===0)?.index??null)!==selectedIndex)throw Error('REVALIDATION_SELECTION_DOES_NOT_MATCH_CHECKS');
  return selectedIndex===null?null:outputs[selectedIndex].output as AIAnalysis;
}
type Run={usage:{inputTokens:number|null;outputTokens:number|null;totalTokens:number|null}|null;[key:string]:unknown};
export type RunOrigin={runIdentity:string;providerCalls:number;runs:Run[]};
export function summarizeOriginalUsage(origins:RunOrigin[]) {
  const unique=new Map<string,RunOrigin>();
  for(const origin of origins){
    const previous=unique.get(origin.runIdentity);
    if(previous&&jsonDigest(previous)!==jsonDigest(origin))throw Error('CONFLICTING_ORIGINAL_RUN_ACCOUNTING');
    unique.set(origin.runIdentity,origin);
  }
  const rows=[...unique.values()],runs=rows.flatMap(row=>row.runs);
  const missingExecutions=rows.reduce((sum,row)=>sum+Math.max(0,row.providerCalls-row.runs.length),0);
  const knownInputTokens=runs.reduce((sum,run)=>sum+(run.usage?.inputTokens??0),0);
  const knownOutputTokens=runs.reduce((sum,run)=>sum+(run.usage?.outputTokens??0),0);
  const knownTotalTokens=runs.reduce((sum,run)=>sum+(run.usage?.totalTokens??0),0);
  const unknownUsageRuns=missingExecutions+runs.filter(run=>run.usage?.totalTokens==null).length;
  return {originalRunCount:rows.length,providerCalls:rows.reduce((sum,row)=>sum+row.providerCalls,0),
    inputTokens:missingExecutions||runs.some(run=>run.usage?.inputTokens==null)?null:knownInputTokens,
    outputTokens:missingExecutions||runs.some(run=>run.usage?.outputTokens==null)?null:knownOutputTokens,
    totalTokens:unknownUsageRuns?null:knownTotalTokens,knownInputTokens,knownOutputTokens,knownTotalTokens,
    unknownUsageRuns,usageComplete:unknownUsageRuns===0,runIdentities:rows.map(row=>row.runIdentity)};
}
function assetBytes(cacheRoot:string,asset:{cachePath:string;sha256:string}) {
  const base=resolve(cacheRoot),path=resolve(base,asset.cachePath);
  if(!path.startsWith(base+sep))throw Error('AI_ASSET_OUTSIDE_CACHE');
  const bytes=readFileSync(path);
  if(sha256(bytes)!==asset.sha256)throw Error('ACTUAL_AI_ARTIFACT_CHANGED');
  return bytes;
}
/** Research manifests are private trusted records; all referenced originals are
 * checked before their decoded analysis can reach pure fusion. */
export function loadAiEvaluationCase(manifestPath:string,paths:{cacheRoot:string;researchRoot:string}) {
  const manifest=JSON.parse(readFileSync(manifestPath,'utf8'));
  const record=JSON.parse(gunzipSync(assetBytes(paths.cacheRoot,manifest.asset)).toString());
  if(manifest.kind==='revalidated-reference'||manifest.kind==='failed-reference'){
    if(!['t09-ai-revalidation-v1','t09-ai-revalidation-v2','t09-ai-revalidation-v3'].includes(record.version)||record.newProviderCalls!==0||manifest.newProviderCalls!==0)throw Error('INVALID_REVALIDATION_IDENTITY');
    const original=record.original;
    if(jsonDigest(original)!==jsonDigest(manifest.original))throw Error('REVALIDATION_REFERENCE_CHANGED');
    const originalManifestBytes=readFileSync(resolve(paths.researchRoot,original.manifest.path));
    if(sha256(originalManifestBytes)!==original.manifest.sha256)throw Error('ORIGINAL_AI_MANIFEST_CHANGED');
    const originalManifest=JSON.parse(originalManifestBytes.toString());
    if(jsonDigest(originalManifest.asset)!==jsonDigest(original.asset))throw Error('ORIGINAL_AI_ASSET_REFERENCE_CHANGED');
    const originalRecord=JSON.parse(gunzipSync(assetBytes(paths.cacheRoot,original.asset)).toString());
    if(original.runIdentity!==[originalRecord.series,originalRecord.runTag,originalRecord.caseId].join('/')||
      original.calls!==originalManifest.calls||jsonDigest(original.runs)!==jsonDigest(originalManifest.runs))throw Error('ORIGINAL_RUN_ACCOUNTING_CHANGED');
    const audit=originalRecord.outcome.audit;
    const decodedOutputs=audit.outputs.filter((row:{purpose:string})=>row.purpose==='journal-analysis');
    const rawOutputs=originalRecord.captured.filter((row:{envelope:{purpose:string};result?:unknown})=>row.envelope.purpose==='journal-analysis'&&row.result);
    const outputs:SavedOutput[]=decodedOutputs.map((row:SavedOutput,index:number)=>({...row,rawOutput:rawOutputs[index]?.result.output}));
    if(outputs.some(row=>row.rawOutput===undefined))throw Error('ORIGINAL_RAW_RESPONSE_MISSING');
    const analysis=validateRevalidationSelection(outputs,record.revalidation.checked,record.revalidation.responseIndex);
    const effectiveStatus=analysis?'succeeded':'failed';
    if(manifest.effectiveStatus!==effectiveStatus||(manifest.kind==='failed-reference')!==(analysis===null)||
      jsonDigest(record.revalidation.analysis)!==jsonDigest(analysis))throw Error('REVALIDATION_EFFECTIVE_STATUS_CHANGED');
    if(analysis&&(outputs[record.revalidation.responseIndex].digest!==record.revalidation.responseDigest||
      jsonDigest(analysis)!==record.revalidation.decodedAnalysisDigest))
      throw Error('REVALIDATED_ANALYSIS_IS_NOT_ORIGINAL_RESPONSE');
    const context=record.originalContext,compact=['t09-ai-revalidation-v2','t09-ai-revalidation-v3'].includes(record.version);
    for(const [name,value] of Object.entries({supportIndex:audit.supportIndex,prompts:audit.prompts,knowledge:audit.knowledge,config:originalRecord.config}))
      if(jsonDigest(value)!==(compact?context[name+'Digest']:jsonDigest(context[name])))throw Error('REVALIDATION_CONTEXT_CHANGED:'+name);
    let models=record.models as ModelArtifact;
    if(compact){
      const refs=record.modelReferences;
      const evidence=JSON.parse(gunzipSync(assetBytes(paths.cacheRoot,refs.evidenceAsset)).toString());
      const sunset=JSON.parse(gunzipSync(assetBytes(paths.cacheRoot,refs.sunsetAsset)).toString());
      const {solar,now,pointId,evidenceId}=context.input;
      if(evidence.id!==evidenceId)throw Error('REVALIDATION_INPUT_CHANGED');
      const photography=analyzeEvidencePhotography({evidence,solar,now,pointId});
      const rebuilt={schemaVersion:'journal-model-artifact-v1' as const,evidence,solar,photography,sunset};
      models=record.version==='t09-ai-revalidation-v3'?ModelArtifactSchema.parse(rebuilt):rebuilt;
      if(jsonDigest(models.photography)!==refs.photographyDigest)throw Error('REVALIDATION_PHOTOGRAPHY_CHANGED');
    }
    const trustedLegacy=record.version==='t09-ai-revalidation-v3';
    if(trustedLegacy){
      const bindings=record.legacyCompatibility.bindings;
      if(bindings.length!==outputs.length)throw Error('LEGACY_BINDING_COVERAGE_CHANGED');
      bindings.forEach((binding:{index:number;manifest:Parameters<typeof revalidateLegacyQuantityAnalysis>[2];validation:unknown},index:number)=>{
        if(binding.index!==index||binding.manifest.responseIndex!==index)throw Error('LEGACY_BINDING_ORDER_CHANGED');
        const result=revalidateLegacyQuantityAnalysis(assetBytes(paths.cacheRoot,original.asset),models,binding.manifest);
        if(jsonDigest(result)!==jsonDigest(binding.validation)||jsonDigest(result.issues)!==jsonDigest(record.revalidation.checked[index].issues))
          throw Error('LEGACY_REVALIDATION_RESULT_CHANGED');
      });
    }
    const origin:RunOrigin={runIdentity:original.runIdentity,providerCalls:originalManifest.calls,runs:originalManifest.runs};
    return {manifest,record,analysis,models,checkedOutputs:outputs,
      knowledge:audit.knowledge,supportIndex:audit.supportIndex,audit,effectiveStatus,originalStatus:originalRecord.outcome.status,
      originalFailure:originalRecord.outcome.code??null,analysisSource:trustedLegacy?'trusted-legacy-v4-revalidation':'offline-revalidation',trustedLegacy,newProviderCalls:0,origin};
  }
  if(record.caseId!==manifest.caseId||record.runTag!==manifest.runTag||record.series!==manifest.series)throw Error('ACTUAL_AI_RUN_IDENTITY_CHANGED');
  const result=record.outcome.result,audit=record.outcome.audit;
  // Earliest historical records predate series/runTag fields; their immutable
  // asset digest is the actual available run identity, never an invented tag.
  const origin:RunOrigin={runIdentity:record.series&&record.runTag?[record.series,record.runTag,record.caseId].join('/'):'legacy-asset/'+manifest.asset.sha256,
    providerCalls:manifest.calls,runs:manifest.runs??[]};
  return {manifest,record,analysis:(result?.analysis??null) as AIAnalysis|null,models:result?.models??null,checkedOutputs:null,
    knowledge:result?.knowledge??audit?.knowledge??[],supportIndex:result?.supportIndex??audit?.supportIndex??{},audit,
    effectiveStatus:record.outcome.status,originalStatus:record.outcome.status,originalFailure:record.outcome.code??null,
    analysisSource:'actual-provider-run',trustedLegacy:false,newProviderCalls:record.captured.length,origin};
}
