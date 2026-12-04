import { parseHTML } from 'linkedom';
import { applyTimelineFilters } from '../../src/components/prototype-frontend/runtime';
import { sourceMetricHtml, sourceRecordHtml } from '../../src/components/prototype-frontend/sources-view';
import { describe, expect, it } from 'vitest';
import type { GenreColumn } from '../../src/shared/journal-editorial';
import { filmIllustrationHtml } from '../../src/components/prototype-frontend/film-illustration';
import { deviceReadings, hourReadings, hourSentence } from '../../src/content/interpret';
import { shanghaiJournal } from '../fixtures/shanghai-journal/journal';
import { photoLight, photoMetric } from '../fixtures/photography-synthetic';
import { HAZARD_WORDS } from '../../src/content/interpret/hazard-words';
import { browserJournal } from '../fixtures/shared-journal-browser';
import { bookHtml, detailHtml, hourDetailHtml, hoursHtml, newspaperHtml, pageHtml, selectedHourCardHtml, time, range } from '../../src/components/prototype-frontend/adapter';

const BANNED = /窗口|本版|模型提示|US_EPA|依据置信度|暂无数据|不适用|金调|主推荐|非官方预警|不代表|不一定|不意味|不保证|不是保证|启发式|非现场|非区县实测|不随仪表|不收集微信身份|不创建订阅|仅预览文字/;

describe('V3 journal presentation',()=>{
 it('keeps forecast, solar, advice, EPA scope, source resolution and synthetic labels with a preview form',()=>{
  const b=structuredClone(shanghaiJournal);b.weather.warnings=['演示数据：人工合成'];
  const html=pageHtml(b);
  for(const fact of ['预报','天文推算','今天怎么拍','美国 EPA','45 km','原生3小时','含插值','人工合成','订阅预览'])expect(html).toContain(fact);
  const slip=html.split('id="subscription">')[1].split('</form>')[0];
  expect(slip).toContain('name="slot" value="08:00" checked> 晨刊 08:00');
  expect(slip).toContain('name="slot" value="14:00"> 午刊 14:00');
  expect(slip).not.toMatch(/07:00|12:00/);
  // Technical light descriptions belong in the evidence tables, outside the instrument labels.
  expect(html.split('<noscript>')[0]).not.toMatch(BANNED);
  expect(bookHtml(b)).not.toMatch(BANNED);
  expect(detailHtml(b,'hours',0)).not.toMatch(BANNED);
  expect(detailHtml(b,'hours',0)).not.toContain('漫射');
  for(let hour=0;hour<24;hour++){
   expect(pageHtml(b,hour).split('<noscript>')[0]).not.toMatch(BANNED);
   for(const kind of ['wind','direction','light','weather']){
    const detail=detailHtml(b,kind,hour);
    expect(detail).not.toMatch(BANNED);
    expect(detail).not.toContain('漫射');
   }
  }
  expect(detailHtml(b,'sources',0)).toContain('署名与使用许可');
 });
});

describe('V3 paper and handbook',()=>{
 it('keeps risks above the newspaper columns, visible in the printed headline',()=>{
  const b=structuredClone(shanghaiJournal),{start,end}=b.weather.hours[20];
  b.weather.interpretation.risks=[{code:'strong-wind',status:'future',text:'人工测试大风，先考虑安全',start,end}];
  const {document}=parseHTML(newspaperHtml(b));
  expect(document.querySelector('.headline .briefing-risk')?.textContent).toContain('人工测试大风');
 });
 it('retains chapter diagrams and routes each chapter to its own evidence',()=>{
  const html=bookHtml(structuredClone(shanghaiJournal));
  for(const g of ['landscape','portrait','street'])expect(html).toContain(`data-detail="advice-${g}"`);
  for(const kind of ['horizon','portrait','street'])expect(html).toContain(`data-diagram="${kind}"`);
 });
 it.each<[GenreColumn['film']['type'],GenreColumn['film']['sensitivity'],string[]]>([
  ['彩色负片','低感',['Kodak GOLD 200']],
  ['彩色负片','中感',['Kodak ULTRAMAX 400']],
  ['彩色负片','较高感',['Kodak PORTRA 800']],
  ['黑白负片','低感',['ILFORD DELTA 100','Kodak T-MAX 100']],
  ['黑白负片','中感',['ILFORD DELTA 400','Kodak T-MAX 400']],
  ['黑白负片','较高感',['ILFORD DELTA 3200','Kodak T-MAX P3200']],
  ['彩色反转片','低感',['FUJICHROME PROVIA 100F']],
 ])('illustrates %s · %s with classic film stocks', (type,sensitivity,labels)=>{
  const film={...shanghaiJournal.body.editorial!.chapters.landscape!.film,type,sensitivity};
  const original=structuredClone(film);
  const html=filmIllustrationHtml(film);
  for(const label of labels)expect(html).toContain(`alt="${label}"`);
  expect(html.match(/class="film-can"/g)).toHaveLength(labels.length);
  expect(html).toContain('src="/films/illustrated/');
  expect(film).toEqual(original);
 });
 it('preserves missing metrics and comparison/source notes in complete hour explanations',()=>{
  const b=structuredClone(shanghaiJournal);
  b.weather.hours[0].weather.visibility={value:null,state:'missing',sourceIds:[],notes:[]};
  b.weather.hours[0].weather.temperature={value:1,state:'conflict',sourceIds:['one'],notes:['来源分歧说明'],alternatives:[{sourceId:'two',value:8}]};
  const html=sourceMetricHtml(b,0,'temperature');expect(html).toContain('two');expect(html).toContain('8 °C');expect(html).toContain('来源分歧说明');expect(sourceMetricHtml(b,0,'visibility')).toContain('— 缺失');
 });
});

describe('V08B instrument screens and hourly reading',()=>{
 it('adds compact light, distant view and air context while preserving weather, wind and final risk or advice',()=>{
  const b=structuredClone(shanghaiJournal),r=b.weather.interpretation.hours[6];
  r.sentences=['多云，无雨，23°C。','阵风 4 级，三脚架容易抖。','这一小时风很大，别架三脚架。'];
  r.light.label='柔光';r.visibility.label='很清晰';r.air.label='空气中等';
  const card=selectedHourCardHtml(r);
  expect(pageHtml(b,6)).toContain(card);
  expect(card).toContain('<p id="weather-index" class="reading-card-lead">多云，无雨，23°C。</p>');
  expect(card).toContain('<dt>光线</dt><dd>柔光</dd>');
  expect(card).toContain('<dt>远景</dt><dd>很清晰</dd>');
  expect(card).toContain('<dt>空气</dt><dd>中等</dd>');
  expect(card).toContain('<p class="reading-card-note">阵风 4 级，三脚架容易抖。这一小时风很大，别架三脚架。</p>');
  r.sentences=[r.sentences[0],'<script>alert(1)</script>'];r.air.label='<img>';
  expect(selectedHourCardHtml(r)).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  expect(selectedHourCardHtml(r)).toContain('&lt;img&gt;');
 });
 it('prints interpretation labels and sentences without recalculating raw metrics',()=>{
  const b=structuredClone(shanghaiJournal),r=b.weather.interpretation.hours[6];
  r.wind.label='东风 3 级';r.wind.short='阵风 5 级 · 20°C · 湿度 96%';
  r.sun.label='东南 · 离地平线 28°';r.light.label='柔光';r.light.short='云层像一块柔光罩。';
  r.sky.label='多云';r.rain.label='小雨';r.visibility.label='朦胧';r.air.label='空气对敏感人群不健康';
  r.sentences=['多云，小雨，20°C。','云层像一块柔光罩。','这是今天最值得拍风光的时间。'];
  const html=pageHtml(b,6),scene=html.split('<section class="bag-scene"')[1].split('<section class="handbook"')[0];
  for(const value of [r.wind.label,r.wind.short,r.sun.label,r.light.label,r.light.short,r.sky.label,r.rain.label,r.visibility.label,r.air.label,...r.sentences])expect(scene).toContain(value);
  expect(scene).toContain('aria-valuetext="06 时，多云，柔光"');
  expect(scene).toContain('aria-live="polite"');expect(scene).toContain('<p id="weather-index" class="reading-card-lead">多云，小雨，20°C。</p>');
  expect(scene).toContain('美国标准');expect(scene).toContain('预报 · 12:00');
  for(const old of ['m/s','μg/m³','US_EPA','PM2.5','PM10','预报光照解释','condition-index','solar-index','light-index','hour-note'])expect(scene).not.toContain(old);
 });
 it('hides ready state and safely prints other states from dataNote',()=>{
  const b=structuredClone(shanghaiJournal);b.weather.state='ready';b.weather.interpretation.dataNote='这行在 ready 不显示';
  expect(pageHtml(b)).toContain('<span id="state-note" hidden></span>');
  for(const state of ['partial','stale','unavailable'] as const){
   b.weather.state=state;b.weather.interpretation.dataNote=`${state}<script>缺风预报`;
   expect(pageHtml(b)).toContain(`<span id="state-note">${state}&lt;script&gt;缺风预报</span>`);
  }
  const removed='这份预报只来自一家天气模型，没有经过第二家核对';
  b.weather.interpretation.dataNote=removed;b.weather.warnings=[];
  expect(pageHtml(b)).toContain('<span id="state-note" hidden></span>');
  expect(pageHtml(b)).not.toContain(removed);expect(newspaperHtml(b)).not.toContain('今天的数据齐全');
  expect(detailHtml(b,'overview',0)).not.toContain(removed);
  b.weather.interpretation.dataNote=`空气质量预报暂时拿不到；${removed}；部分数据是早些时候存下的`;
  const remaining='空气质量预报暂时拿不到；部分数据是早些时候存下的';
  expect(pageHtml(b)).toContain(`<span id="state-note">${remaining}</span>`);
  expect(detailHtml(b,'sources',0)).toContain(remaining);
  expect(pageHtml(b)).not.toContain(removed);
 });
});


describe('V08C separate instrument details',()=>{
 const kinds=['wind','direction','light','weather'] as const;
 it.each(kinds)('%s renders a readable 24-cell trend and selected pointer without a source link',kind=>{
  const b=structuredClone(shanghaiJournal),html=detailHtml(b,kind,6);
  expect(html.match(/data-trend-hour=/g)).toHaveLength(24);
  expect(html.match(/aria-current="time"/g)).toHaveLength(1);
  expect(html).toContain('data-trend-hour="6"');expect(html).toContain('title="06 时 ·');
  expect(html).toContain('class="tl-now" style="left:27.08%"');
  expect(html).toContain('选中小时');expect(html).not.toContain('data-detail="sources"');
  expect(html.indexOf('读数</h3>')).toBeLessThan(html.indexOf('这意味着什么</h3>'));
  expect(html.indexOf('这意味着什么</h3>')).toBeLessThan(html.indexOf('今天的走势</h3>'));
  for(const forbidden of ['open-meteo','US_EPA','有效 ·','暂无数据','窗口','本版','模型提示','依据置信度','不适用','漫射','金调','主推荐','读数来自所选小时的简报','不保证','非现场'])expect(html).not.toContain(forbidden);
 });
 it('isolates all four field sets, solar events and references',()=>{
  const b=structuredClone(shanghaiJournal),night=b.weather.hours[0];
  night.light={...night.light,phase:'night',altitude:-20,azimuth:60};
  const nightReading=hourReadings(night);
  Object.assign(b.weather.interpretation.hours[0],nightReading,{devices:deviceReadings(night,nightReading,b.observer.solar)});
  const wind=detailHtml(b,'wind',0),sun=detailHtml(b,'direction',0),light=detailHtml(b,'light',0),weather=detailHtml(b,'weather',0);
  for(const field of ['阵风','风向','气温','湿度','3 级乱发丝'])expect(wind).toContain(field);
  for(const field of ['PM2.5','低云','能见度','日出'])expect(wind).not.toContain(field);
  for(const field of ['方位','高度','日出','日落','清晨黄金时刻','傍晚黄金时刻','清晨蓝调时刻','傍晚蓝调时刻'])expect(sun).toContain(field);
  for(const field of ['PM2.5','湿度','低云'])expect(sun).not.toContain(field);
  for(const field of ['总云','低云','中云','高云','街灯、橱窗和车流拍夜景'])expect(light).toContain(field);
  for(const reference of ['柔光参考：','硬光参考：','忽明忽暗参考：'])expect(light).not.toContain(reference);
  expect(sun).toContain('适合借助城市灯光');expect(sun).not.toContain(nightReading.sun.detail);
  const day=b.weather.hours[12];day.light={...day.light,phase:'day',character:'diffuse'};
  const r=hourReadings(day);b.weather.interpretation.hours[12].devices=deviceReadings(day,r,b.observer.solar);
  const dayLight=detailHtml(b,'light',12);
  expect(dayLight).toContain('柔光参考：');expect(dayLight).not.toMatch(/硬光参考：|忽明忽暗参考：/);
  for(const field of ['PM2.5','湿度','日出','能见度'])expect(light).not.toContain(field);
  for(const field of ['天色','降水概率','能见度','空气','PM2.5','PM10'])expect(weather).toContain(field);
  for(const field of ['湿度','低云','日出'])expect(weather).not.toContain(field);
  expect(detailHtml(b,'unknown',0)).toBe('');
 });
 it('prints available weather details in human units and source metadata remains reachable',()=>{
  const b=structuredClone(shanghaiJournal),h=b.weather.hours[0],metric=(value:number)=>({value,state:'ok' as const,sourceIds:['hidden'],notes:[]});
  h.weather.visibility=metric(12000);h.air.referenceAqi=metric(73);h.air.pm25=metric(12.4);h.air.pm10=metric(31);
  const r=hourReadings(h);b.weather.interpretation.hours[0]={...r,marks:b.weather.interpretation.hours[0].marks,sentences:['测试一句','测试二句'],devices:deviceReadings(h,r,b.observer.solar)};
  const html=detailHtml(b,'weather',0);expect(html).toContain('美国标准 AQI 73');expect(html).toContain('12 公里');expect(html).toContain('12.4 μg/m³');
  expect(html).not.toContain('detail-air-alert');
  expect(detailHtml(b,'sources',0)).toContain('署名与使用许可');expect(sourceRecordHtml(b,0)).toContain(b.weather.sources[0].provider);
 });
 it('places adverse AQI beside the main reading and groups missing fields separately from stale data',()=>{
  const b=structuredClone(shanghaiJournal),h=b.weather.hours[0];
  const missing={value:null,state:'missing' as const,sourceIds:[],notes:[]};
  h.weather.precipitationProbability=missing;h.air.pm25=missing;h.air.pm10=missing;
  h.air.referenceAqi={value:123,state:'stale',sourceIds:['air'],notes:[]};
  const r=hourReadings(h);
  Object.assign(b.weather.interpretation.hours[0],r,{devices:deviceReadings(h,r,b.observer.solar)});
  const {document}=parseHTML(detailHtml(b,'weather',0));
  const callout=document.querySelector('.detail-reading + .detail-air-alert')!;
  expect(callout.textContent).toContain('美国标准 AQI 123');
  expect(callout.textContent).toContain('对敏感人群不健康');
  expect(document.querySelector('.detail-notices')!.textContent).toContain('早些时候存下的数据');
  expect(document.querySelector('.detail-notices')!.textContent).not.toMatch(/PM2\.5|PM10|降水概率/);
  expect(document.querySelector('.detail-missing-note')!.textContent).toContain('降水概率、PM2.5、PM10');
  const rows=[...document.querySelectorAll('.device-fields > div')];
  for(const name of ['降水概率','PM2.5','PM10'])expect(rows.find(row=>row.querySelector('dt')!.textContent===name)?.querySelector('dd')?.textContent).toBe('—');
 });
 it('escapes explanation text and omits raw solar notes even for missing events',()=>{
  const b=structuredClone(shanghaiJournal);b.observer.solar.notes=['morningBlue 不适用 <script>'];
  b.weather.interpretation.hours[0].devices.wind.notices=['<img src=x onerror=alert(1)>'];
  expect(detailHtml(b,'wind',0)).toContain('&lt;img src=x onerror=alert(1)&gt;');
  expect(detailHtml(b,'wind',0)).not.toContain('<img');
  expect(detailHtml(b,'direction',0)).not.toMatch(/morningBlue|不适用|<script>/);
 });
});


describe('24-hour matrix and raw source audit',()=>{
 it('compares 24 columns and marks the current and selected hour independently',()=>{
  const b=structuredClone(shanghaiJournal);
  b.projectedAt=b.localDate+'T09:30:00+08:00';
  b.weather.interpretation.hours.forEach((reading, i)=>{
   reading.marks.timing=i<9?'past':i===9?'current':'future';
   reading.marks.recommendation=i===9?'主推时段 · 风光、人像':null;
   reading.marks.risks=i===10?['风很大']:[];
   reading.visibility.label='远景不明';
  });
  b.weather.hours[10].risks=[{code:'strong-wind',start:b.weather.hours[10].start,end:b.weather.hours[10].end,message:'hidden-raw-message',sourceIds:['raw-source-id']}];
  const r=b.weather.interpretation.hours[9];
  r.temperature.label='20°C';r.sky.label='独有天色标签';r.rain={...r.rain,key:'light',label:'独有雨标签'};
  const html=detailHtml(b,'hours',22);
  expect(html).toContain('<caption class="sr-only">今天24小时的天气和光线</caption>');
  expect(html.match(/scope="col"/g)).toHaveLength(25);
  expect(html.match(/<th scope="col" data-hour=/g)).toHaveLength(24);
  expect(html.match(/aria-current="time"/g)).toHaveLength(1);
  expect(html).toContain('<th scope="col" data-hour="9" class="hour-current" aria-current="time">');
  expect(html).toContain('<th scope="col" data-hour="22" class="hour-future hour-selected">');
  expect(hoursHtml(b)).not.toContain('hour-selected');
  expect(html).toContain('现在');expect(html).toContain('主推时段 · 风光、人像');expect(html).not.toContain('主推时段 · 街拍');
  expect(html).toContain('title="风很大"');expect(html).toContain('⚠');expect(html).toContain('class="hour-past"');
  expect(html).toContain('>20°</td>');
  for(const key of ['sky','rain','wind','light'] as const)expect(html).toContain(r[key].label);
  expect(html).toContain('<dt>远景</dt><dd>不明</dd>');
  expect(html).toContain(`${b.localDate} · 北京时间 · 天气为预报，光线为推算`);
  expect(html).toContain('tabindex="0" role="region" aria-label=');
  expect(html.match(/data-hour-detail="/g)).toHaveLength(24);
  expect(html).toContain('aria-label="09:00，天气和光线说明"');
  expect(html).toContain('colspan="24"><svg class="hours-temp-curve"');
  const popup=hourDetailHtml(b,9);
  expect(popup).toContain(`${b.location.name} · 北京时间`);expect(popup).toContain('>09:00</h3>');
  expect(popup).toContain('class="hour-note"');
  expect(popup).toContain('class="hour-meta"');
  expect(popup).not.toContain(r.temperature.detail);
  for(const raw of ['data-field','raw-source-id','hidden-raw-message','来源分歧','对比来源','有效 ·','暂无数据','US_EPA'])expect(html).not.toContain(raw);
 });
 it('moves only constant scenery and air labels into the strip, and breaks the curve at missing temperatures',()=>{
  const b=structuredClone(shanghaiJournal);
  for(const [i,hour] of b.weather.hours.entries()){
   hour.weather.temperature=i===2?{value:null,state:'missing',sourceIds:[],notes:[]}:{value:10+i,state:'ok',sourceIds:['synthetic-weather'],notes:[]};
  }
  for(const hour of b.weather.interpretation.hours){
   hour.visibility={...hour.visibility,label:'很清晰'};
   hour.air={...hour.air,label:'空气对敏感人群不健康',key:'sensitive'};
  }
  const constant=hoursHtml(b);
  expect(constant).toContain('全天一致');expect(constant).toContain('<dt>远景</dt><dd>很清晰</dd>');
  expect(constant).toContain('<dt>空气</dt><dd>对敏感人群不健康（美国标准）</dd>');
  expect(constant).not.toMatch(/data-metric="(visibility|air)"/);
  for(const key of ['sky','temperature','rain','wind','light'])expect(constant).toContain(`data-metric="${key}"`);
  expect(constant.match(/<ellipse /g)).toHaveLength(23);
  expect(constant).toMatch(/<path d="M0\.5[^"]*M3\.5/);
  b.weather.interpretation.hours[9].visibility.label='清晰';b.weather.interpretation.hours[10].air.label='空气良好';
  b.weather.interpretation.hours[10].air.key='good';
  const varying=hoursHtml(b);
  expect(varying).not.toContain('hours-constant-summary');
  expect(varying).toContain('data-metric="visibility"');expect(varying).toContain('data-metric="air"');
  expect(varying).toContain('title="空气对敏感人群不健康">敏感<span class="sr-only">（空气对敏感人群不健康）</span>');
 });
 it('retains all 24 complete raw hours and solar notes at the end of sources, once in noscript',()=>{
  const b=structuredClone(shanghaiJournal);b.observer.solar.notes=['morningBlue technical note <script>'];
  b.weather.hours[0].weather.temperature={value:1,state:'conflict',sourceIds:['one'],notes:['来源分歧说明'],alternatives:[{sourceId:'two',value:8}]};
  const html=detailHtml(b,'sources',0);
  for(const removed of ['sources-raw-hours','sources-method','sources-solar','时间口径与空气数据说明','太阳计算原始备注'])expect(html).not.toContain(removed);
  expect(html).toContain('<h3 tabindex="-1">署名与使用许可</h3>');
  expect(html).toContain('<dl class="sources-credits">');
  expect(html).not.toContain('morningBlue technical note');
  const noscript=pageHtml(b).split('<noscript>')[1];expect(noscript.match(/id="hour-/g)).toHaveLength(24);
  for(const text of ['对比来源','来源分歧说明','one','two','太阳计算参考 00:30'])expect(noscript).toContain(text);
  for(let i=0;i<24;i++)expect(noscript.match(new RegExp(`id="hour-${i}"`,'g'))).toHaveLength(1);
 });
 it('escapes both table labels and composed note, metadata and notices',()=>{
  const b=structuredClone(shanghaiJournal),r=b.weather.interpretation.hours[0];
  b.location.name='<img onerror=location>';
  b.weather.hours[0].weather.precipitation=photoMetric(0);
  r.rain=hourReadings(b.weather.hours[0]).rain;
  r.sky.label='<script>';
  r.sky.detail='<img onerror=sky>';
  r.sky.key='unknown';
  r.marks.recommendation='<b>好时段</b>';
  r.marks.risks=['<svg>'];
  r.devices.wind.notices=['<img onerror=notice>'];
  const html=detailHtml(b,'hours',0)+hourDetailHtml(b,0);
  for(const value of ['&lt;script&gt;','&lt;img onerror=sky&gt;','&lt;img onerror=location&gt;',
    '&lt;b&gt;好时段&lt;/b&gt;','&lt;svg&gt;','&lt;img onerror=notice&gt;'])expect(html).toContain(value);
  expect(html).not.toMatch(/<script>|<img|<svg>/);
  r.sentences=['逐时说明。','空气较差。这一小时主推<i>街头光影几何</i>。'];
  const meta=parseHTML(hourDetailHtml(b,0)).document.querySelector('.hour-meta')!;
  expect(meta.innerHTML).toContain('主推：&lt;i&gt;街头光影几何&lt;/i&gt;');
  expect(meta.innerHTML).not.toContain('好时段');
 });
 it('keeps unique notices and keeps the pocket-watch summary out of the note',()=>{
  const b=structuredClone(shanghaiJournal),r=b.weather.interpretation.hours[9];
  r.sentences=[r.sky.detail,'怀表的逐时说明'];
  r.devices.wind.notices=['缺失提醒。','早些时候存下的数据。'];
  r.devices.weather.notices=['缺失提醒。','云量有来源分歧。'];
  const {document}=parseHTML(hourDetailHtml(b,9));
  expect(document.querySelector('.hour-notices')!.textContent).toBe('缺失提醒。 早些时候存下的数据。 云量有来源分歧。');
  expect(document.querySelector('.hour-note')!.textContent).not.toContain('怀表的逐时说明');
 });
});

describe('hourly photography notes',()=>{
 const index=12;
 function scene(edit: (hour: typeof shanghaiJournal.weather.hours[number]) => void = () => {}) {
  const b=structuredClone(shanghaiJournal),hour=b.weather.hours[index];
  Object.assign(hour.weather,{
   weatherCode:photoMetric(0),cloudTotal:photoMetric(10),humidity:photoMetric(64),visibility:photoMetric(24000),
   windSpeed:photoMetric(3),windGust:photoMetric(3),precipitation:photoMetric(0),precipitationProbability:photoMetric(10),
  });
  hour.light=photoLight();
  hour.air.referenceAqi=photoMetric(40);
  hour.risks=[];
  edit(hour);
  const readings=hourReadings(hour);
  b.weather.interpretation.hours[index]={
   ...readings,devices:deviceReadings(hour,readings,b.observer.solar),sentences:hourSentence(readings,hour),
   marks:{timing:'current',recommendation:null,risks:[]},
  };
  const detail=parseHTML(hourDetailHtml(b,index)).document;
  const meaning=(kind: 'wind'|'light'|'weather')=>parseHTML(detailHtml(b,kind,index)).document.querySelector('.device-meaning')!.textContent;
  return {b,detail,meaning,note:detail.querySelector('.hour-note')!.textContent,meta:detail.querySelector('.hour-meta')!.textContent};
 }
 it('uses the dominant 5-level gust once in the note and uses no level prefix in the wind meaning',()=>{
  const {b,note,meta,meaning}=scene(hour=>{
   hour.weather.windSpeed=photoMetric(6);
   hour.weather.windGust=photoMetric(10);
  });
  expect(note).toContain('阵风可达 5 级');
  expect(note.match(/脚架要挂重物/g)).toHaveLength(1);
  expect(note).not.toMatch(/4 级|树影轻晃|容易拍虚/);
  expect(meta).toBe('云量 10% · 湿度 64% · 阵风 5 级');
  expect(b.weather.interpretation.hours[index].devices.wind.meaning[0]).toBe('阵风偏强，枝叶明显摇摆，脚架要挂重物，手持长焦容易糊。');
  expect(meaning('wind')).not.toMatch(/阵风 \d+ 级/);
 });
 it.each([['day','阳光直落'],['night','街灯、橱窗和车流']] as const)(
  'a clear dry %s fuses sky and light and skips the low rain chance', (phase,light)=>{
   const {note,meta,meaning}=scene(hour=>{hour.light=phase==='night'?photoLight('night','unknown',-20):photoLight();});
   expect(note).toContain(light);
   expect(note).not.toMatch(/降水几无可能|基本不会下雨|能见度|湿度|空气洁净|10%/);
   expect(meaning('weather')).not.toMatch(/降水几无可能|基本不会下雨|能见度|24 公里|美国标准 AQI|云量约/);
   expect(meta).toBe('云量 10% · 湿度 64%');
   if(phase==='night')expect(meaning('weather')).not.toContain('直射光');
  });
 it('says how the distant view and unhealthy AQI coexist and shows the AQI once in the note',()=>{
  const {b,note,meaning}=scene(hour=>{hour.air.referenceAqi=photoMetric(157);});
  expect(note).toMatch(/远景虽清，但美国标准 AQI 157.*空气偏重/);
  expect(note.match(/美国标准 AQI 157/g)).toHaveLength(1);
  expect(note).toContain('户外尽量缩短停留');
  expect(meaning('weather')).toContain('远景极清');
  expect(meaning('weather')).not.toMatch(/能见度|24 公里|AQI|缩短停留/);
  expect(detailHtml(b,'weather',index)).toMatch(/detail-air-alert[^>]*>.*美国标准 AQI 157/);
 });
 it('preserves strong rain chances and the lens condensation note separately from the numeric humidity',()=>{
  const {note,meta}=scene(hour=>{
   hour.weather.precipitationProbability=photoMetric(69);
   hour.weather.humidity=photoMetric(90);
  });
  expect(note).toContain('有 69% 概率下雨');
  expect(note).toContain('从冷处进暖处镜头容易起雾');
  expect(note).not.toContain('湿度 90%');
  expect(meta).toContain('湿度 90%');
 });
 it('switches umbrella advice to camera protection when gusts make an umbrella hard to use',()=>{
  const {b,note,meaning}=scene(hour=>{
   hour.weather.precipitationProbability=photoMetric(69);
   hour.weather.windSpeed=photoMetric(4);
   hour.weather.windGust=photoMetric(11.5);
  });
  const advice='降水概率 69%，给相机备好防雨罩';
  for(const text of [note,meaning('weather'),b.weather.interpretation.hours[index].sentences.join('')]){
   expect(text).toContain(advice);
   expect(text).not.toContain('带把伞');
  }
 });
 it('fuses overcast light and shows a single cloud notice with the comparison values',()=>{
  const {detail,note,meta}=scene(hour=>{
   hour.weather.weatherCode=photoMetric(3);
   hour.weather.cloudTotal={...photoMetric(90),state:'stale',alternatives:[{sourceId:'backup',value:20}]};
   hour.light=photoLight('day','diffuse');
  });
  expect(note).toContain('厚云铺满天幕，像一块天然柔光布');
  expect(note).not.toContain('天色匀净发灰');
  expect(meta).toContain('云量 90%');
  const notices=detail.querySelector('.hour-notices')!.textContent;
  expect(notices.match(/早些时候存下的数据/g)).toHaveLength(1);
  expect(notices).toContain('一家说 90%，另一家说 20%');
 });
 it('prioritizes actual rain over a clear sky and keeps the hourly amount in the meta line',()=>{
  const {note,meta,meaning}=scene(hour=>{hour.weather.precipitation=photoMetric(0.8);});
  expect(note).toContain('镜头前记得擦水');
  expect(note+meaning('weather')).not.toMatch(/晴空|阳光直落|0\.8 毫米/);
  expect(meta).toContain('雨量 约 0.8 毫米/小时');
 });
 it.each([0,0.8])('snow with %s mm of meltwater keeps winter actions and omits rain advice',precipitation=>{
  const {note,meaning,b}=scene(hour=>{
   hour.weather.weatherCode=photoMetric(71);
   hour.weather.precipitation=photoMetric(precipitation);
   hour.weather.precipitationProbability=photoMetric(80);
  });
  for(const text of [note,meaning('weather'),b.weather.interpretation.hours[index].sentences.join('')]){
   expect(text).toContain('防滑和电池保暖');
   expect(text).not.toMatch(/下雨|转雨|伞|雨具/);
  }
 });
 it('retains simultaneous thunder, heavy-rain, strong-wind and freezing-rain warnings once',()=>{
  const {detail,note}=scene(hour=>{
   hour.weather.weatherCode=photoMetric(66);
   hour.risks=(['thunderstorm','heavy-rain','strong-wind'] as const).map(code=>({
    code,start:hour.start,end:hour.end,message:'来源风险记录',sourceIds:[],
   }));
  });
  for(const code of ['thunderstorm','heavy-rain','strong-wind','sleet'] as const){
   const label=HAZARD_WORDS[code].label;
   expect(note.split(label)).toHaveLength(2);
   expect(detail.querySelector('.hour-notices')?.textContent ?? '').not.toContain(label);
  }
  expect(note).not.toMatch(/拍人像|晴空|阳光直落/);
  expect(note.match(/。/g)!.length).toBeLessThanOrEqual(3);
 });
});

describe('V08E printed wording and state branches',()=>{
 it('keeps missing times neutral and data-only chapters connected to the weather evidence',()=>{
  const b=structuredClone(shanghaiJournal);
  expect(time(null)).toBe('—');expect(range(null)).toBe('—');
  b.body.editorial=null;b.body.mode='data-only';b.status='data-only';b.edition=null;
  b.body.timeline.windows=[];
  const paper=bookHtml(b);
  expect(paper.match(/<h3>候选拍摄时段<\/h3>/g)).toHaveLength(3);
  expect(paper.match(/data-detail="advice-/g)).toHaveLength(3);
  expect(paper).not.toContain('journal-film-card');
 });
 it('limits state labels to sources and keeps the subscription timezone',()=>{
  const b=structuredClone(shanghaiJournal);b.weather.state='ready';expect(bookHtml(b)).not.toContain('数据不全');expect(bookHtml(b)).not.toContain('数据可用');
  for(const state of ['partial','stale','unavailable'] as const){b.weather.state=state;expect(bookHtml(b)).not.toContain('数据不全');}
  const html=pageHtml(b);expect(html).not.toContain('天气为预报 · 太阳为天文推算 · 拍法为建议');expect(html).not.toContain('天气为预报，太阳为天文推算，拍法为建议。');expect(detailHtml(b,'sources',0)).toContain('期次与时间');expect(html).not.toContain('数据与素材说明');
  expect(html).toContain('北京时间 · Asia/Shanghai');expect(html).not.toContain('这是根据预报推算的机会，不是保证');
  for(const phrase of ['请阅读','详见'])expect(bookHtml(b)).not.toContain(phrase);
 });
});


describe('source reading sheet',()=>{
 it('groups the colophon facts and counts the hourly errata shown below',()=>{
  const b=structuredClone(shanghaiJournal);
  b.location.name='南昌';b.location.administrativePath=['江西','南昌市','南昌','东湖区'];
  b.contentGeneratedAt=`${b.localDate}T08:30:47+08:00`;
  b.weatherCheckedAt='2026-01-01T23:58:21+08:00';
  b.weather.state='partial';
  b.weather.sources.forEach(source=>{source.status='ok';});
  b.weather.sources[0].status='failed';
  b.observer.comparisons=[];
  for(const hour of b.weather.hours)
   for(const metric of [...Object.values(hour.weather),...Object.values(hour.air)])metric.state='ok';
  for(const [index,hour] of b.weather.hours.slice(0,2).entries())
   hour.weather.temperature={value:null,state:'missing',sourceIds:[],notes:[`缺少气温预报 ${index}`]};
  b.weather.hours[2].weather.humidity.state='conflict';
  b.weather.hours[3].weather.windSpeed.state='stale';
  const {document}=parseHTML(detailHtml(b,'sources',0));
  const facts=document.querySelector('.detail-edition-grid')!;
  expect(document.querySelector('.detail-header .note')?.textContent).toBe(`江西 / 南昌市 / 东湖区 · ${b.localDate} · 北京时间`);
  expect([...facts.querySelectorAll('dt')].map(term=>term.textContent)).toEqual(['数据状态','当前版本','内容生成','天气检查']);
  const values=[...facts.querySelectorAll('dd')].map(value=>value.textContent);
  const sourceCount=b.weather.sources.length;
  expect(values[0]).toContain(`部分数据可用 · ${sourceCount-1}/${sourceCount} 项来源正常 · 2 段小时数据缺失或分歧 · 1 段小时数据为旧数据`);
  expect(values.slice(2)).toEqual(['08:30','2026-01-01 23:58']);
  expect(document.querySelectorAll('.source-table--plain thead th')).toHaveLength(3);
  expect(document.querySelector('.source-table--plain th[scope="row"]')?.textContent).toBe('气温');
  expect(document.querySelector('.anomaly-span-list button[data-source-jump="temperature"][data-source-hour="0"]')?.textContent).toBe('00:00–02:00 →');
 });
 it('labels live and legacy providers by their role and compacts the catalogue clocks',()=>{
  const b=structuredClone(shanghaiJournal),base=b.weather.sources[0];
  const ids=['open-meteo-gfs','open-meteo-air-quality','open-meteo-cams','open-meteo-ecmwf-ifs:ecmwf_ifs','met-norway','suncalc','future'];
  b.weather.sources=ids.map((id,index)=>({...base,id,provider:'上游',dataset:'数据集',
   kind:index===5?'astronomical':'forecast',fetchedAt:index===1?'2026-01-01T23:58:21+08:00':`${b.localDate}T13:41:21+08:00`}));
  const {document}=parseHTML(detailHtml(b,'sources',0));
  const buttons=[...document.querySelectorAll('.sources-catalog button')];
  expect(buttons.map(button=>button.textContent)).toEqual([
   '常规天气与云量 →','空气质量与通透度 →','空气质量与通透度 →','高分辨率气象预报 →','交叉核对预报 →','太阳角度与光时推算 →','上游 →',
  ]);
  expect(buttons.every(button=>!button.hasAttribute('aria-haspopup'))).toBe(true);
  expect(document.querySelector('.sources-catalog .sources-dataset')?.textContent).toBe('上游 · 数据集');
  const times=[...document.querySelectorAll('.sources-catalog td:last-child')].map(time=>time.textContent);
  expect(times.slice(0,2)).toEqual(['13:41','2026-01-01 23:58']);
  expect(times[5]).toBe('按地点与日期计算');
 });
 it('shows source states before expanded complete diagnostics',()=>{
  const b=structuredClone(shanghaiJournal);b.weather.state='partial';b.weather.interpretation.dataNote='能见度缺失；这份预报只来自一家天气模型，没有经过第二家核对';
  b.weather.warnings=['上游诊断 <script>','上游诊断 <script>'];
  const html=detailHtml(b,'sources',0);
  expect(html).toContain('<p class="note">能见度缺失</p>');expect(html).not.toContain('没有经过第二家核对');
  expect(html).toContain('缺失与分歧');
  expect(html.match(/上游诊断 &lt;script&gt;/g)).toHaveLength(1);
  expect(html.indexOf('来源状态')).toBeLessThan(html.indexOf('缺失与分歧'));
  expect(html).not.toContain('这些信息从哪里来');
  b.weather.state='ready';expect(detailHtml(b,'sources',0)).not.toContain('<p class="note">能见度缺失</p>');
 });
 it('keeps four overview columns and moves complete metadata to source-name details',()=>{
  const b=structuredClone(shanghaiJournal),source=b.weather.sources[0];
  b.weather.sources=['ok','stale','failed','disabled'].map((status,i)=>({...source,fetchedAt:null,status:status as typeof source.status,id:`source-${i}`,provider:`上游 <${i}>`,dataset:`数据集 ${i}`,model:'模型 <script>',nativeResolution:'格网 1°'}));
  const html=detailHtml(b,'sources',0);
  for(const text of ['可用','旧数据','获取失败','已停用','未提供','上游 &lt;0&gt;'])expect(html).toContain(text);
  expect(html).not.toContain('上游发布');expect(html).not.toContain('查看来源详情');
  const detail=sourceRecordHtml(b,0);for(const text of ['格网 1°','模型 &lt;script&gt;','预报 · forecast','source-0','来源与署名说明','适用时段'])expect(detail).toContain(text);
  expect(detail).not.toContain('<script>');
  expect(html.match(/data-source-record="/g)).toHaveLength(4);
  const {document} = parseHTML(html);
  expect(document.querySelectorAll('.sources-catalog thead th[scope="col"]')).toHaveLength(4);
  expect(html).not.toContain('<script>');
  b.weather.sources=[];expect(detailHtml(b,'sources',0)).toContain('本次简报未提供来源记录。');
 });
});

describe('shared sources and static reading', () => {
 it('keeps runtime source drill-down controls and uses working native links in static reading', () => {
  const { journal } = browserJournal();
  const b = journal;
  b.weather.hours[0].weather.temperature.value = null;
  b.weather.hours[0].weather.temperature.state = 'missing';
  b.weather.hours[1].weather.temperature={value:null,state:'missing',sourceIds:[],notes:['缺少下一小时气温']};
  const sources = detailHtml(b,'sources',8);
  for (const value of ['class="detail-shell"', '当前版本', '署名与使用许可', 'CC BY 4.0', 'data-source-table', 'data-source-record="0"', 'data-source-jump="temperature"'])
   expect(sources).toContain(value);
  expect(sources).not.toContain('参考知识');
  expect(sources).not.toContain('knowledge-list');
  const staticHtml = pageHtml(b,8).split('<noscript>')[1];
  expect(staticHtml).toContain('.static-reading .detail-shell{display:block}');
  expect(staticHtml).toContain('href="#static-source-0"');
  expect(staticHtml).toContain('id="static-source-0"');
  expect(staticHtml).toContain('<a class="table-open-btn" href="#hour-0">00:00–02:00 →</a>');
  expect(staticHtml).not.toContain('data-source-jump="temperature"');
  expect(staticHtml).toContain('href="#static-hours"');
  const window = journal.body.timeline.windows[0];
  expect(staticHtml).toContain('.static-reading .timeline-filter-bar');
  expect(staticHtml).toContain(`class="window-time-chip schedule-slot-chip" data-detail="window-${window.id}"`);
  const advice = staticHtml.slice(staticHtml.indexOf('id="static-advice-landscape"'), staticHtml.indexOf('id="static-timeline"'));
  expect(advice).toContain('风光 · 气象依据与参考知识');
  expect(advice).toContain('class="schedule-rating"');
  expect(advice).toMatch(/<a class="window-time-chip schedule-slot-chip" [^>]+href="#static-windows?-/u);
  expect(advice).not.toMatch(/目标模型评估|detail-goal-times/u);
  expect(staticHtml).toContain(`href="#static-window-${window.id}"`);
  expect(staticHtml).toContain(`id="static-window-${window.id}"`);
  const groups = [...new Set([...staticHtml.matchAll(/href="#(static-windows?-[^"]+)"/g)].map(([, id]) => id))];
  expect(groups).toHaveLength(journal.body.timeline.windows.length);
  for (const id of groups) expect(staticHtml).toContain(`id="${id}"`);
  expect(staticHtml).not.toContain('id="detail-sec-');
 });
});

it('filters rendered opportunity rows, genre sections and individual slots by genre × period', () => {
 const { journal } = browserJournal();
 const body = journal.body, original = body.timeline.windows[0];
 const at = (clock: string) => `${journal.localDate}T${clock}:00+08:00`;
 const slot = (id: string, start: string, end: string, genre: typeof original.genre = 'landscape'): typeof original => ({
  ...original, id, genre, range: {start: at(start), end: at(end)}, qualification: 'eligible',
  status: 'past', short: false, blockers: [], reasons: ['沿河岸取景。'],
 });
 body.timeline.windows = [
  slot('early', '06:00', '07:00'), slot('long', '08:00', '17:00'),
  {...slot('risk', '10:00', '11:00'), reasons: ['阵风较强。']},
  {...slot('short', '12:00', '12:08'), short: true},
  {...slot('blocked', '13:00', '14:00'), qualification: 'blocked'},
  {...slot('unknown', '14:00', '15:00'), qualification: 'unknown'},
  {...slot('portrait', '18:00', '19:00', 'portrait'), status: 'future'},
 ];
 journal.observer.solar.sunrise = null;
 journal.observer.solar.sunset = null;
 const {document} = parseHTML(`<html><body>${detailHtml(journal, 'timeline', 0)}</body></html>`);
 const root = document.body;
 const group = (genre: string) => root.querySelector<HTMLElement>(`.schedule-genre-group[data-window-genre="${genre}"]`)!;
 const chip = (id: string) => root.querySelector<HTMLElement>(`[data-detail="window-${id}"]`)!;
 const row = (id: string) => chip(id).closest<HTMLTableRowElement>('tr')!;
 const empty = (section: string) => root.querySelector<HTMLElement>(`[data-detail-section="${section}"] [data-timeline-filter-empty]`)!;
 const reset = root.querySelector<HTMLButtonElement>('[data-timeline-toolbar-reset]')!;
 const status = root.querySelector('[data-timeline-filter-status][aria-live="polite"]')!;

 expect(row('early')).toBe(row('long'));
 expect(row('early').hasAttribute('data-single-slot')).toBe(false);
 expect(row('portrait').hasAttribute('data-single-slot')).toBe(true);
 expect(reset.hidden).toBe(true);
 expect(row('early').querySelector('.schedule-reason')?.textContent).toBe('沿河岸取景。');
 expect(new Set(['early','risk','short','blocked','unknown'].map(row)).size).toBe(5);
 expect([...group('landscape').querySelectorAll('.state-pill')].map(el => el.textContent)).toEqual(['短时机会','天气风险阻断','气象风险资料不足']);
 expect(group('landscape').textContent).not.toContain('已结束');
 expect(chip('portrait').textContent).toContain('未开始');
 expect(chip('long').dataset.windowPeriods).toBe('morning daytime evening');

 applyTimelineFilters(root, 'landscape');
 applyTimelineFilters(root, undefined, 'evening');
 expect(root.querySelector('[data-timeline-genre][aria-pressed=true]')?.getAttribute('data-timeline-genre')).toBe('landscape');
 expect(chip('early').hidden).toBe(true);
 expect(chip('long').hidden).toBe(false);
 expect(row('long').hidden).toBe(false);
 expect(row('risk').hidden).toBe(true);
 expect(group('landscape').hidden).toBe(false);
 expect(group('portrait').hidden).toBe(true);
 expect(empty('active').hidden).toBe(false);
 expect(empty('active').querySelector('[data-timeline-reset]')?.textContent).toBe('重置筛选');
 expect(empty('past').hidden).toBe(true);
 expect(reset.hidden).toBe(false);

 applyTimelineFilters(root, 'portrait');
 expect(root.querySelector('[data-timeline-period][aria-pressed=true]')?.getAttribute('data-timeline-period')).toBe('evening');
 expect(row('portrait').hidden).toBe(false);
 expect(group('portrait').hidden).toBe(false);
 expect(group('landscape').hidden).toBe(true);
 expect(empty('active').hidden).toBe(true);
 expect(empty('past').hidden).toBe(false);
 applyTimelineFilters(root, undefined, 'morning');
 expect(group('portrait').hidden).toBe(true);
 expect(empty('active').hidden).toBe(false);
 expect(status.textContent).toBe('符合当前筛选的拍摄时段共 0 段。');
 applyTimelineFilters(root, 'all', 'all');
 expect(root.querySelectorAll('[data-opportunity-row][hidden], .schedule-slot-chip[hidden], .schedule-genre-group[hidden]')).toHaveLength(0);
 expect(empty('active').hidden && empty('past').hidden).toBe(true);
 expect(reset.hidden).toBe(true);
 expect(status.textContent).toBe('共 7 段拍摄记录。');
});
