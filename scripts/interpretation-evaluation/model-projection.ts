/** Evaluation projections preserve production aggregations separately. No labels. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import type { PhysicalSunsetAssessment, PhysicalSunsetParameters } from '../../src/domain/photography/sunset-physics/types';
import { radianceScore } from '../../src/domain/photography/sunset-physics/optics';
import { physicalSunsetLevel } from '../../src/domain/photography/sunset-physics/parameters';
import { createSpatialInterpolator } from '../../src/domain/photography/sunset-physics/geometry';
import { createSunsetSamplingPlan } from '../../src/domain/photography/sunset-input';
import { readingRange } from '../../src/domain/photography/evidence-sampling';
import { calculateSolarEvents } from '../../src/domain/solar';
import { frozenAssessFrame } from './frozen-baseline';
import {baselineContributions} from './baseline-contributions';
import {baselineAngularProjection} from './baseline-angular';
import { evidenceFor, evaluationCache, json, root } from './run_models';

export function rawFor(id: string): PhysicalSunsetAssessment {
  return JSON.parse(gunzipSync(readFileSync(resolve(evaluationCache, 'raw', id + '.json.gz'))).toString()).result;
}
export function projectPhysical(raw: PhysicalSunsetAssessment, p: PhysicalSunsetParameters) {
  const frames = raw.sequence.map(f => {
    const cells = f.directions.flatMap(d => d.cells).map(c => {
      const scores = c.layers.map(l => l.score === null ? null : l.radiance === null ? l.score : radianceScore(l.radiance, p));
      const knownScore = 1 - scores.reduce<number>((open,s) => open * (1-(s ?? 0)), 1);
      return {azimuthRange:c.azimuthRange, elevationRange:c.elevationRange, solidAngleSr:c.solidAngleSr,
        score:c.score === null ? null : knownScore, knownScore};
    });
    const score = f.score === null ? null : cells.reduce((s,c) => s+c.knownScore*c.solidAngleSr,0)/(2*Math.PI);
    const sectors = cells.filter(c=>c.score!==null&&c.score>=p.opportunityCellScore).map(c=>({azimuthRange:c.azimuthRange,elevationRange:c.elevationRange}));
    return {range:f.range,at:f.at,score,level:score===null?null:physicalSunsetLevel(score,p),coverageFraction:f.coverageFraction,sectors,
      qualification:f.qualification, cells};
  });
  const minutes=(f:typeof frames[number])=>(Date.parse(f.range.end)-Date.parse(f.range.start))/60000;
  const total=frames.reduce((s,f)=>s+minutes(f),0),active=frames.filter(f=>f.sectors.length).reduce((s,f)=>s+minutes(f),0);
  const mean=frames.reduce((s,f)=>s+f.cells.reduce((s,c)=>s+c.knownScore*c.solidAngleSr,0)/(2*Math.PI)*minutes(f),0)/total;
  const overallScore=raw.overall.score===null?null:mean*(.5+.5*Math.min(1,active/p.persistenceReferenceMinutes));
  return {frames,overall:{score:overallScore,level:overallScore===null?null:physicalSunsetLevel(overallScore,p),activeMinutes:active,
    coverageFraction:raw.overall.coverageFraction}, parameters:p};
}

const baselineLevel=(quality:number)=>quality<.15?1:quality<.35?2:quality<.55?3:quality<.75?4:5;
export function baselineFor(id: string) {
  const e=evidenceFor(id), solar=calculateSolarEvents(e.target.localDate,e.target), plan=createSunsetSamplingPlan(e.target,solar.sunset);
  const p=rawFor(id).parameters, points=e.samplingPlan.points;
  const fields=['cloudLow','cloudMid','cloudHigh','cloudTotal','visibility'];
  const lookup=new Map(e.series.map(s=>[s.pointId+'/'+s.field,s]));
  const locators=new Map(fields.map(field=>[field,createSpatialInterpolator(points.map(point=>{
    const s=lookup.get(point.id+'/'+field); return s?.grid.nativeCell??s?.grid.responseReference??point;
  }),e.target,p.maximumInterpolationKm,p.earthRadiusM)]));
  const stencils=new Map(plan.flatMap((point,i)=>fields.map(field=>[i+'/'+field,locators.get(field)!(point)] as const)));
  const rain=json(resolve(root,'evaluation/hourly-precipitation/index.json')).cases.find((c:{caseId:string})=>c.caseId===id);
  function valuesAt(at:number) {
    const values=plan.map((point,i)=>{
      const values:Record<string,number|null>={};
      for(const field of fields){
        const stencil=stencils.get(i+'/'+field);
        if(!stencil) {values[field]=null;continue;}
        const parts=stencil.map(v=>{
          const s=lookup.get(points[v.index].id+'/'+field);
          const sample=s?.samples.find(sample=>{const r=readingRange(s,sample);return r&&Date.parse(r.start)<=at&&at<Date.parse(r.end);});
          return {weight:v.weight,value:sample?.state==='ok'?sample.value:null};
        });
        values[field]=parts.every(v=>v.value!==null&&v.value!==undefined)?parts.reduce((s,v)=>s+v.weight*v.value!,0):null;
      }
      return {point:{...point,grid:point,hours:[]},hour:{...values,time:new Date(at).toISOString(),precipitation:0,humidity:null}};
    });
    const rainSample=rain?.samples.find((s:{validRange?:{start:string;end:string}})=>s.validRange&&Date.parse(s.validRange.start)<=at&&at<Date.parse(s.validRange.end));
    return {values,rainSample};
  }
  function frame(at:number,range:{start:string;end:string}) {
    const {values,rainSample}=valuesAt(at);
    if(values.some(v=>[v.hour.cloudLow,v.hour.cloudMid,v.hour.cloudHigh].some(x=>x===null))||values[0].hour.visibility===null)
      return {at:new Date(at).toISOString(),range,score:null,level:null,lowerLevel:null,upperLevel:null,sectors:null,reason:'missing-native-cloud-or-visibility'};
    const runs=(rainSample?.state==='ok'?[rainSample.valueMm]:[0,1]).map(rainMm=>{
      const samples=values.map(v=>({...v,hour:{...v.hour,precipitation:rainMm}}));
      const r=frozenAssessFrame(samples as Parameters<typeof frozenAssessFrame>[0],at);
      const traced=baselineContributions(samples as Parameters<typeof baselineContributions>[0],at);
      if(traced.quality!==r.quality)throw Error('BASELINE_TRACE_CHANGED_CORE_MATH');
      let level=baselineLevel(r.quality);
      if(r.maximumCarrier<.1||values[0].hour.cloudLow!>=80||rainMm>=1)level=Math.min(level,2);
      return {...r,level,angular:baselineAngularProjection(e.target,samples.map(s=>s.point),traced.contributions)};
    });
    const lo=Math.min(...runs.map(r=>r.level)),hi=Math.max(...runs.map(r=>r.level));
    return {at:new Date(at).toISOString(),range,score:runs.length===1?runs[0].quality:null,level:lo===hi?lo:null,
      lowerLevel:lo,upperLevel:hi,sectors:null,angular:runs.length===1?runs[0].angular:null,
      rainEvidence:rainSample??null,reason:runs.length===1?null:'hourly-rain-unknown'};
  }
  const frames=rawFor(id).sequence.map(f=>frame(Date.parse(f.at),f.range));
  const originalFive=[-30,-15,0,15,30].map(m=>{const at=Date.parse(solar.sunset!)+m*60000;return frame(at,{start:new Date(at).toISOString(),end:new Date(at+1).toISOString()});});
  return {version:'frozen-baseline-gfs-hourly-rain-research-v1',sourceModel:'gfs-original-2022',frames,originalFive,
    directionAndExtent:'baseline-angular-interpolation-v1 research projection; original production has no angular output',
    adaptations:['GFS native cells spatially interpolated; original3h instant support held, never relabelled hourly',
      'True same-run same-grid adjacent cumulative differences for local hourly rain',
      'Private numeric kernel exposed on full common temporal grid; production source/freshness guards not falsified']};
}
