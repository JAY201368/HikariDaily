import { hasDefensiveDisclaimer } from '../../workspace/advice-policy';
import { allCopies, sectionPlan, GENRES, renderJournalCopy, createFoundation } from '../../../content/journal';
import { fuseJournalAnalysis } from '../../../domain/photography/fusion';
import type { ModelArtifact, JournalContent, AIAnalysis, KnowledgeSelection } from './contracts';
import { CopySchema, JournalContentSchema, JOURNAL_VALIDATOR_VERSION } from './contracts';
import { z } from 'zod';
import type { FusionSchema } from './contracts';
import { externalInstruction, knowledgeApplies } from './knowledge';
import type { SupportIndex } from './evidence';
import { analysisReferenceRules, type scopedReferenceCatalog, validateScopedReferences } from './reference-scopes';
import { parseQuantityText, unsupportedQuantities } from './quantities';
import type {EvidenceRange} from '../../../domain/photography/evidence-types';
import { validateAnalysisQuantities, type JournalProsePolicy } from './quantity-protocol';
import { containsFactualQuantity } from './quantity-phrases';
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const canceledDeparture = /(?<!不得|不能|并非|不是)(?:不再|不必|无需|无须|不宜|不要|不|别|停止|取消|放弃)(?:\s*(?:继续|安排|作为|列为|当作))?\s*(?:出发|外出)(?:目标|安排|计划)?/gu;
export function publicationActionClauses(value: string) {
    // Remove only the canceled action. A later invitation still has to be
    // validated, even when a contrast connects both actions in one sentence.
    return value.normalize('NFKC').split(/[。.!?;,\r\n]|但(?:是)?|不过|却|而是|转而/u)
        .map(clause => clause.replace(canceledDeparture, ' ').trim());
}
export function outdoorInvitation(value: string, policy: JournalProsePolicy = 'legacy') {
    const clauses = policy === 'block-publication' ? publicationActionClauses(value) : value.split(/[。！？；，\n]/u);
    return clauses.some(clause => {
        if (/^(?:别|不要|停止|取消|避开|远离|不安排|不推荐|没有)/u.test(clause.trim()))
            return false;
        return /(?:去|前往|沿着?|走到|赶到|到|在).{0,6}(?:户外|河岸|山顶|岸边|露天|街头|街道)|(?:户外|河岸|山顶|岸边|露天|街头|街道).{0,6}(?:拍摄|架|等待|取景|寻找|守候)|出发|外出/u.test(clause);
    });
}
export function journalDefensiveDisclaimer(value: string) {
    return hasDefensiveDisclaimer(value) || /(?:最终|实际)(?:的)?(?:呈现|画面|观感|表现|成片|效果)[^。！？；]{0,12}(?:视|看|由|依照?)(?:当时的?|实际的?)?(?:现场|实拍)[^。！？；]{0,10}(?:而定|决定|说了算|才清楚)/u.test(value.normalize('NFKC'));
}
const unsafeProse = (value: string) => externalInstruction(value) || /[<>]|\]\(|https?:\/\/|[\u0000-\u0008\u200b-\u200f\u202a-\u202e\u2060-\u206f]/u.test(value);
const explicitPlaceholder = /\b(?:TODO|TBD)\b|(?:^|[。！？；，\n])\s*(?:待补(?:充)?|占位(?:符|文本|内容)?|略|省略)(?:[。！？；，\n]|$)|(?:正文|内容|详情)(?:待补|待完善|省略)/iu;
const unobservedSurface = /湿(?:路面|地面|地反光|地倒影|地色彩)|(?:地面|路面|街面)(?:已|已经)?(?:湿|(?:有|出现|没有|无)?积水)|雨面|倒影清晰|已(?:有|出现)积水/u;
const surfaceUnknown = /(?:不能|无法)(?:证明|确认).{0,8}(?:地面|路面|街面|积水|倒影)|(?:地面|路面|街面|积水|倒影|表面)(?:状态)?.{0,6}(?:未知|未观测|未确认)|(?:预报|降水|雨量).{0,4}不等于/u;
const conditionalClause = (clause: string) =>
    /^(?:若|倘若|如果|如遇|假如|只要|当(?!天|时|地|前|日|下|中|心))|^等(?:待|到)?.+(?:再|才|之后|以后).+/u.test(clause);
const conditionalAction = /^(?:(?:则|就|便|可|建议)\s*)?(?:把|将|让|改|换|贴近|靠近|压低|降低|挪|移|站|沿|从|用|拍|取景|收进|收入|架|转向|选择|留|侧身|转身)/u;
const timeCondition = /(?:出现|形成|下雨|降雨|雨停|积水|湿滑|湿润|变亮|收暗|回落|厚|薄|高|低)(?:的时候|时)(?!间|段|刻)/u;
const observedScene = /已经|确已|实测|观测到|现场看到|拍到了|(?:路面|地面|街面)已(?:湿|(?:有|出现)?积水)/u;
const editorialConditionalAction = (clause: string) => {
    if (observedScene.test(clause)) return false;
    const action = clause.trimStart().replace(/^(?:先|再|然后|接着)\s*/u, '');
    return conditionalAction.test(action) || /^(?:保(?:留|住)?|看|检查|只在|不要|避免)/u.test(action);
};

function editorialTimeCondition(clause: string, next: string) {
    const time = timeCondition.exec(clause);
    if (!time || observedScene.test(clause)) return false;
    return editorialConditionalAction(clause.slice(time.index + time[0].length).trim() || next);
}

function publicationSceneClauses(clauses: ReturnType<typeof parseQuantityText>['clauses'], editorial = false) {
    let active: number | null = null;
    return clauses.map(({text, sentenceStart}, index) => {
        const clause = text.trim();
        // Carry a condition through its action clauses, stopping at the next
        // sentence or an independent assertion.
        const next = clauses[index + 1];
        const conditionalScene = conditionalClause(clause) ||
            (editorial && editorialTimeCondition(clause, next?.sentenceStart === sentenceStart ? next.text : '')) ||
            (active === sentenceStart && (conditionalAction.test(clause) || editorial && editorialConditionalAction(clause)));
        active = conditionalScene ? sentenceStart : null;
        return {clause, conditionalScene};
    });
}

function publicationProseIssues(value: string): string[] {
    const issues: string[] = [];
    if (unsafeProse(value)) issues.push('unsafe-text');
    if (!/\p{L}/u.test(value) || explicitPlaceholder.test(value)) issues.push('incomplete-copy');
    return issues;
}

const physicalState = /(?:云层|云量|降水|降雨|风速|空气质量|能见度|晚霞|霞色|霞光|直射|散射光|漫射光|柔光|硬光|天空|远山)(?:的?(?:条件|程度|对比|比例|表现))?(?:已|仍|全程|将|通常|很|太|较|明显|偏|较为|已经)?(?:厚|薄|强(?!调|化)|弱(?!化)|高|低|广|好|差|通透|清楚|清晰|稀少|集中|充足|不足|为主|受限|被削弱|被挡住|转为|稳定|减弱|增强|上升|下降|持续|结束|开始|形成|出现)|(?:会|将|已经|已|开始|停止|没有|无)(?:明显|持续)?(?:下雨|降雨|降水|晴天|雨夹雪|晚霞|霞光|日照|直射)|(?:天|天气)(?:已|仍|将)?(?:晴|转晴|转阴|阴沉)|(?:日出|日落)(?:已|仍|将)?(?:结束|开始|发生)/u;
function publicationPhysicalClaim(value: string) {
    return publicationSceneClauses(parseQuantityText(value).clauses, true).some(({clause, conditionalScene}) => !conditionalScene &&
        (unobservedSurface.test(clause) && !surfaceUnknown.test(clause) || physicalState.test(clause)));
}

/** Controlled prose carries technique; factual assertions live in immutable slots.
 * Refusal/boilerplate and unsupported physical assertions therefore fail closed. */
export function proseIssues(value: string): string[] {
    const issues: string[] = [];
    if (journalDefensiveDisclaimer(value))
        issues.push('defensive-disclaimer');
    if (unsafeProse(value))
        issues.push('unsafe-text');
    if (/\bfusion\b|\bfactIds\b|\bknowledgeKeys\b|既定主拍|不自行改选主拍|不临时另换主(?:推时段|线)|不必临时重新安排主线/iu.test(value))
        issues.push('production-directions');
    if (/\.{3}|…|\b(?:TODO|TBD)\b|(?:^|[。！？；，\n])\s*(?:待补(?:充)?|占位(?:符|文本|内容)?|略|省略)(?:[。！？；，\n]|$)|(?:正文|内容|详情)(?:待补|待完善|省略)/iu.test(value))
        issues.push('incomplete-copy');
    if (/[0-9０-９]|\d[:：]\d|(?:凌晨|早上|傍晚|午后|上午|下午|今晚|明天|日出|日落|黄金时段|蓝调时段)|(?:一|二|三|四|五|六|七|八|九|十)[点级度成]/u.test(value))
        issues.push('free-factual-value');
    // Free prose must not independently restate model physics. Conditional scenes
    // remain useful: a forecast does not establish wet ground or a reflection.
    const conditional = /^(?:若|如果|当).{0,22}[，,]/u;
    for (const sentence of value.split(/[。！？\n]/u).filter(Boolean)) {
        if (/(?:晴|阴天|云层|云量|降水|降雨|雨停|风速|空气质量|能见度|晚霞|霞色|霞光|落日|夕阳|太阳|直射|散射光|漫射光|柔光|硬光|光束|光斑|天空通透|远山清楚|地面湿|路面湿|倒影清晰|夜间|夜景|入夜)/u.test(sentence) && !conditional.test(sentence) && !/(?:窗边|窗户|灯光|补光|反光板)/u.test(sentence))
            issues.push('free-physical-claim');
    }
    return [...new Set(issues)];
}
/** Analysis is allowed to reason about physics. Each condition must hold across
 * the cited opportunity window; numerical assertions must occur in its support.
 * The model's proposed level remains a proposal, bounded separately by fusion. */
export function analysisReasonIssues(value: string, models: ModelArtifact, opportunityId: string | null, exactRanges?: EvidenceRange[],
    factIds: readonly string[] = [], policy: JournalProsePolicy = 'legacy'): string[] {
    const parsed=parseQuantityText(value);
    value=parsed.text;
    const publication = policy === 'block-publication';
    const issues = publication ? publicationProseIssues(value) :
        proseIssues(value).filter(i => !['free-factual-value', 'free-physical-claim'].includes(i));
    const opportunity = models.photography.opportunities.find(o => o.id === opportunityId);
    const windows = models.photography.windows.filter(w => opportunity?.windowIds.includes(w.id));
    const ranges = exactRanges ?? (opportunity ? windows.map(window => window.range) : models.sunset.evaluationRanges);
    const components = models.photography.components.filter(c => ranges.some(range => overlaps(c.range, range)));
    const all = (test: (c: typeof components[number]) => boolean) => components.length > 0 && components.every(test);
    // Validate explicit state assertions, not every occurrence of a physics word.
    // A technique ("减弱硬影"), relative comparison or named goal does not assert
    // that a deterministic absolute state exists. Its references and bounded
    // fusion remain checked separately. Unknown and conditional scenes have their
    // own branches; neither can upgrade an unknown structured physical level.
    const clauses = publication ? publicationSceneClauses(parsed.clauses) : parsed.clauses.map(clause => ({clause: clause.text,
        conditionalScene: /^(?:若|如果|当)/u.test(value.slice(clause.sentenceStart).trim())}));
    for (const {clause, conditionalScene} of clauses) {
        const attributes = '(?:光|柔光|软光|成分|比例|条件|倾向|表现|程度|感|度|的|仍|也|已|较|偏|相对|稍|更){0,4}';
        const claim = (terms: string) => ({
            positive: new RegExp(`(?:${terms})${attributes}(?:为主|占优|强烈|明亮|明显|充足|良好|较强|偏强|很强|使|令|让|导致|利于|有利|适合|可|能|减弱|削弱|弱化|减少|减轻|压低|压住|柔化|平顺|减缓|塑造|勾勒|保留|支撑)`, 'u').test(clause),
            negative: new RegExp(`(?:${terms})${attributes}(?:不足|弱(?!化)|受限|有限|不占优|不强|不佳|差|一般|低|不明显|不高|受损)|(?:缺少|缺乏|没有|无)(?:明显|充足)?(?:${terms})`, 'u').test(clause),
            unknown: new RegExp(`(?:${terms})${attributes}(?:未知|缺失|证据不足|信息不足|无法判断)|(?:缺失|未知)(?:的)?(?:${terms})(?:证据|信息|数据)`, 'u').test(clause)
        });
        const state = (assertion: ReturnType<typeof claim>, known: (c: typeof components[number]) => boolean, positive: (c: typeof components[number]) => boolean, negative: (c: typeof components[number]) => boolean, code: string) => {
            if (assertion.unknown) {
                if (all(known)) issues.push(`${code}-unknown-conflict`);
            } else if (!conditionalScene && (assertion.positive && !all(positive) || assertion.negative && !all(negative))) issues.push(`${code}-contradiction`);
        };
        state(claim('直射|硬光|硬影'), c => c.directDiffuse.value !== null, c => c.directDiffuse.value === 'direct' || /混合/u.test(clause) && c.directDiffuse.value === 'mixed', c => c.directDiffuse.value !== null && c.directDiffuse.value !== 'direct', 'analysis-direct');
        state(claim('漫射|散射光'), c => c.directDiffuse.value !== null, c => c.directDiffuse.value === 'diffuse' || /暮光/u.test(clause) && c.directDiffuse.value === 'twilight', c => c.directDiffuse.value !== null && c.directDiffuse.value !== 'diffuse', 'analysis-diffuse');
        state(claim('柔光'), c => c.contrast.value !== null, c => c.contrast.value === 'soft', c => c.contrast.value !== null && c.contrast.value !== 'soft', 'analysis-diffuse');
        state(claim('高反差|强反差'), c => c.contrast.value !== null, c => c.contrast.value === 'strong', c => c.contrast.value !== null && c.contrast.value !== 'strong', 'analysis-contrast');
        const transparency = claim('通透');
        transparency.positive ||= /远景清晰(?!度|层次)|(?:天空|空气)(?:较|很|非常)?通透(?!度|感|变化|波动|起伏)/u.test(clause);
        state(transparency, c => c.transparency.value !== null, c => c.transparency.value === 'clear', c => c.transparency.value !== null && c.transparency.value !== 'clear', 'analysis-transparency');
        // No surface observations exist in WeatherEvidence. An explicit absence
        // of observation is a data fact; an unconditional wet surface is not.
        const wetSurface = publication ? unobservedSurface.test(clause) :
            /湿(?:路面|地面|地反光|地倒影|地色彩)|(?:地面|路面|街面)(?:已|已经)?湿|(?:街面|路面|地面)积水|雨面|倒影清晰|已(?:有|出现)积水/u.test(clause);
        if (wetSurface && !conditionalScene && !surfaceUnknown.test(clause))
            issues.push('analysis-unobserved-surface');
    }
    if (models.photography.risks.length)
        for (const denial of value.matchAll(/(?:没有|无|不存在|消除)(?:任何|天气)?(?:风险|危险)/gu))
            if (!/(?:并非|不是|不能说|不能证明|无法证明|不能断言).{0,2}$/u.test(value.slice(0, denial.index))) issues.push('analysis-risk-denial');
    if (/(?:整体|全天|全窗)(?:霞色|着色)?(?:表现|范围)?(?:为|是|呈现|具有|达到|非常|十分|较为)?(?:鲜艳|强烈|大片|广泛)/u.test(value) && !opportunityId && (models.sunset.overall.level === null || models.sunset.overall.level < 4))
        issues.push('analysis-peak-overall-conflict');
    // Block publication revalidates every quantity against its own scoped
    // proof in the reason binder. The older free-reason protocol uses ranges.
    if (!publication) {
        const texts = factsForAnalysis(models, opportunityId, ranges);
        const referencedSunset = factIds.includes('sunset') && ranges.some(range => models.sunset.evaluationRanges.some(sunset => overlaps(range, sunset)));
        if (parsed.claims.length && unsupportedQuantities(parsed, models, opportunityId, ranges, texts, referencedSunset))
            issues.push('analysis-unsupported-number');
        if (parsed.clocks.some(time => !texts.includes(time.text))) issues.push('analysis-unsupported-time');
    }
    return [...new Set(issues)];
}
const overlaps = (a: EvidenceRange, b: EvidenceRange) => Date.parse(a.start) < Date.parse(b.end) && Date.parse(a.end) > Date.parse(b.start);
export function factsForAnalysis(models: ModelArtifact, opportunityId: string | null, ranges: EvidenceRange[]) {
    const opportunities = models.photography.opportunities.filter(o => o.id === opportunityId);
    const windows = models.photography.windows.filter(w => opportunities.some(o => o.windowIds.includes(w.id)) && ranges.some(range => overlaps(w.range, range)));
    const clock = (iso: string) => new Intl.DateTimeFormat('zh-CN', {
        timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false
    }).format(new Date(iso));
    return [
        ...opportunities.map(o => `机会${o.level}级`), ...windows.flatMap(w => [clock(w.range.start), clock(w.range.end)]),
        ...(opportunityId ? [] : [models.sunset.overall.level === null ? '' : `整体等级${models.sunset.overall.level}级`,
            ...(models.sunset.peak ? [`局部峰值${models.sunset.peak.level}级`, clock(models.sunset.peak.at), `方位${models.sunset.peak.azimuthRange.join('—')}度`, `仰角${models.sunset.peak.elevationRange.join('—')}度`, `压力${models.sunset.peak.pressureHpa}hPa`] : [])])
    ].join('；');
}
export function editorialScope(id: string, models: ModelArtifact): {
    genre: string | null;
    opportunityIds: string[];
} {
    if (id.startsWith('goal:')) {
        const os = models.photography.opportunities.filter(o => `goal:${o.goal}` === id);
        return {
            genre: os[0]?.genre ?? null, opportunityIds: os.map(o => o.id)
        };
    }
    const genre = GENRES.find(g => id.startsWith(`${g}:`));
    return {
        genre: genre ?? null, opportunityIds: models.photography.opportunities.filter(o => !genre || o.genre === genre).map(o => o.id)
    };
}
const editorialTopics: Record<string, string[]> = {
    film: ['film'], composition: ['composition', 'viewpoint'], operation: ['gear', 'viewpoint', 'subject', 'alternative'],
    light: ['light', 'direct', 'night', 'viewpoint'], alternative: ['alternative'], timing: ['subject', 'light', 'night', 'alternative'],
};
export function editorialKnowledgeIssues(id: string, key: string, models: ModelArtifact, knowledge: KnowledgeSelection[]) {
    const scope = editorialScope(id, models);
    const entry = knowledge.find(k => k.key === key && k.genre === scope.genre);
    const topics = editorialTopics[id.split(':')[1]];
    const issues: string[] = [];
    if (!entry || !knowledgeApplies(models, entry) || scope.opportunityIds.some(id => !entry.opportunityIds.includes(id)))
        issues.push('knowledge-scope');
    if (entry && topics && !entry.entry.topics.some(topic => topics.includes(topic))) issues.push('knowledge-topic');
    return issues;
}
export function editorialCopyIssues(value: string, models: ModelArtifact, freeText?: string, policy: JournalProsePolicy = 'legacy') {
    if (policy === 'block-publication') {
        const authored = freeText ?? value;
        const issues = publicationProseIssues(value);
        if (containsFactualQuantity(authored)) issues.push('free-factual-value');
        if (publicationPhysicalClaim(authored)) issues.push('free-physical-claim');
        if (models.photography.risks.some(r => r.code !== 'air-quality') && outdoorInvitation(value, policy)) issues.push('risk-action');
        return issues;
    }
    const factual = new Set(['free-factual-value', 'free-physical-claim']);
    const issues = proseIssues(value).filter(code => freeText === undefined || !factual.has(code));
    if (freeText !== undefined) issues.push(...proseIssues(freeText).filter(code => factual.has(code)));
    if (!/[。！？]$/u.test(value) || value.length < 6) issues.push('incomplete-sentence');
    if (models.photography.risks.some(r => r.code !== 'air-quality') && outdoorInvitation(value)) issues.push('risk-action');
    return issues;
}
export type EditorialFreeText = ReadonlyMap<string, {short: string; full: string}>;
export function validateEditorial(value: unknown, models: ModelArtifact, knowledge: KnowledgeSelection[], freeText?: EditorialFreeText,
    policy: JournalProsePolicy = 'legacy'): string[] {
    const parsed = z.strictObject({
        sections: z.array(CopySchema)
    }).safeParse(value);
    if (!parsed.success)
        return ['editorial-structure'];
    const plan = sectionPlan(models), sections = parsed.data.sections, issues: string[] = [];
    if (sections.length !== plan.length || new Set(sections.map(s => s.id)).size !== plan.length || sections.some(s => !plan.some(p => p.id === s.id)))
        issues.push('section-coverage');
    for (const section of sections) {
        const expected = plan.find(p => p.id === section.id);
        if (!expected)
            continue;
        if (!same(section.factIds, expected.factIds))
            issues.push(`fact-envelope:${section.id}`);
        for (const key of section.knowledgeKeys)
            issues.push(...editorialKnowledgeIssues(section.id, key, models, knowledge).map(code => `${code}:${section.id}`));
        for (const variant of ['short', 'full'] as const) {
            const v = section[variant];
            issues.push(...editorialCopyIssues(v, models, freeText?.get(section.id)?.[variant], policy).map(code => code === 'risk-action' ? `${code}:${section.id}` : `${code}:${section.id}:${variant}`));
        }
        if (policy === 'legacy' && section.short === section.full)
            issues.push(`short-full-duplicate:${section.id}`);
    }
    if (policy === 'legacy') for (const genre of GENRES) {
        const actions = sections.filter(s => s.id.startsWith(`${genre}:`) && !s.id.endsWith(':timing')).map(s => s.full);
        if (new Set(actions).size !== actions.length)
            issues.push(`duplicated-manual:${genre}`);
    }
    return [...new Set(issues)];
}
export function validateAIAnalysis(a: AIAnalysis, models: ModelArtifact, knowledge: KnowledgeSelection[], support: SupportIndex,
    referenceCatalog?: ReturnType<typeof scopedReferenceCatalog>, policy: JournalProsePolicy = 'legacy'): string[] {
    const issues: string[] = [];
    if (a.quantityProtocol) issues.push(...validateAnalysisQuantities(a, models, support, policy));
    const reasonTexts = (kind: 'opportunity' | 'sunset' | 'tradeoff', id: string, legacy: string) =>
        a.quantityProtocol ? a.quantityProtocol.reasons.find(binding=>binding.scope.kind===kind&&binding.scope.id===id)?.blocks.map(block=>block.explanation) ?? [] : [legacy];
    const { facts, factApplies, opportunitySupport, relevantEvidence } = referenceCatalog?.rules ?? analysisReferenceRules(models);
    if (a.referenceVersion) issues.push(...validateScopedReferences(a, models, knowledge, support, undefined, referenceCatalog));
    const evidence = new Set(models.evidence.series.map(series => series.id));
    const windows = models.photography.windows;
    const add = (code: string, scope: string) => issues.push(code, `${code}:${scope}`);
    const resolve = (id: string) => evidence.has(id) ? [id] : support[id] ?? [];
    if (a.opportunities.length !== models.photography.opportunities.length || new Set(a.opportunities.map(o => o.id)).size !== a.opportunities.length)
        add('analysis-opportunity-coverage', `expected=${models.photography.opportunities.length},received=${a.opportunities.length}`);
    for (const opportunity of models.photography.opportunities)
        if (!a.opportunities.some(proposal => proposal.id === opportunity.id)) add('analysis-opportunity-missing', opportunity.id);
    for (const proposal of a.opportunities) {
        const deterministic = models.photography.opportunities.find(opportunity => opportunity.id === proposal.id);
        const ranges = windows.filter(window => window.opportunityId === proposal.id).map(window => window.range);
        const allowed = opportunitySupport(proposal.id, ranges, [...proposal.factIds, ...proposal.factors.flatMap(factor => factor.factIds)]);
        if (!deterministic) add('analysis-opportunity-reference', proposal.id);
        for (const id of proposal.evidenceIds) {
            const underlying = resolve(id);
            if (!underlying.length || underlying.some(id => !evidence.has(id))) add('analysis-evidence-reference', `${proposal.id}/${id}`);
            else if (!relevantEvidence(underlying, ranges, false, allowed)) add('analysis-evidence-scope', `${proposal.id}/${id}`);
        }
        for (const id of proposal.factIds)
            if (!facts.has(id)) add('analysis-fact-reference', `${proposal.id}/${id}`);
            else if (!factApplies(id, proposal.id, ranges)) add('analysis-fact-scope', `${proposal.id}/${id}`);
        for (const key of proposal.knowledgeKeys)
            if (!knowledge.some(entry => entry.key === key && entry.opportunityIds.includes(proposal.id) && knowledgeApplies(models, entry))) add('analysis-knowledge-scope', `${proposal.id}/${key}`);
        for (const text of reasonTexts('opportunity',proposal.id,proposal.reason))
            for (const issue of analysisReasonIssues(text, models, proposal.id, undefined, [...proposal.factIds, ...proposal.factors.flatMap(factor=>factor.factIds)].filter(id=>factApplies(id,proposal.id,ranges)), policy)) add(issue, proposal.id);
        for (const [index, factor] of proposal.factors.entries())
            for (const id of factor.factIds)
                if (!factApplies(id, proposal.id, ranges)) add('factor-fact-reference', `${proposal.id}/factors[${index}]/${id}`);
    }
    if (a.sunset.physicalLevel !== null && models.sunset.overall.level === null) add('unknown-sunset-promoted', 'sunset.physicalLevel');
    for (const id of a.sunset.factIds)
        if (!facts.has(id)) add('sunset-reference', id);
    for (const id of a.sunset.evidenceIds)
        if (!relevantEvidence(resolve(id), models.sunset.evaluationRanges, true, new Set(models.sunset.evidenceIds))) add('sunset-reference', id);
    if (a.sunset.knowledgeKeys.length) add('sunset-knowledge-scope', 'sunset.knowledgeKeys');
    for (const text of reasonTexts('sunset','sunset',a.sunset.reason))
        for (const issue of analysisReasonIssues(text, models, null, undefined, [], policy)) add(issue, 'sunset.reason');
    for (const [index, factor] of a.sunset.factors.entries())
        for (const id of factor.factIds)
            if (!facts.has(id)) add('factor-fact-reference', `sunset/factors[${index}]/${id}`);
    for (const id of a.preferredWindowIds)
        if (!windows.some(window => window.id === id && window.qualification === 'eligible' && !window.short && window.status !== 'past')) add('ineligible-preference', id);
    if (a.tradeoffs.length !== windows.length || new Set(a.tradeoffs.map(tradeoff => tradeoff.windowId)).size !== windows.length)
        add('tradeoff-coverage', `expected=${windows.length},received=${a.tradeoffs.length}`);
    for (const window of windows)
        if (!a.tradeoffs.some(tradeoff => tradeoff.windowId === window.id)) add('tradeoff-missing', window.id);
    for (const tradeoff of a.tradeoffs) {
        const window = windows.find(window => window.id === tradeoff.windowId);
        if (!window) add('tradeoff-window-reference', tradeoff.windowId);
        for (const id of tradeoff.factIds)
            if (!facts.has(id) || window && !factApplies(id, window.opportunityId, [window.range])) add('tradeoff-fact-reference', `${tradeoff.windowId}/${id}`);
        for (const text of reasonTexts('tradeoff',tradeoff.windowId,tradeoff.reason))
            for (const issue of analysisReasonIssues(text, models, window?.opportunityId ?? null, window ? [window.range] : [], window ? tradeoff.factIds.filter(id=>factApplies(id,window.opportunityId,[window.range])) : [], policy)) add(issue, tradeoff.windowId);
    }
    return [...new Set(issues)];
}

export function checkJournal(body: JournalContent, models: ModelArtifact, fusion: z.infer<typeof FusionSchema>, ai: AIAnalysis | null,
    knowledge: KnowledgeSelection[], freeText?: EditorialFreeText, policy: JournalProsePolicy = 'legacy') {
    const issues: string[] = [];
    if (!JournalContentSchema.safeParse(body).success)
        issues.push('content-structure');
    const baseline = createFoundation(models, fusion, knowledge, body.knowledgeCoverage);
    const immutable = (b: JournalContent) => {
        const value = structuredClone(b);
        value.mode = 'foundation';
        for (const c of allCopies(value)) {
            c.short = '';
            c.full = '';
            c.factIds = [];
            c.knowledgeKeys = [];
        }
        return value;
    };
    if (!same(immutable(body), immutable(baseline)))
        issues.push('immutable-fact-risk-time-envelope');
    if (!same(fusion, fuseJournalAnalysis(models.photography, models.sunset, ai, fusion.parameters)))
        issues.push('fusion-boundary');
    if (body.mode === 'ai')
        issues.push(...validateEditorial({
            sections: allCopies(body)
        }, models, knowledge, freeText, policy));
    // Every public factual/metadata and deterministic sentence is scanned too.
    if (policy === 'legacy' && journalDefensiveDisclaimer(JSON.stringify(body)))
        issues.push('defensive-disclaimer');
    if (models.photography.risks.some(r => r.code !== 'air-quality'))
        for (const c of allCopies(body))
            if (policy === 'block-publication'
                ? [c.short, c.full].some(value => outdoorInvitation(value, policy))
                : outdoorInvitation(`${c.short}${c.full}`))
                issues.push('foundation-risk-action');
    for (const c of allCopies(body))
        for (const variant of ['short', 'full'] as const)
            if (!renderJournalCopy(body, c, variant).trim())
                issues.push('empty-export');
    if (knowledge.some(k => !knowledgeApplies(models, k)))
        issues.push('knowledge-inapplicable');
    return {
        version: JOURNAL_VALIDATOR_VERSION, passed: issues.length === 0, issues: [...new Set(issues)]
    };
}
