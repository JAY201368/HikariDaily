import 'server-only';
import { allCopies, applyEditorial, createFoundation, factsFor } from '../../../content/journal';
import { projectEvidencePhotography } from '../../../domain/photography/time-projection';
import { projectPhysicalSunset } from '../../../domain/photography/sunset-physics/time-projection';
import { DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS } from '../../../domain/photography/evidence-types';
import { fuseJournalAnalysis } from '../../../domain/photography/fusion';
import { readingRange } from '../../../domain/photography/evidence-sampling';
import { digest } from '../store/contracts';
import { summarizeModels, type SupportIndex } from '../generation/evidence';
import { migrateAnalysisQuantityReferences } from '../generation/quantity-protocol';
import { validateAIAnalysis, validateEditorial, checkJournal } from '../generation/validation';
import type {
    AIAnalysis,
    JournalAnalysis,
    JournalContent,
    KnowledgeSelection,
    ModelArtifact,
} from '../generation/contracts';
import type { ComputationInputs } from '../store/reuse';
export const APPLICABILITY_VERSION = 'journal-applicability-v1';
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
    const { projectedAt: _p, ...photography } = projectEvidencePhotography(
        models.photography,
        now,
        inputs?.parameters.photography ?? DEFAULT_EVIDENCE_PHOTOGRAPHY_PARAMETERS,
    );
    const { projectedAt: _s, ...sunset } = projectPhysicalSunset(models.sunset, now);
    return {
        ...models,
        photography,
        sunset,
    };
}
/** Stable events exclude continuously decreasing duration and the wall clock. */
export function projectionEvent(models: ModelArtifact) {
    return digest({
        windows: models.photography.windows.map((w) => [w.id, w.status, w.short, w.qualification]),
        selection: models.photography.selection,
        sunset: models.sunset.windows.map((w) => [
            w.range,
            w.status,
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
const seriesKey = (models: ModelArtifact, id: string) => {
    const s = models.evidence.series.find((s) => s.id === id);
    if (!s) return null;
    const point = models.evidence.samplingPlan.points.find((p) => p.id === s.pointId);
    return digest({
        source: s.sourceId,
        provider: s.provider,
        dataset: s.dataset,
        model: s.model,
        point,
        field: s.field,
        pressure: s.pressureHpa,
        unit: s.unit,
        statistic: s.temporalSemantics,
        nativeStep: s.nativeStepSeconds,
        outputStep: s.outputStepSeconds,
        derivation: s.derivation,
        supportRanges: s.samples.map((sample) => ({
            validTime: sample.validTime,
            range: readingRange(s, sample),
        })),
    });
};
export type ReferenceMigration = {
    original: string;
    current: string;
    originalSupport: string[];
    currentSupport: string[];
};
/** Resolve old sN with the old index first; map semantic support sets uniquely,
 * then find the current alias. Array ordinal alone never grants a reference. */
export function migrateReferences(original: JournalAnalysis, current: ModelArtifact) {
    const currentSupport = summarizeModels(current).supportIndex;
    const mapping = new Map<string, string>();
    const migrations: ReferenceMigration[] = [];
    const byKey = new Map<string, string[]>();
    for (const series of current.evidence.series) {
        const key = seriesKey(current, series.id)!;
        byKey.set(key, [...(byKey.get(key) ?? []), series.id]);
    }
    for (const series of original.models.evidence.series) {
        const key = seriesKey(original.models, series.id)!;
        const matches = byKey.get(key) ?? [];
        if (matches.length === 1) mapping.set(series.id, matches[0]);
    }
    const sameSet = (a: string[], b: string[]) =>
        a.length === b.length && [...a].sort().every((v, i) => v === [...b].sort()[i]);
    const evidence = (id: string) => {
        const old = original.models.evidence.series.some((s) => s.id === id)
            ? [id]
            : original.supportIndex[id];
        if (!old?.length) throw Error('reference-unresolved');
        const mapped = old.map((i) => mapping.get(i));
        if (mapped.some((i) => !i)) throw Error('reference-ambiguous');
        const ids = mapped as string[];
        const matches =
            current.evidence.series.some((s) => s.id === id) && old.length === 1
                ? [mapping.get(id)!]
                : Object.entries(currentSupport)
                      .filter(([, values]) => sameSet(values, ids))
                      .map(([alias]) => alias);
        if (matches.length !== 1) throw Error('reference-ambiguous');
        migrations.push({
            original: id,
            current: matches[0],
            originalSupport: old,
            currentSupport: ids,
        });
        return matches[0];
    };
    const oldFacts = new Map(factsFor(original.models).map((f) => [f.id, f]));
    const newFacts = factsFor(current);
    const fact = (id: string) => {
        if (id.startsWith('weather:')) {
            const mapped = mapping.get(id.slice(8));
            if (!mapped) throw Error('fact-unresolved');
            return `weather:${mapped}`;
        }
        if (!oldFacts.has(id) || !newFacts.some((f) => f.id === id)) throw Error('fact-unresolved');
        const a = oldFacts.get(id)!;
        const b = newFacts.find((f) => f.id === id)!;
        if (digest(a.range) !== digest(b.range) || a.kind !== b.kind)
            throw Error('fact-scope-changed');
        return id;
    };
    const ai: AIAnalysis | null = original.ai
        ? {
              ...original.ai,
              opportunities: original.ai.opportunities.map((o) => ({
                  ...o,
                  evidenceIds: o.evidenceIds.map(evidence),
                  factIds: o.factIds.map(fact),
                  factors: o.factors.map((f) => ({ ...f, factIds: f.factIds.map(fact) })),
              })),
              sunset: {
                  ...original.ai.sunset,
                  evidenceIds: original.ai.sunset.evidenceIds.map(evidence),
                  factIds: original.ai.sunset.factIds.map(fact),
                  factors: original.ai.sunset.factors.map((f) => ({
                      ...f,
                      factIds: f.factIds.map(fact),
                  })),
              },
              tradeoffs: original.ai.tradeoffs.map((t) => ({ ...t, factIds: t.factIds.map(fact) })),
              preferredWindowIds: original.ai.preferredWindowIds.filter((id) =>
                  current.photography.windows.some(
                      (w) =>
                          w.id === id &&
                          w.qualification === 'eligible' &&
                          !w.short &&
                          w.status !== 'past',
                  ),
              ),
          }
        : null;
    const quantityAwareAI = ai
        ? migrateAnalysisQuantityReferences(
              ai,
              original.models,
              current,
              original.supportIndex,
              currentSupport,
              { fact, evidence },
          )
        : null;
    return {
        ai: quantityAwareAI,
        supportIndex: currentSupport,
        migrations,
        fact,
    };
}
export type Applicability = {
    applicable: boolean;
    reasons: string[];
    references: ReferenceMigration[];
    body: JournalContent;
    fusion: JournalAnalysis['fusion'];
    ai: AIAnalysis | null;
    event: string;
};
export function assessPublishedContent(
    original: {
        body: JournalContent;
        analysis: JournalAnalysis;
        inputs: ComputationInputs;
    },
    models: ModelArtifact,
    inputs: ComputationInputs,
    knowledge: KnowledgeSelection[] = original.analysis.knowledge,
): Applicability {
    const event = projectionEvent(models);
    const reasons: string[] = [];
    const analysis = original.analysis;
    const sameConfig = (i: ComputationInputs) => {
        const { weatherContentIdentity: _w, ...rest } = i;
        return rest;
    };
    if (digest(sameConfig(original.inputs)) !== digest(sameConfig(inputs)))
        reasons.push('computation-authority-changed');
    if (digest(photographyJudgments(analysis.models)) !== digest(photographyJudgments(models)))
        reasons.push('photography-judgment-changed');
    let references: ReferenceMigration[] = [];
    let ai: AIAnalysis | null = null;
    let fusion = fuseJournalAnalysis(
        models.photography,
        models.sunset,
        null,
        inputs.parameters.fusion,
    );
    let body = createFoundation(models, fusion, [], 'empty');
    try {
        const migrated = migrateReferences(analysis, models);
        references = migrated.migrations;
        ai = migrated.ai;
        reasons.push(
            ...(ai
                ? validateAIAnalysis(ai, models, knowledge, migrated.supportIndex)
                : ['missing-published-analysis']),
        );
        fusion = fuseJournalAnalysis(
            models.photography,
            models.sunset,
            ai,
            inputs.parameters.fusion,
        );
        const sections = allCopies(original.body).map((section) => ({
            ...section,
            factIds: section.factIds.map(migrated.fact),
        }));
        const timeChanged = projectionEvent(analysis.models) !== event;
        const temporal =
            /现在|当前|接下来|随后|马上|即刻|即将|还(?:有|剩|可)|剩余|再等|分钟|小时|正在|已经|已结束/u;
        // Typed quantities have already checked the original time assertion.
        // Only their authored explanation still needs the conservative prose check.
        const analysisProse = ai?.quantityProtocol
            ? ai.quantityProtocol.reasons.flatMap((binding) =>
                  binding.blocks.map((block) => block.explanation),
              )
            : ai
              ? [
                    ...ai.opportunities.map((o) => o.reason),
                    ai.sunset.reason,
                    ...ai.tradeoffs.map((t) => t.reason),
                ]
              : [];
        if (
            timeChanged &&
            [
                ...sections.flatMap((s) => [s.short, s.full]),
                ...analysisProse,
            ].some((text) => temporal.test(text))
        )
            reasons.push('temporal-copy-expired');
        // Free prose is preserved exactly, structured fact/risk/time envelopes are current.
        body = applyEditorial(
            createFoundation(models, fusion, knowledge, original.body.knowledgeCoverage),
            sections,
        );
        reasons.push(...validateEditorial({ sections }, models, knowledge));
        reasons.push(...checkJournal(body, models, fusion, ai, knowledge).issues);
    } catch (error) {
        reasons.push(error instanceof Error ? error.message : 'reference-unresolved');
    }
    if (reasons.length) {
        ai = null;
        fusion = fuseJournalAnalysis(
            models.photography,
            models.sunset,
            null,
            inputs.parameters.fusion,
        );
        body = createFoundation(models, fusion, [], 'empty');
    }
    return {
        applicable: !reasons.length,
        reasons: [...new Set(reasons)],
        references,
        body,
        fusion,
        ai,
        event,
    };
}
