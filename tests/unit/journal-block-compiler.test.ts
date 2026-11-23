import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));

import { allCopies, renderJournalCopy } from '../../src/content/journal';
import {
    acceptedBlockSummary, assembleAnalysis, assembleJournal, authorizeReviewReopen, BLOCK_VERSIONS,
    compileBatchDraft, compileBlock, createAnalysisFactSheet, createBlockCatalogs, createBlockManifest, createEditorialPlan,
    createGroupContexts, createJournalReview, decodeJournalObject, journalReviewModelRequest, makeBatchEnvelope,
    MasterJournalSchema, matchesJournalReviewProof, parseBatchDraft, parseJournalReview, serializeModelPrompt, validateBlock,
    type AcceptedBlock, type AssembledEdition, type BlockContext, type BlockDrafts, type BlockKey, type CompilerInputs,
    type EditorialPlan, type PlanningConfig, type ReviewIssue,
} from '../../src/server/journal/generation/blocks';
import { AIAnalysisSchema, AnalysisPatchSchema, JournalGenerationAuditSchema, ModelArtifactSchema, ScopedAIAnalysisWireSchema,
    type KnowledgeSelection, type KnowledgeSnapshot, type ModelArtifact } from '../../src/server/journal/generation/contracts';
import { draftBlocks } from '../../src/server/journal/generation/correction';
import { inspectAnalysisDraft } from '../../src/server/journal/generation/correction-context';
import { decodePromptAliases } from '../../src/server/journal/generation/aliases';
import { analysisReasonIssues, outdoorInvitation } from '../../src/server/journal/generation/validation';
import { freeQuantityExplanationIssues, validateAnalysisQuantities } from '../../src/server/journal/generation/quantity-protocol';
import { digest, generationAnalysisDigest } from '../../src/server/journal/store/contracts';
import { frozenCapture, frozenKnowledge, samples } from '../fixtures/journal-generation/blocks/samples';
import { analysisWire, sectionWire } from '../fixtures/journal-generation/blocks/drafts';

const planning: PlanningConfig = {version: 3, profileId: 'test', profileRevision: 1, provider: 'codex-subscription',
    model: 'fixture', effort: 'low', timeoutMs: 600_000, maxInFlightPerRun: 1};
const explanation = '移动机位调整主体与背景的距离，保留轮廓与层次。';
const sha = (value: Buffer) => createHash('sha256').update(value).digest('hex');

function base(models: ModelArtifact, knowledge: KnowledgeSelection[], knowledgeSnapshot: KnowledgeSnapshot) {
    const manifest = createBlockManifest(models, {generationRunId: 'compiler-tests', originalTargetId: digest(models.evidence.target),
        evidenceId: models.evidence.id, claimedAtMs: Date.parse(models.photography.assessedAt)}, planning, knowledgeSnapshot);
    const inputs = {models, knowledge, catalogs: createBlockCatalogs(manifest, models, knowledge)};
    const facts = createAnalysisFactSheet(manifest, models);
    const groups = createGroupContexts(manifest, inputs.catalogs, facts,
        manifest.blocks.filter(block => block.stage === 'analysis').map(block => block.blockKey));
    return {manifest, inputs, facts, groups, contexts: groups.flatMap(group => group.blocks)};
}
async function fixture(caseId: string) {
    const models = frozenCapture(caseId);
    const {knowledge, knowledgeSnapshot} = await frozenKnowledge(models);
    return base(models, knowledge, knowledgeSnapshot);
}
let ordinary: Awaited<ReturnType<typeof fixture>>, multiple: typeof ordinary, missing: typeof ordinary;
beforeAll(async () => {
    [ordinary, multiple, missing] = await Promise.all(['ordinary', 'multi-window', 'missing'].map(fixture));
}, 30_000);

function accept(context: BlockContext, inputs: CompilerInputs, wire: unknown) {
    const compiled = compileBlock(context, inputs, wire);
    if (!compiled.compiled) throw new Error(JSON.stringify({key: context.block.blockKey, issues: compiled.issues}));
    const result = validateBlock(compiled.compiled, context, inputs);
    if (!result.accepted) throw new Error(JSON.stringify({key: context.block.blockKey, issues: result.issues}));
    return result.accepted;
}
function editorialStage(sample: typeof ordinary) {
    const accepted = Object.fromEntries(sample.contexts.map(context => [
        context.block.blockKey, accept(context, sample.inputs, analysisWire(context, sample.inputs)),
    ]));
    const analysis = assembleAnalysis({...sample, accepted}, sample.inputs);
    if (!analysis.ok) throw new Error(JSON.stringify(analysis));
    const plan = createEditorialPlan(sample.manifest, sample.inputs.models, sample.facts, analysis.fusion);
    const editorialGroups = createGroupContexts(sample.manifest, sample.inputs.catalogs, sample.facts,
        sample.manifest.blocks.filter(block => block.stage === 'editorial').map(block => block.blockKey),
        {plan, accepted: Object.fromEntries(Object.entries(accepted).map(([key, block]) => [key, acceptedBlockSummary(block)]))});
    return {...sample, ...analysis, accepted, plan, inputs: {...sample.inputs, plan}, editorialGroups,
        editorialContexts: editorialGroups.flatMap(group => group.blocks)};
}
function finish(stage: ReturnType<typeof editorialStage>, changes: Record<string, BlockDrafts['section']> = {}) {
    const sections = Object.fromEntries(stage.editorialContexts.map(context => {
        const key = context.block.blockKey;
        return [key, accept(context, stage.inputs, changes[key] ?? sectionWire(context, context.block.rank))];
    }));
    const accepted = {...stage.accepted, ...sections};
    const result = assembleJournal({...stage, contexts: [...stage.contexts, ...stage.editorialContexts], accepted},
        stage.inputs, stage.analysis, stage.fusion, stage.manifest.knowledge.coverage);
    return {result, accepted};
}
function completed(stage: ReturnType<typeof editorialStage>, overrides?: Record<string, BlockDrafts['section']>) {
    const {result, accepted} = finish(stage, overrides);
    if (!result.ok) throw new Error(JSON.stringify(result));
    return {edition: result.edition, accepted};
}
function section(stage: ReturnType<typeof editorialStage>, key: BlockKey) {
    return stage.editorialContexts.find(context => context.block.blockKey === key)!;
}

describe('block compile, proof and response ownership', () => {
    it('normalizes sets, preserves preference order and binds exact quantity assertions in consumer fragments', () => {
        const context = multiple.contexts.find(c => c.block.kind === 'window' && multiple.inputs.models.photography.windows.some(window =>
            window.id === c.block.objectId && window.remainingMinutes !== null && window.remainingMinutes > 0))!;
        const {catalog} = context;
        const probe = multiple.inputs.catalogs.quantities.repairChoices(catalog.scope!, [], [context.block.objectId]);
        const selected = probe.find(option => option.field === 'remainingDuration');
        expect(selected?.id).toBeDefined();
        const [unit] = selected!.displays[0];
        const windowFact = Object.keys(catalog.factKeys).find(key => catalog.factKeys[key] === context.block.objectId)!;
        const reason = [{explanation, quantities: [{id: selected!.id, display: {unit, precision: null, mode: 'approximate', threshold: null}}]}];
        const wire = {...analysisWire(context, multiple.inputs), factIds: [windowFact], reason};
        const accepted = accept(context, multiple.inputs, wire);
        expect(accept(context, multiple.inputs, structuredClone(wire))).toEqual(accepted);
        const currentWindow = multiple.inputs.models.photography.windows.find(window => window.id === context.block.objectId)!;
        const minutes = (Date.parse(currentWindow.remainingRange!.end) - Date.parse(currentWindow.remainingRange!.start)) / 60_000;
        expect(accepted.reason?.blocks[0].quantities[0]).toMatchObject({assertion: {unit, approximate: true},
            originalSupport: {field: 'remainingDuration', unit: 'min', value: minutes}});
        const comparison = {...wire, reason: [{explanation, quantities: [{
            id: selected!.id, display: {unit: 'min', precision: 0, mode: 'gte', threshold: Math.floor(minutes) - 1},
        }]}]};
        expect(accept(context, multiple.inputs, comparison).reason?.blocks[0].quantities[0].assertion)
            .toMatchObject({comparison: 'gte', value: Math.floor(minutes) - 1});
        const conversion = {...wire, reason: [{explanation, quantities: [{
            id: selected!.id, display: {unit: 'h', precision: null, mode: 'approximate', threshold: null},
        }]}]};
        expect(accept(context, multiple.inputs, conversion).reason?.blocks[0].quantities[0].assertion.unit).toBe('h');
        const rotated = {...wire, factIds: [windowFact, windowFact]};
        expect(accept(context, multiple.inputs, rotated).fragmentDigest).toBe(accepted.fragmentDigest);
        const preference = multiple.contexts.find(c => c.block.kind === 'preferences')!;
        const keys = Object.keys(preference.catalog.preferredWindowKeys).reverse();
        expect(accept(preference, multiple.inputs, {windowKeys: keys}).value).toEqual(keys.map(key => preference.catalog.preferredWindowKeys[key]));
    });

    it('rejects unsupported units, precision, scope and free literals, retaining independent field paths', () => {
        const context = multiple.contexts.find(c => c.block.kind === 'window' && multiple.inputs.catalogs.quantities
            .repairChoices(c.catalog.scope!, [], [c.block.objectId]).length > 0)!;
        const {catalog} = context;
        const selected = multiple.inputs.catalogs.quantities.repairChoices(catalog.scope!, [], [context.block.objectId])[0];
        const fact = Object.entries(catalog.factKeys).find(([, id]) => id === context.block.objectId)![0];
        const wire = {...analysisWire(context, multiple.inputs), factIds: [fact], reason: [{explanation, quantities: [
            {id: selected.id, display: {unit: 'invented-unit', precision: 6, mode: 'exact', threshold: null}},
            {id: 'q99999.99999', display: {unit: 'min', precision: null, mode: 'lt', threshold: 1}},
        ]}]};
        const result = compileBlock(context, multiple.inputs, wire);
        expect(result.issues).toEqual(expect.arrayContaining([
            expect.objectContaining({code: 'quantity-scope-reference', fieldPath: ['reason', 0, 'quantities', 1, 'id']}),
            expect.objectContaining({code: expect.stringMatching(/^quantity-/u), fieldPath: ['reason', 0, 'quantities', 0, 'display']}),
        ]));
        const free = compileBlock(context, multiple.inputs, {...analysisWire(context, multiple.inputs), reason: [
            {explanation: '预留二十分钟，先用前景衬托主体的轮廓。', quantities: []},
        ]});
        expect(free.compiled).toBeDefined();
        expect(validateBlock(free.compiled!, context, multiple.inputs).issues).toContainEqual({
            code: 'analysis-free-quantity', fieldPath: ['reason', 0, 'explanation'],
        });
        const supportedUnit = selected.displays[0][0];
        const precision = compileBlock(context, multiple.inputs, {...wire, reason: [{explanation, quantities: [
            {id: selected.id, display: {unit: supportedUnit, precision: 0, mode: 'gte', threshold: 2.356}},
        ]}]});
        expect(precision.issues?.[0].code).toMatch(/^quantity-/u);
    });

    it('revalidates same-reason quantity repeats, conversions and bounds through assembly', () => {
        const {inputs, contexts} = multiple;
        const window = inputs.models.photography.windows.find(window =>
            Math.abs((Date.parse(window.range.end) - Date.parse(window.range.start)) / 60_000 - 18.54) < 0.005)!;
        const context = contexts.find(item => item.block.kind === 'window' && item.block.objectId === window.id)!;
        const fact = Object.keys(context.catalog.factKeys).find(alias => context.catalog.factKeys[alias] === window.id)!;
        const choices = inputs.catalogs.quantities.repairChoices(context.catalog.scope!, [], [window.id]);
        const duration = choices.find(choice => choice.field === 'duration')!;
        const start = choices.find(choice => choice.field === 'start')!;
        const clock = new Intl.DateTimeFormat('zh-CN', {timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false})
            .format(new Date(window.range.start));
        type Request = BlockDrafts['window']['reason'][number]['quantities'][number];
        const quantity: Request = {id: duration.id, display: {unit: 'min', precision: 2, mode: 'approximate', threshold: null}};
        const clockQuantity: Request = {id: start.id, display: {unit: 'clock', precision: 0, mode: 'exact', threshold: null}};
        const draft = {...analysisWire(context, inputs), factIds: [fact]};
        const wire = (explanation: string, quantities = [quantity]) => ({...draft, reason: [{explanation, quantities}]});
        for (const text of ['窗口约19分钟。', '窗口小于1小时。', '窗口约18.54分钟，靠近窗框取景。']) {
            expect(accept(context, inputs, wire(text)).reason?.blocks[0].explanation).toBe(text);
        }
        for (const text of ['窗口19分钟。', '窗口约20分钟。', '窗口不足18分钟。', '另一窗口只有约19分钟。',
            '本窗口剩余约19分钟。', '窗口约19分钟；云量80%。', '窗口约19分钟但降雨量翻倍。']) {
            const compiled = compileBlock(context, inputs, wire(text)).compiled!;
            expect(validateBlock(compiled, context, inputs).issues ?? [], text).toContainEqual({
                code: 'analysis-free-quantity', fieldPath: ['reason', 0, 'explanation'],
            });
        }
        const bounded: Request = {...quantity, display: {...quantity.display, mode: 'lt', threshold: 20}};
        expect(accept(context, inputs, wire('窗口不到20分钟。', [bounded])).reason?.blocks[0].explanation).toBe('窗口不到20分钟。');
        for (const text of ['窗口约19分钟。', '窗口不足19分钟。']) {
            const compiled = compileBlock(context, inputs, wire(text, [bounded])).compiled!;
            expect(validateBlock(compiled, context, inputs).issues ?? [], text).toContainEqual({
                code: 'analysis-free-quantity', fieldPath: ['reason', 0, 'explanation'],
            });
        }
        const selected = [quantity, clockQuantity];
        const repeated = wire(`窗口在${clock}开始；总时长约19分钟。`, selected);
        const justStarted = inputs.models.photography.windows.find(item => item.status === 'ongoing' &&
            item.range.start === inputs.models.photography.assessedAt &&
            Date.parse(item.range.end) - Date.parse(item.range.start) === 240 * 60_000)!;
        const startedContext = contexts.find(item => item.block.objectId === justStarted.id)!;
        const startedFact = Object.keys(startedContext.catalog.factKeys).find(alias => startedContext.catalog.factKeys[alias] === justStarted.id)!;
        const total = inputs.catalogs.quantities.repairChoices(startedContext.catalog.scope!, [], [justStarted.id])
            .find(choice => choice.field === 'duration')!;
        const allRemains = {...analysisWire(startedContext, inputs), factIds: [startedFact], reason: [{
            explanation: '主推窗口还剩四小时，先在有顶棚处取景。',
            quantities: [{id: total.id, display: {unit: 'min', precision: 0, mode: 'exact', threshold: null}}],
        }]};
        for (const text of ['主推窗口还剩四小时min。', '主推窗口还剩至多至少四小时。']) {
            const compiled = compileBlock(startedContext, inputs, {...allRemains, reason: [{...allRemains.reason[0], explanation: text}]}).compiled!;
            expect(validateBlock(compiled, startedContext, inputs).issues ?? [], text).toContainEqual({
                code: 'analysis-free-quantity', fieldPath: ['reason', 0, 'explanation'],
            });
        }
        const accepted = Object.fromEntries(contexts.map(item => [
            item.block.blockKey, accept(item, inputs, item === context ? repeated :
                item === startedContext ? allRemains : analysisWire(item, inputs)),
        ]));
        const result = assembleAnalysis({...multiple, accepted}, inputs);
        expect(result).toMatchObject({ok: true});
        if (!result.ok) throw new Error('verified reason must survive revalidation');
        expect(result.analysis.tradeoffs.find(item => item.windowId === window.id)?.reason).toContain(repeated.reason[0].explanation);
        const later = structuredClone(inputs.models);
        later.photography.assessedAt = new Date(Date.parse(justStarted.range.start) + 5 * 60_000).toISOString();
        later.photography.windows.find(item => item.id === justStarted.id)!.remainingRange!.start = later.photography.assessedAt;
        const rechecked = validateAnalysisQuantities(result.analysis, later, inputs.catalogs.supportIndex, 'block-publication');
        expect(rechecked).toContain(`analysis-free-quantity:${justStarted.id}`);
        expect(rechecked).not.toContain('quantity-assertion-expired');
        const incorrectClockRole = compileBlock(context, inputs, wire(`窗口于${clock}结束。`, [clockQuantity])).compiled!;
        expect(validateBlock(incorrectClockRole, context, inputs).issues).toContainEqual({
            code: 'analysis-free-quantity', fieldPath: ['reason', 0, 'explanation'],
        });
        const acrossReasons = compileBlock(context, inputs, {...draft, reason: [
            {explanation: '窗口约19分钟；总云', quantities: [quantity]}, {explanation: '量80%。', quantities: []},
        ]}).compiled!;
        expect(validateBlock(acrossReasons, context, inputs).issues).toContainEqual({code: 'analysis-free-quantity', fieldPath: ['reason']});
    });

    it('explains how to repair a wet-surface assertion without introducing a free quantity', () => {
        const {contexts, groups, inputs, manifest, facts} = multiple;
        const context = contexts.find(({block}) => block.kind === 'opportunity' &&
            inputs.models.photography.opportunities.some(opportunity => opportunity.id === block.objectId && opportunity.goal === 'rain-reflections'))!;
        const key = context.block.blockKey;
        const initial = makeBatchEnvelope(groups, [key]);
        const draft = analysisWire(context, inputs);
        const withReason = (text: string) => JSON.stringify({b0: {...draft, reason: [{explanation: text, quantities: []}]}});
        expect(initial.message.instructions).toContain('湿面、积水或倒影写成条件拍法');
        expect(initial.message.instructions).toContain('天气测值、钟点、等级和窗口时长用 quantities');
        const rejected = compileBatchDraft(withReason('雨面反光勾勒行人剪影，沿檐下调整取景。'), initial, inputs).receipts[0];
        expect(rejected).toMatchObject({state: 'validation-failed', issues: [{code: 'analysis-unobserved-surface'}]});
        if (rejected.state !== 'validation-failed') throw new Error('expected failed surface assertion');
        const repairGroups = createGroupContexts(manifest, inputs.catalogs, facts, [key], {repairs: {[key]: rejected.repair}});
        const repair = makeBatchEnvelope(repairGroups, [key]);
        expect(repair.message.instructions).toContain('analysis-unobserved-surface：');
        expect(repair.message.instructions).not.toContain('analysis-free-quantity：');
        expect(JSON.stringify(repair.message.responseSchema)).not.toContain('"minLength":8');
        const scene = '若路面有积水，降低机位拍路灯倒影。';
        const numericRewrite = compileBatchDraft(withReason(`总短波辐射归零。${scene}`), repair, inputs).receipts[0];
        expect(numericRewrite).toMatchObject({state: 'validation-failed', issues: [{code: 'analysis-free-quantity'}]});
        if (numericRewrite.state !== 'validation-failed') throw new Error('expected failed numeric assertion');
        const numericGroups = createGroupContexts(manifest, inputs.catalogs, facts, [key], {repairs: {[key]: numericRewrite.repair}});
        expect(makeBatchEnvelope(numericGroups, [key]).message.instructions).toContain('analysis-free-quantity：');
        for (const text of [scene, '拍半身', '若有积水，贴近湿地面收入倒影。', '等风速下降再架相机',
            '画面留出30%的空白', '按预报准备后先拍3张合照'])
            expect(compileBatchDraft(withReason(text), repair, inputs).receipts[0]).toMatchObject({state: 'accepted'});
        for (const text of ['若有积水，改拍倒影。路面已经积水。', '带上雨伞，路面有积水。'])
            expect(compileBatchDraft(withReason(text), repair, inputs).receipts[0]).toMatchObject({
                state: 'validation-failed', issues: [{code: 'analysis-unobserved-surface'}],
            });
    });

    it('revalidates a short analysis reason through block assembly while retaining the legacy schema minimum', () => {
        const context = ordinary.contexts.find(item => item.block.kind === 'opportunity')!;
        const draft = {...analysisWire(context, ordinary.inputs), reason: [{explanation: '拍半身', quantities: []}]};
        const accepted = Object.fromEntries(ordinary.contexts.map(item => [
            item.block.blockKey, accept(item, ordinary.inputs, item === context ? draft : analysisWire(item, ordinary.inputs)),
        ]));
        const result = assembleAnalysis({...ordinary, accepted}, ordinary.inputs);
        expect(result).toMatchObject({ok: true});
        if (!result.ok) throw new Error('block analysis must remain readable');
        expect(AIAnalysisSchema.safeParse(result.analysis).success).toBe(false);
        expect(result.analysis.opportunities.find(item => item.id === context.block.objectId)?.reason).toBe('拍半身');
        const empty = compileBlock(context, ordinary.inputs, {...draft, reason: [{explanation: '', quantities: []}]});
        expect(empty.issues).toContainEqual({code: 'block-draft-structure', fieldPath: ['reason', 0, 'explanation'], detail: 'too_small'});
    });

    it('accepts unknown sunset as null and fails promotion or repeated and ineligible preferences', () => {
        const sunset = missing.contexts.find(c => c.block.kind === 'sunset')!;
        expect(accept(sunset, missing.inputs, analysisWire(sunset, missing.inputs)).value).toMatchObject({physicalLevel: null});
        const promoted = compileBlock(sunset, missing.inputs, {...analysisWire(sunset, missing.inputs), physicalLevel: 3}).compiled!;
        expect(validateBlock(promoted, sunset, missing.inputs).issues).toContainEqual({
            code: 'unknown-sunset-promoted', fieldPath: ['physicalLevel'], legalChoices: [null],
        });
        const preferences = multiple.contexts.find(c => c.block.kind === 'preferences')!;
        const [first] = Object.keys(preferences.catalog.preferredWindowKeys);
        expect(first).toBeDefined();
        expect(compileBlock(preferences, multiple.inputs, {windowKeys: [first, first, 'w999']}).issues?.map(issue => issue.code))
            .toEqual(['duplicate-preference', 'ineligible-preference']);
    });

    it('keeps reliable siblings for a malformed draft value, missing key or escaped duplicate within valid JSON', () => {
        const contexts = ordinary.contexts.filter(context => context.block.kind === 'opportunity').slice(0, 3);
        const envelope = makeBatchEnvelope(ordinary.groups, contexts.map(context => context.block.blockKey));
        const [first, second, third] = envelope.contexts.map(context => JSON.stringify(analysisWire(context, ordinary.inputs)));
        const duplicate = first.replace('"imageLevel":3', '"imageLevel":3,"imageLeve\\u006c":4');
        const receipt = compileBatchDraft(`\`\`\`json\n{"b0":${duplicate},"b1":${second},"b9":null}\n\`\`\``, envelope, ordinary.inputs);
        expect(receipt.envelopeIssues).toEqual([{code: 'unexpected-write-key', fieldPath: ['b9']}]);
        expect(receipt.receipts.map(x => x.state)).toEqual(['parse-failed', 'accepted', 'parse-failed']);
        expect(receipt.receipts[0]).toMatchObject({issues: [{code: 'duplicate-json-key', fieldPath: ['imageLevel']}]});
        const malformed = compileBatchDraft(`{"b0":{"extra":true},"b1":${second},"b2":${third}}`, envelope, ordinary.inputs);
        expect(malformed.receipts.map(x => x.state)).toEqual(['compile-failed', 'accepted', 'accepted']);
        const root = compileBatchDraft(`{"b0":${first},"b0":${first},"b1":${second},"b2":${third}}`, envelope, ordinary.inputs);
        expect(root.receipts.map(x => x.state)).toEqual(['parse-failed', 'accepted', 'accepted']);
        for (const bad of ['{}{}', '{"b0":', '[]', '\`\`\`json\n{}\n\`\`\` extra', '\`\`\`json\n{}\n\`\`\`\n\`\`\`json\n{}\n\`\`\`'])
            expect(parseBatchDraft(bad, envelope).slots.every(slot => slot.state === 'parse-failed')).toBe(true);
        expect(decodeJournalObject('{"b0":{"text":"brace } and key \\"b1\\"."}}').decoded?.duplicates).toEqual([]);
    });

    it('rejects the entire ungranted repair response and preserves accepted sibling digests under realiasing', () => {
        const contexts = ordinary.contexts.filter(context => context.block.kind === 'opportunity').slice(0, 2);
        const keys = contexts.map(context => context.block.blockKey);
        const original = analysisWire(contexts[0], ordinary.inputs);
        const repairs = {[keys[0]]: {original, parentDigest: digest(original), issues: [{code: 'analysis-free-quantity', fieldPath: ['reason']}]}};
        const groups = createGroupContexts(ordinary.manifest, ordinary.inputs.catalogs, ordinary.facts, [keys[0]], {repairs});
        const repair = makeBatchEnvelope(groups, [keys[0]]);
        const response = compileBatchDraft(JSON.stringify({b0: original, b1: analysisWire(contexts[1], ordinary.inputs)}), repair, ordinary.inputs);
        expect(response.receipts).toMatchObject([{state: 'parse-failed', issues: [{code: 'unexpected-write-key'}]}]);
        const both = makeBatchEnvelope(ordinary.groups, keys);
        const alias = makeBatchEnvelope(ordinary.groups, [keys[1]], () => 'z4');
        const combined = compileBatchDraft(JSON.stringify(Object.fromEntries(both.slots.map(({grant}, i) => [
            grant.wireKey, analysisWire(both.contexts[i], ordinary.inputs),
        ]))), both, ordinary.inputs);
        const apart = compileBatchDraft(JSON.stringify({z4: analysisWire(alias.contexts[0], ordinary.inputs)}), alias, ordinary.inputs);
        expect(apart.receipts[0]).toMatchObject({state: 'accepted', accepted: (combined.receipts[1] as {accepted: AcceptedBlock}).accepted});
    });
});

describe('deterministic master, attribution and all consumer copy', () => {
    it('shares complete editorial dependencies and round-trips each section’s declared references', () => {
        const stage = editorialStage(multiple);
        const keys = ['section:headline', 'section:lead', 'section:portrait:film'] as const;
        const batch = makeBatchEnvelope(stage.editorialGroups, keys);
        expect(batch.message.promptVersion).toBe(BLOCK_VERSIONS.editorialPrompt);
        const {blocks, dependencies, dependencyReferenceIds} = batch.message.input as {
            blocks: Record<string, {dependencies: string[]}>;
            dependencies: Record<string, {revisionDigest: string; summary: unknown}>;
            dependencyReferenceIds: string[];
        };
        const fields = ['factIds', 'evidenceIds', 'knowledgeKeys'];
        const expand = (indices: number[]) => indices.map(i => dependencyReferenceIds[i]);
        const restored = Object.fromEntries(Object.entries(dependencies).map(([key, {revisionDigest, summary}]) => {
            if (summary === null || typeof summary !== 'object' || Array.isArray(summary)) return [key, {revisionDigest, summary}];
            const copy = {...summary as Record<string, unknown>};
            for (const field of fields) if (Object.hasOwn(copy, field)) copy[field] = expand(copy[field] as number[]);
            if (Array.isArray(copy.factors)) copy.factors = copy.factors.map(factor => ({...factor, factIds: expand(factor.factIds)}));
            return [key, {revisionDigest, summary: copy}];
        }));
        expect(dependencyReferenceIds.length).toBeGreaterThan(0);
        expect(new Set(dependencyReferenceIds).size).toBe(dependencyReferenceIds.length);
        for (const {grant} of batch.slots) {
            const original = section(stage, grant.blockKey).dependencies;
            const listed = blocks[grant.wireKey].dependencies;
            expect(listed).toEqual(Object.keys(original));
            expect(Object.fromEntries(listed.map(key => [key, restored[key]]))).toEqual(original);
        }
        expect(Object.keys(dependencies).length).toBeLessThan(Object.values(blocks).reduce((total, block) => total + block.dependencies.length, 0));
        const serialized = JSON.parse(JSON.stringify(stage.editorialGroups)) as typeof stage.editorialGroups;
        expect(serializeModelPrompt(makeBatchEnvelope(serialized, [...keys].reverse()).message)).toBe(serializeModelPrompt(batch.message));
        const lead = serialized.flatMap(group => group.blocks).find(block => block.block.blockKey === 'section:lead')!;
        const [key, record] = Object.entries(lead.dependencies)[0];
        lead.dependencies[key] = {...record, revisionDigest: '0'.repeat(64)};
        expect(() => makeBatchEnvelope(serialized, keys)).toThrow('batch-dependency-collision');
        lead.dependencies[key] = {...record, summary: null};
        expect(() => makeBatchEnvelope(serialized, keys)).toThrow('batch-dependency-collision');
    });

    it.each(['ordinary', 'multi-window', 'missing'])('assembles the normal consumer contract and both outlets for %s', id => {
        const stage = editorialStage({ordinary, 'multi-window': multiple, missing}[id]!);
        const {edition} = completed(stage);
        expect(MasterJournalSchema.parse({analysis: edition.analysis, content: edition.content})).toEqual({
            analysis: edition.analysis, content: edition.content,
        });
        const copies = allCopies(edition.content);
        expect(copies).toHaveLength(stage.editorialContexts.length);
        expect(copies.map(copy => copy.id)).toEqual(stage.editorialContexts.sort((a, b) => a.block.rank - b.block.rank).map(c => c.block.objectId));
        for (const copy of copies) for (const field of ['short', 'full'] as const)
            expect(renderJournalCopy(edition.content, copy, field)).toContain(copy[field]);
        expect(completed(stage).edition.closure).toEqual(edition.closure);
    });

    it('allows copy style in both variants while locating risk, time and unsupported editorial facts', () => {
        const stage = editorialStage(multiple);
        const headline = section(stage, 'section:headline'), timeline = section(stage, 'section:timeline');
        const past = Object.keys(headline.claimKeys).find(key => stage.plan.claims[headline.claimKeys[key]].status === 'past')!;
        expect(past).toBeDefined();
        const conflict = {short: [{claim: past}, {text: '继续等待该时段，再把主体放在画面边缘。'}],
            full: [{text: '调整机位使人和背景保持适当距离。'}], knowledgeKeys: []};
        const pair = makeBatchEnvelope(stage.editorialGroups, [headline.block.blockKey, timeline.block.blockKey]);
        const responses = {[pair.slots[0].grant.wireKey]: conflict, [pair.slots[1].grant.wireKey]: sectionWire(timeline, 0)};
        const result = compileBatchDraft(JSON.stringify(responses), pair, stage.inputs);
        expect(result.receipts).toMatchObject([{blockKey: 'section:headline', state: 'validation-failed',
            issues: expect.arrayContaining([expect.objectContaining({code: 'window-past-action', fieldPath: ['short', 1, 'text']})])},
            {blockKey: 'section:timeline', state: 'accepted'}]);
        const handbook = section(stage, 'section:portrait:composition');
        const foil = section(stage, 'section:portrait:operation');
        const batch = makeBatchEnvelope(stage.editorialGroups, [handbook.block.blockKey, foil.block.blockKey]);
        const good = sectionWire(foil, 1);
        const styled = {short: [{text: '沿窗框整理人像。实际效果仍需'}, {text: '现场判断。'}],
            full: [{text: '让人物靠近窗边。最终呈现仍视现场而定。'}], knowledgeKeys: []};
        const handbookResult = compileBatchDraft(JSON.stringify({b0: styled, b1: good}), batch, stage.inputs);
        expect(handbookResult.receipts).toMatchObject([{state: 'accepted'}, {state: 'accepted'}]);
        for (const text of ['若有积水，贴近湿地面收入倒影。', '等风速下降再架相机', '拍半身…', '画面留出30%的空白']) {
            const draft = {...good, short: [{text}], full: [{text}]};
            expect(accept(handbook, stage.inputs, draft).value).toMatchObject({short: text, full: text});
        }
        for (const [text, code] of [
            ['若有积水，改拍倒影。路面已经积水。', 'free-physical-claim'],
            ['云量99%，靠窗拍半身。', 'free-factual-value'],
            ['<script>alert()</script>拍窗边。', 'unsafe-text'],
            ['正文待补', 'incomplete-copy'],
        ]) {
            const compiled = compileBlock(handbook, stage.inputs, {...good, short: [{text}]}).compiled!;
            expect(validateBlock(compiled, handbook, stage.inputs).issues).toContainEqual({code, fieldPath: ['short']});
        }
        const risky = structuredClone(stage.inputs.models);
        risky.photography.risks.push({code: 'heavy-rain', start: risky.evidence.requestedRange.start, end: risky.evidence.requestedRange.end,
            message: '持续降雨。', sourceIds: []});
        const unsafe = compileBlock(handbook, {...stage.inputs, models: risky}, {...good, short: [{text: '前往河岸拍摄人物。'}]}).compiled!;
        expect(validateBlock(unsafe, handbook, {...stage.inputs, models: risky}).issues).toContainEqual({code: 'risk-action', fieldPath: ['short']});
    });

    it('keeps a past action canceled while checking independent travel and a different active window', () => {
        const stage = editorialStage(multiple);
        const context = section(stage, 'section:goal:blue-city');
        const claimed = (status: 'past' | 'future') => Object.keys(context.claimKeys).find(key => {
            const claim = stage.plan.claims[context.claimKeys[key]];
            return claim.status === status && (status === 'past' || claim.qualification === 'eligible');
        })!;
        const past = claimed('past'), active = claimed('future');
        expect(past).toBeDefined();
        expect(active).toBeDefined();
        const canceled = '这一段只留在当天记录里，不再作为出发目标。';
        const draft = (text: string) => ({short: [{claim: past}, {text}],
            full: [{claim: past}, {text}, {claim: active}, {text: '现在仍可前往河岸，先用建筑缝隙切出天空。'}], knowledgeKeys: []});
        expect(accept(context, stage.inputs, draft(canceled)).value).toMatchObject({full: expect.stringContaining(canceled)});
        expect(outdoorInvitation(canceled)).toBe(true);
        for (const text of ['现在仍可前往河岸拍摄。', '这一段不再作为出发目标但现在出发去河岸。',
            '这一段不再作为出发目标，仍可前往河岸。', canceled + '仍可前往岸边。', '这段不得不出发。']) {
            const bad = compileBlock(context, stage.inputs, draft(text)).compiled!;
            expect(validateBlock(bad, context, stage.inputs).issues ?? [], text).toContainEqual(expect.objectContaining({
                code: 'window-past-action', fieldPath: ['short', 1, 'text'],
            }));
        }
        const risky = structuredClone(stage.inputs.models);
        risky.photography.risks.push({code: 'heavy-rain', start: risky.evidence.requestedRange.start, end: risky.evidence.requestedRange.end,
            message: '持续降雨。', sourceIds: []});
        const riskyInputs = {...stage.inputs, models: risky};
        const compiled = compileBlock(context, riskyInputs, draft(canceled)).compiled!;
        expect(validateBlock(compiled, context, riskyInputs).issues).toEqual([{code: 'risk-action', fieldPath: ['full']}]);
    });

    it('accepts suffix hypotheses for wet-surface technique and rejects independent observations', () => {
        const stage = editorialStage(multiple);
        const context = section(stage, 'section:timeline');
        const active = Object.keys(context.claimKeys).find(key => {
            const claim = stage.plan.claims[context.claimKeys[key]];
            return claim.status !== 'past' && claim.qualification === 'eligible';
        })!;
        const condition = '城市轮廓与雨面反光同时段出现时，先保城市轮廓，再看反光是否值得补一张。';
        const draft = (text: string) => ({
            short: [{claim: active}, {text: '先用建筑缝隙做边界。'}],
            full: [{claim: active}, {text}], knowledgeKeys: [],
        });
        for (const text of [condition, '地面湿滑时不要站到车道。', '地面有积水时，先贴近湿地面收倒影。'])
            expect(accept(context, stage.inputs, draft(text)).value, text).toMatchObject({full: expect.stringContaining(text)});
        for (const text of [condition + '路面已经积水。', '雨面反光出现时，先保城市轮廓，路面已经积水。',
            '雨面反光出现时先保城市轮廓但路面已经积水。',
            '雨面反光已出现，先保城市轮廓。', '现场已经拍到了雨面反光出现时，先保城市轮廓。']) {
            const compiled = compileBlock(context, stage.inputs, draft(text)).compiled!;
            expect(validateBlock(compiled, context, stage.inputs).issues ?? [], text).toContainEqual({
                code: 'free-physical-claim', fieldPath: ['full'],
            });
        }
    });

    it('allows duplicated prose across duties and requires every column and current authority', () => {
        const stage = editorialStage(ordinary);
        const composition = section(stage, 'section:portrait:composition');
        const owner = section(stage, 'section:portrait:light');
        const operationCopy = sectionWire(owner, owner.block.rank);
        const {result, accepted} = finish(stage, {[composition.block.blockKey]: {
            ...sectionWire(composition, composition.block.rank), full: operationCopy.full,
        }});
        expect(result).toMatchObject({ok: true});
        const read = {...stage, contexts: [...stage.contexts, ...stage.editorialContexts], accepted};
        const missingColumn = {...accepted};
        delete missingColumn[composition.block.blockKey];
        expect(assembleJournal({...read, accepted: missingColumn}, stage.inputs, stage.analysis, stage.fusion, stage.manifest.knowledge.coverage))
            .toMatchObject({ok: false, programIssues: [], issues: [{code: 'missing-required-block', blockKey: composition.block.blockKey}]});
        expect(stage.inputs.knowledge.length).toBeGreaterThan(0);
        expect(assembleJournal(read, stage.inputs, stage.analysis, stage.fusion, stage.manifest.knowledge.coverage, []))
            .toEqual({ok: false, programIssues: ['knowledge-authority-changed'], issues: []});
        const forged = {...stage.fusion, mainWindowIds: ['absent-window']};
        expect(assembleJournal(read, stage.inputs, stage.analysis, forged, stage.manifest.knowledge.coverage))
            .toEqual({ok: false, programIssues: ['assembly-fusion-invariant'], issues: []});
    });

    it('keeps one authoritative chunk with distinct genre selections across compile, authority readback and review', () => {
        const {models, knowledge} = ordinary.inputs;
        const first = knowledge[0];
        const entry = structuredClone(first.entry);
        entry.topics = ['composition'];
        entry.conditions = {genres: ['portrait', 'street'], phases: [], characters: [], weather: [], equipment: [], aesthetics: [], excludedRisks: []};
        const selected = (['portrait', 'street'] as const).map(genre => {
            const opportunities = models.photography.opportunities.filter(o => o.genre === genre);
            return {key: first.key, genre, entry, opportunityIds: opportunities.map(o => o.id), windowIds: opportunities.flatMap(o => o.windowIds)};
        });
        const snapshot = {...ordinary.manifest.knowledge, selectionDigest: digest(selected)};
        const stage = editorialStage(base(models, selected, snapshot));
        const overrides = Object.fromEntries(selected.map(item => {
            const context = section(stage, `section:${item.genre}:composition`);
            const key = Object.keys(context.catalog.knowledgeKeys)[0];
            expect(context.catalog.knowledgeKeys[key]).toBe(first.key);
            const scope = context.catalog.entryIds.filter(id => id.startsWith('knowledge-scope:'));
            expect(scope).toHaveLength(1);
            expect(stage.inputs.catalogs.entries[scope[0]].value).toEqual({genre: item.genre, opportunityIds: item.opportunityIds, windowIds: item.windowIds});
            return [context.block.blockKey, {...sectionWire(context, context.block.rank), knowledgeKeys: [key]}];
        }));
        const {accepted} = completed(stage, overrides);
        const read = {...stage, contexts: [...stage.contexts, ...stage.editorialContexts], accepted};
        const assemble = (authority: KnowledgeSelection[]) => assembleJournal(read, stage.inputs, stage.analysis, stage.fusion, 'available', authority);
        const complete = assemble([...selected].reverse());
        expect(complete.ok).toBe(true);
        expect(assemble(selected.slice(1))).toMatchObject({ok: false, programIssues: ['knowledge-authority-changed']});
        expect(assemble([...selected, selected[0]])).toMatchObject({ok: false, programIssues: ['knowledge-authority-changed']});
        if (!complete.ok) throw new Error('shared knowledge must remain valid');
        const review = createJournalReview(complete.edition, stage.manifest, stage.plan, 'review-shared-source');
        const ref = Object.keys(review.authority).find(alias => review.authority[alias].id === `knowledge:${first.key}`)!;
        expect(review.input.sections.filter(section => section.authorityRefs.includes(ref)).map(section => review.grants[section.key]).sort())
            .toEqual(['section:portrait:composition', 'section:street:composition']);
    });
});

describe('review is read-only and bound to exact final copy', () => {
    let stage: ReturnType<typeof editorialStage>, edition: AssembledEdition, accepted: Record<string, AcceptedBlock>, plan: EditorialPlan;
    beforeAll(() => {
        stage = editorialStage(multiple);
        plan = stage.plan;
        const finished = completed(stage, {
            'section:portrait:composition': {
                short: [{text: '主体贴着窗框边缘站立。'}],
                full: [{text: '把人物和身后的横线错开，沿用已选主拍安排。'}], knowledgeKeys: [],
            },
            'section:portrait:light': {
                short: [{text: '先确定双眼中的对焦点。'}],
                full: [{text: '移动人物，让肩部远离后景的横向线条。'}], knowledgeKeys: [],
            },
        });
        edition = finished.edition;
        accepted = finished.accepted;
    });
    const byBlock = (request: ReturnType<typeof createJournalReview>, key: BlockKey) =>
        Object.keys(request.grants).find(alias => request.grants[alias] === key)!;
    function missingContent(request: ReturnType<typeof createJournalReview>): ReviewIssue {
        const owner = byBlock(request, 'section:portrait:light');
        const responsible = byBlock(request, 'section:portrait:composition');
        const authority = Object.keys(request.authority).find(alias => request.authority[alias].id === 'section:portrait:composition')!;
        return {ruleCode: 'missing-content', responsibleKeys: [responsible], relatedKeys: [owner],
            fieldPath: [responsible, 'full'], authorityRefs: [authority], quote: '把人物和身后的横线错开', repairInstruction: '保留构图细节，加入边缘留白的取景建议。'};
    }

    it('binds missing required detail to the responsible block and rejects wrong quote, reference, grant and stale parent', () => {
        const request = createJournalReview(edition, stage.manifest, plan, 'review-first');
        expect(journalReviewModelRequest(request)).toMatchObject({operation: 'review', allowedWriteKeys: []});
        expect(request.input.sections).toHaveLength(allCopies(edition.content).length);
        expect(edition.finalization.some(change => change.path === 'portrait:composition.full')).toBe(true);
        const issue = missingContent(request);
        const response = parseJournalReview(request, JSON.stringify({issues: [issue, issue]}));
        expect(response).toMatchObject({status: 'issues', issues: [{attributed: {
            blockKey: 'section:portrait:composition', relatedKeys: ['section:portrait:light'],
            parentRevisionDigest: accepted['section:portrait:composition'].revisionDigest,
        }}]});
        if (response.status !== 'issues') throw new Error('expected a repair');
        const old = accepted['section:portrait:composition'];
        const [entry] = response.issues;
        expect(authorizeReviewReopen(edition, response, old, [entry.issueDigest])).toMatchObject({
            expectedRevisionDigest: old.revisionDigest, repair: {original: old.original, parentDigest: old.draftDigest},
        });
        expect(authorizeReviewReopen(edition, response, {...old, revisionDigest: digest('new')}, [entry.issueDigest])).toBeNull();
        expect(authorizeReviewReopen(edition, response, accepted['section:portrait:light'], [entry.issueDigest])).toBeNull();
        for (const [edit, code] of [
            [{quote: '沿用已选主拍安排'}, 'review-quote'],
            [{authorityRefs: ['a99999']}, 'review-authority-scope'],
            [{responsibleKeys: ['s999']}, 'review-block-scope'],
            [{fieldPath: [issue.relatedKeys[0], 'full'], responsibleKeys: [issue.relatedKeys[0]], relatedKeys: issue.responsibleKeys,
                quote: '移动人物'}, 'review-authority-rule'],
        ] as const)
            expect(parseJournalReview(request, JSON.stringify({issues: [{...issue, ...edit}]}))).toEqual({status: 'invalid', code});
        expect(parseJournalReview(request, '{"issues":[],"issues":[]}')).toEqual({status: 'invalid', code: 'duplicate-json-key'});
        expect(parseJournalReview(request, JSON.stringify({issues: [], publish: true}))).toEqual({status: 'invalid', code: 'review-wire-structure'});
    });

    it('requires scoped contradiction evidence, drops identifiable style notes, and binds proof to current text and rules', () => {
        const request = createJournalReview(edition, stage.manifest, plan, 'review-proof');
        const issue = missingContent(request);
        const alias = byBlock(request, 'section:timeline');
        const authority = request.input.sections.find(section => section.key === alias)!.authorityRefs.find(key =>
            request.authority[key].kind === 'claim')!;
        const contradiction = {...issue, ruleCode: 'contradiction', fieldPath: [alias, 'short'], quote: '取景时保留',
            responsibleKeys: [alias], relatedKeys: [], authorityRefs: [authority]};
        expect(parseJournalReview(request, JSON.stringify({issues: [contradiction]}))).toMatchObject({status: 'issues', issues: [
            {attributed: {blockKey: 'section:timeline', code: 'contradiction', authorityRefs: [request.authority[authority].id]}},
        ]});
        expect(parseJournalReview(request, JSON.stringify({issues: [{...contradiction, authorityRefs: []}]})))
            .toEqual({status: 'invalid', code: 'review-authority-rule'});
        const taste = {...issue, ruleCode: 'edition-style', authorityRefs: [], relatedKeys: [], repairInstruction: '把移动换成挪动。'};
        const styleRows = [taste, {ruleCode: 'copy-policy', badAuthority: 'not-an-alias'}, {ruleCode: 'semantic-duplicate'}, {ruleCode: 'word-count'},
            {ruleCode: 'section-scope', responsibleKeys: ['s999'], quote: '栏目写法偏离风格'}];
        const result = parseJournalReview(request, JSON.stringify({issues: styleRows}));
        expect(result).toMatchObject({status: 'passed', issues: []});
        if (result.status !== 'passed') throw new Error('style notes must allow proof');
        expect(parseJournalReview(request, '{"issues":[{"ruleCode":"copy-policy","quote":"a","quote":"b"}]}')).toMatchObject({status: 'passed'});
        expect(parseJournalReview(request, '{"issues":[{"ruleCode":"contradiction","ruleCode":"copy-policy"}]}'))
            .toEqual({status: 'invalid', code: 'duplicate-json-key'});
        expect(parseJournalReview(request, JSON.stringify({issues: [{ruleCode: 'contradiction'}, ...styleRows]})))
            .toEqual({status: 'invalid', code: 'review-wire-structure'});
        expect(parseJournalReview(request, JSON.stringify({issues: [contradiction, ...styleRows]}))).toMatchObject({
            status: 'issues', issues: [{wire: contradiction}],
        });
        expect(matchesJournalReviewProof(edition, result.proof)).toBe(true);
        const {proofDigest: oldDigest, ...proofCore} = result.proof;
        expect(oldDigest).toBe(digest(proofCore));
        const oldProof = {...proofCore, binding: {...proofCore.binding, reviewerVersion: 'journal-review-v1'}};
        expect(matchesJournalReviewProof(edition, {...oldProof, proofDigest: digest(oldProof)} as typeof result.proof)).toBe(false);
        const changed = structuredClone(edition);
        changed.content.headline.short = '用桌面静物的轮廓组织画面。';
        expect(matchesJournalReviewProof(changed, result.proof)).toBe(false);
        const wrongVector = {...edition, closure: {...edition.closure, blockRevisionDigests: {
            ...edition.closure.blockRevisionDigests, 'section:headline': digest('new revision'),
        }}};
        expect(matchesJournalReviewProof(wrongVector, result.proof)).toBe(false);
        const second = createJournalReview(edition, stage.manifest, plan, 'review-followup', {request, result});
        expect(second.input.previous).toEqual({issues: [], changes: [], protocolIssue: null});
        expect(() => createJournalReview(edition, stage.manifest, plan, 'review-third', {request: second, result})).toThrow('review-round-identity');
    });
});

const historicalModels = process.env.HIKARI_T05_FENCE4_MODELS;
describe.skipIf(!historicalModels)('original Nanchang fence 4 and new wire on its exact evidence', () => {
    it('retains the historical rejection while reproducing separate new-wire block decisions', () => {
        const frozen = samples.nanchangFailure;
        const bytes = readFileSync(join(homedir(), 'Library/Caches/HikariDaily/journal-runtime-verification/T15-20261119/fence-4-audit.json'));
        expect(sha(bytes)).toBe(frozen.auditSha256);
        const row = JSON.parse(bytes.toString()).audit.find((row: {fence: string}) => Number(row.fence) === frozen.fence);
        expect(row.digest).toBe(frozen.auditDigest);
        expect(generationAnalysisDigest(row.job_id, frozen.fence, row.evidence_id, row.payload)).toBe(row.digest);
        const audit = JournalGenerationAuditSchema.parse(row.payload);
        const modelBytes = readFileSync(historicalModels!);
        expect(sha(modelBytes)).toBe('9b5b248af2a4856cb632733bc8d9554c0fe51a359d7b856f77569948fa5dcdb2');
        const models = ModelArtifactSchema.parse(JSON.parse(modelBytes.toString()));
        expect(digest(models)).toBe('b2ccb65110fd54f3586288f4404d0ebe3ee8978c1eb1a505b77b2dbede77a9df');
        expect([models.evidence.id, models.photography.inputHash, models.sunset.input.hash]).toEqual([
            audit.evidenceIdentity.weatherId, audit.evidenceIdentity.photographyInputHash, audit.evidenceIdentity.sunsetInputHash,
        ]);
        const original = ScopedAIAnalysisWireSchema.parse(audit.outputs[0].wire);
        const correction = AnalysisPatchSchema.parse(audit.outputs[1].wire);
        const desired = audit.prompts[1].input as {blocks: {blockId: string; issues: {code: string}[]}[]};
        const knowledge = audit.knowledge;
        const sample = base(models, knowledge, {schemaVersion: 'journal-knowledge-snapshot-v1', coverage: 'available',
            corpusIdentity: digest('frozen historic corpus'), queryDigest: digest('frozen historic queries'), selectionDigest: digest(knowledge),
            retrieverVersion: 'historical-replay-v1', policyVersion: 'journal-window-knowledge-v1', rejections: []});
        const lookup = new Map(Object.entries(audit.supportIndex)
            .filter(([key, ids]) => /^(?:o|w|f|e|k|p)\d+$/u.test(key) && ids.length === 1)
            .map(([key, [id]]) => [id, key]));
        const id = (full: string) => lookup.get(full) ?? full;
        const legacy = draftBlocks('analysis', original, models, id)!;
        inspectAnalysisDraft({models, supportIndex: audit.supportIndex, knowledge} as Parameters<typeof inspectAnalysisDraft>[0],
            legacy, {id, decode: value => decodePromptAliases(value, audit.supportIndex)} as Parameters<typeof inspectAnalysisDraft>[2],
            sample.inputs.catalogs.references, sample.inputs.catalogs.quantities);
        expect(digest(original)).toBe(frozen.draftDigest);
        expect(correction.draftDigest).toBe(frozen.draftDigest);
        expect(desired.blocks.map(block => block.blockId)).toEqual(frozen.requestedPatchKeys);
        expect(correction.patches.filter(patch => !frozen.requestedPatchKeys.includes(patch.blockId)).map(item => item.blockId))
            .toEqual([frozen.unexpectedPatchKey]);
        for (const requested of desired.blocks) {
            expect(legacy.blocks.get(requested.blockId)?.originals).toHaveLength(1);
            expect(requested.issues.length).toBeGreaterThan(0);
        }
        const historicalRepair = legacy.correction()!;
        expect(historicalRepair.failed.map(block => block.id)).toEqual(frozen.requestedPatchKeys);
        const keyed = Object.fromEntries(correction.patches.filter(patch => 'value' in patch).flatMap(patch => {
            if (!('value' in patch) || Array.isArray(patch.value)) return [];
            return [[patch.blockId, Object.fromEntries(Object.entries(patch.value).filter(([key]) => key !== 'id' && key !== 'windowId'))]];
        }));
        expect(historicalRepair.merge({schemaVersion: 'journal-analysis-patch-v2', draftDigest: correction.draftDigest, patches: keyed})).toBeNull();
        expect(audit.failure).toBe('invalid-analysis');
        const returnedBad = correction.patches.filter(patch => patch.kind === 'opportunity' || patch.kind === 'window').filter(patch => {
            const found = legacy.blocks.get(patch.blockId)!;
            const id = [...lookup].find(([, alias]) => alias === found.identity?.value)?.[0];
            const window = models.photography.windows.find(window => window.id === id);
            return 'value' in patch && 'reason' in patch.value && patch.value.reason.some(part => freeQuantityExplanationIssues(part.explanation).length ||
                analysisReasonIssues(part.explanation, models, window?.opportunityId ?? id ?? null, window ? [window.range] : undefined).length);
        });
        expect(returnedBad).toHaveLength(5);

        // Fresh block wires use the canonical evidence and its current aliases.
        // The archived responses above retain their original wire and verdict.
        const contexts = sample.contexts.filter(context => desired.blocks.some(block =>
            block.blockId === `${context.block.kind}:${lookup.get(context.block.objectId)}`));
        expect(contexts).toHaveLength(6);
        const alias = (key: BlockKey) => {
            const spec = sample.manifest.blocks.find(block => block.blockKey === key)!;
            return lookup.get(spec.objectId)!;
        };
        const batch = makeBatchEnvelope(sample.groups, contexts.map(context => context.block.blockKey), alias);
        const wire = Object.fromEntries(batch.slots.map(({grant}, index) => {
            const draft = analysisWire(batch.contexts[index], sample.inputs);
            return [grant.wireKey, index % 2 ? {...draft, reason: [{explanation: '预留十五分钟再移动机位整理主体。', quantities: []}]} : draft];
        }));
        const response = compileBatchDraft(JSON.stringify({...wire, sunset: {physicalLevel: 4}}), batch, sample.inputs);
        expect(response.envelopeIssues).toEqual([{code: 'unexpected-write-key', fieldPath: ['sunset']}]);
        expect(response.receipts.map(receipt => receipt.state)).toEqual([
            'accepted', 'validation-failed', 'accepted', 'validation-failed', 'accepted', 'validation-failed',
        ]);
        const repairs = Object.fromEntries(contexts.map(context => [context.block.blockKey, {
            original: wire[alias(context.block.blockKey)], parentDigest: digest(wire[alias(context.block.blockKey)]),
            issues: [{code: 'historical-failure-replay', fieldPath: ['reason']}],
        }]));
        const replacementGroups = createGroupContexts(sample.manifest, sample.inputs.catalogs, sample.facts, contexts.map(context => context.block.blockKey), {repairs});
        const repair = makeBatchEnvelope(replacementGroups, contexts.map(context => context.block.blockKey), alias);
        expect(compileBatchDraft(JSON.stringify({...wire, sunset: {physicalLevel: 4}}), repair, sample.inputs).receipts
            .every(receipt => receipt.state === 'parse-failed')).toBe(true);
        expect(compileBatchDraft(JSON.stringify(wire), repair, sample.inputs).receipts.map(receipt => receipt.state))
            .toEqual(response.receipts.map(receipt => receipt.state));
    }, 30_000);
});
