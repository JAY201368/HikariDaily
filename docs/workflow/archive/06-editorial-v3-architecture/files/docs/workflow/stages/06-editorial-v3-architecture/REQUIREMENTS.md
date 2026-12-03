# 阶段 06 · 双轨分治、成篇撰稿与报刊/手册版面重构（V3）

2026-11-26 阶段 05（`05-frontend-experience-overhaul`）验收归档，用户经 `/grill-me` 逐项拍板确认启动阶段 06（`06-editorial-v3-architecture`），以通用「信息源 → 封闭真值卡 → 成篇撰稿与单次统稿 → 模块独立上架」范式彻底重构日刊生成流水线、公开读取契约及老报纸/外拍手册/详情/展示页呈现。权威规格见 [V3 架构与版面设计](<../../../../../../../../JOURNAL_PIPELINE_V3_DESIGN.md>)。[视觉基线](<../../../../../../../../DESIGN_REFERENCE.md>) · [核心决策](<../../../DECISIONS.md>) · [当前架构](<../../../ARCHITECTURE.md>) · [阶段 05 交接](<../../../../../../05-frontend-experience-overhaul/HANDOFF.md>)

| ID | 需求与可观测验收边界 | 承担卡 |
| --- | --- | --- |
| R01 | **前置封闭真值卡与 V3 两步生成 + 单次总编统稿引擎：** 新增 `src/server/journal/generation/v3/`（`protocol_version = 'journal-pipeline-v3'`）。① 代码前置编译《正向封闭真值卡》（`TruthPacket`），剥离光线未知时段的“黄金时段/蓝调”诱导修辞并给出正向允许表达范围，预聚合不可推荐窗口与风险口径。② 阶段 1（`director`）仅输出纯结构评分、偏好窗口与内部立意（零公开碎理由），调用 `fuseJournalAnalysis` 锁死主推/等待窗口与确定性依据并构建字节一致的 `StablePrefixV3`。③ 阶段 2 并行流式生成 4 篇完整单元（`front-page` + `landscape/portrait/street` 专栏），执行纯代码零误杀硬校验（结构、字数、安全文本、胶片枚举、授权知识键，严禁中文语义正则）。④ 阶段 3 执行单次总编全刊审校（`pass` 秒过，`revised` 同次直改定稿并过硬校验），彻底终结多轮 `findings` 互审震荡；复用迁移 029 Checkpoint 支持真断点续跑 | T01 |
| R02 | **双轨公开契约 Clean Cutover、独立准入发布、单章补印与旧代码清理：** 升级 `PublicJournalContentSchema` 至 `journal-content-v2`（`mode: 'ai' \| 'data-only'`，`editorial: { frontPage, chapters, pendingGenres } \| null`），`SharedJournalReadSchema.status` 将 `'foundation'` 更新为 `'data-only'`。彻底删除 `createFoundation`、`legacyV24ManualCopies`、`renderJournalCopy` 及旧 `generation/v2/` 31 栏多轮互审死代码。只要 `frontPage` 通过即可正式出刊；极端耗尽的单篇题材章置 `null` 并记入 `pendingGenres`，支持同档期基于冻结规划轻量独立补印；切版前旧 `journal-content-v1` 记录在读端优雅回退 `data-only` 并触发 V3 刷新 | T01、T02 |
| R03 | **老报纸“通栏时间轴 + 左文右图不对称双栏”重构：** 维持暖白旧纸、宋体报刊层次与两次折报入袋动效。报头、通栏大标题、风险横幅与通栏三轨时间轴之下，改为约 `60% : 40%` 不对称双栏：左主栏排印连贯的《今日总编手记》（2–4 个自然段）及底部「外拍手册导览」（风光/人像/街拍状态签 + 一句话点题，点击直接翻开手册对应章）；右图谱栏纯排确定性图形（光线阶段小表 + 当前天气格 + SVG 晚霞方位罗盘与峰值指标 + 纯数据详情入口）。`data-only` 无 AI 态在左栏呈现结构化候选时段总览卡与诚实编辑部状态框，零程序伪社论短文 | T03 |
| R04 | **外拍手册“杂志专栏流式跨页 + 真实胶片尾栏”与纯数据详情抽屉：** ① 外拍手册打破死板 6 分项填空与 `short/full` 双写，每章开篇排题材标题、状态签、可点击纯数据时段速览条、章首导言与受光示意图，正文按当日机会自然拟 2–3 个小标题经 `paginateJournalHandbook` 句子级跨页排印（页内无滚动），末尾「胶片装填」尾栏以结构化 `type + sensitivity` 直接驱动 `filmIllustrationHtml` 真实胶片罐插画（告别 `示例 ·` 占位），配唯一「气象依据与参考知识 ↗」入口；`data-only` 或 `pendingGenres` 缺席章展示版式化纯数据时段页与补印/状态提示，绝不混塞模板句。② 6 类详情抽屉保留 `.detail-shell` 左粘性目录 + 右滚动区，移除全部 `copy.full` 重复长文，回归纯数据图表、热力矩阵、分组时段表、去重确定性依据与 CC BY 4.0 知识署名 | T03 |
| R05 | **`/showcase` 展示页统一、无脚本回退与保护红线：** 将 `/showcase` 展示页同步切换至固定 V3 `SharedJournalRead` 演示样例并更新 `public/showcase/*.webp` 静态海报，消除非日刊旧三栏/六分项版式分叉；同步 `<noscript>` 完整输出。保护 `src/domain/photography/` 物理/机会模型与参数、`prototype/`、每日两刊（`08:00 / 14:00`）调度边界、Authing 账户与拍摄计划本。按 2026-11-26 授权使用 Next.js `16.4.6` 安全更新；静态界面文案严格执行零防御性免责声明红线；桌面 `1440×900` 全表面实景视觉核验通过 | T01–T04 |

## 继承与排除边界

- **直接复用的既有资产：** 服务端天气源与持久缓存（`providers / source-loader / cache`）、确定性太阳/摄影/晚霞物理模型与融合权重（`domain/solar`、`domain/photography`）、公共知识库权威与站点模型档案（`workspace/knowledge`、`journal/model`）、每日两刊档期与同档纯确定性投影（`journal-schedule`）、阶段 05 图形组件与双栏详情壳层（`journal-graphics.ts`、`.detail-shell`、24h 矩阵、随身仪表、拍摄计划本）。
- **验证边界：** 阶段内验收采用确定性契约测试、模拟流式和故障网关，以及桌面浏览器实景核验。真实模型调用按用户授权进行。本机 Codex 冒烟和 Next.js 安全更新已获 2026-11-26 授权。`prototype/` 和移动端布局在阶段范围之外。

## 关闭条件

主代理按 `T01 → T02 → T03 → T04` 逐卡独立复核代码 diff、静态文案零防御性免责红线、单元/集成契约测试、Playwright 桌面 E2E、`pnpm typecheck`、0-warning ESLint、`pnpm build` 及 `1440×900` 桌面全表面实景截图，4/4 任务卡全部验收通过后提交用户确认归档。
