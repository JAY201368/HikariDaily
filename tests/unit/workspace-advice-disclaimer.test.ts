import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { hasDefensiveDisclaimer, unsafeAdviceText } from '../../src/server/workspace/advice-policy';
import { allCopies, renderJournalCopy } from '../../src/content/journal';
import { prepareFoundationCheck } from '../../src/server/journal/runtime/preparation';
import { createFoundation } from '../../src/content/journal';
import { editorialReply, fixtureEdition, generationFixture, syntheticModel } from '../fixtures/journal-generation/synthetic';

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
    it('keeps foundation and deterministic fallback copy free of defensive disclaimers', async () => {
        const input = generationFixture();
        const {analysis} = prepareFoundationCheck(input);
        const foundation = createFoundation(analysis.models, analysis.fusion);
        const fake = syntheticModel(request => {
            if (!request.allowedWriteKeys.some(key => key === 'portrait:film')) return;
            const draft = editorialReply(request);
            draft['portrait:film'].short = '';
            return draft;
        });
        const v2 = await fixtureEdition(input, fake.model);
        expect(v2.audit.fallbackSectionIds).toEqual(['portrait:film']);
        for (const copy of allCopies(foundation)) for (const variant of ['short', 'full'] as const)
            expect(hasDefensiveDisclaimer(renderJournalCopy(foundation, copy, variant))).toBe(false);
        const fallback = allCopies(v2.body).find(copy => copy.id === 'portrait:film')!;
        for (const variant of ['short', 'full'] as const)
            expect(hasDefensiveDisclaimer(renderJournalCopy(v2.body, fallback, variant))).toBe(false);
    });

    it('preserves a concrete cautious sentence after V2 review', async () => {
        const mock = syntheticModel(request => {
            if (!request.allowedWriteKeys.some(key => key === 'light')) return;
            const draft = editorialReply(request);
            draft.light.full = '到场后先看主体是否有硬影，调整人物朝向和背景亮度。';
            return draft;
        });
        expect((await fixtureEdition(generationFixture(), mock.model)).body.light.full)
            .toBe('到场后先看主体是否有硬影，调整人物朝向和背景亮度。');
    });
});
