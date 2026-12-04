import { describe,it,expect } from 'vitest';
import { parseHTML } from 'linkedom';
import { shanghaiJournal } from '../fixtures/shanghai-journal/journal';
import { fieldKeys,anomaliesHtml,anomalyRanges,sourceRows,tableValue,varyingSource,sourceMetricHtml,sourceTableHtml,hourMetric } from '../../src/components/prototype-frontend/sources-view';
describe('source display model',()=>{
 it('covers all normalized fields and keeps 24 hours without mutating input',()=>{
  const b=structuredClone(shanghaiJournal),before=JSON.stringify(b);
  expect(new Set(fieldKeys).size).toBe(16);
  expect([...Object.keys(b.weather.hours[0].weather),...Object.keys(b.weather.hours[0].air)].sort()).toEqual([...fieldKeys].sort());
  expect(sourceRows(b,'weather')).toHaveLength(24);anomalyRanges(b);expect(JSON.stringify(b)).toBe(before);
 });
 it('splits at healthy hours and different reasons even for ready journals',()=>{
  const b=structuredClone(shanghaiJournal);b.weather.state='ready';
  for(const h of b.weather.hours)h.weather.temperature={value:10,state:'ok',notes:[],sourceIds:['x']};
  for(const [i,note] of [[0,'A'],[1,'A'],[3,'A'],[4,'B']] as const)b.weather.hours[i].weather.temperature={value:null,state:'missing',notes:[note],sourceIds:[]};
  expect(anomalyRanges(b).filter(r=>r.key==='temperature').map(r=>[r.start,r.end])).toEqual([[0,2],[3,4],[4,5]]);
 });
 it('prints one row per metric and state with continuous spans across different hourly notes',()=>{
  const b=structuredClone(shanghaiJournal);
  for(const h of b.weather.hours)h.weather.cloudTotal.state='ok';
  const conflictHours=[3,4,5,7,8,9,10,11,12,13,14,15,21,22,23];
  for(const hour of conflictHours)
   Object.assign(b.weather.hours[hour].weather.cloudTotal,{state:'conflict',notes:[`差值 ${hour} 个百分点`]});
  b.weather.hours[6].weather.cloudTotal.state='stale';
  const ranges=anomalyRanges(b).filter(r=>r.key==='cloudTotal');
  expect(ranges.filter(r=>r.state==='conflict')).toHaveLength(15);
  const before=structuredClone(ranges);
  const {document}=parseHTML(anomaliesHtml(b,ranges));
  const rows=[...document.querySelectorAll('tbody tr')];
  expect(rows).toHaveLength(2);
  expect(rows[0].querySelector('th')?.textContent).toBe('总云量');
  const spans=[...rows[0].querySelectorAll('.anomaly-span-list button')];
  expect(spans.map(button=>[button.getAttribute('data-source-hour'),button.textContent])).toEqual([
   ['3','03:00–06:00 →'],['7','07:00–16:00 →'],['21','21:00–00:00（次日） →'],
  ]);
  expect(rows[0].lastElementChild?.textContent).toBe('共 15 小时 · 来源分歧');
  expect(rows[1].lastElementChild?.textContent).toBe('1 个小时 · 旧数据');
  expect(ranges).toEqual(before);
  expect(sourceMetricHtml(b,4,'cloudTotal')).toContain('差值 4 个百分点');
 });
 it('keeps zero, null, old values, conflicts and source changes distinct',()=>{
  const m={value:0,state:'ok' as const,notes:[],sourceIds:['x'],alternatives:[{sourceId:'y',value:8}]};
  expect(tableValue('temperature',m)).toBe('0');expect(tableValue('temperature',{...m,value:null,state:'missing'})).toBe('— 缺失');
  expect(tableValue('temperature',{...m,state:'stale'})).toBe('0 · 旧数据');expect(tableValue('visibility',{...m,value:12345,state:'conflict'})).toBe('12.345 · 来源分歧');
  const b=structuredClone(shanghaiJournal);b.weather.hours[0].weather.temperature=m;expect(varyingSource(b,'temperature')).toBe(true);
 });
});

describe('source evidence preservation',()=>{
 it('keeps normalized full precision, alternatives, missing source IDs, notes and safe text',()=>{
  const b=structuredClone(shanghaiJournal);b.weather.hours[23].weather.visibility={value:12345.678,state:'stale',sourceIds:['<missing>'],notes:['<script>完整说明','第二条说明'],alternatives:[{sourceId:'other',value:9876.543}]};
  const html=sourceMetricHtml(b,23,'visibility');
  for(const text of ['（次日）','12345.678 m','9876.543 m','&lt;missing&gt;','来源详情未提供','&lt;script&gt;完整说明','第二条说明','旧数据'])expect(html).toContain(text);
  expect(html).not.toContain('<script>');
 });
 it('groups hourly evidence and presents cached notes in Beijing time', () => {
  const b = structuredClone(shanghaiJournal);
  b.weather.hours[0].weather.temperature = {
   value: 22, state: 'ok', sourceIds: [b.weather.sources[0].id],
   notes: [
    '响应参考坐标按ecmwf_ifs邻近格距校验，距离上限20km；原生格点未核实',
    'IFS HRES 9km原生1小时，提前量90小时后3小时、144小时后6小时；跨步长或未绑定起报时nativeStepSeconds为null',
    '组合预报未提供逐样本起报；原生步长随模型与预报提前量变化，未核定为null',
    'CAMS接口不支持本次天气指定起报，独立保留latest-composite',
    'MET资料更新时间2026-11-26T16:00:00Z，不作为模式起报',
    'instant；2026-11-26T16:00:00.000Z—2026-11-27T01:00:00.000+08:00',
    'preceding-hour-sum: 2026-11-26T15:00:00Z—2026-11-26T16:00:00Z',
    '<script>自定义说明</script>',
   ],
  };
  const html = sourceMetricHtml(b, 0, 'temperature');
  expect(html).toContain('<header class="source-metric-header">');
  expect(html).toContain('<dl class="source-metric-summary">');
  expect([...html.matchAll(/<section class="source-section"><h3>([^<]+)<\/h3>/g)].map(m => m[1]))
   .toEqual(['采用来源与时间', '来源对比', '完整说明']);
  expect(html).toContain('target="_blank" rel="noreferrer"');
  for (const note of [
   '按邻近网格匹配地点坐标（校验距离上限 20 km），未核实原始格点编号',
   'IFS HRES 9km 原生步长随预报提前量变化：90 小时内为 1 小时，90–144 小时为 3 小时，144 小时后为 6 小时',
   '组合预报未提供逐小时起报时间，原生步长随预报提前量变化',
   'CAMS 空气质量接口采用最新组合序列，不绑定单一天气起报时间',
   'MET 资料更新于 2026-11-27 00:00 北京时间，不作为模式起报时间',
   '采样口径：瞬时值（覆盖 2026-11-27 00:00–01:00 北京时间）',
   '采样口径：前一小时累计（覆盖 2026-11-26 23:00 — 2026-11-27 00:00 北京时间）',
   '&lt;script&gt;自定义说明&lt;/script&gt;',
  ]) expect(html).toContain(`<li>${note}</li>`);
  expect(html).not.toMatch(/nativeStepSeconds|未核定为null|latest-composite|响应参考坐标|instant；|<script>/);
 });
 it('filters by structured states only and exposes zero-anomaly feedback',()=>{
  const b=structuredClone(shanghaiJournal);for(const h of b.weather.hours)for(const k of fieldKeys)Object.assign(hourMetric(h,k),{state:'ok',value:0,notes:['来源分歧仅为测试文字'],alternatives:[{sourceId:'other',value:1}]});
  expect(sourceRows(b,'weather',true)).toHaveLength(0);expect(sourceTableHtml(b,'weather',true)).toContain('本组没有缺失、旧数据或已标记的来源分歧');
  b.weather.hours[3].weather.temperature.state='conflict';expect(sourceRows(b,'weather',true).map(r=>r.index)).toEqual([3]);
 });
 it('retains light reasons, restrictions and risk time and source',()=>{
  const b=structuredClone(shanghaiJournal),h=b.weather.hours[0];h.light.reasons=['完整光线依据'];h.light.limitations=['完整限制'];h.risks=[{code:'strong-wind',message:'完整风险',start:h.start,end:h.end,sourceIds:['risk-source']}];
  const html=sourceMetricHtml(b,0,'light');for(const text of ['完整光线依据','完整限制','完整风险','risk-source','00:00–01:00'])expect(html).toContain(text);
 });
 it('uses one interactive toolbar and a concise time-column risk badge',()=>{
  const b=structuredClone(shanghaiJournal),h=b.weather.hours[0];
  h.risks=[{code:'strong-wind',message:'大风',start:h.start,end:h.end,sourceIds:[]}];
  const html=sourceTableHtml(b,'light',true);
  expect(html).toMatch(/<div class="source-toolbar">\s*<nav class="source-groups"[^>]*>.*<\/nav>\s*<div class="source-tools">/u);
  expect(html).toContain('data-source-group="light" aria-pressed="true"');
  expect(html).toContain('class="source-filter-toggle" data-source-filter aria-pressed="true">仅看异常小时');
  expect(html).toContain('class="source-locate-btn" data-source-locate');
  expect(html).toContain('<small class="source-risk-badge">⚠ 风险</small>');
  expect(html).toMatch(/<caption>太阳与光线 · \d+ \/ 24 个小时<\/caption>/u);
  expect(html).not.toMatch(/data-source-back|当前展示|查看光线依据/u);
  expect(sourceMetricHtml(b,0,'light')).not.toContain('data-source-back');
  expect(sourceTableHtml(b,'light',false,-1,false)).not.toContain('source-toolbar');
 });
 it('has exactly one hourly table stop at the selected row or the first filtered row',()=>{
  const b=structuredClone(shanghaiJournal);
  for(const h of b.weather.hours)for(const k of fieldKeys)hourMetric(h,k).state='ok';
  b.weather.hours[3].weather.temperature.state='conflict';
  for(const [onlyAnomalies,initial] of [[false,'9'],[true,'3']] as const){
   const {document}=parseHTML(sourceTableHtml(b,'weather',onlyAnomalies,9));
   const cells=document.querySelectorAll('[data-source-cell][tabindex="0"]');
   expect(cells).toHaveLength(1);
   expect(cells[0].getAttribute('data-source-hour')).toBe(initial);
   expect(cells[0].getAttribute('data-source-cell')).toBe('temperature');
   expect(document.querySelectorAll('[data-source-cell][tabindex="-1"]')).toHaveLength((onlyAnomalies?5:120)-1);
   expect(document.querySelector('.source-table-scroll')!.getAttribute('tabindex')).toBe('-1');
   expect(document.querySelector('.source-scroll-hint')!.textContent).toContain('左右滑动');
  }
  expect(sourceTableHtml(b,'air',true)).not.toContain('data-source-cell');
 });
});
