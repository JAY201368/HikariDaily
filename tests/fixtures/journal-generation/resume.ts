/** Revalidate the frozen fifth probe, retaining both actual analysis calls and
 * its original deadline. Only the one remaining editorial call can be made. */
import {readFile, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {createGenerationServices, knowledgeVersion} from '../../../src/server/journal/generation/service';
import {createJournalEditorialContinuationGraph} from '../../../src/server/journal/generation/graph';
import {decodePromptAliases} from '../../../src/server/journal/generation/aliases';
import {AIAnalysisSchema, JournalAnalysisSchema, JOURNAL_VALIDATOR_VERSION} from '../../../src/server/journal/generation/contracts';
import {validateAIAnalysis} from '../../../src/server/journal/generation/validation';
import {generateStructured} from '../../../src/server/journal/model';
import {assertPublicJson, digest} from '../../../src/server/journal/store';
import {allCopies, renderJournalCopy} from '../../../src/content/journal';
const directory=process.env.HIKARI_JOURNAL_EVIDENCE_DIR ?? '/tmp/hikari-t08-live';
try {
    await readFile(`${directory}/response-t08-live-1794858655196:3.json`);
    throw new Error('This issue already used its remaining editorial call');
} catch(error) {
    if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
}
const bytes=await readFile(`${directory}/fifth-invalid-analysis.json`);
const prior=JSON.parse(bytes.toString());
assert.equal(prior.status,'foundation');
const analysis=JournalAnalysisSchema.parse(prior.analysis);
assert.equal(analysis.calls,2);assert.equal(analysis.runs.length,2);assert.equal(analysis.outputs.length,2);
const files=['response-t08-live-1794858655196:1.json','response-t08-live-1794858655196:2.json'];
const responseBytes=await Promise.all(files.map(file=>readFile(`${directory}/frozen-responses/${file}`)));
const responses=responseBytes.map(bytes=>JSON.parse(bytes.toString()));
const selected=responses[0];
const input={evidence:analysis.models.evidence,solar:analysis.models.solar,now:analysis.models.photography.assessedAt,pointId:analysis.models.sunset.input.pointId,configVersion:selected.configVersion,requestId:selected.requestId.replace(/:1$/u,''),deadline:1794858655196+1800000,expectedKnowledgeVersion:knowledgeVersion(analysis.knowledge)};
const model: typeof generateStructured=async request=>{
    assert.equal(request.purpose,'journal-editorial');assert.equal(request.requestId,`${input.requestId}:3`);
    console.log(JSON.stringify({event:'call',purpose:request.purpose,requestId:request.requestId,inputBytes:Buffer.byteLength(JSON.stringify(request.input)),priorCalls:2}));
    const result=await generateStructured(request);
    assertPublicJson(result);
    await writeFile(`${directory}/response-${request.requestId}.json`,JSON.stringify(result));
    return result;
};
const services=createGenerationServices({model});
const x=await services.prepare(input);await services.retrieve(x);
assert.equal(x.failure,null);assert.equal(digest(x.models.evidence),digest(analysis.models.evidence));
assert.equal(x.models.photography.inputHash,analysis.models.photography.inputHash);assert.equal(x.models.sunset.input.hash,analysis.models.sunset.input.hash);
assert.equal(knowledgeVersion(x.knowledge),knowledgeVersion(analysis.knowledge));
x.supportIndex=structuredClone(analysis.supportIndex);
x.ai=AIAnalysisSchema.parse(decodePromptAliases(selected.output,analysis.supportIndex));
assert.deepEqual(validateAIAnalysis(x.ai,x.models,x.knowledge,x.supportIndex),[]);
x.analysisChecks={version:JOURNAL_VALIDATOR_VERSION,passed:true,issues:[]};
x.calls=analysis.calls;x.corrections=1;x.runs=analysis.runs;x.attempts=analysis.attempts;x.prompts=analysis.prompts;x.outputs=analysis.outputs;
x.trace=[...analysis.trace,`revalidate_saved_analysis:${JOURNAL_VALIDATOR_VERSION}`];x.failure=null;x.lastIssues=[];
const sha=(value:Buffer)=>createHash('sha256').update(value).digest('hex');
x.revalidation={version:'journal-revalidation-v1',validatorVersion:JOURNAL_VALIDATOR_VERSION,windowSelectionVersion:'journal-window-selection-v1',sourceRequestIds:responses.map(response=>response.requestId),sourceResponseDigests:responseBytes.map(sha),selectedAnalysisRequestId:selected.requestId,originalPromptsDigest:digest(analysis.prompts),originalResultDigest:sha(bytes),revalidatedAt:new Date().toISOString()};
await services.guard(x);
const state=await createJournalEditorialContinuationGraph({model}).invoke({input,execution:x});
const result=state.execution.result!;
await writeFile(`${directory}/fifth-revalidated-result.json`,JSON.stringify(result));
const body=result.status==='generated'?result.candidate.body:result.body;
const audit=result.status==='generated'?result.candidate.analysis:result.analysis;
await writeFile(`${directory}/fifth-revalidated-reading.md`,allCopies(body).map(copy=>`## ${copy.id}\n\n短段：\n${renderJournalCopy(body,copy,'short')}\n\n全文：\n${renderJournalCopy(body,copy,'full')}\n`).join('\n'));
console.log(JSON.stringify({status:result.status,reason:result.status==='foundation'?result.reason:null,calls:audit.calls,runs:audit.runs,checks:audit.checks,revalidation:audit.revalidation,trace:audit.trace}));
process.exit(result.status==='generated'?0:2);
