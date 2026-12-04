import type { ReadableJournal } from '../../shared/journal-read';
import { journalNewspaperHtml, journalBookHtml, journalAdviceHtml, journalDetailHtml, journalSourcesHtml, journalStaticEditorialHtml, journalStaticWindowsHtml } from './journal-view';
import { anomaliesHtml, sourcesNoScriptHtml, sourceRecordHtml } from './sources-view';
import type { Genre } from '../../domain/types';
import { shanghaiIso } from '../../domain/time';
import { compactTimeRange, genreNames } from './journal-format';
import { template } from './template';
/** Only authored markup is trusted. Every journal string and attribute crosses this escape boundary. */
export const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const e = escapeHtml;
export const genres = ['landscape', 'portrait', 'street'] as const;
export { genreNames };
const states = {ready:'数据可用',partial:'部分数据可用',stale:'使用允许范围内的旧数据',unavailable:'气象数据不可用'};
export const time = (v: string | null) => v ? shanghaiIso(v).slice(11,16) : '—';
export const stamp = (v: string | null) => v ? `${shanghaiIso(v).slice(0,19).replace('T',' ')} 北京时间` : '未知 / 未提供';
export const range = (v: {start:string;end:string} | null) => v ? compactTimeRange(v) : '—';
export const fixture = (b: ReadableJournal) => b.weather.warnings.some(x=>x.includes('演示数据'));
export const notes = (items: readonly string[]) => items.length ? `<ul>${items.map(x=>`<li>${e(x)}</li>`).join('')}</ul>` : '';
const p = (value:string, cls='') => `<p${cls?` class="${cls}"`:''}>${e(value)}</p>`;
/** Keep the requested copy removal in presentation while preserving source diagnostics. */
export function visibleDataNote(b:ReadableJournal):string|null {
 const note=b.weather.interpretation.dataNote?.split('；').filter(x=>x.trim()!=='这份预报只来自一家天气模型，没有经过第二家核对').join('；');
 return note||null;
}
export function selectedHourCardHtml(r:ReadableJournal['weather']['interpretation']['hours'][number]):string {
 const [lead,...sentences]=r.sentences;
 const metrics=[['光线',r.light.label],['远景',r.visibility.label],['风况',r.wind.label],['空气',r.air.label.replace(/^空气/u,'')]];
 return `<div class="reading-card"><p id="weather-index" class="reading-card-lead">${e(lead)}</p><dl class="reading-card-grid">${metrics.map(([label,value])=>`<div><dt>${label}</dt><dd>${e(value)}</dd></div>`).join('')}</dl>${sentences.length?p(sentences.join(''),'reading-card-note'):''}</div>`;
}
const solarNames = [['morningBlue','清晨蓝调时刻'],['morningGolden','清晨黄金时刻'],['eveningGolden','傍晚黄金时刻'],['eveningBlue','傍晚蓝调时刻']] as const;
export function solarHtml(b: ReadableJournal) { return `<section class="detail-solar"><h3>光线时刻 · 天文推算</h3>${p(`日出 ${b.observer.solar.sunrise?time(b.observer.solar.sunrise):'—'} / 日落 ${b.observer.solar.sunset?time(b.observer.solar.sunset):'—'}`)}<dl>${solarNames.map(([k,label])=>`<dt>${label}</dt><dd>${e(b.observer.solar[k]?range(b.observer.solar[k]):'—')}</dd>`).join('')}</dl>${p('蓝调时刻为太阳在地平线下 4°–6°的时段；黄金时刻为太阳高度在 −4°至 6°之间的时段。')}</section>`; }
/** Sources is a reading sheet: current context first, complete audit details on demand. */
export function sourcesHtml(b:ReadableJournal){
 const dataNote=b.weather.state==='ready'?null:visibleDataNote(b);
 const row=(label:string,value:string)=>`<div><dt>${e(label)}</dt><dd>${e(value)}</dd></div>`;
 const sourceTime=(value:string|null)=>value?stamp(value):'未提供';
 const sources=b.weather.sources.map((s,index)=>`<tr class="sources-entry">
  <th scope="row"><header class="sources-entry-heading"><h4><button type="button" class="source-name" data-source-record="${index}" aria-haspopup="dialog">${e(s.provider)} →</button></h4></header>${p(s.dataset,'sources-dataset')}</th>
  <td data-label="类型">${e({forecast:'预报',observation:'观测',astronomical:'天文计算'}[s.kind])}</td>
  <td data-label="状态"><span class="sources-status sources-status-${s.status}">${{ok:'可用',stale:'旧数据',failed:'获取失败',disabled:'已停用'}[s.status]}</span></td>
  <td data-label="数据获取">${s.kind==='astronomical'?'按地点与日期计算':e(sourceTime(s.fetchedAt))}</td>

 </tr>`).join('');
 const facts=row('地点',`${b.location.name} · ${b.location.administrativePath.join(' / ')}`)+row('对应日期',`${b.localDate} · 北京时间`);
 const catalog=sources?`<table class="sources-catalog"><caption class="sr-only">各来源状态与时间</caption><thead><tr>${['来源／数据集','类型','状态','数据获取'].map(x=>`<th scope="col">${x}</th>`).join('')}</tr></thead><tbody>${sources}</tbody></table>`:p('本次简报未提供来源记录。');
 const credits=`<section class="sources-reference sources-credits"><h3>署名与使用许可</h3><p>地点：Open-Meteo Geocoding / <a href="https://www.geonames.org/">GeoNames</a> · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>。</p><p>气象：<a href="https://open-meteo.com/en/terms">Open-Meteo 条款</a>、<a href="https://api.met.no/doc/License">MET Norway 许可</a>。各数据集的署名链接保留在上方来源详情中。</p></section>`;
 const anomalies=anomaliesHtml(b);
 return journalSourcesHtml(b,{
  facts:facts+row('数据状态',states[b.weather.state]),
  providers:catalog+p('数据获取时间为本站取得预报的时刻，缓存保留原始获取时间。','sources-caption'),
  anomalies:(dataNote?p(dataNote,'note'):'')+anomalies,
  credits,
 });
}
const deviceTitles = {wind:'风',direction:'太阳位置',light:'光线',weather:'天色与空气'} as const;
type DeviceKind = keyof typeof deviceTitles;
function deviceStrip(b:ReadableJournal,kind:DeviceKind,hour:number){
 const cells=b.weather.interpretation.hours.map((r,index)=>{
  const t=r.devices[kind].trend,label=`${String(index).padStart(2,'0')} 时 · ${t.label}`;
  const key=e(t.key),height=t.value===null?0:kind==='wind'?Math.max(2,t.value/12*100):kind==='direction'?Math.max(2,Math.abs(t.value)/90*50):100;
  const top=kind==='direction'&&t.value!==null?(t.value>=0?50-height:50):100-height;
  const cls=kind==='light'?`lt-${key}`:kind==='weather'?`sky-${key}`:t.value===null?'trend-unknown':`trend-${key}`;
  return `<i class="${cls}" role="listitem" data-trend-hour="${index}" title="${e(label)}"${index===hour?' aria-current="time"':''}><span class="detail-bar" style="height:${height.toFixed(2)}%;top:${top.toFixed(2)}%" aria-hidden="true"></span><span class="sr-only">${e(label)}${index===hour?'，选中小时':''}</span></i>`;
 }).join('');
 return `<figure class="detail-trend detail-trend-${kind}"><div class="detail-strip ${kind==='light'?'tl-light':'tl-sky'}" role="list" aria-label="${deviceTitles[kind]}，今天 24 小时的走势">${cells}<b class="tl-now" style="left:${((hour+.5)/24*100).toFixed(2)}%" aria-hidden="true"></b></div><div class="tl-ticks" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div><figcaption>${e(`${String(hour).padStart(2,'0')} 时 · ${b.weather.interpretation.hours[hour].devices[kind].trend.label} · 指针为选中小时`)}${kind==='direction'?'；横线为地平线，金色在线上，蓝色在线下':''}</figcaption></figure>`;
}
export function deviceHtml(b:ReadableJournal,kind:DeviceKind,hour:number){
 const r=b.weather.interpretation.hours[hour],d=r.devices[kind],main=kind==='wind'?r.wind:kind==='direction'?r.sun:kind==='light'?r.light:r.sky;
 const airAlert=kind==='weather'&&['sensitive','unhealthy','very-unhealthy','hazardous'].includes(r.air.key);
 const airCallout=airAlert?`<p class="detail-air-alert" role="note"><strong>空气提示</strong> · ${e(r.air.label.replace(/^空气/u,''))}。${e(r.air.detail)}</p>`:'';
 const missingField=/^这一小时没有([^。]+)预报。$/u;
 const missing=kind==='weather'?d.notices.flatMap(notice=>notice.match(missingField)?.[1]??[]):[];
 const combineMissing=missing.length>=2;
 const notices=combineMissing?d.notices.filter(notice=>!missingField.test(notice)):d.notices;
 const missingNote=combineMissing?p(`未提供分项预报：${missing.join('、')}（下表以「—」标示）。`,'detail-missing-note'):'';
 const meaning=airAlert?[d.meaning[0],r.visibility.detail]:d.meaning;
 return `<h2>${deviceTitles[kind]}</h2>${p(`${time(b.weather.hours[hour].start)} · 北京时间`,'note')}<section class="device-reading"><h3>读数</h3>${p(main.label,'detail-reading')}${airCallout}${notices.length?`<div class="detail-notices" role="note">${notes(notices)}</div>`:''}${missingNote}<dl class="device-fields">${d.fields.map(f=>`<div><dt>${e(f.name)}</dt><dd>${e(f.value)}</dd></div>`).join('')}</dl></section><section class="device-meaning"><h3>这意味着什么</h3>${meaning.map(x=>p(x)).join('')}${d.reference.map(x=>p(x,'note')).join('')}${kind==='direction'?solarHtml(b):''}</section><section class="device-day"><h3>今天的走势</h3>${deviceStrip(b,kind,hour)}</section>`;
}
const matrixLabels = {sky:'天色',temperature:'气温',rain:'降水',wind:'风力',light:'光线',visibility:'远景',air:'空气'} as const;
type MatrixMetric = keyof typeof matrixLabels;
type HourReading = ReadableJournal['weather']['interpretation']['hours'][number];
const shortLight: Partial<Record<string,string>> = {blue:'蓝调',golden:'黄金', 'low-sun':'斜射',mixed:'交替',unknown:'不明'};
const shortAir: Partial<Record<string,string>> = {sensitive:'敏感','very-unhealthy':'极差'};
function hourCell(r:HourReading,key:MatrixMetric) {
 const reading=r[key],label=reading.label;
 if(key==='temperature')return e(reading.key==='unknown'?'—':label.replace('°C','°'));
 if(key==='rain')return reading.key==='none'?'<span title="无雨" aria-label="无雨">—</span>':`<span class="hours-rain">${e(label)}</span>`;
 if(key==='wind'){
  const level=r.devices.wind.trend.value;
  return `<span${level!==null&&level>=4?' class="hours-wind-strong"':''} title="${e(label)}">${e(level===null?'不明':`${level}级`)}</span>`;
 }
 if(key==='sky'||key==='light'){
  const palette=key==='sky'?'tl-sky':'tl-light';
  const tone=key==='sky'?'sky':'lt';
  const short=key==='light'?shortLight[reading.key]??label:label;
  return `<span class="hours-${key}-cell" title="${e(label)}"><span class="hours-swatch ${palette}" aria-hidden="true"><i class="${tone}-${e(reading.key)}"></i></span>${e(short)}${short!==label?`<span class="sr-only">（${e(label)}）</span>`:''}</span>`;
 }
 const short=key==='air'?shortAir[reading.key]??label.replace(/^空气/u,''):label;
 return `<span title="${e(label)}">${e(short)}${short!==label?`<span class="sr-only">（${e(label)}）</span>`:''}</span>`;
}
function temperatureBand(b:ReadableJournal,columns:string[]) {
 const temperatures=b.weather.hours.map(h=>h.weather.temperature.value);
 const known=temperatures.filter(value=>value!==null);
 const min=Math.min(...known),max=Math.max(...known);
 const points=temperatures.map((value,i)=>value===null?null:{
  x:i+.5,y:max===min?18:32-28*(value-min)/(max-min),
 });
 const path=points.map((point,i)=>point?`${points[i-1]?'L':'M'}${point.x} ${point.y.toFixed(2)}`:'').join(' ');
 return `<tr class="hours-temp-band"><th scope="row">气温走势</th><td colspan="${columns.length}"><svg class="hours-temp-curve" viewBox="0 0 ${columns.length} 36" preserveAspectRatio="none" aria-hidden="true">${columns.map((cls,i)=>`<rect class="${cls}" x="${i}" width="1" height="36"/>`).join('')}<path d="${path}"/>${points.map(point=>point?`<ellipse cx="${point.x}" cy="${point.y.toFixed(2)}" rx=".045" ry="2.1"/>`:'').join('')}</svg></td></tr>`;
}
export function hoursHtml(b:ReadableJournal,selectedHour?:number){
 const hours=b.weather.interpretation.hours;
 const constant=(['visibility','air'] as const).filter(key=>hours.length===24&&hours.every(r=>r[key].label===hours[0][key].label));
 const columns=hours.map((r,i)=>`hour-${r.marks.timing}${i===selectedHour?' hour-selected':''}`);
 const summary=constant.length?`<div class="hours-constant-summary"><strong>全天一致</strong><dl>${constant.map(key=>{
  const reading=hours[0][key];
  const label=reading.label.replace(key==='air'?/^空气/u:/^远景(?=不明$)/u,'');
  return `<div><dt>${matrixLabels[key]}</dt><dd>${e(label)}${key==='air'&&reading.key!=='unknown'?'（美国标准）':''}</dd></div>`;
 }).join('')}</dl></div>`:'';
 const headers=hours.map(({marks:m},i)=>{
  const risks=m.risks.join('；');
  return `<th scope="col" data-hour="${i}" class="${columns[i]}"${m.timing==='current'?' aria-current="time"':''}>
   <button type="button" class="hour-open" data-hour-detail="${i}" aria-pressed="${i===selectedHour}" aria-controls="hour-reading" aria-label="${e(`${time(b.weather.hours[i].start)}，天气和光线说明`)}"><time datetime="${e(b.weather.hours[i].start)}">${String(i).padStart(2,'0')}</time></button>
   <div class="hours-marks">${m.timing==='current'?'<span class="hour-now">现在</span>':''}${m.recommendation?`<span class="hour-recommendation" title="${e(m.recommendation)}"><span aria-hidden="true">好时段</span><span class="sr-only">${e(m.recommendation)}</span></span>`:''}${risks?`<span class="hour-risk" title="${e(risks)}"><span aria-hidden="true">⚠</span><span class="sr-only">${e(risks)}</span></span>`:''}</div>
  </th>`;
 }).join('');
 const rows=(Object.keys(matrixLabels) as MatrixMetric[]).map(key=>{
  if((key==='visibility'||key==='air')&&constant.includes(key))return '';
  return `<tr data-metric="${key}"><th scope="row">${matrixLabels[key]}</th>${hours.map((r,i)=>`<td class="${columns[i]}">${hourCell(r,key)}</td>`).join('')}</tr>${key==='temperature'?temperatureBand(b,columns):''}`;
 }).join('');
 return `<section class="hours-matrix-sheet"><header class="detail-header"><h2>24 小时天气与光线</h2>${p(`${b.localDate} · 北京时间 · 天气为预报，光线为推算`,'note')}</header>${summary}<p class="hours-instruction"><span>拖动放大镜或点按时刻，查看下方详情</span><span class="hours-wide-instruction">00–23 时同屏对照</span><span class="hours-mobile-instruction">左右滑动查看 00–23 时</span></p><div class="hours-mobile-jumps">${['selected','00','06','12','18'].map(key=>`<button type="button" data-jump-hour="${key}">${key==='selected'?'定位所选':key+'时'}</button>`).join('')}</div><div class="hours-scroll" tabindex="0" role="region" aria-label="今天24小时的天气和光线"><div class="hours-track"><table class="hours-matrix"><caption class="sr-only">今天24小时的天气和光线</caption><thead><tr><th scope="col">指标 / 时</th>${headers}</tr></thead><tbody>${rows}</tbody></table>
  <div class="hour-loupe" aria-hidden="true"><span></span></div>
 </div></div><section id="hour-reading" aria-labelledby="hour-detail-title">${hourDetailHtml(b,selectedHour??0)}</section></section>`;
}
/** Reuse the full, deduplicated explanation formerly expanded inside each row. */
export function hourDetailHtml(b:ReadableJournal,index:number){
 const r=b.weather.interpretation.hours[index];
 const keys=['sky','temperature','rain','wind','visibility','air','light'] as const;
 const details=[...new Set([...keys.map(key=>r[key].detail),...r.sentences,...Object.values(r.devices).flatMap(d=>d.notices)])];
 return `<header><h3 id="hour-detail-title" aria-live="polite">${e(time(b.weather.hours[index].start))}</h3><span>${e(b.location.name)} · 北京时间</span></header>
 <div class="hour-copy"><p>${details.slice(0,7).map(e).join(' ')}</p>${details.length>7?p(details.slice(7).join(' ')):''}</div>`;
}
function collectPlanButton(genre: Genre | '' = '') {
 return `<button type="button" class="paper-action" data-collect-planner="${genre}">收进拍摄计划 →</button>`;
}
export function detailHtml(journal: ReadableJournal, kind: string, hour: number) {
 const detail = journalDetailHtml(journal, kind);
 if (detail !== null) {
  const genre = genres.find(item => kind === `advice-${item}`);
  return genre ? detail + collectPlanButton(genre) : detail;
 }
 if (kind === 'sources') return sourcesHtml(journal);
 if(kind==='hours')return hoursHtml(journal,hour);
 if (Object.hasOwn(deviceTitles,kind)) return deviceHtml(journal,kind as DeviceKind,hour) + (kind === 'weather' ? collectPlanButton() : '');
 return '';
}
// Original, authored prototype diagrams; no weather calculation or fixture dependency.
const diagramArt = {
      horizon:'<path d="M15 143H355M20 151H350M40 143V116H72V143M260 143V102H284V143"/><path d="M40 143Q185-45 330 143" stroke-dasharray="4 5" opacity=".4"/><path d="M192 65H273M214 50H300M78 82H146" stroke="#943b2d" stroke-width="6" stroke-linecap="round"/><circle cx="301" cy="115" r="15" fill="#d7b33e"/><path d="M285 126L193 145M283 116L100 132" stroke="#943b2d" stroke-dasharray="4 4"/><text x="19" y="175">东</text><text x="319" y="175">西 · 日落</text><text x="126" y="25">本地云层 ≠ 远方光路</text>',
      portrait:'<circle cx="183" cy="78" r="28"/><path d="M183 106V148M183 121L145 144M183 121L217 144M169 148L157 171M193 148L204 171"/><circle cx="303" cy="43" r="20" fill="#d7b33e"/><path d="M279 61L211 88M271 44L211 65M284 76L219 112" stroke="#943b2d" stroke-dasharray="5 4"/><path d="M57 41L91 148H126L91 41Z" fill="#27251f" opacity=".12"/><text x="24" y="24">开放阴影 · 柔光备选</text><text x="226" y="174">太阳可见时再用侧逆光</text>',
      street:'<path d="M28 20V150H345M64 20V118H131V20M181 20V90H235V20M290 20V125H333V20"/><path d="M131 118L216 164H162L64 118M235 90L340 144H301L181 90" fill="#27251f" opacity=".15"/><circle cx="172" cy="104" r="9"/><path d="M172 113V139M172 120L159 130M172 120L187 129M172 138L163 153M172 138L183 153"/><path d="M41 171L308 171" stroke="#943b2d" stroke-dasharray="4 5"/><text x="31" y="193">云隙直射出现时，等主体走入亮处</text>'
};
export function diagramHtml(g:Genre) {
 const kind=g==='landscape'?'horizon':g;
 const caption=kind==='horizon'?'日落与云层的方向关系示意。':kind==='portrait'?'受光关系示意。':'街头投影与人物构图示意。';
 return `<figure class="diagram" data-diagram="${kind}"><svg viewBox="0 0 370 205" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><g>${diagramArt[kind]}</g><style>text{font:11px sans-serif;fill:#686355;stroke:none}</style></svg><figcaption>${caption}</figcaption></figure>`;
}
export { journalBookHtml as bookHtml };
export function newspaperHtml(journal: ReadableJournal, selectedHour = Number(time(journal.projectedAt).slice(0, 2))) {
 return journalNewspaperHtml(journal, selectedHour);
}

export function pageHtml(b: ReadableJournal, hour = Number(time(b.projectedAt).slice(0, 2))) {
 const r=b.weather.interpretation.hours[hour],dataNote=visibleDataNote(b);
 const replacements:Record<string,string>={WIND_LABEL:e(r.wind.label),WIND_SHORT:e(r.wind.short),SUN_LABEL:e(r.sun.label),LIGHT_LABEL:e(r.light.label),LIGHT_SHORT:e(r.light.short),SKY_LABEL:e(r.sky.label),RAIN_LABEL:e(r.rain.label),VISIBILITY_LABEL:e(r.visibility.label),AIR_LABEL:e(r.air.label),HOUR_READING:e(`${String(hour).padStart(2,'0')} 时，${r.sky.label}，${r.light.label}`),SENTENCES:selectedHourCardHtml(r),STATE_HIDDEN:b.weather.state==='ready'||!dataNote?' hidden':'',NEWSPAPER:newspaperHtml(b,hour),BOOK:journalBookHtml(b),FULL_ADVICE:`<section class="full-advice-reading" aria-label="三种题材完整建议">${genres.map(g=>journalAdviceHtml(b,g)).join('')}</section>`,LOCATION_DATE:e(`${b.location.name} · ${b.localDate}`),PLACE:e(b.location.name),HOUR:e(time(b.weather.hours[hour].start)),HOUR_INDEX:String(hour),STATE:e(b.weather.state==='ready'?'':dataNote),SOURCE:e(`预报 · ${time(b.weatherCheckedAt)}`)};
 const staticSources=sourcesHtml(b)
  .replace(/<button type="button" class="paper-action" data-source-table>(.*?)<\/button>/g,'<a class="paper-action" href="#static-hours">$1</a>')
  .replace(/<button type="button" class="source-name" data-source-record="(\d+)" aria-haspopup="dialog">(.*?)<\/button>/g,'<a class="source-name" href="#static-source-$1">$2</a>')
  .replace(/<button type="button"(?: class="[^"]*")? data-source-jump="[^"]+" data-source-hour="(\d+)">(.*?)<\/button>/g,'<a href="#hour-$1">$2</a>');
 const html=template.replace(/@@([A-Z_]+)@@/g,(_,key:string)=>replacements[key]??'')+`<noscript><style>#instruments,#bag-front,#handbook,#book-nav,.subscribe-section,.full-advice-reading,.scroll-caption,dialog{display:none!important}.static-reading{width:min(960px,calc(100% - 48px));overflow-wrap:anywhere}.static-reading nav{display:flex;gap:20px;flex-wrap:wrap}.static-reading section{margin-top:28px}.static-reading .detail-toc,.static-reading .timeline-filter-bar,.static-reading .hm-readout{display:none}.static-reading .detail-shell{display:block}.static-reading h2,.static-reading h3{margin:18px 0 10px}</style><section class="empty-state static-reading"><h2>静态阅读说明</h2><nav aria-label="完整日刊目录">${genres.map(g=>`<a href="#static-chapter-${g}">${genreNames[g]}手册</a>`).join('')}<a href="#static-timeline">全部时段</a><a href="#static-sunset">晚霞观察</a><a href="#static-sources">数据与出处</a></nav><p>JavaScript 未启用：以下按顺序保留全部字段与来源；地点搜索和小时切换需要脚本。</p>${journalStaticEditorialHtml(b)}<section id="static-overview">${detailHtml(b,'overview',hour)}</section>${genres.map(g=>`<section id="static-advice-${g}">${journalAdviceHtml(b,g)}</section>`).join('')}<section id="static-timeline">${detailHtml(b,'timeline',hour)}${journalStaticWindowsHtml(b)}</section><section id="static-sunset">${detailHtml(b,'sunset',hour)}</section><section id="static-sources">${staticSources}</section><section id="static-hours">${sourcesNoScriptHtml(b)}</section>${b.weather.sources.map((_,index)=>`<section id="static-source-${index}">${sourceRecordHtml(b,index)}</section>`).join('')}</section></noscript>`;
 // Native anchors expose the same complete reading sections without JavaScript.
 return html.replace(/ id="detail-sec-[^"]+"/g,'').replace(/<button\b([^>]*\bdata-detail="([^"]+)"[^>]*)>([\s\S]*?)<\/button>/g,(_,attributes:string,kind:string,content:string)=>`<a${attributes.replace(/\s*type="button"/,'')} href="#static-${kind}">${content}</a>`)
  .replace(/<button\b([^>]*\bdata-nav="book"[^>]*)>([\s\S]*?)<\/button>/g,(_,attributes:string,content:string)=>`<a${attributes.replace(/\s*type="button"/,'')} href="#static-chapter-${/data-genre-target="(landscape|portrait|street)"/.exec(attributes)?.[1] ?? 'landscape'}">${content}</a>`);

}
