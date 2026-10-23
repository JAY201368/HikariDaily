import type { Briefing, Genre, Hour, Metric, RecommendedWindow } from '../../domain/types';
import { AIR_UNITS, WEATHER_UNITS } from '../../domain/schemas';
import { shanghaiIso, windowStatus } from '../../domain/time';
import { template } from './template';

/** Only authored markup is trusted. Every Briefing string and attribute crosses this escape boundary. */
export const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const e = escapeHtml;
export const genres = ['landscape', 'portrait', 'street'] as const;
export const genreNames: Record<Genre, string> = { landscape:'风光', portrait:'人像', street:'街拍' };
export const states = {ready:'数据可用',partial:'部分数据可用',stale:'使用允许范围内的旧数据',unavailable:'气象数据不可用'};
export const metricStates = {ok:'有效',missing:'缺失',stale:'旧数据',conflict:'来源分歧'};
export const time = (v: string | null) => v ? shanghaiIso(v).slice(11,16) : '暂无数据';
export const stamp = (v: string | null) => v ? `${shanghaiIso(v).slice(0,19).replace('T',' ')} 北京时间` : '未知 / 未提供';
export const range = (v: {start:string;end:string} | null) => v ? `${time(v.start)}–${time(v.end)}${time(v.end)==='00:00'?'（次日）':''}` : '暂无数据 / 不适用';
export const metric = (v: number | null, digits?:number) => v === null ? '—' : digits === undefined ? String(v) : v.toFixed(digits);
export const fixture = (b: Briefing) => b.warnings.some(x=>x.includes('演示数据'));
export const notes = (items: readonly string[]) => items.length ? `<ul>${items.map(x=>`<li>${e(x)}</li>`).join('')}</ul>` : '';
const p = (value:string, cls='') => `<p${cls?` class="${cls}"`:''}>${e(value)}</p>`;
const title = (s:string) => `<h3>${e(s)}</h3>`;
export function readings(b:Briefing, hour:number) {
 const d=b.hours[hour];
 return {time:time(d.start),wind:metric(d.weather.windSpeed.value),gust:metric(d.weather.windGust.value),temperature:metric(d.weather.temperature.value),humidity:metric(d.weather.humidity.value),cloud:metric(d.weather.cloudTotal.value),rain:metric(d.weather.precipitation.value),visibility:metric(d.weather.visibility.value===null?null:d.weather.visibility.value/1000,1),aqi:metric(d.air.referenceAqi.value),pm25:metric(d.air.pm25.value),pm10:metric(d.air.pm10.value),azimuth:metric(d.light.azimuth,1),altitude:metric(d.light.altitude,1),light:({direct:'可能直射',diffuse:'可能漫射',variable:'变化光',unknown:'光照未知',night:'夜间'} as Record<string,string>)[d.light.character] ?? d.light.description,stage:({night:'夜间',blue:'蓝调',golden:'金调',day:'日间',unknown:'未知'} as Record<string,string>)[d.light.phase] ?? '太阳阶段'};
}
export function opportunity(b: Briefing) { const s=b.sunsetOpportunity; return s.level===null ? `${s.label} · 无法判断` : `${s.level} / 5 · ${s.label}`; }
function windows(rows:RecommendedWindow[]) { return rows.length ? `<ol class="plan">${rows.map(w=>`<li><time>${e(range(w))}</time><div><strong>${e({past:'已过',current:'进行中',future:'将来'}[w.status])}</strong>${notes(w.reasons)}${notes(w.limitations)}${p(`依据来源：${w.sourceIds.join('、')||'暂无气象依据'}`)}</div></li>`).join('')}</ol>` : p('没有符合条件的窗口；请阅读限制与替代方向。'); }
const solarNames = [['morningBlue','早晨蓝调'],['morningGolden','早晨金调'],['eveningGolden','傍晚金调'],['eveningBlue','傍晚蓝调']] as const;
export function solarHtml(b: Briefing) { return `<h2>太阳时段 · 天文计算</h2>${p(`日出 ${time(b.solar.sunrise)} / 日落 ${time(b.solar.sunset)}`)}<dl>${solarNames.map(([k,label])=>`<dt>${label}</dt><dd>${e(range(b.solar[k]))}</dd>`).join('')}</dl>${p('蓝调太阳高度−6°至−4°；金调−4°至+6°。')}${notes(b.solar.notes)}`; }
export function sunsetHtml(b:Briefing) {const s=b.sunsetOpportunity;return `<h2>晚霞 / 火烧云机会 · ${e(opportunity(b))}</h2><div class="levels">${['很低','偏低','一般','较高','很高'].map((x,i)=>`<div><b>${i+1}</b>${x}</div>`).join('')}</div>${p(`目标日落 ${time(s.targetTime)} · 依据完备性 ${s.confidence??'未知'}。`)}${notes(s.reasons)}${notes(s.limitations)}${p(`依据来源：${s.sourceIds.join('、')||'必要气象依据不足'}。`)}`;}
const names:Record<string,string>={temperature:'温度',humidity:'湿度',weatherCode:'天气代码',precipitation:'小时降水',precipitationProbability:'降水概率',windSpeed:'平均风',windGust:'小时最大阵风',windFrom:'风向（来向）',cloudTotal:'总云量',cloudLow:'低云量',cloudMid:'中云量',cloudHigh:'高云量',visibility:'能见度',pm25:'PM2.5',pm10:'PM10',referenceAqi:'参考 AQI（美国 EPA 口径）'};
function field(k:string,m:Metric<number>,unit:string){return `<div data-field="${e(k)}"><dt>${e(names[k])}</dt><dd>${m.value===null?'暂无数据':e(`${m.value} ${unit}`)} · ${metricStates[m.state]} · 来源 ${e(m.sourceIds.join('、')||'无')}${notes(m.notes)}${(m.alternatives??[]).map(a=>p(`对比来源 ${a.sourceId}：${a.value} ${unit}`)).join('')}</dd></div>`;}
export function hourHtml(b:Briefing,h:Hour,index:number){return `<section id="hour-${index}"><h3>${e(range(h))} · ${e({past:'已过',current:'当前小时',future:'随后预报'}[windowStatus(h.start,h.end,b.generatedAt)])}</h3>${p(h.light.description)}${p(`太阳计算参考 ${String(index).padStart(2,'0')}:30：高度 ${metric(h.light.altitude,1)}°，方位 ${metric(h.light.azimuth,1)}°；北0°顺时针。`)}${notes(h.risks.map(r=>r.message))}<details><summary>天气、空气与推断依据</summary><dl>${Object.entries(h.weather).map(([k,m])=>field(k,m,WEATHER_UNITS[k as keyof typeof WEATHER_UNITS])).join('')}${Object.entries(h.air).map(([k,m])=>field(k,m,AIR_UNITS[k as keyof typeof AIR_UNITS])).join('')}</dl>${notes(h.light.reasons)}${notes(h.light.limitations)}${p(`光照依据来源：${h.light.sourceIds.join('、')||'仅太阳计算 / 气象依据不足'}`)}${h.risks.map(r=>p(`风险时段 ${range(r)} · 来源 ${r.sourceIds.join('、')}。`)).join('')}</details></section>`;}
export function sourcesHtml(b:Briefing){return `<h2>来源、更新时间与缺失说明</h2>${p(`${b.location.name} · ${b.location.administrativePath.join(' / ')}；${b.location.granularity==='city'?'城市级':'区县级'}地点选择，天气代表模型格网。`)}${p(`生成时间：${stamp(b.generatedAt)} · ${states[b.state]} · ${b.localDate} / Asia/Shanghai`)}${p('天气和空气是模型预报；太阳事件与角度是天文计算；光照、窗口与晚霞是摄影建议。瞬时气象值参考小时起点；降水与阵风对应所示小时区间。太阳角度使用每小时中点（:30）。')}${p('能见度与空气质量分别展示。参考 AQI：US_EPA（美国 EPA 口径）；CAMS 全球约45 km网格、原生3小时，模型小时序列含插值。')}${b.sources.map(s=>`<section><h3>${e(s.provider)} · ${e(s.id)}</h3>${p(`${s.dataset} · ${s.model??'未提供模型'} · ${s.kind}`)}${p(`状态：${{ok:'可用',stale:'旧数据',failed:'失败',disabled:'已禁用'}[s.status]} · ${s.nativeResolution??'原生分辨率未知'}`)}${p(`抓取：${stamp(s.fetchedAt)}；发布：${stamp(s.issuedAt)}`)}${p(`有效范围：${stamp(s.validFrom)} 至 ${stamp(s.validTo)}`)}<a href="${e(s.attributionUrl)}">来源与署名说明</a></section>`).join('')}${notes(b.warnings)}<p>地点：Open-Meteo Geocoding / <a href="https://www.geonames.org/">GeoNames</a> · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>。气象：<a href="https://open-meteo.com/en/terms">Open-Meteo 条款</a>、<a href="https://api.met.no/doc/License">MET Norway 许可</a>。</p>`;}
export function detailHtml(b:Briefing,kind:string,hour:number){
 if(kind==='overview')return `<h2>当天变化、风险与限制</h2>${p(b.summary.headline)}${notes(b.summary.changes)}${notes(b.summary.opportunities)}${notes(b.summary.limitations)}${notes([...new Set(b.hours.flatMap(h=>h.risks.map(r=>r.message)))])}${notes(b.warnings)}`;
 const adviceGenre=genres.find(g=>kind===`advice-${g}`);
 if(adviceGenre)return adviceHtml(b,adviceGenre);
 if(kind==='sources')return sourcesHtml(b);
 if(kind==='sunset')return sunsetHtml(b);
 if(kind==='hours')return `<h2>24 小时天气与光照</h2>${p(`${b.localDate} · Asia/Shanghai · 00:00–次日00:00`)}${p('天气与空气为模型预报；小时太阳角度参考:30。能见度与空气质量独立。')}${b.hours.map((h,i)=>hourHtml(b,h,i)).join('')}`;
 return `<h2>${({wind:'叶轮式风温湿仪',direction:'计算太阳方位仪',light:'经典测光表 · 光照解释',weather:'袋内气象记录卡'} as Record<string,string>)[kind]??'小时读数'}</h2>${hourHtml(b,b.hours[hour],hour)}${kind==='direction'||kind==='light'?solarHtml(b):''}${p('读数来自所选小时的简报。')}`;
}
// Original, authored prototype diagrams; no weather calculation or fixture dependency.
const diagramArt = {
      horizon:'<path d="M15 143H355M20 151H350M40 143V116H72V143M260 143V102H284V143"/><path d="M40 143Q185-45 330 143" stroke-dasharray="4 5" opacity=".4"/><path d="M192 65H273M214 50H300M78 82H146" stroke="#943b2d" stroke-width="6" stroke-linecap="round"/><circle cx="301" cy="115" r="15" fill="#d7b33e"/><path d="M285 126L193 145M283 116L100 132" stroke="#943b2d" stroke-dasharray="4 4"/><text x="19" y="175">东</text><text x="319" y="175">西 · 日落</text><text x="126" y="25">本地云层 ≠ 远方光路</text>',
      portrait:'<circle cx="183" cy="78" r="28"/><path d="M183 106V148M183 121L145 144M183 121L217 144M169 148L157 171M193 148L204 171"/><circle cx="303" cy="43" r="20" fill="#d7b33e"/><path d="M279 61L211 88M271 44L211 65M284 76L219 112" stroke="#943b2d" stroke-dasharray="5 4"/><path d="M57 41L91 148H126L91 41Z" fill="#27251f" opacity=".12"/><text x="24" y="24">开放阴影 · 柔光备选</text><text x="226" y="174">太阳可见时再用侧逆光</text>',
      street:'<path d="M28 20V150H345M64 20V118H131V20M181 20V90H235V20M290 20V125H333V20"/><path d="M131 118L216 164H162L64 118M235 90L340 144H301L181 90" fill="#27251f" opacity=".15"/><circle cx="172" cy="104" r="9"/><path d="M172 113V139M172 120L159 130M172 120L187 129M172 138L163 153M172 138L183 153"/><path d="M41 171L308 171" stroke="#943b2d" stroke-dasharray="4 5"/><text x="31" y="193">云隙直射出现时，等主体走入亮处</text>'
};
function diagramHtml(g:Genre) {
 const kind=g==='landscape'?'horizon':g;
 const caption=kind==='horizon'?'日落与云层的方向关系示意。':kind==='portrait'?'受光关系示意；光的软硬仍取决于现场云层。':'街头投影与人物构图示意。';
 return `<figure class="diagram" data-diagram="${kind}"><svg viewBox="0 0 370 205" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><g>${diagramArt[kind]}</g><style>text{font:11px sans-serif;fill:#686355;stroke:none}</style></svg><figcaption>${caption}</figcaption></figure>`;
}
/** Complete advice belongs to the reading dialog and no-script document. */
export function adviceHtml(b:Briefing,g:Genre){
 const a=b.advice[g];
 return `<section class="advice-detail"><h2>${genreNames[g]} · 当天摄影建议</h2>${p(`${b.location.name} · ${b.localDate} · 北京时间`)}${title('拍摄时机')}${p(a.timing)}${title('光线特点')}${p(a.light)}${title('画面机会')}${notes(a.opportunities)}${title('尚未结束的主推荐')}${windows(a.recommendedWindows)}${title('全天窗口（含已过时段）')}${windows(a.allWindows)}${title('拍摄限制')}${notes(a.limitations)}${title('调整方向')}${notes(a.alternatives)}${title('胶片与风格')}${p(`${a.film.type} · ${a.film.sensitivity}`)}${p(a.film.reason)}${p(a.film.caveat)}</section>`;
}
// A printed page contains complete short passages. A longer passage is moved
// in full to the linked dialog; never truncate a sentence or scroll the paper.
function printedText(value:string,limit:number,fallback:string){
 const text=value.replace(/\s+/gu,' ').trim();
 return text&&Array.from(text).length<=limit?text:fallback;
}
export function bookHtml(b:Briefing){return genres.map((g,i)=>{
 const a=b.advice[g],context=`${b.location.name} ${b.localDate}，`;
 const timing=a.timing.startsWith(context)?a.timing.slice(context.length):a.timing;
 const detail=`<button type="button" class="text-button" data-detail="advice-${g}">完整${genreNames[g]}建议 ↗</button>`;
 return `<article class="spread" data-genre="${i}" aria-label="${genreNames[g]}，当天摄影建议"><section class="book-page"><div class="page-running"><span>逐光 / 外拍手册</span><span>${e(b.localDate)} · ${states[b.state]}</span></div><div class="genre-heading"><b>0${i+1}</b><div><h2>${genreNames[g]}</h2><span>${g.toUpperCase()}</span></div></div><h3>${{landscape:'等云层，也看远方。',portrait:'看见光，再靠近。',street:'把变化留在街头。'}[g]}</h3><div class="window">${e(range(a.recommendedWindows[0]??null))}<small>当天摄影建议</small></div>${p(printedText(timing,52,'时机与窗口依据，请阅读完整建议。'),'genre-reason')}<ol class="plan"><li><time>看光</time><div><strong>光线特点</strong>${p(printedText(a.light,44,'光线变化与使用方法，请阅读完整建议。'))}</div></li><li><time>取景</time><div><strong>画面机会</strong>${p(printedText(a.opportunities[0]??'',44,'当天画面机会，请阅读完整建议。'))}</div></li></ol>${detail}<div class="page-number"><span>现场观察，随时调整</span><span>0${i*2+1}</span></div></section><section class="book-page"><div class="page-running"><span>看光的方法</span><span>FIELD NOTES</span></div>${diagramHtml(g)}<div class="film-heading">胶片的性格</div><div class="film-row"><div class="film-can">${g==='street'?'B&W':'COLOR'}</div><div><strong>${e(a.film.type)} · ${e(a.film.sensitivity)}</strong>${p(printedText(a.film.reason,45,'按光线与画面意图选择，完整风格建议见详情。'))}</div></div><div class="genre-limit"><b>拍摄条件 / </b>${e(printedText(a.limitations[0]??'',28,'拍摄限制详见完整建议。'))}<p><b>调整方向 / </b>${e(printedText(a.alternatives[0]??'',28,'调整方法详见完整建议。'))}</p></div>${detail}<div class="page-number"><span>色彩与颗粒风格</span><span>0${i*2+2}</span></div></section></article>`;
}).join('');}
export function newspaperHtml(b:Briefing){
 const temperatures=b.summary.temperatureRange;
 const risks=[...new Set(b.hours.flatMap(h=>h.risks.map(r=>r.message)))];
 const r=readings(b,16);
 // The printed title omits metadata already printed in the masthead and weather
 // column. Keep the complete authored summary in the overview, including risks.
 const context=`${b.location.name} ${b.localDate}（北京时间）：`;
 const summaryBody=b.summary.headline.split(context);
 const headline=summaryBody.length===2 ? summaryBody[1]
   .replace(/^温度(?:模型范围|数据暂无有效覆盖)[^。]*。/u,'')
   .replace(/；(?:小时降水 [^；]+|降水未知)；(?:平均风 [^；]+|平均风未知)；/u,'，') : b.summary.headline;
 const current=b.hours.find(h=>Date.parse(h.end)>Date.parse(b.generatedAt))??b.hours[23];
 const currentIndex=b.hours.indexOf(current), currentReadings=readings(b,currentIndex);
 const weatherBrief=`${time(current.start)} 模型预报：小时降水 ${currentReadings.rain} mm，平均风 ${currentReadings.wind} m/s。`;
 return `<article class="newspaper" id="newspaper" tabindex="-1" aria-label="逐光日刊，当天概览"><div class="masthead"><div class="ear">摄影天气专刊<strong>${e(b.location.name)}</strong><span>${b.location.granularity==='city'?'城市级':'区县级'}地点 · 模型格网</span></div><div class="mast-title"><h1>逐光日刊</h1><p>THE HIKARI DAILY · 读天空，再出发</p></div><div class="ear right">傍晚的片刻<strong>${e(time(b.solar.sunset))}</strong><span>日落 · 北京时间</span></div></div><div class="dateline"><span>${e(b.localDate)} · Asia/Shanghai</span><span>生成时间 ${e(stamp(b.generatedAt))}</span><b>${fixture(b)?'演示数据：人工合成，非真实预报或观测':states[b.state]}</b></div><header class="headline"><p class="eyebrow">今日提要 / 当天概览</p><h2>${e(headline)}</h2>${p(b.summary.limitations[0]??'当天摄影天气概览。')}${risks.length?`<div class="briefing-risk" role="note"><strong>出发前先看风险</strong>${notes(risks)}</div>`:''}</header><div class="news-grid"><section class="story-column"><figure class="news-photo"><img src="/textures/riverside-film.webp" alt="江岸与云层的黑白氛围参考"><figcaption>江岸与云层 · 胶片氛围参考</figcaption></figure><div class="sunset-row"><div><span class="eyebrow">日落窗口 · 本地条件推断</span><strong class="opportunity">${e(opportunity(b))}</strong></div><button class="text-button" data-detail="sunset" type="button">读懂五级 ↗</button></div>${p(b.sunsetOpportunity.reasons[0]??'必要气象依据不足。','sunset-reason')}<button type="button" class="text-button" data-detail="overview">当天变化、风险与限制 ↗</button>${p('结合日落附近的云量、能见度与降水评估。','note')}</section><section class="weather-column"><h3 class="column-title">天气与出发</h3><div class="daily-temp">${e(metric(temperatures.min))}<span>—</span>${e(metric(temperatures.max))}<small>°C</small></div><p class="note temperature-coverage">温度覆盖 ${temperatures.coveredHours}/${temperatures.totalHours} 小时${temperatures.coveredHours<temperatures.totalHours?'；缺失小时不参与范围':''}</p><p class="weather-name">${states[b.state]}</p>${p(weatherBrief)}<h3 class="column-title second">三种拍法</h3><dl class="genre-summary">${genres.map(g=>`<dt>${genreNames[g]} <span>${e(range(b.advice[g].recommendedWindows[0]??null))}</span></dt><dd>${e(b.advice[g].opportunities[0]??'请查看当天建议与限制。')}</dd>`).join('')}</dl><button type="button" class="text-button" data-nav="book">翻开当天手册 →</button></section><section class="hour-column"><h3 class="column-title">逐时摘录</h3><table class="hour-table"><thead><tr><th>时</th><th>°C</th><th>云%</th><th>雨mm</th></tr></thead><tbody id="news-hours">${[6,9,12,14,16,17,18,21].map(i=>{const h=b.hours[i];return `<tr data-hour="${i}"><td>${i}</td><td>${e(metric(h.weather.temperature.value))}</td><td>${e(metric(h.weather.cloudTotal.value))}</td><td>${e(metric(h.weather.precipitation.value))}</td></tr>`;}).join('')}</tbody></table><p class="note">24 小时见明细。降水按小时段累计。</p><button class="text-button" type="button" data-detail="hours">完整逐时表 ↗</button></section><section class="almanac-column"><h3 class="column-title">天文历</h3><dl class="almanac"><dt>日出 / 日落</dt><dd>${e(time(b.solar.sunrise))} / ${e(time(b.solar.sunset))}</dd>${solarNames.map(([k,n])=>`<dt>${n}</dt><dd>${e(range(b.solar[k]))}</dd>`).join('')}</dl><p class="note">太阳时段 · 天文计算。</p><h3 class="column-title second">空气 ≠ 能见度</h3><div class="air-summary"><strong>${e(r.aqi)}</strong><span>参考 AQI<br>美国 EPA 口径</span></div>${p(`16 时参考：PM2.5 ${r.pm25} μg/m³；能见度 ${r.visibility} km。US_EPA / CAMS 全球约45 km，原生3小时，模型小时序列含插值。`,'note')}</section></div><footer class="paper-footer"><span>天气：模型预报 / 太阳：天文计算 / 摄影：拍摄建议</span><button type="button" class="text-button" data-detail="sources">数据与出处 ↗</button><button type="button" class="text-button" data-nav="bag">折好日报，打开皮包 ↓</button></footer></article>`;
}
export function pageHtml(b:Briefing,hour=16){
 const replacements:Record<string,string>={NEWSPAPER:newspaperHtml(b),BOOK:bookHtml(b),LOCATION_DATE:e(`${b.location.name} · ${b.localDate}`),PLACE:e(b.location.name),HOUR:e(time(b.hours[hour].start)),HOUR_INDEX:String(hour),STATE:e(states[b.state]),SOURCE:e(`模型预报 · US_EPA / CAMS · 简报生成 ${stamp(b.generatedAt)}`)};
 return template.replace(/@@([A-Z_]+)@@/g,(_,key:string)=>replacements[key]??'')+`<noscript><section class="empty-state"><h2>静态阅读说明</h2><p>JavaScript 未启用：以下按顺序保留全部字段与来源；地点搜索和小时切换需要脚本。</p>${detailHtml(b,'overview',hour)}${genres.map(g=>adviceHtml(b,g)).join('')}${solarHtml(b)}${sunsetHtml(b)}${sourcesHtml(b)}${b.hours.map((h,i)=>hourHtml(b,h,i)).join('')}</section></noscript>`;
}
