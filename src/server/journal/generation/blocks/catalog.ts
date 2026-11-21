import { factsFor } from '../../../../content/journal';
import { digest } from '../../store/contracts';
import type { KnowledgeSelection, ModelArtifact } from '../contracts';
import { scopedWeatherSummary, summarizeModels } from '../evidence';
import { scopedReferenceCatalog, type ReferenceScope } from '../reference-scopes';
import { scopedQuantityCatalog } from '../scoped-quantities';
import { editorialKnowledgeIssues } from '../validation';
import { BLOCK_VERSIONS, assertBlockManifest, isPreferredWindow, sortedUnique, type BlockManifest, type BlockSpec, type BlockKey } from './manifest';

export type CatalogEntry = { value: unknown; sourceDigest: string };
export type BlockCatalog = {
    version: typeof BLOCK_VERSIONS.catalog;
    blockKey: BlockKey;
    scope: ReferenceScope | null;
    factKeys: Record<string, string>;
    knowledgeKeys: Record<string, string>;
    evidenceKeys: string[];
    evidenceNeedsFacts: Record<string, string[][]>;
    preferredWindowKeys: Record<string, string>;
    entryIds: string[];
    catalogDigest: string;
};
type Entries = Record<string, CatalogEntry>;
const prefixed = (prefix: string, index: number | string) => `${prefix}:${index}`;
const aliases = (prefix: string, ids: readonly string[]) => Object.fromEntries(sortedUnique(ids).map((id, i) => [`${prefix}${i}`, id]));
export const scopedKnowledgeKey = ({genre, key}: Pick<KnowledgeSelection, 'genre' | 'key'>) => `${genre}:${key}`;
export function scopeFor(block: BlockSpec): ReferenceScope | null {
    if (block.kind === 'opportunity') return {kind: 'opportunity', id: block.objectId};
    if (block.kind === 'window') return {kind: 'tradeoff', id: block.objectId};
    if (block.kind === 'sunset') return {kind: 'sunset', id: block.objectId};
    return null;
}

export function createBlockCatalogs(manifest: BlockManifest, models: ModelArtifact, knowledge: KnowledgeSelection[]) {
    assertBlockManifest(manifest);
    if (digest(knowledge) !== manifest.knowledge.selectionDigest || models.evidence.id !== manifest.models.weather
        || models.photography.inputHash !== manifest.models.photography || models.sunset.input.hash !== manifest.models.sunset
        || digest(models.solar) !== manifest.models.solar)
        throw new Error('block-catalog-source');
    const {input, supportIndex} = summarizeModels(models);
    const weather = scopedWeatherSummary(input);
    const references = scopedReferenceCatalog(models, knowledge, supportIndex);
    const quantities = scopedQuantityCatalog(models, supportIndex, references);
    const entries: Entries = Object.create(null);
    const add = (id: string, value: unknown, sourceDigest?: string) => {
        if (!Object.hasOwn(entries, id)) entries[id] = {value, sourceDigest: sourceDigest ?? digest(value)};
        return id;
    };
    const sourceSeries = new Map(models.evidence.series.map(row => [row.id, row]));
    const sourceHashes = new Map(models.evidence.series.map(row => [row.id, digest(row)]));
    const weatherById = new Map(weather.weather.map(row => [row.id, row]));
    const weatherIds = new Map<string, string[]>();
    function weatherEntries(id: string) {
        const cached = weatherIds.get(id);
        if (cached) return cached;
        const row = weatherById.get(id);
        if (!row) throw new Error('block-weather-entry');
        const vectorIndex = row.timeVector;
        if (vectorIndex === undefined) throw new Error('block-weather-vector');
        const vector = input.timeVectors[vectorIndex];
        const source = sourceSeries.get(supportIndex[id][0])!;
        const {sourceId, provider, dataset, model, upstreamLineage, attributionUrl} = source;
        const ids = [
            add(prefixed('weather', id), row, digest([...supportIndex[id]].sort().map(id => [id, sourceHashes.get(id)]))),
            add(prefixed('times', vectorIndex), vector),
            add(`source:${sourceId}:${model}`, {sourceId, provider, dataset, model, upstreamLineage, attributionUrl}),
            ...vector.map(i => add(prefixed('time', i), weather.timeIndex[i])),
            ...row.fetchedAtIndices.map(i => add(prefixed('fetch', i), weather.fetchTimeIndex[i])),
        ];
        weatherIds.set(id, ids);
        return ids;
    }
    const factById = new Map(factsFor(models).map(fact => [fact.id, fact]));
    const groupForSeries = new Map(Object.entries(supportIndex).filter(([id]) => /^s\d+$/u.test(id))
        .flatMap(([alias, ids]) => ids.map(id => [id, alias] as const)));
    const factEntry = (id: string) => {
        const key = prefixed('fact', id);
        if (Object.hasOwn(entries, key)) return key;
        const fact = factById.get(id);
        if (!fact) throw new Error('block-fact-entry');
        const {evidenceIds, ...rest} = fact;
        const groups = sortedUnique(evidenceIds.flatMap(id => groupForSeries.get(id) ?? []));
        return add(key, {...rest, support: groups}, digest({fact, refs: evidenceIds.filter(id => sourceHashes.has(id)).map(id => sourceHashes.get(id))}));
    };
    const knowledgeByScope = new Map(knowledge.map(entry => [scopedKnowledgeKey(entry), entry]));
    if (knowledgeByScope.size !== knowledge.length) throw new Error('block-knowledge-duplicate-scope');
    const knowledgeEntries = (id: string, genre: BlockSpec['genre']) => {
        if (!genre) throw new Error('block-knowledge-genre');
        const scoped = scopedKnowledgeKey({key: id, genre});
        const entry = knowledgeByScope.get(scoped);
        if (!entry) throw new Error('block-knowledge-scope');
        const signature = digest(entry.entry);
        const sharedKey = prefixed('knowledge', id);
        if (entries[sharedKey] && entries[sharedKey].sourceDigest !== signature) throw new Error('block-knowledge-authority');
        const shared = add(sharedKey, {
            text: entry.entry.text, topics: entry.entry.topics, sourceId: entry.entry.source.id, version: entry.entry.source.version, chunkId: entry.entry.id,
        }, signature);
        const selection = add(prefixed('knowledge-scope', scoped), {genre, opportunityIds: entry.opportunityIds, windowIds: entry.windowIds}, digest(entry));
        return [shared, selection];
    };
    const {prompt} = quantities;
    const indices = (mask: number) => prompt.indices[mask].flatMap(value =>
        typeof value === 'number' ? [value] : Array.from({length: value[1] - value[0] + 1}, (_, index) => value[0] + index));
    const quantityRules = add('quantity:definitions', {weatherTupleDefinitions: input.weatherTupleDefinitions,
        comparisonTupleDefinitions: weather.comparisonTupleDefinitions, units: prompt.units, proseLiteralPolicy: prompt.proseLiteralPolicy});
    function quantityEntries(scope: ReferenceScope, evidenceKeys: string[]) {
        const row = prompt.scopes.find(([id]) => id === scope.id);
        if (!row) throw new Error('block-quantity-entry');
        const [, , , , scalar, weatherSet, geometry, comparisonMasks] = row;
        const ids = [quantityRules];
        // Keep original numbered selectors. Each leaf carries exactly the choices
        // for this scope, and a batch transmits common dictionary entries once.
        const scalarScope = prompt.scalarSets[scalar].map(([group, mask]) => {
            const [owner, choices] = prompt.scalars[group];
            const selected = mask === -1 ? choices.map((_, i) => i) : indices(mask);
            ids.push(add(prefixed('scalar-owner', group), owner));
            for (const choice of selected) {
                const [field, , display] = choices[choice];
                ids.push(add(prefixed('scalar', `${group}.${choice}`), choices[choice]),
                    add(prefixed('field', field), prompt.fields[field]),
                    add(prefixed('display', display), prompt.displays[display]));
            }
            return [group, mask === -1 ? -1 : prompt.indices[mask]];
        });
        const weatherScope = prompt.weatherSets[weatherSet].map(([mask, groups]) => [prompt.indices[mask], groups]);
        const comparisonScope = comparisonMasks.map(mask => prompt.indices[mask]);
        for (const index of new Set(comparisonMasks.flatMap(indices))) {
            const [id, set, , , time] = weather.comparisons[index];
            const support = input.supportSets[(set as {supportSet: number}).supportSet];
            ids.push(add(prefixed('comparison', index), [id, support, ...weather.comparisons[index].slice(2)], digest(models.evidence.comparisons[index])),
                add(prefixed('time', time as number), weather.timeIndex[time as number]), ...support.flatMap(weatherEntries));
        }
        if (geometry) ids.push(add('sunset:geometry', {fields: prompt.geometryFields, physical: input.physical, textIndex: input.textIndex,
            extentIndex: input.extentIndex, directionIndex: input.directionIndex, physicalSupport: input.supportSets[input.physicalSupport.supportSet]},
        models.sunset.input.hash), ...input.supportSets[input.physicalSupport.supportSet].flatMap(weatherEntries));
        return [...ids, ...evidenceKeys.flatMap(weatherEntries), add(prefixed('selectors', scope.id), {scope, scalarScope, weatherScope, geometry, comparisonScope,
            weatherFacts: prompt.weatherFacts.filter(([fact]) => references.get(scope)!.factIds.has(fact as string))})];
    }
    const windows = new Map(models.photography.windows.map(w => [w.id, w]));
    const opportunities = new Map(models.photography.opportunities.map(o => [o.id, o]));
    const catalogs: Record<string, BlockCatalog> = Object.create(null);
    for (const block of manifest.blocks) {
        const scope = scopeFor(block);
        const refs = scope ? references.get(scope)! : null;
        const factIds = refs ? [...refs.factIds] : block.kind === 'section' ? [...block.factIds, 'day'] : ['day'];
        if (block.kind === 'section') factIds.push(...block.windowIds, ...[...factById.keys()].filter(id => id.startsWith('risk:')));
        const evidenceKeys = sortedUnique(refs ? [...refs.evidenceIds] : []);
        const factKeys = aliases('f', factIds);
        const rule = scope && scope.kind !== 'sunset' ? references.rules.forScope(scope) : null;
        const withoutWeather = rule?.evidence([]);
        const conditional = withoutWeather ? evidenceKeys.filter(id => !withoutWeather(supportIndex[id])) : [];
        const weatherFacts = conditional.length ? Object.entries(factKeys).flatMap(([alias, id]) =>
            id.startsWith('weather:') ? [{alias, allows: rule!.evidence([id])}] : []) : [];
        // Each otherwise unsupported source must be backed by at least one selected fact.
        // This retains groups that need different weather facts for different sources.
        const evidenceNeedsFacts = Object.fromEntries(conditional.map(id => {
            const options = supportIndex[id].filter(source => !withoutWeather!([source])).map(source =>
                weatherFacts.filter(fact => fact.allows([source])).map(fact => fact.alias));
            return [id, [...new Map(options.map(facts => [facts.join(','), facts])).values()]];
        }));
        const knowledgeIds = refs ? [...refs.knowledgeKeys]
            : block.kind === 'section' ? knowledge.filter(entry => !editorialKnowledgeIssues(block.objectId, entry.key, models, knowledge).length).map(k => k.key) : [];
        const preferred = block.kind === 'preferences'
            ? block.windowIds.filter(id => isPreferredWindow(windows.get(id)!)) : [];
        const objectEntries = block.kind === 'opportunity' || block.kind === 'window' || block.kind === 'preferences' ? [
            ...block.opportunityIds.map(id => {
                const o = opportunities.get(id)!;
                return add(prefixed('opportunity', id), {id, genre: o.genre, goal: o.goal, title: o.title, action: o.action, alternative: o.alternative,
                    kind: o.kind, level: o.level, windowIds: o.windowIds, reasons: o.reasons, unknowns: o.unknowns, approximations: o.approximations});
            }),
            ...block.windowIds.map(id => {
                const w = windows.get(id)!;
                return add(prefixed('window', id), {id, opportunityId: w.opportunityId, genre: w.genre, range: w.range, status: w.status,
                    remainingRange: w.remainingRange, remainingMinutes: w.remainingMinutes, qualification: w.qualification, selection: w.selection,
                    short: w.short, level: w.level, reasons: w.reasons, blockers: w.blockers, astronomicalRanges: w.astronomicalRanges});
            }),
        ] : [];
        if (block.kind === 'sunset') objectEntries.push(add('sunset:status', {state: models.sunset.state, ranges: models.sunset.evaluationRanges,
            overall: models.sunset.overall.level, peak: models.sunset.peak, unknowns: models.sunset.unknowns, selection: models.sunset.selection}));
        const entryIds = sortedUnique([...objectEntries, ...factIds.map(factEntry), ...knowledgeIds.flatMap(id => knowledgeEntries(id, block.genre)),
            ...(scope ? quantityEntries(scope, evidenceKeys) : [])]);
        const draft = {version: BLOCK_VERSIONS.catalog, blockKey: block.blockKey, scope,
            factKeys, knowledgeKeys: aliases('k', knowledgeIds), evidenceKeys, evidenceNeedsFacts,
            preferredWindowKeys: aliases('w', preferred), entryIds};
        const catalogDigest = digest({version: draft.version, blockKey: block.blockKey, scope, facts: sortedUnique(factIds),
            knowledge: sortedUnique(knowledgeIds), preferred: sortedUnique(preferred), evidenceKeys, evidenceNeedsFacts,
            entries: entryIds.map(id => [id, entries[id].sourceDigest, digest(entries[id].value)])});
        catalogs[block.blockKey] = {...draft, catalogDigest};
    }
    return {catalogs, entries, supportIndex, references, quantities};
}
export type BlockCatalogs = ReturnType<typeof createBlockCatalogs>;
