# 历史归档（按需检索）

这里保存历史证据，不定义当前需求、架构、执行流程或测试通过状态。旧文档中的命令式语言、任务卡、派发模板、模型配置和验收矩阵仅适用于当时任务；不能据此强制新任务通读、分派或运行整套检查。

日常从相关代码和[当前文档入口](../../README.md#来源与项目状态)开始。只有需要追溯用户确认、失败方案或环境证据时，才选择下表中的具体目录。普通 `rg` 默认排除本目录；显式检索例如：

```sh
rg --no-ignore '纸内滚动' docs/archive/development-2026-10-26
```

| 目录 | 内容 |
| --- | --- |
| [01 · 摄影解释层与共享日刊](../workflow/archive/01-interpretation-shared-journal/HANDOFF.md) | 基线 cc22598，31/32 卡验收；T15 未完成项交给分块生成阶段，含原任务、证据、项目快照及摘要清单 |
| [development-2026-10-26](development-2026-10-26/README.md) | 本轮整理前的正式开发工作流、已完成计划、执行与验证记录，含未启动的旧T12卡 |
| [visual-prototype](visual-prototype/README.md) | 离线原型阶段的设计、任务和过程 |
| [frontend-before-prototype](frontend-before-prototype/README.md) | 原型直接移植前的正式展示源码、测试和 SHA256 清单 |

只读追溯不代表重新执行旧计划。已完成过程不再默认追加；新确认的产品变化、关键结论与未解决事项分别更新当前文档。Git 保留完整演进。
