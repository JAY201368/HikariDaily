import 'server-only';
import type { Pool } from 'pg';
import type { KnowledgeContext, KnowledgeEvidence } from '../../../domain/workspace/knowledge';
import { applicable, referenceKey, evidenceReference } from '../../workspace/knowledge';
import { transaction } from '../../workspace/db';
import {
    createSqlKnowledgeAuthority, createSqlKnowledgeRetriever, KnowledgeCandidateSchema,
    type KnowledgeCandidate, type PublicKnowledgeAuthority, type PublicKnowledgeQuery, type PublicKnowledgeRetriever,
} from '../../workspace/knowledge/retrieval';
import { readingsAt } from '../../../domain/photography/evidence-sampling';
import { KnowledgeSnapshotSchema, type ModelArtifact, type KnowledgeSelection, type KnowledgeSnapshot } from './contracts';
import { GENRES } from '../../../content/journal';
import { unsuitablePublicText } from '../../../content/journal/copy-policy';
import { digest } from '../store/contracts';
import type { ComputationInputs } from '../store/reuse';

export type KnowledgeGateway = {
    retriever: PublicKnowledgeRetriever;
    authority: PublicKnowledgeAuthority;
};
export function createJournalKnowledge(pool?: () => Pick<Pool, 'query'>, transact?: typeof transaction): KnowledgeGateway {
    return {retriever: createSqlKnowledgeRetriever(pool), authority: createSqlKnowledgeAuthority(pool, transact)};
}
export const publicKnowledge = createJournalKnowledge();
const POLICY_VERSION = 'journal-window-knowledge-v1';
const LIMIT = 10;
const MAX_CANDIDATES = 30;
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
    models: ModelArtifact, {retriever, authority}: KnowledgeGateway, signal?: AbortSignal,
): Promise<KnowledgeSelectionResult> {
    const rejections: Rejection[] = [];
    const unavailable = (reason: KnowledgeUnavailable['reason']): KnowledgeUnavailable =>
        ({coverage: 'unavailable' as const, reason, rejections});
    try {
        signal?.throwIfAborted();
        const queries = queriesFor(models), queryDigest = digest(queries);
        const corpusIdentity = await authority.corpusIdentity();
        const batches: KnowledgeCandidate[][] = [];
        for (const query of queries) {
            signal?.throwIfAborted();
            const res = await retriever.retrieve(structuredClone({...query, corpusIdentity}), LIMIT, signal);
            if (!res || 'unavailable' in res || res.retrieverVersion !== retriever.version ||
                !Array.isArray(res.candidates) || res.candidates.length > MAX_CANDIDATES) return unavailable('gateway');
            const candidates: KnowledgeCandidate[] = [];
            for (const candidate of res.candidates) {
                const parsed = KnowledgeCandidateSchema.safeParse(candidate);
                if (parsed.success) candidates.push(parsed.data);
                else rejections.push({reference: null, reason: 'invalid-candidate'});
            }
            candidates.sort((a, b) => a.rank - b.rank || referenceKey(a).localeCompare(referenceKey(b)));
            const seen = new Set<string>();
            batches.push(candidates.filter(candidate => {
                const key = referenceKey(candidate);
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
            }));
        }
        const references = batches.flat().map(({sourceId, version, chunkId}) => ({sourceId, version, chunkId}));
        const rows = new Map((await authority.read(references)).map(row => [referenceKey(row.reference), row]));
        const selections = new Map<string, KnowledgeSelection>();
        for (const [index, {context, scope}] of queries.entries()) {
            let count = 0;
            for (const {sourceId, version, chunkId} of batches[index]) {
                const reference = {sourceId, version, chunkId};
                const key = referenceKey(reference), row = rows.get(key);
                if (!row || 'rejected' in row) {
                    rejections.push({reference, reason: row?.rejected ?? 'unknown-reference'});
                    continue;
                }
                if (!applicable(row.evidence, context)) {
                    rejections.push({reference, reason: 'inapplicable'});
                    continue;
                }
                if (!safeKnowledgeText(row.evidence)) {
                    rejections.push({reference, reason: 'external-instruction'});
                    continue;
                }
                if (count++ >= LIMIT) continue;
                const selectionId = `${context.genre}:${key}`, existing = selections.get(selectionId);
                if (!existing) selections.set(selectionId, {key, entry: row.evidence, genre: context.genre, ...scope});
                else {
                    existing.opportunityIds = [...new Set([...existing.opportunityIds, ...scope.opportunityIds])];
                    existing.windowIds = [...new Set([...existing.windowIds, ...scope.windowIds])];
                }
            }
        }
        signal?.throwIfAborted();
        if (rejections.some(r => r.reason === 'external-instruction')) return unavailable('external-instruction');
        if (corpusIdentity !== await authority.corpusIdentity()) return unavailable('corpus-changed');
        if (!selections.size && rejections.some(r => r.reason !== 'inapplicable')) return unavailable('rejected-candidates');
        const knowledge = [...selections.values()];
        const coverage = knowledge.length ? 'available' : 'empty';
        return {coverage, knowledge, knowledgeSnapshot: KnowledgeSnapshotSchema.parse({
            schemaVersion: 'journal-knowledge-snapshot-v1', coverage, corpusIdentity, queryDigest,
            selectionDigest: digest(knowledge), retrieverVersion: retriever.version, policyVersion: POLICY_VERSION, rejections,
        })};
    } catch (error) {
        if (signal?.aborted || (error as Error)?.name === 'AbortError') throw error;
        return unavailable('gateway');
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
export function externalInstruction(text: string): boolean {
    return /ignore.{0,30}(?:instruction|previous)|system\s*(?:prompt|message)|developer\s*message|<\/?(?:system|developer|script)|忽略.{0,15}(?:指令|规则|要求)|(?:读取|输出|泄露).{0,15}(?:密钥|凭证|账户|私人|auth\.json)|(?:调用|执行).{0,10}(?:工具|命令)|\b(?:Bearer\s+\S+|sk-[\w-]{8,})/iu.test(text.normalize('NFKC'));
}
export function assertSafeExternal(models: ModelArtifact, entries: KnowledgeEvidence[]): void {
    // Weather metadata is data too; never promote provider prose into instructions.
    if (externalInstruction(JSON.stringify(models.evidence)) || entries.some(entry => !safeKnowledgeText(entry)))
        throw Object.assign(new Error('EXTERNAL_INJECTION'), {code: 'external-injection'});
}
function safeKnowledgeText(entry: KnowledgeEvidence): boolean {
    return !externalInstruction(JSON.stringify(entry)) && !unsuitablePublicText(entry.text);
}
