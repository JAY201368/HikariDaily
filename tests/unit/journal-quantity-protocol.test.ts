import { beforeAll, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { AIAnalysisSchema, AIAnalysisWireSchema, ScopedAIAnalysisWireSchema, GenerationOutputSchema, JournalAnalysisSchema, type AIAnalysisWire, type ModelArtifact } from '../../src/server/journal/generation/contracts';
import { compileAnalysisQuantities, freeQuantityExplanationIssues, migrateAnalysisQuantityReferences, quantityDigest, validateAnalysisQuantities, QUANTITY_INPUT_CONTRACT } from '../../src/server/journal/generation/quantity-protocol';
import { prepareJournalModels } from '../../src/server/journal/generation/service';
import { validateAIAnalysis } from '../../src/server/journal/generation/validation';
import { summarizeModels } from '../../src/server/journal/generation/evidence';
import { generationFixture, outputFor, wireFor, patchFor, syntheticModel, syntheticKnowledge } from '../fixtures/journal-generation/synthetic';
import { createJournalGenerator } from '../../src/server/journal/generation/graph';
import { QuantityUnitError, type QuantityRequest } from '../../src/server/journal/generation/quantity-contracts';
import { allCopies, renderJournalCopy } from '../../src/content/journal';
import { componentQuantities, convertedQuantity, quantityUnitOptions, quantityUnitCatalog } from '../../src/server/journal/generation/quantities';
import { readingRange } from '../../src/domain/photography/evidence-sampling';
let models: ModelArtifact;
let support: ReturnType<typeof summarizeModels>['supportIndex'];
const explanation = '远景边界与前景枝线错开，保留主体轮廓与层次。';

function baseWire() {
    return wireFor(AIAnalysisSchema.parse(outputFor({
        purpose: 'journal-analysis',
        input: {
            opportunities: models.photography.opportunities,
            windows: models.photography.windows
        }
    } as Parameters<typeof outputFor>[0])));
}

function componentWire(field = 'visibility', display: QuantityRequest['display'] = {
    unit: 'km',
    precision: 1,
    mode: 'approximate',
    threshold: null
}) {
    const wire = baseWire();
    if (['directFraction', 'lowCloud'].includes(field)) {
        const selected = wire.opportunities.find(proposal => models.photography.components.some(c => componentQuantities(models, c).some(q => q.field === field) && models.photography.windows.some(w => w.opportunityId === proposal.id && Date.parse(c.range.start) < Date.parse(w.range.end) && Date.parse(c.range.end) > Date.parse(w.range.start))))!;
        wire.opportunities = [selected, ...wire.opportunities.filter(p => p !== selected)];
    }
    const proposal = wire.opportunities[0];
    const ranges = models.photography.windows.filter(w => w.opportunityId === proposal.id).map(w => w.range);
    const index = models.photography.components.findIndex(c => ranges.some(r => Date.parse(c.range.start) < Date.parse(r.end) && Date.parse(c.range.end) > Date.parse(r.start)));
    const fact = `light:${index}`;
    proposal.factIds.push(fact);
    proposal.reason = [
        {
            quantities: [
                {
                    ref: {
                        kind: 'component',
                        id: fact,
                        path: [field]
                    },
                    display
                }
            ],
            explanation
        }
    ];
    return wire;
}
const compile = (wire: AIAnalysisWire, current = models) => compileAnalysisQuantities(AIAnalysisWireSchema.parse(wire), current, summarizeModels(current).supportIndex);
beforeAll(() => {
    models = prepareJournalModels(generationFixture('quantity-protocol'));
    support = summarizeModels(models).supportIndex;
});
describe('typed quantity schema and immutable reason projection', () => {
    it('accepts only v2 wire and excludes program proof metadata', () => {
        const wire = baseWire();
        expect(AIAnalysisWireSchema.safeParse(wire).success).toBe(true);
        expect(AIAnalysisWireSchema.safeParse({
            ...wire,
            schemaVersion: 'journal-ai-analysis-v1'
        }).success).toBe(false);
        expect(AIAnalysisWireSchema.safeParse({
            ...wire,
            quantityProtocol: {
                version: 'journal-quantity-protocol-v1',
                reasons: []
            }
        }).success).toBe(false);
        for (const reason of [[], Array.from({ length: 3 }, () => wire.opportunities[0].reason[0]), [
                {
                    quantities: [],
                    explanation: '短句'
                }
            ], [
                {
                    quantities: [],
                    explanation: '字'.repeat(121)
                }
            ]])
            expect(AIAnalysisWireSchema.safeParse({
                ...wire,
                opportunities: [
                    {
                        ...wire.opportunities[0],
                        reason
                    }
                ]
            }).success).toBe(false);
        const request = componentWire().opportunities[0].reason[0].quantities[0];
        expect(AIAnalysisWireSchema.safeParse({
            ...wire,
            opportunities: [
                {
                    ...wire.opportunities[0],
                    reason: [
                        {
                            quantities: Array(4).fill(request),
                            explanation
                        }
                    ]
                }
            ]
        }).success).toBe(false);
    });
    it('renders full typed facts, keeps causes and passes normal semantic checks', () => {
        const ai = compile(componentWire());
        expect(ai.opportunities[0].reason).toContain('能见度约25公里。');
        expect(ai.opportunities[0].reason).toContain(explanation);
        expect(validateAIAnalysis(ai, models, [], support)).toEqual([]);
        expect(AIAnalysisSchema.parse(ai)).toEqual(ai);
        const legacy = {...ai};
        delete legacy.quantityProtocol;
        expect(Object.hasOwn(AIAnalysisSchema.parse(legacy), 'quantityProtocol')).toBe(false);
    });
    it('retains raw, decoded and rendered output digest meanings', async () => {
        const mock = syntheticModel(request => {
            if (request.purpose !== 'journal-analysis')
                return outputFor(request);
            const wire = wireFor(AIAnalysisSchema.parse(outputFor(request)));
            const first = wire.opportunities[0];
            const index = Number(componentWire().opportunities[0].reason[0].quantities[0].ref.id.split(':')[1]);
            first.factIds.push(`light:${index}`);
            first.reason = [
                {
                    explanation,
                    quantities: [
                        {
                            ref: {
                                kind: 'component',
                                id: `light:${index}`,
                                path: ['visibility']
                            },
                            display: {
                                unit: 'km',
                                precision: 1,
                                mode: 'approximate',
                                threshold: null
                            }
                        }
                    ]
                }
            ];
            return wire;
        });
        const result = await createJournalGenerator({
            model: mock.model,
            checkConfig: async () => { },
            knowledge: syntheticKnowledge
        })(generationFixture('quantity-output-roundtrip'));
        expect(result.status).toBe('generated');
        if (result.status !== 'generated')
            return;
        const analysis = result.candidate.analysis, output = analysis.outputs[0];
        expect(output.wire && 'schemaVersion' in output.wire ? output.wire.schemaVersion : null).toBe('journal-ai-analysis-v3');
        expect(output.digest).toBe(quantityDigest(output.wire));
        expect(output.decodedDigest).toBe(quantityDigest(output.output));
        expect(output.renderedDigest).toBe(quantityDigest(analysis.ai));
        expect(output.rendered).toEqual(analysis.ai);
        expect(JournalAnalysisSchema.parse(analysis)).toEqual(analysis);
        const old = {
            purpose: 'journal-analysis',
            output: analysis.ai,
            digest: output.digest
        };
        expect(GenerationOutputSchema.parse(old)).toEqual(old);
        expect(analysis.ai!.quantityProtocol!.reasons).toHaveLength(analysis.ai!.opportunities.length + analysis.ai!.tradeoffs.length + 1);
        const full = allCopies(result.candidate.body).map(copy => renderJournalCopy(result.candidate.body, copy, 'full')).join('\n');
        expect(full).toContain('能见度约25公里。');
        expect(full).toContain(explanation);
    });
    it.each(['reason', 'assertion', 'snapshot', 'rendered', 'missing-binding'])('rejects tampered %s', part => {
        const ai = compile(componentWire()), binding = ai.quantityProtocol!.reasons[0], quantity = binding.blocks[0].quantities[0];
        if (part === 'reason')
            ai.opportunities[0].reason += '增加虚构结论。';
        if (part === 'assertion')
            quantity.assertion.value = 100;
        if (part === 'snapshot')
            quantity.originalSupport.value = 100;
        if (part === 'rendered')
            quantity.originalText = '能见度100公里。';
        if (part === 'missing-binding')
            ai.quantityProtocol!.reasons.shift();
        expect(validateAnalysisQuantities(ai, models, support).length).toBeGreaterThan(0);
    });
    it('keeps suppressed unsafe wire out of rendered audit metadata', async () => {
        const mock = syntheticModel(request => {
            const wire = wireFor(AIAnalysisSchema.parse(outputFor(request)));
            wire.opportunities[0].reason[0].explanation = 'Bearer synthetic-private-value';
            return wire;
        });
        const result = await createJournalGenerator({
            model: mock.model,
            checkConfig: async () => { },
            knowledge: syntheticKnowledge
        })(generationFixture('unsafe-quantity-audit'));
        expect(result.status).toBe('foundation');
        if (result.status !== 'foundation')
            return;
        expect(result.analysis.calls).toBe(1);
        expect(result.analysis.outputs).toHaveLength(1);
        for (const output of result.analysis.outputs) {
            expect(output.output).toBeNull();
            expect(output.rendered).toBeUndefined();
            expect(output.wire).toBeUndefined();
        }
        expect(JSON.stringify(result)).not.toContain('synthetic-private-value');
    });
});
describe('typed units, fields, temporal scope and claims', () => {
    it.each([
        ['km', 1, 'exact', null, true], ['m', 0, 'exact', null, true], ['km', 0, 'approximate', null, true],
        ['km', 1, 'lt', 26, true], ['km', 1, 'lt', 25, false], ['km', 1, 'lte', 25, true],
        ['km', 1, 'gt', 24, true], ['km', 1, 'gte', 25, true], ['min', 1, 'exact', null, false],
        ['km', 1, 'approximate', 25, false], ['km', 1, 'lt', null, false],
        ['km', 0, 'lte', 25.5, false],
    ] as const)('validates %s %i %s %s', (unit, precision, mode, threshold, valid) => {
        const action = () => compile(componentWire('visibility', {
            unit,
            precision,
            mode,
            threshold
        }));
        if (valid)
            expect(validateAnalysisQuantities(action(), models, support)).toEqual([]);
        else
            expect(action).toThrow(/quantity-/);
    });
    it('types solar altitude separately from sunset sky elevation', () => {
        const wire = componentWire('solarAltitude', {
            unit: 'deg',
            precision: 0,
            mode: 'approximate',
            threshold: null
        });
        const ai = compile(wire);
        expect(ai.opportunities[0].reason).toContain('太阳高度约');
        expect(validateAnalysisQuantities(ai, models, support)).toEqual([]);
        wire.opportunities[0].reason[0].quantities[0].ref.path = ['elevation'];
        expect(() => compile(wire)).toThrow('quantity-path');
    });
    it('requires exact values to fit the requested display precision', () => {
        const current = structuredClone(models);
        for (const series of current.evidence.series.filter(s => s.field === 'visibility'))
            for (const sample of series.samples)
                sample.value = 25001;
        expect(() => compile(componentWire('visibility', {
            unit: 'km',
            precision: 0,
            mode: 'exact',
            threshold: null
        }), current)).toThrow('quantity-display-precision');
        expect(compile(componentWire('visibility', {
            unit: 'km',
            precision: 3,
            mode: 'exact',
            threshold: null
        }), current).opportunities[0].reason).toContain('25.001公里');
    });
    it('keeps direct fraction paired and preserves rounded-only low cloud precision', () => {
        const ai = compile(componentWire('directFraction', {
            unit: '%',
            precision: 0,
            mode: 'approximate',
            threshold: null
        }));
        expect(ai.quantityProtocol!.reasons[0].blocks[0].quantities[0].originalSupport.value).toBe(80);
        expect(ai.opportunities[0].reason).toContain('水平直射占直散射合量约80%');
        expect(() => compile(componentWire('lowCloud', {
            unit: '%',
            precision: 0,
            mode: 'exact',
            threshold: null
        }))).toThrow('quantity-unsupported-assertion');
    });
    it('keeps active duration and area-time independent', () => {
        const current = structuredClone(models);
        current.sunset.overall.activeMinutes = 80;
        current.sunset.overall.colouredAreaMinutes = 69.88326076821345;
        const wire = baseWire();
        wire.sunset.reason = [
            {
                explanation,
                quantities: [
                    {
                        ref: {
                            kind: 'sunset',
                            id: 'sunset',
                            path: ['overall', 'colouredAreaMinutes']
                        },
                        display: {
                            unit: 'sky-fraction*min',
                            precision: 0,
                            mode: 'approximate',
                            threshold: null
                        }
                    }
                ]
            }
        ];
        const ai = compile(wire, current);
        expect(ai.sunset.reason).toContain('约70天空比例·分钟');
        expect(validateAnalysisQuantities(ai, current, summarizeModels(current).supportIndex)).toEqual([]);
        wire.sunset.reason[0].quantities[0].display.unit = 'min';
        expect(() => compile(wire, current)).toThrow('quantity-unit');
        wire.sunset.reason[0].quantities[0] = {
            ref: {
                kind: 'sunset',
                id: 'sunset',
                path: ['overall', 'activeMinutes']
            },
            display: {
                unit: 'min',
                precision: 0,
                mode: 'lte',
                threshold: 70
            }
        };
        expect(() => compile(wire, current)).toThrow('quantity-unsupported-assertion');
    });
    it('rejects nonexistent fields, missing citations and wrong components', () => {
        const missing = componentWire();
        missing.opportunities[0].factIds = missing.opportunities[0].factIds.filter(id => !id.startsWith('light:'));
        expect(() => compile(missing)).toThrow('quantity-fact-reference');
        const wrong = componentWire();
        wrong.opportunities[0].reason[0].quantities[0].ref.id = 'light:999';
        wrong.opportunities[0].factIds.push('light:999');
        expect(() => compile(wrong)).toThrow('quantity-path');
        const unknown = componentWire('unknown');
        expect(() => compile(unknown)).toThrow('quantity-path');
    });
    it('uses the exact summary weather sample order and checks raw sample scope', () => {
        const wire = baseWire(), proposal = wire.opportunities[0];
        const window = models.photography.windows.find(w => w.opportunityId === proposal.id)!;
        const series = models.evidence.series.find(s => s.field === 'visibility')!;
        const summary = summarizeModels(models), row = summary.input.weather.find(r => summary.supportIndex[r.id].includes(series.id))!;
        const index = summary.input.timeVectors[row.timeVector!].findIndex(time => {
            const [validTime] = summary.input.timeIndex[time] as [
                string,
                unknown
            ];
            const sample = series.samples.find(s => s.validTime === validTime)!;
            const range = readingRange(series, sample)!;
            return Date.parse(range.start) <= Date.parse(window.range.start) && Date.parse(range.end) > Date.parse(window.range.start);
        });
        proposal.factIds.push(`weather:${series.id}`);
        proposal.reason = [
            {
                explanation,
                quantities: [
                    {
                        ref: {
                            kind: 'weather',
                            id: row.id,
                            path: [index, 'value']
                        },
                        display: {
                            unit: 'km',
                            precision: 1,
                            mode: 'exact',
                            threshold: null
                        }
                    }
                ]
            }
        ];
        const ai = compile(wire);
        expect(validateAIAnalysis(ai, models, [], summary.supportIndex)).toEqual([]);
        const quantity = ai.quantityProtocol!.reasons[0].blocks[0].quantities[0];
        expect(quantity.originalSupportDigest).toBe(quantityDigest(quantity.originalSupport));
        proposal.reason[0].quantities[0].ref.path = [999, 'value'];
        expect(() => compile(wire)).toThrow('quantity-path');
    });
    it('retains full text or rejects the frozen rendered length limit', () => {
        const wire = baseWire(), window = models.photography.windows[0], tradeoff = wire.tradeoffs.find(t => t.windowId === window.id)!;
        const quantity: QuantityRequest = {
            ref: {
                kind: 'window',
                id: window.id,
                path: ['duration']
            },
            display: {
                unit: 'min',
                precision: 6,
                mode: 'approximate',
                threshold: null
            }
        };
        tradeoff.reason = Array.from({ length: 2 }, () => ({
            quantities: Array(3).fill(quantity),
            explanation: '整理主体和背景。'.repeat(15)
        }));
        expect(AIAnalysisWireSchema.safeParse(wire).success).toBe(true);
        expect(() => compile(wire)).toThrow('quantity-reason-length');
    });
    it.each(['能见度约25公里', '太阳高度约七度', '剩余半小时', '百分之八十直射', '整体为三级', '窗口不足两分钟', '再等一刻钟', '反差翻倍'])('rejects free quantity %s', value => {
        expect(freeQuantityExplanationIssues(value)).toEqual(['analysis-free-quantity']);
    });
    it.each(['补一张细节，分开画面两侧的枝线。', '统一主体与背景色调，一起观察轮廓。', '进一步压低机位，分开主体与背景。'])('preserves declared photography action counts %s', value => {
        expect(freeQuantityExplanationIssues(value)).toEqual([]);
    });
    it('exposes the same exhaustive literal rule used for explanations', () => {
        const policy = QUANTITY_INPUT_CONTRACT.proseLiteralPolicy;
        for (const phrase of policy.removeExactPhrases)
            expect(freeQuantityExplanationIssues(phrase)).toEqual([]);
        for (const value of ['半透明材质', '单一主体', '千变万化']) {
            const remaining = value.normalize('NFKC').replace(new RegExp(policy.removeExactPhrases.join('|'), 'gu'), '');
            expect(new RegExp(policy.rejectRemainingPattern, 'u').test(remaining)).toBe(true);
            expect(freeQuantityExplanationIssues(value)).toEqual(['analysis-free-quantity']);
        }
    });
    it('keeps existing risk, unknown, surface and copy checks on explanations', () => {
        for (const explanation of ['路面已经湿润，低机位收进清晰倒影。', '拍摄效果以现场为准，准备完整构图。']) {
            const wire = baseWire();
            wire.opportunities[0].reason[0].explanation = explanation;
            expect(validateAIAnalysis(compile(wire), models, [], support).length).toBeGreaterThan(0);
        }
    });
});
describe('quantity applicability preserves original statements', () => {
    const identityMap = {
        fact: (id: string) => id,
        evidence: (id: string) => id
    };
    it('retains an original rounded value while its bound remains true', () => {
        const ai = compile(componentWire('visibility', {
            unit: 'km',
            precision: 1,
            mode: 'lt',
            threshold: 30
        })), current = structuredClone(models);
        for (const series of current.evidence.series.filter(s => s.field === 'visibility'))
            for (const sample of series.samples)
                sample.value = 26000;
        // Regenerate deterministic facts with the same original complete inputs.
        const input = {
            ...generationFixture('quantity-protocol'),
            evidence: current.evidence
        };
        const refreshed = prepareJournalModels(input), nextSupport = summarizeModels(refreshed).supportIndex;
        const migrated = migrateAnalysisQuantityReferences(ai, models, refreshed, support, nextSupport, identityMap);
        expect(migrated.opportunities[0].reason).toBe(ai.opportunities[0].reason);
        expect(migrated.quantityProtocol!.reasons[0].blocks[0].quantities[0].originalSupport.value).toBe(25000);
        expect(validateAnalysisQuantities(migrated, refreshed, nextSupport)).toEqual([]);
    });
    it('expires an original exact value and never replaces it', () => {
        const ai = compile(componentWire('visibility', {
            unit: 'km',
            precision: 1,
            mode: 'exact',
            threshold: null
        }));
        const input = generationFixture('quantity-protocol');
        for (const series of input.evidence.series.filter(s => s.field === 'visibility'))
            for (const sample of series.samples)
                sample.value = 26000;
        const current = prepareJournalModels(input), currentSupport = summarizeModels(current).supportIndex;
        const migrated = migrateAnalysisQuantityReferences(ai, models, current, support, currentSupport, identityMap);
        expect(migrated.opportunities[0].reason).toContain('25公里');
        expect(validateAnalysisQuantities(migrated, current, currentSupport)).toContain('quantity-assertion-expired');
    });
    it('rechecks a block prose repeat against current evidence even if the typed display stays valid', () => {
        const withVisibility = (value: number) => {
            const input = generationFixture('quantity-protocol');
            for (const series of input.evidence.series.filter(s => s.field === 'visibility'))
                for (const sample of series.samples) sample.value = value;
            return prepareJournalModels(input);
        };
        const original = withVisibility(25_510), current = withVisibility(25_490);
        const wire = componentWire();
        wire.opportunities[0].reason[0].explanation = '能见度约26公里，用近处枝线衬托远山。';
        const ai = compile(wire, original);
        const originalSupport = summarizeModels(original).supportIndex, currentSupport = summarizeModels(current).supportIndex;
        expect(ai.opportunities[0].reason).toContain('能见度约25.5公里。');
        expect(validateAnalysisQuantities(ai, original, originalSupport, 'block-publication')).toEqual([]);
        const migrated = migrateAnalysisQuantityReferences(ai, original, current, originalSupport, currentSupport, identityMap);
        const issues = validateAnalysisQuantities(migrated, current, currentSupport, 'block-publication');
        expect(issues).toContain('analysis-free-quantity');
        expect(issues).not.toContain('quantity-assertion-expired');
        expect(validateAnalysisQuantities(ai, original, originalSupport)).toContain('analysis-free-quantity');
    });
    it('accepts a still-true remaining bound as time advances', () => {
        const current = structuredClone(models), wire = baseWire(), window = current.photography.windows.find(w => w.remainingRange && Date.parse(w.remainingRange.end) - Date.parse(w.remainingRange.start) > 300000)!;
        const tradeoff = wire.tradeoffs.find(t => t.windowId === window.id)!;
        tradeoff.reason = [
            {
                explanation,
                quantities: [
                    {
                        ref: {
                            kind: 'window',
                            id: window.id,
                            path: ['remainingDuration']
                        },
                        display: {
                            unit: 'min',
                            precision: 0,
                            mode: 'gte',
                            threshold: 5
                        }
                    }
                ]
            }
        ];
        const ai = compile(wire, current), original = structuredClone(current);
        window.remainingRange!.start = new Date(Date.parse(window.remainingRange!.start) + 1000).toISOString();
        const migrated = migrateAnalysisQuantityReferences(ai, original, current, support, support, identityMap);
        expect(validateAnalysisQuantities(migrated, current, support)).toEqual([]);
        expect(migrated.tradeoffs.find(t => t.windowId === window.id)!.reason).toBe(ai.tradeoffs.find(t => t.windowId === window.id)!.reason);
        window.remainingRange!.start = new Date(Date.parse(window.remainingRange!.end) - 240000).toISOString();
        expect(validateAnalysisQuantities(migrated, current, support)).toContain('quantity-assertion-expired');
    });
    it('preserves legacy analyses without adding protocol fields', () => {
        const legacy = compile(baseWire());
        delete legacy.quantityProtocol;
        expect(migrateAnalysisQuantityReferences(legacy, models, models, support, support, identityMap)).toBe(legacy);
    });
    it('retains bounded selector descriptions without a per-series value expansion', () => {
        expect(JSON.stringify(QUANTITY_INPUT_CONTRACT).length).toBeLessThan(8192);
    });
});


describe('prompt-v6 canonical units and precise repair', () => {
    it('publishes all fixed field units and exactly the converter options', () => {
        expect(QUANTITY_INPUT_CONTRACT.component.fields).toMatchObject({
            solarAltitude: {canonicalUnit: 'deg', allowedUnits: ['deg']},
            solarAzimuth: {canonicalUnit: 'deg', allowedUnits: ['deg']},
            directFraction: {canonicalUnit: '%', allowedUnits: ['%']},
            referenceAqi: {canonicalUnit: 'USAQI', allowedUnits: ['USAQI']},
            visibility: {canonicalUnit: 'm', allowedUnits: ['m', 'km']}
        });
        const definitions = [QUANTITY_INPUT_CONTRACT.component.fields, QUANTITY_INPUT_CONTRACT.sunset.fields,
            QUANTITY_INPUT_CONTRACT.window.fields, QUANTITY_INPUT_CONTRACT.opportunity.fields];
        for (const definition of definitions) for (const guidance of Object.values(definition)) {
            expect(guidance.allowedUnits).toEqual(quantityUnitOptions(guidance.canonicalUnit));
            expect(QUANTITY_INPUT_CONTRACT.units[guidance.canonicalUnit]).toEqual(guidance.allowedUnits);
        }
        const units = [...new Set([...Object.keys(QUANTITY_INPUT_CONTRACT.units), 'km', 'km/h', 'h', 's', '°', 'custom-native'])];
        for (const source of units) for (const target of units) {
            expect(convertedQuantity({value: 2, unit: source, precision: .1}, target) !== null,
                `${source} -> ${target}`).toBe(quantityUnitOptions(source).includes(target));
        }
        expect(quantityUnitCatalog([])).toMatchObject({km: ['km', 'm'], 'km/h': ['km/h', 'm/s'], h: ['h'], s: ['s']});
        expect(quantityUnitOptions('min')).toEqual(['min', 'h', 's']);
        expect(quantityUnitOptions('h')).toEqual(['h']);
        expect(quantityUnitOptions('sky-fraction*min')).toEqual(['sky-fraction*min']);
        expect(QUANTITY_INPUT_CONTRACT.solar).toMatchObject({canonicalUnit: 'clock', allowedUnits: ['clock']});
        expect(QUANTITY_INPUT_CONTRACT.weather.canonicalUnit).toContain('row.unit');
        expect(QUANTITY_INPUT_CONTRACT.comparison.canonicalUnit).toContain('source weather row');
    });
    it('keeps component units aligned with each selected resolver support', () => {
        let checked = 0;
        for (const [field, guidance] of Object.entries(QUANTITY_INPUT_CONTRACT.component.fields)) {
            const wire = componentWire(field, {unit: guidance.canonicalUnit, precision: 0, mode: 'approximate', threshold: null});
            try {
                const ai = compile(wire), quantity = ai.quantityProtocol!.reasons[0].blocks[0].quantities[0];
                expect(guidance.allowedUnits).toContain(quantity.originalSupport.unit);
                for (const unit of guidance.allowedUnits) {
                    wire.opportunities[0].reason[0].quantities[0].display.unit = unit;
                    expect(() => compile(wire)).not.toThrow();
                }
                checked++;
            } catch (error) {
                // Absent or ambiguous native fields cannot become assertions.
                if (!(error instanceof Error) || !/^quantity-(?:unavailable|ambiguous-source):/u.test(error.message)) throw error;
            }
        }
        expect(checked).toBeGreaterThanOrEqual(10);
        expect(() => compile(componentWire('solarAltitude', {unit: '°', precision: 0, mode: 'approximate', threshold: null})))
            .toThrow('quantity-unit');
    });
    it('keeps actual AQI and alternative native component units visible and usable', () => {
        for (const [field, unit] of [['referenceAqi', 'USAQI'], ['visibility', 'km'], ['windSpeed', 'km/h']] as const) {
            const current = structuredClone(models), wire = componentWire(field, {unit, precision: 0, mode: 'approximate', threshold: null});
            const componentIndex = Number(wire.opportunities[0].reason[0].quantities[0].ref.id.split(':')[1]);
            const source = structuredClone(current.evidence.series.find(s => s.field === (field === 'referenceAqi' ? 'windSpeed' : field))!);
            source.id = 'synthetic-unit-component:' + field;
            source.field = field;
            source.unit = unit;
            for (const sample of source.samples) sample.value = 20;
            // Keep this example's sole field support unambiguous; remove published
            // visibility prose so the native-unit branch is exercised directly.
            current.evidence.series = current.evidence.series.filter(s => s.field !== field);
            current.evidence.series.push(source);
            const component = current.photography.components[componentIndex];
            component.evidenceIds.push(source.id);
            component.reasons = [];
            component.transparency.reasons = [];
            const ai = compile(wire, current), resolved = ai.quantityProtocol!.reasons[0].blocks[0].quantities[0].originalSupport;
            expect(resolved.unit).toBe(unit);
            expect(QUANTITY_INPUT_CONTRACT.component.fields[field].allowedUnits).toContain(unit);
            expect(QUANTITY_INPUT_CONTRACT.units[unit]).toEqual(quantityUnitOptions(unit));
        }
    });
    it('uses declared units for every available sunset numeric and clock path', () => {
        const current = structuredClone(models);
        current.sunset.peak = {frameId: 'synthetic-guidance-peak', at: current.sunset.evaluationRanges[0].start,
            score: .3, level: 3, frameScore: .3, azimuthRange: [60, 90], elevationRange: [50, 90], pressureHpa: 250};
        const paths: (string | number)[][] = [];
        const visit = (value: unknown, path: (string | number)[]) => {
            if (value !== null && typeof value === 'object') {
                for (const [key, child] of Object.entries(value)) visit(child, [...path, Array.isArray(value) ? Number(key) : key]);
            } else if ((typeof value === 'number' || typeof value === 'string' && Number.isFinite(Date.parse(value))) &&
                /^(?:(?:overall|peak)\.|sequence\.\d+\.|windows\.\d+\.)(?:(?:extent|remainingExtent)\.(?:sectors\.\d+\.)?|directions\.\d+\.(?:cells\.\d+\.)?)?(?:level|score|frameScore|coverageFraction|meanScoreLowerBound|knownScoreLowerBound|colouredAreaMinutes|activeMinutes|persistenceFactor|skyFraction|solidAngleSr|azimuthRange\.[01]|elevationRange\.[01]|pressureHpa|remainingMinutes|remainingLevel|at|range\.(?:start|end))$/u.test(path.join('.'))) paths.push(path);
        };
        visit(current.sunset, []);
        expect(paths.length).toBeGreaterThan(30);
        for (const path of paths) {
            const leaf = String(path.at(typeof path.at(-1) === 'number' ? -2 : -1));
            const guidance = QUANTITY_INPUT_CONTRACT.sunset.fields[leaf];
            expect(guidance, path.join('.')).toBeDefined();
            const wire = baseWire();
            for (const unit of guidance.allowedUnits) {
                wire.sunset.reason = [{explanation, quantities: [{ref: {kind: 'sunset', id: 'sunset', path},
                    display: {unit, precision: 0, mode: unit === 'clock' ? 'exact' : 'approximate', threshold: null}}]}];
                const ai = compile(wire, current);
                expect(ai.quantityProtocol!.reasons.find(r => r.scope.kind === 'sunset')!.blocks[0].quantities[0].originalSupport.unit).toBe(guidance.canonicalUnit);
            }
        }
    });
    it('inherits weather and both comparison path units from source rows, including identity-only units', () => {
        for (const nativeUnit of ['m', 'km', 'm/s', 'km/h', 'min', 'h', 's', 'custom-native']) {
            expect(QUANTITY_INPUT_CONTRACT.units[nativeUnit] ?? [nativeUnit]).toEqual(quantityUnitOptions(nativeUnit));
            const current = structuredClone(models), wire = baseWire(), proposal = wire.opportunities[0];
            const window = current.photography.windows.find(w => w.opportunityId === proposal.id)!;
            const source = current.evidence.series.find(s => s.field === 'visibility')!;
            source.unit = nativeUnit;
            const other = {...structuredClone(source), id: source.id + ':second'};
            current.evidence.series.push(other);
            const index = source.samples.findIndex(sample => {
                const range = readingRange(source, sample)!;
                return Date.parse(range.start) < Date.parse(window.range.end) && Date.parse(range.end) > Date.parse(window.range.start);
            });
            const range = readingRange(source, source.samples[index])!;
            current.evidence.comparisons.push({id: 'synthetic-unit-comparison', evidenceIds: [source.id, other.id],
                field: source.field, pointId: source.pointId, validTime: source.samples[index].validTime, validRange: range,
                difference: 2, threshold: 3, independent: true, commonUpstream: [], diverged: false});
            proposal.factIds.push(`weather:${source.id}`, `weather:${other.id}`);
            proposal.evidenceIds.push(source.id, other.id);
            const references = [{kind: 'weather' as const, id: source.id, path: [index, 'value']},
                ...['difference', 'threshold'].map(field => ({kind: 'comparison' as const, id: 'synthetic-unit-comparison', path: [field]}))];
            for (const ref of references) {
                for (const unit of quantityUnitOptions(nativeUnit)) {
                    proposal.reason = [{explanation, quantities: [{ref, display: {unit, precision: 3, mode: 'approximate', threshold: null}}]}];
                    const ai = compile(wire, current);
                    expect(ai.quantityProtocol!.reasons[0].blocks[0].quantities[0].originalSupport.unit).toBe(nativeUnit);
                }
                proposal.reason[0].quantities[0].display.unit = '°';
                try { compile(wire, current); throw Error('EXPECTED_UNIT_REJECTION'); }
                catch (error) {
                    expect(error).toBeInstanceOf(QuantityUnitError);
                    expect((error as QuantityUnitError).guidance).toEqual({expectedUnit: nativeUnit, allowedUnits: quantityUnitOptions(nativeUnit)});
                }
            }
        }
    });
    it('uses fixed opportunity, window and solar units and rejects incompatible requests', () => {
        for (const [field, guidance] of Object.entries(QUANTITY_INPUT_CONTRACT.window.fields)) {
            const wire = baseWire(), window = models.photography.windows.find(w => !field.startsWith('remaining') || w.remainingRange)!;
            const tradeoff = wire.tradeoffs.find(t => t.windowId === window.id)!;
            for (const unit of guidance.allowedUnits) {
                tradeoff.reason = [{explanation, quantities: [{ref: {kind: 'window', id: window.id, path: [field]},
                    display: {unit, precision: 0, mode: unit === 'clock' ? 'exact' : 'approximate', threshold: null}}]}];
                expect(() => compile(wire), field + ':' + unit).not.toThrow();
            }
        }
        const wire = baseWire(), proposal = wire.opportunities[0];
        proposal.reason = [{explanation, quantities: [{ref: {kind: 'opportunity', id: proposal.id, path: ['level']},
            display: {unit: QUANTITY_INPUT_CONTRACT.opportunity.fields.level.canonicalUnit, precision: 0, mode: 'exact', threshold: null}}]}];
        expect(() => compile(wire)).not.toThrow();
        proposal.factIds.push('solar');
        proposal.reason[0].quantities = [{ref: {kind: 'solar', id: 'solar', path: ['sunrise']},
            display: {unit: QUANTITY_INPUT_CONTRACT.solar.canonicalUnit, precision: 0, mode: 'exact', threshold: null}}];
        expect(() => compile(wire)).not.toThrow();
    });
    it('repairs the exact short-alias display location and keeps original failure wire and audit issues', async () => {
        let originalId = '', alias = '';
        const mock = syntheticModel((request, count) => {
            if (request.purpose !== 'journal-analysis') return outputFor(request);
            if (count === 2) return patchFor(request, block => {
                const original = ScopedAIAnalysisWireSchema.shape.opportunities.element.parse(block.originals[0].value);
                const request = original.reason[0].quantities[0];
                expect(block.blockId).toBe(`opportunity:${alias}`);
                expect(block.issues).toEqual([{code: 'quantity-unit', field: ['reason', 0, 'quantities', 0, 'display'], received: request,
                    detail: {expectedUnit: 'deg', allowedUnits: ['deg']}}]);
                request.display.unit = 'deg';
                return original;
            });
            const wire = wireFor(AIAnalysisSchema.parse(outputFor(request)));
            const original = componentWire('solarAltitude', {unit: 'deg', precision: 0, mode: 'approximate', threshold: null});
            originalId = original.opportunities[0].id;
            const proposal = wire.opportunities[0];
            alias = proposal.id;
            proposal.factIds.push(original.opportunities[0].reason[0].quantities[0].ref.id);
            proposal.reason = original.opportunities[0].reason;
            proposal.reason[0].quantities[0].display.unit = '°';
            return wire;
        });
        const result = await createJournalGenerator({model: mock.model, checkConfig: async () => {}, knowledge: syntheticKnowledge})(generationFixture('quantity-unit-repair'));
        expect(result.status).toBe('generated');
        if (result.status !== 'generated') return;
        expect(alias).toMatch(/^o\d+$/u);
        const analysis = result.candidate.analysis;
        expect(analysis.promptVersion).toBe('journal-prompts-v9');
        expect(analysis.checks.version).toBe('journal-validator-v15');
        expect(analysis.calls).toBe(3);
        expect(analysis.prompts[1].correctionIssues).toEqual([`quantity-unit:${originalId}/reason[0]/quantities[0]/display`]);
        const first = ScopedAIAnalysisWireSchema.parse(analysis.outputs[0].wire);
        expect(first.opportunities[0].reason[0].quantities[0].display.unit).toBe('°');
        expect(analysis.outputs[0].digest).toBe(quantityDigest(first));
        expect(analysis.outputs[0].rendered).toBeUndefined();
        expect(analysis.ai!.opportunities[0].reason).toContain('°');
        expect(analysis.analysisChecks?.issues).toEqual([]);
        for (const version of ['v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7', 'v8'] as const) {
            const old = {...analysis, promptVersion: `journal-prompts-${version}`};
            expect(quantityDigest(JournalAnalysisSchema.parse(old))).toBe(quantityDigest(old));
        }
    });
});
