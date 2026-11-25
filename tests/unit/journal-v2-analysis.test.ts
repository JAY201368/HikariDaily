import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { allCopies, applyEditorial, createFoundation, renderJournalCopy, sectionPlan } from '../../src/content/journal';
import { DEFAULT_FUSION_PARAMETERS, fuseJournalAnalysis } from '../../src/domain/photography/fusion';
import { PublicJournalContentSchema } from '../../src/shared/journal-read';
import { assertPublicJson } from '../../src/server/journal/store/contracts';
import { buildStablePrefix, compileCompactAnalysis, digestStablePrefix } from '../../src/server/journal/generation/v2/analysis';
import { buildAnalysisPrompt, buildCompactBrief, isCandidate, nonCandidateState } from '../../src/server/journal/generation/v2/brief';
import { EditorialPlanSchema, SectionDraftSchema, type CompactAIAnalysisWire, type CompactBrief } from '../../src/server/journal/generation/v2/contracts';
import { planEditorialGroups, planReviewUnits } from '../../src/server/journal/generation/v2/groups';
import { buildEditorialPrompt, buildRationaleRepairPrompt, buildReviewPrompt } from '../../src/server/journal/generation/v2/prompts';
import { frozenCapture, frozenKnowledge, samples } from '../fixtures/journal-generation/v2/samples';

vi.mock('server-only', () => ({}));

type Sample = {models: ReturnType<typeof frozenCapture>; knowledge: Awaited<ReturnType<typeof frozenKnowledge>>['knowledge']};
const fixtures = new Map<string, Sample>();
beforeAll(async () => {
    for (const {id} of samples.cases) {
        const models = frozenCapture(id);
        fixtures.set(id, {models, knowledge: (await frozenKnowledge(models)).knowledge});
    }
});

function decisions(brief: CompactBrief): CompactAIAnalysisWire {
    const goals = brief.goals.filter(g => g.candidateWindowKeys.length);
    const candidates = goals.flatMap(g => g.candidateWindowKeys);
    const reasons: Partial<Record<CompactAIAnalysisWire['goals'][number]['goal'], string>> = {
        'distant-layers': '用有明暗分界的近景衬出天际线层次。',
        'rain-reflections': '若地面有反光，把人物和招牌放在同一个画面。',
        'soft-portrait': '拉开人物与背景的距离，保留衣物边缘的层次。',
        'street-colour': '先定招牌与墙面的色块，再等行人经过。',
    };
    return {
        editionAngle: '沿全天光线变化安排主体与环境的关系。',
        goals: goals.map(g => ({
            goal: g.goal, physicalLevel: 1, imageLevel: 1,
            reason: reasons[g.goal] ?? '从可用时段中选择层次清楚的背景，再让主体进入画面。',
            knowledgeKeys: [...g.knowledgeKeys.slice(0, 1)],
        })),
        preferredWindowIds: [...candidates].reverse(),
        windowNotes: candidates.slice(0, 2).map((windowId, index) => ({windowId, reason: index
            ? '把这段留给变化较缓的宽画幅。' : '优先在这段安排主体和背景的构图。'})),
        sunset: {physicalLevel: null, reason: '云层视线证据不足，晚霞整体维持未知。', knowledgeKeys: []},
    };
}

describe('V2 compact daily analysis', () => {
    it.each(samples.cases)('renders a compact public fact brief and exact mappings for $id', row => {
        const {models, knowledge} = fixtures.get(row.id)!;
        const brief = buildCompactBrief(models, knowledge);
        const prompt = buildAnalysisPrompt(brief);
        const output = compileCompactAnalysis(decisions(brief), brief, models, knowledge);
        expect(models.evidence.id).toBe(row.weatherId);
        expect(Buffer.byteLength(brief.text)).toBeLessThanOrEqual(12 * 1024);
        expect(Buffer.byteLength(prompt.user) + Buffer.byteLength(prompt.system)).toBeLessThanOrEqual(12 * 1024);
        expect(Buffer.byteLength(output.stablePrefix.user) + Buffer.byteLength(output.stablePrefix.system)).toBeLessThanOrEqual(12 * 1024);
        expect(prompt.user.startsWith(brief.text)).toBe(true);
        expect(prompt.system).toContain('未知保留未知');
        expect(prompt.system).toContain('直接写取舍，少用“以现场为准”等免责套话。');
        expect(prompt.system).toContain('面向读者的文案（editionAngle 与各 reason）只写绝对时间段、题材与条件');
        expect(prompt.system).toContain('不写“现在 HH:MM”“正在进行”“刚刚过去”或相对剩余分钟，不出现 W 编号或 K_ 键名。');
        expect(brief.text).toContain('北京时间');
        for (const word of ['日出', '日落', '晨蓝调', '晨黄金', '晚黄金', '晚蓝调', '夜间', '蓝调', '黄金时段', '白昼',
            '气温', '总云量', '能见度', '风速', '降水量', 'AOD', '天气来源', '来源分歧', '天气风险', '摄影状态',
            '晚霞物理推断', '局部峰值', '评价', '等待窗口', '未知']) expect(brief.text).toContain(word);
        const forbidden = [models.evidence.id, models.photography.inputHash, models.sunset.input.hash,
            ...models.photography.opportunities.map(o => o.id), ...models.photography.windows.map(w => w.id),
            ...knowledge.map(k => k.key), 'scalarScope', 'evidenceNeedsFacts', 'indexRuns'];
        for (const id of forbidden) {
            expect(prompt.user).not.toContain(id);
            expect(output.stablePrefix.user).not.toContain(id);
            expect(brief.text).not.toContain(id);
        }
        const candidateWindows = models.photography.windows.filter(isCandidate);
        expect(new Set(brief.goals.map(g => g.goal))).toEqual(new Set(models.photography.opportunities.map(o => o.goal)));
        expect(brief.goals.flatMap(g => g.candidateWindowKeys)).toHaveLength(candidateWindows.length);
        expect(output.editorialPlan.windows.filter(w => w.key).map(w => w.windowId).sort()).toEqual(candidateWindows.map(w => w.id).sort());
        expect(output.editorialPlan.sections.map(({id, factIds}) => ({id, factIds}))).toEqual(sectionPlan(models));
        expect(output.editorialPlan.sections).toHaveLength(row.editorialBlocks);
    });

    it('binds all multi-window facts, evidence and knowledge, and keeps frozen fusion caps and selection', () => {
        const {models, knowledge} = fixtures.get('multi-window')!;
        const brief = buildCompactBrief(models, knowledge);
        const wire = decisions(brief);
        const {analysis, editorialPlan} = compileCompactAnalysis(wire, brief, models, knowledge, DEFAULT_FUSION_PARAMETERS);
        const {opportunities, windows} = models.photography;
        expect(opportunities).toHaveLength(33);
        expect(windows).toHaveLength(33);
        expect(analysis.goals.length).toBeLessThan(opportunities.length);
        expect(analysis.preferredWindowIds).toEqual(wire.preferredWindowIds);
        expect(analysis.fusion.mainWindowIds).toHaveLength(3);
        const adjustments = windows.filter(isCandidate).map(w => w.opportunityId);
        for (const [i, o] of opportunities.entries()) {
            const adjustment = analysis.opportunities[i];
            const fused = analysis.fusion.opportunities[i];
            expect(adjustment).toMatchObject({id: o.id, factIds: [o.id, ...o.windowIds], evidenceIds: o.evidenceIds});
            expect(fused.evidenceIds).toEqual(o.evidenceIds);
            if (adjustments.includes(o.id)) {
                expect(fused.physicalScore).toBeCloseTo(o.level - 0.4);
                expect(fused.imageScore).toBeCloseTo(o.level - 1.25);
                expect(fused.reason).toBe(wire.goals.find(g => g.goal === o.goal)?.reason);
                for (const key of fused.knowledgeKeys)
                    expect(knowledge.some(k => k.key === key && k.genre === o.genre && k.opportunityIds.includes(o.id))).toBe(true);
            } else {
                expect(fused.physicalScore).toBe(o.level);
                expect(fused.imageScore).toBe(o.level);
                expect(fused.reason).toContain('时段状态');
                expect(fused.knowledgeKeys).toEqual([]);
            }
        }
        for (const [i, w] of windows.entries()) {
            const note = analysis.windows[i];
            expect(note).toMatchObject({windowId: w.id, factIds: [w.id, w.opportunityId], evidenceIds: w.evidenceIds});
            const planned = editorialPlan.windows.find(p => p.windowId === w.id)!;
            expect(planned).toMatchObject({range: w.range, remainingRange: w.remainingRange, status: w.status, qualification: w.qualification, short: w.short});
            if (planned.selection === 'main' || planned.selection === 'waiting') expect(isCandidate(w)).toBe(true);
            if (planned.selection === 'record') expect(w.status).toBe('past');
            const authored = wire.windowNotes.find(n => n.windowId === planned.key);
            if (authored) expect(note.reason).toBe(authored.reason);
        }
        expect(analysis.sunset).toMatchObject({physicalLevel: null, factIds: ['sunset'], evidenceIds: models.sunset.evidenceIds});
        expect(analysis.fusion.sunset.physicalScore).toBeNull();
    });

    it('uses the same final window selection as unchanged authored fusion', () => {
        const {models, knowledge} = fixtures.get('multi-window')!;
        const brief = buildCompactBrief(models, knowledge);
        const {analysis, editorialPlan} = compileCompactAnalysis(decisions(brief), brief, models, knowledge);
        const windowId = (key: string) => editorialPlan.windows.find(w => w.key === key)!.windowId;
        const direct = fuseJournalAnalysis(models.photography, models.sunset, {
            schemaVersion: 'journal-ai-analysis-v1',
            opportunities: analysis.opportunities,
            sunset: analysis.sunset,
            preferredWindowIds: analysis.preferredWindowIds.map(windowId),
            tradeoffs: analysis.windowNotes.map(n => ({windowId: windowId(n.windowId), reason: n.reason})),
        }, DEFAULT_FUSION_PARAMETERS, 'authored');
        expect(analysis.fusion).toEqual(direct);
    });

    it('builds canonical section bindings accepted by the existing public body and details renderer', () => {
        const {models, knowledge} = fixtures.get('multi-window')!;
        const brief = buildCompactBrief(models, knowledge);
        const {analysis, editorialPlan} = compileCompactAnalysis(decisions(brief), brief, models, knowledge);
        const base = createFoundation(models, analysis.fusion, knowledge, 'available');
        const body = applyEditorial(base, editorialPlan.sections.map(({id, factIds, knowledgeKeys}) => {
            const draft = SectionDraftSchema.parse({
                short: '先选择能交代环境的拍摄主体。',
                full: '先选择能交代环境的拍摄主体，再整理画面边缘和背景。',
                knowledgeKeys: knowledgeKeys.slice(0, 1),
            });
            return {...draft, id, factIds, knowledgeKeys: draft.knowledgeKeys.map(alias => editorialPlan.knowledge.find(k => k.alias === alias)!.key)};
        }));
        expect(PublicJournalContentSchema.safeParse(body).success).toBe(true);
        for (const copy of allCopies(body)) expect(renderJournalCopy(body, copy, 'short')).toContain(copy.short);
        for (const slot of editorialPlan.authoredRationales.filter(s => s.kind !== 'edition-angle')) {
            // De-duplicate each authored goal reason in the plan, while retaining every render site.
            const copies = allCopies(body).filter(c => slot.sectionIds.includes(c.id));
            expect(copies).toHaveLength(slot.sectionIds.length);
            for (const copy of allCopies(body)) {
                const details = renderJournalCopy(body, copy, 'full');
                if (slot.sectionIds.includes(copy.id)) expect(details).toContain(slot.text);
                else expect(details).not.toContain(slot.text);
            }
        }
        const goalRationale = editorialPlan.authoredRationales.find(r => r.id === 'analysis:goal:distant-layers')!;
        expect(goalRationale.windowKeys).toEqual(brief.goals.find(g => g.goal === 'distant-layers')?.candidateWindowKeys);
        expect(editorialPlan.authoredRationales.find(r => r.kind === 'window-note')?.sectionIds).toContain('timeline');
        const film = editorialPlan.sections.find(s => s.id === 'portrait:film')!;
        expect(film.fallbackAllowed).toBe(true);
        expect(film.crossGroup).toBe(false);
        expect(film.knowledgeKeys).toEqual(['K_portrait-film']);
        expect(editorialPlan.sections.filter(s => s.crossGroup)).toHaveLength(8);
    });

    it('shares the unknown-light and writing guidance byte for byte across edits, reviews and repairs after a checkpoint reload', () => {
        const {models, knowledge} = fixtures.get('multi-window')!;
        const brief = buildCompactBrief(models, knowledge);
        const output = compileCompactAnalysis(decisions(brief), brief, models, knowledge);
        const {stablePrefix, stablePrefixDigest, ...frozen} = output;
        expect(stablePrefix.system).toContain('未知光线项保持未知。《全天光线推断》中，时段的直射/漫射或反差标为未知时');
        expect(stablePrefix.system).toContain('只写该时段已知的光线阶段与通透度，即使该段属于黄金时段');
        expect(stablePrefix.system).toContain('不得凭常识补成柔、硬、漫射、直射或低而柔，也不得并入相邻时段沿用其光线性质');
        expect(stablePrefix.system).toContain('同时保留相邻已知时段原有光线性质，不得把已知时段误扩大为未知。');
        expect(stablePrefix.system).toContain('简报中的 W1、W2 等窗口编号与 K_ 知识键仅作内部索引，面向读者的正文（short 与 full）只写具体时间段、题材与拍法，不出现 W 编号或 K_ 键名。');
        expect(stablePrefix.user).toMatch(/主推｜W[^\n]+\n主推与备选由融合结果冻结；若分析主线与主推窗口侧重不同，所有栏目一律以“主推”为准。/u);
        expect(stablePrefix.system).toContain('所有正文一律使用绝对时间段');
        expect(stablePrefix.system).toContain('能见度描述远景清晰程度');
        expect(stablePrefix.system).toContain('不改变窗口原合格状态');
        expect(stablePrefix.system).toContain('不得编造读者已检查器材、已拍人像等过去的个人行动');
        expect(stablePrefix.system).toContain('不绑定已过钟点');
        expect(stablePrefix.system).toContain('少用“以现场为准”“别抱太大期望”等模板式免责套话。');
        expect(() => assertPublicJson(frozen)).not.toThrow();
        const current = JSON.parse(JSON.stringify(frozen));
        const plan = EditorialPlanSchema.parse(current.editorialPlan);
        const prefix = buildStablePrefix(brief, plan);
        const groups = planEditorialGroups(plan);
        const overview = buildEditorialPrompt(prefix, plan, groups.find(group => group.id === 'overview')!.sections);
        expect(overview.user).toContain('直接写绝对时间段、主体和拍法');
        expect(overview.user).toContain('headline｜一句给出整期核心主推看点（short 15–35 字，full 40–160 字');
        expect(overview.user).toContain('lead｜short 50–110 字、2–3 句，用绝对时间段');
        const rationale = plan.authoredRationales[0];
        const prompts = [
            overview,
            ...groups.map(group => buildEditorialPrompt(prefix, plan, group.sections)),
            ...planReviewUnits(plan, groups).map(unit => buildReviewPrompt(prefix, unit.id, 1,
                unit.sections.map(({id, duty}) => ({id, duty, short: '沿窗光拍人物轮廓。'})), [], [])),
            buildEditorialPrompt(prefix, plan, [plan.sections[0]], {count: 1, draft: null, issues: []}),
            buildRationaleRepairPrompt(prefix, rationale, rationale.text, 1, [], []),
        ];
        const hashes = prompts.map(prompt => {
            const prefixBytes = Buffer.from(prompt.user).subarray(0, Buffer.byteLength(stablePrefix.user));
            expect(prefixBytes).toEqual(Buffer.from(stablePrefix.user));
            expect(Buffer.from(prompt.system)).toEqual(Buffer.from(stablePrefix.system));
            return createHash('sha256').update(prompt.system).update('\0').update(prefixBytes).digest('hex');
        });
        expect(new Set(hashes)).toEqual(new Set([stablePrefixDigest]));
        expect(digestStablePrefix(stablePrefix)).toBe(stablePrefixDigest);
        expect(Object.isFrozen(output.editorialPlan.windows[0].range)).toBe(true);
        expect(Object.isFrozen(output.stablePrefix)).toBe(true);
    });

    it('retains all-past records and unknown risk and allows empty public knowledge', () => {
        const ordinary = fixtures.get('ordinary')!.models;
        expect(ordinary.photography.windows.every(w => w.status === 'past')).toBe(true);
        const missing = fixtures.get('missing')!.models;
        expect(missing.photography.windows.some(w => w.qualification === 'unknown' && w.status === 'future')).toBe(true);
        for (const models of [ordinary, missing]) {
            const brief = buildCompactBrief(models, []);
            const prompt = buildAnalysisPrompt(brief);
            expect(brief.goals.every(g => !g.candidateWindowKeys.length && !g.knowledgeKeys.length)).toBe(true);
            expect(prompt.user).toContain('"goals":[]');
            expect(prompt.user).toContain('"preferredWindowIds":[]');
            expect(prompt.user).toContain('"windowNotes":[]');
            expect(prompt.user).toContain('goals、preferredWindowIds、windowNotes 必须全部填空数组 []');
            expect(prompt.user).toContain('保留“原合格且已过”的窗口状态，不要改写成“风险阻断”');
            expect(prompt.user).toContain('不要编造已发生的过去拍摄经历');
            expect(prompt.system).toContain('不要把非阻断的空气质量提醒写成阻断');
            expect(prompt.user).not.toContain('W1');
            const {analysis, editorialPlan} = compileCompactAnalysis(decisions(brief), brief, models, []);
            expect(analysis.fusion.mainWindowIds).toEqual([]);
            expect(analysis.fusion.waitingWindowIds).toEqual([]);
            expect(analysis.fusion.recordWindowIds).toEqual(models.photography.windows.filter(w => w.status === 'past').map(w => w.id));
            expect(editorialPlan.knowledge).toEqual([]);
        }
        const brief = buildCompactBrief(missing, []);
        expect(brief.text).toContain('资格未知');
        expect(brief.text).toContain('气温 未知');
        expect(brief.text).toContain('总云量 未知');
        expect(brief.text).toContain('缺少同地点可比数据');
    });

    it('distinguishes previously eligible records, unknown qualification, short and blocked windows', () => {
        const {models, knowledge} = fixtures.get('ordinary')!;
        const brief = buildCompactBrief(models, knowledge);
        expect(brief.text).toMatch(/soft-portrait ·[^\n]*\n可评价：无。 仅列状态：已过、原合格 1段（17:00—17:18）/u);
        expect(brief.text).toMatch(/blue-city ·[^\n]*\n可评价：无。 仅列状态：已过、资格未知 1段（06:16—06:25）；已过、原合格 1段（17:39—17:49）/u);
        const window = models.photography.windows.find(w => w.status === 'past' && w.qualification === 'eligible' && !w.short)!;
        expect(nonCandidateState(window)).toBe('已过、原合格');
        expect(nonCandidateState({...window, qualification: 'unknown'})).toBe('已过、资格未知');
        expect(nonCandidateState({...window, status: 'future', short: true})).toBe('未开始、短时');
        expect(nonCandidateState({...window, status: 'future', qualification: 'blocked'})).toBe('未开始、阻断');
    });

    it('uses blocked, short and past posture without offering ineligible keys and preserves empty evidence', () => {
        const models = structuredClone(fixtures.get('multi-window')!.models);
        const {photography} = models;
        const sourceId = models.evidence.series[0].sourceId;
        const {range} = photography.windows.find(isCandidate)!;
        photography.risks.push({...range, code: 'thunderstorm', message: '雷暴预报时段停止户外拍摄。', sourceIds: [sourceId]});
        photography.selection.state = 'blocked';
        for (const w of photography.windows) {
            if (w.status !== 'past') {
                w.qualification = 'blocked';
                w.blockers = ['雷暴'];
            }
            w.evidenceIds = [];
        }
        for (const o of photography.opportunities) o.evidenceIds = [];
        models.sunset.evidenceIds = [];
        const brief = buildCompactBrief(models, []);
        expect(brief.text).toContain('雷暴预报时段停止户外拍摄');
        expect(brief.text).toContain('风险阻断');
        expect(brief.text).toContain('已过');
        expect(brief.text).toContain('短时');
        expect(brief.goals.every(g => !g.candidateWindowKeys.length)).toBe(true);
        const result = compileCompactAnalysis(decisions(brief), brief, models, []);
        expect(result.analysis.fusion.mainWindowIds).toEqual([]);
        expect(result.analysis.fusion.opportunities.every(o => o.evidenceIds.length === 0)).toBe(true);
        expect(result.analysis.windows.every(w => w.evidenceIds.length === 0)).toBe(true);
        expect(result.analysis.sunset.evidenceIds).toEqual([]);
    });

    it('merges 57 overlapping and adjacent hourly and five-minute AQI risks, keeping outdoor blockers separate', async () => {
        const {models: original} = fixtures.get('multi-window')!;
        const models = structuredClone(original);
        const sourceIds = [models.evidence.series[0].sourceId];
        const midnight = Date.parse('2026-11-17T00:00:00+08:00');
        const instant = (minutes: number) => new Date(midnight + minutes * 60_000).toISOString();
        const interval = (start: number, end: number) => ({start: instant(start), end: instant(end), sourceIds});
        const disagreement = '两家预报对这一点有分歧，按更危险的一家算。';
        models.photography.risks = Array.from({length: 24}, (_, hour): typeof models.photography.risks[number] => ({
            ...interval(hour * 60, (hour + 1) * 60), code: 'air-quality', message: '空气不健康（美国标准 AQI 160），户外别久留。',
        })).reverse();
        models.sunset.risks = Array.from({length: 33}, (_, index) => ({
            ...interval(960 + index * 5, 965 + index * 5), code: 'air-quality',
            message: `空气不健康（美国标准 AQI 161），户外别久留。${index === 12 ? ` ${disagreement}` : ''}`,
        }));
        const riskLine = (text: string) => text.split('\n').find(line => line.startsWith('天气风险｜'));
        const advisory = riskLine(buildCompactBrief(models, []).text);
        expect(advisory).toContain('天气风险｜无户外阻断风险；空气质量提醒（不阻断窗口资格，建议缩短户外停留）：');
        expect(advisory).toContain(`空气不健康（美国标准 AQI 160–161），户外别久留。 ${disagreement}`);
        expect(advisory?.match(/AQI/gu)).toHaveLength(1);

        models.photography.risks.push(
            {...interval(600, 630), code: 'heavy-rain', message: '强降雨（约 5.5 毫米/小时），停止户外拍摄。'},
            {...interval(630, 660), code: 'heavy-rain', message: '强降雨（约 7 毫米/小时），停止户外拍摄。'},
            {...interval(665, 670), code: 'heavy-rain', message: '强降雨（约 6 毫米/小时），停止户外拍摄。'},
            {...interval(600, 660), code: 'thunderstorm', message: '雷暴预报时段停止户外拍摄。'},
        );
        const {knowledge} = await frozenKnowledge(models);
        const brief = buildCompactBrief(models, knowledge);
        const line = riskLine(brief.text);
        expect(line).toContain('天气风险｜户外阻断风险：10:00—11:00 强降雨（约 5.5–7 毫米/小时），停止户外拍摄；11:05—11:10 强降雨');
        expect(line).toContain('雷暴预报时段停止户外拍摄。空气质量提醒');
        expect(line).not.toContain('。。');
        const prompt = buildAnalysisPrompt(brief);
        const {stablePrefix} = compileCompactAnalysis(decisions(brief), brief, models, knowledge);
        for (const input of [brief.text, prompt.system + prompt.user, stablePrefix.system + stablePrefix.user])
            expect(Buffer.byteLength(input)).toBeLessThanOrEqual(12 * 1024);
    });

    it('includes a known sunset peak, waiting interval and stale forecast state', () => {
        const models = structuredClone(fixtures.get('multi-window')!.models);
        const {sunset} = models;
        const range = {start: '2026-11-17T09:20:00Z', end: '2026-11-17T09:35:00Z'};
        sunset.state = 'assessed';
        sunset.overall.level = 4;
        sunset.peak = {frameId: 'f1', at: range.start, score: 0.8, frameScore: 0.75, level: 5,
            azimuthRange: [230, 250], elevationRange: [4, 12], pressureHpa: 600};
        sunset.selection.state = 'available';
        sunset.windows = [{id: 's1', range, remainingRange: range, status: 'future', remainingMinutes: 15,
            qualification: 'eligible', blockers: [], level: 4, remainingLevel: 4, waitingValue: 'worthwhile',
            frameIds: ['f1'], extent: sunset.overall.extent, remainingExtent: sunset.overall.extent}];
        const temperature = models.evidence.series.find(s => s.field === 'temperature')!;
        temperature.samples[0] = {...temperature.samples[0], value: 12.5, state: 'stale'};
        models.photography.components[0].phase = 'unknown';
        models.photography.components[1].phase = 'twilight';
        const brief = buildCompactBrief(models, []);
        expect(brief.text).toMatch(/00:00—01:00 阶段未知/u);
        expect(brief.text).toMatch(/01:00—02:00 暮光/u);
        expect(brief.text).toContain('旧值 12.5 °C');
        expect(brief.text).toContain('整体 4级；局部峰值 17:20，5级，方位 230–250°，仰角 4–12°');
        expect(brief.text).toContain('等待窗口 17:20—17:35 4级，值得等待');
        const wire = decisions(brief);
        wire.sunset = {physicalLevel: 1, knowledgeKeys: [], reason: '局部峰值较高，留出时间拍摄西南方低处。'};
        const {analysis} = compileCompactAnalysis(wire, brief, models, []);
        expect(analysis.fusion.sunset.physicalScore).toBeCloseTo(3.6);
    });

    it('rejects missing or duplicate active goals and a legal goal without candidates', () => {
        const {models, knowledge} = fixtures.get('multi-window')!;
        const brief = buildCompactBrief(models, knowledge);
        const wire = decisions(brief);
        expect(() => compileCompactAnalysis({...wire, goals: wire.goals.slice(1)}, brief, models, knowledge)).toThrow('GOAL_COVERAGE');
        expect(() => compileCompactAnalysis({...wire, goals: [...wire.goals, wire.goals[0]]}, brief, models, knowledge)).toThrow('GOAL_COVERAGE');
        expect(() => compileCompactAnalysis({...wire, goals: [{...wire.goals[0], goal: 'blue-city'}, ...wire.goals.slice(1)]}, brief, models, knowledge)).toThrow('GOAL_COVERAGE');
        expect(() => compileCompactAnalysis({...wire, goals: [{...wire.goals[0], goal: 'invented-goal'}]}, brief, models, knowledge)).toThrow();
    });

    it('rejects scoped window breaches, unknown sunset promotion and attempts to author provenance', () => {
        const {models, knowledge} = fixtures.get('multi-window')!;
        const brief = buildCompactBrief(models, knowledge);
        const wire = decisions(brief);
        const badWindow = 'W999';
        expect(() => compileCompactAnalysis({...wire, preferredWindowIds: [badWindow]}, brief, models, knowledge)).toThrow('WINDOW_SCOPE');
        expect(() => compileCompactAnalysis({...wire, windowNotes: [{...wire.windowNotes[0], windowId: badWindow}]}, brief, models, knowledge)).toThrow('WINDOW_SCOPE');
        expect(() => compileCompactAnalysis({...wire, preferredWindowIds: [wire.preferredWindowIds[0], wire.preferredWindowIds[0]]}, brief, models, knowledge)).toThrow('DUPLICATE_PREFERRED_WINDOW');
        expect(() => compileCompactAnalysis({...wire, windowNotes: [wire.windowNotes[0], wire.windowNotes[0]]}, brief, models, knowledge)).toThrow('DUPLICATE_WINDOW_NOTE');
        expect(() => compileCompactAnalysis({...wire, sunset: {...wire.sunset, physicalLevel: 3}}, brief, models, knowledge)).toThrow('UNKNOWN_SUNSET');
        expect(() => compileCompactAnalysis({...wire, sunset: {...wire.sunset, factIds: ['sunset']}}, brief, models, knowledge)).toThrow();
        expect(() => compileCompactAnalysis({...wire, goals: wire.goals.map(g => ({...g, evidenceIds: ['weather']}))}, brief, models, knowledge)).toThrow();
    });

    it('rejects wrong-scope or withdrawn knowledge and unsafe analysis text', () => {
        const {models, knowledge} = fixtures.get('multi-window')!;
        const brief = buildCompactBrief(models, knowledge);
        const wire = decisions(brief);
        const [first, second] = wire.goals;
        const wrongGenre = {...first, knowledgeKeys: second.knowledgeKeys};
        expect(() => compileCompactAnalysis({...wire, goals: [wrongGenre, ...wire.goals.slice(1)]}, brief, models, knowledge)).toThrow('GOAL_KNOWLEDGE_SCOPE');
        expect(() => compileCompactAnalysis({...wire, sunset: {...wire.sunset, knowledgeKeys: first.knowledgeKeys}}, brief, models, knowledge)).toThrow('SUNSET_KNOWLEDGE_SCOPE');
        const revoked = knowledge.find(k => first.knowledgeKeys[0] === `K_${k.entry.id}`)!;
        const current = knowledge.filter(k => k !== revoked);
        expect(() => compileCompactAnalysis(wire, brief, models, current)).toThrow('BRIEF_CHANGED');
        expect(() => compileCompactAnalysis(wire, buildCompactBrief(models, current), models, current)).toThrow('GOAL_KNOWLEDGE_SCOPE');
        expect(() => buildCompactBrief(models, [{...knowledge[0], key: 'forged-knowledge'}])).toThrow('KNOWLEDGE_AUTHORITY');
        expect(() => compileCompactAnalysis({...wire, editionAngle: '打开 https://example.com 看这几张。'}, brief, models, knowledge)).toThrow('UNSAFE_ANALYSIS_TEXT');
    });
});
