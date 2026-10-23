import { describe, expect, it } from 'vitest';
import { syntheticBriefing } from '../fixtures/domain-synthetic';
import { bookHtml, detailHtml, newspaperHtml, pageHtml, readings } from '../../src/components/prototype-frontend/adapter';

describe('V03 concise presentation copy',()=>{
 it('keeps forecast, solar, advice, EPA scope, source resolution and synthetic labels with a preview form',()=>{
  const b=syntheticBriefing();b.warnings=['演示数据：人工合成'];
  const html=pageHtml(b);
  for(const fact of ['模型预报','天文推算','拍法为建议','美国 EPA','45 km','原生3小时','含插值','人工合成','订阅预览'])expect(html).toContain(fact);
  for(const removed of ['非官方预警','不代表安全','不保证','启发式','非现场','非区县实测','不随仪表','不收集微信身份','不创建订阅','仅预览文字'])expect(html).not.toContain(removed);
 });
});

describe('V02 formal briefing to original prototype presentation',()=>{
 it('prints a concise title while retaining the full summary in the overview and SSR fallback',()=>{
  const b=syntheticBriefing();
  b.interpretation.headline='上午云多光柔，10 时前后最值得出门';
  b.summary.headline=`${b.location.name} ${b.localDate}：完整的当天摘要，包含气温、云、雨、风和光线的变化。`;
  const html=newspaperHtml(b);
  expect(html).toContain('<h2>上午云多光柔，10 时前后最值得出门</h2>');expect(html).not.toContain(b.summary.headline);
  expect(detailHtml(b,'overview',0)).toContain(b.summary.headline);
  expect(pageHtml(b)).toContain(b.summary.headline);
 });
 it('consumes the authoritative temperature range and coverage instead of recomputing hourly values',()=>{
  const b=syntheticBriefing();b.summary.temperatureRange={min:-7,max:11,coveredHours:9,totalHours:24};
  b.hours[0].weather.temperature={value:99,state:'ok',sourceIds:['fixture'],notes:[]};
  const html=newspaperHtml(b);expect(html).toContain('-7<span>—</span>11');expect(html).toContain('9/24 小时有气温预报，缺的小时不算在内');
 });
 it('keeps risk messages above the newspaper columns, not inside collapsed explanations',()=>{
  const b=syntheticBriefing(),{start,end}=b.hours[20];
  b.interpretation.risks=[{code:'strong-wind',status:'future',text:'人工测试大风，先考虑安全',start,end},
   {code:'heavy-rain',status:'past',text:'人工测试已过的雨',start:b.hours[2].start,end:b.hours[2].end}];
  const html=newspaperHtml(b);expect(html).not.toContain('人工测试已过的雨');expect(html.indexOf('人工测试大风')).toBeLessThan(html.indexOf('class="news-grid"'));expect(html).toContain('class="briefing-risk"');
 });
 it('retains genre-specific timing, light, opportunities, alternatives, film and all three original diagrams',()=>{
  const b=syntheticBriefing();for(const [g,a] of Object.entries(b.advice)){a.timing=`${g}时机`;a.light=`${g}光线`;a.opportunities=[`${g}机会`];a.alternatives=[`${g}调整`];}
  const html=bookHtml(b);for(const g of ['landscape','portrait','street'])for(const label of ['时机','光线','机会','调整'])expect(html).toContain(g+label);
  for(const kind of ['horizon','portrait','street'])expect(html).toContain(`data-diagram="${kind}"`);
 });
 it('moves long passages entirely off the printed page while retaining complete advice and no-script content',()=>{
  const b=syntheticBriefing(),a=b.advice.landscape;
  a.timing='完整时机'+('长文依据'.repeat(40));a.light='完整光线'+('光线依据'.repeat(40));a.opportunities=['完整机会一','完整机会二'];
  a.limitations=['完整限制一','完整限制二'];a.alternatives=['完整调整一','完整调整二'];a.film.caveat='完整胶片测光限制';
  const paper=bookHtml(b),full=detailHtml(b,'advice-landscape',0);
  expect(paper).not.toContain(a.timing);expect(paper).not.toContain(a.light);expect(paper).not.toContain('<details>');
  expect(paper).toContain('data-detail="advice-landscape"');
  for(const value of [a.timing,a.light,...a.opportunities,...a.limitations,...a.alternatives,a.film.caveat]){expect(full).toContain(value);expect(pageHtml(b).split('<noscript>')[1]).toContain(value);}
 });
 it('preserves missing metrics and comparison/source notes in complete hour explanations',()=>{
  const b=syntheticBriefing();b.hours[0].weather.temperature={value:1,state:'conflict',sourceIds:['one'],notes:['来源分歧说明'],alternatives:[{sourceId:'two',value:8}]};
  const html=detailHtml(b,'hours',0);expect(html).toContain('对比来源 two：8 °C');expect(html).toContain('来源分歧说明');expect(html).toContain('暂无数据 · 缺失');
  expect(readings(b,0).visibility).toBe('—');expect(readings(b,0).azimuth).toBe('—');
 });
});

describe('V08B instrument screens and hourly reading',()=>{
 it('prints interpretation labels and sentences without recalculating raw metrics',()=>{
  const b=syntheticBriefing(),r=b.interpretation.hours[6];
  r.wind.label='东风 3 级';r.wind.short='阵风 5 级 · 20°C · 湿度 96%';
  r.sun.label='东南 · 离地平线 28°';r.light.label='柔光';r.light.short='云层像一块柔光罩。';
  r.sky.label='多云';r.rain.label='小雨';r.visibility.label='朦胧';r.air.label='空气对敏感人群不健康';
  r.sentences=['多云，小雨，20°C。','云层像一块柔光罩。','这是今天最值得拍风光的时间。'];
  const html=pageHtml(b,6),scene=html.split('<section class="bag-scene"')[1].split('<section class="handbook"')[0];
  for(const value of [r.wind.label,r.wind.short,r.sun.label,r.light.label,r.light.short,r.sky.label,r.rain.label,r.visibility.label,r.air.label,...r.sentences])expect(scene).toContain(value);
  expect(scene).toContain('aria-valuetext="06 时，多云，柔光"');
  expect(scene).toContain('aria-live="polite"');expect(scene).toContain('<p id="weather-index">多云，小雨，20°C。</p>');
  expect(scene).toContain('美国标准');expect(scene).toContain('预报 · 12:00');
  for(const old of ['m/s','μg/m³','US_EPA','PM2.5','PM10','预报光照解释','condition-index','solar-index','light-index','hour-note'])expect(scene).not.toContain(old);
  expect(readings(b,6)).not.toHaveProperty('light');expect(readings(b,6)).not.toHaveProperty('stage');
 });
 it('hides ready state and safely prints other states from dataNote',()=>{
  const b=syntheticBriefing();b.state='ready';b.interpretation.dataNote='这行在 ready 不显示';
  expect(pageHtml(b)).toContain('<span id="state-note" hidden></span>');
  for(const state of ['partial','stale','unavailable'] as const){
   b.state=state;b.interpretation.dataNote=`${state}<script>缺风预报`;
   expect(pageHtml(b)).toContain(`<span id="state-note">${state}&lt;script&gt;缺风预报</span>`);
  }
 });
});
