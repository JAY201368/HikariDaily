import 'server-only';
import { allCopies, applyEditorial, createFoundation } from '../../../content/journal';
import { projectEvidencePhotography } from '../../../domain/photography/time-projection';
import { projectPhysicalSunset } from '../../../domain/photography/sunset-physics/time-projection';
import { DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS } from '../../../domain/photography/evidence-types';
import { fuseJournalAnalysis } from '../../../domain/photography/fusion';
import { digest } from '../store/contracts';
import { JournalAnalysisSchema, ReadableJournalPromptVersionSchema, JOURNAL_PROMPT_VERSION, type JournalAnalysis, type JournalContent, type KnowledgeSelection, type ModelArtifact } from '../generation/contracts';
import { checkJournal, projectPublishedV2Analysis } from '../generation/validation';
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

type PublishedOriginal = {body: JournalContent; analysis: JournalAnalysis; inputs: ComputationInputs};
export type VerifiedPublishedOriginal = PublishedOriginal & {
    savedAuthorityDigest: string;
    savedJudgmentsDigest: string;
    originalIssues: readonly string[];
};

export function normalizeReadablePromptVersion(inputs: ComputationInputs): ComputationInputs {
    return ReadableJournalPromptVersionSchema.safeParse(inputs.promptVersion).success
        ? {...inputs, promptVersion: JOURNAL_PROMPT_VERSION} : inputs;
}

const authority = (inputs: ComputationInputs) => digest({...normalizeReadablePromptVersion(inputs), weatherContentIdentity: null});

function parsePublishedAnalysis(original: PublishedOriginal) {
    const analysis = JournalAnalysisSchema.safeParse(original.analysis);
    if (!analysis.success || !analysis.data.ai || analysis.data.v2Audit?.protocolVersion !== JOURNAL_V2_PROTOCOL ||
        original.body?.mode !== 'ai' || !ReadableJournalPromptVersionSchema.safeParse(analysis.data.promptVersion).success ||
        analysis.data.promptVersion !== original.inputs.promptVersion)
        return null;
    return analysis.data;
}

function checkPublishedOriginal(body: JournalContent, saved: JournalAnalysis) {
    return checkJournal(body, saved.models, saved.fusion, saved.ai, saved.knowledge, saved.v2Audit, false, saved.promptVersion).issues;
}

export function verifyPublishedOriginal(original: PublishedOriginal): VerifiedPublishedOriginal | {invalidReasons: string[]} {
    const saved = parsePublishedAnalysis(original);
    if (!saved) return {invalidReasons: ['missing-published-analysis']};
    if (digest(saved.knowledge) !== original.inputs.knowledgeContentDigest)
        return {invalidReasons: ['computation-authority-changed']};
    return {
        ...original,
        savedAuthorityDigest: authority(original.inputs),
        savedJudgmentsDigest: digest(photographyJudgments(saved.models)),
        originalIssues: checkPublishedOriginal(original.body, saved),
    };
}

export function assessPublishedContent(
    original: PublishedOriginal,
    models: ModelArtifact,
    inputs: ComputationInputs,
    knowledge: KnowledgeSelection[] = original.analysis.knowledge,
    verified?: VerifiedPublishedOriginal,
): Applicability {
    const event = projectionEvent(models);
    const reasons: string[] = [];
    const cached = verified?.body === original.body && verified.analysis === original.analysis && verified.inputs === original.inputs
        ? verified : undefined;
    const saved = cached ? cached.analysis : parsePublishedAnalysis(original);
    const fallback = (): Applicability => {
        const fusion = fuseJournalAnalysis(models.photography, models.sunset, null, inputs.parameters.fusion);
        return {applicable: false, reasons, body: createFoundation(models, fusion), fusion, ai: null, event, references: []};
    };
    if (!saved) {
        reasons.push('missing-published-analysis');
        return fallback();
    }
    if (!ReadableJournalPromptVersionSchema.safeParse(inputs.promptVersion).success || (cached?.savedAuthorityDigest ?? authority(original.inputs)) !== authority(inputs) ||
        digest(knowledge) !== inputs.knowledgeContentDigest || (!cached && digest(saved.knowledge) !== original.inputs.knowledgeContentDigest))
        reasons.push('computation-authority-changed');
    if ((cached?.savedJudgmentsDigest ?? digest(photographyJudgments(saved.models))) !== digest(photographyJudgments(models)))
        reasons.push('photography-judgment-changed');
    if (reasons.length) return fallback();

    const {ai: originalAI, v2Audit} = saved;
    const originalIssues = cached?.originalIssues ?? checkPublishedOriginal(original.body, saved);
    if (originalIssues.length) {
        reasons.push(...originalIssues);
        return fallback();
    }
    try {
        const ai = projectPublishedV2Analysis(originalAI!, models, inputs.parameters.fusion);
        const body = applyEditorial({
            ...buildV2Foundation(models, ai, knowledge, original.body.knowledgeCoverage), fusion: ai.fusion,
        }, structuredClone(allCopies(original.body)));
        reasons.push(...checkJournal(body, models, ai.fusion, ai, knowledge, v2Audit, true).issues);
        if (!reasons.length) return {applicable: true, reasons, references: [], body, fusion: ai.fusion, ai, event};
    } catch {
        reasons.push('analysis-structure');
    }
    return fallback();
}
