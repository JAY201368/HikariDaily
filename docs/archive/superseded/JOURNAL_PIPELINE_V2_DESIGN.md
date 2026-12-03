# 摄影日刊轻量化生成与分层审查架构设计（V2）

**版本：** `journal-pipeline-v2` · **起草日期：** 2026-11-23
**定位：** 替代阶段 02 的 [JOURNAL_BLOCK_PIPELINE.md](JOURNAL_BLOCK_PIPELINE.md) 作为阶段 03（`03-journal-streamlined-pipeline`）的唯一实施设计。
**前置产品与领域基线：** [requirement.md](../../../requirement.md)、[INTERPRETATION_DESIGN.md](INTERPRETATION_DESIGN.md)、[DESIGN_REFERENCE.md](../../DESIGN_REFERENCE.md)。
**保持不变的资产：** 确定性天气证据层（`src/server/providers/`、`src/server/source-loader/`）、确定性摄影与晚霞物理模型（`src/domain/photography/`，保持 T04/T09 冻结参数与哈希）、公共知识库与权威检索边界（`src/server/workspace/knowledge/retrieval.ts`）、站点命名模型档案与加密边界（`src/server/journal/model/config.ts`）、前端报纸/手册/时间轴/详情桌面视觉呈现与共享读端主体验（`src/components/prototype-frontend/`）。

---

## 1. 设计动机与第一性原理

阶段 02 在 `multi-window` 样本上的 16 轮实测暴露了五类结构性根因：

1. **任务粒度严重失衡**：99 个必需块中有 68 个是超细分析碎片（同一拍摄目标被拆成多达 12 对一对一的 `opportunity` 与 `window`，连已过/短时/阻断窗口都让 LLM 逐一写两遍理由），分析阶段烧掉 532 秒与约 60 万输入 tokens，还滚雪球式地拖垮了下游编辑依赖与终审体积。
2. **协议与大模型能力严重失配**：分析阶段将位掩码精度（`2^p`）、游程区间编码（`scalarScope`）、多层数字索引与合取条件证据（`evidenceNeedsFacts`）直接暴露给模型（实测 78% 的块根本未填数量，却每批背负 110+ KB 字典）；编辑阶段强迫模型输出 `[{claim},{text},{fact}]` 碎片数组。这导致推理型模型将 81%–94% 的输出 token 与耗时耗在隐性解码思考上。
3. **Token 爆炸与缓存失效**：单轮未完即消耗 115.6 万 tokens；批次开头直接放按批过滤排序的局部 `evidence`，导致相邻批次前 1,000 tokens 即分叉，Prompt Cache 命中率仅 **0.80%**；编辑批内每栏重复拷贝完整 `claims`/`opportunityJudgments`（~100 KB/批），`text` 模式还把 70+ KB 原始 `JSON Schema` 塞进正文。
4. **审查在过严与过松/超时间摇摆**：早期中文正则误杀率超 50%（「半身」「不再作为出发目标」等）；P15 撤掉正则后将 31 栏 + 67 条理由 + 304 条编号字典（140 KB）塞进单次全刊终审，P16 直接 180 秒零输出超时，且单条定位微瑕即整包作废。
5. **调度与容错自我扼杀**：静态最坏估时器在仅耗 2–4 分钟时频频触发 `edition-deadline` 提前中止；`stream: false` + 单并发 + 无推理上限放大超时风险；99 块连坐、每块仅 1 次返修且无前置落库，导致单块失败整期归零。

### 核心分工原则

> **程序管“算、查、拼、锁”**：气象计算、候选聚合、精确数值/时间/风险渲染、证据与事实溯源绑定、融合权重与风险硬门禁、Checkpoint 持久化、租约与原子发布。
> **模型管“判、写、审”**：高层摄影判断与微调取舍、自然可读的中文摄影日刊写作、聚焦小范围的语义核查。
> **内部审计结构与 LLM 交互语言彻底解耦**：程序把领域结果翻译为**人类可读的精炼简报**喂给模型；模型返回**结构极简、直觉清晰的语义 JSON**；严禁把机器压缩索引、位掩码和内部哈希映射暴露给大模型。

---

## 2. 端到端架构全景

```text
[确定性准备层 · 纯代码 · < 1s · 0 token]
  天气证据 + 太阳 + 确定性光线/机会/窗口/晚霞物理模型（不改 src/domain/photography/）
  + 公共知识权威快照（复用 T02） + 活动站点模型档案（复用 T03/T04）
  → 候选聚合器：将细碎机会/窗口按【拍摄目标 + 有效候选窗】聚合，已过/短时/阻断窗由程序确定性记录
  → 构造人类可读《今日气象与摄影事实简报》(CompactBrief, ~4–6 KB)
  → 创建或恢复运行记录（generationRunId + PostgreSQL 轻量 Checkpoint 账本）

[阶段 1：轻量综合分析与融合 · 1 次调用 · ~15–25s]
  输入：CompactBrief + 聚合后的核心目标/有效候选窗口 + 晚霞摘要 + 精炼知识清单
  输出：CompactAIAnalysis（目标物理/画面微调分、有效主推窗口偏好、晚霞判断、整期主线角度、知识选择）
  → 程序执行融合（fuseJournalAnalysis 权重/上限/风险硬约束）
  → 将目标级判断映射回全量机会/窗口（非有效/已过/阻断窗口自动填充确定性说明）
  → 程序冻结不可变《本期编辑规划 EditorialPlan》与【全局稳定共享前缀 StablePrefix】
  → Checkpoint 落库（analysis_state = 'accepted'）

[阶段 2：固定 4 主题组并行编辑 · HTTP 默认并发 4 / Codex 串行 1 · 墙钟 ~30–50s]
  所有组共享【字节完全一致的 StablePrefix】：系统规则 + 日刊文风 + CompactBrief + EditorialPlan
  后缀仅含本组栏目职责列表 + 本组适用知识正文（无内部哈希、无重复 claims、无巨型 JSON Schema）
  ├─ 组 1（overview）：headline / lead / light / timeline / sunset（5 栏）
  ├─ 组 2（landscape）：landscape:advice + 风光动态 goal:* + 风光手册 6 项
  ├─ 组 3（portrait）：portrait:advice + 人像动态 goal:* + 人像手册 6 项
  └─ 组 4（street）：street:advice + 街拍动态 goal:* + 街拍手册 6 项
  （任意单组栏目数 > 10 时自动拆分为“建议与目标”+“手册 6 项”两小组）
  输出：外层按栏目键结构化 JSON，每栏内为自然中文 { short, full, knowledgeKeys }
  → 逐栏【确定性硬校验】（结构、必填、长度边界、安全文本、knowledgeKeys 合法性）
  → 合格栏目立即 Checkpoint 落库（ACCEPTED）；首修同组每批最多 3 栏，后续单栏返修

[阶段 3：分层轻量语义审查 · 组内并行收敛后执行跨组主线审]
  ├─ 组内语义轻审（每组独立调用，复用 StablePrefix + 本组 5–9 栏正文，输入 ~10–15 KB）
  └─ 跨组主线一致性审（StablePrefix + 总览 5 栏与三题材 advice 的 short）
  审查口径：仅 3 类客观高危项触发返修（事实/时态矛盾、风险/资格冲突、实质缺失/主线冲突）；文风与避免免责套话由写作提示词软引导
  审查输出：宽松容错列表 { sectionId, field, category, reason, fixHint }（单条非法忽略，不整包作废）
  → 仅重开责任栏目（每栏最多 3 次内容返修；第 2、3 次可使用同源升级模型）
  → 边缘手册子项耗尽 3 次返修后可降级为确定性模板（FALLBACK_READY，整期上限 ≤ 3 栏）
  → 组内与跨组审查各最多 4 轮，增量复审聚焦变动范围、前轮问题与新引入的高危矛盾
  → 发布的 AI 稿须有同版审查通过记录，确定性降级模板只执行硬校验和降级计数

[阶段 4：确定性组装与原子发布 · 纯代码 · < 1s]
  → 程序按固定顺序装配 26 固定栏 + 全部动态 goal 栏，确定性注入 factIds、journalShortContext、出处
  → Master Schema 校验 + 租约/最新目标/配置/知识权威复核 → 原子发布不可变期次
```

### 预期性能与成本目标（以 `multi-window` 代表样本为基准）

| 指标 | 阶段 02 实测 | V2 设计目标 |
| --- | --- | --- |
| 模型生成块数 | 99 块（68 分析 + 31 编辑） | 1 次综合分析 + 31 栏（4 主题组） |
| 单次请求大小 | 130–262 KB | 8–20 KB |
| Prompt Cache 命中率 | 0.80% | ≥ 50%（目标 60%–80%） |
| 整期总 Token 消耗 | 115.6 万（未完结） | 8 万–20 万 |
| 整期端到端墙钟耗时 | > 16 分钟且超时失败 | 目标 3–5 分钟；硬上限 **15 分钟（900 秒）** |

---

## 3. 核心数据契约与精简 Schema

本设计允许精简重构 `AIAnalysisSchema` 及内部生成/审计 Schema，同时保持前端消费契约（[src/shared/journal-read.ts](../../../src/shared/journal-read.ts) 中的 `PublicJournalContentSchema` 与 `SharedJournalReadSchema`）稳定无破坏性回归。

### 3.1 候选聚合与精炼事实简报（CompactBrief）

不动 [src/domain/photography/](../../../src/domain/photography) 及其冻结的合并逻辑与测试；在生成入口新增纯函数 `buildCompactBrief(models, knowledge)`：

1. **时间与天气总览**：地点、北京时间日期、`asOf`、日出/日落/蓝调/黄金时刻、全天光线阶段（合并连续相同 `directDiffuse/contrast/transparency` 阶段）、关键气象区间（气温/云量/能见度/风速/降水/AOD，缺失标「未知」）及来源分歧。摄影和晚霞风险按类型合并重叠及相邻区间，保留来源分歧与 AQI、雨强数值范围。雷暴、强降雨和强风列为户外阻断，空气质量单列提醒并保留窗口原资格。已过时段写客观光线和原资格记录，室内或通用拍法独立成句，不绑定已过钟点。
2. **候选目标聚合**：将 `models.photography.opportunities` 按 `goal` 聚合为最多 10 个目标组（每组列出确定性代表等级、有效候选窗口列表及关键依据/未知）。
3. **有效窗口筛选**：仅将 `status !== 'past' && qualification === 'eligible' && !short` 的窗口列为 AI 可评价/可排序的候选窗口（若同一目标同阶段存在相邻微窗，以主代表窗或合并可读摘要呈现，同时保留精确 `windowId` 映射）。
   - `past`（已结束）、`short`（短时机会）、`blocked`（风险阻断）、`unknown`（资格未知）窗口在简报中仅以单行状态摘要列出，明确标注不可作为出发主推，**不要求 AI 单独评分或逐条写理由**。
4. **晚霞物理摘要**：晚霞状态、整体等级（或未知）、局部峰值（时间/等级/方位/仰角）、评价范围、有效等待窗口与核心缺失说明。
5. **人类可读编码**：严禁输出 `scalarScope`、`indexRuns`、`display` 二进制掩码、`evidenceNeedsFacts`、`knowledge-scope` hash 数组或 `a0..a303` 无语义编号。所有窗口与目标使用简短可读 ID（如 `W1`、`G_distant-layers`、`K_skyline-01`），由程序维护 `shortId <-> canonicalId` 确定性双向表。

### 3.2 阶段 1 契约：轻量综合分析（`CompactAIAnalysis`）

模型仅做 **1 次调用**，输出 `CompactAIAnalysisWire`：

```ts
const CompactAIAnalysisWireSchema = z.strictObject({
  editionAngle: z.string().min(10).max(240), // 本期总体拍摄主线与看点
  goals: z.array(z.strictObject({
    goal: PhotographyGoalSchema,             // 仅覆盖本期存在有效/活跃机会的目标
    physicalLevel: z.number().min(1).max(5).nullable(), // null 表示沿用模型值
    imageLevel: z.number().min(1).max(5),
    reason: z.string().min(8).max(240),      // 该目标的凝练摄影判断
    knowledgeKeys: z.array(z.string()).max(4),
  })),
  preferredWindowIds: z.array(z.string()),   // 有序有效候选窗口短键（W1, W2...）
  windowNotes: z.array(z.strictObject({
    windowId: z.string(),                    // 仅对关键候选窗口给出一句话取舍
    reason: z.string().min(8).max(160),
  })).max(12),
  sunset: z.strictObject({
    physicalLevel: z.number().min(1).max(5).nullable(), // 模型整体为 null 时强制必须为 null
    reason: z.string().min(8).max(240),
    knowledgeKeys: z.array(z.string()).max(3),
  }),
});
```

**程序映射与融合（纯函数 `compileCompactAnalysis`）：**
- **事实与证据溯源由程序自动绑定**：所有 `evidenceIds`、`factIds` 从对应 `models.photography.opportunities` / `windows` / `sunset` 确定性继承，模型零手工填报。
- **目标→全量机会映射**：将 AI 对某个 `goal` 的 `physicalLevel / imageLevel / reason / knowledgeKeys` 映射到该 `goal` 下所有有效机会；已过、短时或阻断机会直接沿用确定性模型分值与确定性状态理由。
- **硬边界不变**：继续调用现有 `fuseJournalAnalysis(models.photography, models.sunset, compiledAnalysis, fusionParameters, 'authored')` 执行物理权重 `0.8` / 最大偏移 `±0.4`、画面权重 `0.35` / 最大偏移 `±1.25` 及风险资格门禁。
- **精简存储契约**：新版 `AIAnalysisV2Schema`（`schemaVersion: 'journal-ai-analysis-v2'`）保存 `editionAngle`、精简 `goals`、`preferredWindowIds`、`windowNotes`、`sunset` 与映射后的融合结果，彻底移除 `quantityProtocol`、`factors` 和 `referenceVersion`。

### 3.3 阶段 2 契约：自然正文编辑草稿（`SectionDraft`）

编辑模型输出的 JSON **外层按栏目键固定路由，内层直接为自然中文字符串**：

```ts
const SectionDraftSchema = z.strictObject({
  short: z.string().min(6).max(600),   // 报纸/手册纸面短段，自然完整中文
  full: z.string().min(12).max(2400),  // 详情页完整建议，在短段基础上展开本栏操作细节
  knowledgeKeys: z.array(z.string()).max(4).default([]), // 可选，仅从本组提供的可读知识键中选择
});

// 单组响应为 { [sectionId]: SectionDraft }，严格仅允许本次授权的栏目键
```

**编译与溯源绑定（纯函数 `compileSectionDraft`）：**
- **废除 `[{fact},{claim},{text}]` 碎片数组**：不再由模型拼凑数组片段。
- **事实与出处自动注入**：`factIds` 严格按 [sectionPlan](../../../src/content/journal/index.ts#L62-L90) 由程序确定性注入；精确时间、风险告警、数据状态与出处继续由 [journalShortContext](../../../src/content/journal/index.ts#L178-L217) 与 [journal-view.ts](../../../src/components/prototype-frontend/journal-view.ts) 确定性渲染。
- **知识键容错与校验**：若模型填入不在本组授权范围内的 `knowledgeKeys`，校验器将其标为单栏可修复问题（或对于轻微误拼直接精准反馈合法列表），严禁伪造不存在的知识引用。
- **程序确定性硬校验（零中文语义正则）**：仅校验 JSON 结构、必需栏目键、字段非空与长度边界、安全文本（防控制字符/HTML/链接/提示注入 `unsafeProse`）、以及 `knowledgeKeys` 适用性与权威有效状态。

### 3.4 编辑主题分组与稳定前缀（Prompt Cache 设计）

固定按 **4 个高内聚语义主题组** 划分全部必需栏目（26 固定栏 + 本期动态 `goal:*` 栏）：

| 组 ID | 负责栏目 | 核心栏目（失败严阻） | 边缘手册子项（允许降级） |
| --- | --- | --- | --- |
| `overview` | `headline`, `lead`, `light`, `timeline`, `sunset` | 全部 5 栏 | 无 |
| `landscape` | `landscape:advice`, 风光 `goal:*`, `landscape:{timing,light,composition,operation,film,alternative}` | `advice` + `goal:*` | 6 项手册分项 |
| `portrait` | `portrait:advice`, 人像 `goal:*`, `portrait:{timing,light,composition,operation,film,alternative}` | `advice` + `goal:*` | 6 项手册分项 |
| `street` | `street:advice`, 街拍 `goal:*`, `street:{timing,light,composition,operation,film,alternative}` | `advice` + `goal:*` | 6 项手册分项 |

- **超长自动拆分**：若某题材组因动态目标过多导致单组超过 **10 栏**，自动拆分为 `{genre}:core`（`advice` + `goal:*`）和 `{genre}:manual`（6 项手册）两个子组。
- **Prompt 稳定前缀铁律（把 Prompt Cache 命中率从 0.8% 提到 60%+）**：
  - `system` 消息：固定不变的写作角色、90 年代至千禧初中文摄影日刊/城市电台语气指引、事实边界（含未知光线与缺失项保持未知）与写作风格软引导（直白写条件与行动，少用防御性免责套话），以及 JSON 输出规则。
  - `user` 消息前半段（**所有编辑组、组内及跨组轻审、返修的字节级完全一致前缀**）：
    1. `CompactBrief`（精炼今日气象、光线、风险、未知、晚霞事实表）
    2. 冻结后的 `EditorialPlan`（整期主线、主推/备选/已过/阻断窗口表、全刊分工一览）
  - `user` 消息后半段（仅本组/本栏动态后缀）：
    3. 本组负责的栏目职责列表与输出字段示例（**不放原始 `z.toJSONSchema` 文本**）
    4. 仅适用于本组的精炼摄影知识条目正文（`key + title + text`，不含内部 `opportunityIds/windowIds` 哈希）
    5. （返修时）目标栏目原稿与精确问题说明

---

HTTP 且有可并发编辑组时，先派发尚待生成的总览组。收到响应头或首个 SSE 事件，或等待满 3 秒，即在原有并发上限内释放其余组。恢复时已完成的总览直接复用，无额外模型调用。真实缓存收益以供应商用量为准。

## 4. 分层轻量语义审查协议

### 4.1 两层审查结构

废除单次 140 KB 全刊巨审（`journal-review-v3`）与 304 条编号字典，拆分为两类极轻调用：

1. **组内语义轻审（4 主题组并行初审，每组 ~10–15 KB）**
   - 前缀直接复用阶段 2 的 `StablePrefix`（命中 Prompt Cache）。
   - 后缀仅放本组 5–9 个栏目的最终 `short` / `full` 正文与各栏职责。
   - 核查本组每一栏是否违背事实、时态、风险资格或职责完整度。
2. **跨组主线一致性轻审（组内全部通过当前版本后执行）**
   - 复用 `StablePrefix`。
   - 受审正文仅含 `overview` 5 栏与三题材 `advice` 的 `short`，澄清后的分析主线理由以 `full` 审查。核查整期主推窗口、时间口径、风险态度和跨题材行动结论。跨组提出返修后，先由所属组复审，再回到跨组复审。

### 4.2 阻断口径（3 类客观阻断，文风与免责套话不阻断）

审查模型仅对以下 **3 类客观高危问题** 报告阻断项（2026-11-24 修订：移除原 `defensive-disclaimer` 阻断类别）：

| 类别代码 (`category`) | 判定标准 | 是否阻断返修 |
| --- | --- | --- |
| `factual-contradiction` | 与当日简报事实/数值/时间矛盾；把降水预报写成已观测积水或湿路面；把简报标注为未知的光线或字段写成肯定结论（如把未知光线补写成柔/硬/漫射/直射） | **是** |
| `risk-or-status-conflict` | 把已结束（`past`）或阻断（`blocked`）时段写成推荐出发目标；在户外阻断风险下仍引导外出拍摄 | **是** |
| `missing-or-inconsistent` | 遗漏栏目核心职责（如胶片栏没给胶片建议、备选栏没给替代拍法）；或跨栏主推/结论自相矛盾 | **是** |

纯文风偏好、标点习惯、字数微差、轻微用词重复，以及模型正文中偶发的谨慎实操或防御性表述**不报告、不阻断、不触发返修**，统一通过写作提示词软引导（静态界面文案与确定性降级模板继续遵守 [AGENTS.md](../../../AGENTS.md) 的静态红线）。

组内审查允许同档位合理约数、忠于简报的宏观光线趋势概括，以及在已过时段记录之外另给的室内或通用建议。

### 4.3 宽松容错的审查输出与增量复审

```ts
const ReviewFindingSchema = z.strictObject({
  sectionId: z.string(),          // 直接用可读栏目 ID，如 "headline"、"street:timing"
  field: z.enum(['short', 'full', 'both']),
  category: z.enum([
    'factual-contradiction',
    'risk-or-status-conflict',
    'missing-or-inconsistent',
  ]),
  reason: z.string().min(4).max(400),
  fixHint: z.string().min(4).max(400),
});

const ReviewResponseSchema = z.strictObject({
  findings: z.array(ReviewFindingSchema).max(30),
});
```

- **审查输入容错。** 读取唯一的顶层 `findings` 数组，忽略无害的附加说明键和 finding 内的附加说明字段。仍校验受审 ID、阻断枚举、字段范围与全文安全。单段 `analysis:*` 的 `short` 或 `both` 归一为 `full`。理由与修订提示先对完整文字执行安全校验，再将超长文字限制为 400，保留有效告警。单条不合规时保留其余有效项，非空数组全部无效时报告格式失败。
- **审查格式重试。** 每个组内或跨组审查单元的每一轮可在相同前缀及受审版本上进行一次格式修正。把问题子因转换为修正提示。格式修正与审查轮次及栏目返修额度独立，超时、调用和权限仍受既有约束。同批审查分别落盘，待并发组结算后判定该轮。两次结果均不可用时阻断发布。检查点保存格式重试进度、有限的脱敏子因和索引，隔离报告提供同样的诊断。
- **最多 4 轮**：每个组内审查单元与跨组主线审各有一轮初审和最多三轮增量复审。通过记录绑定栏目修订号与内容摘要。
- **组内增量复审**：发送 `StablePrefix`、待补证的改动文本及检查点中的前轮返修问题。核查原问题和新引入的客观高危矛盾。未变动且已通过的文本沿用原审查结果。
- **跨组增量复审**：总览、三题材 `advice` 或澄清后的分析主线发生改动时，在所有组内通过后复审。其余栏目短段可作为主线上下文。待复审检查点保存 `priorFindings`，相应版本获所有适用审查通过后清除栏目侧的已处理问题。

---

**分析展示理由。** 目标、窗口与晚霞理由单独保存修订，沿用冻结评分、资格、窗口排序、编辑规划和共享前缀。问题理由最多定向返修三次，第 2、3 次可使用同源升级模型，并在适用组内增量复审。耗尽后使用对应确定性模型的原始理由，按公共文本要求检查并独立记录回退。主线角度可在既定编辑选择和正文内澄清，先经总览再经跨组审查。主线角度耗尽时阻断发布。

## 5. 返修、升级、边缘降级与执行调度

### 5.1 栏目状态机与返修/降级边界

每个编辑栏目的生命周期状态：
`PENDING → GENERATING → ACCEPTED`
若硬校验或语义审查不通过：`ACCEPTED / GENERATING → REPAIR_PENDING → REPAIRING → ACCEPTED`
若技术故障（超时/5xx/429/连接中断）：`RETRY_WAIT`（不扣内容返修额度）

- **每栏最多 3 次内容返修**：硬校验与语义审查共用额度。硬校验通过后复核新版本，第三次返修仍未通过时按栏目资格处理耗尽。
  - **第 1 次返修**：使用主模型，同组待首修栏目按原顺序每批最多 3 栏。发送 `StablePrefix`、各栏原稿及对应问题，分别校验并提交每栏结果。
  - **第 2、3 次返修**：执行单栏定向返修，优先使用档案的同源 `escalationModel`，未配置时沿用主模型。
- **核心栏严阻 + 边缘栏降级（`FALLBACK_READY`）**：
  - **核心栏与主线**（总览五栏、三题材 `advice`、全部动态 `goal:*`、`analysis:edition-angle`）：3 次返修耗尽仍未通过即阻止发布，线上保留当天有效旧期或确定性基础版。
  - **边缘手册子项**（`{genre}:{timing,light,composition,operation,film,alternative}`）：3 次返修耗尽后使用 `createFoundation` 确定性栏目模板，通过硬校验后进入 `FALLBACK_READY`，记录告警与 `fallbackSectionIds`，并计入整期降级上限。
  - **防系统性降级熔断**：单期允许降级的边缘栏目上限为 **≤ 3 栏**；超过 3 栏说明存在系统性故障，直接判整期失败阻止发布，防止整本手册悄悄退化成模板。
- **阶段 1 综合分析容错**：综合分析允许用分析模型修正内容最多 3 次，使用独立于技术重试的额度。耗尽则整期失败。

### 5.2 超时、流式传输、并发与预算控制

废除 `budget.ts` 中的“静态最坏估时器提前中止（`edition-deadline`）”与强制前置校准测量门禁，改为简洁可靠的实时边界：

| 控制项 | 新版约束 |
| --- | --- |
| **整期绝对硬 Deadline** | 从本轮首次领取起 **15 分钟（900 秒）**；内部耗时目标 **3–5 分钟** |
| **HTTP 流式传输** | 启用 `stream: true`（SSE 解析），在保留固定 DNS/TLS 与禁止重定向边界下，分离 **空闲超时（默认 60s 无有效数据块）** 与 **单次总超时（默认 180s）**；实时捕获 `usage` 与 `finish_reason` |
| **HTTP 响应字节上限** | 非流式原始响应体最多 256 KiB。SSE 原始字节流独立计量，最多 8 MiB，单行及多行合并后的单事件各最多 256 KiB。增量解析，仅为私有审计保留最多 256 KiB 原始前缀。拼装后的 `content` 按 UTF-8 最多 256 KiB。兼容增量帧的 `role: null`。 |
| **技术重试预算** | 整期共享最多 **3 次**技术重派（超时、连接中断、5xx、429），采用指数退避（10s / 30s / 60s）并遵守更长 `Retry-After`；429 发生时将当前轮并发临时降半 |
| **组间并发** | HTTP 档案默认 `maxInFlightPerRun = 4`（可配置范围 `1–8`）；Codex 订阅档案保持单认证并发 `1` |
| **模型档案参数扩展** | 保持单活动站点档案与单调 `version` 撤销边界不变；HTTP 档案新增可选字段：`outputMode`（推荐优先 `json_object` / `json_schema`，`text` 兜底）、`stageParams`（按 `analysis / editorial / review` 可选配置 `maxTokens` 与 `reasoningEffort`）、`escalationModel`（可选同源强模型 ID，缺省 `null`） |

---

## 6. 轻量块级 Checkpoint 持久化与恢复（前置落地）

阶段 03 将 Checkpoint 落库前置到真实模型整期验收之前，彻底解决“中断或单栏失败导致已合格栏目全丢”的问题。

### 6.1 数据库设计（迁移 `029_journal_v2_checkpoints.sql`）

新增两张结构极简的内部表（复用现有 `journal_jobs` 的租约/fencing 机制与 `journal_editions` 的原子发布机制）：

1. **`journal_v2_runs`**（生成轮次表）：
   - `run_id UUID PRIMARY KEY`、`job_id UUID NOT NULL`、`place_id TEXT`、`local_date TEXT`
   - `generation_version INT`、`evidence_id TEXT`、`config_version INT`、`knowledge_digest TEXT`
   - `protocol_version TEXT NOT NULL`（`'journal-pipeline-v2'`）、`deadline_at TIMESTAMPTZ NOT NULL`
   - `status TEXT`（`running | assembled | completed | failed | superseded`）
   - `brief_digest TEXT`、`analysis_json JSONB`、`editorial_plan_json JSONB`、`stable_prefix_digest TEXT`
   - `technical_retries_used INT DEFAULT 0`、`retry_not_before_at TIMESTAMPTZ`、`fallback_section_ids TEXT[] DEFAULT '{}'`
   - `usage_summary JSONB`（累计 `inputTokens / cachedInputTokens / outputTokens / calls / providerMs`）
   - `created_at / updated_at`
2. **`journal_v2_items`**（栏目/审查单元状态表）：
   - `run_id UUID REFERENCES journal_v2_runs(run_id) ON DELETE CASCADE`
   - `item_key TEXT`（如 `analysis`、`section:headline`、`review:overview`、`review:cross-group`）
   - `kind TEXT`（`analysis | section | review`）、`group_id TEXT`
   - `state TEXT`（`PENDING | ACCEPTED | REPAIR_PENDING | FALLBACK_READY | FAILED`）
   - `revision INT DEFAULT 0`、`repair_count INT DEFAULT 0`。迁移 029 将列值限制为 0–2，第三次返修由存储层在 `issues_json` 中附带计数，与问题及预留标记原子保存。
   - `payload_json JSONB`（当前稿件、理由或审查进度）、`issues_json JSONB`（问题及待复核的已处理问题）、`content_digest TEXT`
   - `last_model TEXT`、`last_usage JSONB`、`updated_at TIMESTAMPTZ`
   - 审查项的载荷保存已消耗轮次、覆盖版本和结果。待复审任务保存 `pending.priorFindings`，完成后 `pending` 为 `null`，发布审计沿用原结构。
   - `PRIMARY KEY (run_id, item_key)`

### 6.2 恢复与接管不变量

- **原子防覆盖**：写入 `journal_v2_items` 均在短事务内检查当前 `job_id + fence`、活动 `config_version` 与知识未撤回；网络调用绝不持有数据库锁。
- **真断点续跑**：进程崩溃重启或换租约重新领取同一 `generation_version + evidence_id + config_version + knowledge_digest` 的未完结 `run_id` 时：
  - 若 `analysis_json` 与 `editorial_plan_json` 已落库 → 直接跳过阶段 1；
  - 已处于 `ACCEPTED` 且同版审查通过的 AI 栏目，以及已通过硬校验的 `FALLBACK_READY` 模板栏目 → **零新增派发直接复用**；
  - 仅续跑未完成、待返修或待复审的栏目/组，沿用原 `deadline_at`、已用技术重试额度及尚未到期的供应商退避时间。
- **整期原子发布**：Checkpoint 仅属内部生产态，绝不暴露给读端。全部核心栏与选用 AI 正文的边缘栏须有该最终版本的适用语义审查通过记录，确定性 `FALLBACK_READY` 栏须通过硬校验且总数 ≤ 3。最新目标、证据、配置和知识复核通过后，原子写入 `journal_editions` 并切换 head。

---

## 7. 读端适用性简化与旧协议清理边界

### 7.1 读端适用性检查（`src/server/journal/reader/applicability.ts`）

简化 `assessPublishedContent` 的 V2 判定逻辑：
1. 核对计算输入权限（配置版本、融合/摄影参数、知识权威未撤回）。
2. 核对确定性摄影/晚霞判断摘要 `photographyJudgments(models)` 未发生实质变化。
3. 核对时段状态变化 `projectionEvent(models)`：若发生窗口从未来/进行中转为 `past`，或新增 `blocked` 风险，直接标记需要刷新（后台更新期间前台先按确定性投影展示当前风险与时间状态，不再用正则扫描正文中是否含「现在/分钟」）。
4. 仅对 `JournalContentSchema` 做结构、安全文本和知识有效性复核，彻底移除对旧 `migrateAnalysisQuantityReferences` 与旧中文语义正则校验器的依赖。

### 7.2 清理旧协议死代码清单（阶段 03 收口删除）

确认 V2 引擎跑通并切换后台调度后，清理以下只服务于旧整期 `prompt-v9/validator-v15/patch-v2` 与阶段 02 99 块位掩码协议的冗余代码（保留前端、确定性模型、知识检索、模型档案和现有公共存储/调度主干）：

- **删除旧数量编码与作用域协议**：`quantity-protocol.ts`、`scoped-quantities.ts`、`quantity-phrases.ts`、`quantities.ts`、`quantity-contracts.ts`、`legacy-quantity-revalidation.ts`、`reference-scopes.ts`、`aliases.ts`
- **删除旧整期修订与旧图**：`correction.ts`、`correction-context.ts`、`graph.ts`（旧单调用 LangGraph 图）
- **删除旧 99 块编排模块**：整个旧 `src/server/journal/generation/blocks/` 目录及旧 `scripts/journal-block-sample.ts`
- **精简 `validation.ts`**：删除所有中文语义正则拦截函数（`proseIssues`、`analysisReasonIssues`、`outdoorInvitation` 等），仅保留安全文本 `unsafeProse`、结构、覆盖、融合不变量与知识范围硬校验
- **提示词版本与历史读取**：当前为 `journal-v2.6/journal-v2.5`。已发布的 `journal-v2.4/journal-v2.4` 和 `journal-v2.5/journal-v2.4` 继续按各自模板与两次返修的降级记录校验。旧 `journal-ai-analysis-v1` / `patch-v2` 归档使用确定性基础版并由小时检查刷新。
