/** T09 runner: this module never imports or opens observation labels. */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { assessPhysicalSunset } from '../../src/domain/photography/sunset-physics';
import { calculateSolarEvents } from '../../src/domain/solar';
import type { WeatherEvidence } from '../../src/domain/schemas/evidence';
export {assertFrozenParameters} from './frozen_parameters';

export const root = resolve('research/interpretation');
export const cache = process.env.HIKARI_EVALUATION_CACHE ?? resolve(homedir(), 'Library/Caches/HikariDaily/interpretation-evaluation');
export const evaluationCache = resolve(cache, 'T09');
export const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
export const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
export function evidenceFor(caseId: string): WeatherEvidence {
  const manifest = json(resolve(root, 'exports-spatial', `${caseId}.json`));
  const bytes = readFileSync(resolve(cache, manifest.asset.cachePath));
  if (sha(bytes) !== manifest.asset.sha256) throw Error('INPUT_DIGEST_MISMATCH:' + caseId);
  return JSON.parse(gunzipSync(bytes).toString('utf8'));
}
export const geometryParameters = json(resolve(root,'evaluation/engineering-parameters.json'));
export const normalGeometryParameters = json(resolve(root,'evaluation/geometry-domain-parameters.json'));

async function main() {
  const split = process.argv[2] ?? 'calibration', only = process.argv[3];
  if (!['calibration', 'independent'].includes(split)) throw Error('SPLIT_REQUIRED');
  const candidates = json(resolve(root, 'cohort.json')).candidates.filter((c: {split: string; id: string; tier: string}) => c.split === split && c.tier === 'initial' && (!only || c.id === only));
  mkdirSync(resolve(evaluationCache, 'raw'), {recursive: true});
  for (const row of candidates) {
    const output = resolve(evaluationCache, 'raw', row.id + '.json.gz');
    if (existsSync(output)) {
      const cached=JSON.parse(gunzipSync(readFileSync(output)).toString());
      const asset=json(resolve(root,'exports-spatial',row.id+'.json')).asset;
      if(cached.inputAsset.sha256!==asset.sha256||![geometryParameters,normalGeometryParameters].some(p=>JSON.stringify(cached.result.parameters)===JSON.stringify(p)))throw Error('STALE_GEOMETRY_CACHE:'+row.id);
      console.log(JSON.stringify({id: row.id, cached: true, validationIdentity:JSON.stringify(cached.result.parameters)===JSON.stringify(geometryParameters)?'historical-v1-original-cache':'domain-valid-v2-cache'})); continue;
    }
    const evidence = evidenceFor(row.id), solar = calculateSolarEvents(evidence.target.localDate, evidence.target);
    const start = Date.now();
    const result = assessPhysicalSunset({evidence, solar, now: evidence.requestedRange.start, pointId: 'observer', parameters: normalGeometryParameters});
    if (!result.evaluationRanges.some(r => Date.parse(r.start) <= Date.parse(evidence.requestedRange.start) && Date.parse(r.end) >= Date.parse(evidence.requestedRange.end))) throw Error('ASTRAL_WINDOW_NOT_COVERED');
    const bytes = gzipSync(JSON.stringify({caseId: row.id, inputAsset: json(resolve(root, 'exports-spatial', row.id + '.json')).asset,
      durationMs: Date.now() - start, historicalScoringParameters:geometryParameters,
      validationVersion:'physical-sunset-parameter-validation-v2',geometryReplay:'domain-valid geometry; historical scoring only via projectPhysical', result}));
    writeFileSync(output, bytes);
    console.log(JSON.stringify({id: row.id, durationMs: Date.now() - start, bytes: bytes.length, state: result.state,
      frames: result.sequence.length, score: result.overall.score, coverage: result.overall.coverageFraction}));
  }
}
if (process.argv[1]?.endsWith('run_models.ts')) await main();
