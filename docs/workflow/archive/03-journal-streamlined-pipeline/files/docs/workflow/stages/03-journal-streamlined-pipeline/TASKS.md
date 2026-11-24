# 阶段 03 · 任务卡

按 T01 → T02 → T03 → T04 → T05 → T06 → T07 实施与验收。T03 与 T04 的接口共同依赖 T02，T05 同时依赖两者。每卡由独立工作者实施，主代理验收后独立提交。[需求](<REQUIREMENTS.md>) · [验收账本](<ACCEPTANCE.md>)

### [x] T01 — 扩展模型传输 SSE 流式与站点档案推理/升级参数

**Dependencies:** None
**Worker:** spec-worker-sol-high
**Routing rationale:** 涉及固定 DNS/TLS 安全传输层改造、SSE 流式超时拆解与加密配置档案向后兼容，需要严谨处理取消、部分响应与安全边界。
**Requirements:** [R01](<REQUIREMENTS.md>)，设计 §5.2。
**Scope:** `src/server/workspace/transport.ts`、`src/server/journal/model/{http.ts,index.ts,profile-settings.ts,config.ts,errors.ts,README.md}`、`scripts/journal-model-config.ts` 及直接单测/契约测试（`tests/contracts/journal-model*.test.ts`、`tests/contracts/workspace-transport.test.ts`、`tests/unit/journal-model-sse.test.ts`）。不改 Codex 监督进程隔离边界与账户私有模型路由。
**Behavior:**
1. 为 `PinnedModelTransport` 新增流式读取能力，支持 OpenAI 兼容端点发送 `stream: true` 并按 SSE `data:` 事件增量拼装 `content`、`finish_reason` 与 `usage`（含 `prompt_tokens_details.cached_tokens`），保持 DNS/IP 固定、TLS 校验与禁重定向。非流式原始响应体限 256 KiB。SSE 原始字节流限 8 MiB，单行及单事件各限 256 KiB。增量解析，审计原始前缀只保留最多 256 KiB，拼装有效正文的 UTF-8 字节限 256 KiB。接受后续增量帧的 `role: null`。
2. 分离空闲超时（默认 60,000 ms 无有效 SSE 块或响应头）与单次总超时（默认 180,000 ms），并在取消或超时后准确结算已收到元信息与未知用量。
3. 扩展 `httpSettingsSchema` 与管理员 CLI，向后兼容既有迁移 028 数据：支持可选 `maxInFlightPerRun`（新档案默认 4，范围 1–8）、`outputMode`（支持 `json_object` / `json_schema` / `text`，兼容旧档案）、可选 `stageParams`（按 `analysis` / `editorial` / `review` 分别指定 `maxTokens` 与 `reasoningEffort`）、以及可选同源 `escalationModel`（同一端点与凭证下的升级模型 ID）。
4. `callSiteModel` 支持透传可选 `modelOverride`（仅允许等于活动档案的 `escalationModel`）、`maxTokens`、`reasoningEffort` 与 `stream` 开关；`preparePrompt` 改为支持直接传递清晰的 `system` + `user` 消息，不再强制把整个 `responseSchema` 序列化进 `user` 文本中（仅在 `json_schema` 模式放进 `response_format`）。
**Boundaries:** 仅提供 Base URL + API Key + Model ID 仍足以创建并激活默认兼容档案。禁止通过 `modelOverride` 越权调用未在活动档案中登记的任意模型。流式遇到非 SSE JSON 错误体（如 400/402/429/500）时须正常解析错误码与 `Retry-After`。严格禁止在日志、回执或错误中泄露凭证。Codex 订阅路径保持单认证并发 1 与现有隔离契约。
**Acceptance:**
- A1. 协议替身验证 SSE 正常流式拼装（含分片 UTF-8、`[DONE]`、`usage` 与 `cached_tokens`）、空闲超时触发、总超时触发及中途断流分类。
- A2. 管理员 CLI 与存储契约验证保存/读取/切换含 `stageParams`、`escalationModel` 与并发 4 的档案，旧 028 档案无须迁移即可读取；越权 `modelOverride` 被拒绝。
- A3. 确认 `text` / `json_object` / `json_schema` 三种模式请求体中均不再把巨型原始 JSON Schema 拼进 `user` 内容；DNS/TLS 固定、禁重定向与活动版本撤权回归全通。
- A4. 离线复现原始 SSE 流超过 256 KiB 的完整编辑响应，正确组装正文、结束原因及用量，审计仅保留前缀并标记截短。独立核对非 SSE 原始响应、8 MiB 传输上限、256 KiB 单行和多行事件、按 UTF-8 拼装后的 256 KiB 正文以及 `role: null`。超限及时停止读取，保留分类及已有元信息。
**Verification:** L3。在隔离 PostgreSQL 运行 `tests/contracts/journal-model-profiles.test.ts`、`tests/contracts/journal-model.test.ts`、`tests/contracts/journal-codex-runtime.test.ts`、`tests/contracts/workspace-transport.test.ts` 与 `pnpm typecheck`，并审查传输安全边界差异。A4 另运行 `tests/unit/journal-model-sse.test.ts`。
**Evidence:** [T01-E1](<ACCEPTANCE.md#t01-e1--sse-传输与命名模型档案>)。初版四个指定契约文件 141 项通过，类型与空白检查通过。
**Correction:** A4 已离线验收。新增 7 项聚焦单测，四组 153 项契约回归、类型和空白检查通过。T05 付费复测待另行授权。[REV-03-02](<ACCEPTANCE.md#rev-03-02--sse-响应预算修正>) · [T01-E2](<ACCEPTANCE.md#t01-e2--sse-分层字节预算验收>)

### [x] T02 — 定义 V2 契约、候选聚合简报与 1 次综合决策分析映射

**Dependencies:** T01
**Worker:** spec-worker-sol-high
**Routing rationale:** 需要准确衔接冻结的确定性摄影/晚霞模型、现有融合权重公式与前端公共消费 DTO，并确保公共简报无信息失真或隐私泄露。
**Requirements:** [R02](<REQUIREMENTS.md>)，设计 §3.1、§3.2。
**Scope:** 新增 `src/server/journal/generation/v2/{contracts.ts,brief.ts,analysis.ts,checkpoint-port.ts}` 及配套单元测试 `tests/unit/journal-v2-analysis.test.ts`。不修改 `src/domain/photography/`，暂不删除旧 `generation/blocks/` 代码（清理归 T06）。
**Behavior:**
1. 定义 V2 全部核心契约：`CompactBrief`、`CompactAIAnalysisWireSchema`、`AIAnalysisV2Schema`、`SectionDraftSchema`、`EditorialGroupPlan`、`ReviewFindingSchema`、`JournalV2AuditSchema`，以及供 T03 与 T04 共同依赖的纯接口 `JournalCheckpointStore`。
2. 实现纯函数 `buildCompactBrief(models, knowledge)`：将 `models.photography.opportunities` 按 `goal` 聚合、筛选有效候选窗口（`status !== 'past' && qualification === 'eligible' && !short`），生成人类可读、结构精炼的《今日气象与摄影事实简报》（目标 4–6 KB），为已过/短时/阻断/未知窗口仅附单行状态摘要，并为目标、候选窗口和知识生成确定性可读短键映射表。
3. 实现纯函数 `buildAnalysisPrompt(brief)`、`compileCompactAnalysis(wire, brief, models, knowledge, fusionParameters)`：校验 AI 输出并执行与 `fuseJournalAnalysis` 的无缝映射——将目标级 AI 评级/理由映射到对应有效机会，非有效/已过/阻断机会与窗口由确定性规则填充，所有 `factIds`/`evidenceIds` 由程序自动绑定；模型晚霞整体为 `null` 时拒绝非空 `sunset.physicalLevel`；随后确定性生成冻结的 `EditorialPlan` 与字节稳定的 `StablePrefix`。
**Boundaries:** 覆盖零有效窗口（全天阻断或全天已过）、晚霞未知、多窗口（含 33 碎片机会样本）、空知识集与知识撤回过滤。严禁在 `CompactBrief` 中放入内部 hash 数组、位掩码或 `evidenceNeedsFacts`。`StablePrefix` 对同一期所有组必须字节完全一致（可由 SHA-256 断言证明）。
**Acceptance:**
- A1. 在冻结的普通、多窗口（33 机会/33 窗口）和缺测样本上，`buildCompactBrief` 产出体积显著压缩（常规 ≤ 12 KB）且完整覆盖全部光线阶段、风险、未知、有效窗口与晚霞状态。
- A2. `compileCompactAnalysis` 正确执行物理/画面融合权重上限与风险资格约束，将 1 次决策输出映射为满足现有 `PublicJournalContentSchema` 的融合结构，自动绑定 `factIds`/`evidenceIds`，并拒绝非法目标、越权窗口、未知晚霞升级与非法知识键。
- A3. 确认 `src/domain/photography/` 零改动，`StablePrefix` 跨组 SHA-256 完全一致。
**Verification:** L2。运行 `tests/unit/journal-v2-analysis.test.ts`、`pnpm typecheck` 与定向 ESLint，检查冻结样本简报字节数与融合映射边界。
**Evidence:** [T02-E1](<ACCEPTANCE.md#t02-e1--精简简报与冻结融合>)。13 项定向单测、类型、定向 ESLint 与冻结目录检查通过。

### [x] T03 — 实现 4 组并行编辑、分层轻审与返修/升级/降级引擎

**Dependencies:** T02
**Worker:** spec-worker-sol-xhigh
**Routing rationale:** 并发组调度、稳定前缀复用、宽松容错的组内/跨组审查、每栏 2 次返修与升级切换、边缘手册降级及技术重试状态机耦合度高，需要严格状态不变量。
**Requirements:** [R03、R04、R05](<REQUIREMENTS.md>)，设计 §3.3、§3.4、§4、§5。
**Scope:** 新增 `src/server/journal/generation/v2/{groups.ts,prompts.ts,validate.ts,review.ts,fallback.ts,engine.ts,memory-store.ts}` 及全面单元测试 `tests/unit/journal-v2-engine.test.ts`。通过 `JournalCheckpointStore` 端口读写状态。运行进度支持持久退避时间，PostgreSQL 迁移归 T04。
**Behavior:**
1. 固定按 4 个高内聚语义主题组（`overview` / `landscape` / `portrait` / `street`）规划栏目，单组超 10 栏自动拆为 `core` + `manual` 两小组；每组消息严格使用 `StablePrefix` + 本组后缀（自然中文 `{short, full, knowledgeKeys}`，附精简字段示例而非原始 JSON Schema）。
2. 实现轻量确定性硬校验 `validateSectionHard`（JSON 结构、必需键、长度上下限、安全文本 `unsafeProse`、授权 `knowledgeKeys`），零中文语义正则。
3. 实现分层语义轻审：4 主题组并行组内轻审与跨组主线一致性审各最多三轮。仅阻断 `factual-contradiction`、`risk-or-status-conflict`、`missing-or-inconsistent`、`defensive-disclaimer`。逐条过滤非法或越界项。第二、第三轮组审只携带 `StablePrefix` 和当轮变动栏，同组已通过栏零重审。跨组审仅在总览 5 栏或三题材 `advice` 有变动时触发相应复审。每个发布栏目的最终 AI 正文版本须通过适用语义审查。
4. 实现编排引擎 `runJournalV2`：阶段 1 综合分析（最多 2 次内容修正）→ 融合冻结 → 阶段 2 有界并发编辑（HTTP 默认并发 4，Codex 1）→ 阶段 3 分层轻审 → 阶段 4 确定性组装与 `Master` 校验。硬校验与语义审查共用每栏最多两次内容返修，第 2 次在配置时使用 `escalationModel`。审查不通过时，`repair_count < 2` 进入下一次返修，硬校验通过后审查新版本。`repair_count == 2` 立即判定耗尽，核心栏阻断，边缘手册子项转 `FALLBACK_READY`。确定性模板只执行硬校验和降级计数，整期 ≤ 3 栏。采用 15 分钟整期硬 Deadline 与全周期 3 次共享技术重试（指数退避 + `Retry-After` + 429 降并发），无静态估时自杀。
5. 实现内存版 `JournalCheckpointStore` 支持断点恢复单测。
**Boundaries:** 合格栏目在同组或跨组返修中绝不被覆盖或重复派发；迟到或取消响应不写入状态；超过 3 栏边缘降级立即阻断发布；防御性免责审查提示明确区分合法数据缺失/来源分歧/条件拍法与违规免责尾句；所有阶段复用同一活动配置版本与知识快照，版本变化或取消信号到达时立刻停止新派发。
**Acceptance:**
- A1. 使用协议替身在普通、多窗口（31 栏）、缺测样本上完成全流程生成与组装，真实读端函数 `renderJournalCopy` 逐栏可读；校验所有编辑与组审请求的共享前缀字节完全一致。
- A2. 故障注入验证：单栏硬错仅修该栏、同组合格栏零重派；审查回包混入 1 条非法越界项时有效项仍正常路由；4 类高危项触发返修、纯文风忽略；返修后仅复审变动组。
- A3. 故障注入验证：第 2 次返修在配置了 `escalationModel` 时正确升级；边缘手册子项耗尽后转 `FALLBACK_READY` 并计入告警，超过 3 栏降级或任意核心栏耗尽则阻断发布；429/超时走 3 次技术重试且不扣内容返修额度；超过 15 分钟硬 Deadline 立即终止。
- A4. 从中途已保存的内存 Checkpoint 恢复运行，已验收栏目零新增派发，原栏目审查版本、组级轮次、整期截止及未到期的供应商退避时间保留。
- A5. 协议替身执行初审失败 → 一修 → 二审仍失败 → 二修使用已配置的升级模型 → 三审增量终审。覆盖三审通过、核心栏耗尽阻断、边缘栏耗尽转确定性降级，断言同组合格栏零重审、`FALLBACK_READY` 零模型审查和缺最终版本证明时拒绝装配。另覆盖硬校验先占用一次返修、二审再次失败时直接耗尽，以及总览或 `advice` 的跨组三轮与普通手册改动的零新增跨组审查。
**Verification:** L2。运行 `tests/unit/journal-v2-engine.test.ts`、`pnpm typecheck` 与定向 ESLint，覆盖全部正反例与并发边界。
**Evidence:** [T03-E1](<ACCEPTANCE.md#t03-e1--分组编排三轮审查与增量恢复>)。T03 33 项与 T02 回归 13 项通过，类型、定向 ESLint 及冻结目录检查通过。
**Revision:** 2026-11-24 经用户确认，V2 语义审查阻断类别由 4 类精简为 3 类客观错误（移除 `defensive-disclaimer`，改由写作提示词软引导），代码修订与离线回归纳入 T05 A7。[REV-03-05](<ACCEPTANCE.md#rev-03-05--静态文案红线分层与-3-类阻断审查>)

### [x] T04 — 实现迁移 029 与 PostgreSQL 轻量块级 Checkpoint 持久化

**Dependencies:** T02
**Worker:** spec-worker-sol-high
**Routing rationale:** 涉及新数据库迁移、租约/fencing 事务校验、并发写入 CAS 防覆盖与幂等断点恢复，需要严格的 PostgreSQL 事务正确性。
**Requirements:** [R06](<REQUIREMENTS.md>)，设计 §6。
**Scope:** 新增 `src/server/workspace/migrations/029_journal_v2_checkpoints.sql`、`src/server/journal/store/v2-checkpoints.ts`（实现 T02 的 `JournalCheckpointStore`）及隔离库契约测试 `tests/contracts/journal-v2-checkpoints.test.ts`。不修改旧 `journal_jobs` / `journal_editions` 表结构与现有旧存储契约测试。
**Behavior:**
1. 编写幂等迁移 `029_journal_v2_checkpoints.sql`，创建 `journal_v2_runs` 与 `journal_v2_items` 表及查询索引（按 `place_id, local_date, generation_version, evidence_id, config_version, knowledge_digest` 查找可续跑轮次）。
2. 实现 `createPgJournalCheckpointStore`：所有状态写入在短事务内校验调用方提供的 `assertLeaseAndAuthority(client)`（租约 fence、活动配置版本、知识未撤回），并按 `revision` CAS 更新 `journal_v2_items`，防止迟到响应或旧 fence 覆盖新版本。
3. 支持按同一目标身份（`evidence_id + config_version + knowledge_digest + protocol_version`）恢复未完结 `run_id`，完整读回 `deadline_at`、已落库分析与编辑规划、已验收/降级栏目、审查轮次及覆盖的栏目修订、累计用量、已消耗技术重试次数与尚未到期的供应商退避时间。网络调用期间不持有数据库连接或锁。
4. 仅保存公共安全 JSON（经 `assertPublicJson` 校验），严禁落库凭证、私钥或私人账户数据。
**Boundaries:** 覆盖同组并发写多栏、双连接旧 fence 抢写拒收、崩溃后重领保留原 `deadline_at` 与已用技术重试计数、配置版本切换或知识变化后拒绝复用旧轮次、以及重复迁移重入安全。
**Acceptance:**
- A1. 在全新及从 028 升级的隔离 PostgreSQL 上成功执行迁移 029，不破坏既有表与数据。
- A2. 隔离库双连接并发测试证明：合法并发栏写入互不冲突；旧 fence 或过时 revision 写入被 CAS 拒绝；重复写入幂等。
- A3. 模拟中断后恢复查询，精确还原未完结 `run_id`、原 `deadline_at`、已验收栏目集合、审查轮次及对应栏目修订、累计 `usage_summary`、`technical_retries_used` 与 `retry_not_before_at`。同一失败目标继续关闭。配置或知识摘要变化时不复用旧轮次。
**Verification:** L3。在临时隔离 PostgreSQL 18 运行迁移与 `tests/contracts/journal-v2-checkpoints.test.ts` 及 `pnpm typecheck`。
**Evidence:** [T04-E1](<ACCEPTANCE.md#t04-e1--迁移-029-与事务检查点>)。隔离 PostgreSQL 7 项、类型、定向 ESLint 和空白检查通过。

### [x] T05 — 对接真实 Checkpoint 并在隔离环境完成真实模型基准与续跑验收

**Dependencies:** T03, T04
**Worker:** spec-worker-sol-xhigh
**Routing rationale:** 需要将 V2 编排引擎与真实 PostgreSQL Checkpoint、真实 HTTP 流式适配器联合调试，并在获准隔离环境下获取可信的耗时、Token、缓存命中率与断点续跑证据。
**Requirements:** [R03–R06、R08](<REQUIREMENTS.md>)，设计 §2、§3.4、§4–6。
**Scope:** 新增隔离验收脚本 `scripts/journal-v2-sample.ts`、必要引擎/存储微调，限 `src/server/journal/generation/v2/`、`src/server/journal/store/v2-checkpoints.ts` 和模型 SSE 进度观察边界 `src/server/journal/model/index.ts`。测试限直接受影响的 V2 单测、隔离检查点及站点模型契约。不触及线上定时调度与主库。
**Behavior:**
1. 提供隔离验收入口 `scripts/journal-v2-sample.ts`：连接独立隔离 PostgreSQL，读取已保存的活动模型档案，在冻结代表样本（重点包含原失败的 `multi-window` 31 栏样本）上运行完整 `runJournalV2` + `createPgJournalCheckpointStore`，输出脱敏指标报告（总墙钟耗时、各阶段耗时、调用次数、总输入/输出/缓存命中 tokens、缓存命中率、每栏返修/降级统计与最终可读正文）。
2. 支持 `--simulate-crash-after-stage editorial` 或中断后二次执行同一运行参数，验证真实 PostgreSQL 断点续跑对已通过栏目零新增模型派发。
3. 离线集成测试先用协议替身验证引擎 + PostgreSQL Checkpoint 全链路（含真实崩溃续跑、边缘降级与核心阻断）。
4. 在用户明确授权的真实模型配置（至少覆盖现有 OpenAI 兼容配置如 DeepSeek；若 Codex 凭据获准一并运行）下完成至少 1 次完整 `multi-window` 隔离运行，实测验证：整期成功生成完整候选、墙钟耗时满足 ≤ 15 分钟硬上限（记录与 3–5 分钟目标差距）、Prompt Cache 命中率与 Token 消耗较阶段 02（115.6 万 / 0.8%）显著改善、并人工核查正文自然度、事实/风险/未知口径一致性与避免泛滥免责套话。
5. 对冻结分析中的展示理由独立持久化文字返修及复核。目标、窗口、晚霞理由最多两次，仍不通过则回退对应原始确定性文案。主线角度在保留已生成结论和栏目时可修正，无法修正则阻断。
6. HTTP 并发编辑先发总览，收到响应头、首个 SSE 事件或等待 3 秒后释放其余组，维持原并发限制。
7. 组内和跨组审查每轮可修正一次结果格式，同批独立落盘。读入无害附加字段和单段分析字段变体，严格保留责任范围、安全检查和同版发布证明。检查点与隔离报告记录脱敏子因。
8. 按 [REV-03-05](<ACCEPTANCE.md#rev-03-05--静态文案红线分层与-3-类阻断审查>) 精简 V2 阻断审查类别为 3 类（移除 `defensive-disclaimer`），保留写作提示词对直白表达和少用免责套话的软引导，并在编辑系统提示与事实审查说明中补齐“未知光线项保持未知”的约束，完成离线单测与隔离契约回归。
**Boundaries:** 真实模型运行须使用独立隔离库与私有输出目录（不入 Git、不泄露密钥），零写入生产期次表。如某类模型（如 Codex）暂缓授权，须如实记录待验范围，不得用替身冒充实测。A7 仅改 `src/server/journal/generation/v2/` 与直接受影响的 V2 单测/契约测试，不触及静态模板红线、账户私有建议或旧协议清理（归 T06）。
**Acceptance:**
- A1. 离线契约测试通过：引擎 + 隔离 PostgreSQL 完成全链路生成。真实中途断连恢复后已通过栏目零重派，继续保存的审查轮次并复核改动版本。
- A2. 至少一套获准真实兼容模型配置在冻结 `multi-window`（31 栏）样本上跑通完整 V2 流程并产出合格候选，墙钟耗时 ≤ 900 秒，单次调用无超时，且报告完整的 Token、Prompt Cache 命中率、返修与降级明细。
- A3. 人工审读该次真实生成的报纸与手册正文：确认时间/风险/未知核心口径一致、中文流畅无机械重复、无泛滥模板式免责套话；偶发谨慎实操表述不再一票否决。对于 T05-P8 审读记录中仅余的 `landscape:light` / `landscape:film` 对 17:00—17:18 未知光线过度外推，经 A7 补齐提示词约束后复用 P8 实测闭环证据，并在 T07 A1 三例真实复核中确认线上表现。
- A4. 定向验证目标、窗口、晚霞展示理由的定点返修与同版增量复审、两次后确定性回退、主线可修与耗尽阻断。断点恢复保留理由版本与额度，冻结评分、排序、前缀及既有栏目零改写。
- A5. 验证 HTTP 总览先发、收到信号与 3 秒超时两条释放路径、恢复零重派及串行模式。真实缓存命中率以同一已授权运行的已知返回统计。
- A6. 验证组内与跨组格式首次失败后同轮同版纠正、重试耗尽阻断、并发组各自落盘、恢复后保留格式额度与原有证明。验证宽容读取、重复键拒绝、越界与不安全项过滤、全项无效阻断，以及检查点和隔离报告的脱敏诊断。保留原编辑提示词。
- A7. 离线验证 V2 语义审查枚举与提示词精简为 3 类客观阻断（`factual-contradiction`、`risk-or-status-conflict`、`missing-or-inconsistent`），`defensive-disclaimer` 按非法类别容错忽略或触发格式修正；`editorialSystem` 与 `buildReviewPrompt` 包含“未知光线项保持未知”及温和风格软引导；同一冻结输入的 `StablePrefix` 逐字节稳定；确定性降级模板继续遵守静态文案红线；V2 单元测试、隔离 PostgreSQL 契约与类型检查全通。
**Verification:** L3。运行 `tests/unit/journal-v2-analysis.test.ts`、`tests/unit/journal-v2-engine.test.ts`、`tests/contracts/journal-v2-checkpoints.test.ts`、`tests/contracts/journal-v2-checkpoint-run.test.ts`、`pnpm typecheck`，以及获准隔离环境下的 `scripts/journal-v2-sample.ts` 真实运行与人工正文核查（脱敏摘要录入 `ACCEPTANCE.md`）。
**Evidence:** [T05-E1](<ACCEPTANCE.md#t05-e1--a7-3-类阻断审查离线验收与-t05-整卡结项>) · [T05-P8](<ACCEPTANCE.md#t05-p8--完整-deepseek-隔离候选与人工审读>) · [T05-P7](<ACCEPTANCE.md#t05-p7--审查格式恢复离线验收>) · [T05-P5](<ACCEPTANCE.md#t05-p5--理由返修恢复与总览预热>) · [T05-P1](<ACCEPTANCE.md#t05-p1--隔离入口与真实进程离线恢复>) · [REV-03-05](<ACCEPTANCE.md#rev-03-05--静态文案红线分层与-3-类阻断审查>)。A1–A7 全部验收通过（A7 离线 63 项单测 + 12 项隔离 PostgreSQL 契约 + 类型/ESLint 通过；A2/A3 按 REV-03-05 复用 P8 真实 31 栏 DeepSeek 基准与审读证据，新提示线上复核归 T07 A1）。

### [x] T06 — 切换每小时调度与原子发布并彻底清理旧协议死代码

**Dependencies:** T05
**Worker:** spec-worker-sol-xhigh
**Routing rationale:** 涉及后台调度、候选接管、读端适用性、共享 reader 与全仓库旧代码清理的跨模块集成，必须确保前端零回归且租约/撤权不变量无缺口。
**Requirements:** [R07](<REQUIREMENTS.md>)，设计 §7。
**Scope:** `src/server/journal/scheduler/`、`src/server/journal/reader/{index.ts,applicability.ts}`、`src/server/journal/generation/{contracts.ts,service.ts,store.ts,persistence.ts,validation.ts,index.ts,README.md}`、`src/content/journal/`、`src/server/journal/runtime/`，删除旧数量/旧修订/旧 99 块死代码与旧脚本 `scripts/journal-block-sample.ts`，更新受影响的单元测试与契约测试。保持 `src/shared/journal-read.ts`、`src/components/prototype-frontend/` 与 `src/domain/photography/` 兼容稳定。
**Behavior:**
1. 将正常后台生成执行器（`executeLeasedJournalGeneration` 与 `createJournalScheduler`）切换为调用 V2 引擎 + PostgreSQL Checkpoint 账本：领取任务后优先接管已有合格候选，其次按同目标身份续跑未完结 `journal_v2_runs` 断点，全部通过后经最新目标/租约/配置/知识权威复核原子发布至 `journal_editions`。
2. 简化 `src/server/journal/reader/applicability.ts`：移除 `migrateAnalysisQuantityReferences`、旧 `quantityProtocol` 检查与中文正则时态扫描，改为核对计算权限、确定性判断摘要、窗口状态/风险事件变化、结构与安全文本及知识有效状态；遇到库中遗留旧协议 v1 期次时平滑回退基础版并触发按 V2 刷新。
3. 精简 `src/server/journal/generation/contracts.ts` 与 `validation.ts`，彻底删除旧死代码文件：`quantity-protocol.ts`、`scoped-quantities.ts`、`quantity-phrases.ts`、`quantities.ts`、`quantity-contracts.ts`、`legacy-quantity-revalidation.ts`、`reference-scopes.ts`、`aliases.ts`、`correction.ts`、`correction-context.ts`、`graph.ts`、旧 `src/server/journal/generation/blocks/` 全部文件及 `scripts/journal-block-sample.ts`（并同步清理已失效的旧协议单测，保留并更新有效回归测试）。
4. 验证前台 SSR、`/api/briefing` 与桌面报纸/手册/时间轴/详情在空白、基础版、准备中、已发布（含边缘 `FALLBACK_READY` 标记记录在审计中）、旧期复用、配置/知识撤回与跨日状态下全部正常工作，且前台模型/远程检索调用为零。
**Boundaries:** 不修改前端视觉样式与拍摄计划本功能；不破坏账户私有建议路由；不改变现有天气缓存与 72 小时活跃续期规则；删除旧代码前核对全仓库引用，确保零残留死导入、零类型错误、Next.js 构建通过。
**Acceptance:**
- A1. 全仓库 `grep` 确认无残留旧 `quantityProtocol` / `generation/blocks` / 中文语义正则引用；`pnpm typecheck` 与定向构建检查通过。
- A2. 隔离 PostgreSQL 调度、存储与 reader 契约测试全通：覆盖正常每小时检查、V2 首期生成与原子发布、同目标断点续跑、最新目标接管、配置切换撤权、知识撤回、旧期复用及读端零模型派发。
- A3. 验证前端消费适配与 `SharedJournalReadSchema` 严格校验通过，报纸、手册、时间轴与详情均能正常渲染 V2 发布期次。
**Verification:** L3。在隔离 PostgreSQL 运行全量受影响的 `tests/contracts/journal-*.test.ts` 与 `tests/unit/journal-*.test.ts`，执行 `pnpm typecheck`、`pnpm build`（或定向打包检查）与 `git diff --check`。
**Evidence:** [T06-E1](<ACCEPTANCE.md#t06-e1--v2-后台调度切换读端简化与旧协议清理验收>)。主代理独立验证通过：删除 60 个旧协议/测试文件且全仓零残留引用；8 份单测 260/260 通过；12 份隔离 PostgreSQL 契约 246 通过 / 1 可选计量跳过；`pnpm typecheck`、32 文件 ESLint（0 warning）及 `pnpm build`（重试越过 Next.js 16.4.2 安全提醒）全部通过。

### [x] T07 — 端到端真实出刊、进程中断恢复、三例质量复核与 01/T15 余额验收

**Dependencies:** T06
**Worker:** spec-worker-sol-high
**Routing rationale:** 聚焦隔离环境真实端到端集成取证、实机进程中断恢复、三例样本人工质量对照与历史验收余额核销，范围清晰但需要真实运行严谨取证。
**Requirements:** [R08](<REQUIREMENTS.md>) 及阶段 02 交接的 `01/T15` A1–A6 验收余额，设计 §2、§6。
**Scope:** 隔离环境验收运行、必要的可观测性/脚本小修、脱敏验收证据整理（写入 `ACCEPTANCE.md`），不改动核心产品范围。
**Behavior:**
1. **三例冻结样本可靠性复核**：在普通、多窗口/混合时态、风险或缺测三份固定公开样本上，用获准真实模型配置运行 V2 完整链路，记录每例墙钟耗时（核对 3–5 分钟目标与 ≤ 15 分钟硬上限）、首过率、返修/升级/降级次数、Token 与 Prompt Cache 命中率，并逐例人工复核事实/未知光线口径一致性、摄影见解自然度与避免泛滥免责套话（同时核验 [REV-03-05](<ACCEPTANCE.md#rev-03-05--静态文案红线分层与-3-类阻断审查>) 精简后的 3 类阻断审查与未知光线提示线上表现）。
2. **真实空白地点首期出刊到桌面（承接 01/T15 A5）**：在隔离库从空白地点当日出发，走真实天气加载 → 后台 worker V2 生成 → 原子发布 → 正常 SSR / `/api/briefing` → 桌面报纸、手册、时间轴与详情渲染，核对库内期次、审计摘要与页面呈现一致。
3. **真实进程中断零重派恢复（承接 01/T15 A6）**：在真实独立 worker 进程运行中分别验证（a）已落库部分栏目后中断，新进程领取续跑时已合格栏目零重派；（b）候选就绪未发布前中断，新进程接管发布时新增模型派发为零且仅产生唯一 edition。
4. **01/T15 A1–A4 与运行附项核对**：复核既有仍有效的观测/四能力/小时活跃组件证据，更新最终打包与容量估算说明（如实区分实测与推算，保留未授权开通的付费/部署/大陆直连项为待验）。
**Boundaries:** 严格在隔离数据库与获准凭据下运行，严禁写入生产数据、开通付费平台或推远端；若 Codex 凭据暂未获准，单列为未验范围而不得混作通过；离线替身证据与真实运行证据严格分栏记录。
**Acceptance:**
- A1. 获准真实配置完成三例冻结样本全部通过（≤ 15 分钟硬上限），每例均有完整脱敏耗时/Token/缓存/返修/降级数据与人工正文审读结论。
- A2. 真实空白地点首期从后台出刊到桌面报纸/手册端到端闭环通过，库内期次、API 与可见内容逐项一致。
- A3. 真实多进程 SIGKILL 中断恢复证明：已落库合格栏目与就绪候选零重复派发、唯一发布、旧 fence 写入被拒。
- A4. 完成 01/T15 A1–A6 逐项核销账本，明确列出仍属于项目级跨阶段待办的环境/部署项。
**Verification:** L3。隔离环境执行真实 worker 进程、隔离库检查、正常 API 与必要的一次桌面浏览器可见性核验（按桌面布局范围），将全部命令、哈希、环境与脱敏结果记入 `ACCEPTANCE.md`。
**Evidence:** [T07-E1](<ACCEPTANCE.md#t07-e1--阶段-03-端到端验收结项与分析去键补齐>) · [T07-P3](<ACCEPTANCE.md#t07-p3--修复-fe451c4-后的第三轮隔离实测南昌首期-4-分-22-秒实发出刊ordinarymissing-完整成稿>) · [T07-P2](<ACCEPTANCE.md#t07-p2--充值后第二轮隔离实测a3a4-通过a1a2-暴露-4-处可定向修复的-v2-边界问题>) · [T07-P1](<ACCEPTANCE.md#t07-p1--首次隔离真实端到端尝试受供应商-http-402-额度耗尽阻断>)。按用户批准方案 A 结项：补齐 `brief.ts` 分析去 `W`/`K_` 键提示并通过 67/67 V2 单测、类型与 ESLint；南昌空白地点 262.8 秒（17 次调用）原子出刊且 DB/API/1440×900 桌面报纸手册 32 栏一致；双真实 `SIGKILL` 零重派恢复与唯一发布闭环通过；`ordinary`（250.2 秒）与 `missing`（194.5 秒）完整成稿、`multi-window` 结合 `T05-P8` 31 栏基线与 R3 未知光线通过记录一并归档；`01/T15` A1–A6 与 23 城容量账本完整落盘，已知微瑕与跨阶段未授权项已明确转入交接与 `docs/CURRENT.md`。
