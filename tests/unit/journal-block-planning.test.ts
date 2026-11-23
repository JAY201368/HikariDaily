import { beforeAll, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { sectionPlan } from '../../src/content/journal';
import { fuseJournalAnalysis } from '../../src/domain/photography/fusion';
import { digest } from '../../src/server/journal/store/contracts';
import { SITE_MODEL_BUDGET } from '../../src/server/journal/model/profile-settings';
import {
    BLOCK_VERSIONS, ConsumerBlockSchemas, assertBlockGraph, assertGroupContextRecord,
    batchModelRequest, checkActualReview, checkCallCapacity, configurationIdentity, createAnalysisFactSheet, createBlockCatalogs,
    createBlockManifest, createDispatchBudget, createEditorialPlan, createGroupContexts, estimateEditionTimeline,
    makeBatchEnvelope, measureModelPrompt, packBlockBatches, planEditionBatches, planReviewRounds, reviewOutputSchema,
    reviewReasonGrants, reviewSectionGrants, reviewSectionType, serializeModelPrompt, windowKey,
    type CallEnvelope, type ConfigurationEvidence, type PlanningConfig, type ReviewAuthorityShape, type ReviewInput,
    type ReviewMeasurement, type TimelineInput,
} from '../../src/server/journal/generation/blocks';
import { frozenCapture, frozenKnowledge, frozenSpatialCapture, samples } from '../fixtures/journal-generation/blocks/samples';

const config: PlanningConfig = {version: 3, profileId: 'frozen-profile', profileRevision: 2, model: 'fixture-luna', timeoutMs: 600_000,
    maxInFlightPerRun: 1, provider: 'codex-subscription', effort: 'max'};
const compatible: PlanningConfig = {version: 4, profileId: 'frozen-http', profileRevision: 4, model: 'fixture-chat', timeoutMs: 600_000,
    maxInFlightPerRun: 2, provider: 'openai-compatible', outputMode: 'json_schema'};
const claimedAtMs = 1_800_000_000_000;
const testRun = (evidenceId: string) => ({generationRunId: 'frozen-run', originalTargetId: 'frozen-target', evidenceId, claimedAtMs});
const allKinds: CallEnvelope['kind'][] = ['analysis', 'editorial', 'analysis-repair', 'editorial-repair', 'review', 'review-followup'];

async function prep(models: ReturnType<typeof frozenCapture>, selectedConfig: PlanningConfig = config) {
    const {knowledge, knowledgeSnapshot} = await frozenKnowledge(models);
    const manifest = createBlockManifest(models, testRun(models.evidence.id), selectedConfig, knowledgeSnapshot);
    const factSheet = createAnalysisFactSheet(manifest, models);
    const catalogs = createBlockCatalogs(manifest, models, knowledge);
    const fusion = fuseJournalAnalysis(models.photography, models.sunset, null);
    const plan = createEditorialPlan(manifest, models, factSheet, fusion);
    const analysisKeys = manifest.blocks.filter(block => block.stage === 'analysis').map(block => block.blockKey);
    const editorialKeys = manifest.blocks.filter(block => block.stage === 'editorial').map(block => block.blockKey);
    const analysis = createGroupContexts(manifest, catalogs, factSheet, analysisKeys);
    const accepted = Object.fromEntries(analysis.flatMap(group => group.blocks.map(({block, contextDigest}) =>
        [block.blockKey, {revisionDigest: contextDigest, summary: {accepted: block.objectId}}])));
    const editorial = createGroupContexts(manifest, catalogs, factSheet, editorialKeys, {accepted, plan});
    return {models, manifest, knowledgeSnapshot, factSheet, catalogs, fusion, plan, analysisKeys, editorialKeys, analysis, editorial, accepted};
}
let ordinary: Awaited<ReturnType<typeof prep>>;
let multiple: Awaited<ReturnType<typeof prep>>;
let missing: Awaited<ReturnType<typeof prep>>;
beforeAll(async () => {
    ordinary = await prep(frozenCapture('ordinary'));
    multiple = await prep(frozenCapture('multi-window'));
    missing = await prep(frozenCapture('missing'));
}, 30_000);
function verifySample(sample: Awaited<ReturnType<typeof prep>>, frozen: typeof samples.cases[number] | typeof samples.spatialStress) {
    expect(sample.models.evidence.id).toBe(frozen.weatherId);
    expect(sample.manifest.models).toMatchObject({
        photographyVersion: samples.contracts.modelVersions.photography,
        photographyParameters: samples.contracts.modelVersions.photographyParameters,
        sunsetVersion: samples.contracts.modelVersions.sunset,
        sunsetParameters: samples.contracts.modelVersions.sunsetParameters,
    });
    expect(sample.knowledgeSnapshot.selectionDigest).toBe(frozen.knowledgeSelectionDigest);
    expect(digest(sample.manifest.blocks.map(block => block.blockKey))).toBe(frozen.keySetDigest);
    expect([sample.analysisKeys.length, sample.editorialKeys.length]).toEqual([frozen.analysisBlocks, frozen.editorialBlocks]);
}
const compactOutput = (batch: ReturnType<typeof makeBatchEnvelope>, size: CallEnvelope) => ({
    ...size, outputBytes: Math.min(1400 * batch.slots.length, size.outputBytes),
});
function configEvidence(profile: PlanningConfig = config, times: Partial<Record<CallEnvelope['kind'], number>> = {}): ConfigurationEvidence {
    return {identity: configurationIdentity(profile), basis: 'controlled-clock', source: 'T01 controlled clock with T15 pressure timings',
        lockWaitMs: 0, capacity: {maxContextTokens: 500_000, maxOutputTokens: 240_000, maxHttpBodyBytes: 800_000,
            responseOverheadBytes: 512, inputTokensPerByte: 0.5, outputTokensPerByte: 0.5, fixedInputTokens: 256, verifiedParallelism: 2},
        durations: allKinds.map(kind => ({kind, maxPromptBytes: SITE_MODEL_BUDGET.inputBytes, maxOutputBytes: SITE_MODEL_BUDGET.outputBytes,
            providerMs: times[kind] ?? 60_000, sampleCount: 1, source: 'controlled-clock duration', timedOut: false}))};
}
function shapeFor(sample: Awaited<ReturnType<typeof prep>>): ReviewAuthorityShape {
    const planFacts = sample.plan.authorityFacts.map(fact => fact.text);
    const claims = Object.values(sample.plan.claims).map(claim => claim.rendered);
    const authority = Object.fromEntries([...planFacts, ...claims].map((text, i) => [`a${i}`, text]));
    return {version: BLOCK_VERSIONS.review, editionDraftDigest: digest('frozen edition'), planDigest: sample.plan.planDigest, authority,
        sections: Object.entries(reviewSectionGrants(sample.manifest)).map(([key, blockKey]) => ({
            key, duty: sample.plan.duties[blockKey].owns,
            sectionType: reviewSectionType(sample.manifest.blocks.find(block => block.blockKey === blockKey)!.objectId),
            authorityRefs: ['a0'], ownedBy: [],
        })),
        reasons: Object.entries(reviewReasonGrants(sample.manifest)).map(([key, blockKey]) => ({
            key, duty: '解释摄影依据。', authorityRefs: ['a0'], exports: ['s0'],
            reasonType: sample.manifest.blocks.find(block => block.blockKey === blockKey)!.kind as 'opportunity' | 'window' | 'sunset',
        }))};
}
const roundCalls = (profile: PlanningConfig = config): [CallEnvelope, CallEnvelope] => [
    {id: 'r1', kind: 'review', promptBytes: 30_000, httpBodyBytes: profile.provider === 'openai-compatible' ? 31_000 : null, outputBytes: 3000},
    {id: 'r2', kind: 'review-followup', promptBytes: 50_000, httpBodyBytes: profile.provider === 'openai-compatible' ? 51_000 : null, outputBytes: 3000},
];
const call = (kind: CallEnvelope['kind'], id: string, profile: PlanningConfig = config): CallEnvelope => ({
    id, kind, promptBytes: 2400, httpBodyBytes: profile.provider === 'openai-compatible' ? 2800 : null, outputBytes: 800,
});
const local = {preparationMs: 12_000, fusionMs: 6000, compilationMs: 9000, finalizationMs: 8000, commitMs: 10_000};
const timeline = (profile: PlanningConfig = config): TimelineInput => ({
    config: profile, evidence: configEvidence(profile, {analysis: samples.nanchangFailure.historicalProviderMs.analysis,
        'analysis-repair': samples.nanchangFailure.historicalProviderMs.repair, editorial: 150_000, review: 60_000, 'review-followup': 75_000}),
    claimedAtMs, nowMs: claimedAtMs, deadlineMs: claimedAtMs + 1800_000, phase: 'before-editorial', planningStage: 'initial',
    waitMs: samples.nanchangFailure.priorApproximateLockMs, ...local,
    work: {analysis: [call('analysis', 'a1', profile), call('analysis', 'a2', profile)], editorial: [call('editorial', 'e1', profile), call('editorial', 'e2', profile)],
        reviews: roundCalls(profile), representativeRepair: call('analysis-repair', 'repair', profile)},
});

describe('T01 frozen block planning', () => {
    it('freezes each opportunity and window, all fixed and dynamic sections, with stable group identities', () => {
        for (const [sample, frozen] of [ordinary, multiple, missing].map((sample, i) => [sample, samples.cases[i]] as const))
            verifySample(sample, frozen);
        const {models, manifest, knowledgeSnapshot} = multiple;
        expect(manifest.blocks.filter(block => block.kind === 'opportunity')).toHaveLength(33);
        expect(manifest.blocks.filter(block => block.kind === 'window')).toHaveLength(33);
        const sections = manifest.blocks.filter(block => block.kind === 'section').sort((a, b) => a.rank - b.rank);
        expect(sections.filter(block => !block.objectId.startsWith('goal:'))).toHaveLength(26);
        expect(sections.map(({objectId: id, factIds}) => ({id, factIds}))).toEqual(sectionPlan(models));
        expect(sections.length).toBeGreaterThan(26);
        expect(() => assertBlockGraph(manifest.blocks)).not.toThrow();
        const shuffled = {...models, photography: {...models.photography, opportunities: [...models.photography.opportunities].reverse(), windows: [...models.photography.windows].reverse()}};
        expect(createBlockManifest(shuffled, manifest.run, config, knowledgeSnapshot).groups).toEqual(manifest.groups);
        const bad = manifest.blocks.map(block => block.blockKey === 'sunset' ? {...block, dependencies: [block.blockKey]} : block);
        expect(() => assertBlockGraph(bad)).toThrow('block-dependency-graph');
    });

    it('represents empty opportunities and windows, true missingness, and rejects crossing the frozen product day', () => {
        const {models, manifest, knowledgeSnapshot} = missing;
        const empty = {...models, photography: {...models.photography, opportunities: [], windows: []}};
        const emptyManifest = createBlockManifest(empty, manifest.run, config, knowledgeSnapshot);
        expect(emptyManifest.blocks.filter(block => block.stage === 'analysis').map(block => block.blockKey)).toEqual(['preferences', 'sunset']);
        expect(emptyManifest.blocks.filter(block => block.kind === 'section')).toHaveLength(26);
        expect(models.sunset.overall.level).toBeNull();
        expect(missing.catalogs.catalogs.preferences.preferredWindowKeys).toEqual({});
        const nextDay = {...models, photography: {...models.photography, assessedAt: '2026-11-17T16:00:00Z'}};
        expect(() => createBlockManifest(nextDay, manifest.run, config, knowledgeSnapshot)).toThrow('block-run-local-date');
    });

    it('keeps an explicit cross-midnight window in the frozen issue date', () => {
        const {models, manifest, knowledgeSnapshot} = ordinary;
        const [first, ...windows] = models.photography.windows;
        const range = {start: '2026-11-16T15:50:00Z', end: '2026-11-16T16:10:00Z'};
        const crossing = {...first, range, remainingRange: range, remainingMinutes: 20,
            status: 'future' as const, qualification: 'eligible' as const, short: false};
        const fixture = {...models, photography: {...models.photography, windows: [crossing, ...windows]}};
        const frozen = createBlockManifest(fixture, manifest.run, config, knowledgeSnapshot);
        const facts = createAnalysisFactSheet(frozen, fixture);
        const plan = createEditorialPlan(frozen, fixture, facts, fuseJournalAnalysis(fixture.photography, fixture.sunset, null));
        expect(frozen.target.localDate).toBe('2026-11-16');
        expect(Object.values(plan.claims).find(claim => claim.windowId === first.id)).toMatchObject({
            range, remainingRange: range, status: 'future', rendered: expect.stringContaining('23:50—次日00:10'),
        });
    });

    it('validates a mixed draft by its individual grants', () => {
        const group = ordinary.analysis.find(group => group.blocks.length === 2)!;
        const envelope = makeBatchEnvelope([group], group.blocks.map(block => block.block.blockKey));
        expect(envelope.slots.map(slot => slot.grant.kind)).toEqual(['opportunity', 'window']);
        const opportunity = {physicalLevel: null, imageLevel: 3, reason: [{quantities: [], explanation: '沿着建筑边缘组织主体与背景。'}],
            evidenceIds: envelope.slots[0].catalog.evidenceKeys.slice(0, 1), knowledgeKeys: [], factIds: ['f0'],
            factors: [{kind: 'composition', effect: 'neutral', factIds: ['f0']}]};
        const tradeoff = {reason: opportunity.reason, evidenceIds: [], knowledgeKeys: [], factIds: ['f0']};
        expect(envelope.outputSchema.safeParse({b0: opportunity, b1: tradeoff}).success).toBe(true);
        expect(envelope.outputSchema.shape.b0.safeParse(opportunity).success).toBe(true);
        expect(envelope.outputSchema.shape.b1.safeParse(opportunity).success).toBe(false);
        expect(envelope.outputSchema.safeParse({b0: opportunity, b1: tradeoff, sunset: {}}).success).toBe(false);
        expect(envelope.outputSchema.shape.b1.safeParse({...tradeoff, factIds: ['f99999']}).success).toBe(false);
        expect(ConsumerBlockSchemas.preferences.safeParse([]).success).toBe(true);
    });

    it('exposes conditional weather support in the versioned analysis and repair prompts', () => {
        const {analysis, catalogs, factSheet, manifest} = multiple;
        const source = analysis.find(group => group.blocks.some(block => Object.keys(block.catalog.evidenceNeedsFacts).length))!;
        const {block: {blockKey}, catalog} = source.blocks.find(block => Object.keys(block.catalog.evidenceNeedsFacts).length)!;
        const request = makeBatchEnvelope([source], [blockKey]);
        const {rules} = catalogs.references;
        const applicable = rules.forScope(catalog.scope!).evidence([]);
        const conditional = catalog.evidenceKeys.filter(key => !applicable(catalogs.supportIndex[key]));
        expect(conditional.length).toBeGreaterThan(0);
        const unconditional = catalog.evidenceKeys.filter(key => applicable(catalogs.supportIndex[key]));
        expect(Object.keys(catalog.evidenceNeedsFacts)).toEqual(conditional);
        expect(request.message.input).toMatchObject({blocks: {b0: {allowed: {evidence: unconditional,
            evidenceNeedsFacts: catalog.evidenceNeedsFacts}}}});
        const scope = rules.forScope(catalog.scope!);
        const candidates = Object.keys(catalog.factKeys);
        for (const key of conditional) {
            const clauses = catalog.evidenceNeedsFacts[key];
            expect(clauses.every(clause => clause.length && clause.every(alias => catalog.factKeys[alias].startsWith('weather:')))).toBe(true);
            for (const selection of [[], candidates, ...candidates.map(alias => [alias]),
                clauses.map(clause => clause[0]), ...clauses.map(clause => candidates.filter(alias => !clause.includes(alias)))]) {
                const enabled = clauses.every(clause => clause.some(alias => selection.includes(alias)));
                expect(enabled).toBe(scope.evidence(selection.map(alias => catalog.factKeys[alias]))(catalogs.supportIndex[key]));
            }
        }
        expect(request.message).toMatchObject({promptVersion: BLOCK_VERSIONS.analysisPrompt});
        expect(request.message.instructions).toContain('[单位,exact掩码,approximate掩码]');
        expect(request.message.instructions).toContain('precision:null');
        expect(request.message.instructions).toContain('每组别名');
        const repairs = {[blockKey]: {parentDigest: '0'.repeat(64), original: null,
            issues: [{code: 'analysis-evidence-scope', fieldPath: ['evidenceIds', 0]}]}};
        const groups = createGroupContexts(manifest, catalogs, factSheet, [blockKey], {repairs});
        expect(makeBatchEnvelope(groups, [blockKey]).message).toMatchObject({promptVersion: BLOCK_VERSIONS.analysisPrompt,
            instructions: expect.stringContaining('删除未被已选天气事实支持的 evidenceIds')});
        const restored = JSON.parse(JSON.stringify(groups)) as typeof groups;
        expect(serializeModelPrompt(makeBatchEnvelope(restored, [blockKey]).message)).toBe(serializeModelPrompt(makeBatchEnvelope(groups, [blockKey]).message));
        const {recordDigest, ...record} = restored[0];
        expect(recordDigest).toBe(digest(record));
        const wrongPrompt = {...record, promptVersion: BLOCK_VERSIONS.editorialPrompt};
        expect(() => assertGroupContextRecord({...wrongPrompt, recordDigest: digest(wrongPrompt)})).toThrow('group-context-record');
    });

    it('grants each column only its writable plan claims while retaining readable edition context', () => {
        const {editorial, plan} = multiple;
        const columns = editorial.flatMap(group => group.blocks);
        for (const column of columns) {
            const {block, claimKeys, editorial: note} = column;
            const expected = plan.duties[block.blockKey].claimIds.filter(id =>
                block.objectId !== 'headline' || plan.claims[id].act !== 'recommend' || plan.publicPlan.main === id);
            expect(Object.values(claimKeys).sort()).toEqual([...expected].sort());
            expect(Object.keys(note!.claims)).toEqual(expect.arrayContaining(plan.publicPlan.genreMain));
        }
        const headline = columns.find(column => column.block.objectId === 'headline')!;
        const otherRecommendations = plan.publicPlan.genreMain.filter(id => id !== plan.publicPlan.main);
        expect(otherRecommendations.length).toBeGreaterThan(0);
        for (const id of otherRecommendations) expect(Object.values(headline.claimKeys)).not.toContain(id);
        const envelope = makeBatchEnvelope(editorial, [headline.block.blockKey]);
        expect(envelope.message).toMatchObject({promptVersion: BLOCK_VERSIONS.editorialPrompt,
            input: {blocks: {b0: {allowed: {claims: headline.claimKeys}}}}});
        expect(envelope.message.instructions).toContain('事实性的日期、钟点、天气、受光和窗口状态用 fact 或 claim');
        expect(envelope.message.instructions).toContain('缺合适引用时直接写动作');
    });

    it('prioritizes related opportunities and windows over adjacent unrelated blocks and records real byte tradeoffs', () => {
        const {analysis, analysisKeys, models} = ordinary;
        const interleaved = [
            ...models.photography.opportunities.map(o => o.id as typeof analysisKeys[number]), 'preferences' as const, 'sunset' as const,
            ...models.photography.windows.map(window => windowKey(window.id)),
        ];
        const options = {config, promptLimit: 130_000, buildCallEnvelope: compactOutput};
        const ordered = packBlockBatches(analysis, {...options, policy: 'ordered', orderedKeys: interleaved});
        const related = packBlockBatches(analysis, {...options, policy: 'compact'});
        const shuffled = packBlockBatches([...analysis].reverse(), {...options, policy: 'compact'});
        expect(related.oversized).toHaveLength(0);
        expect(new Set(related.batches.flatMap(batch => batch.keys))).toEqual(new Set(analysisKeys));
        expect(related.packed).toEqual(analysisKeys.length);
        expect(related.batches.map(batch => batch.keys)).toEqual(shuffled.batches.map(batch => batch.keys));
        expect(related.metrics.relatedPairs).toBeGreaterThan(ordered.metrics.relatedPairs);
        expect(related.metrics.repeatedEvidenceBytes).toBeLessThan(ordered.metrics.repeatedEvidenceBytes);
        expect(related.metrics.maxPromptBytes).toBeLessThanOrEqual(options.promptLimit);
        expect(related.splitReasons.some(reason => reason.reason === 'prompt-bytes')).toBe(true);
        expect(ordinary.manifest.blocks.find(block => block.objectId === 'landscape:film')!.judgments).toEqual([]);
        console.info('T01 ordinary related vs ordered:', JSON.stringify({related: related.metrics, ordered: ordered.metrics,
            splitCount: [related.splitReasons.length, ordered.splitReasons.length]}));
    });


    it('places goal and handbook timing columns with their related genre advice', () => {
        const {editorial, manifest, editorialKeys} = ordinary;
        const options = {config, promptLimit: 60_000, buildCallEnvelope: compactOutput};
        const orderedKeys = manifest.blocks.filter(block => block.kind === 'section').sort((a, b) => a.rank - b.rank).map(block => block.blockKey);
        const ordered = packBlockBatches(editorial, {...options, policy: 'ordered', orderedKeys});
        const related = packBlockBatches(editorial, {...options, policy: 'compact'});
        expect(related.packed).toBe(editorialKeys.length);
        const mixed = related.batches.find(batch => batch.keys.includes('section:landscape:advice') &&
            batch.keys.includes('section:landscape:timing') && batch.keys.some(key => key.startsWith('section:goal:')));
        expect(mixed).toBeDefined();
        expect(ordered.packed).toBe(editorialKeys.length);
        expect(related.metrics.maxPromptBytes).toBeLessThanOrEqual(options.promptLimit);
        console.info('T01 editorial related vs ordered:', JSON.stringify({related: related.metrics, ordered: ordered.metrics,
            splitCount: [related.splitReasons.length, ordered.splitReasons.length]}));
    });

    it.skipIf(process.env.HIKARI_BLOCK_SPATIAL_REPLAY !== '1')('uses the full 209-point archived stress input and retains original support', async () => {
        const spatial = await prep(frozenSpatialCapture());
        verifySample(spatial, samples.spatialStress);
        expect(spatial.models.evidence.samplingPlan.points).toHaveLength(209);
        expect(spatial.models.evidence.series).toHaveLength(12540);
        const sunset = makeBatchEnvelope(spatial.analysis, ['sunset']);
        expect(sunset.evidence['sunset:geometry']).toBeDefined();
        const coverage = spatial.models.sunset.evidenceIds, sources = new Set(coverage);
        expect(Object.values(spatial.catalogs.supportIndex).flat().filter(id => sources.has(id)).sort()).toEqual([...coverage].sort());
        const options = {config, buildCallEnvelope: compactOutput};
        const ordered = packBlockBatches(spatial.analysis, {...options, policy: 'ordered', orderedKeys: spatial.analysisKeys});
        const related = packBlockBatches(spatial.analysis, {...options, policy: 'compact'});
        expect(related.packed).toBe(spatial.analysisKeys.length);
        expect(related.oversized).toHaveLength(0);
        expect(related.metrics.maxPromptBytes).toBeLessThanOrEqual(SITE_MODEL_BUDGET.inputBytes);
        expect(related.metrics.relatedPairs).toBeGreaterThanOrEqual(ordered.metrics.relatedPairs);
        const insufficient = packBlockBatches(spatial.analysis, {...options, promptLimit: 100_000, policy: 'compact'});
        expect(insufficient.oversized).toContainEqual(expect.objectContaining({keys: ['sunset'], reason: 'prompt-bytes'}));
        console.info('T01 spatial related vs ordered:', JSON.stringify({related: related.metrics, ordered: ordered.metrics,
            sunsetPromptBytes: measureModelPrompt(sunset.message, config).promptBytes, splitCount: [related.splitReasons.length, ordered.splitReasons.length]}));
    }, 30_000);

    it('reproduces no-main and mixed-tense plans and tracks dependencies per consumption slice', () => {
        expect(ordinary.plan.publicPlan).toMatchObject({state: 'no-main', main: null, editionAngle: '本期无主推窗口。'});
        expect(multiple.plan.publicPlan.main).not.toBeNull();
        expect(new Set(Object.values(multiple.plan.claims).map(claim => claim.status))).toEqual(new Set(['past', 'ongoing', 'future']));
        for (const sample of [ordinary, multiple]) {
            expect(createEditorialPlan(sample.manifest, sample.models, sample.factSheet, structuredClone(sample.fusion))).toEqual(sample.plan);
            expect(sample.editorial.every(group => group.editionPlanDigest === sample.plan.planDigest)).toBe(true);
            expect(sample.editorial.flatMap(group => group.blocks).every(context => context.editorial?.duty && context.consumptionDigest)).toBe(true);
        }
        const {manifest, models, factSheet, catalogs, plan, fusion, accepted} = multiple;
        const updated = {...fusion, sunset: {...fusion.sunset, reason: '保留晚霞出现方向上的前景轮廓。'}};
        const revised = createEditorialPlan(manifest, models, factSheet, updated);
        const keys = ['section:sunset', 'section:portrait:film'] as const;
        const first = createGroupContexts(manifest, catalogs, factSheet, keys, {plan, accepted});
        const second = createGroupContexts(manifest, catalogs, factSheet, keys, {plan: revised, accepted});
        const direct = (groups: typeof first, key: typeof keys[number]) => groups.flatMap(group => group.blocks).find(block => block.block.blockKey === key)!;
        expect(revised.planDigest).not.toBe(plan.planDigest);
        expect(direct(first, 'section:sunset').consumptionDigest).not.toBe(direct(second, 'section:sunset').consumptionDigest);
        expect(direct(first, 'section:portrait:film').contextDigest).toBe(direct(second, 'section:portrait:film').contextDigest);
        const stalePreferences = {...fusion, mainWindowIds: [models.photography.windows.find(window => window.status === 'past')!.id]};
        expect(() => createEditorialPlan(manifest, models, factSheet, stalePreferences)).toThrow('editorial-window-authority');
    });

    it('rebuilds identical messages without a session and binds revisions to the same editorial plan', () => {
        const {manifest, catalogs, factSheet, plan, accepted, editorial} = multiple;
        const key = 'section:headline';
        const other = 'section:timeline';
        const ordinaryMessage = makeBatchEnvelope(editorial, [key, other]);
        const aliased = makeBatchEnvelope(editorial, [key], () => 'headline1');
        expect(aliased.contexts[0].contextDigest).toBe(ordinaryMessage.contexts[0].contextDigest);
        expect(aliased.slots[0].catalog).toEqual(ordinaryMessage.slots[0].catalog);
        expect(aliased.slots[0].grant.wireKey).not.toBe(ordinaryMessage.slots[0].grant.wireKey);
        const recovered = JSON.parse(JSON.stringify(editorial)) as typeof editorial;
        recovered.forEach(assertGroupContextRecord);
        expect(serializeModelPrompt(makeBatchEnvelope(recovered, [other, key]).message)).toBe(serializeModelPrompt(ordinaryMessage.message));
        const original = {short: [{text: '整理画面的明暗。'}], full: [{text: '用建筑边缘整理明暗关系。'}], knowledgeKeys: []};
        const repairs = {[key]: {original, parentDigest: digest(original), issues: [{code: 'section-scope', fieldPath: ['full']}] }};
        const groups = createGroupContexts(manifest, catalogs, factSheet, [key], {plan, accepted, repairs});
        const repair = makeBatchEnvelope(groups, [key]);
        expect(repair.contexts[0].repair?.original).toEqual(original);
        expect(repair.contexts[0].consumptionDigest).toBe(aliased.contexts[0].consumptionDigest);
        expect(groups[0].editionPlanDigest).toBe(plan.planDigest);
        const request = {generationRunId: manifest.run.generationRunId, requestId: 'repair1', configVersion: config.version};
        expect(batchModelRequest(repair, request)).toMatchObject({operation: 'repair', allowedWriteKeys: [key], deadline: manifest.deadlineMs});
        expect(() => batchModelRequest(repair, {...request, configVersion: config.version + 1})).toThrow('batch-model-context');
        expect(() => assertGroupContextRecord({...recovered[0], planningOnly: true})).toThrow('group-context-record');
        expect(() => createGroupContexts(manifest, catalogs, factSheet, [key], {plan})).toThrow('block-dependency-not-accepted');
        const estimate = makeBatchEnvelope(createGroupContexts(manifest, catalogs, factSheet, [key], {planningOnly: true, plan}), [key]);
        expect(() => batchModelRequest(estimate, request)).toThrow('batch-model-context');
    });

    it('accounts for the historical lock, both review rounds, revisions, local work and timeout for every call', () => {
        const serial = estimateEditionTimeline(timeline());
        expect(serial).toMatchObject({state: 'infeasible', reason: 'edition-deadline', estimatedMs: 2_016_156});
        const parallel = estimateEditionTimeline(timeline(compatible));
        expect(parallel).toMatchObject({state: 'feasible', slots: 2, estimatedMs: 1_534_344, phases: {
            analysis: 451_812, editorial: 270_000, waiting: 420_000, review: 60_000, reviewFollowup: 75_000, repairReserve: 212_532, commit: 10_000}});
        const input = timeline(compatible);
        expect(estimateEditionTimeline({...input, nowMs: claimedAtMs + 265_656})).toMatchObject({state: 'feasible', slackMs: 0});
        expect(estimateEditionTimeline({...input, nowMs: claimedAtMs + 265_657})).toMatchObject({state: 'infeasible', slackMs: -1});
        expect(estimateEditionTimeline({...input, nowMs: input.deadlineMs})).toMatchObject({state: 'expired'});
        const tooShort = {...input.config, timeoutMs: 180_000};
        expect(estimateEditionTimeline({...input, config: tooShort})).toMatchObject({state: 'infeasible', reason: 'call-timeout'});
        expect(estimateEditionTimeline({...input, evidence: null})).toMatchObject({state: 'measurement-required'});
        expect(estimateEditionTimeline({...input, evidence: {...input.evidence!, lockWaitMs: 420_000}})).toMatchObject({state: 'infeasible', reason: 'call-timeout'});
    });

    it('tries co-packing before declaring a deadline infeasible and retains both deadline decisions', () => {
        const {analysis, editorial, manifest} = missing;
        const base = timeline();
        const input = {...base, evidence: configEvidence(config, {analysis: 170_000, editorial: 170_000}),
            waitMs: 200_000, deadlineMs: manifest.deadlineMs, work: {reviews: roundCalls(), representativeRepair: call('analysis-repair', 'repair')}};
        const options = {buildCallEnvelope: compactOutput};
        const packed = planEditionBatches(analysis, editorial, input, options);
        expect(packed.related.timeline).toMatchObject({state: 'infeasible', reason: 'edition-deadline'});
        expect(packed.chosen.timeline).toMatchObject({state: 'feasible'});
        expect(packed.chosen.editorial.metrics.calls).toBeLessThan(packed.related.editorial.metrics.calls);
        const impossible = planEditionBatches(analysis, editorial, {...input, nowMs: claimedAtMs + 1_600_000}, options);
        expect(impossible.chosen.timeline).toMatchObject({state: 'infeasible', reason: 'edition-deadline'});
        expect(impossible.compact?.timeline).toMatchObject({state: 'infeasible', reason: 'edition-deadline'});
    });

    it('keeps full review text and independent hard, measured, transport and context limits for two rounds', () => {
        const shape = shapeFor(multiple);
        const evidence = configEvidence(compatible);
        const noMeasure = planReviewRounds(shape, compatible, evidence, null);
        expect(noMeasure).toMatchObject({state: 'measurement-required', reason: 'review-copy-envelope'});
        expect(noMeasure.hardBounds[0].promptBytes).toBeGreaterThan(SITE_MODEL_BUDGET.inputBytes);
        const measurement: ReviewMeasurement = {identity: configurationIdentity(compatible), source: 'controlled UTF-8 fixture',
            reservedAuthorityBytes: 2500, reasons: {text: {opportunity: 500, window: 450, sunset: 450}, reservedAuthorityBytes: 20_000}, copy: Object.fromEntries(shape.sections.map(s => [s.sectionType, {short: 120, full: 500}]))};
        const planned = planReviewRounds(shape, compatible, evidence, measurement);
        expect(planned.state).toBe('fits');
        if (!('rounds' in planned) || !planned.rounds) throw new Error('missing planned review rounds');
        expect(planned.rounds[1].promptBytes).toBeGreaterThan(planned.rounds[0].promptBytes + 50_000);
        expect(planned.rounds[1].httpBodyBytes).toBeGreaterThan(planned.rounds[1].promptBytes);
        expect(planReviewRounds(shape, compatible, evidence, {...measurement, reasons: undefined})).toMatchObject({
            state: 'measurement-required', reason: 'review-reason-envelope'});
        const expectedKeys = {sections: shape.sections.map(section => section.key), reasons: shape.reasons.map(reason => reason.key)};
        const input: ReviewInput = {...shape, round: 1, previous: null,
            reasons: shape.reasons.map(({key, duty, authorityRefs, exports}) => ({key, duty, authorityRefs, exports, reason: '在窗边调整机位。'})),
            sections: shape.sections.map(({key, duty, authorityRefs, ownedBy}) => ({
            key, duty, authorityRefs, ownedBy, short: '整理近处物体的轮廓。', full: '在窗边把台面和墙角作为构图边界。',
        }))};
        expect(checkActualReview(input, expectedKeys, compatible, evidence, planned.rounds[0])).toMatchObject({capacity: {state: 'fits'}, exceededPlan: false});

        const later: ReviewInput = {...input, round: 2, previous: {
            issues: [[['s0', 'short'], 'missing-content', '整理近处物体的轮廓', ['a0'], '给出当前最值得拍摄的主体。', ['s1']]],
            changes: [[['s0', 'short'], 0, 5, 7]],
            protocolIssue: null,
        }};
        const actualSecond = checkActualReview(later, expectedKeys, compatible, evidence, planned.rounds[1]);
        expect(actualSecond).toMatchObject({capacity: {state: 'fits'}, exceededPlan: false});
        expect(actualSecond.call.promptBytes).toBeGreaterThan(checkActualReview(input, expectedKeys, compatible, evidence).call.promptBytes);
        const large = {...input, sections: input.sections.map(section => ({...section, short: '影'.repeat(1200), full: '光'.repeat(5000)}))};
        expect(checkActualReview(large, expectedKeys, compatible, evidence, planned.rounds[0])).toMatchObject({
            capacity: {state: 'infeasible', reason: 'prompt-bytes'}, exceededPlan: true});
        expect(() => checkActualReview({...input, sections: input.sections.slice(1)}, expectedKeys, compatible, evidence)).toThrow('review-round-shape');
        const smallContext = {...evidence, capacity: {...evidence.capacity, maxContextTokens: 10_000}};
        expect(checkCallCapacity(planned.rounds[0], compatible, smallContext)).toMatchObject({state: 'infeasible', reason: 'context-tokens'});
        expect(() => checkActualReview({...input, reasons: input.reasons.slice(1)}, expectedKeys, compatible, evidence)).toThrow('review-round-shape');
        expect(() => checkActualReview({...input, reasons: [...input.reasons.slice(1), input.reasons[1]]}, expectedKeys, compatible, evidence)).toThrow('review-round-shape');
        expect(reviewOutputSchema(input.sections.length, input.reasons.length).safeParse({issues: [], body: 'extra'}).success).toBe(false);
        console.info('T01 full review rounds:', JSON.stringify({hard: planned.hardBounds, planned: planned.rounds}));
    });

    it('checks B/N/R/T and prevents already dispatched keys from creating a new initial allowance', () => {
        const required = ['a', 'b', 'c'];
        const initial = [{kind: 'initial' as const, operationId: 'b1', blockKeys: ['a', 'b']}, {kind: 'initial' as const, operationId: 'b2', blockKeys: ['c']}];
        const repairs = [{kind: 'repair' as const, operationId: 'fix', blockKeys: ['a', 'c']}];
        const reviews = [{kind: 'review' as const, operationId: 'r1', blockKeys: []}, {kind: 'review' as const, operationId: 'r2', blockKeys: []}];
        expect(createDispatchBudget(required, initial, repairs, reviews, ['b1', 'r1'])).toEqual({
            B: 2, N: 3, R: 2, T: 2, dispatches: 7, maxForCountedInitial: 9, initialBlocksRemaining: 0,
            repairBlocksRemaining: 1, reviewRemaining: 0, technicalRemaining: 0,
        });
        expect(() => createDispatchBudget(required, [...initial, {kind: 'initial', operationId: 'b3', blockKeys: ['b']}])).toThrow('invalid-block-allowance');
        expect(() => createDispatchBudget(required, initial, [...repairs, {kind: 'repair', operationId: 'fix2', blockKeys: ['a']}])).toThrow('invalid-block-allowance');
        expect(() => createDispatchBudget(required, initial, repairs, reviews, ['b1', 'r1', 'r2'])).toThrow('invalid-dispatch-budget');
        expect(() => createDispatchBudget(required, initial, repairs, [...reviews, {kind: 'review', operationId: 'r3', blockKeys: []}])).toThrow('invalid-dispatch-budget');
    });
});
