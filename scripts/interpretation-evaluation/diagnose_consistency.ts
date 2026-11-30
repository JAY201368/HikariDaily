import {writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {assessPhysicalSunset} from '../../src/domain/photography/sunset-physics';
import {calculateSolarEvents} from '../../src/domain/solar';
import {createPhysicalSunsetInterpretation} from '../../src/content/interpret/sunset-words';
import {evidenceFor,json,root} from './run_models';

const parameters=json(resolve(root,'evaluation/physical-parameters.json'));
const labels=json(resolve(root,'intervals/labels-calibration.json')).labels;
const rows=[];
for(const id of ['OLUOL-2022-05-02','OLUOL-2022-06-02']){
  const evidence=evidenceFor(id),solar=calculateSolarEvents(evidence.target.localDate,evidence.target);
  const result=assessPhysicalSunset({evidence,solar,now:evidence.requestedRange.start,pointId:'observer',parameters});
  rows.push({caseId:id,parameters:result.parameters,input:result.input,overall:result.overall,selection:result.selection,
    windows:result.windows,reader:createPhysicalSunsetInterpretation(result),labels:labels.filter((l:{caseId:string})=>l.caseId===id).map((l:{intervalId:string;occurred:boolean|null;strength:number|null})=>({intervalId:l.intervalId,occurred:l.occurred,strength:l.strength}))});
}
writeFileSync(resolve(root,'evaluation/consistency-diagnostic-v2.json'),JSON.stringify({version:'t09-internal-consistency-diagnostic-v2',rows},null,2)+'\n');
console.log(JSON.stringify(rows.map(r=>({caseId:r.caseId,level:r.overall.level,activeMinutes:r.overall.activeMinutes,
  sectors:r.overall.extent.sectors.length,windows:r.windows.length,title:r.reader.title,action:r.reader.action,labels:r.labels}))));
