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
