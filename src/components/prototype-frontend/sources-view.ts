import type { Briefing, Hour, Metric } from '../../domain/types';
import { AIR_UNITS, WEATHER_UNITS } from '../../domain/schemas';
import { shanghaiIso } from '../../domain/time';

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

export function anomalyRanges(b:Briefing){
 const result:{key:FieldKey;start:number;end:number;state:Metric<number>['state'];notes:string[]}[]=[];
 for(const key of fieldKeys){
  let previous:typeof result[number]|undefined;
  b.hours.forEach((h,i)=>{
   const m=hourMetric(h,key);
   if(m.state==='ok'){previous=undefined;return;}
   if(previous&&previous.end===i&&previous.state===m.state&&JSON.stringify(previous.notes)===JSON.stringify(m.notes))previous.end=i+1;
   else {previous={key,start:i,end:i+1,state:m.state,notes:[...m.notes]};result.push(previous);}
  });
 }
 return result;
}
export function varyingSource(b:Briefing,key:FieldKey){return new Set(b.hours.map(h=>JSON.stringify([...hourMetric(h,key).sourceIds].sort()))).size>1;}
export function sourceRows(b:Briefing,group:SourceGroup,onlyAnomalies=false){
 const fields=sourceGroups.find(g=>g.id===group)!.fields;
 return b.hours.flatMap((h,index)=>{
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
