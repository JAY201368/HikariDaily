/**
 * 文件作用：根据天气证据、摄影与晚霞分析、融合结果和可选知识引用构建纯数据日刊。整理题材目标、时间线、晚霞、风险和来源，并提供北京时间区间格式化。
 *
 * 模块调用关系：
 * - 上游调用方：server/briefing-service/shared-service 与 server/journal 的 generation、reader、runtime/preparation 组装或读取日刊，components/daily-journal/journal/format 复用时间格式化。
 * - 下游依赖：domain/photography/fusion 将融合推荐投影到窗口，domain/time 判断跨日，server/journal/generation/contracts 定义日刊输入输出类型。
 */
import { shanghaiDate } from '../../domain/time';
import { projectFusedWindows, type FusionResult } from '../../domain/photography/fusion';
import type { JournalContent, KnowledgeSelection, ModelArtifact } from '../../server/journal/generation/contracts';
export const GENRES = ['landscape', 'portrait', 'street'] as const;
export const clock = (iso: string) => new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false
}).format(new Date(iso));
export const rangeText = (range: {start: string; end: string}) => {
    const crossesMidnight = shanghaiDate(range.start) !== shanghaiDate(range.end);
    return `${clock(range.start)}—${crossesMidnight ? '次日' : ''}${clock(range.end)}`;
};

export function createDataOnlyContent(models: ModelArtifact, fusion: FusionResult, knowledge: KnowledgeSelection[] = [],
    knowledgeCoverage: JournalContent['knowledgeCoverage'] = 'empty'): JournalContent {
    const {evidence, photography, sunset} = models;
    const windows = projectFusedWindows(photography, fusion);
    const {mainWindowIds, waitingWindowIds, recordWindowIds} = fusion;
    const sources = new Map(evidence.series.map(({sourceId: id, provider, dataset, model, attributionUrl, issuedAt, fetchedAt}) =>
        [`${id}/${model}`, {id, provider, dataset, model, attributionUrl, issuedAt, fetchedAt}]));
    return {
        schemaVersion: 'journal-content-v2', mode: 'data-only', target: evidence.target, evidenceId: evidence.id,
        asOf: photography.assessedAt, editorial: null, fusion, lightSequence: photography.components,
        genres: GENRES.map(genre => {
            const items = photography.opportunities.filter(o => o.genre === genre);
            const ids = new Set(windows.filter(w => w.genre === genre).map(w => w.id));
            return {genre, state: {...photography.genres[genre], mainWindowIds: mainWindowIds.filter(id => ids.has(id)), waitingWindowIds: waitingWindowIds.filter(id => ids.has(id))},
                goals: [...new Set(items.map(o => o.goal))].map(goal => {
                    const opportunities = items.filter(o => o.goal === goal);
                    return {goal, opportunities, windowIds: opportunities.flatMap(o => o.windowIds)};
                })};
        }),
        timeline: {windows, mainWindowIds, waitingWindowIds, recordWindowIds},
        sunset: {state: sunset.state, overall: sunset.overall, peak: sunset.peak, evaluationRanges: sunset.evaluationRanges,
            windows: sunset.windows, selection: sunset.selection, fusedPhysicalLevel: fusion.sunset.physicalScore},
        risks: photography.risks, unknowns: [...new Set([...photography.unknowns, ...sunset.unknowns])],
        knowledge, knowledgeCoverage, sources: [...sources.values()],
    };
}
