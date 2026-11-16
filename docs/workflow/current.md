# 当前开发流程

**Stage:** 01-interpretation-shared-journal
**Status:** active
**Requirements:** docs/workflow/stages/01-interpretation-shared-journal/REQUIREMENTS.md
**Tasks:** docs/workflow/stages/01-interpretation-shared-journal/TASKS.md
**Progress:** docs/workflow/stages/01-interpretation-shared-journal/PROGRESS.md
**Acceptance:** docs/workflow/stages/01-interpretation-shared-journal/ACCEPTANCE.md
**Prompt:** docs/workflow/stages/01-interpretation-shared-journal/PROMPT_TEMPLATE.md
**Architecture:** docs/ARCHITECTURE.md
**Decisions:** docs/DECISIONS.md
**Instructions:** AGENTS.md

## 执行边界

2026-11-16完成新流程初始化，停在第一个任务T01开始之前。`active`表示当前阶段身份，执行状态为“已初始化，等待用户启动”。当前派发数为0，任务接受数为0。

本轮用户授权仅到初始化。后续收到用户启动指令后，先读[进度](stages/01-interpretation-shared-journal/PROGRESS.md)，复核工作树和待决合同，再派发T01。初始化检查只证明流程文档状态。

## 旧版适配

原工作流已由[历史归档索引](../archive/README.md)管理。当前根目录没有活动任务账本。沿用现有项目级架构、决策、需求、规格与指令，新建本阶段需求/任务/进度/验收/提示五件套。旧任务、未启动旧T12和历史证据保留原状态。阶段编号01是新版映射的首个活动阶段，历史身份通过原归档路径区分。
