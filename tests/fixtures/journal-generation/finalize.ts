/** Pure revalidation of the recorded complete issue. Makes zero model calls and
 * preserves all three actual calls, original prompts and prior failed results. */
import {readFile,writeFile,copyFile,chmod} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {createGenerationServices,knowledgeVersion} from '../../../src/server/journal/generation/service';
import {AIAnalysisSchema,JournalAnalysisSchema,JOURNAL_VALIDATOR_VERSION} from '../../../src/server/journal/generation/contracts';
import {decodePromptAliases} from '../../../src/server/journal/generation/aliases';
import {validateAIAnalysis,validateEditorial} from '../../../src/server/journal/generation/validation';
import {allCopies,applyEditorial,renderJournalCopy,sectionPlan} from '../../../src/content/journal';
import {digest} from '../../../src/server/journal/store';
const directory=process.env.HIKARI_JOURNAL_EVIDENCE_DIR ?? '/tmp/hikari-t08-live';
const resumedBytes=await readFile(`${directory}/fifth-revalidated-result.json`);
const prior=JSON.parse(resumedBytes.toString());
const analysis=JournalAnalysisSchema.parse(prior.status==='generated'?prior.candidate.analysis:prior.analysis);
assert.equal(analysis.calls,3);assert.equal(analysis.runs.length,3);assert.equal(analysis.outputs.length,3);
const first=JSON.parse(await readFile(`${directory}/frozen-responses/response-t08-live-1794858655196:1.json`,'utf8'));
const editorBytes=await readFile(`${directory}/response-t08-live-1794858655196:3.json`);
const editor=JSON.parse(editorBytes.toString());
try {
    const frozen=await readFile(`${directory}/frozen-editor-response.json`);
    assert.deepEqual(frozen,editorBytes);
} catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    await copyFile(`${directory}/response-t08-live-1794858655196:3.json`,`${directory}/frozen-editor-response.json`);
    await chmod(`${directory}/frozen-editor-response.json`,0o444);
}
if(process.argv.includes('--verify-sources')) {console.log(JSON.stringify({frozenEditorialMatches:true,calls:analysis.calls}));process.exit(0);}
const input={evidence:analysis.models.evidence,solar:analysis.models.solar,now:analysis.models.photography.assessedAt,pointId:analysis.models.sunset.input.pointId,configVersion:3,requestId:'t08-live-1794858655196',deadline:1794858655196+1800000,expectedKnowledgeVersion:knowledgeVersion(analysis.knowledge)};
const services=createGenerationServices({model:async()=>{throw new Error('No further calls authorized for this issue');}});
const x=await services.prepare(input);await services.retrieve(x);assert.equal(x.failure,null);
assert.equal(x.models.photography.inputHash,analysis.models.photography.inputHash);assert.equal(x.models.sunset.input.hash,analysis.models.sunset.input.hash);assert.equal(digest(x.models.evidence),digest(analysis.models.evidence));
x.supportIndex=structuredClone(analysis.supportIndex);
x.ai=AIAnalysisSchema.parse(decodePromptAliases(first.output,analysis.supportIndex));assert.deepEqual(validateAIAnalysis(x.ai,x.models,x.knowledge,x.supportIndex),[]);
x.analysisChecks={version:JOURNAL_VALIDATOR_VERSION,passed:true,issues:[]};
x.calls=3;x.corrections=1;x.runs=analysis.runs;x.attempts=analysis.attempts;x.prompts=analysis.prompts;x.outputs=analysis.outputs;x.trace=[...analysis.trace,`revalidate_saved_editorial:${JOURNAL_VALIDATOR_VERSION}`];
services.fuse(x);
const decoded=decodePromptAliases(editor.output,analysis.supportIndex) as {sections:{id:string;short:string;full:string;knowledgeKeys:string[]}[]};
const plan=sectionPlan(x.models);
const sections=decoded.sections.map(section=>({...section,factIds:plan.find(item=>item.id===section.id)?.factIds??[]}));
assert.deepEqual(validateEditorial({sections},x.models,x.knowledge),[]);
x.body=applyEditorial(x.body,sections);
const sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
x.revalidation={...analysis.revalidation!,sourceRequestIds:[...analysis.revalidation!.sourceRequestIds,editor.requestId],sourceResponseDigests:[...analysis.revalidation!.sourceResponseDigests,sha(editorBytes)],validatorCodeDigest:sha(await readFile(new URL('../../../src/server/journal/generation/validation.ts',import.meta.url))),fusionCodeDigest:sha(await readFile(new URL('../../../src/domain/photography/fusion/index.ts',import.meta.url))),rendererCodeDigest:sha(await readFile(new URL('../../../src/content/journal/index.ts',import.meta.url))),editorialPromptDigest:digest(analysis.prompts[2]),resumedResultDigest:sha(resumedBytes),revalidatedAt:new Date().toISOString()};
services.validate(x);assert.equal(x.checks.passed,true);
await services.encapsulate(x);assert.equal(x.result?.status,'generated');
await writeFile(`${directory}/fifth-final-result.json`,JSON.stringify(x.result));
await writeFile(`${directory}/fifth-final-reading.md`,allCopies(x.body).map(copy=>`## ${copy.id}\n\n短段：\n${renderJournalCopy(x.body,copy,'short')}\n\n全文：\n${renderJournalCopy(x.body,copy,'full')}\n`).join('\n'));
console.log(JSON.stringify({status:x.result?.status,calls:x.calls,checks:x.checks,sections:allCopies(x.body).length,revalidation:x.revalidation}));
process.exit(0);
