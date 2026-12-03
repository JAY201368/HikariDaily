# 阶段 06 交接 · V3 出刊与报刊版面

2026-12-03，用户确认归档 `06-editorial-v3-architecture`。四张任务卡均已验收，验收收尾提交为 `2cf1a37`，归档前仓库基线为 `96490e2`。[阶段需求](<files/docs/workflow/stages/06-editorial-v3-architecture/REQUIREMENTS.md>) · [任务卡](<files/docs/workflow/stages/06-editorial-v3-architecture/TASKS.md>) · [验收账本](<files/docs/workflow/stages/06-editorial-v3-architecture/ACCEPTANCE.md>)

## 已交付与验收范围

| 任务 | 已交付 | 已有证据 |
| --- | --- | --- |
| T01 生成引擎 | 封闭真值卡、结构化定盘、四篇撰稿、单次总编统稿与持久断点 | 模拟模型正常路径以六次调用产出完整刊文，并核验返修、断点、失败和单章生成 |
| T02 共享读取与发布 | `journal-content-v2`、`data-only`、头版先行、`pendingGenres` 与同档单章补印。迁移 030 保留旧 V2 运行记录，031 绑定补印来源期次 | 本机应用库已迁移。早期验收受数据库连接限制，随后隔离 PostgreSQL 18.4 复验五个存储及运行时契约文件，共 151 项通过 |
| T03 报纸、手册与详情 | 通栏时间轴、左文右图头版、三题材跨页专栏、纯数据详情及无脚本阅读 | 1440×900 实景覆盖数据版、待刊、缺章、两次折报往返、题材返焦和纸页尺寸 |
| T04 展示样刊与联合验收 | 阶段交付时完成共用版式、合成样刊、无脚本海报及静态导出 | 联合桌面复验 66 项通过。Next.js 16.4.6 构建、类型检查及常规 Vitest 2,134 项通过，286 项按环境跳过。随后 `pnpm lint` 达到零错误、零警告 |

验收结果适用于账本记载的版本、环境与用例。独立展示页后来在 `b3e7077` 退役，现行演示使用正式首页。移动适配、信箱投递和后续运行见[项目当前状态](<../../../CURRENT.md>)与[视觉基线](<../../../DESIGN_REFERENCE.md>)。接口以[后端能力规格](<../../../BACKEND_API_AND_CAPABILITIES.md>)为准。阶段验收时的 V3 设计可由 `git show 2cf1a37:docs/JOURNAL_PIPELINE_V3_DESIGN.md` 查阅。

## 遗留验证与交接

- 本机 `gpt-6-luna`／`max` 已通过真实结构化调用冒烟，覆盖站点模型网关与隔离预检。完整 Codex 实刊及验收时留下的失败期次重生仍待对应运行记录。
- PostgreSQL 补验覆盖当时的本机迁移与隔离库契约。目标持久环境的实际运行、恢复隔离和账户删除重放仍待验。
- 依赖审计记录了 `@vercel/functions` 间接依赖链中的 Zod 告警 `GHSA-mrhx-c7xc-m3w5`，待核实处置。各轮验证的失败与跳过原因保留在账本。
- 四张阶段任务卡均已结项。后续规划所需的开放事项继续由[项目当前状态](<../../../CURRENT.md#尚未完成>)跟踪。
