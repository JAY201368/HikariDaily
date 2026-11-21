import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { z } from 'zod';
import { allCopies, renderJournalCopy } from '../src/content/journal';
import { checkSiteConfigVersion, loadSiteConfig } from '../src/server/journal/model/config';
import { SiteModelError } from '../src/server/journal/model/errors';
import { closeDatabase, query } from '../src/server/workspace/db';
import { digest } from '../src/server/journal/store/contracts';
import {
    BlockRunMeasurementsSchema, createBlockManifest, memoryBlockRunProgress, planningConfig, realBlockExecutionClock,
    reviewSectionType, runJournalBlocks, siteBlockCallExecutor,
} from '../src/server/journal/generation/blocks';
import { frozenCapture, frozenKnowledge, samples } from '../tests/fixtures/journal-generation/blocks/samples';
import { syntheticKnowledge } from '../tests/fixtures/journal-generation/synthetic';

// Both provider profiles use the same preselected case, including all 31 sections.
const caseId = 'multi-window';
const operatorRequest = z.strictObject({
    database: z.string().min(1).max(63),
    schema: z.string().min(1).max(63),
    maxProviderCalls: z.number().int().positive().optional(),
    measurements: BlockRunMeasurementsSchema.refine(value => value.mode !== 'test'),
});
const readLimit = 128 * 1024;
async function readOperatorFile(path: string) {
    const file = await open(path, constants.O_NOFOLLOW | constants.O_NONBLOCK | constants.O_RDONLY);
    try {
        const info = await file.stat();
        if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0 || info.size > readLimit)
            throw new Error('MEASUREMENT_INPUT_PERMISSIONS');
        const buffer = Buffer.alloc(readLimit + 1);
        let length = 0;
        while (length < buffer.length) {
            const {bytesRead} = await file.read(buffer, length, buffer.length - length, null);
            if (!bytesRead) break;
            length += bytesRead;
        }
        if (length > readLimit) throw new Error('MEASUREMENT_INPUT_LIMIT');
        return operatorRequest.parse(JSON.parse(buffer.toString('utf8', 0, length)));
    } finally { await file.close(); }
}

async function realSample(inputPath: string, outputPath: string) {
    const url = process.env.HIKARI_BLOCK_MEASUREMENT_DATABASE_URL;
    if (!url) throw new Error('MEASUREMENT_DATABASE_REQUIRED');
    const operator = await readOperatorFile(inputPath);
    const output = await open(outputPath, 'wx', 0o600);
    const clock = realBlockExecutionClock();
    const claimedAtMs = clock.now();
    let failureCode = 'MEASUREMENT_FAILED';
    const controller = new AbortController();
    const cancel = () => controller.abort();
    process.once('SIGINT', cancel);
    process.once('SIGTERM', cancel);
    try {
        process.env.HIKARI_DATABASE_URL = url;
        const {rows: [actual]} = await query<{database: string; schema: string}>('SELECT current_database() AS database, current_schema() AS schema');
        if (actual.database !== operator.database || actual.schema !== operator.schema)
            throw new Error('MEASUREMENT_DATABASE_MISMATCH');
        const config = planningConfig(await loadSiteConfig(operator.measurements.evidence.identity.version));
        const frozen = samples.cases.find(row => row.id === caseId)!;
        const models = frozenCapture(caseId);
        const {knowledge, knowledgeSnapshot} = await frozenKnowledge(models);
        const run = {generationRunId: randomUUID(), originalTargetId: digest({sample: caseId, target: models.evidence.target}),
            evidenceId: models.evidence.id, claimedAtMs};
        const manifest = createBlockManifest(models, run, config, knowledgeSnapshot);
        const assessedAt = Date.parse(models.photography.assessedAt);
        if (models.evidence.id !== frozen.weatherId || !Number.isFinite(assessedAt) || assessedAt !== Date.parse(frozen.assessedAt) ||
            knowledgeSnapshot.selectionDigest !== frozen.knowledgeSelectionDigest || digest(manifest.blocks.map(block => block.blockKey)) !== frozen.keySetDigest ||
            manifest.blocks.filter(block => block.stage === 'editorial').length !== frozen.editorialBlocks)
            throw new Error('MEASUREMENT_FROZEN_SAMPLE_MISMATCH');
        const progress = memoryBlockRunProgress();
        let authorizations = 0;
        const execute = siteBlockCallExecutor(async () => {
            if (operator.maxProviderCalls !== undefined && authorizations >= operator.maxProviderCalls)
                throw new SiteModelError('SITE_MODEL_BUDGET_EXCEEDED');
            authorizations++;
        });
        const result = await runJournalBlocks({run, configuration: config, models, knowledge, knowledgeSnapshot, measurements: operator.measurements}, {
            progress, clock, signal: controller.signal, execute, knowledge: syntheticKnowledge.authority,
            checkAuthority: async () => checkSiteConfigVersion(config.version),
        });
        const records = progress.read(run.generationRunId)!;
        const calls = records.events.flatMap(event => event.type === 'prepared' ? [event.dispatch] : []);
        const outcomes = new Map(records.events.flatMap(event => event.type === 'settled' ? [[event.outcome.dispatchId, event.outcome] as const] : []));
        const takes = calls.map(call => {
            const outcome = outcomes.get(call.dispatchId), receipt = outcome?.execution?.receipt;
            return {dispatchId: call.dispatchId, operation: call.operation, technicalAttempt: call.technicalAttempt,
                purpose: call.size.kind, size: call.size, estimate: call.estimate,
                lockWaitMs: receipt?.lockWaitMs ?? null, dispatchWaitMs: receipt?.dispatchWaitMs ?? null,
                providerDurationMs: receipt?.providerDurationMs ?? null, responseBytes: receipt?.responseBytes ?? outcome?.original?.bytes ?? null,
                usage: outcome?.execution?.usage ?? null, requested: outcome?.execution?.requested ?? null, observed: outcome?.execution?.observed ?? null,
                runtimeVersion: outcome?.execution?.runtimeVersion ?? null, dispatchState: outcome?.dispatchState ?? null, outcome: outcome?.code ?? outcome?.status ?? null,
                elapsedMs: outcome ? outcome.settledAtMs - call.preparedAtMs : null,
                estimateDifferenceMs: outcome ? outcome.settledAtMs - call.preparedAtMs - call.estimate.callMs : null,
                deadlineMs: call.deadlineMs, remainingMs: outcome ? manifest.deadlineMs - outcome.settledAtMs : null};
        });
        const review = calls.flatMap(call => 'review' in call.context ? [call.context.review] : []);
        const edition = result.candidate?.edition ?? result.draft;
        const byDispatch = new Map(calls.map(call => [call.dispatchId, call]));
        const firstPass = records.events.flatMap(event => event.type === 'compiled' && byDispatch.get(event.dispatchId)?.operation.kind === 'initial'
            ? event.blocks.filter(block => block.state === 'accepted') : []).length;
        const acceptedRepairs = records.events.flatMap(event => event.type === 'compiled' && byDispatch.get(event.dispatchId)?.operation.kind === 'repair'
            ? event.blocks.filter(block => block.state === 'accepted') : []).length;
        const sections = edition ? allCopies(edition.content).map(copy => ({
            id: copy.id, type: reviewSectionType(copy.id),
            shortBytes: Buffer.byteLength(JSON.stringify(copy.short)) - 2, fullBytes: Buffer.byteLength(JSON.stringify(copy.full)) - 2,
            shortExportDigest: digest(renderJournalCopy(edition.content, copy, 'short')), fullExportDigest: digest(renderJournalCopy(edition.content, copy, 'full')),
        })) : [];
        const summary = {
            run: run.generationRunId, case: frozen.id, mode: operator.measurements.mode, provider: config.provider,
            result: result.status, code: result.status === 'failed' ? result.code : null, elapsedMs: result.elapsedMs,
            commitReserveMs: result.commitReserveMs, authorizations, budget: result.budget, reservations: result.reservations,
            actualDispatches: result.dispatches, firstPassBlocks: firstPass, acceptedRepairs,
            completeReviewSections: review.map(request => request.input.sections.length),
            candidateDigest: result.candidate ? digest(result.candidate) : null,
        };
        await output.writeFile(JSON.stringify({summary, frozen, measurements: operator.measurements, sections, takes, records, result}) + '\n');
        console.info(JSON.stringify(summary));
        if (result.status === 'failed') process.exitCode = 1;
    } catch (error) {
        if (error instanceof SiteModelError) failureCode = error.code;
        else if (error instanceof Error && /^MEASUREMENT_[A-Z_]+$/u.test(error.message)) failureCode = error.message;
        await output.writeFile(JSON.stringify({mode: operator.measurements.mode, case: caseId, result: 'failed', code: failureCode}) + '\n');
        console.error(JSON.stringify({code: failureCode}));
        process.exitCode = 1;
    } finally {
        process.removeListener('SIGINT', cancel);
        process.removeListener('SIGTERM', cancel);
        await output.close();
        await closeDatabase();
    }
}

try {
    const [authorization, input, output] = process.argv.slice(2);
    if (process.argv.length !== 5 || authorization !== '--authorized-isolated-provider-run')
        throw new Error('MEASUREMENT_AUTHORIZATION_REQUIRED');
    await realSample(input, output);
} catch (error) {
    const code = error instanceof Error && /^MEASUREMENT_[A-Z_]+$/u.test(error.message) ? error.message : 'MEASUREMENT_INPUT_INVALID';
    console.error(JSON.stringify({code}));
    process.exitCode = 1;
}
