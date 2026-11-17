/** Approved no-inference recovery for an already saved local timeout. No resampling. */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { recoverCodexRuntime, resolveCodexRuntime } from '../../src/server/journal/model/codex';
import { root, cache, evaluationCache, json, sha, assertFrozenParameters } from './run_models';
import { createPublicStateGuard } from './public_state_guard';
import { publicEvaluationState } from './snapshot_external';

const id = process.argv[2];
if (!id || !json(resolve(root, 'evaluation/ai-cohort.json')).orderedCases.some((row: { id: string }) => row.id === id))
  throw Error('PREREGISTERED_CASE_REQUIRED');
const series = json(resolve(root, 'evaluation/ai-series.json'));
const manifest = json(resolve(root, 'evaluation', series.series, id + '.json'));
if (manifest.split === 'independent') assertFrozenParameters();
if (manifest.code !== 'deadline-exceeded') throw Error('RECOVERY_REQUIRES_SAVED_LOCAL_TIMEOUT');
const bytes = readFileSync(resolve(cache, manifest.asset.cachePath));
if (sha(bytes) !== manifest.asset.sha256) throw Error('TIMEOUT_ASSET_CHANGED');
const record = JSON.parse(gunzipSync(bytes).toString());
if (record.outcome.audit?.attempts.at(-1)?.code !== 'SITE_MODEL_TIMEOUT') throw Error('RECOVERY_FAILURE_CATEGORY_CHANGED');
const guard = createPublicStateGuard({ contractPath: resolve(root, series.externalRuntimeContract.path),
  contractSha256: series.externalRuntimeContract.sha256, readState: publicEvaluationState });
await guard.assert('before');
const tag = Date.now().toString(36);
const directory = resolve(evaluationCache, 'runtime-diagnostics', id + '-' + tag);
mkdirSync(resolve(evaluationCache, 'runtime-diagnostics'), { recursive: true, mode: 0o700 });
const recovered = await recoverCodexRuntime('default', { timeoutMs: 30000 });
const child = spawnSync(process.env.HIKARI_CODEX_PYTHON ?? '/usr/bin/python3', ['-I', '-S', '-u',
  resolve('scripts/interpretation-evaluation/runtime_catalog_health.py')], {
  input: JSON.stringify({ runtime: resolveCodexRuntime('default'), directory }) + '\n', encoding: 'utf8',
  maxBuffer: 3 * 1024 * 1024, timeout: 45000
});
let health: Record<string, unknown> | null = null;
try { health = JSON.parse(child.stdout.trim()); } catch { /* Raw errors remain private. */ }
const report = { version: 't09-approved-local-timeout-recovery-v1', caseId: id, providerInferenceCalls: 0,
  originalManifestSha256: sha(readFileSync(resolve(root, 'evaluation', series.series, id + '.json'))),
  originalAssetSha256: manifest.asset.sha256, recovered, catalogHealth: health, exitCode: child.status,
  publicStateChecks: guard.checks, caseResampled: false, parametersChanged: false };
const path = resolve(root, 'evaluation', series.series, 'recovery-' + id + '-' + tag + '.json');
writeFileSync(path, JSON.stringify(report, null, 2) + '\n');
if (child.error || child.status !== 0 || !health?.requestedModelPresent || !health?.maxEffortAvailable)
  throw Error('NON_INFERENCE_RECOVERY_HEALTH_FAILED');
try { await guard.assert('after'); }
finally { writeFileSync(path, JSON.stringify(report, null, 2) + '\n'); }
console.log(JSON.stringify({ path, recovered, catalogHealth: health, providerInferenceCalls: 0 }));
process.exit(0);
