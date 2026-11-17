/** Revalidate frozen responses in their original order. Zero provider calls. */
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {gzipSync,gunzipSync} from 'node:zlib';
import {ModelArtifactSchema,JOURNAL_PROMPT_VERSION,JOURNAL_VALIDATOR_VERSION} from '../../src/server/journal/generation/contracts';
import {createLegacyQuantityManifest,revalidateLegacyQuantityAnalysis,type LegacyQuantityCorrection} from '../../src/server/journal/generation/legacy-quantity-revalidation';
import {analyzeEvidencePhotography} from '../../src/domain/photography/evidence-analysis';
import {calculateSolarEvents} from '../../src/domain/solar';
import {cache,evaluationCache,evidenceFor,json,root,sha} from './run_models';
import {firstPassingResponse,jsonDigest} from './ai-records';

const id=process.argv[2]??'OLUOL-2022-04-02',originalSeries=process.argv[3]??'ai-v4',series=process.argv[4]??'ai-v5';
if(![originalSeries,series].every(value=>/^ai(?:-[a-z0-9-]{1,24})?$/.test(value)))throw Error('INVALID_AI_SERIES');
const target=resolve(root,'evaluation',series,id+'.json');
if(existsSync(target))throw Error('REVALIDATED_REFERENCE_ALREADY_EXISTS');
const seriesRecord=json(resolve(root,'evaluation',series,'series.json'));
if(seriesRecord.promptVersion!==JOURNAL_PROMPT_VERSION||seriesRecord.validatorVersion!==JOURNAL_VALIDATOR_VERSION)throw Error('REVALIDATION_VERSION_MISMATCH');
const sourceSha256:Record<string,string>=seriesRecord.sourceSha256;
for(const [name,digest] of Object.entries(sourceSha256))if(sha(readFileSync(name))!==digest)throw Error('REVALIDATION_SOURCE_CHANGED:'+name);
const originalManifestPath=resolve(root,'evaluation',originalSeries,id+'.json'),originalManifestBytes=readFileSync(originalManifestPath);
const manifest=JSON.parse(originalManifestBytes.toString()),originalBytes=readFileSync(resolve(cache,manifest.asset.cachePath));
if(sha(originalBytes)!==manifest.asset.sha256)throw Error('ORIGINAL_AI_DIGEST_CHANGED');
const originalRecord=JSON.parse(gunzipSync(originalBytes).toString()),audit=originalRecord.outcome.audit;
if(!audit||audit.promptVersion!=='journal-prompts-v4')throw Error('ORIGINAL_PROMPT_IS_NOT_TRUSTED_LEGACY_V4');
if(sha(readFileSync(resolve(root,'evaluation/physical-parameters.json')))!==manifest.physicalSelectionSha256)throw Error('ORIGINAL_PARAMETERS_CHANGED');
if(sha(readFileSync(resolve(root,'evaluation/ai-cohort.json')))!==manifest.cohortSha256)throw Error('ORIGINAL_COHORT_CHANGED');
const evidence=evidenceFor(id),solar=calculateSolarEvents(evidence.target.localDate,evidence.target);
const sunset=JSON.parse(gunzipSync(readFileSync(resolve(evaluationCache,'normal',id+'.json.gz'))).toString());
const models=ModelArtifactSchema.parse({schemaVersion:'journal-model-artifact-v1',evidence,solar,
  photography:analyzeEvidencePhotography({evidence,solar,now:evidence.requestedRange.start,pointId:'observer'}),sunset});
const started=Date.now();
const rawOutputs=originalRecord.captured.filter((row:{envelope:{purpose:string};result?:unknown})=>row.envelope.purpose==='journal-analysis'&&row.result);
const outputs=audit.outputs.filter((output:{purpose:string})=>output.purpose==='journal-analysis')
  .map((output:{digest:string;output:unknown},index:number)=>({...output,rawOutput:rawOutputs[index]?.result.output}));
if(outputs.some((output:{rawOutput:unknown})=>output.rawOutput===undefined))throw Error('ORIGINAL_RAW_RESPONSE_MISSING');
const correctionsPath='tests/fixtures/journal-generation/legacy-v4-corrections.json';
const correctionsBytes=readFileSync(correctionsPath),approved=JSON.parse(correctionsBytes.toString());
if(id==='OLUOL-2022-05-02'&&sha(originalBytes)!==approved.artifactSha256)throw Error('APPROVED_LEGACY_ARTIFACT_CHANGED');
const legacyBindings=outputs.map((_output:unknown,index:number)=>{
  const reviewed=sha(originalBytes)===approved.artifactSha256?approved.responses.find((row:{index:number})=>row.index===index):null;
  if(reviewed&&reviewed.wireDigest!==outputs[index].digest)throw Error('APPROVED_LEGACY_WIRE_CHANGED');
  const binding=createLegacyQuantityManifest(originalBytes,index,models,(reviewed?.corrections??[]) as LegacyQuantityCorrection[]);
  const result=revalidateLegacyQuantityAnalysis(originalBytes,models,binding);
  return {index,manifest:binding,validation:result};
});
let response=0;
const selection=firstPassingResponse(outputs,()=>legacyBindings[response++].validation.issues);
const selected=selection.selected,effectiveStatus=selected?'succeeded':'failed';
const original={manifest:{path:'evaluation/'+originalSeries+'/'+id+'.json',sha256:sha(originalManifestBytes)},asset:manifest.asset,
  runIdentity:[originalRecord.series,originalRecord.runTag,id].join('/'),status:manifest.status,failure:manifest.code,
  calls:manifest.calls,runs:manifest.runs,durationMs:manifest.durationMs,promptVersion:audit.promptVersion,config:originalRecord.config};
const sunsetBytes=readFileSync(resolve(evaluationCache,'normal',id+'.json.gz'));
const record={version:'t09-ai-revalidation-v3',caseId:id,split:manifest.split,series,newProviderCalls:0,original,
  originalContext:{supportIndexDigest:jsonDigest(audit.supportIndex),knowledgeDigest:jsonDigest(audit.knowledge),promptsDigest:jsonDigest(audit.prompts),configDigest:jsonDigest(originalRecord.config),
    semanticSource:'Original immutable artifact referenced above contains the exact prompts, inputs, supportIndex, knowledge and configuration',
    input:{evidenceAsset:json(resolve(root,'exports-spatial',id+'.json')).asset,evidenceId:evidence.id,now:evidence.requestedRange.start,pointId:'observer',solar,
      physicalParametersSha256:manifest.physicalSelectionSha256}},
  modelReferences:{evidenceAsset:json(resolve(root,'exports-spatial',id+'.json')).asset,
    sunsetAsset:{cachePath:'T09/normal/'+id+'.json.gz',sha256:sha(sunsetBytes),bytes:sunsetBytes.length},photographyDigest:jsonDigest(models.photography)},
  legacyCompatibility:{version:'legacy-v4-quantity-revalidation-v1',correctionsSource:{path:correctionsPath,sha256:sha(correctionsBytes)},bindings:legacyBindings},
  revalidation:{validatorVersion:JOURNAL_VALIDATOR_VERSION,promptVersion:audit.promptVersion,currentGenerationPromptVersion:JOURNAL_PROMPT_VERSION,sourceSha256,effectiveStatus,
    checked:selection.checked,selected:selected?{index:selected.index,digest:selected.digest,decodedDigest:selected.decodedDigest}:null,
    responseIndex:selected?.index??null,responseDigest:selected?.digest??null,decodedAnalysisDigest:selected?.decodedDigest??null,analysis:selected?.analysis??null,
    selectionRule:'first passing original response in original order; no resampling',revalidatedAt:new Date().toISOString(),durationMs:Date.now()-started}};
const bytes=gzipSync(JSON.stringify(record)),name=id+'-revalidation-'+JOURNAL_VALIDATOR_VERSION+'.json.gz';
mkdirSync(resolve(evaluationCache,series),{recursive:true});
const assetPath=resolve(evaluationCache,series,name);if(existsSync(assetPath))throw Error('REVALIDATION_ASSET_ALREADY_EXISTS');
writeFileSync(assetPath,bytes);
const result={version:'t09-ai-effective-case-v2',kind:selected?'revalidated-reference':'failed-reference',caseId:id,split:manifest.split,series,status:'revalidated',effectiveStatus,
  original,newProviderCalls:0,calls:0,runs:[],originalRunIdentity:original.runIdentity,cohortSha256:manifest.cohortSha256,physicalSelectionSha256:manifest.physicalSelectionSha256,
  effectivePromptVersion:audit.promptVersion,effectiveValidatorVersion:JOURNAL_VALIDATOR_VERSION,compatibilityVersion:record.legacyCompatibility.version,responseIndex:selected?.index??null,responseDigest:selected?.digest??null,decodedAnalysisDigest:selected?.decodedDigest??null,
  checked:selection.checked,selected:record.revalidation.selected,
  sourceIdentity:jsonDigest(sourceSha256),asset:{cachePath:'T09/'+series+'/'+name,sha256:sha(bytes),bytes:bytes.length}};
mkdirSync(resolve(root,'evaluation',series),{recursive:true});writeFileSync(target,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({caseId:id,kind:result.kind,newProviderCalls:0,originalRunIdentity:original.runIdentity,responseIndex:result.responseIndex,
  responseDigest:result.responseDigest,checked:selection.checked,asset:result.asset}));
