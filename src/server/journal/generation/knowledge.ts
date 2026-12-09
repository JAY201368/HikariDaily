/**
 * 文件作用：在日刊准备阶段检索并冻结公开摄影知识，校验快照能否复用、引用是否生效及其适用范围。
 *
 * 模块调用关系：
 * - 上游调用方：generation/store、service、persistence，V3 的 validate，日刊调度器和读版器。
 * - 下游依赖：workspace/knowledge 与 retrieval 提供检索和来源权威，generation/contracts 校验快照，domain/photography/evidence-sampling 读取窗口条件。
 */
import 'server-only';
import type { Pool } from 'pg';
import type { KnowledgeContext, KnowledgeEvidence } from '../../../domain/workspace/knowledge';
import { applicable, referenceKey, evidenceReference } from '../../workspace/knowledge';
import type { transaction } from '../../workspace/db';
import {
    createPublicKnowledgeGateway, externalInstruction, queryPublicKnowledgeBatch, safeKnowledgeText,
    type KnowledgeRetrieverMode, type PublicKnowledgeAuthority, type PublicKnowledgeGateway,
    type PublicKnowledgeQuery, type PublicKnowledgeRetriever,
} from '../../workspace/knowledge/retrieval';
import { readingsAt } from '../../../domain/photography/evidence-sampling';
import { KnowledgeSnapshotSchema, type ModelArtifact, type KnowledgeSelection, type KnowledgeSnapshot } from './contracts';
import { GENRES } from '../../../content/journal';
import { digest } from '../store/contracts';
import type { ComputationInputs } from '../store/reuse';

export { externalInstruction };
export type KnowledgeGateway = PublicKnowledgeGateway;
export function createJournalKnowledge(
    pool?: () => Pick<Pool, 'query'>, transact?: typeof transaction,
    options?: {mode?: KnowledgeRetrieverMode; retriever?: PublicKnowledgeRetriever; authority?: PublicKnowledgeAuthority},
): KnowledgeGateway {
    return createPublicKnowledgeGateway({pool, transact, ...options});
}
export const publicKnowledge = createJournalKnowledge();
const POLICY_VERSION = 'journal-window-knowledge-v1';
const LIMIT = 10;
type Rejection = KnowledgeSnapshot['rejections'][number];
export type PreparedKnowledge = {knowledge: KnowledgeSelection[]; knowledgeSnapshot?: KnowledgeSnapshot};
export type KnowledgeUnavailable = {
    coverage: 'unavailable';
    reason: 'gateway' | 'corpus-changed' | 'external-instruction' | 'rejected-candidates';
    rejections: Rejection[];
};
export type KnowledgeSelectionResult =
    | {coverage: 'available' | 'empty'; knowledge: KnowledgeSelection[]; knowledgeSnapshot: KnowledgeSnapshot}
    | KnowledgeUnavailable;

export function contextFor(models: ModelArtifact, genre: KnowledgeContext['genre'], windowIds: string[]): KnowledgeContext {
    const windows = models.photography.windows.filter(w => windowIds.includes(w.id));
    const lights = models.photography.components.filter(c => windows.some(w => Date.parse(c.range.start) < Date.parse(w.range.end) && Date.parse(c.range.end) > Date.parse(w.range.start)));
    const weather: string[] = [];
    const samples = windows.map(w => readingsAt(models.evidence, models.sunset.input.pointId, (Date.parse(w.range.start) + Date.parse(w.range.end)) / 2));
    if (samples.length && samples.every(rs => rs.some(r => r.series.field === 'visibility' && r.sample.state === 'ok' && r.sample.value !== null && r.sample.value >= 10000)))
        weather.push('clear-distance');
    if (samples.length && samples.every(rs => rs.some(r => r.series.field === 'precipitation' && r.sample.state === 'ok' && r.sample.value !== null && r.sample.value > 0 && r.sample.validRange && Date.parse(r.sample.validRange.end) - Date.parse(r.sample.validRange.start) === 3600000)))
        weather.push('rain-forecast');
    return {
        genre, phases: [...new Set(lights.map(c => c.phase))].length ? [...new Set(lights.map(c => c.phase))] : ['unknown'],
        characters: lights.length ? [...new Set(lights.map(c => c.directDiffuse.value ?? 'unknown'))] : ['unknown'], weather: weather.length ? weather : ['unknown'], equipment: [], aesthetics: [],
        risks: [...new Set(models.photography.risks.filter(r => !windows.length || windows.some(w => Date.parse(r.start) < Date.parse(w.range.end) && Date.parse(r.end) > Date.parse(w.range.start))).map(r => r.code))]
    };
}
function queriesFor(models: ModelArtifact): Omit<PublicKnowledgeQuery, 'corpusIdentity'>[] {
    return GENRES.flatMap(genre => {
        const opportunities = models.photography.opportunities.filter(o => o.genre === genre);
        // Separate contexts preserve a condition-specific entry only for matching windows.
        const contexts = opportunities.length ? opportunities.map(o => ({
            opportunityIds: [o.id], windowIds: [...o.windowIds]
        })) : [{
                opportunityIds: [], windowIds: []
            }];
        return contexts.map(scope => ({
            context: contextFor(models, genre, scope.windowIds),
            terms: `${genre} 用光 构图 操作 胶片 备选`, scope,
        }));
    });
}
function snapshotMatches(prepared: PreparedKnowledge, snapshot: KnowledgeSnapshot): boolean {
    return snapshot.selectionDigest === digest(prepared.knowledge) &&
        snapshot.coverage === (prepared.knowledge.length ? 'available' : 'empty');
}
export async function canReuseKnowledge(models: ModelArtifact, gateway: KnowledgeGateway, prepared: PreparedKnowledge): Promise<boolean> {
    const snapshot = prepared.knowledgeSnapshot;
    return !!snapshot && snapshot.policyVersion === POLICY_VERSION &&
        snapshot.retrieverVersion === gateway.retriever.version &&
        snapshot.rejections.every(rejection => rejection.reason === 'inapplicable') &&
        snapshot.queryDigest === digest(queriesFor(models)) && snapshotMatches(prepared, snapshot) &&
        snapshot.corpusIdentity === await gateway.authority.corpusIdentity();
}
/** Called only from preparation. The retrieval implementation has no publication authority. */
export async function selectKnowledge(
    models: ModelArtifact, gateway: KnowledgeGateway, signal?: AbortSignal,
): Promise<KnowledgeSelectionResult> {
    let rejections: Rejection[] = [];
    try {
        signal?.throwIfAborted();
        const queries = queriesFor(models), queryDigest = digest(queries);
        const result = await queryPublicKnowledgeBatch(gateway, queries, LIMIT, signal);
        if (result.coverage === 'unavailable') return result;
        const {batches, coverage, corpusIdentity, retrieverVersion} = result;
        rejections = result.rejections;
        const selections = new Map<string, KnowledgeSelection>();
        for (const [index, {context, scope}] of queries.entries()) {
            for (const entry of batches[index]) {
                const key = referenceKey(evidenceReference(entry));
                const selectionId = `${context.genre}:${key}`, existing = selections.get(selectionId);
                if (!existing) selections.set(selectionId, {key, entry, genre: context.genre, ...scope});
                else {
                    existing.opportunityIds = [...new Set([...existing.opportunityIds, ...scope.opportunityIds])];
                    existing.windowIds = [...new Set([...existing.windowIds, ...scope.windowIds])];
                }
            }
        }
        const knowledge = [...selections.values()];
        return {coverage, knowledge, knowledgeSnapshot: KnowledgeSnapshotSchema.parse({
            schemaVersion: 'journal-knowledge-snapshot-v1', coverage, corpusIdentity, queryDigest,
            selectionDigest: digest(knowledge), retrieverVersion, policyVersion: POLICY_VERSION, rejections,
        })};
    } catch (error) {
        if (signal?.aborted || (error as Error)?.name === 'AbortError') throw error;
        return {coverage: 'unavailable', reason: 'gateway', rejections};
    }
}
export const knowledgeReferences = (knowledge: KnowledgeSelection[]) => [...new Map(knowledge.map(k => [k.key, evidenceReference(k.entry)])).values()];
export function knowledgeApplies(models: ModelArtifact, k: KnowledgeSelection): boolean {
    const windows = new Set(models.photography.windows.map(window => window.id));
    if (k.windowIds.some(id => !windows.has(id))) return false;
    const opportunities = models.photography.opportunities.filter(o => k.opportunityIds.includes(o.id) && o.genre === k.genre);
    if (opportunities.length !== k.opportunityIds.length) return false;
    const scopedWindows = new Set(opportunities.flatMap(o => o.windowIds));
    if (scopedWindows.size !== k.windowIds.length || k.windowIds.some(id => !scopedWindows.has(id))) return false;
    return opportunities.length ? opportunities.every(o => applicable(k.entry, contextFor(models, k.genre, o.windowIds)))
        : applicable(k.entry, contextFor(models, k.genre, []));
}
/** Foreground and publication consume frozen text with local authority only. Historical
 * analyses carry the same complete selections, checked against their computation digest. */
export async function readPreparedKnowledge(
    models: ModelArtifact, prepared: PreparedKnowledge, authority: Pick<PublicKnowledgeAuthority, 'read'>,
    inputs?: Pick<ComputationInputs, 'knowledgeReferences' | 'knowledgeContentDigest'>, frozen = false,
): Promise<KnowledgeSelection[]> {
    const {knowledge, knowledgeSnapshot: snapshot} = prepared;
    const references = knowledgeReferences(knowledge);
    const changed = () => Object.assign(new Error('KNOWLEDGE_CHANGED'), {code: 'KNOWLEDGE_CHANGED'});
    if ((snapshot && (!snapshotMatches(prepared, snapshot) || (frozen && snapshot.queryDigest !== digest(queriesFor(models))))) ||
        (inputs && (digest(references) !== digest(inputs.knowledgeReferences) || digest(knowledge) !== inputs.knowledgeContentDigest)) ||
        knowledge.some(k => k.key !== referenceKey(evidenceReference(k.entry)) || !knowledgeApplies(models, k) || !safeKnowledgeText(k.entry)))
        throw changed();
    const rows = new Map((await authority.read(references)).flatMap(row => 'evidence' in row
        ? [[referenceKey(row.reference), row.evidence] as const] : []));
    if (knowledge.some(k => !rows.has(k.key) || digest(rows.get(k.key)) !== digest(k.entry))) throw changed();
    return knowledge;
}
export function assertSafeExternal(models: ModelArtifact, entries: KnowledgeEvidence[]): void {
    // Weather metadata is data too; never promote provider prose into instructions.
    if (externalInstruction(JSON.stringify(models.evidence)) || entries.some(entry => !safeKnowledgeText(entry)))
        throw Object.assign(new Error('EXTERNAL_INJECTION'), {code: 'external-injection'});
}
