import 'server-only';
import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import {
    knowledgeChunkSchema, knowledgeReferenceSchema, knowledgeSourceSchema,
    type KnowledgeContext, type KnowledgeEvidence, type KnowledgeReference,
} from '../../../domain/workspace/knowledge';
import { getPool, transaction } from '../db';
import { assertKnowledgeActive, evidenceReference, rankSqlKnowledge, referenceKey } from './index';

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
