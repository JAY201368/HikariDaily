import { GENRES, MANUAL_PARTS, sectionPlan } from '../../../../content/journal';
import { digest } from '../../store/contracts';
import type { ActiveSiteConfig } from '../../model/config';
import type { KnowledgeSnapshot, ModelArtifact } from '../contracts';

export const BLOCK_VERSIONS = {
    manifest: 'journal-block-manifest-v1',
    catalog: 'journal-block-catalog-v3',
    context: 'journal-group-context-v5',
    factSheet: 'journal-block-facts-v1',
    wire: 'journal-block-draft-v1',
    analysisPrompt: 'journal-block-analysis-v4',
    editorialPrompt: 'journal-block-editorial-v3',
    compiler: 'journal-block-compiler-v1',
    validator: 'journal-block-validator-v1',
    editorial: 'journal-editorial-plan-v1',
    review: 'journal-review-v1',
} as const;

export type BlockKind = 'opportunity' | 'window' | 'sunset' | 'preferences' | 'section';
export type BlockKey = `opportunity:${string}` | `window:${string}` | 'sunset' | 'preferences' | `section:${string}`;
export type BlockStage = 'analysis' | 'editorial';
type Genre = ModelArtifact['photography']['opportunities'][number]['genre'];
export type BlockSpec = {
    blockKey: BlockKey; kind: BlockKind; objectId: string; stage: BlockStage; groupId: string; required: true;
    dependencies: BlockKey[]; opportunityIds: string[]; windowIds: string[]; judgments: string[]; genre: Genre | null;
    /** Consumer order and exact fixed fact envelope from sectionPlan. */
    rank: number; factIds: string[];
    wireVersion: typeof BLOCK_VERSIONS.wire; compilerVersion: typeof BLOCK_VERSIONS.compiler; validatorVersion: typeof BLOCK_VERSIONS.validator;
};

type SafeConfig = Pick<ActiveSiteConfig, 'version' | 'profileId' | 'profileRevision' | 'model' | 'timeoutMs' | 'maxInFlightPerRun'> &
    ({provider: 'codex-subscription'; effort: string} | {provider: 'openai-compatible'; outputMode: Extract<ActiveSiteConfig, {provider:'openai-compatible'}>['outputMode']});
export type PlanningConfig = SafeConfig;
export function planningConfig(config: ActiveSiteConfig): PlanningConfig {
    const {version, profileId, profileRevision, model, timeoutMs, maxInFlightPerRun} = config;
    const safe = {version, profileId, profileRevision, model, timeoutMs, maxInFlightPerRun};
    return config.provider === 'codex-subscription'
        ? {...safe, provider: config.provider, effort: config.effort}
        : {...safe, provider: config.provider, outputMode: config.outputMode};
}
export type RunIdentity = {
    generationRunId: string;
    originalTargetId: string;
    evidenceId: string;
    claimedAtMs: number;
};
export const JOURNAL_RUN_DURATION_MS = 30 * 60 * 1000;
export type BlockManifest = ReturnType<typeof createBlockManifest>;
export const stableCompare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
export const sortedUnique = (values: readonly string[]) => [...new Set(values)].sort(stableCompare);
export const opportunityKey = (id: string): BlockKey => id.startsWith('opportunity:') ? id as BlockKey : `opportunity:${id}`;
export const windowKey = (id: string): BlockKey => id.startsWith('window:') ? id as BlockKey : `window:${id}`;
export const sectionKey = (id: string): BlockKey => `section:${id}`;
export const isPreferredWindow = (window: ModelArtifact['photography']['windows'][number]) =>
    window.status !== 'past' && window.qualification === 'eligible' && !window.short;

export function createBlockManifest(models: ModelArtifact, run: RunIdentity, config: PlanningConfig, knowledge: KnowledgeSnapshot) {
    if (!/^[A-Za-z0-9:_-]{1,128}$/u.test(run.generationRunId) || !run.originalTargetId || !run.evidenceId
        || !Number.isSafeInteger(run.claimedAtMs) || !Number.isSafeInteger(run.claimedAtMs + JOURNAL_RUN_DURATION_MS))
        throw new Error('block-run-identity');
    const {photography, sunset, evidence} = models;
    if (new Date(Date.parse(photography.assessedAt) + 8 * 3600_000).toISOString().slice(0, 10) !== evidence.target.localDate)
        throw new Error('block-run-local-date');
    const {opportunities, windows} = photography;
    const byOpportunity = new Map(opportunities.map(o => [o.id, o]));
    const byWindow = new Map(windows.map(w => [w.id, w]));
    if (byOpportunity.size !== opportunities.length || byWindow.size !== windows.length ||
        opportunities.some(o => o.windowIds.length !== new Set(o.windowIds).size || o.windowIds.some(id => byWindow.get(id)?.opportunityId !== o.id)) ||
        windows.some(w => !byOpportunity.get(w.opportunityId)?.windowIds.includes(w.id) || byOpportunity.get(w.opportunityId)?.genre !== w.genre))
        throw new Error('block-domain-coverage');
    const versions = {wireVersion: BLOCK_VERSIONS.wire, compilerVersion: BLOCK_VERSIONS.compiler, validatorVersion: BLOCK_VERSIONS.validator};
    const blocks: BlockSpec[] = [];
    function add(value: Omit<BlockSpec, keyof typeof versions | 'required'>) {
        blocks.push({...value, ...versions, required: true});
    }
    const analysis = {stage: 'analysis', dependencies: [], factIds: [], rank: 0} as const;
    for (const o of [...opportunities].sort((a, b) => stableCompare(a.id, b.id))) {
        const groupId = opportunityKey(o.id);
        add({...analysis, dependencies: [], factIds: [], blockKey: groupId, kind: 'opportunity', objectId: o.id, groupId,
            opportunityIds: [o.id], windowIds: sortedUnique(o.windowIds), judgments: [], genre: o.genre});
        for (const id of sortedUnique(o.windowIds)) {
            add({...analysis, dependencies: [], factIds: [], blockKey: windowKey(id), kind: 'window', objectId: id, groupId,
                opportunityIds: [o.id], windowIds: [id], judgments: [], genre: o.genre});
        }
    }
    add({...analysis, dependencies: [], factIds: [], blockKey: 'sunset', kind: 'sunset', objectId: 'sunset', groupId: 'analysis:sunset',
        opportunityIds: [], windowIds: [], judgments: ['sunset-physics'], genre: null});
    add({...analysis, dependencies: [], factIds: [], blockKey: 'preferences', kind: 'preferences', objectId: 'preferences', groupId: 'analysis:preferences',
        opportunityIds: [], windowIds: sortedUnique(windows.filter(isPreferredWindow).map(w => w.id)), judgments: ['window-preference'], genre: null});
    const fullWindowSections = new Set(['headline', 'lead', 'timeline']);
    const sections = sectionPlan(models);
    if (sections.filter(s => !s.id.startsWith('goal:')).length !== 26) throw new Error('block-fixed-section-coverage');
    for (const [rank, {id, factIds}] of sections.entries()) {
        const [prefix, suffix] = id.split(':');
        const matched = opportunities.filter(o => fullWindowSections.has(id) || (prefix === 'goal' ? o.goal === suffix : o.genre === prefix));
        const opportunityIds = sortedUnique(matched.map(o => o.id));
        const windowIds = sortedUnique(matched.flatMap(o => o.windowIds));
        const genre = matched[0]?.genre && !fullWindowSections.has(id) ? matched[0].genre
            : (GENRES.find(item => item === prefix) ?? null);
        const consumesSelection = fullWindowSections.has(id) || prefix === 'goal' || ['advice', 'timing', 'alternative'].includes(suffix);
        const consumesOpportunity = consumesSelection || suffix === 'light' || suffix === 'composition' || suffix === 'operation';
        const dependencies: BlockKey[] = [
            ...(consumesOpportunity ? opportunityIds.map(opportunityKey) : []),
            ...(consumesSelection ? [...windowIds.map(windowKey), 'preferences' as const] : []),
            ...(id === 'sunset' ? ['sunset' as const] : []),
        ].sort(stableCompare);
        const groupId = fullWindowSections.has(id) ? 'editorial:main-line'
            : ['light', 'sunset'].includes(id) ? `editorial:${id}`
            : prefix === 'goal' || ['advice', 'timing', 'alternative'].includes(suffix) ? `editorial:${genre}:outlook`
            : `editorial:${genre}:${suffix}`;
        if (suffix && prefix !== 'goal' && suffix !== 'advice' && !MANUAL_PARTS.some(part => part === suffix))
            throw new Error('block-section-duty');
        add({blockKey: sectionKey(id), kind: 'section', objectId: id, stage: 'editorial', groupId, dependencies, rank, factIds: [...factIds],
            opportunityIds: consumesOpportunity ? opportunityIds : [], windowIds: consumesSelection ? windowIds : [], genre, judgments: consumesSelection ? [fullWindowSections.has(id) ? 'edition-window-selection' : `genre-selection:${genre}`] : id === 'sunset' ? ['sunset-physics'] : []});
    }
    blocks.sort((a, b) => stableCompare(a.blockKey, b.blockKey));
    const groups = sortedUnique(blocks.map(b => b.groupId)).map(groupId => ({
        groupId, stage: blocks.find(b => b.groupId === groupId)!.stage, blockKeys: blocks.filter(b => b.groupId === groupId).map(b => b.blockKey),
    }));
    const manifest = {
        version: BLOCK_VERSIONS.manifest, versions: BLOCK_VERSIONS, run: {...run}, deadlineMs: run.claimedAtMs + JOURNAL_RUN_DURATION_MS,
        configuration: {...config}, knowledge: structuredClone(knowledge), target: {...evidence.target}, timeZone: 'Asia/Shanghai' as const, asOf: photography.assessedAt,
        models: {weather: evidence.id, solar: digest(models.solar), photography: photography.inputHash, sunset: sunset.input.hash,
            photographyVersion: photography.modelVersion, photographyParameters: photography.parameterVersion,
            sunsetVersion: sunset.modelVersion, sunsetParameters: sunset.parameterVersion, sunsetMethod: sunset.methodVersion},
        blocks, groups,
    };
    assertBlockGraph(blocks);
    return {...manifest, manifestDigest: digest(manifest)};
}

export function assertBlockManifest(manifest: BlockManifest) {
    const {manifestDigest, ...body} = manifest;
    if (manifest.version !== BLOCK_VERSIONS.manifest || digest(body) !== manifestDigest) throw new Error('block-manifest-digest');
    assertBlockGraph(manifest.blocks);
}

export function assertBlockGraph(blocks: readonly BlockSpec[]) {
    const byKey = new Map(blocks.map(block => [block.blockKey, block]));
    if (byKey.size !== blocks.length) throw new Error('block-duplicate-key');
    const visiting = new Set<BlockKey>(), visited = new Set<BlockKey>();
    function visit(key: BlockKey) {
        if (visited.has(key)) return;
        const block = byKey.get(key);
        if (!block || visiting.has(key)) throw new Error('block-dependency-graph');
        visiting.add(key);
        for (const dependency of block.dependencies) visit(dependency);
        visiting.delete(key);
        visited.add(key);
    }
    for (const key of byKey.keys()) visit(key);
}
