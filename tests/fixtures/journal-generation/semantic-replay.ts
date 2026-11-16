/** Offline regression of immutable public responses. No model/weather/database. */
import {readFile, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {createGenerationServices} from '../../../src/server/journal/generation/service';
import {promptAliases} from '../../../src/server/journal/generation/aliases';
import {AIAnalysisSchema,JOURNAL_VALIDATOR_VERSION} from '../../../src/server/journal/generation/contracts';
import {validateAIAnalysis,validateEditorial} from '../../../src/server/journal/generation/validation';
import {sectionPlan} from '../../../src/content/journal';
import {finalizeReaderSections} from '../../../src/content/journal/editorial';
import {digest} from '../../../src/server/journal/store';
const directory=process.env.HIKARI_JOURNAL_EVIDENCE_DIR ?? '/tmp/hikari-t08-live';
const manifest=JSON.parse(await readFile(`${directory}/frozen-response-manifest.json`,'utf8')) as {file:string;sha256:string}[];
assert.equal(manifest.length,4);
const reports=[];
for (const entry of manifest) {
    const bytes=await readFile(`${directory}/frozen-responses/${entry.file}`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),entry.sha256);
    const response=JSON.parse(bytes.toString());
    const old=JSON.parse(await readFile(`${directory}/${entry.file.includes('1794857694879')?'fourth':'fifth'}-invalid-analysis.json`,'utf8'));
    const models=old.analysis.models;
    const services=createGenerationServices();
    const execution=await services.prepare({evidence:models.evidence,solar:models.solar,now:models.photography.assessedAt,pointId:models.sunset.input.pointId,configVersion:3,requestId:'semantic-replay'});
    execution.knowledge=old.analysis.knowledge;
    const ai=AIAnalysisSchema.parse(promptAliases(execution).decode(response.output));
    const issues=validateAIAnalysis(ai,execution.models,execution.knowledge,execution.supportIndex);
    if (entry.file.includes('1794857694879')) assert(issues.includes('analysis-unobserved-surface'));
    else if (entry.file.endsWith(':1.json')) assert.deepEqual(issues,[]);
    else {assert(issues.includes('analysis-fact-scope'));assert(issues.includes('sunset-reference'));}
    const index=Number(response.requestId.split(':').at(-1))-1;
    reports.push({file:entry.file,sha256:entry.sha256,issues,originalPromptDigest:digest(old.analysis.prompts[index])});
}
const continued=JSON.parse(await readFile(`${directory}/fifth-revalidated-result.json`,'utf8'));
const audit=continued.status==='generated'?continued.candidate.analysis:continued.analysis;
const editorial=audit.outputs.findLast((output:{purpose:string})=>output.purpose==='journal-editorial').output;
const plan=sectionPlan(audit.models);
const issues=validateEditorial({sections:finalizeReaderSections(editorial.sections.map((section:{id:string;short:string;full:string})=>({...section,factIds:plan.find(sectionPlan=>sectionPlan.id===section.id)?.factIds??[]}))).sections},audit.models,audit.knowledge);
assert.deepEqual(issues,[]);
const report={validatorVersion:JOURNAL_VALIDATOR_VERSION,responses:reports,editorialIssues:issues};
await writeFile(`${directory}/semantic-replay-v2.json`,JSON.stringify(report));
console.log(JSON.stringify(report));
