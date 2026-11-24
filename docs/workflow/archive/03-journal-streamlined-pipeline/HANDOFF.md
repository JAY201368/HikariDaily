# 阶段 03 交接 · 摄影日刊轻量化生成（V2）

2026-11-24，用户明确批准按方案 A 结项 T07 并关闭归档 `03-journal-streamlined-pipeline`（7/7 任务卡全部验收），准备启动阶段 04（一天两刊：`08:00` 晨刊 + `14:00` 午刊）。[V2 设计](<../../../JOURNAL_PIPELINE_V2_DESIGN.md>) · [核心决策](<files/docs/DECISIONS.md>) · [阶段 03 任务卡](<files/docs/workflow/stages/03-journal-streamlined-pipeline/TASKS.md>) · [阶段 03 验收账本](<files/docs/workflow/stages/03-journal-streamlined-pipeline/ACCEPTANCE.md>)

## 已交付能力及验收证据

| 任务 | 验收能力与接口变更 | 验收证据 |
| --- | --- | --- |
| T01 | HTTP 模型传输新增 SSE 增量读取与分层字节预算（非流式 256 KiB、SSE 流 8 MiB、单行/单事件/审计前缀/拼装正文各 256 KiB）、空闲/总超时分离、原生 `json_object`/`json_schema`、按阶段 `reasoningEffort`/`maxTokens`、可选同源 `escalationModel` 升级位与并发 4，保留命名档案版本撤权、DNS/TLS 固定与 Codex 隔离 | [T01-E1](<files/docs/workflow/stages/03-journal-streamlined-pipeline/ACCEPTANCE.md#t01-e1--sse-传输与命名模型档案>) · [T01-E2](<files/docs/workflow/stages/03-journal-streamlined-pipeline/ACCEPTANCE.md#t01-e2--sse-分层字节预算验收>) |
| T02 | 冻结 `src/domain/photography/` 边界下构建人类可读 `CompactBrief`、轻量综合分析 `CompactAIAnalysis` 与融合权重上限映射，废除旧位掩码数量协议与手工 `factIds`/`evidenceIds` | [T02-E1](<files/docs/workflow/stages/03-journal-streamlined-pipeline/ACCEPTANCE.md#t02-e1--精简简报与冻结融合>) |
| T03 | 4 主题组（总览/风光/人像/街拍）共享字节一致稳定前缀并行编辑、总览预热释放、三轮增量分层审查（组内 + 跨组）、展示理由局部返修与确定性回退、边缘手册子项 `FALLBACK_READY`（整期 ≤ 3）、15 分钟硬上限与 3 次共享技术重试 | [T03-E1](<files/docs/workflow/stages/03-journal-streamlined-pipeline/ACCEPTANCE.md#t03-e1--分组编排三轮审查与增量恢复>) |
| T04 | PostgreSQL 迁移 `029`（`journal_v2_runs` / `journal_v2_items`），事务租约/fencing/配置版本防覆盖保护与逐栏断点续跑 | [T04-E1](<files/docs/workflow/stages/03-journal-streamlined-pipeline/ACCEPTANCE.md#t04-e1--迁移-029-与事务检查点>) |
| T05 | 隔离实测入口、真实 `SIGKILL` 离线恢复、审查格式单次容错、静态文案红线与 V2 正文软引导分层（[REV-03-05](<files/docs/workflow/stages/03-journal-streamlined-pipeline/ACCEPTANCE.md#rev-03-05--静态文案红线分层与-3-类阻断审查>)，语义审查收敛为 3 类客观高危阻断）、未知光线保持未知提示，及 DeepSeek 完整 31 栏候选基线 | [T05-E1](<files/docs/workflow/stages/03-journal-streamlined-pipeline/ACCEPTANCE.md#t05-e1--a7-3-类阻断审查离线验收与-t05-整卡结项>) · [T05-P8](<files/docs/workflow/stages/03-journal-streamlined-pipeline/ACCEPTANCE.md#t05-p8--完整-deepseek-隔离候选与人工审读>) |
| T06 | `executeLeasedJournalGeneration` / `createJournalScheduler` 切换至 V2 引擎 + PostgreSQL Checkpoint；简化 `reader/applicability.ts` 与 `generation/validation.ts`（零中文语义正则，旧 v1 期次平滑降级基础版并按 V2 刷新）；彻底删除 60 个旧数量编码 / `patch-v2` / 99 块死代码与失效测试文件；全量单测、246 项隔离 PostgreSQL 契约、`pnpm typecheck` 与 `pnpm build` 通过 | [T06-E1](<files/docs/workflow/stages/03-journal-streamlined-pipeline/ACCEPTANCE.md#t06-e1--v2-后台调度切换读端简化与旧协议清理验收>) |
| T07 | 隔离环境真实模型端到端出刊、双真实 `SIGKILL` 零重派恢复与唯一原子发布、三例冻结样本真实基准、分析理由去 `W`/`K_` 键提示补齐（67/67 V2 单测 + typecheck + ESLint 通过），以及 `01/T15` A1–A6 与 23 城容量账本核销 | [T07-E1](<files/docs/workflow/stages/03-journal-streamlined-pipeline/ACCEPTANCE.md#t07-e1--阶段-03-端到端验收结项与分析去键补齐>) · [T07-P3](<files/docs/workflow/stages/03-journal-streamlined-pipeline/ACCEPTANCE.md#t07-p3--修复-fe451c4-后的第三轮隔离实测南昌首期-4-分-22-秒实发出刊ordinarymissing-完整成稿>) · [T07-P2](<files/docs/workflow/stages/03-journal-streamlined-pipeline/ACCEPTANCE.md#t07-p2--充值后第二轮隔离实测a3a4-通过a1a2-暴露-4-处可定向修复的-v2-边界问题>) |

## 实测表现与历史对照（DeepSeek 隔离档案 `deepseek-flash` / `journal-v2.4`）

| 样本 / 场景 | 墙钟耗时 | 调用数 | 已知总 Token | 缓存命中率 | 结果与对照 |
| --- | --- | --- | --- | --- | --- |
| 阶段 02 旧协议 `multi-window`（基线） | 超时失败 | — | 1,156,042 | 0.80% | 未产出候选 |
| 阶段 03 `T05-P8` `multi-window`（31 栏） | 312.4 秒（5m 12s） | 24 | 226,021 | 53.20%（编辑 70.92%） | 完整组装 31 栏，零超时 |
| 阶段 03 `T07-P3` `missing`（27 栏） | 194.5 秒（3m 14s） | 24 | 129,264 | 39.52% | 完整组装，首过 81.48%，0 降级 |
| 阶段 03 `T07-P3` `ordinary`（30 栏） | 250.2 秒（4m 10s） | 27 | 178,861 | 47.09% | 完整组装，首过 76.67%，0 降级 |
| 阶段 03 `T07-P3` 南昌空白地点端到端（32 栏） | 262.8 秒（4m 22s） | 17 | 157,193 | 48.42% | 61 点真实天气 → 原子发布第 1 期 → 1440×900 桌面报纸/手册一致 |
| 阶段 03 `T07-P2` 双真实 `SIGKILL` 恢复 | 299.4s（A3a）/ 11.4s 接管（A3b） | 27 / 接管 0 | 165,476 / 接管 0 | 51.96% | 已合格栏目与就绪候选零重派、唯一发布、旧 fence 返回 `LEASE_LOST` |

**实测 vs 推算容量（原每小时方案基线，将在阶段 04“一天两刊”中显著下调）：**
- 按实测单期 157K–179K tokens、每城每日 1 期串行推算，23 城每日约 3.0M–4.1M tokens、墙钟约 75–96 分钟（未实测多城并发）。
- 按历史每小时检查基线，23 城 61 点 Open-Meteo 气象加权额度约 16,569 单位/日（497,076/30 天，超过 10,000/日免费上限），单次冷加载 217.1 单位（23 城一次 4,993.3 单位）。阶段 04 改为每日 08:00/14:00 两次检查后，23 城常规天气日加权额度预计大幅降至免费额边缘，届时需以阶段 04 新周期重新核算。

## 遗留微瑕与 `01/T15` 核销边界

- **阶段 03 接受的已知局部微瑕（无未关闭任务卡）：**
  1. `brief.ts` 分析提示词禁止 `editionAngle` 与各 `reason` 输出内部 `W`/`K_` 键的补丁已于 `T07-E1` 落地并通过 67/67 V2 单测与类型检查，其线上无 `W` 键实证随阶段 04 真实出刊顺带核验。
  2. R3 `ordinary` 与 `missing` 人工审读记录的 6 处轻微措辞/时态微瑕，以及 R3 `multi-window` 第 31 栏 `landscape:advice` 二修终审因降雨覆盖时段范围表述触发 `JOURNAL_V2_CORE_SECTION_EXHAUSTED`（同样本完整 31 栏组装基线见 `T05-P8`），按用户确认方案 A 如实记录留存，不再单独消耗阶段 03 付费复测。
- **`01/T15` A1–A6 核销状态：** A6（真实进程中断恢复）完整通过；A1/A3/A4 覆盖隔离与本机范围（含 `33/33` `photography-capabilities.test.ts` 与 T09 Eye2Sky 物理/融合参数一致复核）；A2/A5 结合 `T07-E1` 修正结项。历史来源见 [阶段 01 交接](<../01-interpretation-shared-journal/HANDOFF.md>) 与 [阶段 02 交接](<../02-journal-block-pipeline/HANDOFF.md>)。

## 阶段 04 规划输入（已锁定的产品方向）

用户已明确下一阶段（拟命名 `04-twice-daily-editions`）的核心产品调整：
1. **每日两刊频次：** 常规共享天气检查与 AI 共享日刊生成同步从每小时切换为北京时间每日两次——**08:00 晨刊**与**14:00 午刊**。
2. **期次间纯确定性投影：** 两次发刊之间不触发自动 AI 重生，前台仍按实时北京时间做确定性时间投影（已结束 / 进行中 / 剩余分钟）。
3. **空白地点按需首期：** 当日尚无期次的地点在任意时刻首次访问时，仍立即触发生成当前对应档期首期。
4. **前台期次表达同步：** 在报纸报头/日期栏、手册页眉与状态栏展示「晨刊 / 午刊」，并将订阅预览纸单中的旧 `07:00 / 12:00` 时段更新为 `08:00 晨刊 / 14:00 午刊`（启动实施前须先与用户完成两项细则与视觉文案确认）。

## 项目级跨阶段未完成事项（继续由 `docs/CURRENT.md` 跟踪）

- Codex 订阅档案真实模型运行（当前仅离线与原生 CLI 契约证据，待显式授权与可用凭据）
- Open-Meteo 付费配额方案、Railway 开通与云端部署、Vercel 跨实例缓存实测
- 中国大陆直连核验、中国地域晚霞实测与独立评估
- 微信身份、订阅存储、发送与调度（阶段二）
- 中文输入法实机核验、Figma 最新原型同步、素材公开使用权与数据许可复核
- Next.js `16.4.2` 已知安全公告版本升级（阶段 03 按授权保持同版本并通过构建，升级待用户单独批准）

详见 [项目当前状态](<../../../CURRENT.md>)。
