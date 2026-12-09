/**
 * 文件作用：为天气检查计算确定性摄影模型、融合结果和经校验的纯数据日刊，独立于站点模型的运行状态。
 *
 * 模块调用关系：
 * - 上游调用方：journal/scheduler 和 generation/store 的检查准备流程。
 * - 下游依赖：generation/service 计算与投影模型，domain/photography/fusion 融合窗口，content/journal 生成正文，generation/validation 检查产物。
 */
import 'server-only';
import {
    prepareJournalModels,
    projectJournalModels,
    type JournalGenerationInput,
} from '../generation/service';
import { JournalAnalysisSchema, JOURNAL_PROMPT_VERSION } from '../generation/contracts';
import { fuseJournalAnalysis } from '../../../domain/photography/fusion';
import { createDataOnlyContent } from '../../../content/journal';
import { checkJournal } from '../generation/validation';
/** Public deterministic weather never depends on subscription/model readiness. */
export function prepareDataOnlyCheck(input: JournalGenerationInput) {
    const models = prepareJournalModels(input);
    const fusion = fuseJournalAnalysis(
        models.photography,
        models.sunset,
        null,
        input.fusionParameters,
    );
    const body = createDataOnlyContent(models, fusion, [], 'empty');
    const analysis = JournalAnalysisSchema.parse({
        schemaVersion: 'journal-analysis-v1',
        models,
        ai: null,
        fusion,
        knowledge: [],
        supportIndex: {},
        attempts: [],
        outputs: [],
        promptVersion: JOURNAL_PROMPT_VERSION,
        prompts: [],
        calls: 0,
        runs: [],
        trace: ['deterministic-data-only'],
        checks: checkJournal(body, models, fusion, []),
    });
    return {
        weather: models.evidence,
        analysis,
        projection: projectJournalModels(models, fusion),
        generation: null,
    };
}
