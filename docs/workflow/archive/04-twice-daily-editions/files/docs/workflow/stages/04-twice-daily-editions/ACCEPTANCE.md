# 阶段 04 验收账本

本账本按证据编号记录阶段 04（`04-twice-daily-editions`）的独立核验结论、命令、环境与适用边界。静态界面文案与确定性模板严格执行零防御性免责声明红线；桌面视觉验收以 `1440×900` 桌面布局为唯一布局范围。

### T01-E1 · 每日两刊档期契约与纯确定性投影验收

2026-11-24 在基线 `d542fe7` 上派发 `codex-bridge` 任务 `stage04-t01-twice-daily-backend`（session `01a20bed-5cd3-75c2-9a2f-e848cf8b5b20`，`high`），完成全部 18 个后端与共享契约/测试文件改动，零触碰受保护边界（`src/domain/photography/`、`src/server/cache/source-store.ts`、`src/components/prototype-frontend/`、`prototype/`、Next.js 依赖及共享流程文档）。

- **主代理逐行代码复核结论：**
  - `src/shared/journal-schedule.ts` 纯模块（零 Node/server-only 依赖）准确定义 `08:00` 晨刊（`checkHour=8`）、`14:00` 午刊（`checkHour=14`）、`PRE_MORNING_CHECK_HOUR=0`、`JOURNAL_WEATHER_MAX_AGE_MS=12h`、`scheduledEditionSlot`、`scheduledCheckHour`、`visitCheckHour`、`editionSlotFromInstant` 与 `slotStartMs`；`src/shared/journal-read.ts` 在 `recordedEdition` / `edition` 增补必填 `slot: EditionSlotSchema`。
  - `src/server/journal/store/index.ts` 与 `scripts/journal-worker-cron.ts` 复用 `journal_checks.check_hour`（`0 / 8 / 14`），零破坏性数据库迁移；凌晨 `00:00–07:59` 常规 `tick` 与短 Cron 零检查，仅真实空白首访登记一次 `check_hour=0` 基础版天气检查。
  - `src/server/journal/generation/validation.ts` 与 `src/server/journal/reader/applicability.ts` 先对原件完整运行 `checkJournal(..., false)` 与权限/气象判断不变核对，再以 `projectPublishedV2Analysis`（基于领域 `windowId` 直接调用 `fuseJournalAnalysis`）执行同档确定性前向时间投影，不再因纯 `time-projection-changed` 使有效期次失效或重跑 AI；配置切换/停用、知识撤回、气象判断变化、跨日及安全文本校验失败仍立即失效。
  - `src/server/journal/reader/index.ts` 与 `src/server/journal/scheduler/index.ts` 将已落盘同日日刊天气上限切换为 `12h`（上游 `source-loader` 保留 `3h`）；`00:00–07:59` 零 AI 派发且读端无重查循环；`14:00` 即使天气内容相同也强制建午刊目标（不跨档复用晨刊，气象判断仍有效时晨刊平滑可读至午刊发布）；跨档发布门禁与 `slotStartMs` 失败周期边界均到位。
- **主代理独立验证命令与结果（全新隔离 PostgreSQL 18.4，全部退出码 0）：**
  ```sh
  pnpm exec vitest run tests/unit/journal-*.test.ts
  HIKARI_TEST_DATABASE_URL="$ISOLATED_TEST_DATABASE_URL" pnpm test:workspace tests/contracts/journal-*.test.ts tests/contracts/briefing-entrypoints.test.ts tests/contracts/source-loader.test.ts tests/contracts/sunset-source.test.ts
  pnpm typecheck
  git ls-files -m -o --exclude-standard -z -- '*.ts' | xargs -0 pnpm exec eslint --max-warnings=0
  git diff --check
  ```
  - **单测：** 8 份文件 **104/104 通过**（含新增 `tests/unit/journal-schedule.test.ts` 7/7 与 `tests/unit/journal-applicability.test.ts` 5/5）。
  - **隔离 PostgreSQL 契约：** 13 份运行文件 **302/302 通过**（1 份默认 opt-in 存储研究测试跳过），覆盖凌晨零调度/空白首访基础版、08:00 晨刊与同档超 3 小时及窗口跨态纯投影零新增任务、14:00 同天气强制午刊与超 3 小时纯投影、配置/知识撤权与超 12 小时过期、短 Cron 查询，以及 `source-loader.test.ts`（37/37）与 `sunset-source.test.ts`（14/14）上游 3 小时缓存零回归。
  - **静态检查：** `next typegen && tsc --noEmit` 通过，全部 18 份变更/新增 `.ts` 文件 ESLint `--max-warnings=0` 零告警，`git diff --check` 通过。
  - **环境与边界：** macOS 15.7.5 arm64、Node v24.3.0、pnpm 11.26.0、Vitest 5.0.5、PostgreSQL 18.4（临时实例已停止删除）；天气与模型调用使用合成夹具，不含真实上游付费调用。

**T01 A1–A3 全部满足，验收通过。**

### T02-E1 · 前台晨刊午刊最简呈现与桌面视觉验收

2026-11-24 在基线 `0aa284c` 上派发 `codex-bridge` 任务 `stage04-t02-twice-daily-frontend`（session `01a20c08-e1ea-72c1-beb5-d4894f19775b`，`high`），完成全部 12 份前台与测试文件改动，未触及后端逻辑、`prototype/`、Next.js 版本或共享流程文档。

- **主代理逐行代码与静态文案红线复核：**
  - `src/components/prototype-frontend/journal-view.ts`：`journalStatus`（报纸日期栏左侧）、`journalBookHtml`（外拍手册天头）与 `journalIdentity`（详情副标题）对已发布期次均采用最简「晨刊」/「午刊」（不再在报头显示期号），凌晨 `00:00–07:59` 准备天气时写「正在准备当地天气与基础版。」；`journalSourcesHtml`（「数据与出处」抽屉）首位新增 `当前期次` 行，展示 `晨刊（08:00） · 第 N 期` / `午刊（14:00） · 第 N 期`（基础版写 `天气与摄影基础版`），保留全部时间戳、来源与知识条目。
  - `src/components/prototype-frontend/index.tsx`：`sr-only` 状态栏同步「晨刊」/「午刊」与凌晨基础版准备文案。
  - `src/components/prototype-frontend/template.ts` 与 `runtime.ts`：订阅预览纸单投递时段由 `07:00 / 12:00` 更新为 `晨刊 08:00`（默认选中）与 `午刊 14:00`，白名单同步为 `['08:00', '14:00']`，纸张材质、红线排版与交互行为保持不变。
  - **静态文案红线复核通过：** 逐行审阅全部修改后的静态 UI 与确定性文案，零防御性免责声明或同义表述。
- **主代理独立验证与桌面视觉审阅（1440×900）：**
  ```sh
  pnpm exec vitest run tests/unit/journal-presentation.test.ts tests/unit/prototype-adapter.test.ts tests/unit/briefing-client.test.ts tests/unit/journal-schedule.test.ts tests/unit/workspace-advice-disclaimer.test.ts
  pnpm typecheck
  git ls-files -m -o --exclude-standard -z -- '*.ts' '*.tsx' | xargs -0 pnpm exec eslint --max-warnings=0
  pnpm build || pnpm build
  git diff --check
  ```
  - **单测：** 5 份文件 **233/233 通过**（含 `journal-presentation.test.ts` 9/9、`prototype-adapter.test.ts` 37/37、`workspace-advice-disclaimer.test.ts` 167/167、`briefing-client.test.ts` 13/13、`journal-schedule.test.ts` 7/7）。
  - **桌面 Playwright E2E（工作者实跑 `--project=wide`）：** `home-advice`、`peer-objects`、`interpretation-v10` **20/20 通过**（1 项需外部历史实刊路径的 `HIKARI_T12_HISTORICAL_SNAPSHOT` 按条件跳过）；`HIKARI_SOURCE_MODE=fixture` 下 `subscription-overlay` **1/1 通过**。
  - **静态检查与构建：** `pnpm typecheck` 通过；全部 12 份改动 TS/TSX 文件 ESLint `--max-warnings=0` 通过；`pnpm build` 首次遇 Next.js `16.4.2` 已知安全公告中断，同版本重试编译与 `20/20` 静态页面生成全部通过（退出码 0，维持既有 2 条 `codex.ts:75` Turbopack 追踪警告，未升级 Next.js）；`git diff --check` 通过。
  - **桌面 `1440×900` 实景截图主代理逐图核验（零控制台/页面错误、零意外网络请求，存 `temp/stage04-t02-desktop/`，不入库）：**
    - `morning-newspaper-1440x900.png`：报头日期栏仅见 `2026-11-17 · 晨刊` 与右侧 `内容生成 08:02 · 天气检查 08:00`，三栏与时间轴版式完整；
    - `morning-handbook-1440x900.png`：外拍手册左右对开天头统一显示 `2026-11-17 · 晨刊`，无页内滚动；
    - `morning-sources-1440x900.png`：「数据与出处」抽屉首行清晰展示 `当前期次：晨刊（08:00） · 第 1 期`；
    - `afternoon-newspaper-1440x900.png` 与 `afternoon-sources-1440x900.png`：报头显示 `2026-11-17 · 午刊` 与 `内容生成 14:02 · 天气检查 14:00`，出处抽屉首行显示 `午刊（14:00） · 第 2 期`；
    - `premorning-foundation-1440x900.png`：凌晨 `02:30` 清晰呈现 `2026-11-17 · 天气与摄影基础版` 与 `天气检查 02:30`；
    - `subscription-slip-1440x900.png`：订阅预览纸单居中 760px、单选更新为 `晨刊 08:00` / `午刊 14:00`，选中 `14:00` 提交后准确显示预览回执与 `预览单` 印章。
  - **环境：** macOS 15.7.5 arm64、Node v24.3.0、pnpm 11.26.0、Next.js 16.4.2、Vitest 5.0.5、Playwright 1.64.1、Chromium 156.0.8078.4（仅桌面布局，无遗留进程）。

**T02 A1–A3 全部满足，阶段 04 全部 2/2 任务卡验收完成，待用户确认后归档。**
