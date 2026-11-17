/** T08A: immutable calibration-response replay and a complete normal mock run.
 * Opens only the explicitly named calibration cases, never observation labels.
 * No real model, weather, database, browser, or T09 artifact writes. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { z } from 'zod';
import { calculateSolarEvents } from '../../../src/domain/solar';
import { analyzeEvidencePhotography } from '../../../src/domain/photography/evidence-analysis';
import { readingRange } from '../../../src/domain/photography/evidence-sampling';
import { AIAnalysisSchema, JournalGenerationAuditSchema, ModelArtifactSchema, JOURNAL_PROMPT_VERSION, JOURNAL_VALIDATOR_VERSION, JOURNAL_GENERATION_BUDGET } from '../../../src/server/journal/generation/contracts';
import { decodePromptAliases } from '../../../src/server/journal/generation/aliases';
import { validateAIAnalysis, analysisReasonIssues } from '../../../src/server/journal/generation/validation';
import { evidenceGroupApplies, summarizeModels } from '../../../src/server/journal/generation/evidence';
import { createJournalGenerator } from '../../../src/server/journal/generation/graph';
import { componentQuantities, parseQuantityText } from '../../../src/server/journal/generation/quantities';
import { syntheticModel, outputFor } from './synthetic';

const caseId = process.argv[2] ?? 'OLUOL-2022-04-02';
assert(['OLUOL-2022-04-02','OLDLR-2022-04-02'].includes(caseId),'ONLY_EXPLICIT_CALIBRATION_CASES');
const series=process.argv[3]??'ai';
assert(series==='ai'||['ai-v3','ai-v4'].includes(series)&&caseId==='OLUOL-2022-04-02'||series==='ai-v5'&&caseId==='OLDLR-2022-04-02','ONLY_EXPLICIT_FROZEN_AI_SERIES');
const root = resolve('research/interpretation');
const cache = process.env.HIKARI_EVALUATION_CACHE ?? resolve(homedir(),'Library/Caches/HikariDaily/interpretation-evaluation');
const sha = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const digest = (value: unknown) => sha(JSON.stringify(value));
const tracked = new Map<string,string>();
function frozen(path:string) {const bytes=readFileSync(path);tracked.set(path,sha(bytes));return bytes;}
const manifestPath=resolve(root,'evaluation',series,caseId+'.json'),manifest=JSON.parse(frozen(manifestPath).toString());
assert.equal(manifest.split,'calibration');
const artifactPath=resolve(cache,manifest.asset.cachePath),artifact=frozen(artifactPath);
assert.equal(sha(artifact),manifest.asset.sha256);
const record=JSON.parse(gunzipSync(artifact).toString()),rawAudit=record.outcome.audit;
const audit=JournalGenerationAuditSchema.parse(rawAudit);
assert.equal(record.outcome.status,'failed');assert.equal(record.outcome.code,'invalid-analysis');
assert.equal(digest(audit),digest(rawAudit),'OLD_AUDIT_PARSE_DIGEST_CHANGED');
if(series==='ai')assert(!Object.hasOwn(audit,'analysisChecks'));
else assert.deepEqual(audit.analysisChecks,{version:series==='ai-v3'?'journal-validator-v3':series==='ai-v4'?'journal-validator-v4':'journal-validator-v5',passed:false,issues:record.outcome.audit.analysisChecks.issues});
const weatherManifest=JSON.parse(frozen(resolve(root,'exports-spatial',caseId+'.json')).toString());
const weatherBytes=frozen(resolve(cache,weatherManifest.asset.cachePath));
assert.equal(sha(weatherBytes),weatherManifest.asset.sha256);
const evidence=JSON.parse(gunzipSync(weatherBytes).toString()),solar=calculateSolarEvents(evidence.target.localDate,evidence.target);
const sunset=JSON.parse(gunzipSync(frozen(resolve(cache,'T09/normal',caseId+'.json.gz'))).toString());
const models=ModelArtifactSchema.parse({schemaVersion:'journal-model-artifact-v1',evidence,solar,
    photography:analyzeEvidencePhotography({evidence,solar,now:evidence.requestedRange.start,pointId:'observer'}),sunset});
assert.equal(models.evidence.id,audit.evidenceIdentity.weatherId);
assert.equal(models.photography.inputHash,audit.evidenceIdentity.photographyInputHash);
assert.equal(models.sunset.input.hash,audit.evidenceIdentity.sunsetInputHash);
const previousPath=resolve(root,'evaluation',caseId+(series==='ai'?'':'-'+series)+'-analysis-validation-issues.json');
const previous=existsSync(previousPath)?JSON.parse(frozen(previousPath).toString()):null;
const byId=new Map(models.evidence.series.map(series=>[series.id,series]));
const actualPhysical=new Set(models.sunset.evidenceIds);
const overlap=(a:{start:string;end:string},b:{start:string;end:string})=>Date.parse(a.start)<Date.parse(b.end)&&Date.parse(a.end)>Date.parse(b.start);

const outputs=audit.outputs.map((output:{output:unknown;digest:string},index:number)=>{
    const raw=record.captured[index].result.output;
    assert.equal(digest(raw),output.digest);
    const analysis=AIAnalysisSchema.parse(decodePromptAliases(raw,audit.supportIndex));
    assert.deepEqual(analysis,output.output,'RAW_AND_DECODED_FROZEN_OUTPUT_DIFFER');
    const issues=validateAIAnalysis(analysis,models,audit.knowledge,audit.supportIndex);
    const references=[];
    for(const proposal of analysis.opportunities) for(const id of proposal.evidenceIds) {
        const underlying=byId.has(id)?[id]:audit.supportIndex[id]??[];
        const observer=underlying.filter((member:string)=>byId.get(member)?.pointId==='observer');
        const applicable=observer.filter((member:string)=>{
            // Full validation already ran above. Member attribution needs only this
            // proposal; unrelated reasons would repeat expensive spatial sampling.
            const single={...analysis,opportunities:[{...proposal,evidenceIds:[member]}],tradeoffs:[],
                sunset:{...analysis.sunset,reason:'保留完整画幅，整理前后景关系。'}};
            return !validateAIAnalysis(single,models,audit.knowledge,audit.supportIndex).includes(`analysis-evidence-scope:${proposal.id}/${member}`);
        });
        references.push({scope:proposal.id,id,memberCount:underlying.length,observerCount:observer.length,applicableObserverCount:applicable.length,
            classification:applicable.length===underlying.length?'supported':applicable.length?'supplied-group-broadens-valid-local-support':'unsupported-field-or-time',
            originalGroupDigest:digest(underlying)});
    }
    for(const id of analysis.sunset.evidenceIds) {
        const underlying=byId.has(id)?[id]:audit.supportIndex[id]??[];
        const actual=underlying.filter((member:string)=>actualPhysical.has(member));
        const applicable=actual.filter((member:string)=>evidenceGroupApplies(models,[member],models.sunset.evaluationRanges,true));
        references.push({scope:'sunset',id,memberCount:underlying.length,physicalMemberCount:actual.length,applicablePhysicalMemberCount:applicable.length,
            classification:applicable.length===underlying.length?'supported':applicable.length?'supplied-group-broadens-valid-physical-support':'unsupported-field-or-time',originalGroupDigest:digest(underlying)});
    }
    const quantities=[...analysis.opportunities.map(proposal=>({...proposal,scope:proposal.id,ranges:undefined as undefined|{start:string;end:string}[]})),
        {...analysis.sunset,id:null,scope:'sunset',ranges:models.sunset.evaluationRanges},
        ...analysis.tradeoffs.map(tradeoff=>({id:models.photography.windows.find(window=>window.id===tradeoff.windowId)?.opportunityId??null,scope:tradeoff.windowId,reason:tradeoff.reason,factIds:tradeoff.factIds,ranges:models.photography.windows.filter(window=>window.id===tradeoff.windowId).map(window=>window.range)}))]
        .filter(proposal=>/[\d零〇一二两三四五六七八九十百千万]/u.test(proposal.reason)).map(proposal=>{
        const ranges=proposal.ranges??models.photography.windows.filter(window=>window.opportunityId===proposal.id).map(window=>window.range);
        const components=models.photography.components.filter(component=>ranges.some(range=>overlap(component.range,range)));
        return {scope:proposal.scope,reason:proposal.reason,numericalIssues:analysisReasonIssues(proposal.reason,models,proposal.id,proposal.ranges,proposal.factIds).filter(issue=>issue.includes('number')||issue.includes('time')),
            parsed:parseQuantityText(proposal.reason),componentQuantities:components.map(component=>({range:component.range,quantities:componentQuantities(models,component)})),
            windowQuantities:models.photography.windows.filter(window=>window.opportunityId===proposal.id&&ranges.some(range=>overlap(window.range,range))).flatMap(window=>[
                {field:'duration',unit:'min',value:(Date.parse(window.range.end)-Date.parse(window.range.start))/60000,range:window.range,origin:'range'},
                ...(window.remainingRange?[{field:'remainingDuration',unit:'min',value:(Date.parse(window.remainingRange.end)-Date.parse(window.remainingRange.start))/60000,range:window.remainingRange,origin:'remainingRange'}]:[]),
            ]),
            visibilitySupport:models.evidence.series.filter(series=>series.pointId==='observer'&&series.field==='visibility').flatMap(series=>series.samples.flatMap(sample=>{
                const range=readingRange(series,sample);return range&&ranges.some(window=>overlap(range,window))?[{seriesId:series.id,unit:series.unit,value:sample.value,range}]:[];
            })),programTransparencyReasons:[...new Set(components.flatMap(component=>component.transparency.reasons))]};
    });
    const original=previous?.outputs.find((item:{digest:string})=>item.digest===output.digest)?.issues??null;
    if(series==='ai'&&caseId==='OLUOL-2022-04-02'&&index===0) {
        assert(original?.includes('analysis-unsupported-number'));
        assert(quantities.filter(item=>item.reason.includes('24.1')).length===4);
        assert(quantities.every(item=>item.numericalIssues.length===0),'OLD_QUANTITY_REGRESSION: '+JSON.stringify(quantities.filter(item=>item.numericalIssues.length).map(item=>({scope:item.scope,reason:item.reason,issues:item.numericalIssues}))));
        assert(references.some(item=>item.scope==='sunset'&&item.id==='s31'&&item.classification==='supplied-group-broadens-valid-physical-support'));
    }
    if(series==='ai'&&caseId==='OLUOL-2022-04-02'&&index===1)assert(issues.includes('defensive-disclaimer'));
    if(series==='ai'&&caseId==='OLDLR-2022-04-02'&&index===0) {
        assert(issues.includes('sunset-reference:s34'));
        assert(references.some(item=>item.scope==='sunset'&&item.id==='s34'&&item.classification==='unsupported-field-or-time'));
    }
    if(series==='ai-v3') {
        assert(quantities.every(item=>item.numericalIssues.length===0),'SUPPORTED_PROGRAM_QUANTITY_REJECTED: '+JSON.stringify(quantities.filter(item=>item.numericalIssues.length).map(item=>({scope:item.scope,reason:item.reason,issues:item.numericalIssues}))));
        assert.deepEqual(issues,index===0?['analysis-evidence-scope','analysis-evidence-scope:opportunity:fnv64:8ae79dc1cff3e9cd/s133']:['sunset-reference','sunset-reference:s103']);
        assert(references.some(item=>item.scope===(index===0?'opportunity:fnv64:8ae79dc1cff3e9cd':'sunset')&&item.id===(index===0?'s133':'s103')&&item.classification==='unsupported-field-or-time'));
    }
    if(series==='ai-v4') {
        assert.equal(manifest.asset.sha256,'66aa338b3b627f6b6bfda8d22d8efd4433f9cbe6f1c1bf30be69756736e16b77');
        assert.deepEqual(issues,[],'FROZEN_V4_FALSE_POSITIVE_REMAINS');
        assert.equal(original?.length,2);
        assert(original.every((issue:string)=>issue.startsWith('analysis-unsupported-number')));
        const target=quantities.find(item=>item.scope===(index===0?'opportunity:fnv64:0a36e4700ecfa4bc':'opportunity:fnv64:8ae79dc1cff3e9cd'))!;
        assert(target);
        assert.equal(target.parsed.claims[0].field,index===0?'visibility':'duration');
        assert.equal(target.parsed.claims[0].value,index===0?24.1:2);
        assert.equal(target.parsed.claims[0].unit,index===0?'km':'min');
        assert(target.numericalIssues.length===0);
    } else assert(issues.length>0,'ORIGINAL_FAILURE_MUST_REMAIN_A_FAILURE');
    if(series==='ai-v5') {
        assert.equal(manifest.asset.sha256,'f90ddd253ed1c4e508b859b9d2b8948dbffa2773b62d57f6e52514068385f0ec');
        assert.deepEqual(issues,index===0?[
            'analysis-unsupported-number','analysis-unsupported-number:sunset.reason',
        ]:[
            'analysis-fact-scope',
            'analysis-fact-scope:opportunity:fnv64:fa5992b65863a0e2/light:2',
            'analysis-fact-scope:opportunity:fnv64:870d43a6192e76f2/light:2',
            'tradeoff-fact-reference',
            'tradeoff-fact-reference:window:fnv64:79d18e6ceff92a28/window:fnv64:9081636ceaf720f8',
        ]);
        assert(quantities.filter(item=>item.scope!=='sunset').every(item=>item.numericalIssues.length===0));
        if(index===0) {
            assert(quantities.find(item=>item.scope==='sunset')!.parsed.claims.some(claim=>claim.field==='activeDuration'&&claim.value===70));
            assert.equal(models.sunset.overall.activeMinutes,80);
            assert.deepEqual(analysisReasonIssues('整体晚霞模型为3级；约80分钟满足着色条件。',models,null),[]);
        }
    }
    return {index,digest:output.digest,rawOutputDigest:digest(raw),oldPromptDigest:digest(audit.prompts[index]),originalIssues:original,
        newIssues:issues,issueClassification:original?.map((issue:string)=>({issue,classification:issues.includes(issue)?'retained-model-error':'resolved-implementation-false-positive'}))??null,references,quantities,disclaimerScopes:analysis.tradeoffs.filter(tradeoff=>analysisReasonIssues(tradeoff.reason,models,models.photography.windows.find(window=>window.id===tradeoff.windowId)?.opportunityId??null).includes('defensive-disclaimer')).map(tradeoff=>tradeoff.windowId)};
});

const summary=summarizeModels(models);
assert.deepEqual(summary,summarizeModels(models),'UNSTABLE_SUMMARY_OR_GROUP_NUMBERING');
assert.deepEqual(Object.values(summary.supportIndex).flat().sort(),models.evidence.series.map(series=>series.id).concat(models.evidence.comparisons.map(comparison=>comparison.id)).sort());
for(const row of summary.input.weather) {
    const members=summary.supportIndex[row.id].map(id=>byId.get(id)!);
    assert(members.every(series=>(series.pointId==='observer')===(row.scope==='observer')));
    assert(members.every(series=>actualPhysical.has(series.id)===row.physicalSupport));
    if(row.scope==='observer'){assert.equal(members.length,1);assert.deepEqual(row.samples,members[0].samples.map(sample=>sample.value));}
}
const physicalIds=summary.input.supportSets[summary.input.physicalSupport.supportSet];
assert.deepEqual(physicalIds.flatMap(id=>summary.supportIndex[id]).sort(),[...actualPhysical].sort());
assert(physicalIds.every(id=>evidenceGroupApplies(models,summary.supportIndex[id],models.sunset.evaluationRanges,true,actualPhysical)));

// The public normal graph computes its models itself and sends the complete
// 209-point/12-layer/24-frame input to a mock, then produces every editorial
// section. This is new mock evidence, never a successful real model response.
let correctionObserved=false;
const needsCorrection=series!=='ai';
const frozenReasons=series==='ai-v4'?[
    {scope:'opportunity:fnv64:0a36e4700ecfa4bc',reason:outputs[0].quantities.find(item=>item.scope==='opportunity:fnv64:0a36e4700ecfa4bc')!.reason},
    {scope:'opportunity:fnv64:8ae79dc1cff3e9cd',reason:outputs[1].quantities.find(item=>item.scope==='opportunity:fnv64:8ae79dc1cff3e9cd')!.reason},
]:[];
const mock=syntheticModel((request,count)=>{
    if(!needsCorrection||request.purpose!=='journal-analysis')return outputFor(request);
    const response=AIAnalysisSchema.parse(outputFor(request));
    const input=request.input as {opportunities:{id:string;windowIds:string[]}[];correction:{code:string;location:string[];resolved:boolean}[]};
    for(const frozen of frozenReasons) {
        // Locate the current mock's opportunity by program order, never by
        // interpreting an old sN/oN alias with the new prompt's mapping.
        const index=models.photography.opportunities.findIndex(opportunity=>opportunity.id===frozen.scope);
        assert(index>=0);assert.equal(response.opportunities[index].id,input.opportunities[index].id);
        response.opportunities[index].reason=frozen.reason;
    }
    if(series==='ai-v5') {
        // This is a new mock with explicitly corrected references and duration.
        // Frozen response bodies above remain unchanged and both still fail.
        response.opportunities[1].reason=record.captured[1].result.output.opportunities[1].reason;
        response.tradeoffs[0].reason=record.captured[0].result.output.tradeoffs[0].reason;
        response.tradeoffs[4].reason=record.captured[0].result.output.tradeoffs[4].reason;
        response.tradeoffs[4].factIds.push('sunset');
        response.opportunities[4].reason=record.captured[1].result.output.opportunities[4].reason;
        response.sunset.reason='整体与峰值均为3档；约80分钟满足着色条件，安排前景与天空的关系。';
    }
    if(count===1)response.opportunities[1].factIds=[input.opportunities[0].windowIds[0]];
    else {
        assert.equal(count,2);
        const issue=input.correction.find(issue=>issue.code==='analysis-fact-scope'&&issue.location.length===2);
        assert(issue?.resolved);
        assert.equal(issue.location[0],input.opportunities[1].id);
        assert.equal(issue.location[1],input.opportunities[0].windowIds[0]);
        assert(!JSON.stringify(input.correction).includes('fnv64'));
        response.opportunities.find(proposal=>proposal.id===issue.location[0])!.factIds=[issue.location[0]];
        correctionObserved=true;
    }
    return response;
});
const generated=await createJournalGenerator({model:mock.model,checkConfig:async()=>{},knowledge:{retrieve:async()=>[],assert:async()=>{}}})({
    evidence:models.evidence,solar:models.solar,now:models.photography.assessedAt,pointId:'observer',configVersion:record.config.version,
    requestId:'t08a-mock-'+caseId,sunsetParameters:models.sunset.parameters});
assert.equal(generated.status,'generated',generated.status==='foundation'?JSON.stringify({reason:generated.reason,issues:generated.analysis.analysisChecks?.issues??generated.analysis.checks.issues}):'');
if(generated.status!=='generated')throw Error('NORMAL_MOCK_FAILED');
assert.deepEqual(generated.candidate.analysis.models,models,'NORMAL_MODEL_INPUT_DRIFT');
assert.equal(mock.calls.length,needsCorrection?3:2);
assert.equal(correctionObserved,needsCorrection);
if(needsCorrection) {
    assert(generated.candidate.analysis.prompts[1].correctionIssues?.some(issue=>issue.startsWith('analysis-fact-scope:opportunity:fnv64:')));
    assert(!JSON.stringify(mock.calls.map(request=>request.input)).includes('correctionIssues'));
}
assert(generated.candidate.analysis.analysisChecks?.passed);
assert(generated.candidate.analysis.checks.passed);
const envelopes=mock.calls.map(request=>{
    const bytes=Buffer.byteLength(JSON.stringify({purpose:request.purpose,promptVersion:request.promptVersion,instructions:request.instructions,input:request.input,outputSchema:z.toJSONSchema(request.outputSchema)}));
    assert(bytes<=JOURNAL_GENERATION_BUDGET.inputBytes);return {purpose:request.purpose,promptVersion:request.promptVersion,serializedBytes:bytes};
});
for(const [path,before]of tracked)assert.equal(sha(readFileSync(path)),before,'FROZEN_SOURCE_MUTATED:'+path);
const programFiles=['evidence','validation','quantities','quantity-phrases','aliases','contracts','service'].map(name=>'src/server/journal/generation/'+name+'.ts').concat('src/content/journal/prompts.ts');
const report={version:'t08a-spatial-validation-replay-v6',caseId,series,originalArtifactSha256:manifest.asset.sha256,
    originalStatus:record.outcome.status,originalFailure:record.outcome.code,originalCalls:audit.calls,originalDurationMs:manifest.durationMs,originalRuns:audit.runs,originalAttempts:audit.attempts,
    originalPromptVersion:audit.promptVersion,originalAuditChecks:audit.checks,originalAnalysisChecks:audit.analysisChecks??null,
    auditChecksMeaning:'Foundation/body checks after the invalid-analysis fallback; analysis was not accepted',
    originalSupportIndexDigest:digest(audit.supportIndex),originalAuditDigest:digest(audit),historicalAuditParseDigestUnchanged:true,
    validatorVersion:JOURNAL_VALIDATOR_VERSION,promptVersion:JOURNAL_PROMPT_VERSION,programDigests:Object.fromEntries(programFiles.map(path=>[path,sha(readFileSync(path))])),
    originalRequested:record.config,originalObserved:audit.runs.map((run:{observed:unknown})=>run.observed),outputs,
    newSummary:{version:summary.input.version,groups:summary.input.weather.length,localGroups:summary.input.weather.filter(row=>row.scope==='observer').length,spatialGroups:summary.input.weather.filter(row=>row.scope==='spatial').length,
        points:models.evidence.samplingPlan.points.length,layers:models.evidence.samplingPlan.pressureLevelsHpa.length,frames:models.sunset.sequence.length,series:models.evidence.series.length,
        allSeriesPreserved:true,physicalSupportExact:true,stableNumbering:true},
    normalMock:{status:generated.status,calls:mock.calls.length,corrections:needsCorrection?1:0,correctionObserved,frozenReasonScopes:frozenReasons.map(item=>item.scope),correctionIssues:generated.candidate.analysis.prompts.flatMap(prompt=>prompt.correctionIssues??[]),envelopes,analysisChecks:generated.candidate.analysis.analysisChecks,bodyChecks:generated.candidate.analysis.checks,limits:JOURNAL_GENERATION_BUDGET},
    providerCalls:0,weatherCalls:0,databaseCalls:0,originalSourcesUnchanged:Object.fromEntries(tracked)};
const directory=process.env.HIKARI_SPATIAL_REPLAY_DIR??resolve(cache,'T08A/journal-validator-v6');
mkdirSync(directory,{recursive:true});const outputPath=resolve(directory,caseId+'-'+series+'-spatial-replay.json');
assert(!existsSync(outputPath),'REFUSE_TO_OVERWRITE_PRIOR_REPLAY: '+outputPath);
writeFileSync(outputPath,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({caseId,outputPath,originalFailure:report.originalFailure,outputs:outputs.map(output=>({digest:output.digest,issues:output.newIssues.length,trueUnsupportedReferences:output.references.filter(reference=>reference.classification==='unsupported-field-or-time').map(reference=>({scope:reference.scope,id:reference.id})),disclaimerScopes:output.disclaimerScopes})),newSummary:report.newSummary,normalMock:report.normalMock,providerCalls:0}));
