import type { ReadableJournal } from '../../shared/journal-read';
import type { Hour, Metric, Source } from '../../domain/types';
import { AIR_UNITS, WEATHER_UNITS } from '../../domain/schemas';
import { compactTimeRange as span } from './journal-format';
import { shanghaiIso } from '../../domain/time';
import { formatLegacyCoverageNote, humanizeSeriesNote } from '../../shared/weather-evidence-notes';

type WeatherKey = keyof Hour['weather'];
type AirKey = keyof Hour['air'];
export type FieldKey = WeatherKey | AirKey;
export const sourceGroups = [
 {id:'weather',name:'温湿与降水',fields:['temperature','humidity','weatherCode','precipitation','precipitationProbability']},
 {id:'wind',name:'风况',fields:['windSpeed','windGust','windFrom']},
 {id:'cloud',name:'云量与能见度',fields:['cloudTotal','cloudLow','cloudMid','cloudHigh','visibility']},
 {id:'air',name:'空气',fields:['referenceAqi','pm25','pm10']},
 {id:'light',name:'太阳与光线',fields:[]},
] as const;
export type SourceGroup = typeof sourceGroups[number]['id'];
export const fieldNames:Record<FieldKey,string> = {temperature:'气温',humidity:'湿度',weatherCode:'天气代码',precipitation:'小时降水',precipitationProbability:'降水概率',windSpeed:'平均风',windGust:'小时最大阵风',windFrom:'风向（来向）',cloudTotal:'总云量',cloudLow:'低云量',cloudMid:'中云量',cloudHigh:'高云量',visibility:'能见度',referenceAqi:'参考 AQI',pm25:'PM2.5',pm10:'PM10'};
export const fieldKeys = sourceGroups.flatMap(g=>[...g.fields]) as FieldKey[];
export const fieldUnit = (key:FieldKey) => key in WEATHER_UNITS ? WEATHER_UNITS[key as WeatherKey] : AIR_UNITS[key as AirKey];
export const fieldTiming = (key:FieldKey) => ['precipitation','windGust'].includes(key)?'所示小时区间': '小时起点';
export const hourMetric = (h:Hour,key:FieldKey):Metric<number> => key in h.weather ? h.weather[key as WeatherKey] : h.air[key as AirKey];
export const groupFor = (key:FieldKey):SourceGroup => sourceGroups.find(g=>(g.fields as readonly string[]).includes(key))!.id;
export const sourceStates = {ok:'有效',missing:'缺失',stale:'旧数据',conflict:'来源分歧'};
export const sourceTime = (v:string|null) => v ? `${shanghaiIso(v).slice(0,19).replace('T',' ')} 北京时间` : '未提供';

export function sourceRole(source: Pick<Source, 'id' | 'kind' | 'provider'>) {
 const id = source.id.split(':')[0];
 if (source.kind === 'astronomical' || id === 'suncalc') return '太阳角度与光时推算';
 if (id === 'met-norway') return '交叉核对预报';
 if (['open-meteo-cams', 'open-meteo-air-quality', 'cams'].includes(id)) return '空气质量与通透度';
 if (['open-meteo-ecmwf-ifs', 'open-meteo-ecmwf', 'open-meteo-ecmwf-sunset', 'ecmwf'].includes(id)) return '高分辨率气象预报';
 if (id === 'open-meteo-gfs' || id === 'gfs' || (id === 'open-meteo' && source.kind === 'forecast')) return '常规天气与云量';
 return source.provider;
}

export function anomalyRanges(b:ReadableJournal){
 const result:{key:FieldKey;start:number;end:number;state:Metric<number>['state'];notes:string[]}[]=[];
 for(const key of fieldKeys){
  let previous:typeof result[number]|undefined;
  b.weather.hours.forEach((h,i)=>{
   const m=hourMetric(h,key);
   if(m.state==='ok'){previous=undefined;return;}
   if(previous&&previous.end===i&&previous.state===m.state&&JSON.stringify(previous.notes)===JSON.stringify(m.notes))previous.end=i+1;
   else {previous={key,start:i,end:i+1,state:m.state,notes:[...m.notes]};result.push(previous);}
  });
 }
 return result;
}

type AnomalyRange = ReturnType<typeof anomalyRanges>[number];
type AnomalySpan = Pick<AnomalyRange, 'start' | 'end'>;
type AnomalyRow = Pick<AnomalyRange, 'key' | 'state'> & { spans: AnomalySpan[]; totalHours: number };

export function groupedAnomalyRows(ranges: readonly AnomalyRange[]) {
 const rows = new Map<string, AnomalyRow>();
 for (const { key, state, start, end } of ranges) {
  const id = `${key}:${state}`;
  let row = rows.get(id);
  if (!row) {
   row = { key, state, spans: [], totalHours: 0 };
   rows.set(id, row);
  }
  const previous = row.spans.at(-1);
  if (previous?.end === start) previous.end = end;
  else row.spans.push({ start, end });
  row.totalHours += end - start;
 }
 return [...rows.values()];
}

export function varyingSource(b:ReadableJournal,key:FieldKey){return new Set(b.weather.hours.map(h=>JSON.stringify([...hourMetric(h,key).sourceIds].sort()))).size>1;}
export function sourceRows(b:ReadableJournal,group:SourceGroup,onlyAnomalies=false){
 const fields=sourceGroups.find(g=>g.id===group)!.fields;
 return b.weather.hours.flatMap((h,index)=>{
  const abnormal=fields.some(k=>hourMetric(h,k).state!=='ok');
  // The light group has no metric states; preserve risks and explicit unknown light.
  const lightAbnormal=h.light.character==='unknown'||h.risks.length>0;
  return onlyAnomalies&&!(group==='light'?lightAbnormal:abnormal)?[]:[{h,index}];
 });
}
export function tableValue(key:FieldKey,m:Metric<number>){
 if(m.value===null)return '— 缺失';
 const value=key==='visibility'?String(Number((m.value/1000).toFixed(3))):String(m.value);
 return `${value}${m.state==='ok'?'':` · ${sourceStates[m.state]}`}`;
}

const e=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const list=(items:readonly string[])=>`<ul>${[...new Set(items)].map(x=>`<li>${e(x)}</li>`).join('')}</ul>`;
const clock=(v:string)=>shanghaiIso(v).slice(11,16);
const context=(b:ReadableJournal)=>`<p>${e(b.location.name)} · ${e(b.localDate)} · 北京时间</p>`;

function formatMetricNote(note: string): string {
 const cleaned = humanizeSeriesNote(note);
 return cleaned && cleaned !== note.trim() ? cleaned : formatLegacyCoverageNote(note) ?? note;
}

function sourceInfo(b:ReadableJournal,id:string,heading=true){
 const s=b.weather.sources.find(s=>s.id===id);
 if (!s) return `<p>${e(id)} · 来源详情未提供</p>`;
 const linkTarget = /^https?:\/\//i.test(s.attributionUrl) ? ' target="_blank" rel="noreferrer"' : '';
 return `<section class="source-evidence">
  ${heading ? `<h4>${e(s.provider)} · ${e(s.dataset)}</h4>` : ''}
  <dl>
    <dt>来源编号</dt><dd>${e(id)}</dd>
    <dt>模型</dt><dd>${e(s.model ?? '未提供')}</dd>
    <dt>原生分辨率</dt><dd>${e(s.nativeResolution ?? '未提供')}</dd>
    <dt>${s.id === 'met-norway' ? '最近预报下载' : '数据获取'}</dt><dd>${e(sourceTime(s.fetchedAt))}</dd>
    <dt>上游发布</dt><dd>${e(sourceTime(s.issuedAt))}</dd>
    <dt>适用时段</dt><dd>${e(sourceTime(s.validFrom))} — ${e(sourceTime(s.validTo))}</dd>
  </dl>
  <a href="${e(s.attributionUrl)}"${linkTarget}>来源与署名说明 ↗</a>
 </section>`;
}
export function anomaliesHtml(b: ReadableJournal, ranges: readonly AnomalyRange[]) {
 if (!ranges.length) return '<p>各项小时指标均有效。</p>';
 const rows = groupedAnomalyRows(ranges).map(({ key, state, spans, totalHours }) => {
  const buttons = spans.map(({ start, end }) => {
   const label = span({ start: b.weather.hours[start].start, end: b.weather.hours[end - 1].end });
   return `<button type="button" class="table-open-btn" data-source-jump="${key}" data-source-hour="${start}">${label} →</button>`;
  }).join('');
  const hours = spans.length > 1 ? `共 ${totalHours} 小时` : `${totalHours} 个小时`;
  return `<tr><th scope="row">${fieldNames[key]}</th><td><div class="anomaly-span-list">${buttons}</div></td><td>${hours} · ${sourceStates[state]}</td></tr>`;
 }).join('');
 return `<div class="source-table-scroll"><table class="source-table source-table--plain"><caption>逐项缺失、旧数据与来源分歧</caption><thead><tr><th scope="col">指标</th><th scope="col">涉及时段</th><th scope="col">情况</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}
export function sourceTableHtml(b:ReadableJournal,group:SourceGroup='weather',onlyAnomalies=false,selected=0,interactive=true){
 const g=sourceGroups.find(g=>g.id===group)!;
 const rows=sourceRows(b,group,onlyAnomalies);
 const varying=new Set(g.fields.filter(key=>varyingSource(b,key)));
 const activeHour=rows.find(row=>row.index===selected)?.index??rows[0]?.index;
 const firstField=group==='light'?'light':g.fields[0];
 const button=(index:number,key:string,text:string)=>interactive?`<button type="button" data-source-cell="${key}" data-source-hour="${index}" tabindex="${index===activeHour&&key===firstField?0:-1}" aria-label="${clock(b.weather.hours[index].start)} · ${e(key==='light'?'太阳与光线依据':fieldNames[key as FieldKey])} · ${e(text)}">${e(text)}</button>`:e(text);
 const table=`<div class="source-table-scroll" tabindex="${interactive?-1:0}" role="region" aria-label="${g.name}数据表"><table class="source-table source-table--hourly" data-source-group-table="${group}"><caption>${g.name} · ${rows.length} / 24 个小时</caption><thead><tr><th scope="col">时间</th>${group==='light'?'<th scope="col">太阳高度 °</th><th scope="col">太阳方位 °</th><th scope="col">光线判断 / 依据</th>':g.fields.map(k=>`<th scope="col">${fieldNames[k]}${k==='weatherCode'?'':` <small>${e(k==='visibility'?'km':fieldUnit(k))}</small>`}</th>`).join('')}</tr></thead><tbody>${rows.map(({h,index})=>{
 const current=Date.parse(h.start)<=Date.parse(b.projectedAt)&&Date.parse(b.projectedAt)<Date.parse(h.end);
 return `<tr data-source-row="${index}"${current?' aria-current="time"':''}${index===selected?' class="source-selected"':''}><th scope="row">${clock(h.start)}${current?'<small>当前</small>':''}${index===selected?'<small>所选小时</small>':''}${h.risks.length?'<small class="source-risk-badge">⚠ 风险</small>':''}</th>${group==='light'?`<td>${h.light.altitude===null?'—':h.light.altitude.toFixed(1)}</td><td>${h.light.azimuth===null?'—':h.light.azimuth.toFixed(1)}</td><td>${button(index,'light',h.light.description)}</td>`:g.fields.map(k=>`<td>${button(index,k,tableValue(k,hourMetric(h,k)))}${varying.has(k)?'<small>来源随小时变化</small>':''}</td>`).join('')}</tr>`;
 }).join('')}</tbody></table></div>`;
 const common=group==='light'?'<p>太阳角度参考小时中点（:30）；北 0° 顺时针，高度相对地平线。角度为天文计算，光线判断为摄影推断。异常筛选包含未知光线与风险小时。</p>':`<dl>${g.fields.map(k=>{
 const ids=[...new Set(b.weather.hours.flatMap(h=>hourMetric(h,k).sourceIds))];
 return `<dt>${fieldNames[k]} · ${fieldTiming(k)}</dt><dd>${varying.has(k)?'来源随小时变化：':'采用来源：'}${ids.length?ids.map(id=>{const s=b.weather.sources.find(s=>s.id===id);return e(s?`${s.provider} / ${s.dataset}（${id}）`:`${id} · 来源详情未提供`);}).join('；'):'未提供'}</dd>`;
 }).join('')}</dl>${group==='air'?'<p>参考 AQI：US_EPA（美国 EPA 口径）；CAMS 全球约45 km网格、原生3小时，模型小时序列含插值。空气质量与能见度分别展示。</p>':''}`;
 const toolbar=interactive?`<div class="source-toolbar">
<nav class="source-groups" aria-label="指标分组">${sourceGroups.map(x=>`<button type="button" data-source-group="${x.id}" aria-pressed="${group===x.id}">${x.name}</button>`).join('')}</nav>
<div class="source-tools"><button type="button" class="source-filter-toggle" data-source-filter aria-pressed="${onlyAnomalies}">仅看异常小时</button><button type="button" class="source-locate-btn" data-source-locate>定位所选小时</button></div>
</div>`:'';
 const hint=interactive&&rows.length?'<p class="source-scroll-hint" hidden>左右滑动查看各列，点按数值查看来源依据。</p>':'';
 return `<article class="sources-sheet source-data"><h2>24 小时数据表${interactive?'':` · ${g.name}`}</h2>${context(b)}${toolbar}${!rows.length?`<p role="status">${group==='light'?'本组没有未知光线或风险小时。':'本组没有缺失、旧数据或已标记的来源分歧。'}</p>`:''}${hint}${table}<section><h3${interactive?' tabindex="0"':''}>本组来源与口径</h3>${common}</section></article>`;
}
export function sourceMetricHtml(b: ReadableJournal, index: number, key: FieldKey | 'light') {
 const h = b.weather.hours[index];
 const title = `${span(h)} · ${key === 'light' ? '太阳与光线依据' : fieldNames[key]}`;
 const meta = `<p class="source-metric-meta">${e(b.location.name)} · ${e(b.localDate)} · 北京时间</p>`;
 const section = (heading: string, body: string) => `<section class="source-section"><h3>${heading}</h3>${body}</section>`;
 const sourceDetails = (ids: string[]) => ids.map(id => sourceInfo(b, id)).join('');
 if (key === 'light') {
  const { light } = h;
  const risks = h.risks.map(r => `<section class="source-risk-item"><h4>${e(r.message)}</h4><p>${span(r)}</p>${sourceDetails(r.sourceIds)}</section>`).join('');
  return `<article class="sources-sheet source-metric">
   <header class="source-metric-header">
    <h2>${title}</h2>${meta}
    <p class="source-metric-lead">${e(light.description)}</p>
    <p class="source-metric-solar">太阳计算参考 ${clock(h.start).slice(0, 2)}:30：高度 ${light.altitude ?? '—'}°，方位 ${light.azimuth ?? '—'}°；北0°顺时针。</p>
   </header>
   ${section('判断依据', list(light.reasons))}
   ${section('限制', list(light.limitations))}
   ${light.sourceIds.length ? section('采用来源与时间', sourceDetails(light.sourceIds)) : ''}
   ${section('风险及其来源', risks || '<p>本小时没有已标记的风险。</p>')}
  </article>`;
 }

 const m = hourMetric(h, key);
 const unit = fieldUnit(key);
 const value = m.value === null ? '— 缺失' : `${m.value} ${unit}`;
 const alternatives = m.alternatives ?? [];
 const altSources = sourceDetails([...new Set(alternatives.map(a => a.sourceId))]);
 const formattedNotes = m.notes.map(formatMetricNote);
 const comparison = `<div class="source-table-scroll"><table class="source-table source-table--plain">
  <thead><tr><th scope="col">角色</th><th scope="col">来源</th><th scope="col">数值</th></tr></thead>
  <tbody>
   <tr><td>本次采用</td><td>${e(m.sourceIds.join('、') || '未提供')}</td><td>${e(value)}</td></tr>
   ${alternatives.map(a => `<tr><td>对比来源</td><td>${e(a.sourceId)}</td><td>${e(`${a.value} ${unit}`)}</td></tr>`).join('')}
  </tbody>
 </table></div>`;
 const notes = formattedNotes.length ? list(formattedNotes)
  : `<p>${m.state === 'missing' ? '本次未提供具体原因。' : '本次未附加备注。'}</p>`;
 return `<article class="sources-sheet source-metric">
  <header class="source-metric-header">
   <h2>${title}</h2>${meta}
   <dl class="source-metric-summary">
    <div><dt>采用值</dt><dd><strong>${e(value)}</strong><span class="source-state-badge source-state-${m.state}">${sourceStates[m.state]}</span></dd></div>
    <div><dt>时间口径</dt><dd>${fieldTiming(key)}</dd></div>
   </dl>
  </header>
  ${section('采用来源与时间', sourceDetails(m.sourceIds) || '<p>采用来源未提供。</p>')}
  ${section('来源对比', comparison + altSources)}
  ${section('完整说明', notes)}
 </article>`;
}
export function sourcesNoScriptHtml(b:ReadableJournal){return `<section class="sources-static"><h2>完整小时数据与依据</h2>${sourceGroups.map(g=>sourceTableHtml(b,g.id,false,-1,false)).join('')}<h3>逐小时完整依据附录</h3>${b.weather.hours.map((h,i)=>`<details id="hour-${i}"><summary>${span(h)} · 完整依据</summary>${fieldKeys.map(k=>`<details><summary>${fieldNames[k]}</summary>${sourceMetricHtml(b,i,k)}</details>`).join('')}${sourceMetricHtml(b,i,'light')}</details>`).join('')}</section>`;}

/** Source metadata is read in a dedicated modal, outside the comparison columns. */
export function sourceRecordHtml(b:ReadableJournal,index:number){
 const s=b.weather.sources[index];if(!s)return '';
 return `<article class="sources-sheet source-record"><h2>${e(s.provider)}</h2><p>${e(s.dataset)}</p>${sourceInfo(b,s.id,false)}<dl class="sources-facts"><div><dt>数据类型</dt><dd>${e({forecast:'预报',observation:'观测',astronomical:'天文计算'}[s.kind])} · ${s.kind}</dd></div><div><dt>状态</dt><dd>${e({ok:'可用',stale:'旧数据',failed:'获取失败',disabled:'已停用'}[s.status])}</dd></div></dl></article>`;
}
