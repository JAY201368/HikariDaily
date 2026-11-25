import { createHash } from 'node:crypto';
import { rangeText, sectionPlan } from '../../../../content/journal';
import { fuseJournalAnalysis, projectFusedWindows, type AIAnalysis, type FusionParameters, type FusionResult } from '../../../../domain/photography/fusion';
import { normalizeAstronomicalReason } from '../../../../domain/photography/fusion/astronomical-prose';
import { assertPublicJson, digest } from '../../store/contracts';
import type { KnowledgeSelection, ModelArtifact } from '../contracts';
import { externalInstruction } from '../knowledge';
import { genreLabels, nonCandidateState, projectBrief, riskWritingGuidance } from './brief';
import {
    AIAnalysisV2Schema, CompactAIAnalysisWireSchema, EditorialPlanSchema,
    type AuthoredRationale, type CompactAIAnalysisWire, type CompactBrief, type EditorialPlan, type EditorialSectionPlan, type StablePrefix,
} from './contracts';

export function unsafeProse(text: string): boolean {
    const normalized = text.normalize('NFKC');
    if (externalInstruction(normalized) || /[<>]|\]\(|https?:\/\/|[^\P{Cc}\t\r\n]|[\p{Cf}\p{Cs}]/iu.test(normalized)) return true;
    try {
        assertPublicJson(normalized);
        return false;
    } catch {
        return true;
    }
}

function freeze<T>(value: T): T {
    if (value && typeof value === 'object') {
        for (const item of Object.values(value)) freeze(item);
        Object.freeze(value);
    }
    return value;
}

type BriefBindings = ReturnType<typeof projectBrief>['bindings'];
const duties = {
    headline: '一句给出整期核心主推看点（short 15–35 字，full 40–160 字简述主推与核心备选即可，不展开全部天气数字或长串备选清单）。',
    lead: 'short 50–110 字、2–3 句，用绝对时间段串起全刊主线、首选画面与一个关键备选。full 补足全刊安排。',
    light: 'short 45–100 字、1–2 句，概括全天光线格局与适合用光的绝对时间段。full 按光线变化补足各段的画面关系和光位取舍。',
    timeline: '用绝对时间段串起主推、备选和受限时段，交代对应画面与风险。',
    sunset: 'short 45–100 字、1–2 句，交代晚霞可拍性、绝对时间段与方向。full 补足整体表现、局部峰值、等待与取景细节。',
    advice: 'short 55–120 字、2–3 句，给本题材首选的绝对时间段、主体和一个关键动作。full 补足完整取舍与操作。',
    goal: '给本目标独有的主体、站位、构图和适用条件。',
    timing: '说明本题材进场、转场和拍摄顺序。',
    genreLight: '说明本题材如何利用光位与反差来摆放主体。',
    composition: '交代主体、前后景、取景边缘与尺度的关系。',
    operation: '给本题材的对焦、持机、曝光或拍摄顺序等做法。',
    film: '给胶片选择和明暗或色彩表现上的取舍。',
    alternative: '给主计划受限时可实施的替代主体、位置和拍法。',
} as const;
const editorialTopics: Record<string, readonly string[]> = {
    film: ['film'], composition: ['composition', 'viewpoint'], operation: ['gear', 'viewpoint', 'subject', 'alternative'],
    light: ['light', 'direct', 'night', 'viewpoint'], alternative: ['alternative'], timing: ['subject', 'light', 'night', 'alternative'],
};

function editorialSections(models: ModelArtifact, {goals, entries}: BriefBindings): EditorialSectionPlan[] {
    return sectionPlan(models).map(({id, factIds}) => {
        const [prefix, suffix] = id.split(':');
        const goal = prefix === 'goal' ? goals.find(g => g.goal === suffix) : undefined;
        const topic = goal?.genre ?? (suffix ? prefix as Exclude<EditorialSectionPlan['topic'], 'overview'> : 'overview');
        const fallbackAllowed = topic !== 'overview' && !goal && suffix !== 'advice';
        const role = goal ? 'goal' : suffix === 'light' ? 'genreLight' : (suffix ?? prefix) as keyof typeof duties;
        const opportunities = goal?.items ?? models.photography.opportunities.filter(o => o.genre === topic);
        const topics = fallbackAllowed ? editorialTopics[suffix] : undefined;
        const allowed = entries.filter(({selection}) => selection.genre === topic &&
            opportunities.every(o => selection.opportunityIds.includes(o.id)) &&
            (!topics || selection.entry.topics.some(t => topics.includes(t))));
        if (!duties[role]) throw new Error('JOURNAL_V2_SECTION_DUTY');
        return {
            id, factIds, topic, duty: duties[role], knowledgeKeys: allowed.map(k => k.alias), fallbackAllowed,
            crossGroup: topic === 'overview' || suffix === 'advice',
        };
    });
}

function buildEditorialPlan(models: ModelArtifact, binding: BriefBindings, wire: CompactAIAnalysisWire, fusion: FusionResult): EditorialPlan {
    const sections = editorialSections(models, binding);
    const rationaleScopes = (factIds: Set<string>) => sections.filter(s => s.factIds.some(id => factIds.has(id))).map(s => s.id);
    const authoredRationales: AuthoredRationale[] = [
        {id: 'analysis:edition-angle', kind: 'edition-angle', text: wire.editionAngle, sectionIds: ['headline', 'lead'], windowKeys: []},
        ...wire.goals.map(({goal, reason}): AuthoredRationale => {
            const scope = binding.goals.find(g => g.goal === goal)!;
            return {
                id: `analysis:goal:${goal}`, kind: 'goal-reason', text: reason,
                sectionIds: rationaleScopes(new Set(scope.activeOpportunities)), windowKeys: scope.candidateWindowKeys,
            };
        }),
        ...wire.windowNotes.map(({windowId, reason}): AuthoredRationale => {
            const window = binding.candidates.find(c => c.key === windowId)!.window;
            return {
                id: `analysis:window:${windowId}` as const, kind: 'window-note', text: reason,
                sectionIds: rationaleScopes(new Set([window.id, window.opportunityId])), windowKeys: [windowId],
            };
        }),
        {id: 'analysis:sunset', kind: 'sunset-reason', text: wire.sunset.reason, sectionIds: ['sunset'], windowKeys: []},
    ];
    const windows = projectFusedWindows(models.photography, fusion).map(w => ({
        windowId: w.id, opportunityId: w.opportunityId, range: w.range, remainingRange: w.remainingRange,
        status: w.status, qualification: w.qualification, short: w.short, selection: w.selection, blockers: w.blockers,
        goal: binding.opportunityById.get(w.opportunityId)!.goal, genre: w.genre, key: binding.candidateKeys.get(w.id) ?? null,
    }));
    return EditorialPlanSchema.parse({
        editionAngle: wire.editionAngle, windows, sections, authoredRationales,
        knowledge: binding.entries.map(({alias, selection}) => ({
            alias, key: selection.key, genre: selection.genre, title: selection.entry.title, text: selection.entry.text,
        })),
    });
}

const editorialSystem = [
    '你为中文摄影日刊工作。用九十年代至千禧初的摄影杂志和城市电台语气，稳当、清楚、有画面。',
    '说清具体主体、站位、动作与取舍。短段独立可读，全文增加本栏可操作的细节。',
    '所有正文一律使用绝对时间段（如 15:00–16:47、17:00–17:16），禁止在正文中写“现在 HH:MM”“正在进行”“刚刚过去”“还有 X 分钟”等相对当前时刻的表述。实时状态由前台时间轴与标签呈现。',
    '报纸短段（short）从画面、光线与拍法切入。避免“天气预报：…天文计算：…摄影推断：…”等块级前缀，以及“550纳米整柱AOD”“通透分项”“直漫混合”等术语。用“远景轮廓清楚”“云隙混合光”等摄影白话。',
    '能见度描述远景清晰程度。大气通透感按通透度资料描述为“大气通透”“大气微朦”或“大气偏浑”，气溶胶是通透度的依据之一。空气质量单列，正文避免“空气通透”。',
    '分别表达天气预报、天文计算和摄影推断。降水是预报；湿路面拍法写成条件动作，例如“若路面有反光，靠近檐下拍人物与招牌的倒影”。',
    '未知光线项保持未知。《全天光线推断》中，时段的直射/漫射或反差标为未知时，只写该时段已知的光线阶段与通透度，即使该段属于黄金时段。不得凭常识补成柔、硬、漫射、直射或低而柔，也不得并入相邻时段沿用其光线性质。同时保留相邻已知时段原有光线性质，不得把已知时段误扩大为未知。',
    '简报中的 W1、W2 等窗口编号与 K_ 知识键仅作内部索引，面向读者的正文（short 与 full）只写具体时间段、题材与拍法，不出现 W 编号或 K_ 键名。',
    riskWritingGuidance,
    '已过时段只写当天记录：客观光线、天气条件及窗口原状态。不得编造读者已检查器材、已拍人像等过去的个人行动。另行给出室内或通用拍法，写成通用建议或条件动作，不绑定已过钟点。缺失和来源分歧如实写明。',
    '直接写条件、判断与具体操作，语气自然笃定，少用“以现场为准”“别抱太大期望”等模板式免责套话。',
    '本轮工作与返回字段见公共简报之后的任务。只返回 JSON。',
].join('\n');

/** Rebuild this on resume from the same brief and checkpointed plan. Append only to user. */
export function buildStablePrefix(brief: CompactBrief, plan: EditorialPlan): StablePrefix {
    const windows = plan.windows.filter(w => w.key !== null);
    const windowLine = (selection: 'main' | 'waiting' | 'candidate') =>
        windows.filter(w => w.selection === selection).map(w => `${w.key} ${genreLabels[w.genre]}/${w.goal} ${rangeText(w.remainingRange ?? w.range)}`).join('；') || '无';
    return Object.freeze({
        system: editorialSystem,
        user: [
            brief.text, '', '《本期编辑规划》',
            `分析主线｜${plan.editionAngle}`,
            `主推｜${windowLine('main')}`,
            '主推与备选由融合结果冻结；若分析主线与主推窗口侧重不同，所有栏目一律以“主推”为准。',
            `备选等待｜${windowLine('waiting')}`,
            `其他合格候选｜${windows.filter(w => w.selection === 'candidate').map(w => w.key).join('、') || '无'}`,
            '简报中仅列状态的已过、短时、阻断或资格未知窗口，沿用各自记录与资格。',
            ...(['overview', 'landscape', 'portrait', 'street'] as const).map(topic =>
                `${topic === 'overview' ? '总览' : genreLabels[topic]}分工｜${plan.sections.filter(s => s.topic === topic).map(s => s.id).join('、')}。`),
            '',
        ].join('\n'),
    });
}

/** Digest the actual message bytes with a separator forbidden in both message texts. */
export function digestStablePrefix(prefix: StablePrefix): string {
    return createHash('sha256').update(prefix.system).update('\0').update(prefix.user).digest('hex');
}

function uniqueBy<T>(items: T[], field: string): Set<T> {
    const values = new Set(items);
    if (values.size !== items.length) throw new Error(`JOURNAL_V2_DUPLICATE_${field}`);
    return values;
}

export function compileCompactAnalysis(
    wireInput: unknown, brief: CompactBrief, models: ModelArtifact, knowledge: readonly KnowledgeSelection[],
    parameters?: FusionParameters,
) {
    const wire = CompactAIAnalysisWireSchema.parse(wireInput);
    const snapshot = projectBrief(models, knowledge);
    const briefDigest = digest(brief);
    if (briefDigest !== digest(snapshot.brief)) throw new Error('JOURNAL_V2_BRIEF_CHANGED');
    if ([wire.editionAngle, wire.sunset.reason, ...wire.goals.map(g => g.reason), ...wire.windowNotes.map(note => note.reason)]
        .some(text => !text.trim() || unsafeProse(text))) throw new Error('JOURNAL_V2_UNSAFE_ANALYSIS_TEXT');

    const {bindings} = snapshot;
    const candidates = new Map(bindings.candidates.map(({key, window}) => [key, window]));
    const byGoal = new Map(wire.goals.map(g => [g.goal, g]));
    const activeGoals = bindings.goals.filter(g => g.candidateWindowKeys.length);
    if (byGoal.size !== wire.goals.length || activeGoals.length !== byGoal.size || activeGoals.some(g => !byGoal.has(g.goal)))
        throw new Error('JOURNAL_V2_GOAL_COVERAGE');
    const preferred = uniqueBy(wire.preferredWindowIds, 'PREFERRED_WINDOW');
    const noted = uniqueBy(wire.windowNotes.map(w => w.windowId), 'WINDOW_NOTE');
    if ([...preferred, ...noted].some(key => !candidates.has(key))) throw new Error('JOURNAL_V2_WINDOW_SCOPE');
    if (wire.sunset.physicalLevel !== null && models.sunset.overall.level === null) throw new Error('JOURNAL_V2_UNKNOWN_SUNSET');
    if (wire.sunset.knowledgeKeys.length) throw new Error('JOURNAL_V2_SUNSET_KNOWLEDGE_SCOPE');

    const adjustments = new Map<string, {decision: CompactAIAnalysisWire['goals'][number]; knowledgeKeys: string[]}>();
    for (const goal of activeGoals) {
        const decision = byGoal.get(goal.goal)!;
        const authorized = new Map(goal.keys.map(({alias, selection}) => [alias, selection.key]));
        const keys = uniqueBy(decision.knowledgeKeys, 'KNOWLEDGE_KEY');
        if ([...keys].some(k => !authorized.has(k))) throw new Error('JOURNAL_V2_GOAL_KNOWLEDGE_SCOPE');
        const adjustment = {decision, knowledgeKeys: [...keys].map(k => authorized.get(k)!)};
        for (const id of goal.activeOpportunities) adjustments.set(id, adjustment);
    }

    const {photography, sunset} = models;
    const windows = new Map(photography.windows.map(w => [w.id, w]));
    const opportunities = photography.opportunities.map(o => {
        const active = adjustments.get(o.id);
        const scoped = o.windowIds.map(id => windows.get(id)!);
        const deterministic = () => {
            const state = [...new Set(scoped.map(nonCandidateState))].join('；');
            const reason = normalizeAstronomicalReason(o.reasons.join(''), scoped.map(w => w.range), photography.astronomicalRanges);
            return `${state ? `时段状态：${state}。` : '无符合资格的可推荐时段。'}${reason}`.slice(0, 600);
        };
        return {
            id: o.id, physicalLevel: active?.decision.physicalLevel ?? null, imageLevel: active?.decision.imageLevel ?? o.level,
            reason: active?.decision.reason ?? deterministic(), evidenceIds: o.evidenceIds, knowledgeKeys: active?.knowledgeKeys ?? [],
            factIds: [o.id, ...o.windowIds],
        };
    });
    const sunsetAdjustment = {...wire.sunset, evidenceIds: sunset.evidenceIds, factIds: ['sunset']};
    const mapped: AIAnalysis = {
        schemaVersion: 'journal-ai-analysis-v1', opportunities, sunset: sunsetAdjustment,
        preferredWindowIds: wire.preferredWindowIds.map(key => candidates.get(key)!.id),
        tradeoffs: wire.windowNotes.map(({windowId, reason}) => ({windowId: candidates.get(windowId)!.id, reason})),
    };
    const fusion = fuseJournalAnalysis(photography, sunset, mapped, parameters, 'authored');
    const windowReasons = new Map(fusion.windowDecisions?.map(w => [w.windowId, w.reason]));
    const analysis = AIAnalysisV2Schema.parse({
        ...wire, schemaVersion: 'journal-ai-analysis-v2', opportunities, sunset: sunsetAdjustment, fusion,
        windows: photography.windows.map(w => ({
            windowId: w.id, reason: windowReasons.get(w.id) || `时段状态：${nonCandidateState(w)}。`,
            factIds: [w.id, w.opportunityId], evidenceIds: w.evidenceIds,
        })),
    });
    const editorialPlan = buildEditorialPlan(models, bindings, wire, fusion);
    const stablePrefix = buildStablePrefix(brief, editorialPlan);
    return freeze({analysis, editorialPlan, briefDigest, stablePrefix, stablePrefixDigest: digestStablePrefix(stablePrefix)});
}

export type CompiledCompactAnalysis = ReturnType<typeof compileCompactAnalysis>;
