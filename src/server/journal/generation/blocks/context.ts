import { z } from 'zod';
import type { SiteModelRequest } from '../../model';
import { completionBody } from '../../model/http';
import { digest } from '../../store/contracts';
import type { BlockCatalog, BlockCatalogs, CatalogEntry } from './catalog';
import { assertEditorialPlan, canWriteEditorialClaim, editorialSlice, EDITORIAL_STYLE, type AnalysisFactSheet, type EditorialPlan } from './editorial-plan';
import { BLOCK_VERSIONS, assertBlockManifest, sortedUnique, stableCompare, type BlockKey, type BlockManifest, type BlockSpec, type BlockStage, type PlanningConfig } from './manifest';
import { batchDraftSchema, BlockIssueSchema, type BlockIssue } from './wire';

export type AcceptedBlockSummary = {revisionDigest: string; summary: unknown};
export type RepairContext = {
    parentDigest: string; original: unknown; issues: BlockIssue[]; commonCause?: string;
};
type BlockContext = {
    block: BlockSpec; catalog: BlockCatalog;
    editorial: ReturnType<typeof editorialSlice> | null;
    claimKeys: Record<string, string>;
    dependencies: Record<string, AcceptedBlockSummary>;
    repair: RepairContext | null;
    contextDigest: string; consumptionDigest: string | null;
};
export type GroupContext = {
    version: typeof BLOCK_VERSIONS.context;
    promptVersion: typeof BLOCK_VERSIONS.analysisPrompt | typeof BLOCK_VERSIONS.editorialPrompt;
    generationRunId: string;
    configurationVersion: number;
    deadlineMs: number;
    groupId: string;
    stage: BlockStage;
    editionPlanDigest: string | null;
    factSheetDigest: string;
    shared: {facts: AnalysisFactSheet['shared']; plan: EditorialPlan['publicPlan'] | null; style: typeof EDITORIAL_STYLE};
    blocks: BlockContext[];
    entries: Record<string, CatalogEntry>;
    planningOnly: boolean;
    recordDigest: string;
};

const stagePromptVersion = (stage: BlockStage) => stage === 'analysis' ? BLOCK_VERSIONS.analysisPrompt : BLOCK_VERSIONS.editorialPrompt;
type ContextOptions = {
    accepted?: Readonly<Record<string, AcceptedBlockSummary>>;
    repairs?: Readonly<Record<string, RepairContext>>;
    plan?: EditorialPlan;
    /** Allows estimating an unborn editorial stage. Requests made from these
     * contexts cannot be passed to the model. Use verified envelope evidence. */
    planningOnly?: boolean;
};

export function createGroupContexts(manifest: BlockManifest, source: BlockCatalogs, factSheet: AnalysisFactSheet,
    keys: readonly BlockKey[], options: ContextOptions = {}): GroupContext[] {
    assertBlockManifest(manifest);
    const byKey = new Map(manifest.blocks.map(block => [block.blockKey, block]));
    const selected = new Set(keys);
    if (selected.size !== keys.length || keys.some(key => !byKey.has(key))) throw new Error('block-context-keys');
    const {plan, repairs = {}, accepted = {}, planningOnly = false} = options;
    const expected = manifest.blocks.filter(b => b.kind === 'section').map(b => b.blockKey);
    if (plan) assertEditorialPlan(plan, expected);
    if (Object.keys(repairs).some(key => !selected.has(key as BlockKey))) throw new Error('block-repair-grant');
    const {factSheetDigest, ...frozenSheet} = factSheet;
    if (digest(frozenSheet) !== factSheetDigest) throw new Error('block-fact-sheet-digest');
    return manifest.groups.flatMap(group => {
        const groupKeys = group.blockKeys.filter(key => selected.has(key));
        if (!groupKeys.length) return [];
        const editing = group.stage === 'editorial';
        const promptVersion = stagePromptVersion(group.stage);
        if (editing && !plan && !planningOnly) throw new Error('block-editorial-plan-required');
        const shared = {facts: factSheet.shared, plan: editing ? plan?.publicPlan ?? null : null, style: EDITORIAL_STYLE};
        const blocks = groupKeys.map(key => {
            const block = byKey.get(key)!;
            const catalog = source.catalogs[key];
            if (!catalog) throw new Error('block-catalog-required');
            const dependencies = Object.fromEntries(block.dependencies.flatMap(dependency => {
                const revision = accepted[dependency];
                if (revision && !/^[a-f0-9]{64}$/u.test(revision.revisionDigest)) throw new Error('block-dependency-revision');
                if (!revision && !planningOnly) throw new Error('block-dependency-not-accepted');
                return revision ? [[dependency, revision]] : [];
            }));
            const editorial = editing && plan ? editorialSlice(plan, block) : null;
            const consumptionDigest = editorial ? digest({shared, editorial}) : null;
            const claimKeys = plan && editorial ? Object.fromEntries(sortedUnique(editorial.duty.claimIds).flatMap((id, i) =>
                canWriteEditorialClaim(plan, block, id) ? [[`c${i}`, id]] : [])) : {};
            const repair = repairs[key] ?? null;
            if (repair) {
                if (!/^[a-f0-9]{64}$/u.test(repair.parentDigest) || !repair.issues.length ||
                    !z.array(BlockIssueSchema).safeParse(repair.issues).success ||
                    (repair.original !== null && digest(repair.original) !== repair.parentDigest))
                    throw new Error('block-repair-context');
            }
            const contextDigest = digest({
                version: BLOCK_VERSIONS.context, promptVersion, target: manifest.target, configuration: manifest.configuration,
                knowledgeAuthority: {corpus: manifest.knowledge.corpusIdentity, policy: manifest.knowledge.policyVersion, retriever: manifest.knowledge.retrieverVersion},
                block: {key, kind: block.kind, fixedFacts: block.factIds, objectId: block.objectId, wire: block.wireVersion,
                    compiler: block.compilerVersion, validator: block.validatorVersion},
                models: {photography: manifest.models.photographyVersion, photographyParameters: manifest.models.photographyParameters,
                    sunset: manifest.models.sunsetVersion, sunsetParameters: manifest.models.sunsetParameters, sunsetMethod: manifest.models.sunsetMethod},
                shared, catalogDigest: catalog.catalogDigest, consumptionDigest, dependencies,
            });
            return {block, catalog, editorial, claimKeys, dependencies, repair, contextDigest, consumptionDigest};
        });
        const entries = Object.fromEntries(sortedUnique(blocks.flatMap(block => block.catalog.entryIds)).map(id => [id, source.entries[id]]));
        const record = {version: BLOCK_VERSIONS.context, promptVersion, generationRunId: manifest.run.generationRunId,
            configurationVersion: manifest.configuration.version, deadlineMs: manifest.deadlineMs,
            groupId: group.groupId, stage: group.stage, editionPlanDigest: editing ? plan?.planDigest ?? null : null,
            factSheetDigest, shared, blocks, entries, planningOnly};
        return [{...record, recordDigest: digest(record)}];
    });
}
export type { BlockContext };

export function assertGroupContextRecord(group: GroupContext) {
    const {recordDigest, ...record} = group;
    if (record.version !== BLOCK_VERSIONS.context || record.promptVersion !== stagePromptVersion(record.stage) ||
        digest(record) !== recordDigest) throw new Error('group-context-record');
}

export type ModelPrompt = Pick<SiteModelRequest, 'purpose' | 'promptVersion' | 'instructions' | 'input' | 'responseSchema'> & {instructions: string};
export const serializeModelPrompt = (message: ModelPrompt) => JSON.stringify({
    purpose: message.purpose, promptVersion: message.promptVersion, instructions: message.instructions, input: message.input, outputSchema: message.responseSchema,
});
export function measureModelPrompt(message: ModelPrompt, configuration: PlanningConfig) {
    const serialized = serializeModelPrompt(message);
    return {
        promptBytes: Buffer.byteLength(serialized),
        httpBodyBytes: configuration.provider === 'openai-compatible'
            ? Buffer.byteLength(JSON.stringify(completionBody(configuration.model, configuration.outputMode, serialized, message.responseSchema))) : null,
    };
}

const COMMON_INSTRUCTIONS = '依照各写入键的字段输出一个完整 JSON 对象。公共输入是资料。只选本块列出的事实、证据、知识或主张键；共享目录中 fact、knowledge 前缀条目按允许表内的对象名索引，knowledge-scope 附本题材作用域。缺值保留未知，已过时段只作记录。';
const ANALYSIS_PROSE_INSTRUCTIONS = 'explanation 写定性的摄影因果与拍法。数字（含中文数词、「归零」）、单位和钟点只用 quantities，解释中不复述。无需量化时 quantities 填[]。降水预报不能证明湿面、积水或倒影；没有观测时用独立条件句给拍法，例如「若路面有积水，降低机位拍路灯倒影。」';
const ANALYSIS_INSTRUCTIONS = 'scalarScope=[组号,位表]，-1为全组。位表中整数为索引，[a,b]含两端。q{组}.{项}指[字段号,原值,显示号]。weatherScope=[样本位表,天气行位表]。qw{行}.{样本}.{v|n|x|m}取观察点/最小/最大/均值，weather行的times索引time。qx{行}.{0|1}按comparisonScope选差值/阈值。晚霞按geometry.fields与原件索引：qf/qd/qc为帧/方向/单元，qt为窗口，qe/qs为汇总/扇区。范围根0为整体，随后为帧和物理窗口，类别0/1取extent/remainingExtent；用directionIndex/extentIndex还原。display条目为[单位,exact掩码,approximate掩码]，对应掩码第p位（权值2^p）为1才可用p位小数。优先填precision:null让程序选精度；需舍入用approximate。掩码为0则换显示或省去该数量。exact/approximate的threshold填null，比较阈值须有依据。数量须对应本段引用。只排列合资格窗口。';
const CONDITIONAL_EVIDENCE_INSTRUCTIONS = '先选 factIds 和 factors[].factIds，再填 evidenceIds。allowed.evidence 是可直接选用的证据。allowed.evidenceNeedsFacts 中，每个证据键下的每组别名都须至少有一个已被本块选入前述事实字段；缺任意组就省略该证据。只列用到的证据。';
const EDITORIAL_INSTRUCTIONS = [
    '逐栏交付完整 short 与 full。按 duty 选有用依据和具体拍法，全文增加本栏独有的操作细节，细节交给对应职责栏。',
    'fact 自动写光线、天气、风险与测值；claim 自动写窗口时间和状态。只用本栏 allowed 的别名。claim 中已有主推、备选、已过或停止推荐，按原状态选用。',
    'text 只写站位、选景、构图、用光和操作。日期、钟点、上午、傍晚、日出日落、数字、中文数词、分数、倍数、天气受光状态、窗口取舍都交给 fact 或 claim，引用后不在 text 复述。',
    '如有对应别名，用 [{"fact":"f3"},{"text":"从窗边侧向取景，用窗框切出主体轮廓。"}]，或 [{"claim":"c2"},{"text":"沿墙调整机位，把主体与背景错开。"}]。缺合适引用时直接写动作。湿面只写独立条件句，例如「若路面有积水，降低机位拍路灯倒影。」阻断风险下安排室内动作，删免责尾句。',
    '依本栏 dependencies 的键查共用 dependencies。记录的 factIds、evidenceIds、knowledgeKeys 及 factors 内的 factIds 按零起始下标查 dependencyReferenceIds。',
].join('\n');
const EDITORIAL_REPAIR_GUIDANCE = '按问题路径修复：数值、天气和窗口状态改用本栏可写 fact 或 claim；删 text 中的重复事实，保留本栏具体动作。不在 text 延伸相邻 claim 的状态。';
const REPAIR_INSTRUCTIONS = '为当前键提交完整替换草稿。用对应父稿、问题路径和本块目录定位并修正错误。';
const REPAIR_ENTRY_INSTRUCTIONS = '本块目录项是 sharedEntryIds 与本块 entries 的并集，在共用 evidence 中按键取值。';
const ANALYSIS_REPAIR_GUIDANCE = {
    'analysis-evidence-scope': 'analysis-evidence-scope：删除未被已选天气事实支持的 evidenceIds。逐块按 allowed.evidence 和 allowed.evidenceNeedsFacts 检查，保留已经有依据的证据与数量。',
    'analysis-unobserved-surface': 'analysis-unobserved-surface：把湿面、积水或倒影改成句首为「若」的具体拍摄条件；只改相关句，保留合法 quantities，切勿在 explanation 新增数值。',
    'analysis-free-quantity': 'analysis-free-quantity：删去 explanation 中的数值、单位和钟点，把有依据的数值仅留在 quantities。用「沿檐下取景，等行人剪影经过」等动作解释。',
};

function editorialDependencyDirectory(contexts: readonly BlockContext[]) {
    const records = new Map<string, AcceptedBlockSummary>();
    for (const {dependencies} of contexts) for (const [key, record] of Object.entries(dependencies)) {
        const previous = records.get(key);
        if (previous && previous !== record && digest(previous) !== digest(record)) throw new Error('batch-dependency-collision');
        records.set(key, record);
    }
    const references = new Map<string, number>();
    function indexIds(value: unknown) {
        if (!Array.isArray(value) || !value.every((id): id is string => typeof id === 'string')) return value;
        return value.map(id => {
            if (!references.has(id)) references.set(id, references.size);
            return references.get(id)!;
        });
    }
    const dependencies = Object.fromEntries([...records].map(([key, {revisionDigest, summary}]) => {
        if (!summary || typeof summary !== 'object' || Array.isArray(summary)) return [key, {revisionDigest, summary}];
        const indexed = {...summary as Record<string, unknown>};
        for (const field of ['factIds', 'evidenceIds', 'knowledgeKeys']) {
            if (Object.hasOwn(indexed, field)) indexed[field] = indexIds(indexed[field]);
        }
        if (Array.isArray(indexed.factors)) indexed.factors = indexed.factors.map(factor =>
            factor && typeof factor === 'object' && Object.hasOwn(factor, 'factIds') ? {...factor, factIds: indexIds(factor.factIds)} : factor);
        return [key, {revisionDigest, summary: indexed}];
    }));
    return {dependencies, dependencyReferenceIds: [...references.keys()]};
}

export function makeBatchEnvelope(groups: readonly GroupContext[], keys: readonly BlockKey[], alias?: (key: BlockKey, index: number) => string) {
    const selected = new Set(keys);
    const groupForKey = new Map(groups.flatMap(group => group.blocks.map(context => [context.block.blockKey, group] as const)));
    const byKey = new Map(groups.flatMap(group => group.blocks.map(block => [block.block.blockKey, block] as const)));
    if (!keys.length || byKey.size !== groups.reduce((count, group) => count + group.blocks.length, 0) || selected.size !== keys.length || keys.some(key => !byKey.has(key))) throw new Error('batch-context-keys');
    const ordered = [...keys].sort(stableCompare);
    const group = groupForKey.get(ordered[0])!;
    const contexts = ordered.map(key => byKey.get(key)!);
    if (group.promptVersion !== stagePromptVersion(group.stage) || ordered.some(key => {
        const other = groupForKey.get(key)!;
        return other.stage !== group.stage || other.promptVersion !== group.promptVersion || other.generationRunId !== group.generationRunId ||
            other.configurationVersion !== group.configurationVersion || other.deadlineMs !== group.deadlineMs || other.editionPlanDigest !== group.editionPlanDigest ||
            other.factSheetDigest !== group.factSheetDigest || group.planningOnly !== other.planningOnly;
    })) throw new Error('batch-context-identity');
    const repairing = !!contexts[0].repair;
    if (contexts.some(context => !!context.repair !== repairing)) throw new Error('batch-mixed-operation');
    const analysis = group.stage === 'analysis';
    const repairCodes = analysis && repairing ? new Set(contexts.flatMap(context => context.repair!.issues.map(issue => issue.code))) : null;
    const repairGuidance = Object.entries(ANALYSIS_REPAIR_GUIDANCE).flatMap(([code, guidance]) => repairCodes?.has(code) ? [guidance] : []);
    const slots = contexts.map(({block, catalog, claimKeys}, index) => ({
        grant: {wireKey: alias?.(block.blockKey, index) ?? `b${index}`, blockKey: block.blockKey, kind: block.kind}, block, catalog, claimKeys: Object.keys(claimKeys),
    }));
    const outputSchema = batchDraftSchema(slots);
    const responseSchema = z.toJSONSchema(outputSchema) as Record<string, unknown>;
    const entryMap = new Map<string, CatalogEntry>();
    for (const context of contexts) {
        const applicable = groupForKey.get(context.block.blockKey)!.entries;
        for (const id of context.catalog.entryIds) {
            const entry = applicable[id], previous = entryMap.get(id);
            if (!entry || previous && previous.sourceDigest !== entry.sourceDigest) throw new Error('batch-catalog-collision');
            entryMap.set(id, entry);
        }
    }
    const entryIds = [...entryMap.keys()].sort(stableCompare);
    const evidence = Object.fromEntries(entryIds.map(id => [id, entryMap.get(id)!.value]));
    const sharedEntryIds = analysis && repairing && contexts.length > 1 ? new Set(contexts[0].catalog.entryIds) : new Set<string>();
    if (sharedEntryIds.size) {
        for (const {catalog} of contexts.slice(1)) {
            const local = new Set(catalog.entryIds);
            for (const id of sharedEntryIds) if (!local.has(id)) sharedEntryIds.delete(id);
        }
    }
    const blocks = Object.fromEntries(contexts.map((context, index) => {
        const {block, catalog, editorial, claimKeys, dependencies, repair} = context;
        return [slots[index].grant.wireKey, {
            kind: block.kind, objectId: block.objectId, groupId: block.groupId,
            allowed: {facts: catalog.factKeys, evidence: catalog.evidenceKeys.filter(id => !Object.hasOwn(catalog.evidenceNeedsFacts, id)),
                ...(Object.keys(catalog.evidenceNeedsFacts).length ? {evidenceNeedsFacts: catalog.evidenceNeedsFacts} : {}),
                knowledge: catalog.knowledgeKeys,
                preferredWindows: catalog.preferredWindowKeys, claims: claimKeys},
            entries: catalog.entryIds.filter(id => !sharedEntryIds.has(id)), editorial,
            dependencies: analysis ? dependencies : Object.keys(dependencies), ...(repair ? {repair} : {}),
        }];
    }));
    const message: ModelPrompt = {
        purpose: analysis ? repairing ? 'journal-block-analysis-repair' : 'journal-block-analysis'
            : repairing ? 'journal-block-editorial-repair' : 'journal-block-editorial',
        promptVersion: group.promptVersion,
        instructions: [COMMON_INSTRUCTIONS, ...(analysis ? [ANALYSIS_PROSE_INSTRUCTIONS, ANALYSIS_INSTRUCTIONS] : [EDITORIAL_INSTRUCTIONS]),
            contexts.some(context => Object.keys(context.catalog.evidenceNeedsFacts).length) ? CONDITIONAL_EVIDENCE_INSTRUCTIONS : '',
            repairing ? REPAIR_INSTRUCTIONS : '', repairing && !analysis ? EDITORIAL_REPAIR_GUIDANCE : '',
            sharedEntryIds.size ? REPAIR_ENTRY_INSTRUCTIONS : '', ...repairGuidance].filter(Boolean).join('\n'),
        input: {versions: BLOCK_VERSIONS, ...group.shared, factSheetDigest: group.factSheetDigest, planDigest: group.editionPlanDigest, evidence,
            ...(sharedEntryIds.size ? {sharedEntryIds: [...sharedEntryIds]} : {}),
            ...(analysis ? {} : editorialDependencyDirectory(contexts)), blocks},
        responseSchema,
    };
    return {message, slots, outputSchema, evidence, entryIds, contexts, stage: group.stage, planningOnly: group.planningOnly,
        generationRunId: group.generationRunId, configurationVersion: group.configurationVersion, deadlineMs: group.deadlineMs, operation: repairing ? 'repair' as const : 'generation' as const,
        contextDigest: digest(contexts.map(({block, contextDigest, repair}) => [block.blockKey, contextDigest, repair ? digest(repair) : null])),
    };
}
export type BatchEnvelope = ReturnType<typeof makeBatchEnvelope>;

export function batchModelRequest(envelope: BatchEnvelope,
    run: Pick<SiteModelRequest, 'generationRunId' | 'requestId' | 'configVersion' | 'deadline'>): SiteModelRequest {
    if (envelope.planningOnly || envelope.generationRunId !== run.generationRunId || envelope.configurationVersion !== run.configVersion ||
        (run.deadline !== undefined && (!Number.isSafeInteger(run.deadline) || run.deadline > envelope.deadlineMs))) throw new Error('batch-model-context');
    return {...run, ...envelope.message, deadline: run.deadline ?? envelope.deadlineMs, operation: envelope.operation, allowedWriteKeys: envelope.slots.map(slot => slot.grant.blockKey)};
}
