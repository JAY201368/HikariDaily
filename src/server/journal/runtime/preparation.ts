import 'server-only';
import {
    prepareJournalModels,
    projectJournalModels,
    type JournalGenerationInput,
} from '../generation/service';
import { JournalAnalysisSchema, JOURNAL_PROMPT_VERSION } from '../generation/contracts';
import { summarizeModels } from '../generation/evidence';
import { fuseJournalAnalysis } from '../../../domain/photography/fusion';
import { createFoundation } from '../../../content/journal';
import { checkJournal } from '../generation/validation';
/** Public deterministic weather never depends on subscription/model readiness. */
export function prepareFoundationCheck(input: JournalGenerationInput) {
    const models = prepareJournalModels(input);
    const fusion = fuseJournalAnalysis(
        models.photography,
        models.sunset,
        null,
        input.fusionParameters,
    );
    const body = createFoundation(models, fusion, [], 'empty');
    const analysis = JournalAnalysisSchema.parse({
        schemaVersion: 'journal-analysis-v1',
        models,
        ai: null,
        fusion,
        knowledge: [],
        supportIndex: summarizeModels(models).supportIndex,
        attempts: [],
        outputs: [],
        promptVersion: JOURNAL_PROMPT_VERSION,
        prompts: [],
        calls: 0,
        runs: [],
        trace: ['deterministic-foundation'],
        checks: checkJournal(body, models, fusion, null, []),
    });
    return {
        weather: models.evidence,
        analysis,
        projection: projectJournalModels(models, fusion),
        generation: null,
    };
}
