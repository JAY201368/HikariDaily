# 阶段 05 验收账本

本账本按证据编号记录阶段 05（`05-frontend-experience-overhaul`）的独立核验结论、命令、环境、视觉审阅结果与适用边界。静态界面文案与确定性模板严格执行零防御性免责声明红线；桌面视觉验收以 `1440×900` 桌面布局为唯一布局范围。

### T01-E1 · 清理机器语言、消除冗余倾倒与绝对时间词表统一验收

2026-11-24 在基线 `a71d060` 上派发 `codex-bridge` 任务 `stage05-t01-copy-cleanup-and-format`（session `01a20d2c-8932-7550-a195-cd8361f9880e`，`gpt-6.2-sol` / `high`），完成提交 `95b7f32` 共 24 份文件改动，零触碰受保护边界（`src/domain/photography/`、`prototype/`、Next.js 依赖、账户/计划本及共享流程文档）。

- **主代理逐行代码与红线复核结论：**
  - `src/components/prototype-frontend/journal-format.ts` 与 `src/content/journal/wording.ts`：完整实现诊断码与技术用语白话翻译（`COVERAGE_INCOMPLETE`、高度场/气溶胶/采样覆盖、辐射配对、分歧阈值）、适用时段区间合并去重（`mergeTimedNotes` / `mergeRanges`）、隐藏 `eligible` 的 `qualificationBadge`、区分“今日已结束”与风险阻断的语义状态映射 `genreDisplayState`（红色严格保留给风险）、以及光线（`阳光直射 / 云层柔光 / 云隙混合光 / 晨昏暮光`）与大气通透度（`大气通透 / 大气微朦 / 大气偏浑`）统一词表。
  - `src/components/prototype-frontend/journal-view.ts` 与 `adapter.ts`：报纸、手册与详情全部按原稿 `copy.short`/`copy.full` 呈现，彻底移除 `<details><summary>纸面短段</summary>`、文末拼接的“当前无符合资格的主推窗口。当天记录N段。”与 9× 重复 `factIds` 倾倒；将去重依据收进 `.detail-evidence`，将模型版本/近似方法/文献/JSON 收进 `.detail-tech`；将连续全未知晚霞帧合并压缩；将“阅读投影”改称“当前阅读时间”。
  - `src/server/journal/generation/v2/{analysis.ts,brief.ts,prompts.ts}`、`src/content/journal/index.ts` 及读端兼容（`contracts.ts`, `store.ts`, `validation.ts`, `applicability.ts`, `reader/index.ts`）：升级 `PROMPT_VERSION` 至 `journal-v2.5`，严格要求绝对时间段与精练三栏报刊短段、去块级标签前缀与机读术语；重写 `createFoundation` 确定性文案且零防御性免责声明；通过 `ReadableJournalPromptVersionSchema`、`legacyV24ManualCopies` 与 `normalizeReadablePromptVersion` 完整保持存量 `v2.4` 已发布期次向后可读与回退校验通过。
  - `src/content/interpret/levels.ts`：将水平能见度分档标签从 `很通透 / 通透` 更新为 `很清晰 / 清晰`，与大气通透度彻底分义，零 `BANNED` 违规词。
  - **静态文案与确定性模板零防御性红线复核通过：** 全部新增/改动文案与 `createFoundation` 零防御性免责声明。
- **主代理独立验证命令与结果（全部退出码 0）：**
  ```sh
  pnpm exec vitest run tests/unit/journal-*.test.ts tests/unit/interpret*.test.ts tests/unit/prototype-adapter.test.ts tests/unit/sources-view.test.ts tests/unit/workspace-advice-disclaimer.test.ts
  pnpm typecheck
  git diff --name-only a71d060..95b7f32 -- '*.ts' '*.tsx' | xargs pnpm exec eslint --max-warnings=0
  git diff --check a71d060..95b7f32
  ```
  - **单测：** 21 份文件 **1268/1268 通过**（1 项需数据库环境的 `journal-store-cache.test.ts` 用例由工作者在隔离 PostgreSQL 中补跑 2/2 通过；含新增 `tests/unit/journal-format.test.ts` 及 167/167 免责红线测试）。
  - **工作者补充契约与桌面 E2E 证据：** 隔离 PostgreSQL 分组运行 `journal-runtime`（61/61）与其余 `journal-*` 契约（164/164，1 opt-in 跳过），共 225 项通过；Playwright `--project=wide` `interpretation-v10.spec.ts` 16/16 通过（1 项无外部快照路径按条件跳过）。
  - **静态检查：** `next typegen && tsc --noEmit` 通过；全部 23 份改动 TS/TSX 文件 ESLint `--max-warnings=0` 零告警；`git diff --check` 通过。
  - **环境：** macOS 15.7.5 arm64、Node v24.3.0、pnpm 11.26.0、Vitest 5.0.5。

**T01 A1–A3 全部满足，验收通过。**

### T02-E1 · 三轨跨栏时间轴、平衡三栏报纸与晚霞罗盘图验收

2026-11-24 在基线 `c435a0b` 上派发 `codex-bridge` 任务 `stage05-t02-newspaper-timeline-compass`（session `01a20d44-96a3-7f93-957f-b4beecdbf48a`，`gpt-6.2-sol` / `high`），完成 8 份前台源码/样式/测试文件改动，零触碰受保护边界与共享流程文档。

- **主代理逐行代码、文案红线与桌面视觉审阅结论：**
  - `src/components/prototype-frontend/journal-graphics.ts` 与 `journal-view.ts`：实现同轴对齐三轨时间轴（光线轨与早晚蓝调/黄金定位标、天色与降水轨含图例与表盘选时游标、按风光墨绿/人像暖赭/街拍靛蓝着色的可点击机会轨，重叠窗口自动分行且支持键盘 Enter 打开与 Escape 焦点回归）；`接下来可拍 / 值得等待` 双空时收合为单行状态条并给出明早清晨蓝调天文参考时刻；左栏升级为紧凑「时段｜光质｜反差」小表（夜间合并单行、当前段高亮）+ 报刊式「当前天气格」；中栏状态签语义分级（红色仅留给天气风险）且标题去冗余 `↗`、底部按钮统一印刷风格；右栏以语义状态签 + SVG 晚霞方位罗盘（北 N/东 E/南 S/西 W、日落方位虚线、峰值方位扇区与 0°–90° 仰角标尺）取代大字“未知”与冗长方位注释；页脚输出具体的多源分歧与缺失摘要。
  - `src/components/prototype-frontend/runtime.ts` 与 `adapter.ts`：表盘拨动实时同步报纸及折报副本上的选时游标；`pageHtml` 锚点转换后 `<a>` 与 `<button>` 呈现一致；保持桌面折报入袋动效与无脚本阅读。
  - **主代理视觉审阅与微调：** 审阅 `temp/stage05-t02-desktop/` 4 张 `1440×900` 实景图（日间活跃、日落后空态、晚霞 4 级方位扇区、表盘联动），发现晨昏蓝调/黄金双标引线存在轻微文字交叉，主代理在 `src/app/globals.css` 修正为向外错向展开（清晨蓝调向左、清晨黄金向右；傍晚黄金向左、傍晚蓝调向右）并补拍 `timeline-solar-polish.png` 复验确认零交叉、三栏高度平衡、材质与旧报一致。
  - **静态文案零防御性红线复核通过：** 全部新增空态、图例、表头、罗盘说明与页脚摘要零防御性免责声明。
- **主代理独立验证命令与结果（全部退出码 0）：**
  ```sh
  pnpm exec vitest run tests/unit/journal-*.test.ts tests/unit/prototype-adapter.test.ts tests/unit/workspace-advice-disclaimer.test.ts
  pnpm typecheck
  git ls-files -m -o --exclude-standard -z -- '*.ts' '*.tsx' | xargs -0 pnpm exec eslint --max-warnings=0
  pnpm exec playwright test tests/e2e/interpretation-v10.spec.ts tests/e2e/home-advice.spec.ts --project=wide
  git diff --check
  ```
  - **单测：** 13 份文件 **343/343 通过**（1 项需数据库的缓存测试跳过；含新增 `tests/unit/journal-graphics.test.ts` 与 167/167 免责测试）。
  - **桌面 Playwright E2E（`--project=wide`）：** `interpretation-v10.spec.ts` + `home-advice.spec.ts` **19/19 通过**（1 项需获批外部历史快照路径按条件跳过；Next.js 16.4.2 首次启动遇既有安全公告提醒，同版本重试通过）。
  - **静态检查：** `pnpm typecheck`、全部改动 TS/TSX ESLint `--max-warnings=0` 与 `git diff --check` 全通。
  - **视觉证据（存 `temp/stage05-t02-desktop/`，不入库）：** `newspaper-active-1440x900.png`、`newspaper-post-sunset-1440x900.png`、`newspaper-sunset-assessed-1440x900.png`、`newspaper-dial-synced-1440x900.png`、`timeline-solar-polish.png`。
  - **环境：** macOS 15.7.5 arm64、Node v24.3.0、pnpm 11.26.0、Next.js 16.4.2、Vitest 5.0.5、Playwright 1.64.1。

**T02 A1–A3 全部满足，验收通过。**

### T03-E1 · 左目录右正文详情阅读层、晚霞热力矩阵与结构化时段表验收

2026-11-24 在基线 `5bc5248` 上派发 `codex-bridge` 任务 `stage05-t03-detail-toc-heatmap-tables`（session `01a20d57-0200-7c60-a53e-250206a37a4f`，`gpt-6.2-sol` / `high`），完成 9 份源码/样式/测试文件改动，零触碰受保护边界与共享流程文档。

- **主代理逐行代码、文案红线与桌面视觉审阅结论：**
  - **左目录右正文双栏阅读层（`.detail-shell`）：** 6 类共享日刊详情（光线概览、全天时段、单个窗口、三题材建议、晚霞判断、共享日刊数据与出处）全部接入左侧粘性目录 `.detail-toc` + 右侧正文 `.detail-main`，保持 `dialog#detail` 作为单一原生垂直滚动容器，完整保留点击定位、滚动联动高亮、跨期刷新 `scrollTop` / `data-copy-id` / 筛选态 / 来源视图返回位置恢复以及 `<noscript>` 线性导出。
  - **晚霞详情与热力矩阵：** 彻底移除 25 行空 `<details>`；顶部呈现 4 格指标卡 + 方位罗盘与仰角标尺；全未知帧自动合并为单个事实横幅（含平均/最高覆盖率与非合格资格签）；有值时渲染时间×方位热力矩阵、5 档暖色色阶与未知斜线底纹及实时读数栏；判断依据与技术记录（模型版本、近似、R1–R5、JSON）默认折叠。
  - **全天时段表、光线走势图、题材建议与数据出处：** 全天时段提供 `全部 / 风光 / 人像 / 街拍` 题材筛选与结构化 5 列表格（已结束组默认折叠，全过时自动展开）；光线概览呈现全天阶段表 + SVG 短波辐射与低云量双走势图 + 去重近似方法；风光建议支持 6 项手册子目录跳转，合成期次实测高度收敛至 `2,112 px`，参考知识集中呈现在文末且去 `#/chunks/N · 版本 1` 噪声；数据与出处保留阶段 04 首行期次与 24 小时表下钻。
  - **视觉证据（存 `temp/stage05-t03-desktop/`，不入库）：** 主代理逐图审阅 7 张 `1440×900` 实景图（`detail-sunset-unknown`、`detail-sunset-heatmap`、`detail-timeline`、`detail-overview-light`、`detail-advice-landscape`、`detail-advice-landscape-references`、`detail-sources`），排版层次清晰、暖纸印记风格统一、零溢出错位；静态文案零防御性免责声明。
- **主代理独立验证命令与结果（全部退出码 0）：**
  ```sh
  pnpm exec vitest run tests/unit/journal-*.test.ts tests/unit/sources-view.test.ts tests/unit/prototype-adapter.test.ts tests/unit/workspace-advice-disclaimer.test.ts
  pnpm typecheck
  git ls-files -m -o --exclude-standard -z -- '*.ts' '*.tsx' | xargs -0 pnpm exec eslint --max-warnings=0
  pnpm exec playwright test tests/e2e/interpretation-v10.spec.ts tests/e2e/home-advice.spec.ts --project=wide
  git diff --check
  ```
  - **单测：** 14 份文件 **355/355 通过**（1 项需数据库环境的缓存用例跳过）。
  - **桌面 Playwright E2E（`--project=wide`）：** `interpretation-v10.spec.ts` + `home-advice.spec.ts` **23/23 通过**（1 项需外部历史快照跳过；含 4 项新增 T03 目录/热力图/筛选/出处回归用例；Next.js 16.4.2 首次启动遇既有安全公告提醒，同版本重试通过）。
  - **既有遗留边界说明：** 旧夹具测试 `tests/e2e/sources-detail.spec.ts` 依赖阶段 01 以前已移除的 `.header-refresh` 按钮与非共享日刊入口，在当前主入口不可直接命中；工作者在接回旧入口的隔离副本中独立验证 `sourcesHtml(b, null)` 仍 2/2 通过，确认未引入回归。
  - **静态检查：** `pnpm typecheck`、全部改动 TS/TSX ESLint `--max-warnings=0` 与 `git diff --check` 全通。
  - **环境：** macOS 15.7.5 arm64、Node v24.3.0、pnpm 11.26.0、Next.js 16.4.2、Vitest 5.0.5、Playwright 1.64.1。

**T03 A1–A3 全部满足（遗留旧夹具边界已如实核验记录），验收通过。**

### T04-E1 · 24 小时横向时间轴矩阵、仪器/表盘精修、外拍手册图文恢复与全站桌面构建验收

2026-11-24 在基线 `9b77e5c` 上派发 `codex-bridge` 任务 `stage05-t04-24h-matrix-handbook-qa`（session `01a20d71-946a-7ff1-bb12-29f11eee612e`，`gpt-6.2-sol` / `high`），完成 14 份源码/样式/测试文件改动，零触碰受保护边界（`src/domain/photography/`、`prototype/`、`src/components/shooting-planner/`、`src/components/account/`、`package.json` 及共享流程文档）。

- **主代理逐行代码、文案红线与桌面视觉审阅结论：**
  - **24 小时横向时间轴矩阵（`adapter.ts` + `runtime.ts` + `globals.css`）：** 自动检测全天 24 小时恒定维度（如远景、空气或降水）并提炼至表格上方「全天一致」摘要条，避免 24 格重复折行；主体呈现 `00`–`23` 整点横向列 + 左侧粘性指标行头（天色、气温附 24 小时 SVG 迷你折线走势、降水、风力、带色块光线及非常量维度），当前小时与表盘选中小时高亮联动，点击任意整点正常打开 `#hour-detail` 弹层并保留返回焦点与期次刷新恢复。
  - **仪器详情与表盘摘要精修（`devices.ts` + `adapter.ts` + `runtime.ts`）：** 太阳方位仪 `directionMeaning` 取消对读数的机械复读，改为按太阳高度阶段输出拍摄含义（日落后提示自然光退去与人工光/夜景、低角度提示长投影与侧逆光、中低/高角度提示投影与光位）；测光表/光线仪 `lightReferences` 按当前光线类型动态收敛，天黑时段只说明人工光与夜景、不再堆砌白昼柔光/硬光/忽明忽暗三条科普定义；表盘下方 `.reading-index` 升级为带标签的报刊记录风格小时摘要卡（天色气温、光线、风况远景与关键提示）。
  - **外拍手册图文恢复与版面平衡（`journal-view.ts` + `handbook-pagination.ts` + `globals.css`）：** 在共享日刊外拍手册恢复每个题材的受光示意图（`diagramHtml`）与经典胶片罐插画卡（`filmIllustrationHtml` + `filmLabel`），左页排 `时机 / 用光 / 取景`，右页排 `受光示意图 / 操作 / 胶片 / 备选`；`paginateJournalHandbook` 基于 `Intl.Segmenter` 与不可分割块（`.journal-manual-visual`、首段 `.film-cans`）完成定纸续页，无页内滚动或截字；取消左右两页重复入口，每个题材仅在末页页脚保留唯一 `完整XX建议与依据 ↗`。
  - **视觉证据（存 `temp/stage05-t04-desktop/`，不入库）：** 主代理逐图目视审阅全部 8 张 `1440×900` 实景图（`hours-matrix-1440x900.png`、`hours-detail-popup-1440x900.png`、`device-direction-night-1440x900.png`、`device-light-night-1440x900.png`、`bag-dial-card-1440x900.png`、`handbook-landscape-1440x900.png`、`handbook-portrait-1440x900.png`、`newspaper-final-1440x900.png`），整体版面层次、对齐、印刷暖纸材质与信息可读性一致，零重叠裁切与零防御性免责声明。
- **主代理独立验证命令与结果（全部退出码 0）：**
  ```sh
  pnpm exec vitest run tests/unit/journal-*.test.ts tests/unit/interpret*.test.ts tests/unit/prototype-adapter.test.ts tests/unit/sources-view.test.ts tests/unit/workspace-advice-disclaimer.test.ts
  pnpm typecheck
  git diff --name-only -- '*.ts' '*.tsx' | xargs pnpm exec eslint --max-warnings=0
  pnpm exec playwright test tests/e2e/interpretation-v10.spec.ts tests/e2e/home-advice.spec.ts tests/e2e/handbook-overlay.spec.ts tests/e2e/peer-objects.spec.ts --project=wide
  pnpm exec playwright test tests/e2e/subscription-overlay.spec.ts --project=wide
  pnpm build
  git diff --check
  ```
  - **单测：** 22 份文件 **1300/1300 通过**（1 项需数据库环境的 `journal-store-cache.test.ts` 用例跳过）。
  - **桌面 Playwright E2E（`--project=wide`）：** `interpretation-v10` + `home-advice` + `handbook-overlay` + `peer-objects` **30/30 通过**（1 项需获批外部历史快照跳过）；`subscription-overlay` **1/1 通过**（首次启动遇 Next.js 16.4.2 既有安全公告提醒，同版本重试通过）；`prototype-frontend.spec.ts` 已同步更新选择器，其在非 `HIKARI_SOURCE_MODE=fixture` 默认模式下按预期跳过 21/21。
  - **静态检查与完整构建：** `pnpm typecheck` 通过；全部 13 份改动 TS/TSX 文件 ESLint `--max-warnings=0` 零告警；`pnpm build`（同版本 Next.js `16.4.2`，首次遇已知安全公告提醒，重试编译 2.8s、TypeScript 2.6s、生成 20/20 静态页通过；仅存在既有 `src/server/journal/model/codex.ts:75` 两项 Turbopack 路径追踪提示）；`git diff --check` 通过。
  - **环境：** macOS 15.7.5 arm64、Node v24.3.0、pnpm 11.26.0、Next.js 16.4.2、Vitest 5.0.5、Playwright 1.64.1。

**T04 A1–A3 全部满足，阶段 05（4/4 任务卡）验收通过，待用户确认归档。**
