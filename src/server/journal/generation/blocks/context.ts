import { z } from 'zod';
import type { SiteModelRequest } from '../../model';
import { completionBody } from '../../model/http';
import { digest } from '../../store/contracts';
import type { BlockCatalog, BlockCatalogs, CatalogEntry } from './catalog';
import { assertEditorialPlan, editorialSlice, EDITORIAL_STYLE, type AnalysisFactSheet, type EditorialPlan } from './editorial-plan';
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
            const claimKeys = Object.fromEntries(sortedUnique(editorial?.duty.claimIds ?? []).map((id, i) => [`c${i}`, id]));
            const repair = repairs[key] ?? null;
            if (repair) {
                if (!/^[a-f0-9]{64}$/u.test(repair.parentDigest) || !repair.issues.length ||
                    !z.array(BlockIssueSchema).safeParse(repair.issues).success ||
                    (repair.original !== null && digest(repair.original) !== repair.parentDigest))
                    throw new Error('block-repair-context');
            }
            const contextDigest = digest({
                version: BLOCK_VERSIONS.context, target: manifest.target, configuration: manifest.configuration,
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
        const record = {version: BLOCK_VERSIONS.context, generationRunId: manifest.run.generationRunId,
            configurationVersion: manifest.configuration.version, deadlineMs: manifest.deadlineMs,
            groupId: group.groupId, stage: group.stage, editionPlanDigest: editing ? plan?.planDigest ?? null : null,
            factSheetDigest, shared, blocks, entries, planningOnly};
        return [{...record, recordDigest: digest(record)}];
    });
}
export type { BlockContext };

export function assertGroupContextRecord(group: GroupContext) {
    const {recordDigest, ...record} = group;
    if (record.version !== BLOCK_VERSIONS.context || digest(record) !== recordDigest) throw new Error('group-context-record');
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
const ANALYSIS_INSTRUCTIONS = '原因片段的 explanation 写摄影因果，定量事实使用 quantities 选择。scalarScope 中每项为[组号,选项位表]，-1表示本组全部。位表的单数为单一索引，[a,b]为含端点的闭区间。scalar 键是 q 后的组号.项号，值为[字段号,原值,显示号]。weatherScope 每项为[样本闭区间表,天气行闭区间表]，天气键 qw{行}.{样本}.{v|n|x|m} 分别取观察点、最小、最大、均值。时间按 weather 行的 times 向量与 time 条目展开。比较键 qx{行}.{0或1}选差值或阈值，按本块 comparisonScope 位表选择。晚霞几何沿用 geometry.fields 和原件索引，qf/qd/qc 对应帧/方向/单元，qt 对应窗口，qe/qs 对应范围汇总/扇区，依编号选择。范围根0为整体，之后为帧和物理窗口，类别0取extent、1取remainingExtent。方向、范围通过 directionIndex、extentIndex 还原。按 display 条目单位和精度位掩码选择。精度可填null。exact、approximate 的阈值填null；其余模式选有依据的界限。数量必须引用同段相应事实或证据。只从列出的合资格窗口按偏好排序。';
const EDITORIAL_INSTRUCTIONS = '按栏目职责分别写完整短文与全文。以 text 片段写摄影动作，以 fact 片段引用事实，以 claim 片段引用本期受控判断。事实与主张由程序渲染。全文增加该栏细节。阻断风险下安排室内拍摄。删除免责尾句、占位和制作指令。';
const REPAIR_INSTRUCTIONS = '为当前键提交完整替换草稿。用对应父稿、问题路径和本块目录定位并修正错误。';

export function makeBatchEnvelope(groups: readonly GroupContext[], keys: readonly BlockKey[], alias?: (key: BlockKey, index: number) => string) {
    const selected = new Set(keys);
    const groupForKey = new Map(groups.flatMap(group => group.blocks.map(context => [context.block.blockKey, group] as const)));
    const byKey = new Map(groups.flatMap(group => group.blocks.map(block => [block.block.blockKey, block] as const)));
    if (!keys.length || byKey.size !== groups.reduce((count, group) => count + group.blocks.length, 0) || selected.size !== keys.length || keys.some(key => !byKey.has(key))) throw new Error('batch-context-keys');
    const ordered = [...keys].sort(stableCompare);
    const group = groupForKey.get(ordered[0])!;
    const contexts = ordered.map(key => byKey.get(key)!);
    if (ordered.some(key => {
        const other = groupForKey.get(key)!;
        return other.stage !== group.stage || other.generationRunId !== group.generationRunId ||
            other.configurationVersion !== group.configurationVersion || other.deadlineMs !== group.deadlineMs || other.editionPlanDigest !== group.editionPlanDigest ||
            other.factSheetDigest !== group.factSheetDigest || group.planningOnly !== other.planningOnly;
    })) throw new Error('batch-context-identity');
    const repairing = !!contexts[0].repair;
    if (contexts.some(context => !!context.repair !== repairing)) throw new Error('batch-mixed-operation');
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
    const blocks = Object.fromEntries(contexts.map((context, index) => {
        const {block, catalog, editorial, claimKeys, dependencies, repair} = context;
        return [slots[index].grant.wireKey, {
            kind: block.kind, objectId: block.objectId, groupId: block.groupId,
            allowed: {facts: catalog.factKeys, evidence: catalog.evidenceKeys, knowledge: catalog.knowledgeKeys,
                preferredWindows: catalog.preferredWindowKeys, claims: claimKeys},
            entries: catalog.entryIds, editorial, dependencies, ...(repair ? {repair} : {}),
        }];
    }));
    const message: ModelPrompt = {
        purpose: group.stage === 'analysis' ? repairing ? 'journal-block-analysis-repair' : 'journal-block-analysis'
            : repairing ? 'journal-block-editorial-repair' : 'journal-block-editorial',
        promptVersion: BLOCK_VERSIONS.wire,
        instructions: [COMMON_INSTRUCTIONS, group.stage === 'analysis' ? ANALYSIS_INSTRUCTIONS : EDITORIAL_INSTRUCTIONS, repairing ? REPAIR_INSTRUCTIONS : ''].filter(Boolean).join('\n'),
        input: {versions: BLOCK_VERSIONS, ...group.shared, factSheetDigest: group.factSheetDigest, planDigest: group.editionPlanDigest, evidence, blocks},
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
