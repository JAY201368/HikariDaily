import { clock } from '../../../content/journal';
import type { EvidenceRange } from '../../../domain/photography/evidence-types';
import type { AIAnalysis, AIAnalysisWire, ModelArtifact, ScopedAIAnalysisWire } from './contracts';
import { rangesOverlap, type SupportIndex } from './evidence';
import type { QuantityReference, QuantityRequest, ReasonBinding, ScopedQuantityRequest, WireReason } from './quantity-contracts';
import { QuantityUnitError, SCOPED_REFERENCE_VERSION, ScopedQuantityRequestSchema } from './quantity-contracts';
import {
    bindQuantity, compileAnalysisQuantities, QUANTITY_INPUT_CONTRACT, quantityDisplayProfile, quantityEvidenceForScope, renderBlocks, resolveQuantity,
    quantityDigest, selectQuantityPrecision, weatherQuantityRanges, type QuantityContext,
} from './quantity-protocol';
import type { scopedReferenceCatalog, ReferenceScope } from './reference-scopes';
import { componentQuantities } from './quantities';
import type { RepairIssue } from './correction';

type IndexRun = number | [number, number];
function indexRuns(indices: number[]): IndexRun[] {
    const runs: IndexRun[] = [];
    for (const index of indices) {
        const previous = runs.at(-1);
        if (Array.isArray(previous) && previous[1] + 1 === index) previous[1] = index;
        else if (typeof previous === 'number' && previous + 1 === index) runs[runs.length - 1] = [previous, index];
        else runs.push(index);
    }
    return runs;
}
function dictionary<T>() {
    const rows: T[] = [];
    const indices = new Map<string, number>();
    return { rows, add(row: T) {
        const key = JSON.stringify(row);
        const index = indices.get(key);
        if (index !== undefined) return index;
        indices.set(key, rows.length);
        return rows.push(row) - 1;
    }};
}

const geometryFields = {
    f: ['level', 'score', 'coverageFraction', 'range.start', 'range.end'],
    d: ['azimuthRange.0', 'azimuthRange.1', 'score', 'coverageFraction'],
    c: ['elevationRange.0', 'elevationRange.1', 'score', 'knownScoreLowerBound'],
    t: ['level', 'remainingLevel', 'remainingMinutes', 'range.start', 'range.end'],
    e: ['solidAngleSr', 'skyFraction'],
    s: ['azimuthRange.0', 'azimuthRange.1', 'elevationRange.0', 'elevationRange.1'],
} satisfies Record<string, string[]>;
type GeometryKey = keyof typeof geometryFields;
const geometryLengths: Record<GeometryKey, number> = {f: 2, d: 3, c: 4, t: 2, e: 3, s: 4};
const segments = (path: string): QuantityReference['path'] => path.split('.').map(part => /^\d+$/u.test(part) ? Number(part) : part);
function physicalReference(key: GeometryKey, index: number[], model: ModelArtifact['sunset']): QuantityReference | undefined {
    const field = geometryFields[key][index.at(-1)!];
    if (index.length !== geometryLengths[key] || !field || index.some(value => !Number.isSafeInteger(value))) return;
    const [first, second, third] = index;
    const frame = model.sequence[first], window = model.windows[first];
    const root = first === 0 ? ['overall'] : first <= model.sequence.length ? ['sequence', first - 1] : ['windows', first - model.sequence.length - 1];
    const extent = second === 0 ? 'extent' : second === 1 ? 'remainingExtent' : null;
    let path: QuantityReference['path'];
    switch (key) {
        case 'f': if (!frame) return; path = ['sequence', first]; break;
        case 'd': if (!frame?.directions[second]) return; path = ['sequence', first, 'directions', second]; break;
        case 'c': if (!frame?.directions[second]?.cells[third]) return; path = ['sequence', first, 'directions', second, 'cells', third]; break;
        case 't': if (!window) return; path = ['windows', first]; break;
        case 'e':
        case 's':
            if (!extent || second === 1 && root[0] !== 'windows') return;
            path = [...root, extent, ...(key === 's' ? ['sectors', third] : [])]; break;
    }
    return {kind: 'sunset', id: 'sunset', path: [...path, ...segments(field)]};
}

const statistics = {v: 'value', n: 'min', x: 'max', m: 'mean'} as const;
function solarReferences(solar: ModelArtifact['solar']): QuantityReference['path'][] {
    const fields = ['sunrise', 'sunset', 'morningBlue', 'morningGolden', 'eveningGolden', 'eveningBlue'] as const;
    return fields.flatMap(field => {
        const path = (prefix: QuantityReference['path']) => field === 'sunrise' || field === 'sunset' ? [prefix]
            : [[...prefix, 'start'], [...prefix, 'end']];
        return [...path([field]), ...(solar.occurrences?.[field].flatMap((_, index) => path(['occurrences', field, index])) ?? [])];
    });
}

type Catalog = ReturnType<typeof scopedReferenceCatalog>;
function catalogContext(models: ModelArtifact, catalog: Catalog, scope: ReferenceScope, support: SupportIndex, physical: Set<string>): QuantityContext {
    const refs = catalog.get(scope)!;
    const context = {scope, ranges: catalog.rules.forScope(scope).ranges, factIds: [...refs.factIds], evidenceIds: [...refs.evidenceIds]};
    return {...context, availableEvidence: quantityEvidenceForScope(models, support, context, catalog.rules.facts.values(), physical)};
}

export function scopedQuantityCatalog(models: ModelArtifact, support: SupportIndex, catalog: Catalog) {
    const physical = new Set(models.sunset.evidenceIds);
    const contexts = catalog.scopes.map(scope => catalogContext(models, catalog, scope, support, physical));
    const facts = [...catalog.rules.facts.keys()];
    const factIndex = new Map(facts.map((id, i) => [id, i]));
    const masks = dictionary<IndexRun[]>(), evidenceSets = dictionary<IndexRun[]>(), weatherSets = dictionary<[number, IndexRun[]][]>();
    const fields = dictionary<[QuantityReference['kind'], string]>();
    const displays = dictionary<ReturnType<typeof quantityDisplayProfile>>();
    const groups: {refs: QuantityReference[]; choices: [number, number | string, number][]; eligible: Set<string>[]; id: string}[] = [];
    const weatherGroups = new Set(contexts.flatMap(context => context.evidenceIds));
    const weatherRanges = weatherQuantityRanges(models, support, weatherGroups);
    const weatherStatistics = new Map([...weatherGroups].map(id => {
        const local = models.evidence.series.find(row => row.id === support[id][0])?.pointId === models.sunset.input.pointId;
        return [id, local ? ['v'] : ['n','x','m']];
    }));
    const componentReads = new Map<Parameters<typeof componentQuantities>[1], ReturnType<typeof componentQuantities>>();
    const readComponent: typeof componentQuantities = (models, component) => {
        const quantities = componentReads.get(component) ?? componentQuantities(models, component);
        componentReads.set(component, quantities);
        return quantities;
    };
    const scopeKeys = contexts.map(({scope}) => `${scope.kind}:${scope.id}`);
    function add(kind: QuantityReference['kind'], id: string, paths: QuantityReference['path'][]) {
        const group: typeof groups[number] = {refs: [], choices: [], eligible: [], id};
        const candidateContexts = contexts.filter(context => context.factIds.includes(id));
        for (const path of paths) {
            const ref = {kind, id, path};
            // Numeric fields other than comparisons resolve to one program
            // value. Scope checks below use the same range/scope predicates.
            const candidates = candidateContexts.filter(({scope}) =>
                (kind !== 'window' || scope.kind !== 'tradeoff' || scope.id === id)
                && (kind !== 'sunset' || scope.kind === 'sunset' || path.at(-1) === 'level'));
            let resolved: ReturnType<typeof resolveQuantity> | undefined;
            const allowed = new Set<string>();
            for (const context of candidates) {
                try {
                    if (!resolved) resolved = resolveQuantity(ref, models, support, context, readComponent);
                    if (kind !== 'solar' && !resolved.snapshot.ranges.every(range =>
                        context.ranges.some(other => rangesOverlap(range, other)))) continue;
                    allowed.add(`${context.scope.kind}:${context.scope.id}`);
                } catch (error) {
                    if (!(error instanceof Error) || !/^quantity-[a-z-]+$/u.test(error.message)) throw error;
                }
            }
            if (!resolved || !allowed.size) continue;
            const {snapshot} = resolved;
            group.refs.push(ref);
            group.choices.push([
                fields.add([kind, path.join('.')]),
                snapshot.unit === 'clock' ? clock(new Date(snapshot.value).toISOString()) : snapshot.value,
                displays.add(quantityDisplayProfile(ref, snapshot)),
            ]);
            group.eligible.push(allowed);
        }
        if (group.refs.length) groups.push(group);
    }

    for (const [index] of models.photography.components.entries())
        add('component', `light:${index}`, Object.keys(QUANTITY_INPUT_CONTRACT.component.fields).map(field => [field]));
    for (const {id} of models.photography.opportunities) add('opportunity', id, [['level']]);
    for (const {id} of models.photography.windows)
        add('window', id, Object.keys(QUANTITY_INPUT_CONTRACT.window.fields).map(field => [field]));
    add('solar', 'solar', solarReferences(models.solar));
    const overallFields = ['level', 'score', 'coverageFraction', 'meanScoreLowerBound'];
    if (models.sunset.state !== 'unknown') overallFields.push('activeMinutes', 'colouredAreaMinutes', 'persistenceFactor');
    add('sunset', 'sunset', [
        ...overallFields.map(field => ['overall', field]),
        ...['level', 'score', 'frameScore', 'at', 'pressureHpa'].map(field => ['peak', field]),
        ['peak', 'azimuthRange', 0], ['peak', 'azimuthRange', 1], ['peak', 'elevationRange', 0], ['peak', 'elevationRange', 1],
    ]);
    const comparisonByScope = contexts.map(context => models.evidence.comparisons.flatMap((comparison, index) => {
        const time = Date.parse(comparison.validTime);
        return context.ranges.some(range => comparison.validRange ? rangesOverlap(comparison.validRange, range)
            : time >= Date.parse(range.start) && time < Date.parse(range.end))
            && catalog.rules.relevantEvidence(comparison.evidenceIds, context.ranges, context.scope.kind === 'sunset', context.availableEvidence)
            ? [index] : [];
    }));

    const weatherByScope = contexts.map(({ranges, evidenceIds}) => new Map(evidenceIds
        .flatMap(id => {
            const available = weatherRanges.get(id)?.flatMap((range, index) => range && ranges.some(other => rangesOverlap(range, other)) ? [index] : []);
            return available?.length ? [[id, available] as const] : [];
        }).sort(([a], [b]) => Number(a.slice(1)) - Number(b.slice(1)))));
    const choiceRows = dictionary<[number, number][]>();
    const promptScopes = contexts.map((context, index) => {
        const refs = catalog.get(context.scope)!;
        const scalarChoices = groups.flatMap(({eligible}, group) => {
            const indices = eligible.flatMap((scopes, i) => scopes.has(scopeKeys[index]) ? [i] : []);
            return indices.length ? [[group, indices.length === eligible.length ? -1 : masks.add(indexRuns(indices))] as [number, number]] : [];
        });
        // Group equal time masks, rather than repeating intervals for every field.
        const byTime = new Map<number, number[]>();
        for (const [id, indices] of weatherByScope[index]) {
            const timeMask = masks.add(indexRuns(indices));
            const alias = Number(id.slice(1));
            const rows = byTime.get(timeMask);
            if (rows) rows.push(alias);
            else byTime.set(timeMask, [alias]);
        }
        return [
            context.scope.id,
            masks.add(indexRuns(context.factIds.map(id => factIndex.get(id)!))),
            evidenceSets.add(indexRuns(context.evidenceIds.map(id => Number(id.slice(1))).sort((a, b) => a - b))),
            [...refs.knowledgeKeys],
            choiceRows.add(scalarChoices),
            weatherSets.add([...byTime].map(([time, rows]) => [time, indexRuns(rows)])),
            context.scope.kind === 'sunset' && context.ranges.length > 0,
            ['difference', 'threshold'].map(field => masks.add(indexRuns(comparisonByScope[index]
                .filter(comparison => models.evidence.comparisons[comparison][field as 'difference' | 'threshold'] !== null)))),
        ] as const;
    });

    const supportBySeries = new Map(Object.entries(support).filter(([id]) => /^s\d+$/u.test(id))
        .filter(([, ids]) => ids.length === 1).map(([id, ids]) => [ids[0], id]));
    const result = {
        prompt: {
            version: SCOPED_REFERENCE_VERSION,
            facts,
            weatherFacts: facts.filter(id => id.startsWith('weather:')).map(id => [id, supportBySeries.get(id.slice(8)) ?? null]),
            scopes: promptScopes, indices: masks.rows, evidenceSets: evidenceSets.rows, weatherSets: weatherSets.rows,
            scalarSets: choiceRows.rows, scalars: groups.map(group => [group.id, group.choices] as const),
            fields: fields.rows, displays: displays.rows, geometryFields,
            units: QUANTITY_INPUT_CONTRACT.units, proseLiteralPolicy: QUANTITY_INPUT_CONTRACT.proseLiteralPolicy,
        },
        reference(scope: ReferenceScope, id: string): QuantityReference | undefined {
            const scopeIndex = scopeKeys.indexOf(`${scope.kind}:${scope.id}`);
            if (scopeIndex < 0) return;
            const parts = /^q([a-z]?)(\d+)\.(\d+)(?:\.(\d+|[vnxm]))?(?:\.(\d+))?$/u.exec(id);
            if (!parts) return;
            const [, type, first, second, third, fourth] = parts;
            const indices = [first, second, third, fourth].filter(part => part !== undefined);
            if (indices.some(part => /^0\d/u.test(part))) return;
            if (type === 'x') {
                const field = (['difference', 'threshold'] as const)[Number(second)];
                if (indices.length !== 2 || !field || !comparisonByScope[scopeIndex].includes(Number(first))
                    || models.evidence.comparisons[Number(first)][field] === null) return;
                return {kind: 'comparison', id: `comparison:${first}`, path: [field]};
            }
            if (type === 'w') {
                const supportId = `s${first}`, sample = Number(second), statistic = statistics[third as keyof typeof statistics];
                if (!statistic || fourth !== undefined || !weatherStatistics.get(supportId)?.includes(third)
                    || !weatherByScope[scopeIndex].get(supportId)?.includes(sample)) return;
                return {kind: 'weather', id: supportId, path: [sample, statistic]};
            }
            if (type) {
                if (scope.kind !== 'sunset' || !Object.hasOwn(geometryFields, type)) return;
                return physicalReference(type as GeometryKey, indices.map(Number), models.sunset);
            }
            if (indices.length !== 2) return;
            const group = groups[Number(first)], index = Number(second);
            return group?.eligible[index]?.has(scopeKeys[scopeIndex]) ? group.refs[index] : undefined;
        },
    };
    return {...result, repairChoices(scope: ReferenceScope, selected: string[], cited: string[]) {
        const index = scopeKeys.indexOf(`${scope.kind}:${scope.id}`);
        if (index < 0) return [];
        const context = contexts[index];
        const scalar = groups.flatMap((group, groupIndex) => group.eligible.flatMap((allowed, choice) => allowed.has(scopeKeys[index])
            ? [{id: `q${groupIndex}.${choice}`, owner: group.id, field: fields.rows[group.choices[choice][0]][1]}] : []));
        const matching = new Set(selected.flatMap(id => {
            const match = /^q(\d+)\.(\d+)$/u.exec(id);
            const choice = match && groups[Number(match[1])]?.choices[Number(match[2])];
            return choice ? [fields.rows[choice[0]][1]] : [];
        }));
        // Keep the original selectors, then alternatives for the same fields or
        // the block's cited facts. Compact choices avoid rebroadcasting the catalog.
        const nearby = scalar.filter(option => matching.has(option.field) || cited.includes(option.owner)).slice(0, 16);
        const weather = selected.flatMap(id => {
            const match = /^qw(\d+)\./u.exec(id);
            if (!match) return [];
            const series = new Set(support[`s${match[1]}`] ?? []);
            const target = models.evidence.series.find(row => series.has(row.id));
            return [...weatherByScope[index]].flatMap(([row, samples]) => {
                if (target && !support[row].some(id => models.evidence.series.some(series => series.id === id && series.field === target.field))) return [];
                return samples.slice(0, 2).map(sample => `qw${row.slice(1)}.${sample}.${weatherStatistics.get(row)?.[0]}`);
            }).slice(0, 8);
        });
        const describe = (id: string) => {
            const ref = result.reference(scope, id);
            if (!ref) return [];
            try {
                const {snapshot} = resolveQuantity(ref, models, support, context, readComponent);
                const evidence = ref.kind === 'weather' ? [ref.id] : context.evidenceIds.filter(id => support[id]?.some(series => snapshot.evidenceIds.includes(series)));
                return [{
                    id, field: snapshot.field, value: snapshot.value, unit: snapshot.unit, nativePrecision: snapshot.precision,
                    ranges: snapshot.ranges, displays: quantityDisplayProfile(ref, snapshot),
                    factId: context.factIds.includes(ref.id) ? ref.id : null,
                    evidenceIds: evidence,
                }];
            } catch (error) {
                if (error instanceof Error && /^quantity-[a-z-]+$/u.test(error.message)) return [];
                throw error;
            }
        };
        return [...new Set([...selected, ...nearby.map(item => item.id), ...weather])].flatMap(describe);
    }};
}

/** Bind each assertion independently so one invalid display cannot hide other
 * typed failures. The caller still owns the wire's structural validation. */
export function bindScopedReason(
    scope: ReferenceScope, reason: unknown, models: ModelArtifact, support: SupportIndex, catalog: ReturnType<typeof scopedQuantityCatalog>,
    references: Catalog, factIds: string[] | null, evidenceIds: string[] | null,
): {issues: RepairIssue[]; binding: ReasonBinding | null} {
    if (!Array.isArray(reason)) return {issues: [], binding: null};
    const issues: RepairIssue[] = [];
    const context = {scope, ranges: references.rules.forScope(scope).ranges, factIds: factIds ?? [], evidenceIds: evidenceIds ?? []};
    const bound = reason.map((block, blockIndex) => ({
        explanation: typeof block?.explanation === 'string' ? block.explanation : '',
        quantities: (Array.isArray(block?.quantities) ? block.quantities : []).flatMap((value: unknown, index: number) => {
            const parsed = ScopedQuantityRequestSchema.safeParse(value);
            if (!parsed.success) return [];
            const request = parsed.data, field = ['reason', blockIndex, 'quantities', index];
            const ref = catalog.reference(scope, request.id);
            if (!ref) {
                issues.push({code: 'quantity-scope-reference', field: [...field, 'id'], received: request});
                return [];
            }
            if (factIds === null || evidenceIds === null) return [];
            try {
                const resolved = resolveQuantity(ref, models, support, context);
                const {precision, ...display} = request.display;
                return [bindQuantity({ref, display: {...display, precision: precision ?? selectQuantityPrecision(ref, resolved.snapshot, display)}}, resolved)];
            } catch (error) {
                const code = error instanceof Error && /^quantity-[a-z-]+$/u.test(error.message) ? error.message : 'quantity-invalid';
                issues.push({code, field: [...field, 'display'], received: request,
                    ...(error instanceof QuantityUnitError ? {detail: error.guidance} : {})});
                return [];
            }
        }),
    }));
    const renderedReason = renderBlocks(bound);
    if (!issues.length && renderedReason.length > (scope.kind === 'tradeoff' ? 400 : 600))
        issues.push({code: 'quantity-reason-length', field: ['reason'], received: reason});
    return {issues, binding: issues.length || factIds === null || evidenceIds === null ? null : {
        scope, blocks: bound, renderedReason, renderedDigest: quantityDigest(renderedReason),
    }};
}

export function inspectScopedQuantities(...args: Parameters<typeof bindScopedReason>): RepairIssue[] {
    return bindScopedReason(...args).issues;
}

export function compileScopedAnalysis(
    wire: ScopedAIAnalysisWire, models: ModelArtifact, support: SupportIndex, catalog: ReturnType<typeof scopedQuantityCatalog>,
): AIAnalysis {
    const reason = (scope: ReferenceScope, blocks: ScopedAIAnalysisWire['sunset']['reason'], factIds: string[], evidenceIds: string[]): WireReason => {
        const ranges: EvidenceRange[] = scope.kind === 'sunset' ? models.sunset.evaluationRanges : models.photography.windows
            .filter(window => scope.kind === 'opportunity' ? window.opportunityId === scope.id : window.id === scope.id).map(window => window.range);
        return blocks.map((block, blockIndex) => ({
            explanation: block.explanation,
            quantities: block.quantities.map((request: ScopedQuantityRequest, quantityIndex): QuantityRequest => {
                const location = `${scope.id}/reason[${blockIndex}]/quantities[${quantityIndex}]`;
                const ref = catalog.reference(scope, request.id);
                if (!ref) throw new Error(`quantity-scope-reference:${location}/ref`);
                const {precision, ...display} = request.display;
                if (precision !== null) return {ref, display: {...display, precision}};
                try {
                    const {snapshot} = resolveQuantity(ref, models, support, {scope, ranges, factIds, evidenceIds});
                    return {ref, display: {...display, precision: selectQuantityPrecision(ref, snapshot, display)}};
                } catch (error) {
                    if (error instanceof QuantityUnitError) throw new QuantityUnitError(error.guidance, location + '/display');
                    const code = error instanceof Error && /^quantity-[a-z-]+$/u.test(error.message) ? error.message : 'quantity-invalid';
                    throw new Error(`${code}:${location}`);
                }
            }),
        }));
    };
    const cited = (item: ScopedAIAnalysisWire['sunset'] | ScopedAIAnalysisWire['opportunities'][number]) =>
        [...item.factIds, ...item.factors.flatMap(factor => factor.factIds)];
    const canonical = {
        ...wire, schemaVersion: 'journal-ai-analysis-v2' as const,
        opportunities: wire.opportunities.map(item => ({
            ...item, reason: reason({kind: 'opportunity', id: item.id}, item.reason, cited(item), item.evidenceIds),
        })),
        sunset: {...wire.sunset, reason: reason({kind: 'sunset', id: 'sunset'}, wire.sunset.reason, cited(wire.sunset), wire.sunset.evidenceIds)},
        tradeoffs: wire.tradeoffs.map(item => ({
            ...item, reason: reason({kind: 'tradeoff', id: item.windowId}, item.reason, item.factIds, item.evidenceIds),
        })),
        referenceVersion: SCOPED_REFERENCE_VERSION,
    } satisfies AIAnalysisWire & {referenceVersion: typeof SCOPED_REFERENCE_VERSION};
    return compileAnalysisQuantities(canonical, models, support);
}
