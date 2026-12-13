/**
 * 文件作用：核对日刊输出、V3 计划与单元内容是否和原始证据一致，并按选定时刻投影已发布的融合结果。
 *
 * 模块调用关系：
 * - 上游调用方：generation/store 校验候选，reader/applicability 复核版面，runtime/preparation 与 V3 样刊脚本检查输出。
 * - 下游依赖：content/journal 构造标准纯数据正文，domain/photography/fusion 重算窗口，v3/director 与 v3/index 复核计划与写作单元。
 */
import { createDataOnlyContent } from '../../../content/journal';
import { fuseJournalAnalysis, type FusionResult } from '../../../domain/photography/fusion';
import { digest } from '../store/contracts';
import { JournalContentSchema, JOURNAL_VALIDATOR_VERSION, type JournalContent, type JournalAnalysis, type KnowledgeSelection, type ModelArtifact } from './contracts';
import { buildTruthPacket, genres, validateUnitHard } from './v3';
import { compileDirectorDecision } from './v3/director';

/** Retain reviewed numeric adjustments and window preferences while projecting absolute time. */
export function projectPublishedFusion(saved: FusionResult, models: ModelArtifact) {
    const scored = new Map(saved.opportunities.map(o => [o.id, o]));
    return fuseJournalAnalysis(models.photography, models.sunset, {
        schemaVersion: 'journal-ai-analysis-v1',
        opportunities: models.photography.opportunities.map(o => ({id: o.id, physicalLevel: scored.get(o.id)?.aiPhysicalLevel ?? null,
            imageLevel: scored.get(o.id)?.aiImageLevel ?? o.level, reason: o.reasons.join(''), evidenceIds: o.evidenceIds, knowledgeKeys: []})),
        preferredWindowIds: (saved.windowDecisions ?? []).filter(w => w.preferred).map(w => w.windowId),
        sunset: {physicalLevel: saved.sunset.aiLevel, reason: models.sunset.reasons.join(''), evidenceIds: models.sunset.evidenceIds, knowledgeKeys: []},
    }, saved.parameters, 'legacy');
}

export function checkJournal(body: JournalContent, models: ModelArtifact, fusion: FusionResult, knowledge: KnowledgeSelection[],
    audit?: JournalAnalysis['v3Audit']) {
    const issues = new Set<string>();
    if (!JournalContentSchema.safeParse(body).success) issues.add('content-structure');
    else try {
        const baseline = createDataOnlyContent(models, fusion, knowledge, body.knowledgeCoverage);
        if (digest({...body, editorial: null, mode: 'data-only'}) !== digest(baseline)) issues.add('immutable-fact-risk-time-envelope');
        if (body.editorial) {
            const legacy = audit?.plan.briefVersion === undefined;
            const packet = buildTruthPacket(models, knowledge, legacy);
            if (!audit || digest(body.editorial) !== audit.editorialDigest) issues.add('analysis-structure');
            if (audit) {
                const plan = compileDirectorDecision(audit.plan.decision, packet, models, audit.plan, fusion.parameters, legacy).plan;
                if (digest(plan) !== digest(audit.plan) || digest(plan.fusion) !== digest(fusion)) issues.add('fusion-boundary');
            }
            for (const id of ['front-page', ...genres] as const) {
                const unit = id === 'front-page' ? id : `chapter:${id}` as const;
                const draft = id === 'front-page' ? body.editorial.frontPage : body.editorial.chapters[id];
                if (!draft) continue;
                const keys = packet.sources.filter(s => packet.unitKeys[unit].includes(s.alias)).map(s => s.key);
                if (!validateUnitHard(unit, draft, keys).ok) issues.add('section-draft');
            }
        } else if (audit || digest(fusion) !== digest(fuseJournalAnalysis(models.photography, models.sunset, null, fusion.parameters))) issues.add('fusion-boundary');
    } catch { issues.add('content-structure'); }
    return {version: JOURNAL_VALIDATOR_VERSION, passed: issues.size === 0, issues: [...issues]};
}
