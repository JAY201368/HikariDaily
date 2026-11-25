# 阶段 06 验收账本

本账本按证据编号记录阶段 06（`06-editorial-v3-architecture`）各任务卡的独立核验结论、执行命令、运行环境、桌面视觉审阅结果与适用边界。静态界面文案与演示样例严格执行零防御性免责声明红线；生成校验严禁使用中文语义正则；桌面视觉验收以 `1440×900` 桌面布局为唯一范围。

## T01 · 生成引擎（2026-11-26）

- 已审阅真值卡、融合、提示、硬校验、单次总编、章节独立降级、单章补印与事务式断点。严格结构化响应使用必填可空的总编修订字段。完整 JSON 代码块和重复键均有回归验证。追加迁移 030，保留迁移 029 及其历史记录。
- 主代理运行 `pnpm exec vitest run --maxWorkers=2`，67 文件通过，2,190 项通过、297 项跳过。V3 定向覆盖 16 项。初始基线中两个旧标题断言已改为核对胶片正文和无脚本转义，数据库连接系统调用受限时返回既有存储不可用状态。
- `pnpm typecheck`、变更 TS/TSX 的 `eslint --max-warnings=0`、`git diff --check` 通过。环境 Node 24.3.0、pnpm 11.26.0。未发起真实模型调用。无隔离数据库连接，030 真实升级和跨连接恢复契约待验证。
- 当前工作区 Git 元数据只读，`git add` 无法创建 `.git/index.lock`。保留工作区改动，并在忽略目录 `temp/stage06-checkpoints/` 保存可复核的补丁。

## T02 · 公开契约、读取、发布与补印（2026-11-26）

- 正式生成入口使用 V3。公开快照为 `journal-content-v2`，数据版的 `editorial` 为空。合格头版可随已就绪章节发布。旧 `journal-content-v1` 在读端标记为 `legacy-content-schema`，有效档期内登记刷新。已核对旧生成器、栏目模板和多轮审核入口已从代码及脚本移除。
- 经复核，迁移 031 为每个补印任务绑定来源 head 和未尝试题材。只有发布事务可以切换日 head。单章耗尽时，队列可处理其他缺章。恢复和发布路径核对外部证据、模型版本、知识摘要、运行记录与档期。验证了旧备份记录的默认值处理代码。
- 独立运行 `pnpm exec vitest run --maxWorkers=2`、`pnpm typecheck`、变更 TS/TSX/MJS 的 `eslint --max-warnings=0` 和 `git diff --check`。离线入口 `node --conditions=react-server --import tsx scripts/journal-v3-sample.ts` 经 6 次模拟调用产生 AI 头版及三篇完整专栏，缺章列表为空。
- 可用环境内全仓 65 个测试文件通过、9 个跳过，2,113 项通过、286 项跳过。隔离 PostgreSQL 连接返回 `EPERM`，新建临时实例亦在 `shmget` 被拒绝。迁移升级、真实事务的发布与补印、并发恢复、旧期数据库回退与刷新仍需在可连接的隔离 PostgreSQL 中复验。外部模型未调用，数据库与运行中 worker 未切换。
- 代码和离线验收通过。Git 元数据只读，保留已验证的累计补丁 `temp/stage06-checkpoints/T02-through.patch`。按用户指示停在 T03 派发前。
