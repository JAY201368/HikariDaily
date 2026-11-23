import 'server-only';
import { allCopies, applyEditorial, createFoundation } from '../../../content/journal';
import { projectEvidencePhotography } from '../../../domain/photography/time-projection';
import { projectPhysicalSunset } from '../../../domain/photography/sunset-physics/time-projection';
import { DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS } from '../../../domain/photography/evidence-types';
import { fuseJournalAnalysis } from '../../../domain/photography/fusion';
import { digest } from '../store/contracts';
import { JournalAnalysisSchema, JOURNAL_PROMPT_VERSION, type JournalAnalysis, type JournalContent, type KnowledgeSelection, type ModelArtifact } from '../generation/contracts';
import { checkJournal, projectV2Analysis } from '../generation/validation';
import { buildV2Foundation } from '../generation/v2/fallback';
import { JOURNAL_V2_PROTOCOL, type AIAnalysisV2 } from '../generation/v2/contracts';
import type { ComputationInputs } from '../store/reuse';
const part = (p: { state: string; value: string | null }) => ({ state: p.state, value: p.value });
/** Explicit public photography judgments, independent of raw weather values,
 * transport clocks, support hashes, prose, and optical intermediate columns. */
export function photographyJudgments(models: ModelArtifact) {
    const { photography: p, sunset: s } = models;
    return {
        version: 'journal-judgments-v1',
        target: models.evidence.target,
        solar: models.solar,
        astronomicalRanges: p.astronomicalRanges,
        light: p.components.map((c) => ({
            range: c.range,
            phase: c.phase,
            altitude: c.altitude,
            azimuth: c.azimuth,
            directDiffuse: part(c.directDiffuse),
            contrast: part(c.contrast),
            transparency: part(c.transparency),
            change: part(c.change),
            unknowns: c.unknowns,
        })),
        opportunities: p.opportunities.map((o) => ({
            genre: o.genre,
            goal: o.goal,
            level: o.level,
            ranges: p.windows.filter((w) => o.windowIds.includes(w.id)).map((w) => w.range),
            unknowns: o.unknowns,
        })),
        eligibility: p.eligibility.map(({ range, qualification, blockers, unknowns }) => ({
            range,
            qualification,
            blockers,
            unknowns,
        })),
        risks: p.risks,
        unknowns: p.unknowns,
        sunset: {
            state: s.state,
            overall: s.overall,
            peak: s.peak
                ? {
                      at: s.peak.at,
                      score: s.peak.score,
                      frameScore: s.peak.frameScore,
                      level: s.peak.level,
                      pressureHpa: s.peak.pressureHpa,
                      azimuthRange: s.peak.azimuthRange,
                      elevationRange: s.peak.elevationRange,
                  }
                : null,
            ranges: s.evaluationRanges,
            astronomicalRanges: s.astronomicalRanges,
            sunsetTimes: s.sunsetTimes,
            windows: s.windows.map((w) => ({
                range: w.range,
                level: w.level,
                qualification: w.qualification,
                blockers: w.blockers,
                extent: w.extent,
            })),
            frames: s.sequence.map((f) => ({
                range: f.range,
                state: f.state,
                score: f.score,
                level: f.level,
                coverage: f.coverageFraction,
                extent: f.extent,
                qualification: f.qualification,
                blockers: f.blockers,
                unknowns: f.unknowns,
                directions: f.directions.map((d) => ({
                    azimuthRange: d.azimuthRange,
                    score: d.score,
                    coverageFraction: d.coverageFraction,
                })),
            })),
            unknowns: s.unknowns,
            risks: s.risks,
        },
    };
}
export function projectModelsAt(
    models: ModelArtifact,
    now: string,
    inputs?: {
        parameters: Pick<ComputationInputs['parameters'], 'photography'>;
    },
): ModelArtifact {
    const photography = projectEvidencePhotography(
        models.photography,
        now,
        inputs?.parameters.photography ?? DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS,
    );
    const sunset = projectPhysicalSunset(models.sunset, now);
    Reflect.deleteProperty(photography, 'projectedAt');
    Reflect.deleteProperty(sunset, 'projectedAt');
    return {
        ...models,
        photography,
        sunset,
    };
}
/** Stable events exclude continuously decreasing duration and the wall clock. */
export function projectionEvent(models: ModelArtifact) {
    return digest({
        windows: models.photography.windows.map((w) => [w.id, w.status, w.short, w.qualification, w.selection, w.blockers]),
        selection: models.photography.selection,
        sunset: models.sunset.windows.map((w) => [
            w.range,
            w.status,
            w.qualification,
            w.blockers,
            w.waitingValue,
            w.remainingLevel,
            w.remainingExtent,
        ]),
        sunsetSelection: {
            state: models.sunset.selection.state,
            windowRanges: models.sunset.selection.windowIds.map(
                (id) => models.sunset.windows.find((w) => w.id === id)?.range ?? null,
            ),
            activeRanges: models.sunset.selection.activeWindowIds.map(
                (id) => models.sunset.windows.find((w) => w.id === id)?.range ?? null,
            ),
            recordRanges: models.sunset.selection.recordWindowIds.map(
                (id) => models.sunset.windows.find((w) => w.id === id)?.range ?? null,
            ),
        },
    });
}
export type Applicability = {
    applicable: boolean;
    reasons: string[];
    references: {original: string; current: string; originalSupport: string[]; currentSupport: string[]}[];
    body: JournalContent;
    fusion: JournalAnalysis['fusion'];
    ai: AIAnalysisV2 | null;
    event: string;
};

export function assessPublishedContent(
    original: {body: JournalContent; analysis: JournalAnalysis; inputs: ComputationInputs},
    models: ModelArtifact,
    inputs: ComputationInputs,
    knowledge: KnowledgeSelection[] = original.analysis.knowledge,
): Applicability {
    const event = projectionEvent(models);
    const reasons: string[] = [];
    const analysis = JournalAnalysisSchema.safeParse(original.analysis);
    const fallback = (): Applicability => {
        const fusion = fuseJournalAnalysis(models.photography, models.sunset, null, inputs.parameters.fusion);
        return {applicable: false, reasons, body: createFoundation(models, fusion), fusion, ai: null, event, references: []};
    };
    if (!analysis.success || !analysis.data.ai || analysis.data.v2Audit?.protocolVersion !== JOURNAL_V2_PROTOCOL ||
        original.body?.mode !== 'ai' || analysis.data.promptVersion !== JOURNAL_PROMPT_VERSION) {
        reasons.push('missing-published-analysis');
        return fallback();
    }
    const saved = analysis.data;
    const authority = (input: ComputationInputs) => digest({...input, weatherContentIdentity: null});
    if (inputs.promptVersion !== JOURNAL_PROMPT_VERSION || authority(original.inputs) !== authority(inputs) ||
        digest(knowledge) !== inputs.knowledgeContentDigest || digest(saved.knowledge) !== original.inputs.knowledgeContentDigest)
        reasons.push('computation-authority-changed');
    if (digest(photographyJudgments(saved.models)) !== digest(photographyJudgments(models)))
        reasons.push('photography-judgment-changed');
    if (projectionEvent(saved.models) !== event)
        reasons.push('time-projection-changed');
    if (reasons.length) return fallback();

    const {ai: originalAI, v2Audit} = saved;
    const originalCheck = checkJournal(original.body, saved.models, saved.fusion, originalAI, saved.knowledge, v2Audit);
    if (!originalCheck.passed) {
        reasons.push(...originalCheck.issues);
        return fallback();
    }
    try {
        const {analysis: ai} = projectV2Analysis(originalAI!, models, knowledge, inputs.parameters.fusion);
        const body = applyEditorial({
            ...buildV2Foundation(models, ai, knowledge, original.body.knowledgeCoverage), fusion: ai.fusion,
        }, allCopies(original.body));
        reasons.push(...checkJournal(body, models, ai.fusion, ai, knowledge, v2Audit, true).issues);
        if (!reasons.length) return {applicable: true, reasons, references: [], body, fusion: ai.fusion, ai, event};
    } catch {
        reasons.push('analysis-structure');
    }
    return fallback();
}
