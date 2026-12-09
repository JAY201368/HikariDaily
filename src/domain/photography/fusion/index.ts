/**
 * 文件作用：融合确定性摄影及物理晚霞结果与可选 AI 评分，限制调分幅度，并按风险资格、时效和分数确定主推、等待与记录窗口。供日刊、手册与时间线共享推荐状态。
 *
 * 模块调用关系：
 * - 上游调用方：server/journal 的 generation、reader、runtime/preparation、scheduler 和 store/reuse 复用融合结果或重算。
 *   content/journal 和 server/briefing-service/shared-service 使用窗口投影，shared/journal-read 使用结果契约。
 * - 下游依赖：astronomical-prose 校正黄金时段措辞，../evidence-types 和 ../sunset-physics/types 提供确定性分析的输入类型。
 */
import { z } from 'zod';
import type { EvidencePhotographyAnalysis } from '../evidence-types';
import type { PhysicalSunsetAssessment } from '../sunset-physics/types';
import {normalizeAstronomicalReason} from './astronomical-prose';
const finite = z.number().finite();
export const FusionParametersSchema = z.strictObject({
    version: z.string().min(1), calibration: z.enum(['uncalibrated', 'calibrated']), calibrationReference: z.string().min(1).nullable(),
    physicalDeterministicWeight: finite.gt(.5).max(1), physicalMaximumDelta: finite.min(0).max(1),
    imageDeterministicWeight: finite.min(0).max(1), imageMaximumDelta: finite.min(0).max(4),
}).refine(p => p.calibration === 'uncalibrated' || p.calibrationReference !== null);
export type FusionParameters = z.infer<typeof FusionParametersSchema>;
export const WINDOW_SELECTION_VERSION = 'journal-window-selection-v1' as const;
/** Engineering values retained by T09 actual-analysis/goal-case review. Whole-window
 * negatives and image-value labels are absent, so these remain uncalibrated.
 * See research/interpretation/T09-METHODS.md and the parameter freeze. */
export const DEFAULT_FUSION_PARAMETERS: Readonly<FusionParameters> = Object.freeze({
    version: 'journal-fusion-v2-uncalibrated', calibration: 'uncalibrated', calibrationReference: null,
    physicalDeterministicWeight: .8, physicalMaximumDelta: .4,
    imageDeterministicWeight: .35, imageMaximumDelta: 1.25,
});
const refs = z.array(z.string().min(1)).min(1);
export const AdjustmentSchema = z.strictObject({
    id: z.string().min(1), physicalLevel: finite.min(1).max(5).nullable(), imageLevel: finite.min(1).max(5),
    reason: z.string().min(8).max(600), evidenceIds: refs, knowledgeKeys: z.array(z.string().min(1)),
});
export const AIAnalysisSchema = z.strictObject({
    schemaVersion: z.literal('journal-ai-analysis-v1'),
    opportunities: z.array(AdjustmentSchema),
    sunset: z.strictObject({
        physicalLevel: finite.min(1).max(5).nullable(), reason: z.string().min(8).max(600), evidenceIds: z.array(z.string().min(1)), knowledgeKeys: z.array(z.string().min(1))
    }),
    preferredWindowIds: z.array(z.string()).optional(),
    tradeoffs: z.array(z.strictObject({windowId: z.string(), reason: z.string()})).optional(),
});
export type AIAnalysis = z.infer<typeof AIAnalysisSchema>;
const score = (model: number | null, ai: number | null, weight: number, maximum: number) => model === null ? null
    : Math.max(1, Math.min(5, model + Math.max(-maximum, Math.min(maximum, ((ai ?? model) - model) * (1 - weight)))));
export const FusedAdjustmentSchema = z.strictObject({
    id: z.string(), modelLevel: finite, aiPhysicalLevel: finite.nullable(), aiImageLevel: finite,
    physicalScore: finite, imageScore: finite, rankingScore: finite,
    reason: z.string(), evidenceIds: z.array(z.string()), knowledgeKeys: z.array(z.string()),
});
export const FusionResultSchema = z.strictObject({
    schemaVersion: z.literal('journal-fusion-v1'), parameters: FusionParametersSchema,
    opportunities: z.array(FusedAdjustmentSchema),
    sunset: z.strictObject({
        modelLevel: finite.nullable(), aiLevel: finite.nullable(), physicalScore: finite.nullable(),
        reason: z.string(), evidenceIds: z.array(z.string()), knowledgeKeys: z.array(z.string())
    }),
    mainWindowIds: z.array(z.string()), waitingWindowIds: z.array(z.string()), recordWindowIds: z.array(z.string()),
    // Optional without defaults keeps the content digest of older audits intact.
    windowSelectionVersion: z.literal(WINDOW_SELECTION_VERSION).optional(),
    windowDecisions: z.array(z.strictObject({windowId: z.string(), preferred: z.boolean(), reason: z.string()})).optional(),
});
export type FusionResult = z.infer<typeof FusionResultSchema>;
/** One selection projection for newspaper, handbook and timeline consumers. */
export function projectFusedWindows(photography: EvidencePhotographyAnalysis, fusion: FusionResult) {
    return photography.windows.map(w => ({
        ...w, selection: w.status === 'past' ? 'record' as const : fusion.mainWindowIds.includes(w.id) ? 'main' as const : fusion.waitingWindowIds.includes(w.id) ? 'waiting' as const : 'candidate' as const
    }));
}
/** Pure fusion: ranges, facts, risk qualification and unknowns are never AI output fields. */
export function fuseJournalAnalysis(photography: EvidencePhotographyAnalysis, sunset: PhysicalSunsetAssessment, analysis: AIAnalysis | null, parameters: FusionParameters = {
    ...DEFAULT_FUSION_PARAMETERS
}, reasonPublication: 'legacy' | 'authored' = 'legacy'): FusionResult {
    const p = FusionParametersSchema.parse(parameters);
    const ids = photography.opportunities.map(o => o.id);
    if (analysis && (analysis.opportunities.length !== ids.length || new Set(analysis.opportunities.map(a => a.id)).size !== ids.length || analysis.opportunities.some(a => !ids.includes(a.id))))
        throw new Error('ANALYSIS_OPPORTUNITY_MISMATCH');
    const opportunities = photography.opportunities.map(o => {
        const a = analysis?.opportunities.find(a => a.id === o.id);
        const physicalScore = score(o.level, a?.physicalLevel ?? null, p.physicalDeterministicWeight, p.physicalMaximumDelta)!;
        const imageScore = score(o.level, a?.imageLevel ?? null, p.imageDeterministicWeight, p.imageMaximumDelta)!;
        return {
            id: o.id, modelLevel: o.level, aiPhysicalLevel: a?.physicalLevel ?? null, aiImageLevel: a?.imageLevel ?? o.level,
            physicalScore, imageScore, rankingScore: (physicalScore + imageScore) / 2,
            reason: a && reasonPublication === 'authored' ? a.reason : normalizeAstronomicalReason(a?.reason ?? o.reasons.join(''),
                photography.windows.filter(window => o.windowIds.includes(window.id)).map(window => window.range), photography.astronomicalRanges), evidenceIds: a?.evidenceIds ?? o.evidenceIds, knowledgeKeys: a?.knowledgeKeys ?? []
        };
    });
    const preferred = new Set(analysis?.preferredWindowIds ?? []);
    const eligible = photography.windows.filter(w => w.qualification === 'eligible' && !w.short && w.status !== 'past')
        .sort((a, b) => opportunities.find(o => o.id === b.opportunityId)!.rankingScore - opportunities.find(o => o.id === a.opportunityId)!.rankingScore || Number(preferred.has(b.id)) - Number(preferred.has(a.id)) || Date.parse(a.range.start) - Date.parse(b.range.start) || a.id.localeCompare(b.id));
    const mainWindowIds = (['landscape', 'portrait', 'street'] as const).flatMap(g => { const w = eligible.find(w => w.genre === g); return w ? [w.id] : []; });
    return FusionResultSchema.parse({
        schemaVersion: 'journal-fusion-v1', parameters: p, opportunities,
        sunset: {
            modelLevel: sunset.overall.level, aiLevel: analysis?.sunset.physicalLevel ?? null,
            physicalScore: score(sunset.overall.level, analysis?.sunset.physicalLevel ?? null, p.physicalDeterministicWeight, p.physicalMaximumDelta),
            reason: analysis?.sunset.reason ?? sunset.reasons.join(''), evidenceIds: analysis?.sunset.evidenceIds ?? sunset.evidenceIds, knowledgeKeys: analysis?.sunset.knowledgeKeys ?? []
        },
        mainWindowIds, waitingWindowIds: eligible.filter(w => w.status === 'future' && !mainWindowIds.includes(w.id)).map(w => w.id),
        recordWindowIds: photography.windows.filter(w => w.status === 'past').map(w => w.id),
        windowSelectionVersion: WINDOW_SELECTION_VERSION,
        windowDecisions: photography.windows.map(window => {
            const tradeoff = analysis?.tradeoffs?.find(tradeoff => tradeoff.windowId === window.id);
            return {windowId: window.id, preferred: eligible.some(item => item.id === window.id) && preferred.has(window.id),
                reason: tradeoff && reasonPublication === 'authored' ? tradeoff.reason : normalizeAstronomicalReason(
                    tradeoff?.reason ?? window.reasons.join(''), [window.range], photography.astronomicalRanges)};
        })
    });
}
