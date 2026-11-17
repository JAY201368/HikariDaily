import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { createJournalGenerator } from '../../src/server/journal/generation/graph';
import { analyzeJournalEvidence, prepareJournalModels, JournalGenerationError } from '../../src/server/journal/generation/service';
import { AIAnalysisSchema, JournalAnalysisSchema, JournalGenerationAuditSchema, JOURNAL_PROMPT_VERSION, JOURNAL_VALIDATOR_VERSION, generationAudit } from '../../src/server/journal/generation/contracts';
import { summarizeModels, evidenceGroupApplies } from '../../src/server/journal/generation/evidence';
import { decodePromptAliases } from '../../src/server/journal/generation/aliases';
import { analysisReasonIssues, validateAIAnalysis } from '../../src/server/journal/generation/validation';
import { componentQuantities } from '../../src/server/journal/generation/quantities';
import { generationFixture, syntheticModel, outputFor } from '../fixtures/journal-generation/synthetic';
import { compileAnalysisQuantities } from '../../src/server/journal/generation/quantity-protocol';
import { AIAnalysisWireSchema } from '../../src/server/journal/generation/contracts';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const dependencies = (mock = syntheticModel()) => ({model: mock.model, checkConfig: async () => {}, knowledge: {retrieve: async () => [], assert: async () => {}}});
function spatialFixture(id: string) {
    const input = generationFixture(id);
    input.evidence.series.find(series => series.field === 'visibility')!.samples.forEach(sample => sample.value = 24134.87522);
    const radiation = input.evidence.series.find(series => series.field === 'shortwaveRadiation')!;
    const later = structuredClone(radiation);
    later.id += ':later'; later.samples = later.samples.slice(12); radiation.samples = radiation.samples.slice(0,12);
    input.evidence.series.push(later);
    const unused = structuredClone(input.evidence.series.find(series => series.field === 'humidity')!);
    Object.assign(unused, {id: 'synthetic:unused-infrared', field: 'nearInfraredBeamFlux', unit: 'W/m2', rawUnit: 'W/m2'});
    input.evidence.series.push(unused);
    const local = [...input.evidence.series];
    for (let i=1;i<=2;i++) {
        const point = {id:`remote:${i}`, latitude:input.evidence.target.latitude+i, longitude:input.evidence.target.longitude};
        input.evidence.samplingPlan.points.push(point);
        for (const original of local) {
            const series = structuredClone(original);
            series.id += `:remote:${i}`; series.pointId = point.id; series.grid.requested = point; series.grid.responseReference = point;
            if (series.field === 'visibility') series.samples.forEach(sample => sample.value = 98765);
            input.evidence.series.push(series);
        }
    }
    return input;
}
function analysisFor(models: ReturnType<typeof prepareJournalModels>) {
    return AIAnalysisSchema.parse(outputFor({purpose:'journal-analysis',input:{opportunities:models.photography.opportunities,windows:models.photography.windows}} as Parameters<typeof outputFor>[0]));
}

describe('complete spatial support groups', () => {
    it('preserves every series, native interval and local sample while separating remote and physical support', () => {
        const models = prepareJournalModels(spatialFixture('spatial-summary'));
        const summary = summarizeModels(models), again = summarizeModels(models);
        expect(summary).toEqual(again);
        expect(summary.input.version).toBe('journal-evidence-summary-v2');
        expect(Object.values(summary.supportIndex).flat().sort()).toEqual(models.evidence.series.map(series => series.id).sort());
        for (const row of summary.input.weather) {
            const underlying = summary.supportIndex[row.id].map(id => models.evidence.series.find(series => series.id === id)!);
            expect(row.pointCount).toBe(new Set(underlying.map(series => series.pointId)).size);
            expect(underlying.every(series => models.sunset.evidenceIds.includes(series.id) === row.physicalSupport)).toBe(true);
            if (row.scope === 'observer') {
                expect(underlying).toHaveLength(1);
                expect(underlying[0].pointId).toBe('local');
                expect(row.samples).toEqual(underlying[0].samples.map(sample => sample.value));
            } else {
                expect(underlying.every(series => series.pointId !== 'local')).toBe(true);
                expect(new Set(underlying.map(series => JSON.stringify(series.samples.map(sample => [sample.validTime,sample.validRange])))).size).toBe(1);
            }
        }
        expect(summary.input.weather.filter(row => row.scope === 'observer' && row.definition[2] === 'shortwaveRadiation')).toHaveLength(2);
        const physical = summary.input.supportSets[summary.input.physicalSupport.supportSet];
        expect(physical.flatMap(id => summary.supportIndex[id]).sort()).toEqual([...models.sunset.evidenceIds].sort());
    });
    it('executes the normal multi-point graph with only applicable local opportunity groups', async () => {
        const mock = syntheticModel(), result = await createJournalGenerator(dependencies(mock))(spatialFixture('spatial-normal'));
        expect(result.status, result.status === 'foundation' ? JSON.stringify(result.analysis) : '').toBe('generated');
        if (result.status !== 'generated') return;
        expect(mock.calls).toHaveLength(2);
        expect(result.candidate.analysis.promptVersion).toBe(JOURNAL_PROMPT_VERSION);
        expect(result.candidate.analysis.analysisChecks).toEqual({version:JOURNAL_VALIDATOR_VERSION,passed:true,issues:[]});
        const analysis = result.candidate.analysis;
        for (const proposal of analysis.ai!.opportunities) {
            const ranges = analysis.models.photography.windows.filter(window => window.opportunityId === proposal.id).map(window => window.range);
            expect(proposal.evidenceIds.length).toBeGreaterThan(0);
            expect(proposal.evidenceIds.every(id => evidenceGroupApplies(analysis.models,analysis.supportIndex[id],ranges,false))).toBe(true);
        }
        const input = mock.calls[0].input as {summary:{weather:{scope:string}[]}};
        expect(input.summary.weather.some(row => row.scope === 'spatial')).toBe(true);
    });
    it('locates and repairs specific opportunity, window and fact IDs on the second normal model call', async () => {
        let targetOpportunity='', targetWindow='', targetFact='';
        const mock=syntheticModel((request,count)=>{
            if (request.purpose!=='journal-analysis') return outputFor(request);
            const input=request.input as {opportunities:{id:string;windowIds:string[]}[];factIds:string[];correction:{code:string;location:string[];resolved:boolean}[]};
            const output=AIAnalysisSchema.parse(outputFor(request));
            if (count===1) {
                targetOpportunity=input.opportunities[1].id;
                targetWindow=input.opportunities[1].windowIds[0];
                targetFact=input.opportunities[0].windowIds[0];
                output.opportunities.find(item=>item.id===targetOpportunity)!.factIds=[targetFact];
                output.tradeoffs.find(item=>item.windowId===targetWindow)!.factIds=[targetFact];
                output.opportunities.find(item=>item.id===targetOpportunity)!.evidenceIds=['unregistered-opportunity:fnv64:0000000000000000'];
            } else {
                expect(count).toBe(2);
                expect(input.opportunities.some(item=>item.id===targetOpportunity)).toBe(true);
                expect(input.correction).toContainEqual({code:'analysis-fact-scope',location:[targetOpportunity,targetFact],resolved:true});
                expect(input.correction).toContainEqual({code:'tradeoff-fact-reference',location:[targetWindow,targetFact],resolved:true});
                expect(input.correction).toContainEqual({code:'analysis-evidence-reference',location:[targetOpportunity,'unresolved'],resolved:false});
                expect(JSON.stringify(input.correction)).not.toContain('fnv64');
                // Use the correction's actual short IDs to find and repair only
                // the corresponding proposal and window in this full response.
                const proposal=input.correction.find(item=>item.code==='analysis-fact-scope'&&item.location.length)!.location[0];
                output.opportunities.find(item=>item.id===proposal)!.factIds=[proposal];
                const window=input.correction.find(item=>item.code==='tradeoff-fact-reference'&&item.location.length)!.location[0];
                output.tradeoffs.find(item=>item.windowId===window)!.factIds=[window];
            }
            return output;
        });
        const result=await createJournalGenerator(dependencies(mock))(spatialFixture('spatial-alias-correction'));
        expect(result.status).toBe('generated');
        expect(mock.calls).toHaveLength(3);
        if (result.status!=='generated') return;
        expect(result.candidate.analysis.analysisChecks).toEqual({version:JOURNAL_VALIDATOR_VERSION,passed:true,issues:[]});
        expect(result.candidate.analysis.outputs).toHaveLength(3);
        const original=compileAnalysisQuantities(AIAnalysisWireSchema.parse(result.candidate.analysis.outputs[0].output),result.candidate.analysis.models,result.candidate.analysis.supportIndex);
        const semanticOpportunity=result.candidate.analysis.supportIndex[targetOpportunity][0], semanticWindow=result.candidate.analysis.supportIndex[targetWindow][0], semanticFact=result.candidate.analysis.supportIndex[targetFact][0];
        expect(result.candidate.analysis.prompts[1].correctionIssues).toContain(`analysis-fact-scope:${semanticOpportunity}/${semanticFact}`);
        expect(result.candidate.analysis.prompts[1].correctionIssues).toContain(`tradeoff-fact-reference:${semanticWindow}/${semanticFact}`);
        expect(Object.hasOwn(result.candidate.analysis.prompts[0],'correctionIssues')).toBe(false);
        expect(Object.hasOwn(result.candidate.analysis.prompts[2],'correctionIssues')).toBe(false);
        expect((mock.calls[2].input as {correction:unknown[]}).correction).toEqual([]);
        expect(JSON.stringify(mock.calls.map(call=>call.input))).not.toContain('correctionIssues');
        expect(JSON.stringify(result.candidate.body)).not.toContain('correctionIssues');
        expect(original.opportunities.some(item=>item.id.startsWith('opportunity:fnv64:')&&item.evidenceIds.includes('unregistered-opportunity:fnv64:0000000000000000'))).toBe(true);
        // Unknown references are still rejected before correction; the saved
        // raw output and full semantic IDs are not rewritten into prompt aliases.
        expect(validateAIAnalysis(original,result.candidate.analysis.models,[],result.candidate.analysis.supportIndex)).toContain('analysis-evidence-reference');
    });
    it('rejects wrong points, disjoint time, unrelated fields and mixed support membership', () => {
        const models = prepareJournalModels(spatialFixture('spatial-rejections')), summary = summarizeModels(models);
        const baseline = analysisFor(models);
        expect(validateAIAnalysis(baseline,models,[],summary.supportIndex)).toEqual([]);
        const proposal = baseline.opportunities[0];
        const valid = models.evidence.series.find(series => proposal.evidenceIds.includes(series.id))!;
        const remote = models.evidence.series.find(series => series.pointId !== 'local' && series.field === valid.field)!;
        const late = structuredClone(valid); late.id += ':outside';
        late.samples.forEach(sample => {sample.validTime='2026-11-19T00:00:00Z';sample.validRange=null;});
        models.evidence.series.push(late);
        for (const id of [remote.id,late.id,'synthetic:unused-infrared','mixed']) {
            proposal.evidenceIds = [id];
            expect(validateAIAnalysis(baseline,models,[],{...summary.supportIndex,mixed:[valid.id,remote.id]})).toContain(`analysis-evidence-scope:${proposal.id}/${id}`);
        }
    });
    it('keeps old group identities opaque and decodes historical aliases only with their saved mapping', () => {
        const old = {s0:['old-local'],s1:['old-local','old-remote'],o0:['old-opportunity'],e0:['old-local']};
        expect(decodePromptAliases({id:'o0',evidenceIds:['s0','s1','e0']},old)).toEqual({id:'old-opportunity',evidenceIds:['s0','s1','old-local']});
        expect(old).toEqual({s0:['old-local'],s1:['old-local','old-remote'],o0:['old-opportunity'],e0:['old-local']});
    });
    it('does not let a source-wide risk provenance whitelist unrelated fields', () => {
        const input = spatialFixture('risk-field-scope');
        input.evidence.series.filter(series => series.field === 'windSpeed' || series.field === 'windGust').forEach(series => series.samples.forEach(sample => sample.value = 30));
        const models = prepareJournalModels(input), analysis = analysisFor(models);
        expect(models.photography.risks.length).toBeGreaterThan(0);
        analysis.opportunities[0].factIds.push('risk:0');
        analysis.opportunities[0].evidenceIds = ['synthetic:unused-infrared'];
        expect(validateAIAnalysis(analysis,models,[],summarizeModels(models).supportIndex)).toContain(`analysis-evidence-scope:${analysis.opportunities[0].id}/synthetic:unused-infrared`);
    });
});

describe('scoped quantities and analysis diagnostics', () => {
    it('accepts program precision and explicit unit conversion without borrowing another metric, time or point', () => {
        const input = spatialFixture('scoped-numbers'), models = prepareJournalModels(input);
        const opportunity = models.photography.opportunities.find(opportunity => opportunity.goal === 'distant-layers') ?? models.photography.opportunities[0];
        const ranges = models.photography.windows.filter(window => window.opportunityId === opportunity.id).map(window => window.range);
        const component = models.photography.components.find(component => ranges.some(range => Date.parse(range.start)<Date.parse(component.range.end)&&Date.parse(range.end)>Date.parse(component.range.start)))!;
        const check = (text:string) => analysisReasonIssues(text,models,opportunity.id,[component.range]);
        expect(check('能见度约24.1公里，整理主体前后层次。')).toEqual([]);
        expect(check('能见度约24.13公里，整理主体前后层次。')).toEqual([]);
        expect(check('风速7.2公里每小时，采用稳固机位。')).toEqual([]);
        for (const text of ['能见度约24.2公里，整理主体。','能见度24.1米，整理主体。','风速24.1米每秒，采用稳固机位。','能见度约98.8公里，整理主体。','取景价值999，整理主体。'])
            expect(check(text),text).toContain('analysis-unsupported-number');
        const visibility = models.evidence.series.find(series => series.pointId === 'local' && series.field === 'visibility')!;
        const outside = visibility.samples.find(sample => Date.parse(sample.validTime)>Date.parse(component.range.end));
        if (!outside) throw Error('TEST_REQUIRES_LATER_SAMPLE');
        outside.value = 87654;
        expect(check('能见度约87.7公里，整理主体。')).toContain('analysis-unsupported-number');
        expect(check('黄金相位不保证暖光，整理主体。')).toContain('defensive-disclaimer');
        expect(check('路面已经湿润，降低机位。')).toContain('analysis-unobserved-surface');
    });
    it('does not reinterpret longer rain totals as hourly amounts or use a temperature value as wind', () => {
        const models = prepareJournalModels(spatialFixture('quantity-types'));
        const opportunity = models.photography.opportunities[0];
        const range = models.photography.windows.find(window => window.opportunityId === opportunity.id)!.range;
        const precipitation = models.evidence.series.find(series => series.pointId === 'local' && series.field === 'precipitation')!;
        precipitation.temporalSemantics = 'interval-sum';
        precipitation.samples = [{value:12,state:'ok',reasonCode:null,validTime:range.end,validRange:{start:range.start,end:new Date(Date.parse(range.start)+3*3600000).toISOString()}}];
        expect(analysisReasonIssues('小时雨量12毫米，采用室内取景。',models,opportunity.id,[range])).toContain('analysis-unsupported-number');
        expect(analysisReasonIssues('风速12米每秒，采用稳固机位。',models,opportunity.id,[range])).toContain('analysis-unsupported-number');
    });
    it('accepts typed program ratios and spectral metadata and reads digits in radiation units as units', () => {
        const models = prepareJournalModels(generationFixture('typed-program-quantities'));
        const opportunity = models.photography.opportunities.find(opportunity => opportunity.goal === 'hard-light-portrait')!;
        const window = models.photography.windows.find(window => window.opportunityId === opportunity.id)!;
        const range = models.photography.components.find(component => Date.parse(component.range.start)>=Date.parse(window.range.start)&&Date.parse(component.range.end)<=Date.parse(window.range.end))!.range;
        for (const text of ['直射占比约80%，整理人物轮廓。','550纳米AOD为0.10，整理人物轮廓。','总短波辐射500 W/m2，整理人物轮廓。'])
            expect(analysisReasonIssues(text,models,opportunity.id,[range]),text).toEqual([]);
        expect(analysisReasonIssues('直射占比约60%，整理人物轮廓。',models,opportunity.id,[range])).toContain('analysis-unsupported-number');
    });
    it('checks equivalent Arabic and Chinese ratio expressions using the actual same-interval denominator', () => {
        const models=prepareJournalModels(generationFixture('ratio-denominator'));
        const opportunity=models.photography.opportunities.find(item=>item.goal==='hard-light-portrait')!;
        const window=models.photography.windows.find(item=>item.opportunityId===opportunity.id)!;
        const component=models.photography.components.find(item=>Date.parse(item.range.start)>=Date.parse(window.range.start)&&Date.parse(item.range.end)<=Date.parse(window.range.end))!;
        const check=(text:string)=>analysisReasonIssues(text,models,opportunity.id,[component.range]);
        for (const text of ['水平直射约占直散射合量80%，整理轮廓。','直射占比约百分之八十，整理轮廓。','直射比例约八十%，整理轮廓。','风速二米每秒，稳住机位。']) expect(check(text),text).toEqual([]);
        const ratio=componentQuantities(models,component).find(item=>item.origin==='ratio')!;
        expect(ratio.denominator).toEqual({fields:['directRadiationHorizontal','diffuseRadiation'],value:500,unit:'W/m2',range:ratio.range});
        expect(ratio.pointId).toBe('local');
        expect(ratio.nativeStatistic).toBe('preceding-hour-mean');
        for (const text of ['直射占比约六十%，整理轮廓。','直射占比不足八十%，整理轮廓。','直射占比80成，整理轮廓。','直射占比约十八个百分点，整理轮廓。','取景价值九百九十九，整理轮廓。','直射占比超过80%，整理轮廓。','风速十二米每秒，稳住机位。','风速负二米每秒，稳住机位。']) expect(check(text),text).toContain('analysis-unsupported-number');
        models.evidence.series.filter(series=>series.field==='shortwaveRadiation').forEach(series=>series.samples.forEach(sample=>sample.value=800));
        expect(check('直射占比约50%，整理轮廓。')).toContain('analysis-unsupported-number');
        expect(check('直射占比约80%，整理轮廓。')).toEqual([]);
        models.evidence.series.filter(series=>series.field==='shortwaveRadiation').forEach(series=>series.samples.forEach(sample=>sample.value=0));
        expect(check('总短波约0，整理轮廓。')).toEqual([]);
        expect(check('总短波约0使细节受限，整理轮廓。')).toEqual([]);
        expect(check('总短波约0米，整理轮廓。')).toContain('analysis-unsupported-number');
    });
    it('computes window and remaining durations with units, rounding, Chinese numbers and ordered bounds', () => {
        const models=prepareJournalModels(generationFixture('window-duration'));
        const opportunity=models.photography.opportunities[0], window=models.photography.windows.find(item=>item.opportunityId===opportunity.id)!;
        const start=Date.parse(window.range.start);
        window.range={start:window.range.start,end:new Date(start+828812).toISOString()};
        window.status='ongoing';window.remainingRange={start:new Date(start+558812).toISOString(),end:window.range.end};
        const check=(text:string)=>analysisReasonIssues(text,models,opportunity.id,[window.range]);
        for (const text of ['窗口不足14分钟，先整理边缘。','窗口不足十四分钟，先整理边缘。','窗口约十四分钟，先整理边缘。','窗口十四分钟，先整理边缘。','窗口至少13分钟，先整理边缘。','窗口至多十四分钟，先整理边缘。','窗口超过13分钟，先整理边缘。','窗口828.812秒，先整理边缘。','窗口约零点二三小时，先整理边缘。','剩余不足五分钟，先整理边缘。','可用不足五分钟，先整理边缘。','仍有约4.5分钟，先整理边缘。','剩余约4.5分钟，先整理边缘。']) expect(check(text),text).toEqual([]);
        for (const text of ['窗口不足13分钟，先整理边缘。','窗口超过十四分钟，先整理边缘。','窗口至少十四分钟，先整理边缘。','窗口至多十三分钟，先整理边缘。','窗口恰好十四分钟，先整理边缘。','窗口十十分钟，先整理边缘。','窗口14分钟整，先整理边缘。','风速十四分钟，先整理边缘。','窗口风速十四分钟，先整理边缘。','剩余约十四分钟，先整理边缘。','可用十四分钟，先整理边缘。','窗口约4.5分钟，先整理边缘。']) expect(check(text),text).toContain('analysis-unsupported-number');
        window.range.end=new Date(start+112005).toISOString();
        expect(check('两分钟窗口已处晨昏天光，先整理边缘。')).toEqual([]);
        expect(check('仅两分钟且晨昏光线条件有限，先整理边缘。')).toEqual([]);
        for (const text of ['窗口恰好两分钟，先整理边缘。','整两分钟窗口，先整理边缘。','窗口恰好约两分钟，先整理边缘。','窗口精确两分钟，先整理边缘。']) expect(check(text),text).toContain('analysis-unsupported-number');
        window.range.end=new Date(start+1526468).toISOString();
        expect(check('约25分钟晨昏天光，先整理边缘。')).toEqual([]);
        expect(check('窗口约二十五分钟，先整理边缘。')).toEqual([]);
        expect(check('窗口两分钟，先整理边缘。')).toContain('analysis-unsupported-number');
        window.range.end=new Date(start+840000).toISOString();
        for (const text of ['窗口不足十四分钟，先整理边缘。','窗口超过14分钟，先整理边缘。']) expect(check(text),text).toContain('analysis-unsupported-number');
        for (const text of ['窗口至少十四分钟，先整理边缘。','窗口至多14分钟，先整理边缘。']) expect(check(text),text).toEqual([]);
        window.remainingRange=null;
        expect(check('剩余0分钟，先整理边缘。')).toContain('analysis-unsupported-number');
        expect(analysisReasonIssues('窗口不足十四分钟，先整理边缘。',models,'unknown-opportunity',[window.range])).toContain('analysis-unsupported-number');
    });
    it('retains failed analysis separately from passing foundation checks, and omits it when no semantic check ran', async () => {
        const mock = syntheticModel(request => {
            const analysis = AIAnalysisSchema.parse(outputFor(request));
            analysis.opportunities[0].evidenceIds = ['invented'];
            return analysis;
        });
        try { await analyzeJournalEvidence(spatialFixture('failed-analysis-checks'),dependencies(mock)); throw Error('EXPECTED_FAILURE'); }
        catch (error) {
            expect(error).toBeInstanceOf(JournalGenerationError);
            const audit = (error as JournalGenerationError).audit!;
            expect(audit.failure).toBe('invalid-analysis');
            expect(audit.analysisChecks?.passed).toBe(false);
            expect(audit.analysisChecks?.issues).toContain('analysis-evidence-reference');
            expect(audit.checks.passed).toBe(true);
            expect(audit.calls).toBe(2);
            expect(audit.outputs).toHaveLength(2);
        }
        const noModel = await createJournalGenerator(dependencies())({...generationFixture('no-analysis-check'),configVersion:0});
        if (noModel.status !== 'foundation') throw Error('EXPECTED_FOUNDATION');
        expect(Object.hasOwn(noModel.analysis,'analysisChecks')).toBe(false);
    });
    it('reads v1–v4 audits with absent new optional fields without changing their digest', async () => {
        const result = await createJournalGenerator(dependencies())(generationFixture('legacy-digest'));
        if (result.status !== 'generated') throw Error('EXPECTED_GENERATED');
        const {analysisChecks:_checks,...oldAnalysis} = result.candidate.analysis;
        for (const version of ['v1','v2','v3','v4'] as const) {
            const old = {...oldAnalysis,promptVersion:`journal-prompts-${version}`,checks:{version:`journal-validator-${version}`,passed:true,issues:[]}};
            const parsed = JournalAnalysisSchema.parse(old);
            expect(hash(parsed)).toBe(hash(old));
            expect(Object.hasOwn(parsed,'analysisChecks')).toBe(false);
            expect(parsed.prompts.every(prompt=>!Object.hasOwn(prompt,'correctionIssues'))).toBe(true);
            const audit = generationAudit(parsed);
            expect(hash(JournalGenerationAuditSchema.parse(audit))).toBe(hash(audit));
        }
    });
});
