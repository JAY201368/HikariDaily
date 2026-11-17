/** Trusted, offline-only compatibility audit. Production generation/reading does
 * not import this module and accepts no caller-provided span bindings. */
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { AIAnalysisSchema, JournalGenerationAuditSchema, type AIAnalysis, type ModelArtifact } from './contracts';
import { decodePromptAliases } from './aliases';
import { parseQuantityText, unsupportedQuantities, type QuantityClaim } from './quantities';
import { factsForAnalysis, validateAIAnalysis } from './validation';
import { summarizeModels, analysisModelProjection } from './evidence';
import { factsFor } from '../../../content/journal';
import type { EvidenceRange } from '../../../domain/photography/evidence-types';
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const bytesDigest = (value: Uint8Array) => createHash('sha256').update(value).digest('hex');
const same = (a: unknown, b: unknown) => digest(a) === digest(b);
const requireMatch = (condition: unknown, code: string): void => {
    if (!condition)
        throw Error(`LEGACY_QUANTITY_${code}`);
};
export type LegacyQuantityRule = 'low-cloud-name' | 'solar-altitude-symbol' | 'direct-percentage' | 'overall-model-level' | 'overall-peak-shared' | 'area-time-unit';
export type LegacyQuantityCorrection = {
    scope: string;
    index: number;
    rule: LegacyQuantityRule;
};
type NumberBinding = {
    start: number;
    end: number;
    text: string;
    original: QuantityClaim;
    rule: LegacyQuantityRule | null;
    claims: QuantityClaim[];
};
type OtherNumeral = {
    start: number;
    end: number;
    text: string;
    classification: 'unit-or-photography-prose' | 'unresolved';
};
export type LegacyQuantityManifest = {
    version: 'legacy-v4-quantity-bindings-v1';
    artifactSha256: string;
    responseIndex: number;
    promptVersion: string;
    promptDigest: string;
    inputDigest: string;
    wireDigest: string;
    decodedDigest: string;
    modelDigest: string;
    modelIdentity: {
        weatherId: string;
        photographyInputHash: string;
        sunsetInputHash: string;
    };
    reasons: {
        scope: string;
        reasonDigest: string;
        normalizedDigest: string;
        numbers: NumberBinding[];
        clocks: {
            text: string;
            index: number;
            end: number;
        }[];
        otherNumerals: OtherNumeral[];
    }[];
};

function source(artifactBytes: Uint8Array, responseIndex: number, models: ModelArtifact) {
    const record = JSON.parse(gunzipSync(artifactBytes).toString('utf8'));
    const audit = JournalGenerationAuditSchema.parse(record.outcome.audit);
    requireMatch(audit.promptVersion === 'journal-prompts-v4', 'PROMPT_VERSION');
    const output = audit.outputs[responseIndex], prompt = audit.prompts[responseIndex], wire = record.captured[responseIndex]?.result?.output;
    requireMatch(output?.purpose === 'journal-analysis' && prompt?.purpose === 'journal-analysis' && wire, 'RESPONSE');
    requireMatch(digest(wire) === output.digest, 'WIRE_DIGEST');
    const analysis = AIAnalysisSchema.parse(decodePromptAliases(wire, audit.supportIndex));
    requireMatch(!analysis.quantityProtocol && same(analysis, output.output), 'DECODED_OUTPUT');
    const modelIdentity = {
        weatherId: models.evidence.id,
        photographyInputHash: models.photography.inputHash,
        sunsetInputHash: models.sunset.input.hash
    };
    requireMatch(same(modelIdentity, audit.evidenceIdentity), 'MODEL_IDENTITY');
    const summary = summarizeModels(models).input;
    const { opportunities: _opportunities, windows: _windows, ...photography } = summary.photography;
    const actualInput = decodePromptAliases(prompt.input, audit.supportIndex) as {
        summary?: unknown;
        opportunities?: unknown;
        windows?: unknown;
        factIds?: unknown;
    };
    requireMatch(same({
        ...summary,
        photography
    }, actualInput.summary), 'PROVIDED_MODEL_FACTS');
    const projection = analysisModelProjection(models, audit.supportIndex);
    requireMatch(same(projection.opportunities, actualInput.opportunities), 'PROVIDED_OPPORTUNITIES');
    requireMatch(same(projection.windows, actualInput.windows), 'PROVIDED_WINDOWS');
    requireMatch(same(factsFor(models).map(f => f.id), actualInput.factIds), 'PROVIDED_FACT_IDS');
    return {
        analysis,
        audit,
        identity: {
            version: 'legacy-v4-quantity-bindings-v1' as const,
            artifactSha256: bytesDigest(artifactBytes),
            responseIndex,
            promptVersion: audit.promptVersion,
            promptDigest: digest(prompt),
            inputDigest: digest(prompt.input),
            wireDigest: output.digest,
            decodedDigest: digest(analysis),
            modelDigest: digest(models),
            modelIdentity
        }
    };
}

function reasons(analysis: AIAnalysis, models: ModelArtifact) {
    return [
        ...analysis.opportunities.map(item => ({
            scope: item.id,
            reason: item.reason,
            opportunityId: item.id,
            ranges: models.photography.windows.filter(w => w.opportunityId === item.id).map(w => w.range),
            factIds: [...item.factIds, ...item.factors.flatMap(f => f.factIds)]
        })),
        {
            scope: 'sunset.reason',
            reason: analysis.sunset.reason,
            opportunityId: null,
            ranges: models.sunset.evaluationRanges,
            factIds: analysis.sunset.factIds
        },
        ...analysis.tradeoffs.map(item => {
            const window = models.photography.windows.find(w => w.id === item.windowId);
            return {
                scope: item.windowId,
                reason: item.reason,
                opportunityId: window?.opportunityId ?? null,
                ranges: window ? [window.range] : [],
                factIds: item.factIds
            };
        }),
    ];
}
/** These six declared historical interpretations are reviewed with the complete
 * frozen reason. They preserve the literal numeric value, precision and bound.
 * Established active-duration claims cannot be relabelled as area-time. */

function applyRule(claim: QuantityClaim, text: string, rule: LegacyQuantityRule | null): QuantityClaim[] {
    if (!rule)
        return [
            { ...claim }
        ];
    const before = text.slice(0, claim.index), after = text.slice(claim.index);
    const replace = (field: string, unit = claim.unit) => [
        {
            ...claim,
            field,
            unit
        }
    ];
    if (rule === 'low-cloud-name') {
        requireMatch(claim.field === 'cloudTotal' && /低层最大云量(?:约)?$/u.test(before) && claim.unit === '%', 'LOW_CLOUD_SPAN');
        return replace('lowCloud');
    }
    if (rule === 'solar-altitude-symbol') {
        requireMatch(claim.field === 'unknown' && /太阳高度(?:约)?$/u.test(before) && /^-?\d+(?:\.\d+)?°/u.test(after), 'SOLAR_SPAN');
        return replace('solarAltitude', 'deg');
    }
    if (rule === 'direct-percentage') {
        requireMatch(claim.field === 'unknown' && claim.unit === '%' && /^\d+(?:\.\d+)?%(?:水平)?直射(?:形成|且)/u.test(after), 'DIRECT_SPAN');
        return replace('directFraction');
    }
    if (rule === 'overall-model-level') {
        requireMatch(claim.field === 'unknown' && /整体模型等级为$/u.test(before) && claim.unit === 'level', 'OVERALL_SPAN');
        return replace('overallLevel');
    }
    if (rule === 'overall-peak-shared') {
        requireMatch(claim.field === 'unknown' && /整体与局部峰值分开看:模型均为$/u.test(before) && claim.unit === 'level', 'SHARED_SPAN');
        return [
            {
                ...claim,
                field: 'overallLevel'
            },
            {
                ...claim,
                field: 'peakLevel'
            }
        ];
    }
    requireMatch(rule === 'area-time-unit' && claim.field === 'colouredAreaTime' && claim.unit === 'min' && /(?:面积时间|面积加权时间)(?:约)?$/u.test(before), 'AREA_TIME_SPAN');
    return replace('colouredAreaTime', 'sky-fraction*min');
}

function numberBinding(claim: QuantityClaim, text: string, rule: LegacyQuantityRule | null): NumberBinding {
    const literal = text.slice(claim.index).match(/^-?\d+(?:\.\d+)?|^[-负]?[零〇一二两三四五六七八九十百千万]+(?:点[零〇一二三四五六七八九]+)?/u)?.[0];
    requireMatch(literal, 'NUMBER_SPAN');
    return {
        start: claim.index,
        end: claim.index + literal!.length,
        text: literal!,
        original: { ...claim },
        rule,
        claims: applyRule(claim, text, rule)
    };
}

function otherNumerals(parsed: ReturnType<typeof parseQuantityText>, numbers: NumberBinding[]): OtherNumeral[] {
    const prose = [...parsed.text.matchAll(/千米|百帕|百分之|一张|一段|一侧|两侧|一处|一道|一片|一个|一种|一次|一组|一条|一点|统一|一致|一样|一起|一同|第一眼|单一姿态/gu)].map(m => ({
        start: m.index,
        end: m.index + m[0].length
    }));
    return [...parsed.text.matchAll(/-?\d+(?:\.\d+)?|[-负]?[零〇一二两三四五六七八九十百千万亿半]+(?:点[零〇一二三四五六七八九]+)?/gu)].flatMap(match => {
        const start = match.index, end = start + match[0].length;
        if (numbers.some(n => start >= n.start && end <= n.end) || parsed.clocks.some(c => start >= c.index && end <= c.end))
            return [];
        return [
            {
                start,
                end,
                text: match[0],
                classification: prose.some(p => start >= p.start && end <= p.end) ? 'unit-or-photography-prose' as const : 'unresolved' as const
            }
        ];
    });
}

export function createLegacyQuantityManifest(artifactBytes: Uint8Array, responseIndex: number, models: ModelArtifact, corrections: readonly LegacyQuantityCorrection[] = []): LegacyQuantityManifest {
    const { analysis, identity } = source(artifactBytes, responseIndex, models), used = new Set<LegacyQuantityCorrection>();
    const entries = reasons(analysis, models).map(item => {
        const parsed = parseQuantityText(item.reason);
        const numbers = parsed.claims.map(claim => {
            const matches = corrections.filter(c => c.scope === item.scope && c.index === claim.index);
            requireMatch(matches.length <= 1, 'DUPLICATE_CORRECTION');
            if (matches[0])
                used.add(matches[0]);
            return numberBinding(claim, parsed.text, matches[0]?.rule ?? null);
        });
        return {
            scope: item.scope,
            reasonDigest: digest(item.reason),
            normalizedDigest: digest(parsed.text),
            numbers,
            clocks: parsed.clocks,
            otherNumerals: otherNumerals(parsed, numbers)
        };
    });
    requireMatch(used.size === corrections.length, 'UNUSED_CORRECTION');
    return {
        ...identity,
        reasons: entries
    };
}

export function revalidateLegacyQuantityAnalysis(artifactBytes: Uint8Array, models: ModelArtifact, manifest: LegacyQuantityManifest) {
    const { analysis, audit, identity } = source(artifactBytes, manifest.responseIndex, models);
    const { reasons: entries, ...recordedIdentity } = manifest;
    requireMatch(same(recordedIdentity, identity), 'SOURCE_IDENTITY');
    const actual = reasons(analysis, models);
    requireMatch(entries.length === actual.length && new Set(entries.map(r => r.scope)).size === actual.length, 'REASON_COVERAGE');
    const originalIssues = validateAIAnalysis(analysis, models, audit.knowledge, audit.supportIndex);
    const issues = originalIssues.filter(issue => issue !== 'analysis-unsupported-number' && !issue.startsWith('analysis-unsupported-number:'));
    const checked = actual.map(item => {
        const entry = entries.find(r => r.scope === item.scope), parsed = parseQuantityText(item.reason);
        requireMatch(entry && entry.reasonDigest === digest(item.reason) && entry.normalizedDigest === digest(parsed.text), 'REASON_IDENTITY');
        requireMatch(entry!.numbers.length === parsed.claims.length && same(entry!.clocks, parsed.clocks), 'QUANTITY_COVERAGE');
        const other = otherNumerals(parsed, entry!.numbers);
        requireMatch(same(other, entry!.otherNumerals), 'NUMERAL_COVERAGE');
        if (other.some(n => n.classification === 'unresolved'))
            issues.push('analysis-unbound-number', `analysis-unbound-number:${item.scope}`);
        const claims = parsed.claims.flatMap((claim, index) => {
            const recorded = entry!.numbers[index], expected = numberBinding(claim, parsed.text, recorded.rule);
            requireMatch(same(recorded, expected), 'SPAN_BINDING');
            return expected.claims;
        });
        const overlap = (a: EvidenceRange, b: EvidenceRange) => Date.parse(a.start) < Date.parse(b.end) && Date.parse(a.end) > Date.parse(b.start);
        const referencedSunset = item.factIds.includes('sunset') && item.ranges.some(r => models.sunset.evaluationRanges.some(s => overlap(r, s)));
        const unsupported = unsupportedQuantities({
            ...parsed,
            claims
        }, models, item.opportunityId, item.ranges, factsForAnalysis(models, item.opportunityId, item.ranges), referencedSunset);
        if (unsupported)
            issues.push('analysis-unsupported-number', `analysis-unsupported-number:${item.scope}`);
        return {
            scope: item.scope,
            reasonDigest: entry!.reasonDigest,
            originalClaims: parsed.claims,
            resolvedClaims: claims,
            otherNumerals: other,
            unsupported,
            changes: entry!.numbers.filter(number => number.rule !== null)
        };
    });
    const newIssues = [...new Set(issues)];
    return {
        version: 'legacy-v4-quantity-revalidation-v1' as const,
        providerCalls: 0 as const,
        source: identity,
        manifestDigest: digest(manifest),
        originalIssues,
        issues: newIssues,
        passed: newIssues.length === 0,
        checked,
        analysis,
        differences: {
            resolved: originalIssues.filter(issue => !newIssues.includes(issue)),
            retained: originalIssues.filter(issue => newIssues.includes(issue)),
            added: newIssues.filter(issue => !originalIssues.includes(issue))
        }
    };
}
