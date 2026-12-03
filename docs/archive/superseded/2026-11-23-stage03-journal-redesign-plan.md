# 阶段 02 优雅收尾与阶段 03（日刊轻量化重构）详尽执行计划

**适用对象：** 遵循 Maestro 工作流（`/Users/jay/Desktop/skills/maestro`）的编码主代理与任务工作者
**关联新版设计：** [JOURNAL_PIPELINE_V2_DESIGN.md](JOURNAL_PIPELINE_V2_DESIGN.md)
**基线提交：** `079ae4c`（阶段 02 `02-journal-block-pipeline`，5/9 卡已接受，4/9 卡待办）
**创建日期：** 2026-11-23

> **给主代理的执行说明：**
> 1. 严格按 **Part 0 → Part 1 → Part 2 → Part 3** 顺序执行，**绝不可跳过 Part 0 直接改阶段 02 映射文件或写阶段 03 代码**。
> 2. Maestro 的脚本目录为 `/Users/jay/Desktop/skills/maestro/scripts/`。
> 3. 每个关键里程碑（Stage 02 归档、Stage 03 初始化、每张验收通过的任务卡）均须执行**独立本地 Git Commit**，严禁混入 `temp/` 私有目录、密钥文件或无关编辑；Push / 部署 / 付费外部调用仍需用户显式授权。

---

## Part 0：优雅关闭并归档阶段 02（`02-journal-block-pipeline`）

### 0.1 为什么必须先归档再改全局文档

`archive_stage.py` 会将 `docs/workflow/current.md` 映射的全部文件（含 `docs/ARCHITECTURE.md`、`docs/DECISIONS.md`、`AGENTS.md` 与 `docs/workflow/stages/02-journal-block-pipeline/*`）做不可变 SHA-256 快照存入 `docs/workflow/archive/02-journal-block-pipeline/`。因此：
- **归档前**严禁将阶段 03 的新架构写入 `docs/ARCHITECTURE.md`、`docs/DECISIONS.md` 或 `AGENTS.md`；
- 阶段 02 已验收的 **T02、T03、T04、T01、T05** 保持 `[x]` 与原证据不变；
- 未完成的 **T07、T06、T08、T09** 保持 `[ ]` 未勾选，并按 Maestro `validate_workflow.py --closing` 规则逐卡补充经用户确认的 `**Disposition:**` 字段。

### 0.2 步骤一：为阶段 02 未完成任务卡添加 `Disposition`

编辑 [docs/workflow/stages/02-journal-block-pipeline/TASKS.md](../../workflow/archive/02-journal-block-pipeline/files/docs/workflow/stages/02-journal-block-pipeline/TASKS.md)，在 **T07、T06、T08、T09** 四张未勾选卡片末尾分别追加 `**Disposition:**` 字段（保持 `[ ]` 不变，且文中不得出现占位符关键字）：

* **T07 末尾追加：**
  ```markdown
  **Disposition:** 用户于 2026-11-23 架构复盘后确认关闭阶段 02 并重构生成与审查协议。T07 经 P1–P16 暴露 99 块碎片分析、位掩码数量协议、0.8% 缓存命中、静态估时中止与 140 KB 单次终审 180 秒超时等根因；其整期生成核心与真实计时验收目标调整后移交阶段 03（03-journal-streamlined-pipeline）的 T02/T03/T05。
  ```
* **T06 末尾追加：**
  ```markdown
  **Disposition:** 用户于 2026-11-23 确认将块级 Checkpoint 持久化前置并与精简 V2 协议配套设计，替代原 99 块重型账本。持久化与断点恢复目标移交阶段 03（03-journal-streamlined-pipeline）的 T04/T05。
  ```
* **T08 末尾追加：**
  ```markdown
  **Disposition:** 用户于 2026-11-23 确认随 V2 精简协议一并清理旧数量编码与正则代码后再切换后台调度与原子发布。后台接入、适用性简化与旧代码清理目标移交阶段 03（03-journal-streamlined-pipeline）的 T06。
  ```
* **T09 末尾追加：**
  ```markdown
  **Disposition:** 用户于 2026-11-23 确认真实首期出刊、进程中断零重派恢复、三例质量复核及原 01/T15 全部验收余额移交阶段 03（03-journal-streamlined-pipeline）的 T07。
  ```

同步在 [docs/workflow/stages/02-journal-block-pipeline/PROGRESS.md](../../workflow/archive/02-journal-block-pipeline/files/docs/workflow/stages/02-journal-block-pipeline/PROGRESS.md) 顶部简要注明“阶段 02 已于 2026-11-23 经用户确认按范围调整收尾并准备归档，T07/T06/T08/T09 已登记去向，交接至阶段 03”。

### 0.3 步骤二：编写阶段 02 交接文档

在临时/交接路径写入准备好的交接文档（例如 `docs/workflow/stages/02-journal-block-pipeline/HANDOFF_DRAFT.md`，归档脚本会将其复制并重写相对链接到 `docs/workflow/archive/02-journal-block-pipeline/HANDOFF.md`；归档提交后可删除该草稿文件，或直接放在 `/tmp/stage02-handoff.md` 避免遗留草稿）。建议直接写到 `/tmp/stage02-handoff.md`，内容覆盖 Maestro `document-contracts.md` 要求的全部 6 项要素：

1. **收尾基线与批准依据**：代码基线 `079ae4c`，用户于 2026-11-23 经架构复盘与 `/grill-me` 逐项拍板，批准关闭阶段 02 并以 V2 轻量化架构启动阶段 03（设计见 [JOURNAL_PIPELINE_V2_DESIGN.md](JOURNAL_PIPELINE_V2_DESIGN.md)）。
2. **已交付且阶段 03 继续复用的能力与证据**：
   - `T02`（[T02-E1](../../workflow/archive/02-journal-block-pipeline/files/docs/workflow/stages/02-journal-block-pipeline/ACCEPTANCE.md#t02-e1--公共知识检索和权威回读)）：公共知识检索端口、SQL 适配器、知识快照与撤回权威校验 → **阶段 03 直接复用**。
   - `T03`（[T03-E1](../../workflow/archive/02-journal-block-pipeline/files/docs/workflow/stages/02-journal-block-pipeline/ACCEPTANCE.md#t03-e1--命名模型配置和迁移)）：命名站点模型档案、迁移 028、AES-GCM 凭证重包、CLI 切换与单调活动版本撤权 → **阶段 03 直接复用并在 T01 扩展可选参数**。
   - `T04`（[T04-E1](../../workflow/archive/02-journal-block-pipeline/files/docs/workflow/stages/02-journal-block-pipeline/ACCEPTANCE.md#t04-e1--整期模型接入和单次调用回执)）：Codex 隔离监督进程与固定 DNS/TLS 的 HTTPS 适配器、单次调用回执 → **阶段 03 直接复用并在 T01 增加 SSE 流式读取**。
   - `T01` / `T05`（T01-E1 / T05-E1）：已完成 99 块规划、位掩码编译与全刊终审离线验证，但经 T07-P2 至 P16 真实模型运行证实该协议过于沉重；阶段 03 将用 V2 轻量化引擎替代并在 T06 清理相关代码。
3. **关键实测问题与经验教训**：汇总 T07-P2 至 P16 实测根因（68/99 碎片分析、位掩码与片段拼接触发高推理模型 81%–94% 隐性思考、0.80% Prompt Cache 命中、单轮未完耗 115.6 万 tokens、140 KB 单次终审 180 秒超时、静态估时提前中止与单块 1 次返修连坐）。
4. **未完成需求与明确去向表**：
   - `R01 / R02 / R08 / R09`（原 T07）→ 经 V2 重构收敛后由阶段 03 `T02 / T03 / T05` 承接。
   - `R03 / R06`（原 T06 块账本与恢复）→ 前置为阶段 03 `T04 / T05` 轻量 Checkpoint 账本（迁移 029）。
   - `R04 / R05 / R06`（原 T08 后台切换与发布）→ 由阶段 03 `T06` 承接，并清理旧协议死代码。
   - `R07` 及 `01/T15` A1–A6 余额（原 T09）→ 由阶段 03 `T07` 承接。
5. **证据剩余适用性**：T02/T03/T04 证据在接口未破坏前继续有效；T01 改动 HTTP 配置与流式传输后须重验受影响的模型传输与配置契约；T01/T05/T07 旧分块离线证据随旧协议淘汰不再作为 V2 验收依据。
6. **跨阶段未完成事项**：付费天气配额、Railway 开通与部署、大陆直连、中国地域晚霞观测、微信订阅、中文输入法实机、Figma 与素材授权沿用 [CURRENT.md](../../CURRENT.md)。

### 0.4 步骤三：校验、预览并执行归档脚本

```bash
# 1. 严格检查阶段 02 关停就绪状态（必须返回 OK）
python3 /Users/jay/Desktop/skills/maestro/scripts/validate_workflow.py \
  --repo /Users/jay/Desktop/SE/课题/HikariDaily --closing

# 2. Dry-run 预览归档目标路径
python3 /Users/jay/Desktop/skills/maestro/scripts/archive_stage.py \
  --repo /Users/jay/Desktop/SE/课题/HikariDaily \
  --handoff /tmp/stage02-handoff.md \
  --confirmed --dry-run

# 3. 正式归档（会生成 docs/workflow/archive/02-journal-block-pipeline/ 与 manifest.json，
#    并原子更新 docs/workflow/current.md 为 Status: archived）
python3 /Users/jay/Desktop/skills/maestro/scripts/archive_stage.py \
  --repo /Users/jay/Desktop/SE/课题/HikariDaily \
  --handoff /tmp/stage02-handoff.md \
  --confirmed

# 4. 核对空白与工作区状态
git diff --check
git status --short
```

> **确认门禁说明：** 若在新的 Codex 会话中启动本计划，先向用户简短汇报阶段 02 关停摘要（5/9 已验收、4/9 移交阶段 03）以确认 `--confirmed` 授权有效，再执行第 3 步。

### 0.5 步骤四：阶段 02 归档独立提交

将阶段 02 关停更新（`TASKS.md`、`PROGRESS.md`、`current.md`、`docs/workflow/archive/02-journal-block-pipeline/`）打包为**独立本地提交**：

```bash
git add docs/workflow/current.md \
        docs/workflow/stages/02-journal-block-pipeline/TASKS.md \
        docs/workflow/stages/02-journal-block-pipeline/PROGRESS.md \
        docs/workflow/archive/02-journal-block-pipeline
git commit -m "chore(workflow): archive stage 02 journal block pipeline"
```

---

## Part 1：初始化阶段 03（`03-journal-streamlined-pipeline`）

### 1.1 运行 Maestro 脚手架

```bash
# 1. Dry-run 检查生成路径（将自动沿用全局 Architecture / Decisions / Instructions）
python3 /Users/jay/Desktop/skills/maestro/scripts/bootstrap_workflow.py \
  --repo /Users/jay/Desktop/SE/课题/HikariDaily \
  --project-name "HikariDaily" \
  --stage 03-journal-streamlined-pipeline \
  --dry-run

# 2. 正式初始化阶段 03 目录与 current.md 映射
python3 /Users/jay/Desktop/skills/maestro/scripts/bootstrap_workflow.py \
  --repo /Users/jay/Desktop/SE/课题/HikariDaily \
  --project-name "HikariDaily" \
  --stage 03-journal-streamlined-pipeline
```

确认生成的 `docs/workflow/current.md` 指向 `03-journal-streamlined-pipeline`，`Status: active`，全局路径仍保持 `docs/ARCHITECTURE.md`、`docs/DECISIONS.md`、`AGENTS.md`。

### 1.2 同步更新全局权威文档（归档阶段 02 之后才修改！）

1. **[AGENTS.md](../../../AGENTS.md)**（产品文案红线节）：
   - 替换原“新版模型生成整期日报的例外（T07）”条款：改为说明 V2 轻量化日刊采用**组内轻量语义模型审查**拦截 4 类高危项（事实/时态矛盾、风险/资格冲突、实质缺失或主线冲突、**明显防御性免责尾句**），严禁重新引入脆弱中文语义正则，纯文风仍仅由提示词引导。
2. **[docs/DECISIONS.md](../../DECISIONS.md)**：
   - 保留历史决策记录并明确标示取代关系：新增 2026-11-23 决策条目，记录 V2 轻量化架构的 9 项拍板结论（1 次综合决策分析 + 4 主题组自然正文编辑 + 稳定前缀缓存 + 组内/跨组轻审含防御性免责红线 + 每栏 2 次返修/同源升级/边缘手册子项 `FALLBACK_READY` ≤ 3 栏 + 前置 Checkpoint 落库 + 取消静态估时自杀/启用 SSE 流式/15 分钟硬上限 + 保持确定性摄影模型冻结边界）。
3. **[docs/ARCHITECTURE.md](../../ARCHITECTURE.md)**：
   - 更新“AI 摄影建议与账户”小节，将目标生成链路指向 [JOURNAL_PIPELINE_V2_DESIGN.md](JOURNAL_PIPELINE_V2_DESIGN.md)，简述 V2 数据流、新表（迁移 029）、SSE 流式扩展与旧协议清理边界。
4. **[docs/CURRENT.md](../../CURRENT.md)**：
   - 更新“当前目标”与“尚未完成”，标注阶段 02 已归档、阶段 03 已启动及目标耗时（目标 3–5 分钟、硬上限 15 分钟）。
5. **[docs/workflow/stages/03-journal-streamlined-pipeline/](../../workflow/stages)** 下五份文档：
   - 按下文 **Part 2** 填充 `REQUIREMENTS.md`、`TASKS.md`，并初始化 `PROGRESS.md`、`ACCEPTANCE.md`、`PROMPT_TEMPLATE.md`（去除所有模板占位符）。

### 1.3 结构校验与阶段 03 初始化独立提交

```bash
python3 /Users/jay/Desktop/skills/maestro/scripts/validate_workflow.py \
  --repo /Users/jay/Desktop/SE/课题/HikariDaily
git diff --check
```

确认输出 `OK workflow structure is valid (7 tasks)` 后，提交阶段 03 初始化里程碑（包含 [JOURNAL_PIPELINE_V2_DESIGN.md](JOURNAL_PIPELINE_V2_DESIGN.md)、本计划、更新后的全局文档及阶段 03 脚手架文档）：

```bash
git add AGENTS.md docs/ARCHITECTURE.md docs/DECISIONS.md docs/CURRENT.md \
        docs/JOURNAL_PIPELINE_V2_DESIGN.md \
        docs/plans/2026-11-23-stage03-journal-redesign-plan.md \
        docs/workflow/current.md \
        docs/workflow/stages/03-journal-streamlined-pipeline
git commit -m "chore(workflow): initialize stage 03 streamlined journal pipeline"
```

---

## Part 2：阶段 03 需求矩阵与任务卡 DAG（可直接落盘）

### 2.1 阶段 03 `REQUIREMENTS.md` 核心内容

- **确认依据**：2026-11-23 用户针对阶段 02 生成痛点的结构化复盘与 `/grill-me` 11 项逐一确认，并参考阶段 02 归档交接（`docs/workflow/archive/02-journal-block-pipeline/HANDOFF.md`）。
- **设计基准**：[JOURNAL_PIPELINE_V2_DESIGN.md](JOURNAL_PIPELINE_V2_DESIGN.md)。

| ID | 需求与可观测验收边界 | 承担卡 |
| --- | --- | --- |
| R01 | 站点模型调用层（HTTP）支持 SSE 增量读取及独立字节预算（非流式原始响应 256 KiB，SSE 原始流 8 MiB，单行、单事件、审计原始前缀和拼装正文各 256 KiB）、空闲超时与总超时分离、原生 `json_object`/`json_schema` 优先、按阶段可选 `reasoningEffort`/`maxTokens`、可选同源 `escalationModel` 升级位与默认并发 4，同时保持单活动档案版本撤销、DNS/TLS 固定、禁重定向与 Codex 单认证串行隔离 | T01 |
| R02 | 不改 `src/domain/photography/` 冻结边界；生成入口将细碎机会/窗口按核心目标与有效候选窗口聚合，构造人类可读 `CompactBrief`，通过 1 次轻量综合决策调用产出 `CompactAIAnalysis` 并映射回确定性融合（保留物理/画面权重上限与风险门禁），彻底废除位掩码数量协议与手工 `factIds`/`evidenceIds` 选键 | T02 |
| R03 | 编辑阶段按 4 个高内聚语义主题组（总览 / 风光 / 人像 / 街拍，超 10 栏自动拆分）并行生成，所有组严格共享字节一致的稳定前缀以利用 Prompt Cache；外层按栏目键结构化 JSON，内层直接输出自然中文 `short`/`full` 与可选可读 `knowledgeKeys`，事实与证据由程序按作用域自动绑定 | T03 |
| R04 | 确定性硬校验仅保留零误杀的结构、覆盖、长度、安全文本、知识与权限门禁，彻底废除中文语义正则；4 主题组并行轻审加跨组主线审。组内与跨组各最多三轮（初审、一修复审、二修终审），后两轮只复核变动范围，跨组仅在总览或三题材 `advice` 有改动时触发。最终 AI 正文须有同版适用审查通过记录。仅阻断 4 类高危项（事实/时态矛盾、风险/资格冲突、实质缺失或主线冲突、明显防御性免责尾句），单条非法项容错过滤 | T03 |
| R05 | 单栏硬校验与语义审查共用最多两次内容返修，第 2 次可选同源升级。核心栏耗尽阻断发布，边缘手册子项耗尽后允许降级为确定性模板（`FALLBACK_READY` 并告警，整期 ≤ 3 栏），仅执行硬校验和降级计数。以 15 分钟整期硬上限、3 次共享技术重试与真实超时控制运行，废除静态估时提前中止与强制校准 | T03、T05 |
| R06 | 新增轻量 PostgreSQL Checkpoint 账本（迁移 `029`），实时持久化运行上下文、分析结果、逐栏合格版本与审查状态；受租约/fencing/配置版本保护，进程崩溃或重领后跳过已合格栏目实现零重派续跑，且在真实模型整期验收前前置落地 | T04、T05 |
| R07 | 将 V2 引擎接入正常每小时后台调度、简化版读端适用性检查与原子发布路径，保持前端报纸/手册/时间轴/详情正常消费，彻底清理旧数量编码、`patch-v2`、旧 99 块编排与中文语义正则死代码 | T06 |
| R08 | 完成隔离环境真实模型基准与端到端出刊验收：验证耗时（目标 3–5 分钟、硬上限 ≤ 15 分钟）、Prompt Cache 命中率提升与 Token 显著下降、真进程中断零重派恢复、三例冻结样本人工复核、以及原 `01/T15` A1–A6 全部遗留验收余额 | T05、T07 |

### 2.2 阶段 03 `TASKS.md` 依赖图与并发排期

```text
T01 (模型层 SSE 流式 + 档案参数扩展)
 │
 ▼
T02 (V2 契约 + 简报聚合 + 1次综合分析与融合映射)
 │
 ├───────────────────────────┐  ← T03 与 T04 文件所有权完全隔离，可双 Worker 并行！
 ▼                           ▼
T03 (4组并行编辑 + 分层轻审 + 返修/升级/降级引擎)   T04 (迁移 029 轻量 Checkpoint 账本与恢复存储)
 └─────────────┬─────────────┘
               ▼
T05 (引擎对接 Checkpoint + 隔离真实模型基准与断点续跑验证)
               │
               ▼
T06 (清理旧协议死代码 + 切换每小时调度/适用性/原子发布)
               │
               ▼
T07 (端到端隔离首期出刊、真实进程恢复、三例复核与 01/T15 余额验收)
```

---

### 2.3 七张可执行任务卡（严格兼容 Maestro `validate_workflow.py`）

以下是可直接写入 `docs/workflow/stages/03-journal-streamlined-pipeline/TASKS.md` 的 7 张完整卡片：

#### Card T01

```markdown
### [ ] T01 — 扩展模型传输 SSE 流式与站点档案推理/升级参数

**Dependencies:** None
**Worker:** spec-worker-sol-high
**Routing rationale:** 涉及固定 DNS/TLS 安全传输层改造、SSE 流式超时拆解与加密配置档案向后兼容，需要严谨处理取消、部分响应与安全边界。
**Requirements:** [R01](../../plans/REQUIREMENTS.md)，设计 §5.2。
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
```

#### Card T02

```markdown
### [ ] T02 — 定义 V2 契约、候选聚合简报与 1 次综合决策分析映射

**Dependencies:** T01
**Worker:** spec-worker-sol-high
**Routing rationale:** 需要准确衔接冻结的确定性摄影/晚霞模型、现有融合权重公式与前端公共消费 DTO，并确保公共简报无信息失真或隐私泄露。
**Requirements:** [R02](../../plans/REQUIREMENTS.md)，设计 §3.1、§3.2。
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
```

#### Card T03

```markdown
### [ ] T03 — 实现 4 组并行编辑、分层轻审与返修/升级/降级引擎

**Dependencies:** T02
**Worker:** spec-worker-sol-xhigh
**Routing rationale:** 并发组调度、稳定前缀复用、宽松容错的组内/跨组审查、每栏 2 次返修与升级切换、边缘手册降级及技术重试状态机耦合度高，需要严格状态不变量。
**Requirements:** [R03、R04、R05](../../plans/REQUIREMENTS.md)，设计 §3.3、§3.4、§4、§5。
**Scope:** 新增 `src/server/journal/generation/v2/{groups.ts,prompts.ts,validate.ts,review.ts,fallback.ts,engine.ts,memory-store.ts}` 及全面单元测试 `tests/unit/journal-v2-engine.test.ts`。仅通过 T02 的 `JournalCheckpointStore` 端口读写状态，暂不写 PostgreSQL 迁移（归 T04）。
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
```

#### Card T04

```markdown
### [ ] T04 — 实现迁移 029 与 PostgreSQL 轻量块级 Checkpoint 持久化

**Dependencies:** T02
**Worker:** spec-worker-sol-high
**Routing rationale:** 涉及新数据库迁移、租约/fencing 事务校验、并发写入 CAS 防覆盖与幂等断点恢复，需要严格的 PostgreSQL 事务正确性。
**Requirements:** [R06](../../plans/REQUIREMENTS.md)，设计 §6。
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
- A3. 模拟中断后恢复查询，精确还原未完结 `run_id`、原 `deadline_at`、已验收栏目集合、审查轮次及对应栏目修订、累计 `usage_summary`、`technical_retries_used` 与 `retry_not_before_at`。配置或知识摘要变化时不复用旧轮次。
**Verification:** L3。在临时隔离 PostgreSQL 18 运行迁移与 `tests/contracts/journal-v2-checkpoints.test.ts` 及 `pnpm typecheck`。
```

#### Card T05

```markdown
### [ ] T05 — 对接真实 Checkpoint 并在隔离环境完成真实模型基准与续跑验收

**Dependencies:** T03, T04
**Worker:** spec-worker-sol-xhigh
**Routing rationale:** 需要将 V2 编排引擎与真实 PostgreSQL Checkpoint、真实 HTTP 流式适配器联合调试，并在获准隔离环境下获取可信的耗时、Token、缓存命中率与断点续跑证据。
**Requirements:** [R05、R06、R08](../../plans/REQUIREMENTS.md)，设计 §2、§5、§6。
**Scope:** 新增隔离验收脚本 `scripts/journal-v2-sample.ts`、必要引擎/存储微调（限 `src/server/journal/generation/v2/` 与 `src/server/journal/store/v2-checkpoints.ts`）及联合集成测试 `tests/contracts/journal-v2-checkpoint-run.test.ts`。不触及线上定时调度与主库。
**Behavior:**
1. 提供隔离验收入口 `scripts/journal-v2-sample.ts`：连接独立隔离 PostgreSQL，读取已保存的活动模型档案，在冻结代表样本（重点包含原失败的 `multi-window` 31 栏样本）上运行完整 `runJournalV2` + `createPgJournalCheckpointStore`，输出脱敏指标报告（总墙钟耗时、各阶段耗时、调用次数、总输入/输出/缓存命中 tokens、缓存命中率、每栏返修/降级统计与最终可读正文）。
2. 支持 `--simulate-crash-after-stage editorial` 或中断后二次执行同一运行参数，验证真实 PostgreSQL 断点续跑对已通过栏目零新增模型派发。
3. 离线集成测试先用协议替身验证引擎 + PostgreSQL Checkpoint 全链路（含真实崩溃续跑、边缘降级与核心阻断）。
4. 在用户明确授权的真实模型配置（至少覆盖现有 OpenAI 兼容配置如 DeepSeek；若 Codex 凭据获准一并运行）下完成至少 1 次完整 `multi-window` 隔离运行，实测验证：整期成功生成完整候选、墙钟耗时满足 ≤ 15 分钟硬上限（记录与 3–5 分钟目标差距）、Prompt Cache 命中率与 Token 消耗较阶段 02（115.6 万 / 0.8%）显著改善、并人工核查正文自然度、事实一致性与无防御性免责尾句。
**Boundaries:** 真实模型运行须使用独立隔离库与私有输出目录（不入 Git、不泄露密钥），零写入生产期次表。如某类模型（如 Codex）暂缓授权，须如实记录待验范围，不得用替身冒充实测。
**Acceptance:**
- A1. 离线契约测试通过：引擎 + 隔离 PostgreSQL 完成全链路生成。真实中途断连恢复后已通过栏目零重派，继续保存的审查轮次并复核改动版本。
- A2. 至少一套获准真实兼容模型配置在冻结 `multi-window`（31 栏）样本上跑通完整 V2 流程并产出合格候选，墙钟耗时 ≤ 900 秒，单次调用无超时，且报告完整的 Token、Prompt Cache 命中率、返修与降级明细。
- A3. 人工审读该次真实生成的报纸与手册正文：确认时间/风险/未知口径一致、中文流畅无机械重复、无防御性免责声明。
**Verification:** L3。运行 `tests/contracts/journal-v2-checkpoint-run.test.ts`、`pnpm typecheck`，以及获准隔离环境下的 `scripts/journal-v2-sample.ts` 真实运行与人工正文核查（脱敏摘要录入 `ACCEPTANCE.md`）。
```

#### Card T06

```markdown
### [ ] T06 — 切换每小时调度与原子发布并彻底清理旧协议死代码

**Dependencies:** T05
**Worker:** spec-worker-sol-xhigh
**Routing rationale:** 涉及后台调度、候选接管、读端适用性、共享 reader 与全仓库旧代码清理的跨模块集成，必须确保前端零回归且租约/撤权不变量无缺口。
**Requirements:** [R07](../../plans/REQUIREMENTS.md)，设计 §7。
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
```

#### Card T07

```markdown
### [ ] T07 — 端到端真实出刊、进程中断恢复、三例质量复核与 01/T15 余额验收

**Dependencies:** T06
**Worker:** spec-worker-sol-high
**Routing rationale:** 聚焦隔离环境真实端到端集成取证、实机进程中断恢复、三例样本人工质量对照与历史验收余额核销，范围清晰但需要真实运行严谨取证。
**Requirements:** [R08](../../plans/REQUIREMENTS.md) 及阶段 02 交接的 `01/T15` A1–A6 验收余额，设计 §2、§6。
**Scope:** 隔离环境验收运行、必要的可观测性/脚本小修、脱敏验收证据整理（写入 `ACCEPTANCE.md`），不改动核心产品范围。
**Behavior:**
1. **三例冻结样本可靠性复核**：在普通、多窗口/混合时态、风险或缺测三份固定公开样本上，用获准真实模型配置运行 V2 完整链路，记录每例墙钟耗时（核对 3–5 分钟目标与 ≤ 15 分钟硬上限）、首过率、返修/升级/降级次数、Token 与 Prompt Cache 命中率，并逐例人工复核事实一致性、摄影见解自然度与无防御性免责声明。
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
```

---

## Part 3：给编码模型的关键实现防坑备忘

为了避免下游编码模型在实施阶段重新滑回阶段 02 的过度设计老路，请将以下 8 条铁律作为硬约束注入阶段 03 的 `PROMPT_TEMPLATE.md`：

1. **绝不再发明内部机器编码协议**：不得要求模型填写任何二进制掩码、游程数组、`q0.1` 数字指针、条件证据集合或 `[{fact},{claim},{text}]` 拼接数组。给模型看人类能一眼读懂的中文简报，收自然中文 JSON。
2. **严守 Prompt 前缀字节稳定性**：`system` + `user` 前半段（`CompactBrief` + `EditorialPlan`）必须对同一轮的 4 个编辑组、4 个组审、跨组审及全部单栏返修**逐字节完全一致**，切忌在前缀中混入 `groupId`、`requestId`、当前时间或按批过滤的局部字典，否则 Prompt Cache 会再次归零。
3. **绝不再把 `z.toJSONSchema` 原文塞进 `user` 提示词**：在 `text` / `json_object` 模式下，仅在提示词末尾附 5–10 行极简 JSON 结构示例即可；仅在显式 `json_schema` 模式下将精简 Schema 放入 `response_format`。
4. **绝不再写中文语义正则表达式**：`validate.ts` 只允许做 JSON 结构、长度、安全文本（防控制字符/HTML/URL/提示注入）和 ID 集合校验；任何涉及否定、条件、地表观测、时态含义和防御性免责声明的判断全部交由聚焦的组内语义轻审模型处理。
5. **严禁因为 1 条审查项微瑕而整包作废审查回执**：审查响应解析必须逐条验证 `sectionId` 与 `category`，非法项记录告警后跳过，有效项照常路由返修。
6. **绝不恢复“静态最坏估时提前自杀”**：去掉 `estimateEditionTimeline` 和前置校准测量表，严格以 15 分钟真实墙钟截止时间 + SSE 60s 空闲超时 / 180s 总超时 + 明确重试次数上限控制运行边界。
7. **边缘降级必须有硬红线保护**：只有 6 类手册分项（`timing/light/composition/operation/film/alternative`）允许在 2 次返修耗尽后进入 `FALLBACK_READY`，且单期最多允许 3 栏；总览 5 栏、三题材 `advice`、所有动态 `goal:*` 永不降级；降级模板文案同样须通过安全校验且不含防御性免责尾句。
8. **不动冻结领域模型**：`src/domain/photography/`（含 `evidence-analysis.ts`、`evidence-windows.ts`、`sunset-physics/`、`fusion/`）保持冻结边界，仅在 `src/server/journal/generation/v2/` 做候选聚合与结果回填映射。
