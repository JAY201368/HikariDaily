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
