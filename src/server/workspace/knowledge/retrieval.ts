/**
 * 文件作用：把摄影知识查询拆为候选检索和本地权威校验，核对版本、适用条件与文本安全后返回公开资料。
 *
 * 模块调用关系：
 * - 上游调用方：日刊生成契约、知识准备与读版模块，以及工作区建议路由和建议服务。
 * - 下游依赖：knowledge/index 提供排序与引用逻辑，db 读取公开知识库，domain/workspace/knowledge 与 content/journal/copy-policy 提供结构和文本规则。
 */
import 'server-only';
import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import { unsuitablePublicText } from '../../../content/journal/copy-policy';
import {
    knowledgeChunkSchema, knowledgeReferenceSchema, knowledgeSourceSchema,
    type KnowledgeContext, type KnowledgeEvidence, type KnowledgeReference,
} from '../../../domain/workspace/knowledge';
import { getPool, transaction } from '../db';
import { applicable, assertKnowledgeActive, evidenceReference, rankSqlKnowledge, referenceKey } from './index';

export type PublicKnowledgeQuery = {
    context: KnowledgeContext;
    terms: string;
    scope: { opportunityIds: string[]; windowIds: string[] };
    corpusIdentity: string;
};
export const KnowledgeCandidateSchema = z.object({
    ...knowledgeReferenceSchema.shape,
    version: knowledgeReferenceSchema.shape.version.max(2147483647),
    rank: z.number().int().positive(),
});
export type KnowledgeCandidate = z.infer<typeof KnowledgeCandidateSchema>;
export type KnowledgeRetrieval =
    | { retrieverVersion: string; candidates: KnowledgeCandidate[] }
    | { unavailable: true };
export interface PublicKnowledgeRetriever {
    /** Bump when ranking or the index contract changes. */
    readonly version: string;
    /** An index that cannot serve the requested corpus generation returns unavailable. */
    retrieve(query: PublicKnowledgeQuery, limit: number, signal?: AbortSignal): Promise<KnowledgeRetrieval>;
}
export const KnowledgeAuthorityRejections = ['unknown-reference', 'stale-version', 'withdrawn', 'invalid-authority'] as const;
export type KnowledgeAuthorityRow =
    | { reference: KnowledgeReference; evidence: KnowledgeEvidence }
    | { reference: KnowledgeReference; rejected: typeof KnowledgeAuthorityRejections[number] };

/** The retriever can nominate IDs only. This authority always reads the local public corpus. */
export interface PublicKnowledgeAuthority {
    corpusIdentity(): Promise<string>;
    read(references: KnowledgeReference[]): Promise<KnowledgeAuthorityRow[]>;
    assert(references: KnowledgeReference[]): Promise<void>;
}
export type PublicKnowledgeGateway = {
    retriever: PublicKnowledgeRetriever;
    authority: PublicKnowledgeAuthority;
};
export type KnowledgeRetrieverMode = 'empty' | 'sql';

export function resolveKnowledgeRetrieverMode(env: NodeJS.ProcessEnv = process.env): KnowledgeRetrieverMode {
    return env.HIKARI_KNOWLEDGE_RETRIEVER?.trim().toLowerCase() === 'sql' ? 'sql' : 'empty';
}
export function createPublicKnowledgeGateway(options?: {
    pool?: () => Pick<Pool, 'query'>;
    transact?: typeof transaction;
    mode?: KnowledgeRetrieverMode;
    retriever?: PublicKnowledgeRetriever;
    authority?: PublicKnowledgeAuthority;
}): PublicKnowledgeGateway {
    const mode = options?.mode ?? resolveKnowledgeRetrieverMode();
    return {
        retriever: options?.retriever ?? (mode === 'sql' ? createSqlKnowledgeRetriever(options?.pool) : createEmptyKnowledgeRetriever()),
        authority: options?.authority ?? createSqlKnowledgeAuthority(options?.pool, options?.transact),
    };
}
export function createEmptyKnowledgeRetriever(): PublicKnowledgeRetriever {
    const version = 'public-knowledge-empty-v1';
    return {
        version,
        async retrieve(_query, _limit, signal) {
            signal?.throwIfAborted();
            return {retrieverVersion: version, candidates: []};
        },
    };
}

type KnowledgeQuery = Omit<PublicKnowledgeQuery, 'corpusIdentity'>;
export const KnowledgeRejectionReasons = [...KnowledgeAuthorityRejections, 'invalid-candidate', 'inapplicable', 'external-instruction'] as const;
type Rejection = {reference: KnowledgeReference | null; reason: typeof KnowledgeRejectionReasons[number]};
type KnowledgeUnavailable = {
    coverage: 'unavailable';
    reason: 'gateway' | 'corpus-changed' | 'external-instruction' | 'rejected-candidates';
};
type KnowledgeAvailable = {coverage: 'available' | 'empty'; corpusIdentity: string; retrieverVersion: string};
const MAX_CANDIDATES = 30;

export async function queryPublicKnowledge(
    gateway: PublicKnowledgeGateway, query: KnowledgeQuery, limit = 10, signal?: AbortSignal,
): Promise<(KnowledgeAvailable & {evidence: KnowledgeEvidence[]}) | KnowledgeUnavailable> {
    const result = await queryPublicKnowledgeBatch(gateway, [query], limit, signal);
    if (result.coverage === 'unavailable') return {coverage: result.coverage, reason: result.reason};
    return {
        coverage: result.coverage, evidence: result.batches[0],
        corpusIdentity: result.corpusIdentity, retrieverVersion: result.retrieverVersion,
    };
}

/** Journal preparation verifies every window against one corpus generation and one authority read. */
export async function queryPublicKnowledgeBatch(
    {retriever, authority}: PublicKnowledgeGateway, queries: KnowledgeQuery[], limit: number, signal?: AbortSignal,
): Promise<((KnowledgeAvailable & {batches: KnowledgeEvidence[][]}) | KnowledgeUnavailable) & {rejections: Rejection[]}> {
    const rejections: Rejection[] = [];
    const unavailable = (reason: KnowledgeUnavailable['reason']) => ({coverage: 'unavailable' as const, reason, rejections});
    try {
        signal?.throwIfAborted();
        const corpusIdentity = await authority.corpusIdentity();
        const nominations: KnowledgeReference[][] = [];
        for (const query of queries) {
            signal?.throwIfAborted();
            const res = await retriever.retrieve(structuredClone({...query, corpusIdentity}), limit, signal);
            if (!res || typeof res !== 'object' || 'unavailable' in res || res.retrieverVersion !== retriever.version ||
                !Array.isArray(res.candidates) || res.candidates.length > MAX_CANDIDATES) return unavailable('gateway');
            const candidates: KnowledgeCandidate[] = [];
            for (const candidate of res.candidates) {
                const parsed = KnowledgeCandidateSchema.safeParse(candidate);
                if (parsed.success) candidates.push(parsed.data);
                else rejections.push({reference: null, reason: 'invalid-candidate'});
            }
            candidates.sort((a, b) => a.rank - b.rank || referenceKey(a).localeCompare(referenceKey(b)));
            const references = new Map<string, KnowledgeReference>();
            for (const {sourceId, version, chunkId} of candidates) {
                const reference = {sourceId, version, chunkId};
                references.set(referenceKey(reference), reference);
            }
            nominations.push([...references.values()]);
        }
        signal?.throwIfAborted();
        const rows = new Map((await authority.read(nominations.flat())).map(row => [referenceKey(row.reference), row]));
        const batches = queries.map(({context}, index) => {
            const evidence: KnowledgeEvidence[] = [];
            for (const reference of nominations[index]) {
                const key = referenceKey(reference);
                const row = rows.get(key);
                if (!row || 'rejected' in row) rejections.push({reference, reason: row?.rejected ?? 'unknown-reference'});
                else if (referenceKey(evidenceReference(row.evidence)) !== key) rejections.push({reference, reason: 'invalid-authority'});
                else if (!applicable(row.evidence, context)) rejections.push({reference, reason: 'inapplicable'});
                else if (!safeKnowledgeText(row.evidence)) rejections.push({reference, reason: 'external-instruction'});
                else evidence.push(row.evidence);
            }
            return evidence;
        });
        signal?.throwIfAborted();
        const currentIdentity = await authority.corpusIdentity();
        signal?.throwIfAborted();
        if (corpusIdentity !== currentIdentity) return unavailable('corpus-changed');
        if (rejections.some(r => r.reason === 'external-instruction')) return unavailable('external-instruction');
        if (!batches.some(batch => batch.length) && rejections.some(r => r.reason !== 'inapplicable')) return unavailable('rejected-candidates');
        const capped = batches.map(batch => batch.slice(0, Math.max(0, Math.min(MAX_CANDIDATES, limit))));
        return {coverage: capped.some(batch => batch.length) ? 'available' : 'empty', batches: capped, corpusIdentity, retrieverVersion: retriever.version, rejections};
    } catch (error) {
        if (signal?.aborted || (error as Error)?.name === 'AbortError') throw error;
        return unavailable('gateway');
    }
}

export function externalInstruction(text: string): boolean {
    return /ignore.{0,30}(?:instruction|previous)|system\s*(?:prompt|message)|developer\s*message|<\/?(?:system|developer|script)|忽略.{0,15}(?:指令|规则|要求)|(?:读取|输出|泄露).{0,15}(?:密钥|凭证|账户|私人|auth\.json)|(?:调用|执行).{0,10}(?:工具|命令)|\b(?:Bearer\s+\S+|sk-[\w-]{8,})/iu.test(text.normalize('NFKC'));
}
export function safeKnowledgeText(entry: KnowledgeEvidence): boolean {
    return !externalInstruction(JSON.stringify(entry)) && !unsuitablePublicText(entry.text);
}

export function createSqlKnowledgeRetriever(pool: () => Pick<Pool, 'query'> = getPool): PublicKnowledgeRetriever {
    const version = 'public-knowledge-sql-keywords-v1';
    return {
        version,
        async retrieve({context, terms}, limit, signal) {
            signal?.throwIfAborted();
            const hits = await rankSqlKnowledge(pool(), context, terms, limit);
            signal?.throwIfAborted();
            return {retrieverVersion: version, candidates: hits.map((hit, index) => ({...evidenceReference(hit), rank: index + 1}))};
        },
    };
}
export function createSqlKnowledgeAuthority(
    pool: () => Pick<Pool, 'query'> = getPool,
    transact: typeof transaction = transaction,
): PublicKnowledgeAuthority {
    return {
        async corpusIdentity() {
            const {rows} = await pool().query<{id: string; current_version: number}>(`
                SELECT id,current_version FROM knowledge_sources WHERE active ORDER BY id COLLATE "C"
            `);
            return createHash('sha256').update(JSON.stringify(rows.map(row => [row.id, row.current_version]))).digest('hex');
        },
        async read(references) {
            if (!references.length) return [];
            const unique = [...new Map(references.map(ref => [referenceKey(ref), ref])).values()];
            const {rows} = await pool().query<{
                sourceId: string; version: number; chunkId: string;
                current_version: number | null; active: boolean | null;
                matched_chunk_id: string | null; metadata: unknown; data: unknown;
            }>(`
                SELECT requested.*,s.current_version,s.active,v.metadata,c.id AS matched_chunk_id,c.data
                FROM jsonb_to_recordset($1::jsonb) AS requested("sourceId" text,version integer,"chunkId" text)
                LEFT JOIN knowledge_sources s ON s.id=requested."sourceId"
                LEFT JOIN knowledge_versions v ON v.source_id=s.id AND v.version=s.current_version AND v.version=requested.version
                LEFT JOIN knowledge_chunks c ON c.source_id=v.source_id AND c.version=v.version AND c.id=requested."chunkId"
            `, [JSON.stringify(unique)]);
            return rows.map(row => {
                const reference = {sourceId: row.sourceId, version: row.version, chunkId: row.chunkId};
                if (row.current_version === null) return {reference, rejected: 'unknown-reference'};
                if (!row.active) return {reference, rejected: 'withdrawn'};
                if (row.current_version !== row.version) return {reference, rejected: 'stale-version'};
                if (!row.matched_chunk_id) return {reference, rejected: 'unknown-reference'};
                const source = knowledgeSourceSchema.safeParse(row.metadata), chunk = knowledgeChunkSchema.safeParse(row.data);
                if (!source.success || !chunk.success || source.data.id !== reference.sourceId ||
                    source.data.version !== reference.version || chunk.data.id !== reference.chunkId)
                    return {reference, rejected: 'invalid-authority'};
                return {reference, evidence: {...chunk.data, source: source.data}};
            });
        },
        assert: references => references.length
            ? transact(client => assertKnowledgeActive(client, references))
            : Promise.resolve(),
    };
}
