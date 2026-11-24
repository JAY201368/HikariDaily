# 阶段 04 任务卡 · 一天两刊（08:00 晨刊 / 14:00 午刊）

依赖顺序：`T01 → T02`。主代理维护状态与验收；每卡完成后提交局部检查点。

### [x] T01 — 每日两刊档期契约、后端调度与期次间纯确定性时间投影

**Dependencies:** None
**Worker:** spec-worker-sol-high
**Routing rationale:** 涉及共享档期规则、公共 DTO、PostgreSQL 检查去重与调度/读端适用性核心状态机及隔离契约测试更新，需要严谨保持租约、权限撤回、天气新鲜度与零迁移兼容。
**Requirements:** [R01](<REQUIREMENTS.md>)、[R02](<REQUIREMENTS.md>)、[R03](<REQUIREMENTS.md>)（后端 DTO 部分）、[R04](<REQUIREMENTS.md>)。
**Scope:** `src/shared/journal-schedule.ts`（新增）、`src/shared/journal-read.ts`、`src/server/journal/store/index.ts`、`src/server/journal/places/index.ts`、`src/server/journal/reader/{index.ts,applicability.ts}`、`src/server/journal/generation/validation.ts`、`src/server/journal/scheduler/index.ts`、`scripts/journal-worker-cron.ts`、`src/server/journal/{runtime,store}/README.md`、`tests/unit/journal-schedule.test.ts`（新增）、`tests/fixtures/shared-journal*.ts` 及受影响的 `tests/contracts/{journal-*,briefing-entrypoints}.test.ts`。
**Behavior:**
1. 新增纯共享模块 `src/shared/journal-schedule.ts`（零 `node:crypto`/server-only 依赖，供服务端与浏览器共用），定义 `JournalEditionSlot`（`'morning' | 'afternoon'`）、`JOURNAL_EDITION_SLOTS`（晨刊 `08:00` `checkHour=8`、午刊 `14:00` `checkHour=14`）、`PRE_MORNING_CHECK_HOUR = 0`、`JOURNAL_WEATHER_MAX_AGE_MS = 12 * 60 * 60_000`、`scheduledEditionSlot`、`scheduledCheckHour`、`visitCheckHour`、`editionSlotFromInstant` 与 `slotStartMs`。
2. 在 `src/shared/journal-read.ts` 为 `recordedEdition` 与 `edition` 新增必填字段 `slot: EditionSlotSchema`；在 `src/server/journal/reader/index.ts` 中依据已发布期次目标评估时刻 `state.edition.payload.body.asOf` 推导填充 `slot`（`hour >= 14 ? 'afternoon' : 'morning'`）。
3. 更新 `src/server/journal/store/index.ts`、`src/server/journal/places/index.ts` 与 `scripts/journal-worker-cron.ts`：`enqueueCurrentCheck(placeId)` 使用 `visitCheckHour(now)`（`00:00–07:59 → 0`、`08:00–13:59 → 8`、`14:00–23:59 → 14`）；新增 `enqueueScheduledCheck(placeId)` 使用 `scheduledCheckHour(now)`（`00:00–07:59` 无操作，`08:00–13:59 → 8`，`14:00–23:59 → 14`）；`requestWeatherRecheck` 将修订挂到 `visitCheckHour(now)`；`journal-worker-cron.ts` 按 `scheduledCheckHour(now)` 判断待补常规检查（`00:00–07:59` 不触发常规活跃地点检查，保留常驻同步、凌晨空白首访 `check_hour=0` 排队任务、待处理刷新与控制唤醒）。
4. 更新 `src/server/journal/reader/applicability.ts` 与 `src/server/journal/generation/validation.ts`：保持原件完整 `checkJournal(original.body, saved.models, saved.fusion, originalAI, saved.knowledge, v2Audit)` 校验、`computation-authority-changed` 权威撤回校验与 `photography-judgment-changed` 气象判断不变校验；移除纯 `time-projection-changed` 导致的有效期次失效，改用 `fuseJournalAnalysis(models.photography, models.sunset, mappedFromOriginalAI, inputs.parameters.fusion, 'authored')` 做确定性前向时间投影，实时重建 `timeline.windows`、`mainWindowIds`、`waitingWindowIds`、`recordWindowIds`、`sunset.windows`、`asOf` 与 `facts`，保留全部已审 AI 正文与展示理由，并完整通过结构、安全文本、`sectionPlan`、`knowledgeApplies` 与 `factEnvelope` 校验。
5. 更新 `src/server/journal/reader/index.ts` 与 `src/server/journal/scheduler/index.ts`：已落盘同日日刊天气时效上限改用 `JOURNAL_WEATHER_MAX_AGE_MS`（12 小时，保留 `src/server/cache/source-store.ts` 3 小时上限不变）；`00:00–07:59` 时 `checkOne` 仅完成基础版天气检查（`generation: null`）且不触发 `requireGeneration`，`reader.read` 不触发 `!inputs && config?.enabled` 重查或 AI 刷新，天气就绪后返回 `status: 'foundation'`、`backgroundUpdating: false`；`tick()` 调用 `store.enqueueScheduledCheck`；`14:00` 进入午刊档后，即使气象内容相同也不得跨档复用晨刊或保留晨刊目标，必须生成正式午刊；失败周期重启边界改为 `slotStartMs(now)`；同档内纯时间推进不再触发自动 `requestRefresh` 或在途/发布阶段误杀刚完成的合法 V2 候选。
6. 同步更新 `src/server/journal/{runtime,store}/README.md`、共享夹具及全量相关单测与隔离 PostgreSQL 契约测试。
**Boundaries:** 不改动 `src/domain/photography/`、`src/server/cache/source-store.ts`、`src/components/prototype-frontend/`、`prototype/` 及 Next.js 依赖版本；不新增数据库表结构变更。
**Acceptance:**
- A1. 新增并运行 `tests/unit/journal-schedule.test.ts`，覆盖 `00:00` / `07:59` / `08:00` / `13:59` / `14:00` / `23:59` 全部边界、`slotStartMs`、`editionSlotFromInstant` 及 `JOURNAL_WEATHER_MAX_AGE_MS`。
- A2. 隔离 PostgreSQL 契约证明（含 `journal-runtime.test.ts`、`journal-store.test.ts`、`journal-generation.test.ts`、`briefing-entrypoints.test.ts`）：
  - `00:00–07:59` `tick` 零检查、空白地点首访仅跑 `check_hour=0` 基础版且零 AI 生成、读端零重查循环；
  - `08:00` 晨刊正常生成并标记 `slot: 'morning'`，随后 `09:00` / `11:30` / `13:30`（含窗口从 `future` → `ongoing` → `past` 且超过 3 小时）读端维持 `status: 'published'`、窗口状态实时投影更新且新增 AI/天气任务为零；
  - `14:00` 午刊检查（即使天气内容不变）必触发正式午刊生成并发布 `slot: 'afternoon'`，随后 `18:30` / `22:30`（超过 3 小时、12 小时内）维持午刊实时投影零重生；
  - 站点配置切换、知识撤回、气象判断变化与超 12 小时天气过期仍立即失效并按规则刷新；
  - `source-loader.test.ts` 与 `sunset-source.test.ts` 既有 3 小时上游缓存契约零回归。
- A3. `pnpm typecheck` 与全部受影响文件 ESLint（`--max-warnings=0`）及 `git diff --check` 通过。
**Verification:** L3。运行 `tests/unit/journal-*.test.ts`、受影响隔离 PostgreSQL `tests/contracts/{journal-*,briefing-entrypoints,source-loader,sunset-source}.test.ts`、`pnpm typecheck`、ESLint 与 `git diff --check`。
**Evidence:** [T01-E1](<ACCEPTANCE.md#t01-e1--每日两刊档期契约与纯确定性投影验收>)。主代理独立复核 18 份变更文件并在全新隔离 PostgreSQL 18.4 验证通过：8 份单测 104/104 通过；13 份隔离契约 302/302 通过（1 opt-in 跳过，含 `source-loader` 37/37 与 `sunset-source` 14/14 上游 3h 缓存零回归）；`pnpm typecheck`、ESLint（0 warning）与 `git diff --check` 全部通过。

### [x] T02 — 前台「晨刊 / 午刊」最简报头、详情出处与订阅预览同步及桌面视觉验收

**Dependencies:** T01
**Worker:** spec-worker-sol-high
**Routing rationale:** 落地用户已确认的前台期次最简文案、详情抽屉档期与期号展示、订阅预览纸单 `08:00 / 14:00` 改造，并执行 `1440×900` 桌面 Playwright 视觉验收与全量构建校验。
**Requirements:** [R03](<REQUIREMENTS.md>)、[R04](<REQUIREMENTS.md>)。
**Scope:** `src/components/prototype-frontend/{journal-view.ts,index.tsx,template.ts,runtime.ts}`、`tests/unit/{prototype-adapter,briefing-client}.test.ts`、`tests/e2e/{subscription-overlay,peer-objects}.spec.ts` 及必要的桌面视觉验证脚本（截图输出至 `temp/stage04-t02-desktop/`，不入库）。
**Behavior:**
1. 更新 `src/components/prototype-frontend/journal-view.ts`：`journalStatus`（报纸日期栏左侧）、`journalBookHtml`（外拍手册天头）与 `journalIdentity`（详情副标题）对已发布期次仅显示「晨刊」或「午刊」（无正式期次保持「基础版」/「天气与摄影基础版」）；`preparing` 在 `00:00–07:59`（`scheduledEditionSlot(journal.projectedAt) === null`）且尚无天气时显示「正在准备当地天气与基础版。」；`journalSourcesHtml`（「数据与出处」详情抽屉）在 `<dl>` 首位新增 `<dt>当前期次</dt><dd>晨刊（08:00） · 第 N 期</dd>`（或 `午刊（14:00） · 第 N 期` / `天气与摄影基础版`），保留 `内容生成`、`天气检查`、`阅读投影` 与来源/知识列表。
2. 更新 `src/components/prototype-frontend/index.tsx`（`sr-only` 状态栏），与 `journalStatus` 同步使用「晨刊」/「午刊」与凌晨基础版准备文案。
3. 更新 `src/components/prototype-frontend/template.ts` 与 `src/components/prototype-frontend/runtime.ts`，将订阅预览纸单两个单选时段从 `晨刊 07:00` / `午刊 12:00` 改为 `晨刊 08:00`（`value="08:00"`，默认选中）与 `午刊 14:00`（`value="14:00"`），同步 `runtime.ts` 白名单为 `['08:00', '14:00']`。
4. 同步更新前端单测与 Playwright E2E 测试，并在 `1440×900` 桌面端截取晨刊、午刊、凌晨基础版、「数据与出处」抽屉与订阅预览纸单实景画面供主代理复核。
**Boundaries:** 保持原有纸报/手册/纸单材质、配色、字体、排版、动效与无脚本输出不变，不新增按钮或装饰徽章；不改动 `prototype/` 与窄屏/移动适配；不升级 Next.js；静态文案严格遵守零防御性免责红线。
**Acceptance:**
- A1. 前端单测与 Playwright E2E（含订阅预览纸单 `08:00 / 14:00` 切换、提交与状态保留）全部通过，静态文案语义复核零防御性免责声明。
- A2. `pnpm typecheck`、受影响文件 ESLint（`--max-warnings=0`）与 `pnpm build`（同版本 Next.js `16.4.2`，若遇安全公告提醒按既有约定重试并如实记录）通过。
- A3. 桌面 `1440×900` Playwright 视觉实测并产出截图（存至 `temp/stage04-t02-desktop/`，不提交进 Git），逐项核对：
  - 晨刊：报纸报头仅显示 `YYYY-MM-DD · 晨刊` + 右侧生成/检查时间、手册天头显示 `YYYY-MM-DD · 晨刊`、「数据与出处」抽屉清晰展示 `晨刊（08:00） · 第 N 期`；
  - 午刊：报纸报头仅显示 `YYYY-MM-DD · 午刊`、手册天头显示 `YYYY-MM-DD · 午刊`、「数据与出处」抽屉清晰展示 `午刊（14:00） · 第 N 期`；
  - 凌晨基础版：展示 `天气与摄影基础版` 且无多余报错或免责声明；
  - 订阅预览纸单：默认选中 `晨刊 08:00`，可切换 `午刊 14:00` 并正确渲染预览回执。
**Verification:** L2/L3（含桌面视觉核验）。运行受影响单测、Playwright 桌面 E2E + 视觉截图脚本、`pnpm typecheck`、ESLint、`pnpm build` 与 `git diff --check`，由主代理直接审阅截图并核对静态文案红线。
**Evidence:** [T02-E1](<ACCEPTANCE.md#t02-e1--前台晨刊午刊最简呈现与桌面视觉验收>)。主代理逐行复核 12 份变更文件并确认静态文案零防御性免责声明，直接审阅全部 7 张 `1440×900` 桌面实景截图（晨刊/午刊报头、手册天头、数据与出处抽屉首行档期与期号、凌晨基础版及订阅预览纸单 `08:00/14:00`）；独立运行 5 份单测 233/233 通过、`pnpm typecheck`、ESLint（0 warning）、`pnpm build`（同版本重试通过）与 `git diff --check` 全通，结合桌面 Playwright E2E 21/21 通过（1 条件跳过）。
