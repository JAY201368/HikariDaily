/**
 * 文件作用：构造 V3 导演请求，将导演的窗口偏好和调整编译为融合结果与编辑计划，并兼容校验旧计划摘要。
 *
 * 模块调用关系：
 * - 上游调用方：v3/engine 生成计划，generation/validation 复核已保存计划。
 * - 下游依赖：v3/truth-packet 构建编辑简报，v3/prompts 提供响应模式，v3/validate 检查文本，domain/photography/fusion 重算窗口。
 */
import { fuseJournalAnalysis, type AIAnalysis, type FusionParameters } from '../../../../domain/photography/fusion';
import { digest } from '../../store/contracts';
import type { ModelArtifact } from '../contracts';
import { DirectorDecisionWireSchema, JOURNAL_V3_PROTOCOL, type EditorialPlanV3, type StablePrefixV3 } from './contracts';
import { authorSystem, nightAuthorSystem } from './prompts';
import { buildEditorialBrief, editorialTiming, type TruthPacket } from './truth-packet';
import { unsafeProse } from './validate';

export function directorPrompt(packet: TruthPacket, issues: readonly string[]): StablePrefixV3 {
    return {system: '你为中文摄影日刊定盘。依据封闭事实填写结构评分，全刊立意仅供内部使用。仅返回 JSON。',
        user: [packet.text, `有合格窗口的目标各写一次：${packet.goals.join('、') || '无'}。其余目标省略。`,
            '输出 {internalAngle, goals:[{goal,physicalLevel,imageLevel}], preferredWindowIds, sunsetPhysicalLevel}。internalAngle 为 10–160 字，用编辑口吻写一句今日全刊的看点与取舍主线（如天色脾气、值不值得早起、重点押在哪个时段），不写内部术语或报告套话。评分 1–5，physicalLevel 可为 null，imageLevel 必填。',
            '仅在 preferredWindowIds 填可选 W 键。无候选时 goals 和 preferredWindowIds 均填 []。晚霞整体未知时 sunsetPhysicalLevel 填 null。立意里的拍摄安排只用截稿后仍可用的时段。',
            ...(!packet.windows.length ? ['没有可选外拍时段。internalAngle 围绕室内拍法、整理作品或次日准备立意，已过的白昼与日落只作回顾。'] : []),
            ...issues].join('\n')};
}

export function compileDirectorDecision(input: unknown, packet: TruthPacket, models: ModelArtifact,
    binding: Pick<EditorialPlanV3, 'configVersion' | 'evidenceId' | 'knowledgeDigest' | 'briefVersion'>, parameters?: FusionParameters, legacy = false) {
    const decision = DirectorDecisionWireSchema.parse(input);
    const scores = new Map(decision.goals.map(g => [g.goal, g]));
    if (scores.size !== decision.goals.length || scores.size !== packet.goals.length || !packet.goals.every(g => scores.has(g)))
        throw Error('DIRECTOR_GOAL_COVERAGE');
    const windows = new Map(packet.windows.map(w => [w.key, w]));
    if (new Set(decision.preferredWindowIds).size !== decision.preferredWindowIds.length || decision.preferredWindowIds.some(id => !windows.has(id)))
        throw Error('DIRECTOR_WINDOW_SCOPE');
    if (models.sunset.overall.level === null && decision.sunsetPhysicalLevel !== null) throw Error('DIRECTOR_UNKNOWN_SUNSET');
    if (unsafeProse(decision.internalAngle)) throw Error('DIRECTOR_UNSAFE_ANGLE');
    const active = new Set(packet.windows.map(w => w.opportunityId));
    const compiled: AIAnalysis = {
        schemaVersion: 'journal-ai-analysis-v1',
        opportunities: models.photography.opportunities.map(o => {
            const score = active.has(o.id) ? scores.get(o.goal) : undefined;
            return {id: o.id, physicalLevel: score?.physicalLevel ?? null, imageLevel: score?.imageLevel ?? o.level,
                reason: o.reasons.join(''), evidenceIds: o.evidenceIds, knowledgeKeys: []};
        }),
        preferredWindowIds: decision.preferredWindowIds.map(key => windows.get(key)!.id),
        sunset: {physicalLevel: decision.sunsetPhysicalLevel, reason: models.sunset.reasons.join(''), evidenceIds: models.sunset.evidenceIds, knowledgeKeys: []},
    };
    const fusion = fuseJournalAnalysis(models.photography, models.sunset, compiled, parameters, 'legacy');
    const briefVersion = binding.briefVersion ?? 'editorial-v2';
    const timing = editorialTiming(models, packet, fusion);
    const nightEdition = briefVersion === 'editorial-v2' && (timing.closedDay || timing.sunsetPast);
    const prefix: StablePrefixV3 = Object.freeze({system: nightEdition ? nightAuthorSystem : authorSystem,
        user: buildEditorialBrief(models, packet, fusion, decision.internalAngle, briefVersion, timing),
        timing: {closedDay: timing.closedDay, sunsetPast: timing.sunsetPast}});
    const plan: EditorialPlanV3 = {
        protocol: JOURNAL_V3_PROTOCOL, configVersion: binding.configVersion, evidenceId: binding.evidenceId, knowledgeDigest: binding.knowledgeDigest,
        ...(legacy ? {} : {briefVersion}), truthDigest: digest(packet), decision, fusion,
        prefixDigest: legacy ? legacyPrefixDigest(packet, fusion, decision) : digest([prefix.system, prefix.user]),
    };
    return {plan, prefix};
}

// Reconstruct only the digest of an already frozen first-generation V3 plan.
function legacyPrefixDigest(packet: TruthPacket, fusion: EditorialPlanV3['fusion'], decision: EditorialPlanV3['decision']) {
    const selected = (ids: string[]) => ids.map(id => {
        const w = packet.windows.find(w => w.id === id)!;
        return `${w.key} ${w.genre} ${w.range}`;
    }).join('；') || '无';
    return digest([
        '你是九十年代至千禧初摄影杂志的撰稿人，兼有城市电台的亲切口吻。把读者带到具体画面，再写取舍和动作。只引用本期封闭事实。区分预报、天文计算与摄影推断。时段一律用北京时间的绝对钟点，避免现在、刚刚、还剩几分钟。谨慎只落实为具体动作。正文不出现内部键名、HTML 或链接。只返回 JSON。',
        [packet.text, `冻结主推：${selected(fusion.mainWindowIds)}`, `冻结等待：${selected(fusion.waitingWindowIds)}`,
            `晚霞融合物理等级：${fusion.sunset.physicalScore ?? '未知'}`, `内部立意：${decision.internalAngle}`, ''].join('\n'),
    ]);
}
