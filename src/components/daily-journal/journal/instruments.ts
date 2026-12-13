/**
 * 文件作用：渲染日刊仪表详情、选中小时读数和完整逐时矩阵，用同一份天气快照解释指标。
 *
 * 模块调用关系：
 * - 上游调用方：adapter.ts 组装仪表，instrument-controls.ts 更新小时读数，sources.ts 复用小时详情。
 * - 下游依赖：content/interpret 的小时条件、详情与分级模块提供解释，graphics 与 html 提供表格和格式工具，shared/journal-read 提供快照类型。
 */

import { distantViewMeaning } from '../../../content/interpret/hour-conditions';
import { hourDetail } from '../../../content/interpret/hour-detail';
import { adverseAir } from '../../../content/interpret/levels';
import type { ReadableJournal } from '../../../shared/journal-read';
import { solarHtml } from './graphics';
import { escapeHtml as e, notes, paragraph as p, time } from './html';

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

const deviceTitles = {wind:'风',direction:'太阳位置',light:'光线',weather:'天色与空气'} as const;

type DeviceKind = keyof typeof deviceTitles;

export function isDeviceKind(kind: string): kind is DeviceKind {
    return Object.hasOwn(deviceTitles, kind);
}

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
 const airAlert=kind==='weather'&&adverseAir(r.air.key);
 const airCallout=airAlert?`<p class="detail-air-alert" role="note"><strong>空气提示</strong> · ${e(r.air.label.replace(/^空气/u,''))}。${e(r.air.detail)}</p>`:'';
 const missingField=/^这一小时没有([^。]+)预报。$/u;
 const missing=kind==='weather'?d.notices.flatMap(notice=>notice.match(missingField)?.[1]??[]):[];
 const combineMissing=missing.length>=2;
 const notices=combineMissing?d.notices.filter(notice=>!missingField.test(notice)):d.notices;
 const missingNote=combineMissing?p(`未提供分项预报：${missing.join('、')}（下表以「—」标示）。`,'detail-missing-note'):'';
 const meaning=airAlert?[d.meaning[0],distantViewMeaning(b.weather.hours[hour],r.visibility)]:d.meaning;
 return `<h2>${deviceTitles[kind]}</h2>${p(`${time(b.weather.hours[hour].start)} · 北京时间`,'note')}<section class="device-reading"><h3>读数 <button type="button" class="clip-action" data-clip="${kind}|${hour}">剪贴本小时读数</button></h3>${p(main.label,'detail-reading')}${airCallout}${notices.length?`<div class="detail-notices" role="note">${notes(notices)}</div>`:''}${missingNote}<dl class="device-fields">${d.fields.map(f=>`<div><dt>${e(f.name)}</dt><dd>${e(f.value)}<button type="button" class="clip-snips" data-clip="${kind}|${hour}|${e(f.name)}" aria-label="摘录${e(f.name)}"></button></dd></div>`).join('')}</dl></section><section class="device-meaning"><h3>这意味着什么</h3>${meaning.map(x=>p(x)).join('')}${d.reference.map(x=>p(x,'note')).join('')}${kind==='direction'?solarHtml(b):''}</section><section class="device-day"><h3>今天的走势</h3>${deviceStrip(b,kind,hour)}</section>`;
}

export const matrixLabels = {sky:'天色',temperature:'气温',rain:'降水',wind:'风力',light:'光线',visibility:'远景',air:'空气'} as const;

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

export function hourDetailHtml(b:ReadableJournal,index:number){
 const hour=b.weather.hours[index],r=b.weather.interpretation.hours[index];
 const {narrative,meta,notices}=hourDetail(hour,r);
 return `<header><h3 id="hour-detail-title" aria-live="polite">${e(time(hour.start))}</h3><span>${e(b.location.name)} · 北京时间</span></header>
 <button type="button" class="clip-action" data-clip="hours|${index}">剪贴本小时读数</button>
 <details class="clip-metrics"><summary>剪贴单项</summary>${Object.entries(matrixLabels).map(([key,name])=>`<button type="button" class="clip-action" data-clip="hours|${index}|${key}">${name}</button>`).join('')}</details><div class="hour-copy">${p(narrative,'hour-note')}${meta?p(meta,'hour-meta'):''}${notices?p(notices,'hour-notices'):''}</div>`;
}
