# 阶段 06 任务卡 · 双轨分治、成篇撰稿与报刊/手册版面重构（V3）

依赖顺序：`T01 → T02 → T03 → T04`。主代理维护共享流程文档、逐卡独立验证、审阅桌面视觉截图并提交局部检查点；工作者按单卡派发范围在 `codex-castor` 上独立实施与自测。完整技术与版面规格以 [JOURNAL_PIPELINE_V3_DESIGN.md](<../../../../../../../../JOURNAL_PIPELINE_V3_DESIGN.md>) 为准。

### [x] T01 — 前置封闭真值卡、V3 成篇撰稿与单次总编统稿核心引擎

**Dependencies:** None
**Worker:** codex
**Routing rationale:** 先在不破坏现有读端与前台编译的前提下，独立建成并完整验证 V3 核心生成引擎（前置封闭真值卡、纯结构总编定盘、4 篇专栏并行流式撰稿、纯代码硬护栏、单次总编统稿直改与 Checkpoint 断点续跑），为 T02 全链路切换打稳零震荡底座。
**Requirements:** [R01](<REQUIREMENTS.md>)、[R02](<REQUIREMENTS.md>)、[R05](<REQUIREMENTS.md>)。
**Scope:** 新增 `src/server/journal/generation/v3/{contracts.ts,truth-packet.ts,director.ts,prompts.ts,validate.ts,chief-editor.ts,engine.ts,index.ts}`，扩展 `src/server/journal/generation/v2/checkpoint-port.ts` 与 `src/server/journal/store/v2-checkpoints.ts`（或抽离协议无关的 checkpoint 存储接口以同时支持 `'journal-pipeline-v3'` 条目载荷），新增单测 `tests/unit/{journal-v3-truth-packet,journal-v3-validation,journal-v3-engine}.test.ts`。
**Behavior:**
1. **定义 V3 契约（`src/server/journal/generation/v3/contracts.ts`）**：
   - 定义 `FrontPageDispatchSchema`、`GenreColumnSchema`（含复用 `FilmStockTypeSchema` `'彩色负片' | '黑白负片' | '彩色反转片'` 与 `FilmSensitivitySchema` `'低感' | '中感' | '较高感'` 的结构化 `film` 尾栏）、`JournalEditorialSchema`（`frontPage` + `chapters` + `pendingGenres` 一致性约束）、`DirectorDecisionWireSchema`、`EditorialPlanV3Schema`、`ChiefEditorResponseSchema` 及运行预算常量（整期 deadline `600_000ms`、技术重试 `3` 次、`director` 结构修复至多 `2` 次、单篇撰稿硬规修复至多 `2` 次、总编直改后硬规收敛至多 `1` 次）。
2. **前置封闭真值卡编译器（`truth-packet.ts`）**：
   - 实现纯函数 `buildTruthPacket(models, knowledge)`：
     - 光线未知时段（`directDiffuse.value === null` 或 `contrast.value === null`）自动剥离「黄金时段」「蓝调」等诱导标签，编译为明确的正向可写范围说明（仅允许讨论已知的阶段高度、大气通透度、远景清晰度或剪影/室内构图，严禁补写光线软硬/冷暖）。
     - 仅将 `status !== 'past' && qualification === 'eligible' && !short` 的窗口编为候选短键 `W1..Wn`；其余已过、短时、阻断、未知窗口按状态合并为单行边界汇总。
     - 明确区分户外阻断风险与不阻断资格的空气质量提醒；降水预报显式框定为条件动作依据。
     - 校验并绑定授权摄影知识别名 `K_*`。
3. **阶段 1 纯结构总编定盘与确定性融合（`director.ts`）**：
   - 输入 `TruthPacket` 调用模型产出 `DirectorDecisionWire`（活跃目标 `physicalLevel/imageLevel`、`preferredWindowIds`、`sunsetPhysicalLevel`、`internalAngle`，零公开展示碎理由）。
   - 调用 `fuseJournalAnalysis(models.photography, models.sunset, compiled, fusionParameters, 'legacy')` 产出纯确定性理由的 `FusionResult`，冻结 `EditorialPlanV3` 与字节一致的 `StablePrefixV3`（含九十年代至千禧初杂志/城市电台语气、绝对时间铁律、`TruthPacket` 与主推/等待窗口表）。
4. **阶段 2 四篇专栏并行撰稿与纯代码硬校验（`prompts.ts`、`validate.ts`）**：
   - 构建 `front-page`、`chapter:landscape`、`chapter:portrait`、`chapter:street` 四个独立撰稿单元提示词，复用 `StablePrefixV3`；HTTP 多并发下保留 `front-page` 预热机制（首个流事件或 3 秒后释放其余 3 章）。
   - 实现 `validateUnitHard`：严格仅用确定性代码校验 Zod 结构、字数与段落数边界、`unsafeProse`（含拦截残留的 `W1`/`K_` 内部键号、HTML、外链、控制字符与外部指令）、胶片枚举与单元级授权 `knowledgeKeys`，**严禁任何中文语义正则**。
5. **阶段 3 单次总编统稿直改与引擎编排（`chief-editor.ts`、`engine.ts`）**：
   - 将已通过硬校验的 `front-page` 与各 `chapter:*` 一次性送入总编审校；`status: 'pass'` 直接全员标记 `VERIFIED`；`status: 'revised'` 对修改单元执行 `validateUnitHard`（偶发硬规越界最多补修 1 次）。
   - **独立准入与容错**：只要 `front-page` 达到 `VERIFIED` 即可完成组装，未通过或极端耗尽的题材章置 `null` 并写入 `pendingGenres`；同时支持传入 `onlyGenres?: readonly Genre[]` 供后续单章补印复用已冻结的 `EditorialPlanV3`。
   - 接入 Checkpoint 存储（兼容迁移 `029` 的 `journal_v2_runs` / `journal_v2_items`），完整支持进程中断后的断点续跑、技术退避、模型版本/知识撤权中止与真实 token 用量结算。
**Boundaries:** 本卡不修改 `src/shared/journal-read.ts` 现有 `v1` 导出（留给 T02 原子切版）、不修改前台组件、不修改 `src/domain/photography/`、不执行真实外部模型网络调用。
**Evidence:** [阶段验收账本](<ACCEPTANCE.md#t01--生成引擎2026-11-26>)。

**Acceptance:**
- A1. `TruthPacket` 对未知光线时段剥离诱导修辞、对不可推荐窗口预聚合、对风险与降水口径框定准确；`director` 融合后 `FusionResult` 不含任何模型自由发挥的碎理由。
- A2. `runJournalV3` 完整覆盖常规 6 次调用闭环（1 定盘 + 4 并行撰稿 + 1 总编秒过）、总编直改闭环、单篇硬校验修复、单题材章极端耗尽后 `frontPage + 其余章节` 正常组装且 `pendingGenres` 准确、单章补印模式以及 Checkpoint 断点恢复零重复派发。
- A3. 新增 V3 单测与既有全量单测、`pnpm typecheck`、变更文件 ESLint（`--max-warnings=0`）与 `git diff --check` 全通，零中文语义正则与零防御性免责模板。
**Verification:** L2/L3。运行 `vitest`、`pnpm typecheck`、ESLint 与 `git diff --check`。

### [x] T02 — 公开双轨契约 Clean Cutover、无伪文章存储/调度/读端接入、单章补印与旧死代码清理

**Dependencies:** T01
**Worker:** codex
**Routing rationale:** 将公开读取契约、生成服务、持久存储、每日两刊调度、读端适用性与单章补印一次性原子切换到 V3，彻底清除 `createFoundation` 伪文章模板与旧 V1/V2 31 栏多轮互审死代码，同时保持前台编译与基础读取畅通。
**Requirements:** [R02](<REQUIREMENTS.md>)、[R05](<REQUIREMENTS.md>)。
**Scope:** `src/shared/journal-read.ts`、`src/content/journal/index.ts`、`src/server/journal/{generation,store,scheduler,reader,runtime,jobs}/**`、`src/server/briefing-service/{shared-projection.ts,shared-service.ts}`、`scripts/{journal-v3-sample.ts,journal-worker*.ts}`，删除 `src/server/journal/generation/v2/` 旧编排/审查死代码（保留或迁移共享的 checkpoint 接口）与 `scripts/journal-v2-sample.ts`，对 `src/components/prototype-frontend/{journal-view.ts,index.tsx}` 做最小编译适配（完整版式重排由 T03 承担），并同步更新相关契约与集成单测 `tests/unit/journal-*.test.ts`。
**Behavior:**
1. **公开契约 Clean Cutover（`src/shared/journal-read.ts` + `src/content/journal/index.ts`）**：
   - `PublicJournalContentSchema` 切换为 `schemaVersion: 'journal-content-v2'`（`mode: 'ai' | 'data-only'`，`editorial: JournalEditorialSchema.nullable()`）；`SharedJournalReadSchema.status` 将 `'foundation'` 更新为 `'data-only'`。
   - 在 `src/content/journal/index.ts` 中用纯确定性数据封套函数 `createDataOnlyContent(models, fusion, knowledge, knowledgeCoverage)` 取代 `createFoundation`，彻底删除 `createFoundation`、`legacyV24ManualCopies`、`renderJournalCopy`、`journalShortContext`、`sectionPlan`、`allCopies`、`applyEditorial`，实现 **100% 零确定性伪文章生成**。
2. **生成、存储与单章补印调度（`generation/`、`store/`、`scheduler/`、`runtime/`）**：
   - `generation/service.ts` 与后台运行层切换至 `runJournalV3`。
   - 发布事务支持保存并验证 `journal-content-v2` 期次（含 `pendingGenres` 非空的准入期次）。
   - 当当前活跃档期已发布期次存在非空 `pendingGenres` 且天气判断、模型配置与知识权威未变时，调度器支持派发基于原冻结规划的轻量单章补印任务，补齐后原子发布新修订期次并切换日 head（补印重试有界，耗尽后本档不再死循环重排）。
3. **读端适用性与旧期优雅淘汰（`reader/applicability.ts`、`reader/index.ts`）**：
   - 保持每日两刊（`08:00` 晨刊 / `14:00` 午刊）、凌晨 `00:00–07:59` `data-only` 首访检查及同档纯确定性时间投影不变。
   - 读端遇到历史 `journal-content-v1` 记录时安全判定为 `'legacy-content-schema'` 不适用，立即回退至当前确定性 `data-only` 快照并在活跃档期登记 V3 刷新，不抛未捕获异常。
   - 移除 `applicability.ts` 与 `validation.ts` 中针对 `journal-v2.4/v2.5/v2.6` 模板与碎理由的所有旧兼容逻辑。
4. **最小前台过渡适配与样例脚本替换**：
   - 对 `journal-view.ts` 与 `index.tsx` 做清晰最小字段适配以消费 `journal-content-v2` 与 `'data-only'` 状态（保证全仓 `tsc` 与既有核心读取链路通过，完整左文右图/杂志手册视觉重构在 T03 展开）。
   - 删除旧 `src/server/journal/generation/v2/` 死代码与 `scripts/journal-v2-sample.ts`，提供简洁的 `scripts/journal-v3-sample.ts` 离线/本地验稿入口。
**Boundaries:** 不修改 `src/domain/photography/`、不修改 `prototype/`、不升级 Next.js、不发起未授权外部付费调用。
**Evidence:** [阶段验收账本](<ACCEPTANCE.md#t02--公开契约读取发布与补印2026-11-26>)。

**Acceptance:**
- A1. 全仓彻底不存在 `createFoundation`、`legacyV24ManualCopies`、`renderJournalCopy` 与旧 V2 31 栏/多轮 `review.ts` 代码；`PublicJournalContentSchema` 严格为 `journal-content-v2`，无 AI 时 `editorial === null` 且 `status === 'data-only'`。
- A2. 每日两刊调度、凌晨 `data-only` 首访、同档确定性投影、头版准入出刊、`pendingGenres` 轻量单章补印及旧 `v1` 数据库记录优雅回退刷新全部通过单测与隔离存储契约测试。
- A3. 全部 `journal-*` 单元/存储测试、`pnpm typecheck`、变更文件 ESLint（`--max-warnings=0`）与 `git diff --check` 全通，静态文案零防御性免责声明。
**Verification:** L3。运行 `vitest`（含隔离数据库测试，如本机 PG 可用）、`pnpm typecheck`、ESLint 与 `git diff --check`。

### [x] T03 — 老报纸“通栏时间轴 + 左文右图”、外拍手册“杂志专栏 + 真实胶片”与纯数据详情重构

**Dependencies:** T02
**Worker:** codex
**Routing rationale:** 在 `journal-content-v2` 双轨契约之上，一次性落地用户拍板的三大前台阅读面重构（报纸不对称左文右图、手册流式跨页专栏与真实胶片插画、详情抽屉彻底去重复长文回归纯数据），并完成 `1440×900` 桌面视觉核验。
**Requirements:** [R03](<REQUIREMENTS.md>)、[R04](<REQUIREMENTS.md>)、[R05](<REQUIREMENTS.md>)。
**Scope:** `src/components/prototype-frontend/{journal-view.ts,journal-graphics.ts,journal-format.ts,handbook-pagination.ts,adapter.ts,runtime.ts,index.tsx}`、`src/app/globals.css`、`tests/unit/{journal-presentation,journal-graphics,journal-format,prototype-adapter,workspace-advice-disclaimer}.test.ts`、`tests/e2e/{interpretation-v10,handbook-overlay,peer-objects,home-advice}.spec.ts`。
**Behavior:**
1. **老报纸头版重构（`journalNewspaperHtml` + `globals.css`）**：
   - 上部保留报头、最简期次身份（`晨刊 / 午刊 / 天气与摄影数据版`）、通栏大标题（AI 期取 `frontPage.headline`，`data-only` 期显示客观地点气象题头）、风险横幅及**通栏三轨时间轴**（含可点击窗口卡与双空合并条）。
   - 下部改为约 `60% : 40%` 黄金比例不对称双栏（`.journal-editorial-grid`）：
     - **左主栏（叙事区）**：AI 期渲染《今日总编手记》连贯段落（`frontPage.paragraphs`）+ 底部「外拍手册导览」（风光/人像/街拍各带语义状态签与 `frontPage.genreHighlights[genre]`，点击整行直接翻开外拍手册对应题材对开 `data-nav="book"` + `data-genre-target`）；`data-only` 期渲染版式化的「今日候选拍摄时段总览卡」与诚实编辑部状态框（区分凌晨待 `08:00` 出刊、正在撰稿准备中、站点未启用 AI 等具体原因）。
     - **右图谱栏（纯图形区）**：紧凑排布「光线阶段小表」+「当前天气格」+「光线变化与辐射图表 ↗」按钮，分隔线下方排「晚霞语义状态签 + SVG 晚霞方位罗盘 + 峰值与评价时段指标 + 晚霞热力图与模型依据 ↗」按钮，**彻底清零右栏 AI 碎句**。
   - 保持桌面报纸两次折叠入袋动效（`buildFolds` / `measurePaperStart` / `widePaperFlow`）与表盘选时游标联动零回归。
2. **外拍手册杂志专栏与跨页升级（`journalBookHtml` + `handbook-pagination.ts` + `globals.css`）**：
   - 每章起始页呈现题材标题、语义状态签、**可点击候选时段胶囊条**（点击打开对应 `window-*` 详情）、章首导言 `lead` 与受光示意图 `diagramHtml(genre)`。
   - 正文渲染 `sections`（2–3 个随天立题 `<h3>` 小标题及多段正文）；升级 `paginateJournalHandbook` 以支持含多段 `<p>` 的自然小节块与结构化「胶片装填」尾栏卡（`.journal-film-card`）按句子边界自然跨页排印，保持页内绝对无滚动、无截字、奇数页补齐双面对开。
   - 「胶片装填」尾栏直接以 `{ type: chapter.film.type, sensitivity: chapter.film.sensitivity, reason: chapter.film.note, caveat: '' }` 调用 `filmIllustrationHtml` 与 `filmLabel`，**呈现真实匹配的胶片罐插画（无 `示例 ·` 前缀）**；章末放置唯一「查看本题材气象依据与参考知识 ↗」入口。
   - 当处于 `data-only` 或该题材在 `pendingGenres` 中缺席时，左页排标题、状态签、受光示意图与结构化时段表，右页排印刷体状态说明框与气象依据入口，零模板句混排。
3. **详情抽屉回归 100% 纯数据与出处溯源（`journalLightHtml` / `journalTimelineDetailHtml` / `journalAdviceHtml` / `journalSunsetHtml` / `journalSourcesHtml`）**：
   - 保持 `.detail-shell` 左粘性目录 + 右滚动区、锚点与滚动恢复不变，移除全部旧 `copy.full` 长文段落。
   - `advice-{genre}` 升级为「本题材气象依据与参考知识」抽屉（左目录：`相关时段`、`目标模型评估`、`气象与光线依据`、`参考知识`、`技术记录`）；`sources` 同步支持 `data-only` 状态（首行显示 `天气与摄影数据版`）并汇总 `frontPage` 与各 `chapters` 引用的全部 CC BY 4.0 知识条目。
4. **无脚本 `<noscript>` 同步更新**：按线性顺序完整输出头版手记（或数据版摘要）、3 篇完整题材专栏、时段表与来源依据。
**Boundaries:** 不改 `/showcase` 展示页样例与海报（留给 T04）、不改 `src/domain/photography/`、不改 `prototype/`、不改拍摄计划本与账户设置。
**Evidence:** [阶段验收账本](<ACCEPTANCE.md#t03--报纸手册与数据抽屉已验收>)。

**Acceptance:**
- A1. `1440×900` 桌面实景下，老报纸呈清晰的“通栏三轨时间轴 + 左主笔手记/手册导览 + 右光线气象与晚霞罗盘图谱”双栏版式；点击左栏三题材导览直接抽出并翻至外拍手册对应题材章；折报入袋动效完好。
- A2. 外拍手册完整呈现题材时段条、受光图、2–3 个自然小节跨页排版与真实匹配的胶片罐插画尾栏，页内零滚动；`data-only` 态与单章 `pendingGenres` 缺席态干净自然、零机器模板伪句子；6 类详情抽屉全为干净的数据图表与溯源、无重复长文。
- A3. 全部相关单测、Playwright 桌面 E2E（`--project=wide`）、`pnpm typecheck`、ESLint（`--max-warnings=0`）、`git diff --check` 及 `temp/stage06-t03-desktop/` 多状态实景截图通过主代理逐图审阅，静态文案零防御性免责声明。
**Verification:** L3（含桌面 Playwright E2E 与 `1440×900` 多状态实景截图）。

### [x] T04 — `/showcase` 展示页全站版式统一、旧非日刊回退收敛与全量构建总验收

**Dependencies:** T03
**Worker:** codex
**Routing rationale:** 将 `/showcase` 展示页与静态海报同步统一到新版 V3 报纸与杂志手册体验，消除仓库内最后一套旧等宽三栏/六分项版式分叉，并完成全站单测、桌面 E2E、类型检查与生产构建总验收。
**Requirements:** [R03](<REQUIREMENTS.md>)、[R04](<REQUIREMENTS.md>)、[R05](<REQUIREMENTS.md>)。
**Scope:** `src/components/showcase/{demo.tsx,showcase.tsx,showcase.css}`、`src/content/showcase/{briefing.json,journal.ts}`（新增固定 V3 演示期次快照）、`src/components/prototype-frontend/adapter.ts`、`scripts/build-showcase.mjs`、`public/showcase/{journey,handbook,planner}.webp`、`tests/e2e/showcase.spec.ts`（或既有展示页/全站 E2E）及受影响单测。
**Behavior:**
1. **构建固定 V3 展示样例并接入 `/showcase/demo`（`src/content/showcase/` + `demo.tsx`）**：
   - 基于现有上海固定演示天气样例构造一份完全通过 `SharedJournalReadSchema` 校验的 V3 演示快照（明确标注人工合成演示数据，包含一篇富有画面感的《今日总编手记》与风光/人像/街拍三篇完整杂志专栏及匹配胶片装填卡）。
   - `ShowcaseDemo` 将该 V3 `journal` 快照一并传入 `pageHtml` 与 `mountPrototype`，使 `/showcase` 的日报折叠、随身仪表与外拍手册翻页交互与正式主页 100% 同源同版式。
2. **更新静态海报与收敛旧回退分支**：
   - 更新 `public/showcase/{journey,handbook,planner}.webp` 静态首屏/无脚本海报图，使其与新版左文右图日报及杂志专栏手册画面严格一致。
   - 检查并收敛 `adapter.ts` 中仅服务旧非共享日刊的冗余报纸/手册排版分支（保留测试或 `storage-unavailable` 所需的最小纯数据安全兜底，确保不再残留旧等宽三栏伪文案或死板六分项手册）。
3. **全站桌面总验收与生产构建**：
   - 运行全量单测、桌面 Playwright E2E（覆盖正式主页、外拍手册、详情抽屉、计划本、订阅单与 `/showcase` 展示页）、`pnpm typecheck`、ESLint（`--max-warnings=0`）、Next.js `16.4.6` 的 `pnpm build` 与 `git diff --check`。
   - 产出 `temp/stage06-t04-showcase/` `1440×900` 实景截图供主代理终审。
**Boundaries:** 验收覆盖正式站点和桌面展示页，依赖升级限于获授权的 Next.js `16.4.6` 安全更新，静态文案严守零防御性免责红线。
**Evidence:** [阶段验收账本](<ACCEPTANCE.md#t04--展示样刊与联合验收>)。

**Acceptance:**
- A1. `/showcase` 展示页的日报、折报入包、外拍手册翻页及静态 `.webp` 海报与正式 V3 主页视觉完全一致，演示身份标识清楚，计划本演示互不串味。
- A2. 全仓单测、桌面 Playwright E2E（`--project=wide`）、`pnpm typecheck`、`pnpm lint`（零错误、零警告）、`pnpm build` 与 `git diff --check` 全部通过。五份 T09 封存源码按 [ESLint 配置中的确切路径](<../../../../../../../../../eslint.config.mjs>) 排除，逐份核对原封存记录的 SHA-256。
- A3. 主代理完成全套桌面实景截图与静态文案红线终审，确认阶段 06 全部需求 R01–R05 闭环。
**Verification:** L3（全量单测 + 桌面 E2E + `pnpm build` + 全表面视觉核验）。
