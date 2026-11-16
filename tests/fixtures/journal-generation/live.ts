/** Authorized T08 probe. Public one-point weather only; files stay under /tmp.
 * Run with env-file wrappers and --conditions=react-server. --prepare performs
 * no external inference; --generate runs one complete bounded generation. */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createWeatherEvidenceLoader } from '../../../src/server/source-loader/evidence';
import { DEFAULT_PHYSICAL_SUNSET_PARAMETERS } from '../../../src/domain/photography/sunset-physics/parameters';
import { calculateSolarEvents } from '../../../src/domain/solar';
import { shanghaiDate } from '../../../src/domain/time';
import { getSiteConfigView, generateStructured } from '../../../src/server/journal/model';
import {assertPublicJson} from '../../../src/server/journal/store';
import { createJournalGenerator } from '../../../src/server/journal/generation/graph';
import { allCopies, renderJournalCopy } from '../../../src/content/journal';
import { syntheticModel } from './synthetic';
import type { WeatherEvidence } from '../../../src/domain/schemas/evidence';
const directory = process.env.HIKARI_JOURNAL_EVIDENCE_DIR ?? '/tmp/hikari-t08-live';
await mkdir(directory, {
    recursive: true
});
const mode = process.argv[2] ?? '--prepare', started = Date.now();
let evidence: WeatherEvidence;
if (mode === '--prepare') {
    const localDate = shanghaiDate(Date.now());
    const target = {
        locationId: 'geonames:1800163', localDate, latitude: 28.684, longitude: 115.854
    };
    const range = {
        start: `${localDate}T00:00:00+08:00`, end: new Date(Date.parse(`${localDate}T00:00:00+08:00`) + 86400000).toISOString()
    };
    evidence = await createWeatherEvidenceLoader()({
        target, range, run: {
            kind: 'latest-composite'
        }, samplingPlan: {
            id: 't08-live-local-v1', version: '1', points: [{
                    id: 'local', latitude: target.latitude, longitude: target.longitude
                }], pressureLevelsHpa: [...DEFAULT_PHYSICAL_SUNSET_PARAMETERS.pressureLevelsHpa]
        }
    });
    await writeFile(`${directory}/evidence.json`, JSON.stringify(evidence));
}
else
    evidence = JSON.parse(await readFile(`${directory}/evidence.json`, 'utf8'));
const config = await getSiteConfigView(), calls: {
    purpose: string;
    inputBytes: number;
}[] = [];
const mock = syntheticModel();
const model: typeof generateStructured = async (request) => {
    const inputBytes = Buffer.byteLength(JSON.stringify({
        purpose: request.purpose, promptVersion: request.promptVersion, instructions: request.instructions, input: request.input, outputSchema: (await import('zod')).z.toJSONSchema(request.outputSchema)
    }));
    calls.push({
        purpose: request.purpose, inputBytes
    });
    console.log(JSON.stringify({
        event: 'call', purpose: request.purpose, inputBytes, live: mode === '--generate'
    }));
    const result=mode === '--generate' ? await generateStructured(request) : await mock.model(request);
    if(mode==='--generate') {
        let safe:unknown=result;
        try{assertPublicJson(result);}catch{
            const {output,...metadata}=result;
            safe={...metadata,output:null,outputOmitted:true};
        }
        await writeFile(`${directory}/response-${request.requestId}.json`,JSON.stringify(safe));
    }
    return result;
};
const now = new Date().toISOString();
const result = await createJournalGenerator({
    model
})({
    evidence, solar: calculateSolarEvents(evidence.target.localDate, evidence.target), now, pointId: 'local', configVersion: config.version, requestId: `t08-${mode === '--generate' ? 'live' : 'dry'}-${Date.now()}`
});
await writeFile(`${directory}/${mode === '--generate' ? 'result' : 'dry'}.json`, JSON.stringify(result));
const body = result.status === 'generated' ? result.candidate.body : result.body;
const reading = allCopies(body).map(copy => `## ${copy.id}\n\n短段：\n${renderJournalCopy(body, copy, 'short')}\n\n全文：\n${renderJournalCopy(body, copy, 'full')}\n`).join('\n');
await writeFile(`${directory}/${mode === '--generate' ? 'reading' : 'dry-reading'}.md`, reading);
const analysis = result.status === 'generated' ? result.candidate.analysis : result.analysis;
console.log(JSON.stringify({
    status: result.status, reason: result.status === 'foundation' ? result.reason : null, target: evidence.target, now, weatherSeries: evidence.series.length, weatherFailures: evidence.failures.map(f => ({
        sourceId: f.sourceId, code: f.code
    })),
    weatherDurationMs: mode === '--prepare' ? Date.now() - started : null, calls, runs: analysis.runs, checks: analysis.checks, trace: analysis.trace, durationMs: Date.now() - started, files: directory
}));
process.exit(result.status === 'generated' ? 0 : 2);
