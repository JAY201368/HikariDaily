import {describe,expect,it,vi} from 'vitest';
vi.mock('server-only',()=>({}));
import {readFileSync} from 'node:fs';
import {assessSunsetOpportunity} from '../../src/domain/photography/sunset';
import {createSunsetSamplingPlan,SUNSET_MODEL_VERSION,SUNSET_SOURCE_ID,type SunsetCloudField} from '../../src/domain/photography/sunset-input';
import {createDayHours} from '../../src/domain/time';
import {PHOTO_NOW,photoDay,photoSolar} from '../fixtures/photography-synthetic';
import {frozenAssessFrame} from '../../scripts/interpretation-evaluation/frozen-baseline';
import {DEFAULT_PHYSICAL_SUNSET_PARAMETERS,validatePhysicalSunsetParameters} from '../../src/domain/photography/sunset-physics/parameters';
import {baselineContributions} from '../../scripts/interpretation-evaluation/baseline-contributions';
import {baselineAngularProjection} from '../../scripts/interpretation-evaluation/baseline-angular';
import {firstPassingResponse,jsonDigest,summarizeOriginalUsage,validateRevalidationSelection} from '../../scripts/interpretation-evaluation/ai-records';
import {validateFrozenExecutionIdentity} from '../../scripts/interpretation-evaluation/independent_execution';
import {createHash} from 'node:crypto';

describe('T09 frozen independent execution boundary',()=>{
  it('requires the declared root, cwd, loaded module and frozen parameter identity to agree',()=>{
    const manifestBytes=Buffer.from(JSON.stringify({version:'t09-execution-snapshot-v1',parameterFreezeSha256:'parameters'}));
    const root='/snapshots/'+createHash('sha256').update(manifestBytes).digest('hex');
    const input={declaredRoot:root,currentRoot:root,moduleRoot:root,manifestBytes,freezeSha256:'parameters'};
    expect(()=>validateFrozenExecutionIdentity(input)).not.toThrow();
    expect(()=>validateFrozenExecutionIdentity({...input,declaredRoot:null})).toThrow('INDEPENDENT_EXECUTION_REQUIRES_FROZEN_ROOT');
    expect(()=>validateFrozenExecutionIdentity({...input,moduleRoot:'/live/worktree'})).toThrow('INDEPENDENT_EXECUTION_REQUIRES_FROZEN_ROOT');
    expect(()=>validateFrozenExecutionIdentity({...input,freezeSha256:'changed'})).toThrow('INDEPENDENT_EXECUTION_SNAPSHOT_BINDING_CHANGED');
  });
});

describe('T09 immutable AI revalidation',()=>{
  it('selects the earliest passing original response without selecting a later preferred answer',()=>{
    const values=[{n:0},{n:1}],outputs=values.map(output=>({output,digest:jsonDigest(output)}));
    const both=firstPassingResponse(outputs,()=>[]);
    expect(both.selected!.index).toBe(0);expect(both.checked.map(row=>row.issues)).toEqual([[],[]]);
    expect(firstPassingResponse(outputs,value=>(value as {n:number}).n===0?['wrong-citation']:[]).selected!.index).toBe(1);
    const raw={id:'o0'},decoded={id:'opportunity:stable'};
    expect(firstPassingResponse([{output:decoded,rawOutput:raw,digest:jsonDigest(raw)}],()=>[]).selected!.decodedDigest).toBe(jsonDigest(decoded));
    expect(()=>firstPassingResponse([{...outputs[0],digest:'changed'}],()=>[])).toThrow('ORIGINAL_RESPONSE_DIGEST_CHANGED');
  });
  it('preserves a failed reference with both checked responses and no selected analysis',()=>{
    const outputs=[{id:0},{id:1}].map(output=>({output,digest:jsonDigest(output)}));
    const failed=firstPassingResponse(outputs,value=>[(value as {id:number}).id===0?'wrong-duration':'wrong-citation']);
    expect(failed.selected).toBeNull();expect(failed.checked).toHaveLength(2);
    expect(validateRevalidationSelection(outputs,failed.checked,null)).toBeNull();
    expect(()=>validateRevalidationSelection(outputs,failed.checked,0)).toThrow('REVALIDATION_SELECTION_DOES_NOT_MATCH_CHECKS');
    const tampered=structuredClone(failed.checked);tampered[0].issues=[];
    expect(()=>validateRevalidationSelection(outputs,tampered,null)).toThrow('REVALIDATION_SELECTION_DOES_NOT_MATCH_CHECKS');
  });
  it('counts an offline reference and its original run only once and rejects conflicting usage',()=>{
    const origin={runIdentity:'ai-v4/run/case',providerCalls:2,runs:[{usage:{inputTokens:5,outputTokens:2,totalTokens:7}},{usage:{inputTokens:5,outputTokens:3,totalTokens:8}}]};
    expect(summarizeOriginalUsage([origin,structuredClone(origin)])).toMatchObject({originalRunCount:1,providerCalls:2,totalTokens:15});
    expect(summarizeOriginalUsage([origin,{runIdentity:'failed-transport',providerCalls:1,runs:[]}]))
      .toMatchObject({providerCalls:3,totalTokens:null,knownTotalTokens:15,unknownUsageRuns:1,usageComplete:false});
    expect(()=>summarizeOriginalUsage([origin,{...origin,providerCalls:3}])).toThrow('CONFLICTING_ORIGINAL_RUN_ACCOUNTING');
  });
});

describe('T09 production parameter provenance',()=>{
  it('uses the exact complete selected physical configuration and its semantic threshold constraint',()=>{
    const selected=JSON.parse(readFileSync('research/interpretation/evaluation/physical-parameters.json','utf8'));
    expect(DEFAULT_PHYSICAL_SUNSET_PARAMETERS).toEqual(selected);
    expect(selected.opportunityCellScore).toBeLessThanOrEqual(selected.levelThresholds[0]);
    expect(selected.levelThresholds.slice(2)).toEqual([.16,.28]);
    expect(selected.beforeSunsetMinutes).toBe(65);expect(selected.afterSunsetMinutes).toBe(50);
  });
  it('rejects contradictory cell/grade thresholds for calibrated and engineering callers',()=>{
    for(const calibration of ['calibrated','uncalibrated'] as const){
      const p={...structuredClone(DEFAULT_PHYSICAL_SUNSET_PARAMETERS),calibration,
        calibrationReference:calibration==='calibrated'?'synthetic-calibration':null,opportunityCellScore:.01};
      expect(()=>validatePhysicalSunsetParameters(p)).toThrow(/晚霞参数/);
    }
  });
});

describe('T09 frozen baseline research adapter',()=>{
  it('retains the numeric kernel byte for byte except its exported name',()=>{
    const source=readFileSync('src/domain/photography/sunset.ts','utf8');
    const research=readFileSync('scripts/interpretation-evaluation/frozen-baseline.ts','utf8');
    const kernel=source.slice(source.indexOf('/** Samples of one layer'),source.indexOf('\nexport function assessSunsetOpportunity'));
    expect(research.slice(research.indexOf('/** Samples of one layer')).trim()).toBe(kernel.replace('function assessFrame(','export function frozenAssessFrame(').trim());
  });
  it('matches the production five-frame level and low-cloud/rain caps on overlapping complete inputs',()=>{
    for(const low of [0,35,80])for(const mid of [0,30,70])for(const rain of [0,.2,1]){
      const day=photoDay();
      const field:SunsetCloudField={modelVersion:SUNSET_MODEL_VERSION,target:day.target,sunsetTime:photoSolar.sunset,
        source:{...day.sources[0],id:SUNSET_SOURCE_ID,model:'ecmwf_ifs'},notes:['Synthetic equivalence check only'],
        points:createSunsetSamplingPlan(day.target,photoSolar.sunset).map(point=>({...point,grid:point,
          hours:createDayHours(day.target.localDate).map(hour=>({time:hour.start,cloudTotal:20,cloudLow:point.distanceKm?0:low,
            cloudMid:point.distanceKm?0:mid,cloudHigh:point.distanceKm?0:20,visibility:25000,precipitation:rain,humidity:50}))}))};
      const frames=[-30,-15,0,15,30].map(m=>{
        const at=Date.parse(photoSolar.sunset!)+m*60000;
        const samples=field.points.map(point=>({point,hour:point.hours.find(h=>Date.parse(h.time)===Math.floor(at/3600000)*3600000)!}));
        const frozen=frozenAssessFrame(samples as Parameters<typeof frozenAssessFrame>[0],at);
        expect(baselineContributions(samples as Parameters<typeof baselineContributions>[0],at).quality).toBe(frozen.quality);
        return frozen;
      });
      const best=frames.reduce((a,b)=>b.quality>a.quality?b:a),q=best.quality;
      let level=q<.15?1:q<.35?2:q<.55?3:q<.75?4:5;
      if(best.maximumCarrier<.1||low>=80||rain>=1)level=Math.min(level,2);
      // Disable the other forecast source: this check isolates the unchanged kernel,
      // not the production wrapper's separately tested cross-provider freshness gate.
      day.sources=day.sources.map(s=>({...s,status:'disabled'}));
      expect(assessSunsetOpportunity(day,photoSolar,PHOTO_NOW,field)).toMatchObject({status:'assessed',level});
    }
  });
  it('keeps angular cells outside the original16-point fan unknown',()=>{
    const points=createSunsetSamplingPlan(photoDay().target,photoSolar.sunset).map(point=>({...point,grid:point,hours:[]}));
    const contributions=points.flatMap(point=>[1.5,5,10].map(heightKm=>({point,heightKm,quality:1})));
    const angular=baselineAngularProjection(photoDay().target,points,contributions);
    expect(angular.cells).toHaveLength(48);
    expect(angular.cells.some(c=>c.score===null)).toBe(true);
    expect(angular.cells.some(c=>c.score===1)).toBe(true);
    expect(angular.cells.filter(c=>c.score!==null).length).toBeLessThan(24);
  });
});
