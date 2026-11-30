/** Calibration-case review; no image-value or goal-success labels are invented. */
import {writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {analyzeEvidencePhotography} from '../../src/domain/photography/evidence-analysis';
import {DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS} from '../../src/domain/photography/evidence-types';
import {calculateSolarEvents} from '../../src/domain/solar';
import {evidenceFor,json,root} from './run_models';

const p=structuredClone(DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS),rows=[];
const patches=[{}, {directFraction:.55},{directFraction:.75},{clearVisibilityM:15000},{clearVisibilityM:30000},
  {distantVisibilityM:7500},{distantVisibilityM:15000},{clearAod:.1},{clearAod:.2},{hazyAod:.3},{hazyAod:.5},
  {minimumMinutes:10},{minimumMinutes:20}];
for(const c of json(resolve(root,'evaluation/ai-cohort.json')).orderedCases.filter((c:{split:string})=>c.split==='calibration')){
  const evidence=evidenceFor(c.id),solar=calculateSolarEvents(evidence.target.localDate,evidence.target);
  const variants=patches.map(patch=>{
    const r=analyzeEvidencePhotography({evidence,solar,now:evidence.requestedRange.start,pointId:'observer',parameters:{...p,...patch}});
    return {patch,parameterVersion:r.parameterVersion,components:r.components.map(c=>({range:c.range,altitude:c.altitude,phase:c.phase,
      directDiffuse:c.directDiffuse,contrast:c.contrast,transparency:c.transparency,unknowns:c.unknowns})),
      opportunities:r.opportunities.map(o=>({goal:o.goal,genre:o.genre,level:o.level,reasons:o.reasons,unknowns:o.unknowns})),
      windows:r.windows.map(w=>({range:w.range,level:w.level,qualification:w.qualification,short:w.short,status:w.status,blockers:w.blockers})),
      risks:r.risks,unknowns:r.unknowns,selection:r.selection};
  });
  rows.push({caseId:c.id,inputEvidenceId:evidence.id,variants});
}
writeFileSync(resolve(root,'evaluation/photography-case-review.json'),JSON.stringify({version:'t09-photography-case-review-v1',split:'calibration',
  truth:'No scene-success, subject or image-value truth labels; sensitivity is case review, not forecast accuracy calibration',
  parameters:p,rows},null,2)+'\n');
console.log(JSON.stringify(rows.map(r=>({caseId:r.caseId,goals:r.variants[0].opportunities.map(o=>o.goal),
  components:r.variants[0].components.map(c=>({phase:c.phase,direct:c.directDiffuse.value,transparency:c.transparency.value})),
  eligible:r.variants[0].windows.filter(w=>w.qualification==='eligible').length,windows:r.variants[0].windows.length}))));
