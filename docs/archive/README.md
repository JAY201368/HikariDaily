# 历史归档（按需检索）

从[项目资料](../../README.md#项目资料)查看当前入口。[后端能力规格](../BACKEND_API_AND_CAPABILITIES.md)记录现行接口和数据契约，[当前状态](../CURRENT.md)记录尚未完成的工作。归档里的计划、任务卡、命令与验收结论适用于各自的版本和环境。

| 历史资料 | 可查内容 |
| --- | --- |
| [最初的产品构想](superseded/intent.md) | 摄影天气与器物叙事的初始输入 |
| [解释层早期设计](superseded/INTERPRETATION_DESIGN.md) · [旧后端数据清单](superseded/BACKEND_DATA_CATALOG.md) | 旧三栏界面、小时检查、IFS 16 点晚霞与早期真实请求记录。现行产品目标和领域约定见[需求](../../requirement.md)与[规格](../../spec.md)，现行来源见[数据来源说明](../data-sources.md) |
| [分块生成讨论](superseded/摄影日刊生成与重试架构设计.md) · [阶段 02 最终设计](superseded/JOURNAL_BLOCK_PIPELINE.md) · [V2 设计](superseded/JOURNAL_PIPELINE_V2_DESIGN.md) · [阶段 03 执行计划](superseded/2026-11-23-stage03-journal-redesign-plan.md) | 共享日刊被替代的生成、审查与重试方案，现行设计见[V3](../JOURNAL_PIPELINE_V3_DESIGN.md) |
| [Authing 迁移计划](superseded/AUTHING_MIGRATION_PLAN.md) | 旧账户保留、身份切换及注销的原始验收范围，当前配置和恢复见[接入指南](../AUTHING_SETUP.md) |
| 阶段交接 | [01 摄影解释与共享日刊](../workflow/archive/01-interpretation-shared-journal/HANDOFF.md) · [02 分块生成](../workflow/archive/02-journal-block-pipeline/HANDOFF.md) · [03 V2 精简管线](../workflow/archive/03-journal-streamlined-pipeline/HANDOFF.md) · [04 每日两刊](../workflow/archive/04-twice-daily-editions/HANDOFF.md) · [05 前端信息架构](../workflow/archive/05-frontend-experience-overhaul/HANDOFF.md) · [06 V3 出刊与报刊版面](../workflow/archive/06-editorial-v3-architecture/HANDOFF.md)。清单和封存的任务、进度及验收文件随各阶段保存 |
| 更早的项目与原型 | [早期正式开发、任务和验证](development-2026-10-26/README.md) · [离线原型设计与过程](visual-prototype/README.md) · [原型移植前的正式前端](frontend-before-prototype/README.md) · [离线原型实景复验](../../prototype/review/VERIFICATION.md) |
| [观测研究](../../research/interpretation/README.md) | 观测输入、校准与独立对照，冻结协议、生成报告及运行产物保持原路径供摘要核验 |

架构和实现规格精简前的版本在 Git 提交 `50c78d1`，例如 `git show 50c78d1:docs/ARCHITECTURE.md` 和 `git show 50c78d1:spec.md`。已经封存的阶段快照保留原字节。若快照里的旧路径失效，可用同一提交查看移动前的文档，或按其中记录的阶段基线查源码。

普通 `rg` 排除历史目录、原型复验输出和已封存的旧研究协议。定向检索示例：

```sh
rg --no-ignore '重试' docs/archive/superseded/
```
