import { z } from 'zod';
import { projectFusedWindows } from '../../../../domain/photography/fusion';
import { rangeText } from '../../../../content/journal';
import { digest } from '../../store/contracts';
import { FactSchema, FusionSchema, type ModelArtifact } from '../contracts';
import { EvidenceOpportunitySchema, EvidenceWindowSchema } from '../model-schemas';
import { BLOCK_VERSIONS, assertBlockManifest, sectionKey, sortedUnique, stableCompare, type BlockManifest, type BlockKey, type BlockSpec } from './manifest';

export const EDITORIAL_STYLE = {
    version: 'journal-editorial-style-v1',
    voice: '中文摄影日刊。用具体主体、站位、取景、动作和取舍写完整句。短文独立成篇，全文增加本栏细节。',
    terms: {
        main: '主推', waiting: '备选', past: '当天记录', unknown: '未知',
        forecast: '预报', calculation: '天文计算', inference: '摄影推断', astronomicalGolden: '黄金时段',
    },
    boundaries: [
        '黄金时段是天文计算标签。直射、漫射、反差、通透与晚霞等级分别取各自事实。',
        '降水预报与地表状态分别表达。积水和倒影的拍法写成条件动作。',
        '阻断风险下安排室内拍摄。缺值保留未知。写具体判断与行动，删去免责尾句。',
    ],
} as const;

export function createAnalysisFactSheet(manifest: BlockManifest, models: ModelArtifact) {
    assertBlockManifest(manifest);
    const {evidence, photography, sunset} = models;
    if (evidence.id !== manifest.models.weather || photography.inputHash !== manifest.models.photography
        || sunset.input.hash !== manifest.models.sunset || digest(models.solar) !== manifest.models.solar)
        throw new Error('block-fact-sheet-identity');
    const coverageGroups = new Map<string, {ranges: ModelArtifact['evidence']['actualCoverage'][number]['ranges']; seriesCount: number}>();
    for (const {ranges} of evidence.actualCoverage) {
        const key = JSON.stringify(ranges);
        const group = coverageGroups.get(key);
        if (group) group.seriesCount++;
        else coverageGroups.set(key, {ranges, seriesCount: 1});
    }
    const shared = {
        version: BLOCK_VERSIONS.factSheet, target: manifest.target, timeZone: manifest.timeZone, asOf: manifest.asOf,
        range: evidence.requestedRange, state: photography.state, sunsetState: sunset.state,
        risks: photography.risks, unknowns: sortedUnique(photography.unknowns), coverage: [...coverageGroups.entries()].sort(([a], [b]) => stableCompare(a, b)).map(([, group]) => group),
        terms: EDITORIAL_STYLE.terms,
    };
    const identity = {models: manifest.models, evidenceId: manifest.run.evidenceId, configurationVersion: manifest.configuration.version,
        corpusIdentity: manifest.knowledge.corpusIdentity, selectionDigest: manifest.knowledge.selectionDigest};
    return {shared, identity, factSheetDigest: digest({shared, identity})};
}
export type AnalysisFactSheet = ReturnType<typeof createAnalysisFactSheet>;

const windowClaim = z.strictObject({
    id: z.string(), windowId: z.string(), opportunityId: z.string(), genre: EvidenceOpportunitySchema.shape.genre,
    act: z.enum(['recommend', 'wait', 'review', 'avoid', 'conditional']),
    status: EvidenceWindowSchema.shape.status, qualification: EvidenceWindowSchema.shape.qualification,
    range: EvidenceWindowSchema.shape.range, remainingRange: EvidenceWindowSchema.shape.remainingRange,
    blockers: z.array(z.string()), factIds: z.array(z.string()), rendered: z.string(),
});
export type WindowClaim = z.infer<typeof windowClaim>;
const dutySchema = z.strictObject({
    question: z.string(), owns: z.string(), deferTo: z.array(z.string()),
    factIds: z.array(z.string()), claimIds: z.array(z.string()), opportunityIds: z.array(z.string()),
});
export type EditorialDuty = z.infer<typeof dutySchema>;
const publicPlan = z.strictObject({
    main: z.string().nullable(), genreMain: z.array(z.string()), state: z.enum(['main', 'no-main']),
    timeZone: z.literal('Asia/Shanghai'), asOf: z.string(), termsVersion: z.literal(EDITORIAL_STYLE.version),
    editionAngle: z.string(),
});
const planSchema = z.strictObject({
    version: z.literal(BLOCK_VERSIONS.editorial), factSheetDigest: z.string(), fusionDigest: z.string(),
    publicPlan, claims: z.record(z.string(), windowClaim),
    opportunityJudgments: z.array(FusionSchema.shape.opportunities.element),
    sunsetJudgment: FusionSchema.shape.sunset,
    duties: z.record(z.string(), dutySchema),
    authorityFacts: z.array(FactSchema),
});
export const EditorialPlanSchema = planSchema.extend({planDigest: z.string().regex(/^[a-f0-9]{64}$/u)});
export type EditorialPlan = z.infer<typeof EditorialPlanSchema>;

const duties = {
    headline: ['今天最适合怎么拍？', '整期最值得尝试的画面和总体结论。', ['lead', 'timeline']],
    lead: ['怎样组织今天的拍摄？', '按主线串起各题材和具体替代条件。', ['headline', 'timeline']],
    light: ['光线如何改变画面层次？', '全日光线顺序、明暗关系和布光取舍。', ['timeline', 'sunset']],
    timeline: ['何时主拍、等待或回顾？', '按窗口所属题材交代主推、备选、已过和阻断。', ['lead']],
    sunset: ['怎样利用晚霞的方向和局部变化？', '晚霞整体、局部峰值、窗口与具体取景取舍。', ['timeline']],
    advice: ['本题材今天优先拍什么？', '本题材的总体主体、行动和取舍。', ['timing', 'composition', 'operation']],
    goal: ['怎样拍好这个目标？', '专属于该目标的主体、站位与条件。', ['advice', 'timing']],
    timing: ['怎样安排本题材的拍摄时机？', '本题材进场、转场与拍摄顺序。', ['advice', 'light', 'alternative']],
    composition: ['怎样取景才能说明主体关系？', '前后景、边缘、尺度和背景的处理。', ['light', 'operation']],
    operation: ['到机位之后怎样拍？', '对焦、持机和操作顺序。', ['composition', 'film']],
    film: ['胶片怎样组织明暗和颜色？', '彩色负片或黑白胶片的画面表现和取舍。', ['light', 'operation']],
    alternative: ['主计划受限时怎样换拍法？', '不利条件下具体可拍的替代主体与位置。', ['advice', 'timing']],
} as const;

export function createEditorialPlan(manifest: BlockManifest, models: ModelArtifact, facts: AnalysisFactSheet, fusionInput: z.infer<typeof FusionSchema>): EditorialPlan {
    if (facts.factSheetDigest !== createAnalysisFactSheet(manifest, models).factSheetDigest) throw new Error('editorial-fact-sheet');
    const fusion = FusionSchema.parse(fusionInput);
    const {photography} = models;
    if (fusion.opportunities.length !== photography.opportunities.length ||
        new Set(fusion.opportunities.map(item => item.id)).size !== photography.opportunities.length ||
        fusion.opportunities.some(item => !photography.opportunities.some(o => o.id === item.id)) ||
        fusion.sunset.modelLevel !== models.sunset.overall.level || fusion.sunset.modelLevel === null && fusion.sunset.physicalScore !== null)
        throw new Error('editorial-fusion-authority');
    const fused = projectFusedWindows(photography, fusion);
    const knownWindows = new Map(fused.map(window => [window.id, window]));
    const sets = [fusion.mainWindowIds, fusion.waitingWindowIds, fusion.recordWindowIds];
    const selected = sets.flat();
    if (selected.length !== new Set(selected).size || selected.some(id => !knownWindows.has(id)) ||
        fused.some(window => (window.status === 'past') !== fusion.recordWindowIds.includes(window.id) ||
            (window.selection === 'main' || window.selection === 'waiting') &&
            (window.qualification !== 'eligible' || window.remainingRange === null || window.short ||
                (window.selection === 'waiting' && window.status !== 'future'))))
        throw new Error('editorial-window-authority');
    const ordered = [...fused].sort((a, b) => Date.parse(a.range.start) - Date.parse(b.range.start) || stableCompare(a.id, b.id));
    const claims = Object.fromEntries(ordered.map(window => {
        const act = window.status === 'past' ? 'review' : window.qualification === 'blocked' ? 'avoid' :
            window.selection === 'main' ? 'recommend' : window.selection === 'waiting' ? 'wait' : 'conditional';
        const id = `claim:${act}:${window.id}`;
        const title = photography.opportunities.find(o => o.id === window.opportunityId)!.title;
        const times = rangeText(window.remainingRange ?? window.range);
        const rendered = {
            recommend: `${title}主推时段为${times}。`,
            wait: `${title}备选时段为${times}。`,
            review: `${title}的${times}时段已结束，列入当天记录。`,
            avoid: `${times}的${title}停止推荐。`,
            conditional: `${title}的${times}时段${window.qualification === 'unknown' ? '天气风险资格未知' : window.short ? '为短时机会' : '列入候选'}。`,
        }[act];
        return [id, {id, act, windowId: window.id, opportunityId: window.opportunityId, genre: window.genre, status: window.status,
            qualification: window.qualification, range: window.range, remainingRange: window.remainingRange,
            blockers: sortedUnique(window.blockers), factIds: [window.id], rendered} satisfies WindowClaim];
    }));
    const byWindow = new Map(Object.values(claims).map(claim => [claim.windowId, claim]));
    const mainClaims = fusion.mainWindowIds.map(id => byWindow.get(id)!.id);
    const main = mainClaims[0] ?? null;
    const publicPlan: z.infer<typeof planSchema>['publicPlan'] = {
        main, genreMain: mainClaims, state: main ? 'main' : 'no-main', timeZone: manifest.timeZone, asOf: manifest.asOf,
        termsVersion: EDITORIAL_STYLE.version,
        editionAngle: main ? claims[main].rendered : '本期无主推窗口。',
    };
    const sections = manifest.blocks.filter(block => block.kind === 'section');
    const sectionIds = new Set(sections.map(block => block.objectId));
    const assignments: [string, EditorialDuty][] = sections.map(block => {
        const [prefix, suffix] = block.objectId.split(':');
        const role = prefix === 'goal' ? 'goal' : suffix ?? prefix;
        if (!Object.hasOwn(duties, role)) throw new Error('editorial-duty-coverage');
        const [question, owns, handoff] = duties[role as keyof typeof duties];
        const deferTo = handoff.map(owner => block.genre && (owner === 'advice' || MANUAL_ROLES.has(owner)) ? `${block.genre}:${owner}` : owner);
        if (deferTo.some(id => !sectionIds.has(id))) throw new Error('editorial-duty-owner');
        const scopedClaims = ['headline', 'lead', 'timeline'].includes(block.objectId) || role === 'goal' || ['advice', 'timing', 'alternative'].includes(role)
            ? Object.values(claims).filter(claim => block.windowIds.includes(claim.windowId)).map(claim => claim.id) : [];
        const duty = {question, owns, deferTo: deferTo.map(sectionKey), factIds: block.factIds, claimIds: scopedClaims, opportunityIds: block.opportunityIds};
        return [block.blockKey, duty];
    });
    const authorityFacts: EditorialPlan['authorityFacts'] = [
        {id: 'day', kind: 'data-state', text: `${manifest.target.localDate}，天气覆盖${rangeText(facts.shared.range)}。`, evidenceIds: [], range: facts.shared.range},
        ...facts.shared.risks.map((risk, index) => ({id: `risk:${index}`, kind: 'forecast' as const, text: risk.message,
            evidenceIds: [...risk.sourceIds], range: {start: risk.start, end: risk.end}})),
    ];
    const plan = planSchema.parse({version: BLOCK_VERSIONS.editorial, factSheetDigest: facts.factSheetDigest, fusionDigest: digest(fusion),
        publicPlan, claims, opportunityJudgments: [...fusion.opportunities].sort((a, b) => stableCompare(a.id, b.id)), sunsetJudgment: fusion.sunset, duties: Object.fromEntries(assignments), authorityFacts});
    return {...plan, planDigest: digest(plan)};
}
const MANUAL_ROLES = new Set(['timing', 'light', 'composition', 'operation', 'film', 'alternative']);

export function canWriteEditorialClaim(plan: EditorialPlan, block: BlockSpec, id: string) {
    const claim = plan.claims[id];
    return !!claim && plan.duties[block.blockKey]?.claimIds.includes(id) &&
        (block.objectId !== 'headline' || claim.act !== 'recommend' || id === plan.publicPlan.main);
}

export function editorialSlice(plan: EditorialPlan, block: BlockSpec) {
    const duty = plan.duties[block.blockKey];
    if (block.kind !== 'section' || !duty) throw new Error('editorial-slice-missing');
    const relevant = [...duty.claimIds, ...plan.publicPlan.genreMain];
    return {
        duty, judgments: {
            opportunities: plan.opportunityJudgments.filter(item => duty.opportunityIds.includes(item.id)).map(item => ({
                id: item.id, modelLevel: item.modelLevel, physicalScore: item.physicalScore,
                imageScore: item.imageScore, rankingScore: item.rankingScore, reason: item.reason,
            })),
            sunset: block.objectId === 'sunset' ? {modelLevel: plan.sunsetJudgment.modelLevel, physicalScore: plan.sunsetJudgment.physicalScore, reason: plan.sunsetJudgment.reason} : null,
        },
        claims: Object.fromEntries([...new Set(relevant)].map(id => {
            if (!Object.hasOwn(plan.claims, id)) throw new Error('editorial-claim-missing');
            return [id, plan.claims[id]];
        })),
    };
}

export function assertEditorialPlan(plan: EditorialPlan, expectedSections: readonly BlockKey[]) {
    const {planDigest, ...canonical} = EditorialPlanSchema.parse(plan);
    if (digest(canonical) !== planDigest || Object.keys(plan.duties).length !== expectedSections.length
        || expectedSections.some(key => !Object.hasOwn(plan.duties, key))) throw new Error('editorial-plan-identity');
}
