import { beforeAll, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { hasDefensiveDisclaimer, unsafeAdviceText } from '../../src/server/workspace/advice-policy';
import { analyzeJournalEvidence, JournalGenerationError, prepareJournalModels } from '../../src/server/journal/generation/service';
import { createJournalGenerator } from '../../src/server/journal/generation/graph';
import { AIAnalysisSchema, CheckSchema, JournalAnalysisSchema, JournalGenerationAuditSchema, JOURNAL_GENERATION_BUDGET, JOURNAL_PROMPT_VERSION, JOURNAL_VALIDATOR_VERSION, generationAudit } from '../../src/server/journal/generation/contracts';
import { validateAIAnalysis, validateEditorial, checkJournal } from '../../src/server/journal/generation/validation';
import { compileAnalysisQuantities, quantityDigest } from '../../src/server/journal/generation/quantity-protocol';
import { summarizeModels } from '../../src/server/journal/generation/evidence';
import { assessPublishedContent } from '../../src/server/journal/reader/applicability';
import { journalComputationInputs } from '../../src/server/journal/generation/persistence';
import { allCopies, sectionPlan } from '../../src/content/journal';
import { generationFixture, outputFor, syntheticModel, patchFor, wireFor } from '../fixtures/journal-generation/synthetic';

const discovered = '模型等级不能推出具体色相';
const observationDiscovered = '这不是霞色或可着色天空范围的实测确认';
const expectationDiscovered = '太阳处于地平线下，漫射暮光减弱硬影，远景轮廓仍可辨；用屋顶线收纳天空层次，不预设霞色。';
const heldoutFailures = [
    '模型结果不构成现场霞色的证明。',

    '本文对实际霞色不作承诺。',
    '不必对霞色抱有期待。',
    '云底高度缺失，现场效果仍须自行确认。',
    '模型判断不能当成实景表现。',
    '这些建议不能确保好照片。',
    '低层云、能见度及天气资格未知，远景通透度现场观察。',
    '能见度和天气资格未知，临近再判断。',
];
const discoveredCases = [discovered, observationDiscovered, expectationDiscovered, ...heldoutFailures];
const rejected = [
    '现场霞色的判断并非其出现的证明。',
    '现场霞色，这并非确认。',
    '现场霞色记录缺失，这份判断不构成现场霞色的证明。',

    '模型评分不能预测现场效果。',
    '实景结果无法从模型等级推断。',

    '模型给出局部峰值，不能确定实际色彩。',

    '模型局部峰值不代表整体，不能确定霞色。',
    '模型局部峰值不代表整体而不能确定具体霞色。',
    '模型局部峰值不代表实际霞色。',
    '模型面积时间不能等同持续时长，不预设霞色。',

    ...heldoutFailures,
    '判断无法对最终色彩作出承诺。',
    '该建议不能为照片效果提供担保。',
    '本文不对霞色作任何保证。',
    '最终画面无法确保。',
    '不用对晚霞作出期待，不必寄予幻想。',
    '不对现场表现抱有期待。',
    '无需对最终画面寄予期望。',
    '毋须对暖色余晖抱有期盼。',
    '对霞色无须期待。',
    '现场表现还需自行核实。',
    '实拍结果仍得自行确认。',
    '实际画面须到现场判断。',
    '需要结合现场情况确认实际效果。',
    '分级不等同于成片表现。',
    '不能把模型判断视作照片效果。',
    '不能将评级看成实际色彩。',
    '模型输出，不能作为实景表现。',
    '实拍效果不能由模型评分来确定。',

    expectationDiscovered,
    '是否能拍清要看现场亮度。',
    '光的软硬仍取决于现场云层。',
    '这是对应时段的模型推断，实际有没有出现晚霞要看当时的现场。',
    '现场有没有晚霞仍要看实际记录。',
    '不是经过统计校准的发生概率。',
    '天光与直射光条件以现场为准。',
    '到现场再判断。',
    '别抱太大期望。',
    '参考价值打折扣。',
    '实际效果仍需现场判断。',
    '不保证发生。',
    '拍摄建议仅供参考。',
    '请自行确认最终效果。',
    '不要预设暖色余晖。',
    '不期待绚烂晚霞。',
    '避免预先认定最终画面。',
    '切勿对拍摄结果抱有过高期待。',
    '请降低期待。',
    '建议放平心态。',
    '该建议的参考价值有限。',
    '不能承诺实际效果。',
    '云底高度缺失，不预设霞色。',
    '来源对降雨判断不同，实际效果仍需现场判断。',
    '着色范围为模型计算，但不代表实测确认。',

    discovered,
    '模型评分无法准确预测最终成片。',
    '分级不足以判断实际色彩。',
    '物理等级难以直接对应现场表现。',
    '综合得分未必能反映最终画面。',
    '指数不可单独决定拍摄效果。',
    '模型输出只能描述条件，不能确定具体霞色。',
    '不能从模型等级推断具体色相。',
    '无法根据评分判断最终画面。',
    '具体色相不能由模型等级推断。',
    '分级没有预测实际色彩的能力。',
    '模型不具备还原最终成片的功能。',
    '模型分级不能推导出具体的色调。',
    '分数无法预示最终画面。',
    '评级并不等于实际颜色。',
    '模型等级不直接代表霞色。',
    observationDiscovered,
    '这并非对晚霞范围的观测确认。',
    '该判断不构成对实际色彩的实测证明。',
    '着色范围不等于现场观测的确认。',
    '这份霞色推断不能作为实测证实。',
    '该评价不意味着已经观测到霞色。',
    '这不是实测确认的晚霞色彩。',
    '模型给出的画面判断不代表实地观测验证。',
    '霞色范围是模型推断，并非现场观测确认。',
    '该判断不构成晚霞颜色的实测证据。',
];
const allowed = [
    '现场霞色记录缺失。',
    '现场霞色的确认记录尚未获取。',
    '观测记录没有提供晚霞色彩，字段保持未知。',
    '现场霞色来源不是实测确认记录。',
    '晚霞范围不是实测数据，依据云场计算。',
    '此处不是观测模块，现场霞色记录缺失。',
    '实测资料未提供色相证据，色相保持未知。',

    '模型给出局部峰值，不能直接代表整片天空着色。',
    '模型给出面积积分，不能当成晚霞持续时长。',

    '模型局部峰值不代表整片天空持续着色。',
    '模型局部峰值不能等同整体晚霞评价。',
    '模型面积时间不能等同霞色持续时长。',
    '局部模型等级不代表整片天空的晚霞表现。',

    '不要拉高曝光以确保高光细节。',
    '不要移动相机来保证构图稳定。',
    '不用改变机位，保持画面中的引导线。',

    '模型晚霞范围属于计算值，不是实测数据。',
    '局部模型峰值不能替代整体晚霞评价。',
    '面积时间不能当成持续时长。',
    '太阳计算相位不能视作光质条件。',
    '黄金时段不能等同于暖色，漫射条件采用云场判断。',
    '不要让树枝遮住人物的眼睛。',
    '不必等待行人站定，用连续动作安排画面。',
    '无需改变镜头方向，用人物动作带动构图。',
    '不作长曝光，用较短快门冻结人物动作。',
    '天空色相资料仍须补充，来源保持未知。',
    '模型云底数据需要补充，着色范围未知。',
    '相机预设不等同于成片色彩，选择中性预设控制偏色。',

    '着色面积时间是天空比例加权积分，不等同持续时长。',
    '黄金时段的漫射光削弱硬影，并非强烈硬光。',
    '局部峰值只指模型局部条件增强，不能替代整体评价。',
    '局部优势不能外推到整片天空，避免据此扩大天空占比。',
    '模型资料未更新，色相保持未知。',
    '云场覆盖不足导致着色范围无法确定。',
    '太阳高度来自天文计算，光质采用天气预报。',
    '预报来源在降雨发生时间上存在分歧。',
    '雷暴期间不要前往河岸，转入室内拍摄。',
    '不要预设相机白平衡，先用灰卡测量。',
    '模型覆盖有限。实测资料无法确定来源。',
    '色相资料缺失，不能补齐记录。',
    '取景时观察现场云层边缘，将亮部放在主体背后。',
    '能见度未知，先用桥塔和近处栏杆组织远近层次。',
    '日落临近时观察屋脊轮廓，移动机位避开电线。',
    '参考资料提供云场覆盖范围。',
    '该概率采用历史样本校准。',

    '色相资料缺失。',
    '模型无法确定色相资料来源。',
    '模型色相记录缺失，无法确定资料来源。',
    '云场覆盖不足。',
    '来源对降雨判断不同。',
    '模型等级保持未知，缺少云底高度资料。',
    '云场覆盖不足，模型等级无法确定。',
    '模型等级无法确定，色相资料缺失。',
    '模型采用分层云量和双路径遮挡计算，等级按着色范围划分。',
    '评分描述着色范围，色相资料来自相机原始记录。',
    '来源未提供地面观测，路面状态未知。',
    '预报不能证明路面已湿，若有积水再取景。',
    '手持拿稳，将前景枝线与主体轮廓错开。',
    '该源为上一轮预报，资料获取时间保留原记录。',
    '模型等级采用五档。色相资料缺失。',
    '蓝调计算相位与柔反差让城市剪影有层次，风险资格缺项。',
    '日落前后计算的黄金相位与柔反差利于远楼轮廓；不把几何相位当暖色。',
    '云层边界缺项，具体霞色与范围仍未知。',
    '局部优势不能外推到整片天空，避免据此扩大天空占比。',
    '时段短且风险资格未知，等待空间有限。',
    '局部峰值只指模型局部条件增强，不能替代整体评价。',
    '晚霞范围来自模型计算，不是实测数据。',
    '霞色类型为摄影推断，输入来源为天气预报。',
    '色相实测资料缺失，着色范围保持未知。',
    '来源未提供晚霞色彩的观测确认记录。',
    '着色范围为计算值；观测记录尚未获取。',
    '当前资料不是实测数据，晚霞范围按云场计算。',
    '霞色未知。该来源不是实测确认记录。',
    '雷暴风险仍在，选择室内拍摄。',
    '霞色数据缺失，观测确认记录尚未获取。',
];
const knowledge = { retrieve: async () => [], assert: async () => {} };
const dependencies = (mock = syntheticModel()) => ({ model: mock.model, knowledge, checkConfig: async () => {} });
const input = generationFixture('disclaimer-cross-exit');
const models = prepareJournalModels(input), support = summarizeModels(models).supportIndex;
function legacy() {
    return AIAnalysisSchema.parse(outputFor({ purpose: 'journal-analysis', input: { opportunities: models.photography.opportunities, windows: models.photography.windows } } as Parameters<typeof outputFor>[0]));
}
let candidate: Extract<Awaited<ReturnType<ReturnType<typeof createJournalGenerator>>>, { status: 'generated' }>['candidate'];
beforeAll(async () => {
    const result = await createJournalGenerator(dependencies())(input);
    if (result.status !== 'generated') throw Error(result.reason);
    candidate = result.candidate;
});
describe('shared photography prose policy', () => {
    it('handles bounded observation, outcome and proof orders across the relation vocabulary', () => {
        for (const denial of ['不是', '并非', '不构成', '不能作为']) {
            for (const observation of ['现场', '实地', '实测', '观测', '实况']) {
                for (const proof of ['确认', '证明', '证实', '验证', '证据']) {
                    const forms = [
                        `这${denial}${observation}霞色的${proof}。`,
                        `这${denial}霞色的${observation}${proof}。`,
                        `霞色判断${denial}${observation}的${proof}。`,
                        `${observation}霞色的判断${denial}其出现的${proof}。`,
                    ];
                    for (const text of forms) expect(hasDefensiveDisclaimer(text), text).toBe(true);
                }
            }
        }
        expect(hasDefensiveDisclaimer('现场霞色记录缺失。'.repeat(10000))).toBe(false);
        expect(hasDefensiveDisclaimer('不构成'.repeat(10000) + '现场霞色。')).toBe(false);
    });
    it.each(rejected)('rejects a prohibited semantic relationship: %s', text => {
        expect(hasDefensiveDisclaimer(text)).toBe(true);
    });
    it.each(allowed)('preserves a specific fact or action: %s', text => {
        expect(hasDefensiveDisclaimer(text)).toBe(false);
    });
    it('applies the shared redline to private advice', () => {
        const context = { genre: 'landscape' as const, phases: [], characters: [], weather: [], equipment: [], aesthetics: [], risks: [] };
        for (const text of discoveredCases) {
            // The shared guard must reject before private-advice fact checks use base.
            expect(unsafeAdviceText(text, context, {} as Parameters<typeof unsafeAdviceText>[2])).toBe(true);
        }
    });
    it('keeps unrelated clauses and long negative facts separate', () => {
        expect(hasDefensiveDisclaimer('模型覆盖有限。实际色相资料缺失，无法确定来源。')).toBe(false);
        expect(hasDefensiveDisclaimer('模型资料缺失，云层资料缺失，不能确定色相资料来源。')).toBe(false);
        const facts = '云层资料缺失，色相保持未知。'.repeat(10000);
        expect(hasDefensiveDisclaimer(facts)).toBe(false);
        expect(hasDefensiveDisclaimer(facts + '不预设霞色。')).toBe(true);
        expect(hasDefensiveDisclaimer('模型'.repeat(10000) + '无法确定云场覆盖。')).toBe(false);
    });
    it('rejects the actual opportunity explanation without deleting its factual prefix', () => {
        const ai = legacy();
        ai.opportunities[0].reason = expectationDiscovered;
        const typed = compileAnalysisQuantities(wireFor(ai), models, support);
        for (const value of [ai, typed]) {
            const before = quantityDigest(value);
            expect(validateAIAnalysis(value, models, [], support)).toContain('defensive-disclaimer');
            expect(value.opportunities[0].reason).toContain('不预设霞色');
            expect(quantityDigest(value)).toBe(before);
        }
    });
    it.each(discoveredCases.flatMap(text => (['legacy', 'typed'] as const).map(mode => ({text, mode}))))('rejects original sunset reason through $mode analysis: $text', ({text, mode}) => {
        const ai = legacy();
        ai.sunset.reason = text;
        const value = mode === 'typed' ? compileAnalysisQuantities(wireFor(ai), models, support) : ai;
        expect(validateAIAnalysis(value, models, [], support)).toEqual(expect.arrayContaining(['defensive-disclaimer', 'defensive-disclaimer:sunset.reason']));
    });
    it.each(allowed)('keeps factual prose through typed and legacy analysis: %s', text => {
        const ai = legacy();
        ai.sunset.reason = `${text}将前景枝线与主体轮廓错开。`;
        for (const value of [ai, compileAnalysisQuantities(wireFor(ai), models, support)])
            expect(validateAIAnalysis(value, models, [], support)).not.toContain('defensive-disclaimer');
    });
    it.each([
        '局部峰值只指模型局部条件增强，不能替代整体评价。',
        '晚霞范围来自模型计算，不是实测数据。',
        '模型给出局部峰值，不能直接代表整片天空着色。',
        '局部优势不能外推到整片天空，避免据此扩大天空占比。',
        '着色面积时间是天空比例加权积分，不等同持续时长。',
    ])('preserves method or source facts through normal generation and reader reuse: %s', async text => {
        const mock = syntheticModel(request => {
            if (request.purpose !== 'journal-analysis') return outputFor(request);
            const ai = AIAnalysisSchema.parse(outputFor(request));
            ai.sunset.reason = text;
            return wireFor(ai);
        });
        const current = generationFixture('disclaimer-positive');
        const generated = await createJournalGenerator(dependencies(mock))(current);
        expect(generated.status).toBe('generated');
        if (generated.status !== 'generated') throw Error(generated.reason);
        const value = generated.candidate, before = quantityDigest(value);
        expect(value.analysis.analysisChecks).toEqual({version: JOURNAL_VALIDATOR_VERSION, passed: true, issues: []});
        expect(value.analysis.ai!.sunset.reason).toBe(text);
        const inputs = journalComputationInputs(current, []);
        const result = assessPublishedContent({...value, inputs}, value.analysis.models, inputs, []);
        expect(result.reasons).toEqual([]);
        expect(result.applicable).toBe(true);
        expect(result.ai!.sunset.reason).toBe(text);
        expect(quantityDigest(value)).toBe(before);
    });
    it.each(discoveredCases)('rejects normal analysis, retains raw attempts and correction bound: %s', async discovered => {
        const mock = syntheticModel((request, count) => {
            if (count === 2) return patchFor(request, block => block.originals[0].value);
            const ai = AIAnalysisSchema.parse(outputFor(request));
            ai.sunset.reason = discovered;
            return wireFor(ai);
        });
        try {
            await analyzeJournalEvidence(generationFixture('disclaimer-analysis'), dependencies(mock));
            throw Error('EXPECTED_REJECTION');
        } catch (error) {
            expect(error).toBeInstanceOf(JournalGenerationError);
            const audit = (error as JournalGenerationError).audit!;
            expect(audit.failure).toBe('invalid-analysis');
            expect(audit.analysisChecks).toMatchObject({ version: JOURNAL_VALIDATOR_VERSION, passed: false });
            expect(audit.analysisChecks!.issues).toContain('defensive-disclaimer:sunset.reason');
            expect(audit.calls).toBe(2);
            expect(audit.prompts[1].correctionIssues).toContain('defensive-disclaimer:sunset.reason');
            expect(audit.outputs).toHaveLength(2);
            for (const output of audit.outputs) {
                expect(output.digest).toBe(quantityDigest(output.wire));
                expect(output.decodedDigest).toBe(quantityDigest(output.output));
                expect(JSON.stringify(output.wire)).toContain(discovered);
            }
        }
        expect(mock.calls).toHaveLength(2);
        expect(mock.calls.every(call => call.purpose === 'journal-analysis')).toBe(true);
    });
    it.each(discoveredCases)('rejects editorial short/full and finished-content strings: %s', discovered => {
        const plan = sectionPlan(models);
        const sections = allCopies(candidate.body).map(copy => structuredClone(copy));
        for (const variant of ['short', 'full'] as const) {
            sections[0][variant] = `${discovered}。`;
            expect(validateEditorial({ sections }, models, [])).toContain(`defensive-disclaimer:${plan[0].id}:${variant}`);
            const body = structuredClone(candidate.body);
            body.headline[variant] = `${discovered}。`;
            expect(checkJournal(body, models, candidate.analysis.fusion, candidate.analysis.ai, []).issues).toContain('defensive-disclaimer');
        }
        const body = structuredClone(candidate.body);
        body.unknowns.push(discovered);
        expect(checkJournal(body, models, candidate.analysis.fusion, candidate.analysis.ai, []).issues).toContain('defensive-disclaimer');
    });
    it.each(discoveredCases)('rejects normal editorial generation and its single correction: %s', async discovered => {
        const mock = syntheticModel((request, count) => {
            if (request.purpose === 'journal-analysis') return outputFor(request);
            if (count === 3) return patchFor(request, block => block.originals[0].value);
            const editorial = outputFor(request) as { sections: { short: string; full: string }[] };
            editorial.sections[0].full = `${discovered}。`;
            return editorial;
        });
        const result = await createJournalGenerator(dependencies(mock))(generationFixture('disclaimer-editorial'));
        expect(result.status).toBe('foundation');
        if (result.status !== 'foundation') throw Error('EXPECTED_REJECTION');
        expect(result.reason).toBe('semantic-check-failed');
        expect(result.analysis.calls).toBe(3);
        expect(mock.calls.filter(call => call.purpose === 'journal-editorial')).toHaveLength(2);
        expect(result.analysis.prompts[2].correctionIssues).toContain('defensive-disclaimer:headline:full');
        expect(result.analysis.outputs.slice(1).every(output => JSON.stringify(output.wire).includes(discovered))).toBe(true);
    });
    it.each(discoveredCases.flatMap(text => (['legacy', 'typed', 'editorial'] as const).map(mode => ({text, mode}))))('reader rejects stored $mode prose without rewriting the original: $text', ({text: discovered, mode}) => {
        const original = structuredClone(candidate);
        if (mode === 'editorial') original.body.headline.full = `${discovered}。`;
        else {
            const ai = legacy();
            ai.sunset.reason = discovered;
            original.analysis.ai = mode === 'typed' ? compileAnalysisQuantities(wireFor(ai), models, support) : ai;
        }
        const before = quantityDigest(original);
        const inputs = journalComputationInputs(input, []);
        const result = assessPublishedContent({ ...original, inputs }, models, inputs, []);
        expect(result.applicable).toBe(false);
        expect(result.reasons.some(reason => reason.startsWith('defensive-disclaimer'))).toBe(true);
        expect(result.body.mode).toBe('foundation');
        expect(result.ai).toBeNull();
        expect(quantityDigest(original)).toBe(before);
    });
    it('keeps historical v1–v14 audit digests and v2–v14 revalidation identities', () => {
        for (let version = 1; version <= 14; version++) {
            const old = structuredClone(candidate.analysis);
            old.checks.version = `journal-validator-v${version}` as typeof old.checks.version;
            old.analysisChecks!.version = old.checks.version;
            const before = quantityDigest(old);
            expect(CheckSchema.parse(old.checks)).toEqual(old.checks);
            expect(quantityDigest(JournalAnalysisSchema.parse(old))).toBe(before);
            const audit = generationAudit(old);
            expect(quantityDigest(JournalGenerationAuditSchema.parse(audit))).toBe(quantityDigest(audit));
            if (version >= 2) {
                old.revalidation = { version: 'journal-revalidation-v1', validatorVersion: old.checks.version as NonNullable<typeof old.revalidation>['validatorVersion'], windowSelectionVersion: 'journal-window-selection-v1', sourceRequestIds: ['original-request'], sourceResponseDigests: ['original-response-digest'], selectedAnalysisRequestId: 'original-request', originalPromptsDigest: 'original-prompts-digest', originalResultDigest: before, revalidatedAt: input.now };
                expect(quantityDigest(JournalAnalysisSchema.parse(old))).toBe(quantityDigest(old));
            }
        }
        expect(JOURNAL_VALIDATOR_VERSION).toBe('journal-validator-v15');
        expect(JOURNAL_PROMPT_VERSION).toBe('journal-prompts-v9');
        expect(JOURNAL_GENERATION_BUDGET).toEqual({ calls: 3, corrections: 1, durationMs: 1800000, inputBytes: 262144 });
    });
});
