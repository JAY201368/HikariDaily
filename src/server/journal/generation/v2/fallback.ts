import { allCopies, createFoundation } from '../../../../content/journal';
import type { JournalContent, KnowledgeSelection, ModelArtifact } from '../contracts';
import type { AIAnalysisV2, EditorialPlan, EditorialSectionPlan } from './contracts';
import { isManualSection } from './groups';
import { JournalV2EngineError, validateSectionHard } from './validate';

export function buildV2Foundation(
    models: ModelArtifact, analysis: AIAnalysisV2, knowledge: readonly KnowledgeSelection[],
    coverage: JournalContent['knowledgeCoverage'],
): JournalContent {
    // Foundation templates need the structural selection, not the AI rationale text.
    // Assembly attaches the reviewed reasons without routing them through the source cleaner.
    const {fusion} = analysis;
    return createFoundation(models, {
        ...fusion,
        opportunities: fusion.opportunities.map(item => ({...item, reason: ''})),
        sunset: {...fusion.sunset, reason: ''},
        ...(fusion.windowDecisions ? {windowDecisions: fusion.windowDecisions.map(item => ({...item, reason: ''}))} : {}),
    }, [...knowledge], coverage);
}

export function fallbackDraft(foundation: JournalContent, section: EditorialSectionPlan, plan: EditorialPlan) {
    if (!section.fallbackAllowed || !isManualSection(section.id))
        throw new JournalV2EngineError('JOURNAL_V2_CORE_SECTION_EXHAUSTED', [section.id]);
    const template = allCopies(foundation).find(copy => copy.id === section.id);
    const result = validateSectionHard(template && {
        short: template.short, full: template.full, knowledgeKeys: [],
    }, section, plan);
    if (!result.draft) throw new JournalV2EngineError('JOURNAL_V2_INVALID_FALLBACK', [section.id]);
    return result.draft;
}
