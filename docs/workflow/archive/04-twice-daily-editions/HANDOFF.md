# 阶段 04 交接 · 共享日刊一天两刊（08:00 晨刊 / 14:00 午刊）

2026-11-24，用户明确批准关闭并归档 `04-twice-daily-editions`（2/2 任务卡全部验收，代码基线 `9b85a6b`）。[视觉基线](<../../../DESIGN_REFERENCE.md>) · [核心决策](<files/docs/DECISIONS.md>) · [当前架构](<files/docs/ARCHITECTURE.md>) · [阶段 04 任务卡](<files/docs/workflow/stages/04-twice-daily-editions/TASKS.md>) · [阶段 04 验收账本](<files/docs/workflow/stages/04-twice-daily-editions/ACCEPTANCE.md>)

## 已交付能力及验收证据

| 任务 | 验收能力与接口变更 | 验收证据 |
| --- | --- | --- |
| T01 | 新增纯共享档期模块 `src/shared/journal-schedule.ts`（`08:00` 晨刊 `checkHour=8`、`14:00` 午刊 `checkHour=14`、凌晨按需基础版 `checkHour=0`、同日存储天气上限 `12h`）；`SharedJournalReadSchema` 的 `edition` / `recordedEdition` 新增必填 `slot: 'morning' \| 'afternoon'`；调度与短 Cron 切至两刊（凌晨常规零调度、空白首访仅拉基础版天气且零 AI、`14:00` 同天气亦强制出正式午刊，复用 `journal_checks.check_hour` 零数据库迁移）；读端与适用性改为同档期确定性前向时间投影（保留原件 V2 审稿证明、配置/知识撤权、气象判断不变与跨日失效，不因纯 `time-projection-changed` 失效或重跑 AI）；上游 `source-loader` 继续保持 `3h` 缓存上限 | [T01-E1](<files/docs/workflow/stages/04-twice-daily-editions/ACCEPTANCE.md#t01-e1--每日两刊档期契约与纯确定性投影验收>) |
| T02 | 报纸日期栏、外拍手册天头、详情身份行与无障碍状态栏最简化为「晨刊」/「午刊」（凌晨准备天气写「正在准备当地天气与基础版。」），「数据与出处」抽屉首行新增 `当前期次：晨刊（08:00） · 第 N 期` / `午刊（14:00） · 第 N 期`（基础版写 `天气与摄影基础版`）；订阅预览纸单切换为 `晨刊 08:00`（默认）与 `午刊 14:00`；静态文案逐行核对零防御性免责声明；完成 233/233 单测、21/21 桌面 Playwright E2E（`--project=wide`，1 条件跳过）、同版本 `pnpm build` 及 7 张 `1440×900` 桌面实景图审阅 | [T02-E1](<files/docs/workflow/stages/04-twice-daily-editions/ACCEPTANCE.md#t02-e1--前台晨刊午刊最简呈现与桌面视觉验收>) |

## 接口、数据与配置影响

- **公共 DTO 变更：** `SharedJournalReadSchema` 的 `edition` 与 `recordedEdition` 现包含必填字段 `slot: 'morning' | 'afternoon'`（服务端由 `state.edition.payload.body.asOf` 推导）。
- **数据库兼容：** 零新 SQL 迁移，直接复用现有 `journal_checks.check_hour`（`0 / 8 / 14`）与 `journal_editions`，备份/恢复与既有约束完全兼容。
- **天气时效分层：** 共享日刊同日存储检查上限为 `JOURNAL_WEATHER_MAX_AGE_MS = 12h`（覆盖 `08:00→14:00` 与 `14:00→24:00` 并拒绝未来时钟或超 12 小时失修数据）；上游 `source-loader` 维持 `MAX_SOURCE_AGE_MS = 3h`（确保 `14:00` 午刊检查获取新上游预报，且 51 项上游缓存契约零回归）。
- **Cron 触发：** `scripts/journal-worker-cron.ts` 继续适配 `railway.cron.example.toml`（`*/5 * * * *`），凌晨无排队任务时返回 `due: false`，`08:00` 与 `14:00` 各按档期唤醒一次。

## 证据适用范围与未完成事项

- **阶段 04 无未完成任务卡：** T01/T02 全部在隔离 PostgreSQL 18.4 与 `1440×900` 桌面浏览器上使用合成天气/模型夹具完成确定性与视觉验收（零外部付费调用）。
- **顺带留待后续真实运行的核验项：** 阶段 03 `T07-E1` 补齐的分析理由去 `W`/`K_` 键提示、原局部微瑕，以及按每日两刊频次重新核算的 23 城 61 点 Open-Meteo 实际日配额，均留待后续获准的真实模型或天气运行时顺带复核。历史基线见 [阶段 03 交接](<../03-journal-streamlined-pipeline/HANDOFF.md>)。
- **项目级跨阶段待办（继续由 [项目当前状态](<../../../CURRENT.md>) 跟踪）：**
  - Codex 订阅档案真实模型运行（待显式授权与可用凭据）
  - Open-Meteo 按每日两刊核算后的配额/付费方案、Railway 开通与云端部署、Vercel 跨实例缓存实测
  - 中国大陆直连核验、中国地域晚霞实测与独立评估
  - 微信身份、订阅存储、发送与调度（阶段二，目标档期已同步为 `08:00 / 14:00`）
  - 中文输入法实机核验、Figma 最新原型同步、素材公开使用权与数据许可复核
  - Next.js `16.4.2` 已知安全公告版本升级（阶段 04 按用户确认暂不升级，待单独评估授权）
