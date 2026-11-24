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
