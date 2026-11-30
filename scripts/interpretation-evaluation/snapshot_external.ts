/** Public runtime inputs for the isolated evaluation; never serializes credentials. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { query } from '../../src/server/workspace/db';
import { getSiteConfigView } from '../../src/server/journal/model/config';
import { CODEX_RUNTIME_VERSION, resolveCodexRuntime } from '../../src/server/journal/model/codex';
import { jsonDigest } from './ai-records';

const fileSha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

export async function publicEvaluationState() {
  const config = await getSiteConfigView();
  const { rows } = await query(
    'SELECT c.data,v.metadata FROM knowledge_chunks c JOIN knowledge_sources s ON s.id=c.source_id AND s.current_version=c.version AND s.active JOIN knowledge_versions v ON v.source_id=c.source_id AND v.version=c.version'
  );
  const knowledge = rows.map(row => ({ ...row.data, source: row.metadata })).sort((a, b) =>
    [a.source.id, a.source.version, a.id].join(':').localeCompare([b.source.id, b.source.version, b.id].join(':')));
  return {
    config,
    configSha256: jsonDigest(config),
    knowledgeSha256: jsonDigest(knowledge),
    knowledgeCount: knowledge.length
  };
}

export async function assertFrozenPublicState(path: string) {
  const expected = JSON.parse(readFileSync(path, 'utf8')),
    actual = await publicEvaluationState();
  if (actual.configSha256 !== expected.publicState.configSha256
    || actual.knowledgeSha256 !== expected.publicState.knowledgeSha256)
    throw Error('FROZEN_PUBLIC_CONFIG_OR_KNOWLEDGE_CHANGED');
  return actual;
}

async function main() {
  const target = resolve(process.argv[2] ?? 'research/interpretation/evaluation/external-runtime-contract.json');
  if (existsSync(target))
    throw Error('EXTERNAL_CONTRACT_ALREADY_EXISTS');
  const state = await publicEvaluationState();
  if (state.config.version !== 3
    || state.config.model !== 'gpt-6-luna'
    || state.config.effort !== 'max'
    || !state.config.enabled)
    throw Error('PRE_REGISTERED_CONFIG_CHANGED');
  const runtimes = JSON.parse(process.env.HIKARI_CODEX_RUNTIMES ?? '{}');
  const resources = Object.keys(runtimes).sort().map(ref => {
    const runtime = resolveCodexRuntime(ref),
      executable = realpathSync(runtime.executable);
    return {
      ref,
      executable,
      executableSha256: fileSha(executable),
      authDirectory: runtime.authDirectory,
      proxy: runtime.proxyUrl ? {
        protocol: new URL(runtime.proxyUrl).protocol,
        host: new URL(runtime.proxyUrl).hostname,
        port: new URL(runtime.proxyUrl).port
      } : null
    };
  });
  const dotenvFiles = ['.env', '.env.local']
    .map(name => resolve(name))
    .filter(existsSync)
    .map(path => ({ path, sha256: fileSha(path) }));
  const record = {
    version: 't09-external-runtime-contract-v1',
    capturedAt: new Date().toISOString(),
    publicState: state,
    node: {
      executable: realpathSync(process.execPath),
      version: process.version,
      sha256: fileSha(realpathSync(process.execPath))
    },
    codex: { expectedVersion: CODEX_RUNTIME_VERSION, resources },
    dotenvFiles,
    policy: 'Credentials remain in external auth storage; only public config, corpus hashes, runtime binary hashes and resource paths are recorded'
  };
  writeFileSync(target, JSON.stringify(record, null, 2) + '\n');
  console.log(JSON.stringify({
    path: target,
    sha256: fileSha(target),
    publicState: state,
    runtimeCount: resources.length,
    dotenvFiles: dotenvFiles.length
  }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
  process.exit(0);
}
