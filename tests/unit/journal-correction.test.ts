import {describe, expect, it, vi} from 'vitest';
import {z} from 'zod';
vi.mock('server-only', () => ({}));
import {createJournalGenerator} from '../../src/server/journal/generation/graph';
import {AIAnalysisSchema, EditorialSchema, JOURNAL_GENERATION_BUDGET, type ScopedAIAnalysisWire} from '../../src/server/journal/generation/contracts';
import {JOURNAL_EDITORIAL_RESERVE_MS, analyzeJournalEvidence} from '../../src/server/journal/generation/service';
import type {scopedQuantityCatalog} from '../../src/server/journal/generation/scoped-quantities';
import {SiteModelError, type StructuredRequest} from '../../src/server/journal/model';
import {digest} from '../../src/server/journal/store/contracts';
import type {DiagnosticEvent} from '../../src/server/journal/store/diagnostics';
import {generationFixture, outputFor, patchFor, repairInput, scopedFixtureWire, syntheticKnowledge, syntheticModel, wireFor} from '../fixtures/journal-generation/synthetic';

const now = Date.parse('2026-11-16T23:00:00Z');
const deadline = now + JOURNAL_GENERATION_BUDGET.durationMs;
const generator = (mock: ReturnType<typeof syntheticModel>, clock = () => now) =>
    createJournalGenerator({model: mock.model, checkConfig: async () => {}, knowledge: syntheticKnowledge, clock});
const scoped = (request: StructuredRequest<unknown>) =>
    scopedFixtureWire(wireFor(AIAnalysisSchema.parse(outputFor(request))), request.input);
const unsafe = '拍摄实际效果仍以现场为准。';
const goodReason = [{quantities: [], explanation: '沿主体轮廓移动机位，给背景留出空间。'}];
function expectCorrectionSchema(request: StructuredRequest<unknown>, identityField: 'id' | 'windowId', identitySlot: string) {
    const {blocks, draftDigest} = repairInput(request);
    const ids = blocks.map(block => block.blockId);
    const schema = z.toJSONSchema(request.outputSchema);
    expect(schema).toMatchObject({
        type: 'object', required: ['schemaVersion', 'draftDigest', 'patches'], additionalProperties: false,
        properties: {draftDigest: {const: draftDigest}, patches: {type: 'object', required: ids, additionalProperties: false}},
    });
    const patches = schema.properties!.patches as z.core.JSONSchema.JSONSchema;
    expect(Object.keys(patches.properties!)).toEqual(ids);
    const slot = patches.properties![identitySlot] as z.core.JSONSchema.JSONSchema;
    expect(slot.additionalProperties).toBe(false);
    expect(slot.properties).not.toHaveProperty(identityField);
    return digest(schema);
}
type References = ReturnType<typeof scopedQuantityCatalog>['prompt'];
function quantityWithNonintegralValue(request: StructuredRequest<unknown>, wire: ScopedAIAnalysisWire) {
    const {references} = request.input as {references: References};
    const mask = (i: number, n: number) => references.indices[i].some(item => Array.isArray(item) ? n >= item[0] && n <= item[1] : item === n);
    for (const proposal of wire.opportunities) {
        const scope = references.scopes.find(row => row[0] === proposal.id)!;
        for (const [group, maskIndex] of references.scalarSets[scope[4]]) {
            const [owner, choices] = references.scalars[group];
            for (const [index, [field, value, profile]] of choices.entries()) {
                if (maskIndex !== -1 && !mask(maskIndex, index)) continue;
                if (references.fields[field][1] !== 'solarAltitude') continue;
                if (!references.displays[profile].some(([unit, exact, approx]) => unit === 'deg' && !(exact & 1) && (approx & 1))) continue;
                return {proposal, owner, id: `q${group}.${index}`, value, displayProfile: references.displays[profile]};
            }
        }
    }
    throw Error('SYNTHETIC_NONINTEGRAL_ALTITUDE_REQUIRED');
}

describe('localized correction on the normal journal graph', () => {
    it('collects quantity, scope and prose failures before patching the exact draft', async () => {
        let good!: ScopedAIAnalysisWire, original!: ScopedAIAnalysisWire;
        let selected!: ReturnType<typeof quantityWithNonintegralValue>;
        let scopeId = '', badWindow = '', schemaDigest = '';
        const mock = syntheticModel((request, call) => {
            if (call === 1) {
                const draft = scoped(request);
                selected = quantityWithNonintegralValue(request, draft);
                scopeId = `opportunity:${selected.proposal.id}`;
                selected.proposal.factIds.push(selected.owner);
                selected.proposal.reason[0].quantities = [{
                    id: selected.id, display: {unit: 'deg', precision: 0, mode: 'approximate', threshold: null},
                }, {
                    id: selected.id, display: {unit: 'deg', precision: 0, mode: 'approximate', threshold: null},
                }];
                good = structuredClone(draft);
                selected.proposal.reason[0].quantities[0].display.mode = 'exact';
                selected.proposal.reason[0].quantities[1].display.unit = 'km';
                selected.proposal.reason[0].explanation += unsafe;
                const tradeoff = draft.tradeoffs[0];
                badWindow = `window:${tradeoff.windowId}`;
                tradeoff.factIds.push(draft.tradeoffs[1].windowId);
                tradeoff.reason[0].explanation = '地面已湿，降低机位取景。';
                tradeoff.reason[0].quantities.push({
                    id: 'q99999.0', display: {unit: 'min', precision: null, mode: 'approximate', threshold: null},
                });
                original = draft;
                return draft;
            }
            if (call === 2) {
                const repair = repairInput(request);
                expect(repair.draftDigest).toBe(digest(original));
                expect(repair.blocks.map(block => block.blockId)).toEqual([scopeId, badWindow]);
                schemaDigest = expectCorrectionSchema(request, 'id', scopeId);
                expectCorrectionSchema(request, 'windowId', badWindow);
                expect(repair.blocks[0].issues).toEqual(expect.arrayContaining([
                    {code: 'quantity-display-precision', field: ['reason', 0, 'quantities', 0, 'display'], received: selected.proposal.reason[0].quantities[0]},
                    expect.objectContaining({code: 'quantity-unit', field: ['reason', 0, 'quantities', 1, 'display']}),
                    expect.objectContaining({code: 'defensive-disclaimer', field: ['reason', 0, 'explanation'],
                        detail: {offendingSentences: [unsafe]}}),
                ]));
                expect(repair.blocks[1].issues.map(issue => issue.code)).toEqual(expect.arrayContaining([
                    'tradeoff-fact-reference', 'analysis-unobserved-surface', 'quantity-scope-reference',
                ]));
                expect(repair.source).toMatchObject({projections: expect.arrayContaining([
                    expect.objectContaining({blockId: scopeId, quantities: expect.arrayContaining([
                        expect.objectContaining({id: selected.id, value: selected.value, displays: selected.displayProfile, factId: selected.owner}),
                    ])}),
                ])});
                expect(request.input).not.toHaveProperty('summary');
                return patchFor(request, ({blockId}) => blockId === scopeId
                    ? good.opportunities.find(item => `opportunity:${item.id}` === blockId)
                    : good.tradeoffs.find(item => `window:${item.windowId}` === blockId));
            }
        });
        const result = await generator(mock)(generationFixture('multi-local-correction'));
        expect(result.status, result.status === 'foundation' ? JSON.stringify(result.analysis.analysisChecks) : '').toBe('generated');
        if (result.status !== 'generated') return;
        const {analysis} = result.candidate;
        expect(analysis.attempts.map(attempt => attempt.phase)).toEqual(['analysis', 'analysis-correction', 'editorial']);
        expect(analysis.analysisChecks?.passed && analysis.checks.passed).toBe(true);
        expect(analysis.outputs[0].wire).toEqual(original);
        expect(analysis.outputs[1].appliedPatch).toEqual({
            draftDigest: digest(original), mergedDigest: digest(good), blockIds: [scopeId, badWindow],
        });
        expect(analysis.outputs[1].rendered).toEqual(analysis.ai);
        expect(analysis.prompts[1].correctionSchemaDigest).toBe(schemaDigest);
        expect(analysis.outputs[1].wire).toMatchObject({schemaVersion: 'journal-analysis-patch-v2',
            patches: {[scopeId]: {reason: expect.any(Array)}, [badWindow]: {reason: expect.any(Array)}}});
        expect(analysis.prompts[1].serializedBytes).toBeLessThan(analysis.prompts[0].serializedBytes);
    });

    it.each(['wrong digest', 'unknown', 'omit', 'good block', 'wrong inner ID', 'unsafe prose'] as const)(
        'rejects %s even when the other replacement is valid', async variant => {
            let other = '';
            const mock = syntheticModel((request, call) => {
                if (call === 1) {
                    const draft = scoped(request);
                    for (const proposal of draft.opportunities.slice(0, 2)) proposal.reason[0].explanation = unsafe;
                    other = draft.opportunities[2].id;
                    return draft;
                }
                const patch = patchFor(request, block => ({
                    ...block.originals[0].value as object,
                    reason: variant === 'unsafe prose' ? [{quantities: [], explanation: '<b>伪造的模型文案。</b>'}] : goodReason,
                }));
                const slot = Object.keys(patch.patches)[1], value = patch.patches[slot];
                switch (variant) {
                    case 'wrong digest': patch.draftDigest = '0'.repeat(64); break;
                    case 'unknown': patch.patches['opportunity:unknown'] = value; break;
                    case 'omit': delete patch.patches[slot]; break;
                    case 'good block': patch.patches[`opportunity:${other}`] = value; break;
                    case 'wrong inner ID': patch.patches[slot] = {...value as object, id: other}; break;
                }
                expect(request.outputSchema.safeParse(patch).success).toBe(variant === 'unsafe prose');
                return patch;
            });
            const result = await generator(mock)(generationFixture());
            expect(result).toMatchObject({status: 'foundation', reason: 'invalid-analysis', candidate: null});
            if (result.status !== 'foundation') return;
            expect(mock.calls).toHaveLength(2);
            const audit = result.analysis;
            if (variant === 'unsafe prose') {
                expect(audit.outputs[1].appliedPatch).toBeDefined();
                expect(audit.analysisChecks?.issues).toContain('unsafe-text');
            } else {
                expect(audit.outputs[1].appliedPatch).toBeUndefined();
                    expect(audit.outputs[1].invalidWire).toMatchObject({schemaVersion: 'journal-analysis-patch-v2'});
                expect(audit.analysisChecks?.issues).toEqual(['invalid-analysis-patch']);
            }
        },
    );

    it('repairs identifiable invalid fields, missing blocks, duplicates and unexpected slots', async () => {
        let good!: ScopedAIAnalysisWire;
        let known = '', missing = '';
        const mock = syntheticModel((request, call) => {
            if (call === 1) {
                good = scoped(request);
                const draft = structuredClone(good);
                const invalid = draft.opportunities[0];
                known = `opportunity:${invalid.id}`;
                Object.assign(invalid, {physicalLevel: 'unknown'});
                invalid.reason[0].explanation = unsafe;
                draft.opportunities.push(structuredClone(invalid), {...invalid, id: 'bad-id'});
                missing = `window:${draft.tradeoffs.pop()!.windowId}`;
                return draft;
            }
            if (call === 2) {
                const {blocks} = repairInput(request);
                expect(blocks.map(({kind}) => kind)).toEqual(['opportunity', 'discard', 'window']);
                expect(blocks.find(block => block.blockId === known)?.issues.map(item => item.code))
                    .toEqual(expect.arrayContaining(['invalid-field', 'duplicated-block', 'defensive-disclaimer']));
                expect(blocks.find(block => block.blockId === missing)?.issues).toEqual([{code: 'missing-block', field: [], received: null}]);
                return patchFor(request, block => block.blockId === known ? good.opportunities[0] : good.tradeoffs.at(-1));
            }
        });
        const result = await generator(mock)(generationFixture());
        expect(result.status).toBe('generated');
        if (result.status !== 'generated') return;
        const {analysis} = result.candidate;
        expect(analysis.attempts[0]).toMatchObject({outcome: 'failed', code: 'SITE_MODEL_INVALID_OUTPUT'});
        expect(analysis.outputs[0].invalidWire).toBeDefined();
        expect(analysis.outputs[1].appliedPatch).toMatchObject({draftDigest: digest(analysis.outputs[0].invalidWire), mergedDigest: digest(good)});
    });

    it.each(['opportunities', 'tradeoffs'] as const)('repairs omitted %s while retaining other original blocks', async field => {
        let good!: ScopedAIAnalysisWire;
        const expected = () => field === 'opportunities'
            ? good.opportunities.map(value => [`opportunity:${value.id}`, value] as const)
            : good.tradeoffs.map(value => [`window:${value.windowId}`, value] as const);
        const mock = syntheticModel((request, call) => {
            if (call === 1) {
                good = scoped(request);
                const draft: Partial<ScopedAIAnalysisWire> = {...good};
                delete draft[field];
                return draft;
            }
            if (call === 2) {
                const replacements = new Map<string, unknown>(expected());
                const {blocks} = repairInput(request);
                expect(blocks.map(block => block.blockId)).toEqual([...replacements.keys()]);
                expect(blocks.every(block => !block.originals.length && block.issues.length === 1 && block.issues[0].code === 'missing-block')).toBe(true);
                return patchFor(request, block => replacements.get(block.blockId));
            }
        });
        const result = await generator(mock)(generationFixture());
        expect(result.status).toBe('generated');
        if (result.status === 'generated')
            expect(result.candidate.analysis.outputs[1].appliedPatch?.mergedDigest).toBe(digest(good));
    });

    it.each(['nonarray', 'empty'] as const)('does not guess block locations for an %s analysis envelope', async shape => {
        const mock = syntheticModel(request => {
            const draft = scoped(request);
            return shape === 'nonarray' ? {...draft, opportunities: {}} : {
                schemaVersion: draft.schemaVersion, preferredWindowIds: draft.preferredWindowIds, sunset: {},
            };
        });
        const result = await generator(mock)(generationFixture());
        expect(result).toMatchObject({status: 'foundation', reason: 'invalid-analysis', candidate: null});
        expect(mock.calls).toHaveLength(1);
    });

    it('patches only a failed editorial section and keeps the unaffected copy', async () => {
        let good!: ReturnType<typeof EditorialSchema.parse>;
        let schemaDigest = '';
        const mock = syntheticModel((request, call) => {
            if (call === 2) {
                good = EditorialSchema.parse(outputFor(request));
                const bad = structuredClone(good);
                bad.sections[0].short = unsafe;
                bad.sections[0].full = '今晚夕阳照亮街面，先降低机位。';
                return bad;
            }
            if (call === 3) {
                const {blocks} = repairInput(request);
                expect(blocks.map(block => block.blockId)).toEqual(['section:headline']);
                expect(blocks[0].issues.map(issue => issue.field)).toEqual(expect.arrayContaining([['short'], ['full']]));
                schemaDigest = expectCorrectionSchema(request, 'id', 'section:headline');
                const patch = patchFor(request, () => good.sections[0]);
                const headline = patch.patches['section:headline'] as object;
                for (const bad of [
                    {...patch, draftDigest: '0'.repeat(64)},
                    {...patch, patches: {}},
                    {...patch, patches: {...patch.patches, 'section:other': headline}},
                    {...patch, patches: {'section:headline': {...headline, id: 'other'}}},
                ]) expect(request.outputSchema.safeParse(bad).success).toBe(false);
                return patch;
            }
        });
        const result = await generator(mock)(generationFixture());
        expect(result.status).toBe('generated');
        if (result.status !== 'generated') return;
        expect(result.candidate.analysis.prompts[2].correctionSchemaDigest).toBe(schemaDigest);
        expect(result.candidate.analysis.outputs[2].wire).toMatchObject({schemaVersion: 'journal-editorial-patch-v2',
            patches: {'section:headline': {short: good.sections[0].short, full: good.sections[0].full, knowledgeKeys: []}}});
        expect(result.candidate.analysis.outputs[2].appliedPatch?.mergedDigest).toBe(digest(good));
        expect(result.candidate.analysis.checks.passed).toBe(true);
        expect(result.candidate.body.headline.short).toBe(good.sections[0].short);
    });

    it('keeps the usable manual section when its text was duplicated in a failing block', async () => {
        let correct!: ReturnType<typeof EditorialSchema.parse>;
        const mock = syntheticModel((request, call) => {
            if (call === 2) {
                correct = EditorialSchema.parse(outputFor(request));
                const draft = structuredClone(correct);
                const light = draft.sections.find(section => section.id === 'portrait:light')!;
                light.short = unsafe;
                light.full = draft.sections.find(section => section.id === 'portrait:composition')!.full;
                return draft;
            }
            if (call === 3) {
                const {blocks} = repairInput(request);
                expect(blocks.map(block => block.blockId)).toEqual(['section:portrait:light']);
                expect(blocks[0].issues).toContainEqual(expect.objectContaining({code: 'duplicated-manual', field: ['full'],
                    detail: {matchesBlock: 'section:portrait:composition'}}));
                return patchFor(request, () => correct.sections.find(section => section.id === 'portrait:light'));
            }
        });
        const result = await generator(mock)(generationFixture());
        expect(result.status).toBe('generated');
        if (result.status === 'generated')
            expect(result.candidate.analysis.outputs[2].appliedPatch?.mergedDigest).toBe(digest(correct));
    });

    it.each(['analysis', 'editorial'] as const)('stops on wholly unparseable %s and keeps usage', async stage => {
        const events: DiagnosticEvent[] = [];
        const mock = syntheticModel(request => {
            if (request.purpose !== `journal-${stage}`) return;
            throw new SiteModelError('SITE_MODEL_INVALID_OUTPUT', undefined, {
                configVersion: request.configVersion, purpose: request.purpose, requestId: request.requestId,
                promptVersion: request.promptVersion, requested: {provider: 'codex-subscription', model: 'synthetic', effort: 'max'},
                observed: {model: null, effort: null}, runtimeVersion: null, durationMs: 123, isolation: null,
                finishedAt: new Date(now).toISOString(), usage: {inputTokens: 34, cachedInputTokens: null, outputTokens: 21, totalTokens: 55},
            });
        });
        const result = await generator(mock)({...generationFixture(), recordDiagnostic: async event => {events.push(event);}});
        expect(result).toMatchObject({status: 'foundation', reason: `invalid-${stage}`, candidate: null});
        expect(events.some(event => event.step === 'correction-started')).toBe(false);
        expect(events).toContainEqual(expect.objectContaining({step: 'call-failed', phase: stage, durationMs: 123, usage: {inputTokens: 34, outputTokens: 21, totalTokens: 55}}));
        expect(mock.calls).toHaveLength(stage === 'analysis' ? 1 : 2);
    });

    it('lets analysis use the provider cap and reserves measured time for editing', async () => {
        let clock = now;
        const cap = 600000;
        const effective: number[] = [];
        const mock = syntheticModel(async (request, call) => {
            const end = Math.min(request.deadline!, clock + cap);
            effective.push(end);
            await request.onCallBudget?.({provider: 'codex-subscription', deadline: end});
            clock += [598770, 510000, 184956][call - 1];
            if (call === 1) {
                const draft = scoped(request);
                draft.sunset.reason[0].explanation = unsafe;
                return draft;
            }
            if (call === 2) return patchFor(request, block => ({...block.originals[0].value as object, reason: goodReason}));
        });
        const result = await generator(mock, () => clock)({...generationFixture(), deadline: deadline + 100000});
        expect(result.status).toBe('generated');
        if (result.status !== 'generated') return;
        expect(effective).toEqual([now + cap, now + 598770 + cap, now + 598770 + 510000 + cap]);
        const phases = result.candidate.analysis.prompts;
        expect(phases.map(prompt => Date.parse(prompt.phaseDeadline!))).toEqual([
            deadline - JOURNAL_EDITORIAL_RESERVE_MS, deadline - JOURNAL_EDITORIAL_RESERVE_MS, deadline,
        ]);
        expect(phases.map(prompt => Date.parse(prompt.providerDeadline!))).toEqual(effective);
    });

    it('ends before dispatch when remaining time cannot cover the editor reserve and rejects late returns', async () => {
        const tight = syntheticModel();
        const preflight = await generator(tight)({...generationFixture(), deadline: now + JOURNAL_EDITORIAL_RESERVE_MS});
        expect(preflight).toMatchObject({status: 'foundation', reason: 'deadline-exceeded', candidate: null});
        expect(tight.calls).toHaveLength(0);
        let clock = now;
        const late = syntheticModel(request => {clock = request.deadline!;});
        const result = await generator(late, () => clock)(generationFixture());
        expect(result).toMatchObject({status: 'foundation', reason: 'deadline-exceeded', candidate: null});
        expect(late.calls).toHaveLength(1);
        const analyze = syntheticModel();
        await expect(analyzeJournalEvidence({...generationFixture(), deadline: now + JOURNAL_EDITORIAL_RESERVE_MS},
            {model: analyze.model, knowledge: syntheticKnowledge, checkConfig: async () => {}, clock: () => now})).resolves.toMatchObject({calls: 1});
        expect(analyze.calls[0].deadline).toBe(now + JOURNAL_EDITORIAL_RESERVE_MS);
    });

    it('shortens a correction to the time remaining before the editor reserve', async () => {
        let clock = now;
        const total = now + 900000;
        const mock = syntheticModel(async (request, call) => {
            const deadline = Math.min(request.deadline!, clock + 600000);
            await request.onCallBudget?.({provider: 'codex-subscription', deadline});
            if (call === 1) {
                clock += 598770;
                const draft = scoped(request);
                draft.sunset.reason[0].explanation = unsafe;
                return draft;
            }
            clock = deadline;
            throw new SiteModelError('SITE_MODEL_TIMEOUT');
        });
        const result = await generator(mock, () => clock)({...generationFixture(), deadline: total});
        expect(result).toMatchObject({status: 'foundation', reason: 'deadline-exceeded', candidate: null});
        if (result.status !== 'foundation') return;
        expect(result.analysis.prompts.map(prompt => Date.parse(prompt.providerDeadline!))).toEqual([
            now + 600000, total - JOURNAL_EDITORIAL_RESERVE_MS,
        ]);
        expect(result.analysis.attempts[1]).toMatchObject({phase: 'analysis-correction', code: 'SITE_MODEL_TIMEOUT'});
        expect(mock.calls).toHaveLength(2);
    });
});
