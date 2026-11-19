import {factsFor, GENRES, sectionPlan} from '../../../content/journal';
import {finalizeReaderSections} from '../../../content/journal/editorial';
import {promptAliases} from './aliases';
import {analysisBlockId, sectionBlockId, valueAt, type CorrectionCall, type CorrectionDraft, type RepairIssue} from './correction';
import type {SupportIndex} from './evidence';
import {freeQuantityExplanationIssues} from './quantity-protocol';
import {scopedReferenceInspector, type scopedReferenceCatalog} from './reference-scopes';
import {inspectScopedQuantities, type scopedQuantityCatalog} from './scoped-quantities';
import type {GenerationExecution} from './service';
import {analysisReasonIssues, editorialCopyIssues, editorialKnowledgeIssues, editorialScope} from './validation';

const string = (value: unknown): value is string => typeof value === 'string';
const strings = (value: unknown) => Array.isArray(value) ? value.filter(string) : [];
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const indexedStrings = (value: unknown) => array(value).map(item => string(item) ? item : '');
const eligibleWindows = (models: GenerationExecution['models']) => models.photography.windows.filter(
    window => window.qualification === 'eligible' && !window.short && window.status !== 'past',
);
function proseDetails(received: string, field: RepairIssue['field'], check: (text: string) => string[]) {
    const codes = check(received);
    const sentences = received.match(/[^。！？\n]+[。！？]?/gu) ?? [];
    return codes.map(code => ({
        code, field, received,
        ...(sentences.length > 1 ? {detail: {offendingSentences: sentences.filter(sentence => check(sentence).includes(code))}} : {}),
    }));
}

export function inspectAnalysisDraft(
    x: GenerationExecution, draft: CorrectionDraft, aliases: ReturnType<typeof promptAliases>,
    references: ReturnType<typeof scopedReferenceCatalog>, quantities: ReturnType<typeof scopedQuantityCatalog>,
) {
    const {models, supportIndex, knowledge} = x;
    const refInspector = scopedReferenceInspector(references, knowledge, supportIndex, aliases.id);
    const canonicalIds = (value: unknown) => aliases.decode(strings(value)) as string[];
    for (const scope of references.scopes) {
        const block = draft.blocks.get(analysisBlockId(scope.kind, aliases.id(scope.id)))!;
        const rule = references.rules.forScope(scope);
        const window = scope.kind === 'tradeoff' ? references.rules.windows.get(scope.id) : undefined;
        for (const {value} of block.originals) {
            const factIds = valueAt(value, ['factIds']), factors = valueAt(value, ['factors']);
            const evidenceIds = valueAt(value, ['evidenceIds']);
            refInspector.check(scope, {
                factIds: indexedStrings(factIds), evidenceIds: indexedStrings(evidenceIds),
                knowledgeKeys: indexedStrings(valueAt(value, ['knowledgeKeys'])),
                factors: array(factors).map(factor => ({factIds: indexedStrings(valueAt(factor, ['factIds']))})),
            }, scope.id, (_scope, issue) => {
                if (issue.received !== '') block.issues.push(issue);
            });
            const recognizedFacts = [...canonicalIds(factIds), ...array(factors).flatMap(factor => canonicalIds(valueAt(factor, ['factIds'])))];
            const reason = valueAt(value, ['reason']);
            block.issues.push(...inspectScopedQuantities(scope, reason, models, supportIndex, quantities, references,
                Array.isArray(factIds) ? recognizedFacts : null, Array.isArray(evidenceIds) ? canonicalIds(evidenceIds) : null));
            for (const [index, part] of array(reason).entries()) {
                const explanation = valueAt(part, ['explanation']);
                if (string(explanation)) block.issues.push(...proseDetails(explanation, ['reason', index, 'explanation'], text => [
                    ...freeQuantityExplanationIssues(text),
                    ...analysisReasonIssues(text, models, scope.kind === 'opportunity' ? scope.id : window?.opportunityId ?? null,
                        window ? [window.range] : undefined, scope.kind === 'sunset' ? [] : recognizedFacts.filter(rule.fact)),
                ]));
            }
            const physicalLevel = valueAt(value, ['physicalLevel']);
            if (scope.kind === 'sunset' && typeof physicalLevel === 'number' && models.sunset.overall.level === null)
                block.issues.push({code: 'unknown-sunset-promoted', field: ['physicalLevel'], received: physicalLevel, detail: {allowed: [null]}});
        }
    }
    const allowed = new Set(eligibleWindows(models).map(window => aliases.id(window.id)));
    const preferences = draft.blocks.get('preferences')!;
    for (const [index, id] of array(preferences.originals[0]?.value).entries())
        if (string(id) && !allowed.has(id)) preferences.issues.push({code: 'ineligible-preference', field: [index], received: id});
}

export function inspectEditorialDraft(x: GenerationExecution, draft: CorrectionDraft, aliases: ReturnType<typeof promptAliases>) {
    const byKey = new Map(x.knowledge.map(entry => [aliases.id(entry.key), entry.key]));
    const duplicateGroups = new Map<string, {blockId: string; full: string}[]>();
    for (const {id} of sectionPlan(x.models)) {
        const block = draft.blocks.get(sectionBlockId(id))!;
        for (const {value} of block.originals) {
            for (const [index, key] of array(valueAt(value, ['knowledgeKeys'])).entries()) {
                if (string(key)) for (const code of editorialKnowledgeIssues(id, byKey.get(key) ?? '', x.models, x.knowledge))
                    block.issues.push({code, field: ['knowledgeKeys', index], received: key});
            }
            const short = valueAt(value, ['short']), full = valueAt(value, ['full']);
            const finalized = finalizeReaderSections([{id, short: string(short) ? short : '', full: string(full) ? full : ''}]).sections[0];
            for (const [variant, raw] of [['short', short], ['full', full]] as const) {
                if (!string(raw)) continue;
                const normalized = finalized[variant];
                const issues = proseDetails(normalized, [variant], text => editorialCopyIssues(text, x.models))
                    .map(issue => ({...issue, received: raw}));
                block.issues.push(...issues);
            }
            if (string(short) && string(full) && finalized.short === finalized.full)
                block.issues.push({code: 'short-full-duplicate', field: ['full'], received: full});
            const genre = GENRES.find(g => id.startsWith(`${g}:`));
            if (genre && !id.endsWith(':timing') && string(full)) {
                const key = JSON.stringify([genre, finalized.full]);
                const group = duplicateGroups.get(key) ?? [];
                if (!group.some(item => item.blockId === block.id)) group.push({blockId: block.id, full});
                duplicateGroups.set(key, group);
            }
        }
    }
    for (const group of duplicateGroups.values()) {
        if (group.length < 2) continue;
        const keep = group.find(item => !draft.blocks.get(item.blockId)!.issues.length) ?? group[0];
        for (const {blockId, full} of group)
            if (blockId !== keep.blockId) draft.blocks.get(blockId)!.issues.push({
                code: 'duplicated-manual', field: ['full'], received: full, detail: {matchesBlock: keep.blockId},
            });
    }
}

export function correctionIssueCodes(draft: CorrectionDraft, support: SupportIndex) {
    const canonical = (id: string) => support[id]?.length === 1 && /^(?:o|w|f|k|p|e)\d+$/u.test(id) ? support[id][0] : id;
    return [...new Set([...draft.blocks.values()].flatMap(block => block.issues.map(issue => {
        const scope = canonical(block.identity?.value ?? block.id);
        const field = issue.field.map((part, index) => typeof part === 'number' ? `[${part}]` : (index ? '/' : '') + part).join('');
        const location = issue.code === 'quantity-scope-reference' ? field.replace(/\/id$/u, '/ref') : field;
        const isReference = ['factIds', 'factors', 'evidenceIds', 'knowledgeKeys'].includes(String(issue.field[0]));
        if (isReference && string(issue.received))
            return `${issue.code}:${scope}/${canonical(issue.received)}`;
        return `${issue.code}:${scope}${location ? '/' + location : ''}`;
    })))];
}

function failedBlocks(correction: CorrectionCall) {
    return correction.failed.map(block => ({
        blockId: block.id, kind: block.kind, originals: block.originals, issues: block.issues,
    }));
}

export function analysisRepairInput(
    x: GenerationExecution, correction: CorrectionCall, aliases: ReturnType<typeof promptAliases>,
    references: ReturnType<typeof scopedReferenceCatalog>, quantities: ReturnType<typeof scopedQuantityCatalog>,
) {
    const scopes = new Map(references.scopes.map(scope => [analysisBlockId(scope.kind, aliases.id(scope.id)), scope]));
    const usedFacts = new Set<string>(), usedKnowledge = new Set<string>(), usedEvidence = new Set<string>();
    const blocks = failedBlocks(correction);
    const projections = blocks.filter(block => scopes.has(block.blockId)).map(block => {
        const scope = scopes.get(block.blockId)!;
        const refs = references.get(scope)!;
        for (const id of refs.factIds) usedFacts.add(id);
        for (const id of refs.knowledgeKeys) usedKnowledge.add(id);
        // Evidence identifiers depend on the facts cited within this block.
        const selected = block.originals.flatMap(({value}) => array(valueAt(value, ['reason'])).flatMap(
            part => array(valueAt(part, ['quantities'])).flatMap(selection => strings([valueAt(selection, ['id'])])),
        ));
        const cited = block.originals.flatMap(({value}) => [
            ...strings(valueAt(value, ['factIds'])),
            ...array(valueAt(value, ['factors'])).flatMap(factor => strings(valueAt(factor, ['factIds']))),
        ]);
        const scopeRule = references.rules.forScope(scope);
        const canonicalCites = (aliases.decode(cited) as string[]).filter(scopeRule.fact);
        const evidenceWithoutWeatherFact = scopeRule.evidence(canonicalCites.filter(id => !id.startsWith('weather:')));
        const availableQuantities = quantities.repairChoices(scope, selected, canonicalCites);
        const factScopedEvidence = quantities.prompt.weatherFacts.filter(([fact, evidence]) => fact && evidence && refs.factIds.has(fact) && refs.evidenceIds.has(evidence));
        for (const id of refs.evidenceIds) usedEvidence.add(id);
        const window = scope.kind === 'tradeoff' ? references.rules.windows.get(scope.id) : undefined;
        return {
            blockId: block.blockId, scope, ranges: scopeRule.ranges,
            factIds: [...refs.factIds], knowledgeKeys: [...refs.knowledgeKeys],
            evidenceIds: [...refs.evidenceIds].filter(id => evidenceWithoutWeatherFact(x.supportIndex[id])),
            factScopedEvidence, quantities: availableQuantities,
            opportunity: scope.kind === 'opportunity' ? references.rules.opportunities.get(scope.id)?.title : null,
            window: window ? {range: window.range, remainingRange: window.remainingRange, status: window.status, qualification: window.qualification} : null,
        };
    });
    const bySeries = new Map(x.models.evidence.series.map(row => [row.id, row]));
    const evidence = [...usedEvidence].flatMap(id => {
        const row = bySeries.get(x.supportIndex[id][0]);
        return row ? [{id, field: row.field, unit: row.unit, model: row.model, scope: row.pointId === x.models.sunset.input.pointId ? 'observer' : 'spatial'}] : [];
    });
    return {
        draftDigest: correction.draftDigest, blocks,
        source: aliases.encode({
            asOf: x.models.photography.assessedAt, projections, risks: x.models.photography.risks,
            ...(blocks.some(block => block.kind === 'preferences') ? {allowedWindowIds: eligibleWindows(x.models).map(window => window.id)} : {}),
            facts: [...usedFacts].map(id => {
                const {kind, text, range} = references.rules.facts.get(id)!;
                return {id, kind, text, range};
            }),
            evidence, knowledge: x.knowledge.filter(entry => usedKnowledge.has(entry.key)).map(({key, entry}) => ({key, title: entry.title, text: entry.text})),
        }),
    };
}

export function editorialRepairInput(x: GenerationExecution, correction: CorrectionCall, aliases: ReturnType<typeof promptAliases>) {
    const blocks = failedBlocks(correction);
    const wanted = new Set(blocks.filter(block => block.kind === 'section').map(block => block.blockId));
    const sections = sectionPlan(x.models).filter(section => wanted.has(sectionBlockId(section.id)));
    const facts = new Set(sections.flatMap(section => section.factIds));
    const eligible = new Set<string>();
    const plan = sections.map(section => {
        const knowledgeKeys = x.knowledge.filter(entry => !editorialKnowledgeIssues(
            section.id, entry.key, x.models, x.knowledge,
        ).length).map(entry => entry.key);
        for (const key of knowledgeKeys) eligible.add(key);
        const {opportunityIds} = editorialScope(section.id, x.models);
        const related = new Set(x.models.photography.windows.filter(window =>
            opportunityIds.includes(window.opportunityId)).map(window => window.id));
        return {
            ...section, knowledgeKeys,
            mainWindowIds: x.fusion.mainWindowIds.filter(id => related.has(id)),
            waitingWindowIds: x.fusion.waitingWindowIds.filter(id => related.has(id)),
            recordWindowIds: x.fusion.recordWindowIds.filter(id => related.has(id)),
        };
    });
    const windows = new Set(plan.flatMap(section => [...section.mainWindowIds, ...section.waitingWindowIds, ...section.recordWindowIds]));
    return {
        draftDigest: correction.draftDigest, blocks,
        source: aliases.encode({
            asOf: x.models.photography.assessedAt, risks: x.models.photography.risks, unknowns: x.body.unknowns,
            sections: plan,
            facts: factsFor(x.models).filter(fact => facts.has(fact.id)).map(({id, kind, text, range}) => ({id, kind, text, range})),
            windows: x.models.photography.windows.filter(window => windows.has(window.id)).map(
                ({id, range, remainingRange, status, qualification}) => ({id, range, remainingRange, status, qualification}),
            ),
            knowledge: x.knowledge.filter(entry => eligible.has(entry.key)).map(({key, entry}) => ({key, title: entry.title, text: entry.text})),
        }),
    };
}
