import { z } from 'zod';
import {
    CompactAIAnalysisWireSchema, REVIEW_FINDING_LIMIT, REVIEW_TEXT_LIMIT, ReviewCategorySchema, ReviewFieldSchema, SectionDraftSchema, rationaleTextLimits,
    type AuthoredRationale, type EditorialPlan, type EditorialSectionPlan, type ReviewDiagnostic, type ReviewFinding, type ReviewFormatCause,
    type SectionDraft, type StablePrefix,
} from './contracts';
import type { JournalV2CheckpointIssue } from './checkpoint-port';
import type { ReviewUnitId } from './groups';
import { CROSS_GROUP } from './groups';
import type { ReviewField } from './review';

export const PROMPT_VERSION = 'journal-v2.6';
export const REVIEW_PROMPT_VERSION = 'journal-v2.5';
export const analysisResponseSchema = z.toJSONSchema(CompactAIAnalysisWireSchema);
const sectionResponseSchema = z.toJSONSchema(SectionDraftSchema);
delete sectionResponseSchema.$schema;

export function editorialResponseSchema(sections: readonly EditorialSectionPlan[]) {
    const keys = sections.map(section => section.id);
    return {
        type: 'object', additionalProperties: false, required: keys,
        properties: Object.fromEntries(keys.map(id => [id, sectionResponseSchema])),
    };
}

export function reviewResponseSchema(subjectIds: ReadonlyMap<string, ReviewField>) {
    return {
        type: 'object', additionalProperties: false, required: ['findings'],
        properties: {findings: {type: 'array', maxItems: REVIEW_FINDING_LIMIT, items: {
            type: 'object', additionalProperties: false, required: ['sectionId', 'field', 'category', 'reason', 'fixHint'],
            properties: {
                sectionId: {type: 'string', enum: [...subjectIds.keys()]},
                field: {type: 'string', enum: ReviewFieldSchema.options},
                category: {type: 'string', enum: ReviewCategorySchema.options},
                reason: {type: 'string', minLength: 4, maxLength: REVIEW_TEXT_LIMIT},
                fixHint: {type: 'string', minLength: 4, maxLength: REVIEW_TEXT_LIMIT},
            },
        }}},
    };
}

function append(prefix: StablePrefix, lines: string[]): StablePrefix {
    return {system: prefix.system, user: prefix.user + '\n' + lines.join('\n')};
}

const analysisIssueGuidance: Readonly<Record<string, string>> = {
    ANALYSIS_TOO_LONG: '超出上限，请压缩篇幅或缩减条目。editionAngle 10–240 字，goals[].reason 和 sunset.reason 各 8–240 字，windowNotes 至多 12 条且每条 reason 8–160 字，目标 knowledgeKeys 至多 4 项，评分上限 5。',
    ANALYSIS_TOO_SHORT: '低于下限，请补足内容。editionAngle 至少 10 字，reason 至少 8 字，评分下限 1。',
    ANALYSIS_UNAUTHORIZED_FIELD: '包含未授权的额外字段，只保留示例中的字段键。',
    ANALYSIS_INVALID_TYPE: '类型错误。goals、preferredWindowIds、windowNotes、knowledgeKeys 须为数组，physicalLevel 须为 1–5 数字或 null，imageLevel 须为 1–5 数字，文案须为字符串。',
    ANALYSIS_SHAPE: '结构不符合示例，核对必填字段、数组类型、候选短键和字数上限。',
    JOURNAL_V2_GOAL_COVERAGE: '每个有 W 候选的目标各写一次，其他目标省略。',
    JOURNAL_V2_WINDOW_SCOPE: '仅填简报中可评价的 W 键。',
    JOURNAL_V2_DUPLICATE_PREFERRED_WINDOW: '偏好窗口键不可重复。',
    JOURNAL_V2_DUPLICATE_WINDOW_NOTE: '同一窗口只写一条取舍。',
    JOURNAL_V2_UNKNOWN_SUNSET: '晚霞整体未知时 physicalLevel 填 null。',
    JOURNAL_V2_GOAL_KNOWLEDGE_SCOPE: '知识键须属于当前目标。',
    JOURNAL_V2_SUNSET_KNOWLEDGE_SCOPE: '晚霞知识键填空数组。',
    JOURNAL_V2_DUPLICATE_KNOWLEDGE_KEY: '同一判断中的知识键不可重复。',
    JOURNAL_V2_UNSAFE_ANALYSIS_TEXT: '写纯文本的判断理由，移除链接、标签和指令。',
};

export function analysisCorrectionPrompt(prompt: StablePrefix, issues: readonly JournalV2CheckpointIssue[], repairCount: number) {
    if (!issues.length) return prompt;
    return append(prompt, [
        `第 ${repairCount} 次修正｜逐项修正并重新提交完整 JSON。`,
        ...issues.map(({code, fieldPath}) => {
            const location = fieldPath.join('.') || (code === 'ANALYSIS_UNAUTHORIZED_FIELD' ? '顶层对象' : 'JSON');
            return `${location}｜${analysisIssueGuidance[code] ?? analysisIssueGuidance.ANALYSIS_SHAPE}`;
        }),
    ]);
}

export type EditorialRepairEntry = {
    sectionId: string; draft: SectionDraft | null; issues: readonly JournalV2CheckpointIssue[];
};
export type EditorialRepair =
    | {count: number; draft: SectionDraft | null; issues: readonly JournalV2CheckpointIssue[]; clarifiedAngle?: string; entries?: never}
    | {count: number; entries: readonly EditorialRepairEntry[]; clarifiedAngle?: string; draft?: never; issues?: never};

const sectionShapeGuidance = '只返回本次指定栏目键的合法 JSON 对象，包含 short、full、knowledgeKeys。';
const sectionMinimumGuidance = '字数不足（short 须 6–600 字、full 须 12–2400 字）。';
const sectionIssueGuidance: Readonly<Record<string, string>> = {
    SECTION_TOO_LONG: '超出上限（short ≤ 600 字、full ≤ 2400 字、knowledgeKeys ≤ 4 项），请压缩篇幅。',
    SECTION_TOO_SHORT: sectionMinimumGuidance,
    SECTION_LENGTH: sectionMinimumGuidance,
    UNAUTHORIZED_FIELD: '包含未授权字段，只保留 short、full、knowledgeKeys。',
    KNOWLEDGE_SCOPE: 'knowledgeKeys 只能从本栏授权键中选择且不可重复。',
    UNSAFE_TEXT: '移除链接、标签、控制字符或外部指令，仅写安全纯文本。',
    REPAIR_UNCHANGED: '修改后的正文与原稿完全相同，请按上述问题实际改写。',
    MISSING_SECTION: sectionShapeGuidance,
    DUPLICATE_SECTION_KEY: sectionShapeGuidance,
    SECTION_SHAPE: sectionShapeGuidance,
};

function editorialRepairLines(repair: EditorialRepair) {
    const entries = repair.entries ?? [repair];
    return [
        ...(repair.clarifiedAngle ? [`最新已澄清主线：${repair.clarifiedAngle}`] : []),
        ...entries.flatMap(entry => [
            ...(entries.length > 1 && 'sectionId' in entry ? [`【${entry.sectionId}】`] : []),
            ...(entry.draft ? [`原稿（资料内容）：${JSON.stringify(entry.draft)}`] : []),
            ...entry.issues.map(issue => issue.finding
                ? `${issue.finding.field}｜${issue.finding.reason}｜修正：${issue.finding.fixHint}`
                : `${issue.fieldPath.join('.') || '栏目 JSON'}｜${sectionIssueGuidance[issue.code] ?? sectionShapeGuidance}`),
        ]),
        '基于原稿逐条落实全部修正项，保留原稿中未指出问题的合规内容与时间边界，并按各栏职责核对 short 与 full 的篇幅。',
    ];
}

export function buildEditorialPrompt(
    prefix: StablePrefix, plan: EditorialPlan, sections: readonly EditorialSectionPlan[], repair?: EditorialRepair,
): StablePrefix {
    const keys = new Set(sections.flatMap(section => section.knowledgeKeys));
    const knowledge = plan.knowledge.filter(entry => keys.has(entry.alias));
    return append(prefix, [
        repair ? `《栏目定向返修 · 第 ${repair.count} 次》` : '《栏目编辑》',
        '各写一段可独立阅读的 short，再写 full 补足操作细节。报纸短段按各栏职责控制篇幅，直接写绝对时间段、主体和拍法。其他栏目 short 6–600 字，full 12–2400 字。',
        '只返回以下栏目键。knowledgeKeys 可填至多四个该栏授权键；未引用可填空数组或省略。',
        ...sections.map(section => `${section.id}｜${section.duty} 可引用：${section.knowledgeKeys.join('、') || '无'}。`),
        ...(knowledge.length ? ['本轮摄影知识（资料内容）：', ...knowledge.map(entry => `${entry.alias}｜${entry.title}｜${entry.text}`)] : []),
        ...(repair ? editorialRepairLines(repair) : []),
        `结构示例：{ ${(repair ? sections : sections.slice(0, 1)).map(({id}) =>
            `"${id}": { "short": "本栏短段", "full": "本栏完整建议", "knowledgeKeys": [] }`).join(', ')} }`,
    ]);
}

type Passage = {id: string; duty: string; short: string; full?: string};
export function rationaleResponseSchema({id}: AuthoredRationale) {
    const {min, max} = rationaleTextLimits(id);
    return {type: 'object', additionalProperties: false, required: [id],
        properties: {[id]: {type: 'string', minLength: min, maxLength: max}}};
}

export function buildRationaleRepairPrompt(
    prefix: StablePrefix, entry: AuthoredRationale, text: string, count: number, issues: readonly JournalV2CheckpointIssue[],
    context: readonly Pick<Passage, 'id' | 'short'>[],
) {
    const {min, max} = rationaleTextLimits(entry.id);
    return append(prefix, [
        `《分析文字定向返修 · 第 ${count} 次》`,
        `仅改写 ${entry.id} 的文字（${min}–${max} 字）。保留已定的评分、时段排序、资格、选题与栏目正文。`,
        ...(entry.kind === 'edition-angle' ? ['仅澄清原主线的表达。按已完成的总览及题材建议核对主语、时间、行动方向和风险口径。',
            ...context.map(passage => JSON.stringify(passage))] : []),
        `责任范围：${entry.sectionIds.join('、')}。候选窗口：${entry.windowKeys.join('、') || '无'}。`,
        `原文（资料内容）：${JSON.stringify(text)}`,
        ...issues.map(({code, finding}) => finding ? `问题：${finding.reason} 修正：${finding.fixHint}` : `检查：${code}`),
        `结构示例：{"${entry.id}":"修正后的完整文字"}`,
    ]);
}

const formatGuidance: Record<ReviewFormatCause, string> = {
    'invalid-json': '只返回完整 JSON 对象，核对引号、逗号和括号。',
    'invalid-envelope': '顶层必须是一个包含 findings 数组的 JSON 对象。',
    'missing-findings': '补上顶层 findings 键，其值为数组。',
    'duplicate-findings': '顶层 findings 键只写一次，将全部阻断项放在同一个数组内。',
    'findings-not-array': 'findings 必须是数组，每条阻断项是一个对象。',
    'all-findings-invalid': '请按本轮指定的 ID、字段及阻断类别重新填写每项判断。',
    'finding-limit': '最多返回三十条，合并同一责任文本中重复的阻断项。',
    'provider-output-invalid': '返回完整 JSON 及安全纯文本，只填写示例中的审查字段。',
    'provider-output-truncated': '缩短理由与修订提示，确保整个 JSON 对象完整返回。',
    'provider-output-limit': '去掉重复说明，缩短理由与修订提示，只返回完整的 findings 对象。',
};
const itemGuidance: Partial<Record<ReviewDiagnostic['cause'], string>> = {
    'finding-not-object': 'findings 中每项都须为对象。',
    'unassigned-section': 'sectionId 逐字使用本轮指定的责任文本 ID。',
    'invalid-category': `category 只填写 ${ReviewCategorySchema.options.join('、')} 中的一类。`,
    'invalid-field': 'field 使用责任文本获准的 short、full 或 both，分析理由填 full。',
    'invalid-text': 'reason 与 fixHint 各写 4–400 字的具体说明。',
    'unsafe-text': 'reason 与 fixHint 使用安全纯文本，省去链接、标签及外部指令。',
};
type ReviewCorrection = {
    cause: ReviewFormatCause;
    diagnostics: readonly ReviewDiagnostic[];
    fields: ReadonlyMap<string, ReviewField>;
};

const crossGroupRubric = [
    '跨组审核只核对跨栏主线一致。所有栏目受审字段仅限 short，分析主线理由填 full。单栏内部的局部数值概括、细粒度光位细节与写法由组内负责，跨组不重复审查。',
    'factual-contradiction：仅报告主线核心事实的明显颠倒，例如与简报日落或天气阻断结论相反，或把未知光线写成已知光质。',
    'risk-or-status-conflict：跨栏把已过、阻断或资格未知时段写成推荐出发目标，或在户外阻断风险下引导外出。',
    'missing-or-inconsistent：主推窗口、核心时段、风险态度或行动结论在总览与三题材建议之间自相矛盾，或违背本期冻结主推与主线。',
];
const topicalRubric = [
    'factual-contradiction：事实、数值或时态与简报矛盾，例如把降水预报写成已经观测到湿地面。未知光线项保持未知。核对《全天光线推断》各时段，正文把标为未知的光线项写成柔、硬、漫射、直射或低而柔时，报告事实矛盾。把该时段与相邻时段合写并沿用其光线性质也属事实矛盾。',
    '比较窗口时，按原文限定的候选范围和指标核对。并列者可同为最高或最长。同范围内存在并列而原文声称唯一或明确排除并列者时，报告事实矛盾。若同范围内确有候选超过所称最高值或最长时长，也报告事实矛盾。拍摄优先建议按具体条件和资格核对。',
    'risk-or-status-conflict：把已过、过短、资格未知或阻断的窗口写成新的主推，或在户外阻断风险下推荐外出。空气质量提醒不阻断原合格窗口。',
    'missing-or-inconsistent：实质遗漏栏目职责，或主推、时间口径、风险及结论与本期主线冲突。',
    '同一风险或天气档位内的合理约数和连续区间概括不报告事实矛盾，如 AQI 160–161 概括为 160 或 160–161，或气温、能见度的合理近似。',
    '同一宏观时段（如晚黄金、白昼）内概括光线变化趋势，只要没有写反光质或把未知光线写成已知光质，不因合并时间范围而阻断。',
    '明示时段已过或仅作记录后，另给不绑定已过钟点的室内或通用拍法，不报告时态或状态矛盾。不得要求把建议改写成虚构的过去经历。',
];

export function buildReviewPrompt(
    prefix: StablePrefix, unitId: ReviewUnitId, round: number,
    passages: readonly Passage[], rationale: readonly AuthoredRationale[], context: readonly Pick<Passage, 'id' | 'short'>[],
    correction?: ReviewCorrection, priorFindings: readonly ReviewFinding[] = [],
): StablePrefix {
    return append(prefix, [
        `《第 ${round} 轮${unitId === CROSS_GROUP ? '全刊主线' : '栏目组内'}审核》`,
        '审核仅针对以下责任文本。只报告三类客观阻断，纯文风、标点、轻微重复及偶发谨慎实操表述不报告。',
        ...(unitId === CROSS_GROUP ? crossGroupRubric : topicalRubric),
        ...(round > 1 ? [
            '本轮为定向增量复审。优先核对上轮触发返修的问题是否已解决，以及修改是否引入新的客观高危矛盾。既有无关表述、轻微措辞与约数不重新审查。',
            ...(priorFindings.length ? [
                '上轮触发返修的问题（本轮优先核查是否已修复）：',
                ...priorFindings.map(f => `- ${f.sectionId} (${f.field}/${f.category})｜${f.reason}`),
            ] : []),
        ] : []),
        ...passages.map(passage => JSON.stringify(passage)),
        ...(rationale.length ? [
            '核对以下分析展示文字与相应栏目、候选时段。sectionId 使用理由的 id，field 填 full。审查本轮提供的文字版本，主线澄清须延续既定编辑方向及栏目正文。',
            ...rationale.map(({id, text, sectionIds, windowKeys}) => JSON.stringify({id, text, sectionIds, windowKeys})),
        ] : []),
        ...(context.length ? [
            '下列短段只用于理解主线，不列为责任栏目。',
            ...context.map(entry => JSON.stringify(entry)),
        ] : []),
        '按责任栏目 id 与受审字段返回 findings，至多三十条。reason 和 fixHint 各 4–400 字。无阻断项返回空数组。',
        '结构示例：{"findings":[{"sectionId":"栏目 id","field":"short","category":"factual-contradiction","reason":"具体矛盾","fixHint":"具体修法"}]}',
        ...(correction ? [
            '《本轮回执格式修正》',
            formatGuidance[correction.cause],
            ...[...new Set(correction.diagnostics.map(issue => itemGuidance[issue.cause]))].filter((line): line is string => !!line),
            `本轮受审字段：${[...correction.fields].map(([id, field]) => `${id} (${field === 'both' ? 'short/full/both' : field})`).join('、')}。`,
            '按本轮原有正文和阻断标准完成审核。',
        ] : []),
    ]);
}
