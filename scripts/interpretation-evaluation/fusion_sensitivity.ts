/** Replays actual analyses through the normal pure fusion; no additional AI call. */
import {writeFileSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {fuseJournalAnalysis,DEFAULT_FUSION_PARAMETERS} from '../../src/domain/photography/fusion';
import {analyzeEvidencePhotography} from '../../src/domain/photography/evidence-analysis';
import type {PhysicalSunsetAssessment} from '../../src/domain/photography/sunset-physics/types';
import type {EvidencePhotographyAnalysis} from '../../src/domain/photography/evidence-types';
import {calculateSolarEvents} from '../../src/domain/solar';
import {AIAnalysisSchema,JOURNAL_VALIDATOR_VERSION} from '../../src/server/journal/generation/contracts';
import {validateAIAnalysis} from '../../src/server/journal/generation/validation';
import {cache,evidenceFor,json,root,assertFrozenParameters} from './run_models';
import {jsonDigest,loadAiEvaluationCase,summarizeOriginalUsage,type RunOrigin} from './ai-records';

const split=process.argv[2]??'calibration',only=process.argv[3];
if(!['calibration','independent'].includes(split))throw Error('SPLIT_REQUIRED');
if(split==='independent')assertFrozenParameters();
const series=existsSync(resolve(root,'evaluation/ai-series.json'))?json(resolve(root,'evaluation/ai-series.json')).series:'ai';
const labels=json(resolve(root,'labels',split+'.json')).labels;
const cohort=json(resolve(root,'evaluation/ai-cohort.json')).orderedCases.filter((c:{split:string})=>c.split===split);
const cases=cohort.filter((c:{id:string})=>!only||c.id===only);
if(!cases.length)throw Error('NO_PREREGISTERED_AI_CASE');
type Variant={weight:number;maximum:number;oneSidedLowerBoundGap:number|null;physicalDelta:number|null;physicalCapTouched:boolean;modelLevel:number|null;[key:string]:unknown};
const rows:Array<Record<string,unknown>&{status:string;originalRun:RunOrigin;newProviderCalls:number;variants:Variant[]}>=[];
for(const c of cases){
  const loaded=loadAiEvaluationCase(resolve(root,'evaluation',series,c.id+'.json'),{cacheRoot:cache,researchRoot:root});
  const {manifest,record,audit}=loaded;
  const evidence=evidenceFor(c.id),solar=calculateSolarEvents(evidence.target.localDate,evidence.target);
  const photography:EvidencePhotographyAnalysis=loaded.models?.photography??analyzeEvidencePhotography({evidence,solar,now:evidence.requestedRange.start,pointId:'observer'});
  // The pure fusion's sunset contract consumes only overall.level/reasons/evidenceIds.
  // On a failed call, those literal normal-model values survive in its actual audit.
  const sunset:PhysicalSunsetAssessment=loaded.models?.sunset??({overall:{level:audit.fusion.sunset.modelLevel},reasons:[audit.fusion.sunset.reason],
    evidenceIds:audit.fusion.sunset.evidenceIds} as PhysicalSunsetAssessment);
  const analysis=loaded.analysis;
  if(manifest.kind==='failed-reference'&&!loaded.trustedLegacy){
    if(manifest.effectiveValidatorVersion!==JOURNAL_VALIDATOR_VERSION||!loaded.checkedOutputs)throw Error('FAILED_REFERENCE_VALIDATOR_MISMATCH');
    loaded.checkedOutputs.forEach((output,index)=>{
      const issues=validateAIAnalysis(AIAnalysisSchema.parse(output.output),loaded.models,loaded.knowledge,loaded.supportIndex);
      if(!issues.length||jsonDigest(issues)!==jsonDigest(record.revalidation.checked[index].issues))throw Error('FAILED_REFERENCE_RESIDUAL_CHANGED');
    });
  }
  if(analysis){
    if((manifest.effectiveValidatorVersion??manifest.validatorVersion)!==JOURNAL_VALIDATOR_VERSION)throw Error('EFFECTIVE_AI_VALIDATOR_MISMATCH');
    const issues=loaded.trustedLegacy?[]:validateAIAnalysis(analysis,loaded.models,loaded.knowledge,loaded.supportIndex);
    if(issues.length)throw Error('SAVED_ANALYSIS_FAILED_CURRENT_VALIDATION:'+issues.join('|'));
  }
  const label=labels.find((l:{caseId:string})=>l.caseId===c.id);
  const lower=label.occurred===true&&label.strength!==null?label.strength+1:null;
  const variants=[];
  for(const weight of [.6,.8,1])for(const maximum of [.2,.4,.8]){
    const parameters={...DEFAULT_FUSION_PARAMETERS,version:'t09-fusion-sensitivity-'+weight+'-'+maximum,
      physicalDeterministicWeight:weight,physicalMaximumDelta:maximum};
    const fused=fuseJournalAnalysis(photography,sunset,analysis,parameters);
    const score=fused.sunset.physicalScore,model=fused.sunset.modelLevel;
    const delta=score===null||model===null?null:score-model;
    if(delta!==null&&Math.abs(delta)>maximum+1e-10)throw Error('PHYSICAL_CAP_BYPASSED');
    if(fused.mainWindowIds.some(id=>!photography.windows.some(w=>w.id===id&&w.qualification==='eligible'&&!w.short&&w.status!=='past')))throw Error('ELIGIBILITY_BYPASSED');
    if(model===null&&score!==null)throw Error('UNKNOWN_PROMOTED');
    const imageTouches=fused.opportunities.filter(o=>Math.abs(o.imageScore-o.modelLevel)>=parameters.imageMaximumDelta-1e-10).length;
    if(fused.opportunities.some(o=>Math.abs(o.imageScore-o.modelLevel)>parameters.imageMaximumDelta+1e-10))throw Error('IMAGE_CAP_BYPASSED');
    variants.push({weight,maximum,modelLevel:model,aiLevel:fused.sunset.aiLevel,fusedPhysicalScore:score,physicalDelta:delta,
      oneSidedLowerBoundGap:score===null||lower===null?null:Math.max(0,lower-score),
      physicalCapTouched:delta!==null&&Math.abs(delta)>=maximum-1e-10,imageCapTouches:imageTouches,
      mainWindowCount:fused.mainWindowIds.length,waitingWindowCount:fused.waitingWindowIds.length,
      unknownPreserved:model!==null||score===null,eligibilityPreserved:true});
  }
  rows.push({caseId:c.id,status:loaded.effectiveStatus,originalStatus:loaded.originalStatus,originalFailure:loaded.originalFailure,
    analysisSource:loaded.analysisSource,actualPromptVersion:manifest.original?.promptVersion??record.promptVersion,effectiveValidatorVersion:JOURNAL_VALIDATOR_VERSION,effectiveArtifactSha256:manifest.asset.sha256,
    originalArtifactSha256:manifest.original?.asset.sha256??manifest.asset.sha256,
    newProviderCalls:loaded.newProviderCalls,originalRun:loaded.origin,analysisDigest:analysis?jsonDigest(analysis):null,
    revalidationChecks:record.revalidation?.checked??null,
    observedWholeWindowOccurred:label.occurred,observedStrength:label.strength,
    observedStrengthIsLowerBound:label.strengthIsLowerBound,lowerBoundLevel:lower,variants});
}
const grid=[.6,.8,1].flatMap(weight=>[.2,.4,.8].map(maximum=>{
  const selected=rows.map(r=>r.variants.find(v=>v.weight===weight&&v.maximum===maximum)!);
  const gaps=selected.flatMap(v=>v.oneSidedLowerBoundGap===null?[]:[v.oneSidedLowerBoundGap]);
  return {weight,maximum,gapDenominator:gaps.length,meanOneSidedLowerBoundGap:gaps.length?gaps.reduce((a,b)=>a+b,0)/gaps.length:null,
    meanAbsolutePhysicalDelta:selected.reduce((sum,v)=>sum+Math.abs(v.physicalDelta??0),0)/selected.length,
    physicalCapTouches:selected.filter(v=>v.physicalCapTouched).length,unknownCases:selected.filter(v=>v.modelLevel===null).length};
}));
writeFileSync(resolve(root,'evaluation',only?split+'-'+series+'-fusion-sensitivity-'+only+'.json':split+'-fusion-sensitivity.json'),JSON.stringify({version:'t09-actual-ai-fusion-sensitivity-v2',split,series,
  expectedCases:cohort.length,evaluatedCases:cases.length,completeCohort:cases.length===cohort.length,
  originalUsage:summarizeOriginalUsage(rows.map(row=>row.originalRun)),newProviderCalls:rows.reduce((sum,row)=>sum+row.newProviderCalls,0),
  successes:rows.filter(r=>r.status==='succeeded').length,failures:rows.filter(r=>r.status!=='succeeded').length,
  parameters:DEFAULT_FUSION_PARAMETERS,decision:'Retain engineering defaults; one-sided lower bounds cannot identify bidirectional error optimum',
  grid,rows},null,2)+'\n');
if(split==='calibration'&&!only)writeFileSync(resolve(root,'evaluation/fusion-parameters.json'),JSON.stringify(DEFAULT_FUSION_PARAMETERS,null,2)+'\n');
console.log(JSON.stringify({split,cases:rows.length,successes:rows.filter(r=>r.status==='succeeded').length,grid}));
