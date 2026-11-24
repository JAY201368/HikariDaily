import { describe, expect, it } from 'vitest';
import {
    cleanReaderProse, contrastLabel, deduplicateTextList, genreDisplayState, humanizeDiagnostic,
    humanizeDiagnostics, isTechnicalDiagnostic, lightCharacterLabel, mergeTimedNotes, qualificationBadge, transparencyLabel,
} from '../../src/components/prototype-frontend/journal-format';
import type { SharedJournalRead } from '../../src/shared/journal-read';

type Body = NonNullable<SharedJournalRead['body']>;
const range = (start: string, end: string) => ({ start: `2026-11-17T${start}:00+08:00`, end: `2026-11-17T${end}:00+08:00` });

describe('journal reader formatting', () => {
    it.each([
        ['天气证据：COVERAGE_INCOMPLETE', '部分时段预报覆盖不完整'],
        ['COVERAGE_INCOMPLETE', '部分时段预报覆盖不完整'],
        ['受光云位置超出高度场空间支持。', '远方受光云层位置超出高空预报覆盖范围。'],
        ['气溶胶光路超出其真实网格支持。', '部分光路超出气溶胶网格覆盖范围。'],
        ['部分光路超出真实空间采样支持。', '部分光路超出空间采样覆盖范围。'],
        ['缺少同源同区间的水平直射与散射辐射配对。', '缺少同来源的直射与散射辐射配对数据。'],
        ['缺少相邻的同源时段，光线变化未知。', '缺少相邻时段同源预报，该段光线变化未知。'],
        ['部分天气来源在本时段达到显著分歧阈值。', '多家天气预报在该时段结论分歧较大。'],
        ['天空资料不足。物理分项3.00，画面价值3.00。', '天空资料不足。'],
    ])('translates %s', (input, expected) => expect(humanizeDiagnostic(input)).toBe(expected));

    it('preserves new diagnostic identities for technical disclosure and deduplicates translations', () => {
        const unknown = '天气证据：NEW_EVIDENCE_REASON';
        expect(humanizeDiagnostics(['  ', 'COVERAGE_INCOMPLETE', '天气证据：COVERAGE_INCOMPLETE', unknown]))
            .toEqual(['部分时段预报覆盖不完整', unknown]);
        expect(isTechnicalDiagnostic(unknown)).toBe(true);
        expect(isTechnicalDiagnostic('云层柔光。')).toBe(false);
        expect(deduplicateTextList([' 云量未知。 ', '云量未知', ''])).toEqual(['云量未知。']);
    });

    it('coalesces translated duplicate notes across touching and overlapping ranges in time order', () => {
        expect(mergeTimedNotes([
            { range: range('07:00', '08:00'), notes: ['COVERAGE_INCOMPLETE'] },
            { range: range('11:00', '12:00'), notes: ['部分时段预报覆盖不完整。', '能见度预报缺失。'] },
            { range: range('06:22', '07:00'), notes: ['天气证据：COVERAGE_INCOMPLETE', ''] },
            { range: range('07:30', '07:45'), notes: ['COVERAGE_INCOMPLETE'] },
        ])).toEqual([
            { text: '部分时段预报覆盖不完整', ranges: ['06:22–08:00', '11:00–12:00'] },
            { text: '能见度预报缺失。', ranges: ['11:00–12:00'] },
        ]);
    });

    it('retains authored prose verbatim and separates blocked and unknown qualifications', () => {
        const original = '天气预报：云量资料不足。天文计算：17:22 日落。\n摄影推断：用天际线留出天空。';
        expect(cleanReaderProse(original)).toBe(original);
        expect((['eligible', 'blocked', 'unknown'] as const).map(qualificationBadge))
            .toEqual([null, '天气风险阻断', '气象风险资料不足']);
        expect((['direct', 'diffuse', 'mixed', 'twilight', null] as const).map(lightCharacterLabel))
            .toEqual(['阳光直射', '云层柔光', '云隙混合光', '晨昏暮光', '光线未知']);
        expect((['strong', 'moderate', 'soft', null] as const).map(contrastLabel)).toEqual(['反差强', '反差适中', '光线柔和', '反差未知']);
        expect((['clear', 'mixed', 'hazy', null] as const).map(transparencyLabel)).toEqual(['大气通透', '大气微朦', '大气偏浑', '通透度未知']);
    });

    it.each([
        ['available', '有可拍时段', 'good'],
        ['short-only', '仅有短时机会', 'warn'],
        ['blocked', '天气风险阻断', 'risk'],
        ['unknown', '判断资料不足', 'muted'],
        ['no-opportunity', '今日已结束', 'muted'],
    ] as const)('uses the semantic state for %s', (state, label, tone) => {
        const genre = { genre: 'landscape', state: { state } } as Body['genres'][number];
        const past = [{ genre: 'landscape', status: 'past' }] as Body['timeline']['windows'];
        expect(genreDisplayState(genre, past)).toEqual({ label, tone });
        if (state === 'no-opportunity')
            expect(genreDisplayState(genre, [{ ...past[0], genre: 'portrait' }])).toEqual({ label: '暂无可推荐机会', tone: 'muted' });
    });
});
