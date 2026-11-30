import { describe, expect, it } from 'vitest';
import { rangeText } from '../../src/content/journal';
import {
    cleanReaderProse, compactTimeRange, contrastLabel, deduplicateTextList, genreDisplayState, humanizeDiagnostic,
    humanizeDiagnostics, isTechnicalDiagnostic, isTelemetryDiagnostic, lightCharacterLabel, mergeTimedNotes, qualificationBadge,
    summarizeDecisionReasons, summarizeTelemetryNotes, transparencyLabel,
} from '../../src/components/prototype-frontend/journal-format';
import type { SharedJournalRead } from '../../src/shared/journal-read';

type Body = NonNullable<SharedJournalRead['body']>;
const range = (start: string, end: string) => ({ start: `2026-11-17T${start}:00+08:00`, end: `2026-11-17T${end}:00+08:00` });

describe('journal reader formatting', () => {
    it.each([
        ['2026-11-16T16:00:00Z', '2026-11-17T16:00:00Z', '00:00—次日00:00', '00:00–00:00（次日）'],
        ['2026-11-17T14:00:00Z', '2026-11-17T16:00:00Z', '22:00—次日00:00', '22:00–00:00（次日）'],
        ['2026-11-17T23:47:00+08:00', '2026-11-18T00:25:00+08:00', '23:47—次日00:25', '23:47–00:25（次日）'],
        ['2026-11-17T23:00:00Z', '2026-11-18T01:00:00Z', '07:00—09:00', '07:00–09:00'],
    ])('marks the Shanghai date change from %s to %s in prose and compact ranges', (start, end, prose, compact) => {
        expect(rangeText({start, end})).toBe(prose);
        expect(compactTimeRange({start, end})).toBe(compact);
    });

    it.each([
        ['天气证据：COVERAGE_INCOMPLETE', '部分时段预报覆盖不完整'],
        ['COVERAGE_INCOMPLETE', '部分时段预报覆盖不完整'],
        ['受光云位置超出高度场空间支持。', '远方受光云层位置超出高空预报覆盖范围。'],
        ['气溶胶光路超出其真实网格支持。', '部分光路超出气溶胶网格覆盖范围。'],
        ['部分光路超出真实空间采样支持。', '部分光路超出空间采样覆盖范围。'],
        ['受光云位置所在高空网格间距超出插值上限。', '远方受光云层所在高空网格间距超出插值上限。'],
        ['受光云位置缺少该压力层位势高度。', '远方受光云层缺少对应气压层位势高度预报。'],
        ['部分光路所经空间网格间距超出插值上限。', '部分光路所经空间网格间距超出插值上限。'],
        ['气溶胶光路所经网格间距超出插值上限。', '部分光路所经气溶胶网格间距超出插值上限。'],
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

    it('summarizes all six types of numeric telemetry and keeps qualitative and diagnostic notes separate', () => {
        const first = [
            '550纳米整柱AOD为0.45。', '能见度预报约24.1公里。', '对应预报区间总短波辐射约0瓦/平方米。',
            '同一预报区间的水平直射占直射与散射之和约20%。', '低层最大云覆盖约0%。',
            '有效云覆盖约0%，据云场推断受光倾向。',
        ];
        const second = [
            '气溶胶光学厚度预报为 0.49。', '能见度预报约24.1公里。', '对应预报区间总短波辐射约520瓦/平方米。',
            '同一预报区间的水平直射占直射与散射之和约100%。', '低层最大云覆盖约0%。',
            '有效云覆盖约45%，据云场推断受光倾向。',
        ];
        const qualitative = '云层柔光。', technical = '天气证据：NEW_EVIDENCE_REASON';
        expect([...first, ...second].every(isTelemetryDiagnostic)).toBe(true);
        expect(isTelemetryDiagnostic('能见度预报缺失。')).toBe(false);
        expect(isTelemetryDiagnostic('白昼区间总短波辐射为0，受光分项缺少一致证据。')).toBe(false);
        const notes = summarizeTelemetryNotes([
            { range: { ...range('12:00', '23:00'), end: '2026-11-18T00:00:00+08:00' }, notes: [...second, qualitative, technical] },
            { range: range('00:00', '12:00'), notes: [qualitative + first.join('')] },
            { range: range('12:30', '13:00'), notes: ['低层最大云覆盖约0%。'] },
        ]);
        expect(notes.qualitative).toEqual([{ text: qualitative, ranges: ['00:00–次日00:00'] }]);
        expect(notes.technical).toEqual([{ text: technical, ranges: ['12:00–次日00:00'] }]);
        expect(notes.telemetry).toEqual([
            ['总短波辐射', '0–520 瓦/平方米'], ['水平直射占比', '20%–100%'], ['低层最大云覆盖', '约 0%'],
            ['有效云覆盖', '0%–45%'], ['能见度预报', '约 24.1 公里'], ['气溶胶光学厚度（550 nm）', '0.45–0.49'],
        ].map(([label, value]) => ({ label, value, ranges: ['00:00–次日00:00'] })));
        expect(summarizeTelemetryNotes([
            { range: range('06:00', '07:00'), notes: ['低层最大云覆盖约100%。'] },
            { range: range('08:00', '09:00'), notes: ['低层最大云覆盖约100%。'] },
        ]).telemetry).toEqual([{ label: '低层最大云覆盖', value: '约 100%', ranges: ['06:00–07:00', '08:00–09:00'] }]);
    });

    it('splits decisions, merges numeric AQI ranges, removes boilerplate and separates risks', () => {
        const result = summarizeDecisionReasons([
            { range: range('08:00', '09:00'), notes: ['空气不健康（美国标准 AQI 151），户外别久留。太阳事件按地点坐标与北京时间日期计算。'] },
            { range: range('09:00', '10:00'), notes: ['空气不健康（美国标准 AQI 152），户外别久留。能见度足以辨认远景轮廓，大气通透度影响远近景物的反差。云层柔光。'] },
            { range: range('10:00', '11:00'), notes: ['空气不健康（美国标准 AQI 154），户外别久留。'] },
            { range: range('11:00', '12:00'), notes: ['空气不健康（美国标准 AQI 157），户外别久留。'] },
            { range: range('12:00', '13:00'), notes: ['空气不健康（美国标准 AQI 158），户外别久留。'] },
        ], [], { fullRanges: [range('08:00', '13:00')], risks: [
            ...[151, 152, 154, 157, 158].map((value, index) => ({
                range: range(`${String(8 + index).padStart(2, '0')}:00`, `${String(9 + index).padStart(2, '0')}:00`),
                notes: [`空气不健康（美国标准 AQI ${value}），户外别久留。`],
            })),
        ] });
        expect(result.risks.map(item => item.text)).toEqual(['空气不健康（美国标准 AQI 151–158），户外别久留。']);
        expect(result.risks[0].ranges).toEqual([]);
        expect(result.reasons.map(item => item.text)).toEqual(['云层柔光。']);
        expect(result.reasons[0].ranges).toEqual(['09:00–10:00']);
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
