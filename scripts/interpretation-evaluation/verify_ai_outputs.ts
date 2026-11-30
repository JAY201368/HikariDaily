/** Verify immutable wire/decoded/rendered custody and accepted analyses; no calls or labels. */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cache, root, json, sha, assertFrozenParameters } from './run_models';
import { jsonDigest, loadAiEvaluationCase } from './ai-records';
import { validateAIAnalysis } from '../../src/server/journal/generation/validation';

const split = process.argv[2] ?? 'all';
if (!['calibration', 'all'].includes(split)) throw Error('INVALID_VERIFICATION_SCOPE');
if (split === 'all') assertFrozenParameters();
const series = json(resolve(root, 'evaluation/ai-series.json')).series;
const cohort = json(resolve(root, 'evaluation/ai-cohort.json')).orderedCases;
const rows = [];
for (const item of cohort.filter((row: { split: string }) => split === 'all' || row.split === split)) {
  const path = resolve(root, 'evaluation', series, item.id + '.json');
  const loaded = loadAiEvaluationCase(path, { cacheRoot: cache, researchRoot: root });
  const record = loaded.record;
  const actual = loaded.trustedLegacy ? null : record;
  const audit = actual?.outcome.result ?? actual?.outcome.audit;
  const outputs = audit?.outputs ?? [];
  const returned = actual?.captured.filter((row: { result?: unknown }) => row.result) ?? [];
  if (actual && outputs.length !== returned.length) throw Error('OUTPUT_CUSTODY_COVERAGE_CHANGED');
  const identities = outputs.map((output: { digest: string; wire?: unknown; output: unknown; decodedDigest?: string; rendered?: unknown; renderedDigest?: string }, index: number) => {
    if (output.digest !== jsonDigest(returned[index].result.output)) throw Error('ACTUAL_WIRE_DIGEST_CHANGED');
    if (output.wire !== undefined && jsonDigest(output.wire) !== output.digest) throw Error('SAVED_WIRE_CHANGED');
    if (output.decodedDigest && jsonDigest(output.output) !== output.decodedDigest) throw Error('DECODED_DIGEST_CHANGED');
    if (output.renderedDigest && jsonDigest(output.rendered) !== output.renderedDigest) throw Error('RENDERED_DIGEST_CHANGED');
    return { index, wireDigest: output.digest, decodedDigest: output.decodedDigest ?? null, renderedDigest: output.renderedDigest ?? null };
  });
  if (loaded.analysis && !loaded.trustedLegacy) {
    const issues = validateAIAnalysis(loaded.analysis, loaded.models, loaded.knowledge, loaded.supportIndex);
    if (issues.length) throw Error('ACCEPTED_ANALYSIS_NO_LONGER_VALID:' + issues.join('|'));
    if (!outputs.some((output: { renderedDigest?: string }) => output.renderedDigest === jsonDigest(loaded.analysis)))
      throw Error('ACCEPTED_ANALYSIS_RENDERED_CUSTODY_MISSING');
  }
  rows.push({ caseId: item.id, split: item.split, status: loaded.effectiveStatus, analysisSource: loaded.analysisSource,
    actualPromptVersion: loaded.manifest.original?.promptVersion ?? record.promptVersion,
    manifestSha256: sha(readFileSync(path)), artifactSha256: loaded.manifest.asset.sha256,
    trustedLegacyBindingsVerified: loaded.trustedLegacy, outputs: identities });
}
const path = resolve(root, 'evaluation', split === 'all' ? 'ai-output-verification.json' : 'calibration-ai-output-verification.json');
writeFileSync(path, JSON.stringify({ version: 't09-ai-output-custody-verification-v1', scope: split, series, result: 'passed', providerCalls: 0,
  cases: rows.length, rows }, null, 2) + '\n');
console.log(JSON.stringify({ path, cases: rows.length, result: 'passed', providerCalls: 0 }));
