import { cleanPublicData } from '../../../../content/journal/copy-policy';
import { normalizeAstronomicalReason } from '../../../../domain/photography/fusion/astronomical-prose';
import { digest } from '../../store/contracts';
import type { ModelArtifact } from '../contracts';
import { unsafeProse } from './analysis';
import type { JournalV2ItemCheckpoint, RationaleCheckpoint } from './checkpoint-port';
import {
    AIAnalysisV2Schema, rationaleTextLimits,
    type AIAnalysisV2, type AuthoredRationale, type EditorialPlan, type JournalV2Audit, type RationaleId, type RationalePayload,
} from './contracts';
import { JournalV2EngineError } from './validate';

export function rationaleCheckpoint(items: readonly JournalV2ItemCheckpoint[], id: RationaleId): RationaleCheckpoint | undefined {
    return items.find((item): item is RationaleCheckpoint => item.kind === 'analysis' && item.itemKey === id);
}

export function validRationaleText(id: RationaleId, text: unknown): text is string {
    const {min, max} = rationaleTextLimits(id);
    return typeof text === 'string' && text.trim().length >= min && text.length <= max && !unsafeProse(text);
}

export function rationaleVersion(entry: AuthoredRationale, stored?: RationaleCheckpoint) {
    const revision = stored?.revision ?? 0;
    const payload: RationalePayload = stored?.payload ?? {text: entry.text};
    // Revision zero uses the previously stored review proof format.
    const contentDigest = revision === 0 ? digest(entry) : digest(payload);
    if (stored && (stored.contentDigest !== contentDigest || (revision === 0
        ? entry.text !== payload.text || payload.opportunities
        : !validRationaleText(entry.id, payload.text)))) throw new JournalV2EngineError('JOURNAL_V2_INVALID_RATIONALE', [entry.id]);
    return {payload, state: stored?.state ?? 'ACCEPTED', repairCount: stored?.repairCount ?? 0,
        subject: {sectionId: entry.id, revision, contentDigest}};
}

function scopedWindows(plan: EditorialPlan, entry: AuthoredRationale) {
    return plan.windows.filter(window => window.key !== null && entry.windowKeys.includes(window.key));
}

function rawReason(values: readonly string[], min: number, max: number, id: RationaleId) {
    let phrase = '';
    for (const value of values) {
        const cleaned = cleanPublicData(value).trim();
        const next = phrase + cleaned;
        if (!cleaned || cleaned === '来源文字未通过内容检查。' || next.length > max ||
            cleanPublicData(next) !== next || unsafeProse(next)) continue;
        phrase = next;
    }
    if (phrase) return phrase.length >= min ? phrase : `模型依据为「${phrase}」。`;
    if (id === 'analysis:sunset') return '晚霞模型未提供可展示的判断依据。';
    return id.startsWith('analysis:window:') ? '摄影模型未提供可展示的时段依据。' : '摄影模型未提供可展示的目标依据。';
}

export function fallbackRationale(models: ModelArtifact, plan: EditorialPlan, entry: AuthoredRationale): RationalePayload {
    const {id} = entry;
    const {min, max} = rationaleTextLimits(id);
    if (entry.kind === 'sunset-reason')
        return {text: rawReason(models.sunset.reasons, min, max, id)};
    if (entry.kind === 'window-note') {
        const window = models.photography.windows.find(w => w.id === scopedWindows(plan, entry)[0]?.windowId);
        if (window) return {text: rawReason(window.reasons.map(reason =>
            normalizeAstronomicalReason(reason, [window.range], models.photography.astronomicalRanges)), min, max, id)};
    }
    if (entry.kind === 'goal-reason') {
        const scoped = new Set(scopedWindows(plan, entry).map(window => window.opportunityId));
        const opportunities = models.photography.opportunities.filter(opportunity => scoped.has(opportunity.id));
        const reasonsFor = (opportunity: (typeof opportunities)[number]) => {
            const ranges = models.photography.windows.filter(window => opportunity.windowIds.includes(window.id)).map(window => window.range);
            return opportunity.reasons.map(reason => normalizeAstronomicalReason(reason, ranges, models.photography.astronomicalRanges));
        };
        if (opportunities.length) {
            const representative = opportunities.reduce((best, candidate) => candidate.level > best.level ? candidate : best);
            return {
                text: rawReason(reasonsFor(representative), min, max, id),
                opportunities: opportunities.map(opportunity => ({id: opportunity.id, text: rawReason(reasonsFor(opportunity), min, 600, id)})),
            };
        }
    }
    throw new JournalV2EngineError('JOURNAL_V2_INVALID_RATIONALE_FALLBACK', [id]);
}

/** Apply the final display reasons while retaining the frozen scoring and ordering. */
export function projectDisplayRationales(
    frozen: AIAnalysisV2, plan: EditorialPlan, models: ModelArtifact, items: readonly JournalV2ItemCheckpoint[],
) {
    const rationales: JournalV2Audit['rationales'] = {};
    const goalText = new Map<string, string>(), windowText = new Map<string, string>(), opportunities = new Map<string, string>();
    const windowNotes = new Map<string, string>();
    let editionAngle = frozen.editionAngle, sunsetReason = frozen.sunset.reason;
    for (const entry of plan.authoredRationales) {
        const stored = rationaleCheckpoint(items, entry.id);
        const {payload, state, repairCount, subject} = rationaleVersion(entry, stored);
        if (state !== 'ACCEPTED' && state !== 'FALLBACK_READY')
            throw new JournalV2EngineError('JOURNAL_V2_INVALID_RATIONALE', [entry.id]);
        rationales[entry.id] = {revision: subject.revision, contentDigest: subject.contentDigest, repairCount, state};
        if (!stored) continue;
        if (state === 'FALLBACK_READY') {
            if (entry.kind === 'edition-angle' || digest(fallbackRationale(models, plan, entry)) !== subject.contentDigest)
                throw new JournalV2EngineError('JOURNAL_V2_INVALID_RATIONALE_FALLBACK', [entry.id]);
        } else if (payload.opportunities || subject.revision === 0) {
            throw new JournalV2EngineError('JOURNAL_V2_INVALID_RATIONALE', [entry.id]);
        }
        switch (entry.kind) {
            case 'edition-angle': editionAngle = payload.text; break;
            case 'sunset-reason': sunsetReason = payload.text; break;
            case 'goal-reason': {
                const windows = scopedWindows(plan, entry);
                const goal = windows[0]?.goal;
                if (!goal) throw new JournalV2EngineError('JOURNAL_V2_INVALID_RATIONALE', [entry.id]);
                goalText.set(goal, payload.text);
                for (const opportunity of payload.opportunities ?? windows.map(window => ({id: window.opportunityId, text: payload.text})))
                    opportunities.set(opportunity.id, opportunity.text);
                break;
            }
            case 'window-note': {
                const window = scopedWindows(plan, entry)[0];
                if (!window?.key) throw new JournalV2EngineError('JOURNAL_V2_INVALID_RATIONALE', [entry.id]);
                windowText.set(window.windowId, payload.text);
                windowNotes.set(window.key, payload.text);
                break;
            }
        }
    }

    const analysis = AIAnalysisV2Schema.parse({
        ...frozen, editionAngle,
        goals: frozen.goals.map(goal => ({...goal, reason: goalText.get(goal.goal) ?? goal.reason})),
        windowNotes: frozen.windowNotes.map(note => ({...note, reason: windowNotes.get(note.windowId) ?? note.reason})),
        opportunities: frozen.opportunities.map(row => ({...row, reason: opportunities.get(row.id) ?? row.reason})),
        windows: frozen.windows.map(row => ({...row, reason: windowText.get(row.windowId) ?? row.reason})),
        sunset: {...frozen.sunset, reason: sunsetReason},
        fusion: {
            ...frozen.fusion,
            opportunities: frozen.fusion.opportunities.map(row => ({...row, reason: opportunities.get(row.id) ?? row.reason})),
            ...(frozen.fusion.windowDecisions && {windowDecisions: frozen.fusion.windowDecisions.map(row =>
                ({...row, reason: windowText.get(row.windowId) ?? row.reason}))}),
            sunset: {...frozen.fusion.sunset, reason: sunsetReason},
        },
    });
    return {analysis, rationales};
}
