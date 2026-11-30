import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { WeatherEvidence } from '../../../../src/domain/schemas/evidence';
import { compareEvidenceSeries, evidenceCoverage } from '../../../../src/domain/normalization/evidence';
import { analyzeEvidencePhotography } from '../../../../src/domain/photography/evidence-analysis';
import { calculateSolarEvents } from '../../../../src/domain/solar';
import { evidenceDigest, type EvidenceRequestIdentity } from '../../../../src/server/cache/evidence-key';
import { ModelArtifactSchema } from '../../../../src/server/journal/generation/contracts';
import { prepareJournalModels } from '../../../../src/server/journal/generation/service';
import { selectKnowledge } from '../../../../src/server/journal/generation/knowledge';
import { parseWeatherEvidence } from '../../../../src/server/providers/weather-evidence/adapter';
import { syntheticKnowledge } from '../synthetic';
import samples from './samples.v1.json';

export { samples };
type WeatherProfile = keyof typeof samples.weatherCapture.assets;
function checked(path: string, digest: string) {
    const bytes = readFileSync(path);
    if (createHash('sha256').update(bytes).digest('hex') !== digest) throw new Error(`block-sample-digest:${path}`);
    return bytes;
}
export function frozenCapture(caseId: string) {
    const row = samples.cases.find(row => row.id === caseId);
    if (!row) throw new Error('unknown-block-sample');
    const manifest = JSON.parse(checked(samples.weatherCapture.manifest, samples.weatherCapture.sha256).toString()) as {request: EvidenceRequestIdentity};
    const start = Date.parse(`${row.targetDate}T00:00:00+08:00`);
    const request = {
        ...manifest.request, target: {...manifest.request.target, localDate: row.targetDate},
        range: {start: new Date(start).toISOString(), end: new Date(start + 86400_000).toISOString()},
    };
    const batches = row.profiles.map(name => {
        const profile = name as WeatherProfile;
        const file = checked(resolve('tests/fixtures/weather-evidence-live', `${profile}.json`), samples.weatherCapture.assets[profile]);
        const {body, capturedAt} = JSON.parse(file.toString());
        return parseWeatherEvidence(body, profile, request, Date.parse(capturedAt));
    });
    const series = batches.flatMap(batch => batch.series);
    const failures = batches.flatMap(batch => batch.failures);
    const evidence: WeatherEvidence = {schemaVersion: 'weather-evidence-v1',
        id: evidenceDigest({request, sources: row.profiles, series, failures}), target: request.target,
        requestedRange: request.range, samplingPlan: request.samplingPlan, series, failures,
        actualCoverage: evidenceCoverage(series, request.range), comparisons: compareEvidenceSeries(series, evidenceDigest),
    };
    return prepareJournalModels({evidence, solar: calculateSolarEvents(row.targetDate, evidence.target), now: row.assessedAt, pointId: 'local'});
}

export function frozenSpatialCapture(cache = process.env.HIKARI_EVALUATION_CACHE ?? resolve(homedir(), 'Library/Caches/HikariDaily/interpretation-evaluation')) {
    const sample = samples.spatialStress;
    const result = JSON.parse(checked(sample.weatherManifest, sample.manifestSha256).toString()) as {asset: {cachePath: string; sha256: string}};
    if (result.asset.sha256 !== sample.weatherSha256) throw new Error('block-spatial-source-mismatch');
    const evidence = JSON.parse(gunzipSync(checked(resolve(cache, result.asset.cachePath), sample.weatherSha256)).toString()) as WeatherEvidence;
    const sunset = JSON.parse(gunzipSync(checked(resolve(cache, sample.physicalCachePath), sample.physicalSha256)).toString());
    if (sunset.input.evidenceId !== evidence.id || Date.parse(sunset.assessedAt) !== Date.parse(sample.assessedAt))
        throw new Error('block-spatial-assessment-mismatch');
    const solar = calculateSolarEvents(evidence.target.localDate, evidence.target);
    const photography = analyzeEvidencePhotography({evidence, solar, pointId: 'observer', now: sample.assessedAt});
    return ModelArtifactSchema.parse({schemaVersion: 'journal-model-artifact-v1', evidence, solar, photography, sunset});
}

export async function frozenKnowledge(models: ReturnType<typeof frozenCapture>) {
    checked(samples.knowledge.path, samples.knowledge.sha256);
    const result = await selectKnowledge(models, syntheticKnowledge);
    if (result.coverage === 'unavailable' || result.knowledgeSnapshot.retrieverVersion !== samples.knowledge.retrieverVersion
        || result.knowledgeSnapshot.policyVersion !== samples.knowledge.policyVersion)
        throw new Error('block-knowledge-sample-mismatch');
    return result;
}
