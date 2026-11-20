# 当前开发流程

**Stage:** 02-journal-block-pipeline
**Status:** active
**Requirements:** docs/workflow/stages/02-journal-block-pipeline/REQUIREMENTS.md
**Tasks:** docs/workflow/stages/02-journal-block-pipeline/TASKS.md
**Progress:** docs/workflow/stages/02-journal-block-pipeline/PROGRESS.md
**Acceptance:** docs/workflow/stages/02-journal-block-pipeline/ACCEPTANCE.md
**Prompt:** docs/workflow/stages/02-journal-block-pipeline/PROMPT_TEMPLATE.md
**Architecture:** docs/ARCHITECTURE.md
**Decisions:** docs/DECISIONS.md
**Instructions:** AGENTS.md

**执行边界：最终设计及任务卡已合并，停在首卡派发之前。** 用户最新授权为比对讨论方案与当前优化设计并形成最终设计，未启动实现；所有卡保持未派发，当前无实现工作者。首卡为 02/T02 公共知识检索。随后是命名模型配置及旧生成链适配；两项验收后验证分块核心、全局审查和时限，再接入块账本与恢复。后续派发依据新的用户指令。

**后续扩展：** 用户补充要求为多期并发生成作设计预备。最终设计已区分生成轮次身份、期内协调、供应商共享容量与逐期发布；本阶段继续单期准入，不实现多期调度或增加相关运行验收。九张卡及其依赖不变。

[完整架构设计](../JOURNAL_BLOCK_PIPELINE.md) · [需求与验收目标](stages/02-journal-block-pipeline/REQUIREMENTS.md) · [任务卡](stages/02-journal-block-pipeline/TASKS.md) · [进度](stages/02-journal-block-pipeline/PROGRESS.md)

阶段 01 已在新流程建立前归档。原 T15 保持未完成，其真实出刊、进程恢复和其余证据余额转入 02/T09。[旧阶段交接](archive/01-interpretation-shared-journal/HANDOFF.md)
