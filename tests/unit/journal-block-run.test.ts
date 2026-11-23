import { beforeAll, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));

import { allCopies, renderJournalCopy } from '../../src/content/journal';
import {
    configurationIdentity, createBlockCatalogs, createBlockManifest, makeBatchEnvelope, matchesJournalReviewProof,
    memoryBlockRunProgress, runJournalBlocks,
    type BlockCall, type BlockCallResult, type BlockContext, type BlockKey, type BlockRunInput, type BlockRunMeasurements,
    type CompilerInputs, type JournalReviewRequest, type PlanningConfig, type RunProgressEvent,
} from '../../src/server/journal/generation/blocks';
import { digest } from '../../src/server/journal/store/contracts';
import { syntheticKnowledge } from '../fixtures/journal-generation/synthetic';
import { analysisWire, sectionWire } from '../fixtures/journal-generation/blocks/drafts';
import { frozenCapture, frozenKnowledge, samples } from '../fixtures/journal-generation/blocks/samples';

const start = 1_800_000_000_000;
const config: PlanningConfig = {version: 3, profileId: '87e6ebb7-b590-4d0e-970d-abdb210c74a4',
    profileRevision: 1, provider: 'codex-subscription', model: 'fixture', effort: 'low', timeoutMs: 180_000, maxInFlightPerRun: 1};
const caseIds = ['ordinary', 'multi-window', 'missing'] as const;
type CaseId = typeof caseIds[number];
type Sample = Awaited<ReturnType<typeof loadSample>>;
const cases = new Map<CaseId, Sample>();
async function loadSample(id: CaseId) {
    const models = frozenCapture(id);
    const {knowledge, knowledgeSnapshot} = await frozenKnowledge(models);
    const frozen = samples.cases.find(row => row.id === id)!;
    const run = {generationRunId: `offline-${id}`, originalTargetId: digest(models.evidence.target),
        evidenceId: models.evidence.id, claimedAtMs: start};
    const manifest = createBlockManifest(models, run, config, knowledgeSnapshot);
    const inputs = {models, knowledge, catalogs: createBlockCatalogs(manifest, models, knowledge)};
    expect(models.evidence.id).toBe(frozen.weatherId);
    expect(knowledgeSnapshot.selectionDigest).toBe(frozen.knowledgeSelectionDigest);
    expect(manifest.blocks.filter(block => block.stage === 'analysis')).toHaveLength(frozen.analysisBlocks);
    expect(manifest.blocks.filter(block => block.stage === 'editorial')).toHaveLength(frozen.editorialBlocks);
    expect(digest(manifest.blocks.map(block => block.blockKey))).toBe(frozen.keySetDigest);
    return {input: {run, models, knowledge, knowledgeSnapshot}, inputs, frozen};
}
beforeAll(async () => {
    await Promise.all(caseIds.map(async id => cases.set(id, await loadSample(id))));
}, 30_000);
function measurements(config: PlanningConfig, verifiedParallelism = 1): BlockRunMeasurements {
    const source = 'controlled clock and bounded fixture prompts';
    const identity = configurationIdentity(config);
    return {mode: 'test', evidence: {identity, basis: 'controlled-clock', source, lockWaitMs: 100,
        capacity: {maxContextTokens: 1_000_000, maxOutputTokens: 500_000, maxHttpBodyBytes: null, verifiedParallelism,
            inputTokensPerByte: 0.5, outputTokensPerByte: 0.5, fixedInputTokens: 10, responseOverheadBytes: 512},
        durations: (['analysis', 'editorial', 'analysis-repair', 'editorial-repair', 'review', 'review-followup'] as const)
            .map(kind => ({kind, maxPromptBytes: 262_144, maxOutputBytes: 262_144, providerMs: 700, sampleCount: 1, timedOut: false, source}))},
        review: {identity, source, reservedAuthorityBytes: 8_000,
            reasons: {text: {opportunity: 500, window: 450, sunset: 450}, reservedAuthorityBytes: 20_000},
            copy: Object.fromEntries(['headline', 'lead', 'light', 'timeline', 'sunset', 'advice', 'goal', 'timing', 'composition', 'operation', 'film', 'alternative']
                .map(section => [section, {short: 300, full: 500}]))},
        batch: {source, unbornEditorialBytesPerBlock: 4_000, unbornRepairBytesPerBlock: 2_000,
            outputPerBlock: {window: 800, sunset: 800, opportunity: 1_200, preferences: 500, section: 1_500}},
        local: {source, fusionMs: 100, compilePerCallMs: 20, finalizationMs: 100, commitMs: 30_000}};
}
function standardWire(context: BlockContext, inputs: CompilerInputs) {
    return context.block.kind === 'section' ? sectionWire(context, context.block.rank) : analysisWire(context, inputs);
}
const ok = (value: unknown): BlockCallResult => ({status: 'response', payload: JSON.stringify(value), execution: null, original: null});
const fault = (status: 'content-failure' | 'transient' | 'terminal',
    code: Extract<BlockCallResult, {code: string}>['code']): BlockCallResult => ({status, code, execution: null, original: null});
type HandlerContext = {
    call: BlockCall; count: number; inputs: CompilerInputs; authorized: boolean; advance: (ms: number) => void;
};
type Handler = (context: HandlerContext) => Promise<BlockCallResult | void> | BlockCallResult | void;
function body(call: BlockCall, inputs: CompilerInputs, picks: (context: BlockContext) => unknown = ctx => standardWire(ctx, inputs)) {
    const context = call.dispatch.context;
    if ('review' in context) return {issues: []};
    const keys = call.dispatch.operation.blockKeys as BlockKey[];
    const envelope = makeBatchEnvelope(context.groups, keys);
    return Object.fromEntries(envelope.contexts.map((item, index) => [envelope.slots[index].grant.wireKey, picks(item)]));
}
function harness(id: CaseId, options: {handle?: Handler; provider?: PlanningConfig; measured?: BlockRunMeasurements;
    unauthorizedFirst?: boolean; checkAuthority?: Parameters<typeof runJournalBlocks>[1]['checkAuthority']; beforeStartMs?: number} = {}) {
    const {input, inputs, frozen} = cases.get(id)!;
    const configuration = options.provider ?? config;
    const progress = memoryBlockRunProgress();
    let time = start + (options.beforeStartMs ?? 0);
    const dispatches: BlockCall[] = [];
    const advance = (ms: number) => { time += ms; };
    let active = 0, maxActive = 0;
    const settings: BlockRunInput = {...input, configuration, measurements: options.measured ?? measurements(configuration)};
    const run = () => runJournalBlocks(settings, {
        clock: {now: () => time, wait: async ms => advance(ms)}, progress, knowledge: syntheticKnowledge.authority,
        checkAuthority: options.checkAuthority ?? (async () => {}), retryJitterMs: () => 0,
        async execute(call) {
            dispatches.push(call);
            const count = dispatches.length;
            const authorized = !options.unauthorizedFirst || count !== 1;
            if (authorized) await call.authorize();
            active++;
            maxActive = Math.max(maxActive, active);
            await Promise.resolve();
            advance(25);
            try { return await options.handle?.({call, count, inputs, authorized, advance}) ?? ok(body(call, inputs)); }
            finally { active--; }
        },
    }).then(result => {
        const record = progress.read(input.run.generationRunId)!;
        return {...result, superscript: frozen, events: record.events, header: record.header, requests: dispatches, maxActive};
    });
    return run;
}
function generated(result: Awaited<ReturnType<ReturnType<typeof harness>>>) {
    if (result.status === 'failed') throw new Error(JSON.stringify({code: result.code, last: result.events.at(-1)}));
    return result.candidate;
}
function repairs(events: RunProgressEvent[]) {
    return events.flatMap(event => event.type === 'prepared' && event.dispatch.operation.kind === 'repair' ? [event.dispatch] : []);
}
function reviewFor(call: BlockCall): JournalReviewRequest | null {
    return 'review' in call.dispatch.context ? call.dispatch.context.review : null;
}
function agreeSection(request: JournalReviewRequest, blockKey: BlockKey) {
    const alias = Object.entries(request.grants).find(([, key]) => key === blockKey)![0];
    const section = request.input.sections.find(section => section.key === alias)!;
    return {alias, section};
}
function reportProblem(request: JournalReviewRequest, key: BlockKey) {
    const {alias, section} = agreeSection(request, key);
    const duty = section.authorityRefs.find(id => request.authority[id].id === key)!;
    return {ruleCode: 'missing-content', responsibleKeys: [alias], relatedKeys: [], fieldPath: [alias, 'full'],
        quote: section.full.slice(0, 15), authorityRefs: [duty], repairInstruction: '补足本栏摄影位置与站位说明。'};
}

describe('frozen full-issue block execution', () => {
    it.each(caseIds)('compiles %s for the real read functions and sends all final sections to its reviewer', async id => {
        const styled = '彩色负片保留窗光与阴影的层次…取景以现场为准';
        const styledKeys = ['section:landscape:film', 'section:portrait:film'];
        const result = await harness(id, {handle({call, inputs}) {
            if (id !== 'ordinary') return;
            if (reviewFor(call)) return ok({issues: [{ruleCode: 'edition-style'}, {ruleCode: 'semantic-duplicate'},
                {ruleCode: 'copy-policy', responsibleKeys: ['s999'], quote: '以现场为准'}]});
            if (call.request.allowedWriteKeys.some(key => styledKeys.includes(key)))
                return ok(body(call, inputs, context => styledKeys.includes(context.block.blockKey) ?
                    {short: [{text: styled}], full: [{text: styled}], knowledgeKeys: []} : standardWire(context, inputs)));
        }})();
        const candidate = generated(result);
        const {edition, proof} = candidate;
        expect(matchesJournalReviewProof(edition, proof)).toBe(true);
        expect(result.dispatches.physical).toBe(result.dispatches.firstDraft + 1);
        expect(result.dispatches.repairs).toBe(0);
        expect(result.elapsedMs + result.commitReserveMs).toBeLessThanOrEqual(samples.contracts.durationMs);
        expect(result.maxActive).toBe(1);
        const requests = result.requests.flatMap(call => reviewFor(call) ?? []);
        expect(requests).toHaveLength(1);
        const [request] = requests;
        expect(request.input.sections).toHaveLength(result.superscript.editorialBlocks);
        for (const copy of allCopies(edition.content)) {
            const {section} = agreeSection(request, `section:${copy.id}`);
            for (const variant of ['short', 'full'] as const) {
                expect(section[variant]).toBe(copy[variant]);
                expect(renderJournalCopy(edition.content, copy, variant)).toContain(copy[variant]);
            }
        }
        if (id === 'ordinary') for (const key of styledKeys) {
            const {section} = agreeSection(request, key as BlockKey);
            expect(section).toMatchObject({short: styled, full: styled});
        }
        expect(result.requests.filter(call => call.request.purpose.includes('editorial')).every(call =>
            call.dispatch.planDigest === edition.closure.planDigest)).toBe(true);
        expect(result.requests.at(-1)!.request.allowedWriteKeys).toEqual([]);
        if (id === 'missing') {
            expect(edition.content.unknowns.length).toBeGreaterThan(0);
            expect(edition.analysis.sunset.physicalLevel).toBeNull();
        }
    }, 40_000);

    it('repairs a contradictory role and preserves cross-batch repeated copy and frozen siblings', async () => {
        const first = 'section:headline', second = 'section:portrait:film', owner = 'section:landscape:film';
        const result = await harness('multi-window', {handle({call, inputs}) {
            const review = reviewFor(call);
            if (review?.input.round === 1) {
                const {alias, section} = agreeSection(review, first);
                const quote = '继续等待这个窗口。';
                expect(section.short).toContain(quote);
                const authority = section.authorityRefs.find(key => review.authority[key].id.startsWith('claim:review:') &&
                    section.short.includes(review.authority[key].text.split('时态')[0]))!;
                return ok({issues: [{ruleCode: 'risk-conflict', responsibleKeys: [alias], relatedKeys: [], fieldPath: [alias, 'short'],
                    quote, authorityRefs: [authority], repairInstruction: '把已过时段作为当天记录。'}]});
            }
            if (call.request.operation !== 'generation' || !call.request.purpose.includes('editorial')) return;
            const context = call.dispatch.context;
            if (!('groups' in context)) return;
            return ok(body(call, inputs, block => {
                const draft = sectionWire(block, block.block.rank);
                if (block.block.blockKey === first) {
                    const past = Object.entries(block.claimKeys).find(([, id]) =>
                        block.editorial?.claims[id]?.status === 'past');
                    if (past) return {...draft, short: [...draft.short, {claim: past[0]}, {text: '继续等待这个窗口。'}]};
                }
                if (block.block.blockKey === second) {
                    const rank = context.groups.flatMap(group => group.blocks).find(ctx => ctx.block.blockKey === owner)?.block.rank;
                    // The frozen order has stable ranks across batches.
                    const ownerRank = resultRank(inputs, owner);
                    return sectionWire(block, rank ?? ownerRank);
                }
                return draft;
            }));
        }})();
        const candidate = generated(result);
        const changed = repairs(result.events).flatMap(row => row.operation.blockKeys).sort();
        expect(changed).toEqual([first]);
        expect(result.events.some(event => event.type === 'reopen' && event.blockKey === second)).toBe(false);
        const source = allCopies(candidate.edition.content);
        expect(source.find(copy => copy.id === second.slice('section:'.length))!.full)
            .toBe(source.find(copy => copy.id === owner.slice('section:'.length))!.full);
        const touched = result.events.flatMap(event => event.type === 'compiled' ? event.blocks : []);
        for (const row of touched.filter(row => row.state === 'accepted' && !changed.includes(row.blockKey))) {
            if (row.state === 'accepted') expect(candidate.edition.closure.blockRevisionDigests[row.blockKey]).toBe(row.accepted.revisionDigest);
            expect(result.requests.filter(call => call.request.allowedWriteKeys.some(key => key === row.blockKey))).toHaveLength(1);
        }
        expect(repairs(result.events).every(row => row.planDigest === candidate.edition.closure.planDigest)).toBe(true);
    }, 40_000);

    it('splits a truncated broad request, repairs common local root causes together and rebuilds inputs', async () => {
        let truncated: BlockCall | undefined;
        let common: BlockKey[] = [];
        const result = await harness('multi-window', {handle({call, inputs}) {
            const keys = call.dispatch.operation.blockKeys as BlockKey[];
            if (!call.request.purpose.endsWith('analysis')) return;
            if (!truncated && keys.length >= 3) {
                truncated = call;
                return fault('content-failure', 'SITE_MODEL_OUTPUT_TRUNCATED');
            }
            const candidates = keys.filter(key => key.startsWith('window:') || key.startsWith('opportunity:'));
            if (truncated && !common.length && candidates.length >= 2) {
                common = candidates.slice(0, 2);
                return ok(body(call, inputs, context => common.includes(context.block.blockKey)
                    ? {...analysisWire(context, inputs), factIds: ['bogus']} : analysisWire(context, inputs)));
            }
        }})();
        generated(result);
        const initialKeys = truncated!.dispatch.operation.blockKeys;
        expect(initialKeys.length).toBeGreaterThan(2);
        expect(common).toHaveLength(2);
        const repaired = repairs(result.events);
        expect(repaired.some(row => common.every(key => row.operation.blockKeys.includes(key)))).toBe(true);
        const pieces = repaired.filter(row => row.operation.blockKeys.some(key => initialKeys.includes(key)));
        expect(pieces.length).toBeGreaterThan(1);
        expect(pieces.flatMap(row => row.operation.blockKeys).sort()).toEqual([...initialKeys].sort());
        for (const call of result.requests) {
            if (!('groups' in call.dispatch.context)) continue;
            const {groups, contextDigest} = JSON.parse(JSON.stringify(call.dispatch.context)) as Extract<BlockCall['dispatch']['context'], {groups: unknown}>;
            const rebuilt = makeBatchEnvelope(groups, call.dispatch.operation.blockKeys as BlockKey[]);
            expect(rebuilt.contextDigest).toBe(contextDigest);
            expect(rebuilt.message.input).toEqual(call.request.input);
        }
        expect(result.budget.dispatches).toBeLessThanOrEqual(result.budget.B + result.budget.N + 4);
    }, 40_000);

    it('repairs shared evidence scope failures with distinct positions and values without regenerating siblings', async () => {
        let recorded: BlockCall | undefined;
        let affected: BlockKey[] = [];
        const measured = measurements(config);
        for (const sample of measured.evidence.durations) sample.providerMs = 40_000;
        const result = await harness('multi-window', {measured, handle({call, inputs}) {
            if (recorded || call.request.purpose !== 'journal-block-analysis' || !('groups' in call.dispatch.context)) return;
            const batch = makeBatchEnvelope(call.dispatch.context.groups, call.dispatch.operation.blockKeys as BlockKey[]);
            if (batch.contexts.length < 3) return;
            const candidates = batch.contexts.flatMap(context => {
                const wire = analysisWire(context, inputs);
                if (!('evidenceIds' in wire)) return [];
                const {catalog} = context;
                const cited = [...wire.factIds, ...('factors' in wire ? wire.factors.flatMap(factor => factor.factIds) : [])];
                const illegal = Object.entries(catalog.evidenceNeedsFacts)
                    .filter(([, clauses]) => clauses.some(clause => clause.every(alias => !cited.includes(alias))))
                    .map(([id]) => id);
                const legal = catalog.evidenceKeys.find(id => !Object.hasOwn(catalog.evidenceNeedsFacts, id));
                return legal && illegal.length ? [{key: context.block.blockKey, illegal, legal}] : [];
            });
            const first = candidates[0];
            const second = candidates.find(candidate => candidate !== first && candidate.illegal.some(id => id !== first.illegal[0]));
            if (!first || !second) return;
            recorded = call;
            affected = [first.key, second.key];
            return ok(body(call, inputs, context => {
                const wire = analysisWire(context, inputs);
                if (context.block.blockKey === first.key) return {...wire, evidenceIds: [first.illegal[0]]};
                if (context.block.blockKey === second.key) return {...wire, evidenceIds: [second.legal, second.illegal.find(id => id !== first.illegal[0])!]};
                return wire;
            }));
        }})();
        const candidate = generated(result);
        expect(affected).toHaveLength(2);
        const repaired = repairs(result.events);
        expect(repaired.map(row => row.operation.blockKeys)).toEqual([[...affected].sort()]);
        const context = repaired[0].context;
        if (!('groups' in context)) throw new Error('unexpected repair context');
        const rows = context.groups.flatMap(group => group.blocks).map(block => block.repair!);
        expect(new Set(rows.map(row => row.commonCause)).size).toBe(1);
        expect(rows.map(row => row.issues[0].fieldPath[1]).sort()).toEqual([0, 1]);
        expect(new Set(rows.map(row => row.issues[0].received)).size).toBe(2);
        const restored = makeBatchEnvelope(context.groups, repaired[0].operation.blockKeys as BlockKey[]);
        const prompt = restored.message.input as {sharedEntryIds: string[]; blocks: Record<string, {entries: string[]}>};
        expect(prompt.sharedEntryIds.length).toBeGreaterThan(0);
        for (const [index, block] of restored.contexts.entries()) {
            const {entries} = prompt.blocks[restored.slots[index].grant.wireKey];
            expect([...prompt.sharedEntryIds, ...entries].sort()).toEqual([...block.catalog.entryIds].sort());
        }
        const firstPass = result.events.find(event => event.type === 'compiled' && event.dispatchId === recorded!.dispatch.dispatchId);
        if (firstPass?.type !== 'compiled') throw new Error('missing first pass receipts');
        for (const block of firstPass.blocks) {
            if (block.state !== 'accepted') continue;
            expect(candidate.edition.closure.blockRevisionDigests[block.blockKey]).toBe(block.accepted.revisionDigest);
            expect(result.requests.filter(call => call.request.allowedWriteKeys.some(key => key === block.blockKey))).toHaveLength(1);
        }
    }, 40_000);

    it('preserves valid siblings from a partial bad envelope and repairs only its missing and duplicate keys', async () => {
        let malformed: BlockCall | undefined;
        let affected: string[] = [];
        const hiddenField = 'private-provider-field-fixture';
        const result = await harness('multi-window', {handle({call, inputs}) {
            if (malformed || !call.request.purpose.endsWith('analysis') || call.dispatch.operation.blockKeys.length < 3) return;
            malformed = call;
            const keys = call.dispatch.operation.blockKeys;
            affected = [keys[0], keys[1]];
            const original = body(call, inputs) as Record<string, unknown>;
            const first = JSON.stringify(original.b0);
            delete original.b0;
            delete original.b1;
            return {status: 'response', payload: `{"b0":{"${hiddenField}":0,"${hiddenField}":1},"b0":${first},${JSON.stringify(original).slice(1)}`,
                execution: null, original: null};
        }})();
        generated(result);
        expect(repairs(result.events).flatMap(row => row.operation.blockKeys).sort()).toEqual([...affected].sort());
        expect(result.events.find(event => event.type === 'settled' && event.outcome.dispatchId === malformed!.dispatch.dispatchId))
            .toMatchObject({outcome: {payload: null, original: {complete: true}}});
        expect(JSON.stringify(result.events)).not.toContain(hiddenField);
    }, 40_000);
});

function resultRank(inputs: CompilerInputs, key: BlockKey) {
    // The fixture's catalog retains the manifest ordering independently of packing.
    const models = inputs.models;
    const sample = [...cases.values()].find(value => value.input.models === models)!;
    const manifest = createBlockManifest(models, sample.input.run, config, sample.input.knowledgeSnapshot);
    return manifest.blocks.find(spec => spec.blockKey === key)!.rank;
}

describe('edition review and absolute dispatch limits', () => {
    it('uses only the two review operations and binds the final proof to the repaired edition', async () => {
        const key = 'section:landscape:composition';
        const result = await harness('ordinary', {handle({call, inputs}) {
            const review = reviewFor(call);
            if (review?.input.round === 1) return ok({issues: [reportProblem(review, key)]});
            if (call.request.operation === 'repair') return ok(body(call, inputs, context => ({
                ...sectionWire(context, context.block.rank), full: [{text: '让花枝靠墙取景，留出桌面边缘，让疏密形成对比。'}],
            })));
        }})();
        const candidate = generated(result);
        const reviewRequests = result.requests.flatMap(call => reviewFor(call) ?? []);
        expect(reviewRequests).toHaveLength(2);
        expect(reviewRequests[1].input.previous?.issues.map(row => row[1])).toEqual(['missing-content']);
        expect(reviewRequests[1].input.previous?.changes[0][3]).toBeGreaterThan(0);
        expect(candidate.proof.binding.editionDraftDigest).toBe(reviewRequests[1].binding.editionDraftDigest);
        expect(repairs(result.events).flatMap(row => row.operation.blockKeys)).toEqual([key]);
        expect(result.budget.reviewRemaining).toBe(0);
    }, 40_000);

    it('repairs a public analysis reason and an editorial issue before binding the full second review', async () => {
        const sample = cases.get('multi-window')!;
        const id = sample.inputs.models.photography.opportunities.find(item => item.goal === 'rain-reflections')!.id;
        const analysisKey = id as BlockKey;
        const editorialKey = 'section:landscape:film';
        const falseObservation = '路面已经积水，倒影现在清晰可见。';
        const repairText = '若路面有积水，降低机位拍倒影。';
        const result = await harness('multi-window', {handle({call, inputs}) {
            const review = reviewFor(call);
            if (review?.input.round === 1) {
                const row = review.input.reasons.find(item => review.grants[item.key] === analysisKey)!;
                expect(row.reason).toBe(falseObservation);
                expect(row.exports.length).toBeGreaterThan(1);
                const authority = row.authorityRefs.find(ref => review.authority[ref].id === 'fact:ground-observation')!;
                expect(review.input.authority[authority]).toContain('无湿路面、积水或倒影的地表观测');
                return ok({issues: [reportProblem(review, editorialKey), {
                    ruleCode: 'contradiction', responsibleKeys: [row.key], relatedKeys: [], fieldPath: [row.key, 'reason'],
                    quote: falseObservation, authorityRefs: [authority], repairInstruction: '改成可操作的积水条件拍法。',
                }]});
            }
            if (review?.input.round === 2) {
                const row = review.input.reasons.find(item => review.grants[item.key] === analysisKey)!;
                expect(row.reason).toBe(repairText);
                expect(review.input.previous?.issues.map(item => [item[0], item[2]])).toContainEqual([[row.key, 'reason'], falseObservation]);
                expect(review.input.previous?.changes.map(item => item[0])).toContainEqual([row.key, 'reason']);
                return ok({issues: []});
            }
            return ok(body(call, inputs, context => {
                if (context.block.blockKey === analysisKey) return {...analysisWire(context, inputs),
                    reason: [{explanation: call.request.operation === 'repair' ? repairText : falseObservation, quantities: []}]};
                if (context.block.blockKey === editorialKey && call.request.operation === 'repair')
                    return {...sectionWire(context, context.block.rank), full: [{text: '选黑白胶片表现窗边亮部与深色背景的层次。'}]};
                return standardWire(context, inputs);
            }));
        }})();
        const {edition, proof} = generated(result);
        const requests = result.requests.flatMap(call => reviewFor(call) ?? []);
        expect(requests.map(request => [request.input.sections.length, request.input.reasons.length])).toEqual([[31, 67], [31, 67]]);
        expect(repairs(result.events).flatMap(row => row.operation.blockKeys)).toEqual([analysisKey, editorialKey]);
        expect(requests[0].binding.planDigest).not.toBe(requests[1].binding.planDigest);
        expect(proof.binding).toEqual(requests[1].binding);
        expect(matchesJournalReviewProof(edition, proof)).toBe(true);
        const final = requests[1].input.reasons.find(row => requests[1].grants[row.key] === analysisKey)!;
        for (const sectionKey of final.exports) {
            const id = requests[1].grants[sectionKey].slice('section:'.length);
            expect(renderJournalCopy(edition.content, allCopies(edition.content).find(copy => copy.id === id)!, 'full')).toContain(repairText);
        }
        const rebound = result.events.flatMap(event => event.type === 'rebound' ? [event] : []);
        expect(rebound.length).toBeGreaterThan(0);
        for (const event of rebound) {
            const key = event.accepted.blockKey;
            expect(requests[0].binding.blockRevisionDigests[key]).toBe(event.expectedRevisionDigest);
            expect(requests[1].binding.blockRevisionDigests[key]).toBe(event.accepted.revisionDigest);
            expect(result.requests.filter(call => call.request.allowedWriteKeys.some(grant => grant === key))).toHaveLength(1);
        }
        const unaffected = 'section:portrait:film';
        expect(requests[0].binding.blockRevisionDigests[unaffected]).toBe(requests[1].binding.blockRevisionDigests[unaffected]);
        expect(result.dispatches.reviews).toBe(2);
    }, 90_000);

    it('requests a dependent repair only when its original alias cannot keep the same bound claim', async () => {
        const analysisKey = 'opportunity:fnv64:2aa90a8e061478ea';
        const dependent = 'section:street:advice';
        const falseObservation = '街面已经积水，画面可见反光。';
        let firstClaim: string | undefined, secondClaim: string | undefined;
        const result = await harness('multi-window', {handle({call, inputs}) {
            const review = reviewFor(call);
            if (review?.input.round === 1) {
                const row = review.input.reasons.find(item => review.grants[item.key] === analysisKey)!;
                const authority = row.authorityRefs.find(ref => review.authority[ref].id === 'fact:ground-observation')!;
                return ok({issues: [{ruleCode: 'contradiction', responsibleKeys: [row.key], relatedKeys: [], fieldPath: [row.key, 'reason'],
                    quote: falseObservation, authorityRefs: [authority], repairInstruction: '依据未确认积水，重估画面价值。'}]});
            }
            if (review) return ok({issues: []});
            return ok(body(call, inputs, context => {
                if (context.block.blockKey === analysisKey) {
                    const repairing = call.request.operation === 'repair';
                    return {...analysisWire(context, inputs), imageLevel: repairing ? 1 : 3,
                        reason: [{explanation: repairing ? '沿建筑边缘取景，留出前景的层次。' : falseObservation, quantities: []}]};
                }
                if (context.block.blockKey === 'section:timeline') return {
                    short: [{text: '沿建筑边缘取景。'}], full: [{text: '选择能遮雨的构图位置。'}], knowledgeKeys: [],
                };
                if (context.block.blockKey === dependent) {
                    const [alias, claim] = Object.entries(context.claimKeys).find(([, id]) => context.editorial?.claims[id]?.act === 'recommend')!;
                    if (call.request.operation === 'repair') {
                        secondClaim = claim;
                        expect(context.repair?.issues.some(issue =>
                            ['claim-out-of-scope', 'block-draft-structure', 'dependency-claim-changed'].includes(issue.code))).toBe(true);
                    } else firstClaim = claim;
                    return {short: [{claim: alias}], full: [{claim: alias}, {text: '沿建筑边缘取景。'}], knowledgeKeys: []};
                }
                return standardWire(context, inputs);
            }));
        }})();
        const {proof} = generated(result);
        expect(firstClaim).toBeDefined();
        expect(secondClaim).toBeDefined();
        expect(firstClaim).not.toBe(secondClaim);
        expect(repairs(result.events).flatMap(row => row.operation.blockKeys)).toEqual([analysisKey, dependent]);
        expect(proof.binding).toEqual(reviewFor(result.requests.at(-1)!)?.binding);
    }, 90_000);

    it.each(['invalid-first', 'both-concerned', 'refused'] as const)('preserves failure correctly when review is %s', async scenario => {
        const key = 'section:landscape:composition';
        const result = await harness('missing', {handle({call}) {
            const request = reviewFor(call);
            if (!request) return;
            if (scenario === 'refused') return fault('terminal', 'SITE_MODEL_REFUSED');
            if (scenario === 'invalid-first' && request.input.round === 1) return ok({issues: [{unexpected: 'field'}]});
            return ok({issues: [reportProblem(request, key)]});
        }})();
        expect(result.status).toBe('failed');
        expect(result.candidate).toBeNull();
        expect(result.draft).not.toBeNull();
        expect(result.dispatches.reviews).toBe(scenario === 'refused' ? 1 : 2);
        expect(repairs(result.events)).toHaveLength(scenario === 'both-concerned' ? 1 : 0);
        expect(result.events.some(event => event.type === 'completed')).toBe(false);
    }, 40_000);

    it('shares repair allowance across compilation and review and never rewrites the same key again', async () => {
        const key = 'section:landscape:composition';
        const result = await harness('missing', {handle({call, inputs}) {
            const request = reviewFor(call);
            if (request) return ok({issues: [reportProblem(request, key)]});
            if (call.request.operation === 'generation' && call.request.allowedWriteKeys.includes(key)) return ok(body(call, inputs, context =>
                context.block.blockKey === key ? {broken: true} : standardWire(context, inputs)));
        }})();
        expect(result).toMatchObject({status: 'failed', code: 'block-repair-exhausted', candidate: null});
        expect(repairs(result.events).flatMap(row => row.operation.blockKeys)).toEqual([key]);
        expect(result.requests.flatMap(call => reviewFor(call) ?? [])).toHaveLength(1);
    }, 40_000);

    it('allows bounded HTTP lanes only with matching evidence and treats lock waiting as elapsed', async () => {
        const provider = {...config, provider: 'openai-compatible', outputMode: 'text', maxInFlightPerRun: 2} as const satisfies PlanningConfig;
        const result = await harness('ordinary', {provider, measured: measurements(provider, 2), unauthorizedFirst: true,
            handle({count, advance}) {
                if (count === 1) {
                    advance(120_000);
                    return fault('transient', 'SITE_MODEL_TIMEOUT');
                }
            }})();
        generated(result);
        expect(result.maxActive).toBe(2);
        expect(result.events.find(event => event.type === 'settled')).toBeDefined();
        const attempted = result.events.filter(event => event.type === 'settled').map(event => event.outcome);
        expect(attempted.some(outcome => outcome.dispatchState === 'not-dispatched' && outcome.code === 'SITE_MODEL_TIMEOUT')).toBe(true);
        expect(result.dispatches.technical).toBe(0);
        expect(result.reservations.technicalRemaining).toBe(1);
        expect(result.elapsedMs).toBeGreaterThanOrEqual(180_000);
    }, 40_000);

    it('preserves a late output fingerprint without exposing a response for recovery', async () => {
        const result = await harness('missing', {handle({call, count, advance}) {
            if (count === 1) advance(call.dispatch.deadlineMs - start + 1);
        }})();
        generated(result);
        const first = result.requests[0].dispatch;
        expect(result.events.find(event => event.type === 'settled' && event.outcome.dispatchId === first.dispatchId))
            .toMatchObject({outcome: {code: 'SITE_MODEL_TIMEOUT', status: 'transient', payload: null, original: {complete: true}}});
        expect(result.events.some(event => event.type === 'compiled' && event.dispatchId === first.dispatchId)).toBe(false);
        expect(result.requests.filter(call => call.dispatch.operation.operationId === first.operation.operationId)).toHaveLength(2);
        expect(result.dispatches.technical).toBe(1);
    }, 40_000);

    it('keeps a preflight rejection in the reservation ledger without inflating B or physical dispatches', async () => {
        const result = await harness('missing', {unauthorizedFirst: true, handle() {
            return fault('terminal', 'SITE_MODEL_AUTH_FAILED');
        }})();
        expect(result).toMatchObject({status: 'failed', budget: {B: 0, dispatches: 0},
            reservations: {B: 1, dispatches: 1}, dispatches: {physical: 0, firstDraft: 0}});
        expect(result.requests).toHaveLength(1);
    }, 40_000);

    it('rejects remaining work after Retry-After crosses the original deadline and exhausts only two technical replays', async () => {
        const provider = {...config, provider: 'openai-compatible', outputMode: 'text'} as const satisfies PlanningConfig;
        function rateLimit(call: BlockCall, until: number): BlockCallResult {
            const {request} = call;
            const {configVersion, requestId, purpose, promptVersion, operation, generationRunId} = request;
            return {status: 'transient', code: 'SITE_MODEL_RATE_LIMITED', original: null, execution: {
                configVersion, requestId, purpose, promptVersion, requested: {provider: provider.provider, model: provider.model, effort: null},
                observed: {model: null, effort: null}, runtimeVersion: null, isolation: null, durationMs: 25, finishedAt: new Date(start + 25).toISOString(),
                usage: {inputTokens: null, outputTokens: null, totalTokens: null, cachedInputTokens: null}, receipt: {
                    configVersion, requestId, generationRunId, operation, outputMode: provider.outputMode,
                    profileId: provider.profileId, profileRevision: provider.profileRevision, dispatchState: 'dispatched',
                    usageState: 'unknown', dispatchWaitMs: 0, lockWaitMs: null, providerDurationMs: 25, httpStatus: 429,
                    retryAfterAt: new Date(until).toISOString(), finishReason: null, responseBytes: 0, responseComplete: true,
                },
            }};
        }
        const deadline = await harness('missing', {provider, handle({call, count}) {
            if (count === 1) return rateLimit(call, start + samples.contracts.durationMs + 120_000);
        }})();
        expect(deadline).toMatchObject({code: 'edition-deadline', status: 'failed'});
        expect(deadline.requests).toHaveLength(1);
        expect(deadline.events.some(event => event.type === 'waiting')).toBe(false);
        const repeated = await harness('missing', {provider, handle({call}) {
            return rateLimit(call, start + 80_000);
        }})();
        expect(repeated).toMatchObject({status: 'failed', code: 'technical-budget-exhausted'});
        expect(repeated.budget.technicalRemaining).toBe(0);
        expect(repeated.requests.filter(call => call.dispatch.technicalAttempt > 0)).toHaveLength(2);
        expect(repeated.events.filter(event => event.type === 'waiting')[0]).toMatchObject({untilMs: start + 80_000});
        expect(repeated.dispatches.physical).toBeLessThanOrEqual(repeated.budget.B + repeated.budget.N + 4);
    }, 40_000);

    it('checks the actual review envelope again when it exceeds measured planning bounds', async () => {
        const measured = measurements(config);
        measured.review.copy = Object.fromEntries(Object.keys(measured.review.copy).map(section => [section, {short: 2, full: 2}]));
        measured.review.reservedAuthorityBytes = 0;
        measured.review.reasons = {text: {opportunity: 2, window: 2, sunset: 2}, reservedAuthorityBytes: 0};
        const result = await harness('multi-window', {measured})();
        generated(result);
        expect(result.events.some(event => event.type === 'planned' && typeof event.decision === 'object' &&
            event.decision && 'actualReview' in event.decision &&
            (event.decision.actualReview as {exceededPlan: boolean}).exceededPlan)).toBe(true);
    }, 40_000);
});
