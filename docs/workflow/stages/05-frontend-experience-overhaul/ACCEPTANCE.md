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
