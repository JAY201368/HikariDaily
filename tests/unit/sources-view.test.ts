import { describe,it,expect } from 'vitest';
import { syntheticBriefing } from '../fixtures/domain-synthetic';
import { fieldKeys,anomalyRanges,sourceRows,tableValue,varyingSource } from '../../src/components/prototype-frontend/sources-view';
describe('source display model',()=>{
 it('covers all normalized fields and keeps 24 hours without mutating input',()=>{
  const b=syntheticBriefing(),before=JSON.stringify(b);
  expect(new Set(fieldKeys).size).toBe(16);
  expect([...Object.keys(b.hours[0].weather),...Object.keys(b.hours[0].air)].sort()).toEqual([...fieldKeys].sort());
  expect(sourceRows(b,'weather')).toHaveLength(24);anomalyRanges(b);expect(JSON.stringify(b)).toBe(before);
 });
 it('splits at healthy hours and different reasons even for ready briefings',()=>{
  const b=syntheticBriefing();b.state='ready';
  for(const h of b.hours)h.weather.temperature={value:10,state:'ok',notes:[],sourceIds:['x']};
  for(const [i,note] of [[0,'A'],[1,'A'],[3,'A'],[4,'B']] as const)b.hours[i].weather.temperature={value:null,state:'missing',notes:[note],sourceIds:[]};
  expect(anomalyRanges(b).filter(r=>r.key==='temperature').map(r=>[r.start,r.end])).toEqual([[0,2],[3,4],[4,5]]);
 });
 it('keeps zero, null, old values, conflicts and source changes distinct',()=>{
  const m={value:0,state:'ok' as const,notes:[],sourceIds:['x'],alternatives:[{sourceId:'y',value:8}]};
  expect(tableValue('temperature',m)).toBe('0');expect(tableValue('temperature',{...m,value:null,state:'missing'})).toBe('— 缺失');
  expect(tableValue('temperature',{...m,state:'stale'})).toBe('0 · 旧数据');expect(tableValue('visibility',{...m,value:12345,state:'conflict'})).toBe('12.345 · 来源分歧');
  const b=syntheticBriefing();b.hours[0].weather.temperature=m;expect(varyingSource(b,'temperature')).toBe(true);
 });
});
