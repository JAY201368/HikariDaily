import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { AIAnalysisSchema, ScopedAIAnalysisWireSchema } from '../../src/server/journal/generation/contracts';
import { createJournalGenerator } from '../../src/server/journal/generation/graph';
import { scopedReferenceCatalog, validateScopedReferences } from '../../src/server/journal/generation/reference-scopes';
import { scopedQuantityCatalog } from '../../src/server/journal/generation/scoped-quantities';
import { migrateAnalysisQuantityReferences, quantityDigest } from '../../src/server/journal/generation/quantity-protocol';
import { validateAIAnalysis } from '../../src/server/journal/generation/validation';
import type { StructuredRequest } from '../../src/server/journal/model';
import { generationFixture, outputFor, patchFor, scopedFixtureWire, syntheticKnowledge, syntheticModel, wireFor } from '../fixtures/journal-generation/synthetic';

type References = ReturnType<typeof scopedQuantityCatalog>['prompt'];
const baseline = (request: StructuredRequest<unknown>) => scopedFixtureWire(wireFor(AIAnalysisSchema.parse(outputFor(request))), request.input);
const dependencies = (mock: ReturnType<typeof syntheticModel>) => ({model: mock.model, checkConfig: async () => {}, knowledge: syntheticKnowledge});

describe('scoped analysis references on the normal graph', () => {
    it('accepts a selected window quantity, evidence and knowledge and migrates their proofs', async () => {
        let selectedWindow = '', selectedSupport = '';
        const mock = syntheticModel(request => {
            if (request.purpose !== 'journal-analysis') return outputFor(request);
            const wire = baseline(request);
            const { references } = request.input as {references: References};
            const scope = references.scopes.find(row => {
                const [id, , evidenceSet, keys] = row;
                return wire.tradeoffs.some(item => item.windowId === id) && keys.length && references.evidenceSets[evidenceSet].length;
            });
            expect(scope).toBeDefined();
            const [window, , evidenceSet, keys] = scope!;
            const group = references.scalars.findIndex(([owner]) => owner === window);
            const choice = references.scalars[group][1].findIndex(([field]) => references.fields[field][1] === 'duration');
            const firstSupport = references.evidenceSets[evidenceSet][0];
            selectedSupport = `s${Array.isArray(firstSupport) ? firstSupport[0] : firstSupport}`;
            selectedWindow = window;
            const tradeoff = wire.tradeoffs.find(item => item.windowId === window)!;
            tradeoff.evidenceIds = [selectedSupport];
            tradeoff.knowledgeKeys = [keys[0]];
            tradeoff.reason[0].quantities = [{id: `q${group}.${choice}`, display: {unit: 'min', mode: 'approximate', precision: null, threshold: null}}];
            return wire;
        });
        const result = await createJournalGenerator(dependencies(mock))(generationFixture('scoped-window'));
        expect(result.status).toBe('generated');
        if (result.status !== 'generated') throw new Error(JSON.stringify(result.analysis.analysisChecks));
        const {analysis} = result.candidate;
        const id = analysis.supportIndex[selectedWindow][0], tradeoff = analysis.ai!.tradeoffs.find(item => item.windowId === id)!;
        const proof = analysis.ai!.quantityProtocol!.reasons.find(binding => binding.scope.id === id)!.blocks[0].quantities[0];
        expect(tradeoff.knowledgeKeys).toHaveLength(1);
        expect(tradeoff.evidenceIds).toEqual([selectedSupport]);
        expect(proof.ref).toEqual({kind: 'window', id, path: ['duration']});
        expect(tradeoff.reason).toContain(proof.originalText);
        expect(proof.originalSupport.ranges).toEqual([analysis.models.photography.windows.find(item => item.id === id)!.range]);
        const movedSupport = {...analysis.supportIndex, s9999: analysis.supportIndex[selectedSupport]};
        const migrated = migrateAnalysisQuantityReferences(analysis.ai!, analysis.models, analysis.models, analysis.supportIndex, movedSupport, {
            fact: id => id, evidence: id => id === selectedSupport ? 's9999' : id,
        });
        expect(migrated.tradeoffs.find(item => item.windowId === id)).toMatchObject({evidenceIds: ['s9999'], reason: tradeoff.reason});
        expect(quantityDigest(migrated.quantityProtocol)).toBe(quantityDigest(analysis.ai!.quantityProtocol));
        expect(validateAIAnalysis(migrated, analysis.models, analysis.knowledge, movedSupport)).toEqual([]);

        const tampered = structuredClone(analysis.ai!);
        tampered.sunset.factIds.push(id);
        tampered.sunset.knowledgeKeys = [...tradeoff.knowledgeKeys!];
        tampered.tradeoffs[0].knowledgeKeys = ['unknown-knowledge'];
        expect(validateScopedReferences(tampered, analysis.models, analysis.knowledge, analysis.supportIndex)).toEqual(expect.arrayContaining([
            `sunset-reference:sunset/${id}`, 'sunset-knowledge-scope', 'analysis-knowledge-scope',
        ]));
        const refs = scopedReferenceCatalog(analysis.models, analysis.knowledge, analysis.supportIndex);
        expect(refs.get({kind: 'sunset', id: 'sunset'})?.factIds.has(id)).toBe(false);
    }, 15000);

    it('rejects both a real quantity from a different window and an unknown short ID', async () => {
        const mock = syntheticModel((request, count) => {
            if (count === 2) return patchFor(request, block => {
                const original = ScopedAIAnalysisWireSchema.shape.tradeoffs.element.parse(block.originals[0].value);
                original.reason[0].quantities[0].id = 'q99999.0';
                return original;
            });
            const wire = baseline(request);
            const {references} = request.input as {references: References};
            const first = wire.tradeoffs[0], other = wire.tradeoffs[1];
            const group = references.scalars.findIndex(([owner]) => owner === other.windowId);
            const choice = references.scalars[group][1].findIndex(([field]) => references.fields[field][1] === 'duration');
            expect(choice).toBeGreaterThanOrEqual(0);
            first.reason[0].quantities = [{
                id: `q${group}.${choice}`,
                display: {unit: 'min', mode: 'approximate', precision: null, threshold: null},
            }];
            return wire;
        });
        const result = await createJournalGenerator(dependencies(mock))(generationFixture('scoped-window-reject'));
        expect(result.status).toBe('foundation');
        if (result.status !== 'foundation') throw new Error('EXPECTED_REJECTION');
        expect(result.reason).toBe('invalid-analysis');
        expect(result.analysis.analysisChecks?.issues[0]).toMatch(/^quantity-scope-reference:.*\/reason\[0\]\/quantities\[0\]\/ref$/u);
        expect(result.analysis.prompts[1].correctionIssues).toEqual(result.analysis.analysisChecks?.issues);
        expect(result.analysis.outputs.every(output => output.wire && !output.rendered)).toBe(true);
    }, 15000);

    it('resolves an indexed comparison with its original interval and source values', async () => {
        const input = generationFixture('scoped-comparison');
        const source = input.evidence.series.find(row => row.field === 'visibility')!;
        const other = {...source, id: 'synthetic-alternative-visibility', sourceId: 'synthetic-alternative',
            samples: source.samples.map(sample => ({...sample, value: sample.value === null ? null : sample.value - 1250}))};
        const start = Date.parse(input.evidence.requestedRange.start);
        const mark = (minutes: number) => new Date(start + minutes * 60000).toISOString();
        const range = {start: mark(555), end: mark(585)};
        input.evidence.series.push(other);
        input.evidence.comparisons.push({id: 'native-visibility-comparison', evidenceIds: [source.id, other.id], field: 'visibility',
            pointId: source.pointId, validTime: range.end, validRange: range, difference: 1250,
            independent: true, commonUpstream: [], threshold: null, diverged: null});
        const mock = syntheticModel(request => {
            if (request.purpose !== 'journal-analysis') return outputFor(request);
            const wire = baseline(request);
            const {references} = request.input as {references: References};
            const scope = references.scopes.find(([id, , , , , , , [differences]]) =>
                wire.opportunities.some(item => item.id === id) && references.indices[differences].includes(0))!;
            expect(scope).toBeDefined();
            expect(references.indices[scope[7][1]]).toEqual([]);
            const proposal = wire.opportunities.find(item => item.id === scope[0])!;
            const {summary} = request.input as {summary: {weather: {id: string; definition: string[]}[]}};
            const supports = new Set(summary.weather.filter(({definition}) => definition[2] === 'visibility'
                && [source.sourceId, other.sourceId].includes(definition[0])).map(row => row.id));
            const facts = references.weatherFacts.filter(([, support]) => support && supports.has(support));
            expect(facts).toHaveLength(2);
            proposal.factIds.push(...facts.map(([fact]) => fact!));
            proposal.reason[0].quantities.push({id: 'qx0.0', display: {unit: 'km', mode: 'exact', precision: null, threshold: null}});
            return wire;
        });
        const result = await createJournalGenerator(dependencies(mock))(input);
        expect(result.status).toBe('generated');
        if (result.status !== 'generated') throw new Error(JSON.stringify(result.analysis.analysisChecks));
        const selected = result.candidate.analysis.ai!.quantityProtocol!.reasons
            .flatMap(binding => binding.blocks.flatMap(block => block.quantities))[0];
        expect(selected.originalSupport).toMatchObject({value: 1250, ranges: [range], evidenceIds: [source.id, other.id]});
        expect(selected.assertion).toMatchObject({value: 1.25, unit: 'km', digits: 2, exact: true});
    }, 15000);

    it('uses a strict v3 provider schema and rejects a v2 result at the graph boundary', async () => {
        const mock = syntheticModel();
        const model: typeof mock.model = async request => {
            expect(request.outputSchema as unknown).toBe(ScopedAIAnalysisWireSchema);
            const result = await mock.model(request);
            const old = wireFor(AIAnalysisSchema.parse(outputFor(request as StructuredRequest<unknown>)));
            expect(request.outputSchema.safeParse(old).success).toBe(false);
            return {...result, output: old as typeof result.output};
        };
        const result = await createJournalGenerator({...dependencies(mock), model})(generationFixture('scoped-no-v2'));
        expect(result).toMatchObject({status: 'foundation', reason: 'invalid-analysis'});
        expect(mock.calls.map(request => request.purpose)).toEqual(['journal-analysis']);
    }, 15000);
});
