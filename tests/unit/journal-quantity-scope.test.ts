import {beforeAll, describe, expect, it, vi} from 'vitest';
vi.mock('server-only',()=>({}));
import {prepareJournalModels} from '../../src/server/journal/generation/service';
import {AIAnalysisSchema, type ModelArtifact} from '../../src/server/journal/generation/contracts';
import {analysisReasonIssues, validateAIAnalysis} from '../../src/server/journal/generation/validation';
import {generationFixture, outputFor} from '../fixtures/journal-generation/synthetic';

const overlap=(a:{start:string;end:string},b:{start:string;end:string})=>Date.parse(a.start)<Date.parse(b.end)&&Date.parse(a.end)>Date.parse(b.start);
let models:ModelArtifact;
beforeAll(()=>{
    models=prepareJournalModels(generationFixture('quantity-reference-scope'));
    models.sunset.overall.level=3;
    models.sunset.overall.activeMinutes=80;
    models.sunset.overall.colouredAreaMinutes=69.88326076821345;
    // Explicit synthetic aggregate values isolate the reference contract.
    models.sunset.peak={frameId:'synthetic-peak',at:models.sunset.evaluationRanges[0].start,score:.3,level:3,frameScore:.3,azimuthRange:[60,90],elevationRange:[50,90],pressureHpa:250};
});
function analysis() {
    return AIAnalysisSchema.parse(outputFor({purpose:'journal-analysis',input:{opportunities:models.photography.opportunities,windows:models.photography.windows}} as Parameters<typeof outputFor>[0]));
}
function sunsetWindow() {
    return models.photography.windows.find(window=>models.sunset.evaluationRanges.some(range=>overlap(range,window.range)))!;
}
const numericFailure=(issues:string[])=>issues.includes('analysis-unsupported-number');

describe('explicit sunset facts retain global metric scope',()=>{
    it('allows true overall/peak values in an overlapping window only with its explicit sunset reference',()=>{
        const window=sunsetWindow();
        const duration=(Date.parse(window.range.end)-Date.parse(window.range.start))/60000;
        const reason=`窗口约${Math.round(duration)}分钟；晚霞整体与峰值均为3档。`;
        for (const factIds of [[window.id,'sunset'],[window.id],[window.id,'day','solar'],[window.id,'unknown']]) {
            const ai=analysis(), tradeoff=ai.tradeoffs.find(item=>item.windowId===window.id)!;
            Object.assign(tradeoff,{factIds,reason});
            expect(numericFailure(validateAIAnalysis(ai,models,[],{})),JSON.stringify(factIds)).toBe(!factIds.includes('sunset'));
        }
    });
    it('includes an explicitly cited factor fact while retaining the original full analysis signature',()=>{
        const window=sunsetWindow(), ai=analysis(), proposal=ai.opportunities.find(item=>item.id===window.opportunityId)!;
        proposal.reason='晚霞整体与峰值均为3档，整理前后景关系。';
        proposal.factIds=[proposal.id];
        proposal.factors=[{kind:'sunset-extent',effect:'neutral',factIds:['sunset']}];
        expect(numericFailure(validateAIAnalysis(ai,models,[],{}))).toBe(false);
        proposal.factors[0].factIds=['day'];
        expect(numericFailure(validateAIAnalysis(ai,models,[],{}))).toBe(true);
    });
    it('rejects nonoverlapping sunset references and locally qualified global claims',()=>{
        const outside=models.photography.windows.find(window=>!models.sunset.evaluationRanges.some(range=>overlap(range,window.range)))!;
        expect(outside).toBeDefined();
        const ai=analysis(), tradeoff=ai.tradeoffs.find(item=>item.windowId===outside.id)!;
        Object.assign(tradeoff,{factIds:[outside.id,'sunset'],reason:'晚霞整体等级3级，整理前后景关系。'});
        const issues=validateAIAnalysis(ai,models,[],{});
        expect(issues).toContain(`tradeoff-fact-reference:${outside.id}/sunset`);
        expect(numericFailure(issues)).toBe(true);
        const window=sunsetWindow();
        for (const qualifier of ['本窗','本窗口','本时段','当前窗口','该时段','此窗','这个时段']) {
            expect(numericFailure(analysisReasonIssues(`${qualifier}整体与峰值均为3级`,models,window.opportunityId,[window.range],['sunset']))).toBe(true);
        }
    });
    it('checks every shared value and preserves explicit respective mapping',()=>{
        const different=structuredClone(models);
        different.sunset.peak!.level=4;
        expect(numericFailure(analysisReasonIssues('整体与峰值均为3级，保留层次。',different,null))).toBe(true);
        expect(numericFailure(analysisReasonIssues('整体、峰值分别为3、4级，保留层次。',different,null))).toBe(false);
        expect(numericFailure(analysisReasonIssues('峰值与整体分别为3级和4级，保留层次。',different,null))).toBe(true);
        expect(numericFailure(analysisReasonIssues('整体与峰值均不足5级，保留层次。',different,null))).toBe(false);
        expect(numericFailure(analysisReasonIssues('整体与峰值均不足4级，保留层次。',different,null))).toBe(true);
    });
    it('supports actual active duration and area-time in their own dimensions',()=>{
        for (const text of ['约80分钟满足着色条件。','着色持续时间恰好80分钟。','着色持续时间不足81分钟。','着色面积时间积约70天空比例×分钟。'])
            expect(numericFailure(analysisReasonIssues(text,models,null)),text).toBe(false);
        for (const text of ['约70分钟满足着色条件。','着色持续时间不足80分钟。','着色面积时间积约70分钟。','着色持续时间约80天空比例×分钟。','窗口约80分钟。'])
            expect(numericFailure(analysisReasonIssues(text,models,null)),text).toBe(true);
        const window=sunsetWindow();
        expect(numericFailure(analysisReasonIssues('约80分钟满足着色条件。',models,window.opportunityId,[window.range],['sunset']))).toBe(true);
        const unknown=structuredClone(models);
        unknown.sunset.evaluationRanges=[];
        expect(numericFailure(analysisReasonIssues('约80分钟满足着色条件。',unknown,null))).toBe(true);
    });
    it('does not grant unrelated weather values or peak geometry to a window',()=>{
        const window=sunsetWindow();
        for (const text of ['风速999米每秒。','能见度80公里。',`方位${models.sunset.peak!.azimuthRange[0]}度。`])
            expect(numericFailure(analysisReasonIssues(text,models,window.opportunityId,[window.range],['sunset'])),text).toBe(true);
        expect(numericFailure(analysisReasonIssues(`方位${models.sunset.peak!.azimuthRange[0]}度；压力${models.sunset.peak!.pressureHpa}百帕。`,models,null))).toBe(false);
    });
    it('continues rejecting wrong window/light references independently of valid quantities',()=>{
        const window=sunsetWindow(), other=models.photography.windows.find(item=>item.opportunityId!==window.opportunityId)!;
        const wrongLight=models.photography.components.findIndex(component=>!overlap(component.range,window.range));
        const ai=analysis(), tradeoff=ai.tradeoffs.find(item=>item.windowId===window.id)!;
        Object.assign(tradeoff,{factIds:[window.id,'sunset',other.id,`light:${wrongLight}`],reason:'晚霞整体模型为3级，整理前后景关系。'});
        const issues=validateAIAnalysis(ai,models,[],{});
        expect(numericFailure(issues)).toBe(false);
        expect(issues).toContain(`tradeoff-fact-reference:${window.id}/${other.id}`);
        expect(issues).toContain(`tradeoff-fact-reference:${window.id}/light:${wrongLight}`);
    });
});
