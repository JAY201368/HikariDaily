/**
 * 文件作用：对日刊大产物进行内容寻址与压缩存储，读取时校验摘要并还原逻辑天气证据。
 *
 * 模块调用关系：
 * - 上游调用方：journal/store 和 store/recovery 读写产物，generation/persistence 实现分析编码接口。
 * - 下游依赖：store/contracts 提供公开数据校验与稳定摘要，domain/schemas/evidence 校验证据，Node.js zlib 压缩和解压。
 */
import 'server-only';
import { gzip, gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { z } from 'zod';
import { WeatherEvidenceSchema, type WeatherEvidence } from '../../../domain/schemas/evidence';
import { assertPublicJson, canonical, digest, fail, parsePublic } from './contracts';

const compress = promisify(gzip), decompress = promisify(gunzip);
const rawDigest = (value: Buffer) => createHash('sha256').update(value).digest('hex');
export const ARTIFACT_CODEC = 'canonical-json-gzip-v1';
export const FULL_ANALYSIS_CODEC = 'full-analysis-v1';
export type AnalysisStorageCodec<A> = {
  /** Fixed server registration; never supplied by a request or backup. */
  id: string;
  encode(analysis: A, weather: WeatherEvidence): unknown;
  decode(stored: unknown, weather: WeatherEvidence): unknown;
};
export type ArtifactObject = { digest: string; kind: 'weather' | 'analysis'; codec: string; compressed: Buffer; compressed_length: number | string; uncompressed_length: number | string };
export type EvidenceRecord = Record<string, unknown> & { id: string; weather: unknown; analysis: unknown; projection: unknown; storage_format: unknown; weather_object_digest: unknown; analysis_object_digest: unknown; analysis_codec: unknown };
export async function encodeArtifact(kind: ArtifactObject['kind'], value: unknown): Promise<ArtifactObject> {
  assertPublicJson(value);
  const raw = Buffer.from(canonical(value)), compressed = await compress(raw);
  return { digest: rawDigest(raw), kind, codec: ARTIFACT_CODEC, compressed, compressed_length: compressed.length, uncompressed_length: raw.length };
}
export async function decodeArtifact(object: ArtifactObject, kind: ArtifactObject['kind']): Promise<unknown> {
  if (object.kind !== kind || object.codec !== ARTIFACT_CODEC || !Buffer.isBuffer(object.compressed) || !/^[a-f0-9]{64}$/.test(object.digest) ||
    !Number.isSafeInteger(Number(object.compressed_length)) || !Number.isSafeInteger(Number(object.uncompressed_length)) ||
    Number(object.compressed_length) !== object.compressed.length || Number(object.uncompressed_length) <= 0) fail('INVALID_PUBLIC_PAYLOAD');
  try {
    // An advertised length is also the decompressor's bound, preventing gzip expansion past it.
    const raw = await decompress(object.compressed, { maxOutputLength: Number(object.uncompressed_length) });
    if (raw.length !== Number(object.uncompressed_length)) fail('INVALID_PUBLIC_PAYLOAD');
    const parsed: unknown = JSON.parse(raw.toString('utf8'));
    assertPublicJson(parsed);
    // Byte equality also rejects malformed UTF-8 that String decoding would replace.
    if (rawDigest(raw) !== object.digest || !Buffer.from(canonical(parsed)).equals(raw)) fail('INVALID_PUBLIC_PAYLOAD');
    return parsed;
  } catch { return fail('INVALID_PUBLIC_PAYLOAD'); }
}
export async function insertArtifact(client: PoolClient, object: ArtifactObject) {
  await client.query(`INSERT INTO journal_artifact_objects(digest,kind,codec,compressed,compressed_length,uncompressed_length) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
    [object.digest,object.kind,object.codec,object.compressed,object.compressed_length,object.uncompressed_length]);
  const old = (await client.query<ArtifactObject>('SELECT * FROM journal_artifact_objects WHERE digest=$1',[object.digest])).rows[0];
  if (!old || old.kind !== object.kind || old.codec !== object.codec || Number(old.uncompressed_length) !== Number(object.uncompressed_length)) fail('INVALID_PUBLIC_PAYLOAD');
  // Identity belongs to canonical uncompressed content, never a compressor's byte representation.
  // The common path needs no inflation; a different valid gzip preserves the existing bytes.
  if (!old.compressed.equals(object.compressed) || Number(old.compressed_length) !== Number(object.compressed_length)) await decodeArtifact(old,object.kind);
}
export async function materializeEvidence<A,P>(row: EvidenceRecord, options: {analysisSchema:z.ZodType<A>;projectionSchema:z.ZodType<P>;analysisStorageCodec?:AnalysisStorageCodec<A>}, getObject: (id:string)=>Promise<ArtifactObject | undefined>) {
  let weather: WeatherEvidence, analysis: A;
  if (row.storage_format === 'inline-v1') {
    if (row.weather_object_digest !== null || row.analysis_object_digest !== null || row.analysis_codec !== null || row.weather === null || row.analysis === null) fail('INVALID_PUBLIC_PAYLOAD');
    weather = parsePublic(WeatherEvidenceSchema,row.weather); analysis = parsePublic(options.analysisSchema,row.analysis);
  } else if (row.storage_format === 'objects-v1') {
    if (row.weather !== null || row.analysis !== null || typeof row.weather_object_digest !== 'string' || typeof row.analysis_object_digest !== 'string') fail('INVALID_PUBLIC_PAYLOAD');
    const w = await getObject(row.weather_object_digest as string), a = await getObject(row.analysis_object_digest as string);
    if (!w || !a) return fail('INVALID_PUBLIC_PAYLOAD');
    weather = parsePublic(WeatherEvidenceSchema,await decodeArtifact(w,'weather'));
    const stored = await decodeArtifact(a,'analysis');
    const decoded = row.analysis_codec === FULL_ANALYSIS_CODEC ? stored
      : options.analysisStorageCodec && row.analysis_codec === options.analysisStorageCodec.id ? options.analysisStorageCodec.decode(stored,weather) : fail('INVALID_PUBLIC_PAYLOAD');
    analysis = parsePublic(options.analysisSchema,decoded);
  } else return fail('INVALID_PUBLIC_PAYLOAD');
  const projection = parsePublic(options.projectionSchema,row.projection);
  if (digest({weather,analysis,projection}) !== row.id || weather.target.locationId !== row.place_id || weather.target.localDate !== row.local_date || weather.id !== row.source_identity) fail('INVALID_PUBLIC_PAYLOAD');
  return {evidenceId:row.id,weather,analysis,projection};
}
export async function readEvidence<A,P>(client: Pool | PoolClient, id: string, options: Parameters<typeof materializeEvidence<A,P>>[1]) {
  const row = (await client.query<EvidenceRecord>("SELECT *,to_char(local_date,'YYYY-MM-DD') AS local_date FROM journal_evidence WHERE id=$1",[id])).rows[0];
  return row ? materializeEvidence(row,options,async objectId => (await client.query<ArtifactObject>('SELECT * FROM journal_artifact_objects WHERE digest=$1',[objectId])).rows[0]) : null;
}
