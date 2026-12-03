# 摄影日刊双轨分治、成篇撰稿与独立上架架构设计（V3）

**版本：** `journal-pipeline-v3` / `journal-content-v2` · **定稿日期：** 2026-11-26
**定位：** 经用户逐项拍板确认，替代阶段 03 的 [JOURNAL_PIPELINE_V2_DESIGN.md](archive/superseded/JOURNAL_PIPELINE_V2_DESIGN.md)，定义共享日刊 V3 的编辑与发布设计。现行接口和读取类型以[后端能力规格](BACKEND_API_AND_CAPABILITIES.md)及[共享读取 schema](../src/shared/journal-read.ts)为准。
**前置基线：** [requirement.md](../requirement.md)、[DESIGN_REFERENCE.md](DESIGN_REFERENCE.md)、[DECISIONS.md](DECISIONS.md)。

---

## 1. 背景症结与范式演进

前两代架构分别走过了「单会话巨型结构化 JSON 直出」与「总编规划 + 31 栏 `{short, full}` 微槽位并行填格 + 4 组内审/1 跨组审多轮互审 + `createFoundation` 确定性模板混填」。在真实运行中，第二代架构仍暴露出两个本质瓶颈：

1. **可读性割裂（DOM 填格思维与人机混排）**：单期被切碎为 26 固定栏 + 动态 `goal:*` 栏的 `{short, full}` 双份文本外加十余条公开 `authoredRationales`（合计 75–80 个微槽位）。每个槽位被迫独立交代绝对时间段与背景，导致全刊反复车轱辘话报时间；同时 `createFoundation` 伪文章模板句、确定性机器诊断句与 AI 杂志文风在同一阅读流和同一手册对开中混排，拼接感强烈。
2. **整期难过审且易全站断粮（多轮模型陪审团震荡与全刊连坐）**：约 20 个核心槽位加 5 个审查单元最多 4 轮 `findings` 传话返修，既有串联失效率乘法效应，又因 LLM-as-a-Judge 的随机挑刺引发「修 A 坏 B」震荡；任一核心槽位耗尽即阻断整期发布，导致网站频繁无可用新刊。

### V3 五大核心范式（通用「信息源 → AI 内容生产 → 发布」参考架构）

1. **双轨彻底分治（Data Renders Data, Prose Renders Prose）**：精确时间、评分、状态签、光线阶段表、气象格、晚霞罗盘与缺失/分歧说明 **100% 归属确定性图形与表格组件（数据轨）**；文章区域 **100% 归属连贯作者文风（叙事轨）**。彻底废除 `createFoundation` 伪文章模板，绝不在同一段落或表格列中混拼程序句子与模型句子。
2. **粒度反转（Write Macro, Parse Structured Articles）**：彻底取消 `short / full` 双写、取消手册死板 6 分项填空与独立 `goal:*` 碎片槽。全刊文本收敛为 **4 篇完整连贯专栏**：**1 篇老报纸《今日总编手记》** + **3 篇外拍手册《题材外拍专栏》（风光 / 人像 / 街拍）**，详情抽屉回归纯数据图表与出处账本。
3. **前置「正向封闭真值卡（Closed-World Truth Packet）」**：不在提示词里一面喂原始诱导标签（如 `黄金时段 光线未知`）一面靠十几条负向禁令抓违规；由纯代码在入模前完成认识论裁剪，只向模型暴露「允许表达的正向事实锚点与已聚合边界」。
4. **纯代码硬护栏 + 单次总编统稿直改（Bounded 1-Pass Direct Polish）**：硬校验仅由确定性代码执行（JSON 结构、字数范围、安全文本、胶片枚举、授权知识键，严禁用中文语义正则猜句意）；4 篇初稿过硬校验后，仅执行 **1 次总编全刊审校调用**——无客观硬伤直接放行；若有事实/风险/跨篇矛盾，总编在同次响应中**直接输出修顺后的定稿文本**，再过一次毫秒级代码硬校验即收工，彻底消灭多轮 `findings` 乒乓循环。
5. **头版准入即可出刊、题材专栏互不连坐（Granular Graceful Publishing）**：无 AI 期（凌晨 `00:00–07:59`、首访准备中、模型停用）光明正大进入 `data-only` 纯数据态（展示结构化时段摘要卡 + 明确状态说明，图表常亮）；正式出刊只要《今日总编手记》通过即可发布，单篇题材专栏若极端故障则该章独立呈现版式化纯数据时段页并支持后台单独补印，绝不混塞模板句，也绝不连坐整张日报流产。

---

## 2. 端到端流水线全景

```text
[确定性准备层 · 纯代码 · < 1s · 0 token]
  天气证据 + 太阳计算 + 确定性光线/机会/窗口/晚霞物理模型（保持 src/domain/photography/ 冻结不变）
  + 公共知识权威快照 + 活动站点模型档案
  → 编译《正向封闭真值卡》(TruthPacket, ~3–5 KB)：剥离未知时段诱导修辞、聚合不可推荐窗口、提取正向事实锚点
  → 打开或恢复 PostgreSQL V3 Checkpoint 运行记录（复用迁移 029 表结构，protocol_version = 'journal-pipeline-v3'）

[阶段 1：纯结构总编定盘（Director Pass） · 1 次极小调用 · ~150 output tokens · ~3–5s]
  输入：TruthPacket + 活跃目标与可评价候选窗口短键（W1..Wn）
  输出：DirectorDecisionWire（活跃目标 physicalLevel/imageLevel、preferredWindowIds、内部立意锚点 internalAngle、sunsetPhysicalLevel）
  ※ 零公开展示碎理由（彻底移除 goal.reason / windowNotes / sunset.reason 文本生成与审查负担）
  → 纯代码执行 fuseJournalAnalysis（保留 0.8/±0.4 与 0.35/±1.25 权重及风险硬门禁，窗口/机会依据全部使用确定性事实）
  → 冻结《本期编辑规划 EditorialPlanV3》与字节级一致的【作者共享前缀 StablePrefixV3】
  → Checkpoint 落库（director 阶段完成）

[阶段 2：4 篇专栏并行流式撰稿（Authoring Pass） · HTTP 默认并发 4 / Codex 串行 1 · ~12–20s]
  共享字节完全一致的 StablePrefixV3（作者 System + 面向读者的编辑简报，含冻结主推/等待时段与全刊立意）
  ├─ 单元 1（front-page）：老报纸《今日总编手记》（大标题 + 2–4 段连贯手记 + 三题材一句话索引 + knowledgeKeys）
  ├─ 单元 2（chapter:landscape）：外拍手册《风光专栏》（导言 + 2–3 个随天立题小节 + 结构化胶片装填卡 + knowledgeKeys）
  ├─ 单元 3（chapter:portrait）：外拍手册《人像专栏》（同上）
  └─ 单元 4（chapter:street）：外拍手册《街拍专栏》（同上）
  → 逐篇执行【纯代码零误杀硬校验】（Schema 结构、字数范围、unsafeProse 安全文本、胶片枚举、授权 knowledgeKeys）
  → 单篇硬校验未过时仅对该篇做有界格式/硬规修正（每篇最多 2 次）；合格初稿立即 Checkpoint 落库

[阶段 3：单次总编统稿直改（Chief Editor Polish） · 固定 1 次调用 · ~5–12s]
  输入：独立审校 System + 同一编辑简报 + 已通过代码硬校验的本轮全部文稿（全刊净正文仅 ~1800–2500 字）
  职责：仅核查 3 类客观硬伤（事实/未知光质违背、风险/已过窗口误推、跨篇主推或时间口径打架）
  输出：{ status: 'pass' | 'revised', revisedFrontPage?: ..., revisedChapters?: { landscape?: ..., ... } }
  → status === 'pass'：全部在审文稿直接标记 VERIFIED
  → status === 'revised'：对总编直改返回的单元执行同套纯代码硬校验；通过则采纳定稿，若总编改坏硬约束（如超字数或越权知识键）最多允许 1 次硬规补修，否则对题材章降级为单章待补印（pendingGenres）、对头版判本轮失败重试

[阶段 4：确定性装配与独立准入发布 · 纯代码 · < 1s]
  准入规则：`frontPage` 已 VERIFIED 即可组装 `mode: 'ai'` 期次；已 VERIFIED 的题材章写入 `chapters[genre]`，极端耗尽的题材章置 `null` 并记入 `pendingGenres`
  → 核对租约 fence、最新目标、活动模型版本与知识未撤回 → 原子发布不可变期次并切换日 head
  → 若 `pendingGenres` 非空，可排入轻量单章补印任务（复用同一冻结 EditorialPlanV3 仅补跑缺席题材章并发布新修订期次）
```

### 性能与可靠性目标对比

| 维度 | V2 架构 | V3 架构 |
| --- | --- | --- |
| 模型生成文本槽位 | ~75–80 个孤立微槽位（含双份 `short/full` 与碎理由） | **4 篇完整专栏**（全刊合计约 1800–2500 字） |
| 常规模型调用次数 | 10–25+ 次（含 5 审查器多轮往返） | **固定 6 次**（1 定盘 + 4 撰稿 + 1 总编统稿） |
| 端到端墙钟耗时（HTTP 流式） | 2–8 分钟（长尾易触顶失败） | **约 20–40 秒**（硬上限保留 600 秒） |
| 单题材局部故障影响 | 核心栏耗尽整期流产；边缘栏混塞机械模板句 | **头版过关即出刊**；缺席单章独立展示纯数据时段页并支持补印 |
| 无 AI 期次呈现 | `createFoundation` 拼接伪社论短文 | **干净的 `data-only` 纯数据态**（图表常亮 + 结构化时段卡 + 诚实状态） |

---

## 3. 公开读取与内容数据契约（Clean Cutover）

V3 切换时直接升级 [src/shared/journal-read.ts](../src/shared/journal-read.ts) 中的公开正文契约为 `journal-content-v2`。本机数据库中切版前遗留的 `journal-content-v1` 期次在读端自动视为旧版失效，优雅回退至 `data-only` 纯数据态并在下一有效档期触发 V3 生成。

### 3.1 核心正文 Schema（`PublicJournalContentSchema`）

以下为设计中的结构示意。精确运行时字段、枚举与不变量见[共享读取 schema](../src/shared/journal-read.ts)和[编辑正文 schema](../src/shared/journal-editorial.ts)。

```ts
export const FilmStockTypeSchema = z.enum(['彩色负片', '黑白负片', '彩色反转片']);
export const FilmSensitivitySchema = z.enum(['低感', '中感', '较高感']);

/** 老报纸左主栏：《今日总编手记》（正式 AI 期次必填） */
export const FrontPageDispatchSchema = z.strictObject({
  headline: z.string().min(8).max(42),
  paragraphs: z.array(z.string().min(20).max(280)).min(2).max(4),
  genreHighlights: z.strictObject({
    landscape: z.string().min(8).max(90),
    portrait: z.string().min(8).max(90),
    street: z.string().min(8).max(90),
  }),
  knowledgeKeys: z.array(z.string().min(1)).max(4),
});

/** 外拍手册单章专栏（风光 / 人像 / 街拍，支持单章独立就绪或 null 待补印） */
export const GenreColumnSectionSchema = z.strictObject({
  heading: z.string().min(3).max(22),
  paragraphs: z.array(z.string().min(20).max(360)).min(1).max(3),
});

export const GenreFilmCardSchema = z.strictObject({
  type: FilmStockTypeSchema,
  sensitivity: FilmSensitivitySchema,
  note: z.string().min(12).max(180),
});

export const GenreColumnSchema = z.strictObject({
  lead: z.string().min(14).max(180),
  sections: z.array(GenreColumnSectionSchema).min(2).max(3),
  film: GenreFilmCardSchema,
  knowledgeKeys: z.array(z.string().min(1)).max(4),
});

export const JournalEditorialSchema = z.strictObject({
  frontPage: FrontPageDispatchSchema,
  chapters: z.strictObject({
    landscape: GenreColumnSchema.nullable(),
    portrait: GenreColumnSchema.nullable(),
    street: GenreColumnSchema.nullable(),
  }),
  pendingGenres: z.array(GenreSchema),
}).superRefine((ed, ctx) => {
  for (const genre of ['landscape', 'portrait', 'street'] as const) {
    const isNull = ed.chapters[genre] === null;
    const isPending = ed.pendingGenres.includes(genre);
    if (isNull !== isPending) {
      ctx.addIssue({ code: 'custom', message: `${genre} 章节空值状态必须与 pendingGenres 严格一致` });
    }
  }
});

export const PublicJournalContentSchema = z.strictObject({
  schemaVersion: z.literal('journal-content-v2'),
  mode: z.enum(['ai', 'data-only']),
  target: SourceTargetSchema,
  asOf: InstantSchema,
  evidenceId: z.string().min(1),
  fusion: PublicFusionSchema, // 仅保留确定性评分、融合后分值与确定性事实依据，不含 AI 碎理由
  editorial: JournalEditorialSchema.nullable(), // mode === 'ai' 时非空；mode === 'data-only' 时为 null
  lightSequence: PhotographyAnalysisSchema.shape.components,
  genres: z.array(z.strictObject({
    genre: GenreSchema,
    state: PhotographyAnalysisSchema.shape.genres.shape.landscape,
    goals: z.array(z.strictObject({
      goal: EvidenceOpportunitySchema.shape.goal,
      opportunities: z.array(EvidenceOpportunitySchema),
      windowIds: z.array(z.string().min(1)),
    })),
  })).length(3),
  timeline: z.strictObject({
    windows: z.array(EvidenceWindowSchema),
    mainWindowIds: z.array(z.string().min(1)),
    waitingWindowIds: z.array(z.string().min(1)),
    recordWindowIds: z.array(z.string().min(1)),
  }),
  sunset: z.strictObject({
    state: PhysicalSunsetSchema.shape.state,
    overall: PhysicalSunsetSchema.shape.overall,
    peak: PhysicalSunsetSchema.shape.peak,
    evaluationRanges: z.array(TimeRangeSchema),
    windows: z.array(SunsetWindowSchema),
    selection: PhysicalSunsetSchema.shape.selection,
    fusedPhysicalLevel: z.number().nullable(),
  }),
  risks: z.array(RiskNoteSchema),
  unknowns: z.array(z.string().min(1)),
  sources: z.array(PublicSourceAttributionSchema),
  knowledge: z.array(PublicKnowledgeEntrySchema),
  knowledgeCoverage: z.enum(['available', 'empty', 'unavailable']),
}).superRefine((content, ctx) => {
  if ((content.mode === 'ai') !== (content.editorial !== null)) {
    ctx.addIssue({ code: 'custom', message: 'mode 与 editorial 空值状态必须一致' });
  }
});
```

- **`SharedJournalReadSchema.status` 语义对齐**：将原 `'foundation'` 重命名为语义准确的 `'data-only'`（`status: z.enum(['published', 'preparing', 'data-only', 'updating', 'storage-unavailable'])`），彻底告别“把确定性规则模板包装成基础版社论”的历史包袱。

---

## 4. 前置封闭真值卡、生成协议与单次统稿细则

### 4.1 前置封闭真值卡（`buildTruthPacket`）

纯函数 `buildTruthPacket(models, knowledge)` 在任何模型调用前完成以下确定性认识论裁剪：

1. **光线未知时段去诱导化**：当某时段 `directDiffuse.value === null` 或 `contrast.value === null` 时，**不在简报中输出「黄金时段」「蓝调」等强烈暗示光质软硬的修辞词**，而是直接编译为正向表达约束，例如：`16:15–17:05 日落前低太阳高度时段｜云层与散射缺测，光线软硬与反差未知；大气通透；仅允许围绕远景清晰度、天际轮廓或室内窗边构图展开，禁止描写柔光、硬光、金光或暖调漫射`。
   晨晚黄金和蓝调的天文起止均保留。光质与反差均已知的时段可使用摄影名称。整段含缺测时用太阳高度描述天文区间，已知子段仍可标出黄金或蓝调。
2. **窗口分级隔离**：仅将合格且未结束的非短时窗口编为可推荐候选键 `W1..Wn`；已结束（`past`）、短时（`short`）、阻断（`blocked`）或资格未知（`unknown`）的细碎子段按状态预聚合为单行边界说明（如 `不可作为主推的时段汇总：已结束 4 段（06:10–09:00）；强阵风阻断 1 段（13:00–15:00）`），不在写作上下文中铺陈诱发误推的细碎列表。
3. **风险口径预判定**：明确区分「户外阻断风险（停止一切对应时段户外推荐，改给室内/有遮蔽场所拍法）」与「空气质量提醒（保留原合格窗口，仅提示控制户外停留时长）」。
4. **降水与地面状态预框定**：若存在降水预报，直接标注为 `预报降水（未观测到实况积水，倒影拍法须写为“若路面湿润/见雨后反光”的条件动作）`。

### 4.2 阶段 1：纯结构总编定盘（`DirectorDecisionWire`）

```ts
export const DirectorDecisionWireSchema = z.strictObject({
  internalAngle: z.string().min(10).max(160), // 仅供阶段 2/3 内部对齐的全刊立意锚点，不直接裸露给前台
  goals: z.array(z.strictObject({
    goal: PhotographyGoalSchema,              // 仅覆盖存在 W 候选的活跃目标
    physicalLevel: z.number().min(1).max(5).nullable(),
    imageLevel: z.number().min(1).max(5),
  })),
  preferredWindowIds: z.array(z.string()),    // W1..Wn 偏好排序
  sunsetPhysicalLevel: z.number().min(1).max(5).nullable(), // 晚霞整体未知时强制为 null
});
```

- 程序校验活跃目标覆盖与 `W` 键范围后，调用现有 `fuseJournalAnalysis(models.photography, models.sunset, compiledAnalysis, fusionParameters, 'legacy')`——注意此处传入 `'legacy'`（或纯确定性依据模式），使公开 `fusion` 中的所有窗口和机会说明全部来自干净的确定性气象/模型事实，**彻底消除公开数据表里夹杂 AI 碎理由**。
- 定盘阶段若出现格式或范围错误，最多执行 2 次结构修正；耗尽则本轮失败。

### 4.3 阶段 2：4 篇专栏并行撰稿与纯代码硬校验

- **共享稳定前缀（`StablePrefixV3`）**：四位作者共用纸质摄影日刊的 System 与当期编辑简报。简报将导演诊断卡中的候选、评分、天气差异与风险转成拍摄时段、题材、条件与行动；降水建议只在有相应预报时加入。总编使用同一简报和独立的审校 System，仅在事实、风险资格或跨篇钟点冲突处局部改句。
- **HTTP 预热并发**：沿用 V2 验证有效的 `warmOverview` 机制——先发 `front-page` 预热共享前缀缓存（收到首个流事件或满 3 秒即并发释放 3 篇题材专栏）。
- **单篇字数与文体指引**：
  - `front-page`：标题约 10–30 字；正文 2–3 段合计约 300–400 字，自然串联全天光线走势、今日最值得把握的主推时段与取舍、以及傍晚晚霞观察；`genreHighlights` 为三题材各写一句 20–40 字的点题导览。
  - `chapter:{landscape,portrait,street}`：`lead` 约 50–120 字，分别从空间层次、人物受光与街头动态切入；`sections` 按当日实际机会自由拟定 2–3 个贴切小标题（如「清晨江雾里的远近层次」「午后转阴后的街角慢门」「雨势渐密时的廊下备选」），全章合计约 500–650 字（控制在 1–2 个手册物理对开内舒展排完）；`film` 选定与今日光线匹配的通用胶片类型、感光度及一段色彩/颗粒/宽容度运用说明。
- **纯代码零误杀硬校验（`validateUnitHard`）**：
  - 严格禁止任何中文语义正则猜句意！
  - 仅校验：① Zod 严格结构与段落/总字数上下限；② `unsafeProse`（无 HTML、外链、控制字符、提示注入，且正文中不残留内部索引号 `W1`/`K_`）；③ `film.type` 与 `film.sensitivity` 枚举合法；④ `knowledgeKeys` 无重复且严格属于该单元授权范围。
  - 头版自然段合计允许 180–560 字，题材章的导言、各节正文和胶片说明合计允许 320–950 字，均含端点。各字段仍遵守 §3.1 的结构与长度约束。
  - 单篇硬校验不通过时，仅对该篇做最多 2 次定向硬规修复。

### 4.4 阶段 3：单次总编统稿直改（`ChiefEditorPass`）

将阶段 2 所有已通过硬校验的文稿（必须包含 `frontPage` 及 0–3 篇已过硬校验的 `chapters`）一次性送入总编统稿节点：

```ts
export const ChiefEditorResponseSchema = z.strictObject({
  status: z.enum(['pass', 'revised']),
  notes: z.array(z.string().max(240)).max(6).default([]), // 仅作内部私有诊断记录，不公开
  revisedFrontPage: FrontPageDispatchSchema.optional(),
  revisedChapters: z.strictObject({
    landscape: GenreColumnSchema.optional(),
    portrait: GenreColumnSchema.optional(),
    street: GenreColumnSchema.optional(),
  }).optional(),
});
```

- **总编审校准则（仅针对 3 类客观硬伤动手修改，绝不为纯文风偏好改稿）**：
  1. **事实与未知越界**：把 `TruthPacket` 标为未知的光线写成已知柔光/硬光/金光，把降水预报写成已发生积水，或写反核心气象数值/日落方位。
  2. **风险与状态冲突**：在户外阻断时段仍鼓励外出拍摄，或把已结束/阻断时段当成推荐出发目标。
  3. **跨篇口径打架**：头版 `genreHighlights` 或导读主推时段与对应题材专栏的说法自相矛盾。
- **收敛闭环（严格有界 `O(1)`）**：
  - 若 `status === 'pass'`：所有送审单元立即进入 `VERIFIED`。
  - 若 `status === 'revised'`：未出现在 `revised*` 中的单元直接进入 `VERIFIED`；被总编改写的单元执行 `validateUnitHard` 纯代码硬校验——通过即进入 `VERIFIED`；若总编输出偶发违反硬约束（如格式错误、超字数或越权知识键），最多对该单元执行 **1 次** 硬规收敛修复。若修复后仍未通过：为 `frontPage` 则本轮生成失败触发技术/任务重试；为某题材章则保留其余合格单元出刊，仅将该章置为 `null` 并列入 `pendingGenres`。

---

## 5. 桌面视觉与版面重构规格（`1440×900` 桌面基线）

后续信箱投递、换地点和移动端适配以[当前视觉与交互基线](DESIGN_REFERENCE.md)及[移动端设计](MOBILE_DESIGN.md)为准。

延续暖白旧纸、宋体标题与报刊正文、暖灰分栏细线、深蓝压纹手册封皮及既有折报入袋、表盘联动、实体纸叶翻页动效，彻底重排报纸版心、手册内页与详情抽屉职责：

### 5.1 老报纸头版：通栏三轨时间轴 + 下部不对称双栏（左文右图）

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ [拍摄地点]                      逐 光 日 刊                     [今日日落] │
│ 2026-11-26 · 晨刊               THE HIKARI DAILY     内容生成 · 天气检查 │
├──────────────────────────────────────────────────────────────────────────┤
│  ## 通栏大标题（headline，一句凝练今日摄影主看点；data-only 时为客观气象题头）│
│  [⚠ 天气风险横幅（仅在存在风险条目时渲染）]                                │
├──────────────────────────────────────────────────────────────────────────┤
│  [一天的天气与拍摄时段 · 通栏三轨时间轴（光线轨 / 天色降水轨 / 题材机会轨）] │
│  [接下来可拍 · 窗口卡]  [值得等待 · 窗口卡]   （双空时合并单行状态条）       │
├───────────────────────────────────────────┬──────────────────────────────┤
│  左主栏（约 60% 宽 · 纯叙事阅读区）         │ 右图谱栏（约 40% 宽 · 纯图形区）│
│  ### 今日总编手记                          │ ### 光线与气象速览            │
│  ¶ 自然段 1（全天光线格局与演变）           │ [紧凑「时段｜光质｜反差」小表] │
│  ¶ 自然段 2（主推窗口取舍与现场应对）       │ [报刊式「当前天气格」]         │
│  ¶ 自然段 3（傍晚晚霞与收工/备选观察）      │ [光线变化与辐射图表 ↗]        │
│  ─────────────────────────────────────── │ ──────────────────────────── │
│  ### 外拍手册导览（点击翻开手册对应章）      │ ### 晚霞罗盘与指标            │
│  · [风光｜状态签] 一句话点题摘要       →   │ [晚霞等级语义状态签]           │
│  · [人像｜状态签] 一句话点题摘要       →   │ [SVG 晚霞方位罗盘 + 峰值仰角]  │
│  · [街拍｜状态签] 一句话点题摘要       →   │ [晚霞热力图与模型依据 ↗]      │
├───────────────────────────────────────────┴──────────────────────────────┤
│  [数据与出处 ↗]                             具体缺失与多源分歧摘要（如有） │
└──────────────────────────────────────────────────────────────────────────┘
```

- **`data-only` 无 AI 态（凌晨 `00:00–07:59` / 新地点首访 `preparing` / 站点模型停用）**：
  - 绝不拼凑伪社论句子！通栏大标题显示客观地点与档期气象状态（如「上海今日气象与拍摄时段速览」）；
  - 左主栏展示干净版式化的**「今日候选拍摄时段总览卡」**（按题材列出确定性合格窗口或无窗口客观原因）+ **诚实编辑部状态框**（如凌晨写「晨刊总编手记将于 08:00 发布；上方时间轴与右侧气象图谱已同步今日预报」，准备中写「本期总编手记与外拍专栏正在撰稿中，图表与时段数据可先行查阅」）。

### 5.2 外拍手册：杂志专栏流式跨页 + 真实胶片装填尾栏

- **每章开篇视觉区（首对开左页顶部）**：
  - 题材标题（风光 / 人像 / 街拍）+ 语义状态签（可拍墨绿 / 短时暖赭 / 今日已结束暖灰 / 天气风险阻断暗红）；
  - **纯数据候选时段速览条**（点击任意时段胶囊打开该窗口纯数据详情抽屉；无活跃窗口时简洁写明客观状态）；
  - **章首导言（`lead`）** + **题材受光示意图（`diagramHtml`）**。
- **随天立题的自然小节流（`sections`，2–3 节）**：
  - 使用 `<h3>` 排印模型结合当日条件拟定的自然小标题与连贯段落，经升级后的 `paginateJournalHandbook` 沿句子边界自动跨页排印（通常 1–2 个对开舒展读完，页内零滚动、零截句）。
- **结构化「胶片装填」尾栏（`film`）**：
  - 直接将 `film.type` 与 `film.sensitivity` 传入 `filmIllustrationHtml`，渲染匹配的经典胶片罐插画（彻底移除旧版 `示例 ·` 占位字样），旁排类型/感光度印记与 `film.note` 色彩明暗说明；
  - 章节末页底部放置唯一入口按钮「查看本题材气象依据与参考知识 ↗」，打开纯数据与知识署名抽屉。
- **单章缺席或 `data-only` 态**：
  - 若处于 `data-only` 态，或某题材章位于 `pendingGenres`（`chapters[genre] === null`），该章在手册对开中左页展示题材标题、状态签、受光示意图与结构化候选时段表，右页展示诚实印刷体提示框（「本篇外拍专栏正在补印中，左侧已列出今日可用时段与受光关系」或凌晨/无模型状态说明）及「查看本题材气象依据 ↗」入口，**绝不混塞确定性模板段落**。

### 5.3 详情抽屉：回归 100% 纯数据图表与出处溯源

继续沿用阶段 05 已验收的 `.detail-shell`（左粘性目录 `.detail-toc` + 右滚动区 `.detail-main`），彻底移除所有 `copy.full` 第二套长文：

1. **光线与辐射详情（`overview`）**：全天光线阶段表 → SVG 短波辐射与低云量双走势图 → 天文时刻表 → 去重后的光线推断依据与方法说明 → 技术记录。
2. **全天拍摄时段（`timeline`）与单窗口详情（`window-*`）**：后端领域层按「目标（`goal`）+ 资格（`qualification`）+ 归一化阻断类别 + 目标直接相关状态（如远景看大气通透度、直射/柔光类看受光类型、雨中反光区分昼/暮、蓝调看蓝调阶段）」合并连续窗口，并在完整合并窗口上判定短时机会（`short`），同窗口内的光线阶段/等级波动与非阻断风险时段（如 AQI 区间）保留为窗口内部结构化明细（`segments` / `riskIntervals`）。前端所有推荐窗口出口（报刊泳道图方案 A、全天拍摄时段、外拍手册导览、手册页眉候选条及题材依据页）统一消费同一套时段单元并严格 1:1 对应；泳道图仅在同题材存在并行不同目标时清晰分行并在宽块及提示中标明目标。详情抽屉采用吸顶「题材 × 光影时段」双筛选控制条（朱红底线题材标签 `全部 / 风光 / 人像 / 街拍` + 依当日日出后 2 小时与日落前 2 小时动态划界的紧凑光影时段切换 `全天 / 晨光 / 日间 / 暮光` 并展示当日时钟边界，按时间交叠筛选；无重复泳道图）；主体保留「进行中与未开始 / 今日已结束（默认折叠，全结束时自动展开）」两组，组内按题材分节、将同题材同机会同取舍原因的多个时段聚合为一行并列可点击时间胶囊（进行中/未开始状态体现在胶囊上，已结束组去除重复的「状态」整列，仅保留风险阻断/短时等特殊状态签）→ 点击任一泳道块或时间胶囊进入同一份纯数据详情（呈现窗口内风险区间与折叠变化明细），返回与跨期刷新均恢复双筛选状态。
3. **题材气象依据与参考知识（`advice-{genre}`）**：本题材候选与已过时段表 → 各拍摄目标（`goal`）的确定性等级与气象/光线依据 → 本章专栏引用的 CC BY 4.0 摄影知识原文卡片与统一署名（若头版引用了知识，在 `sources` 与对应详情同样可查）→ 折叠技术记录。
4. **晚霞数据与模型依据（`sunset`）**：4 格关键指标卡 + SVG 方位罗盘与仰角标尺 → 等待时段状态 → 时间 × 方位热力矩阵（全未知时合并单横幅）→ 确定性物理依据与技术记录。
5. **数据与出处（`sources`）**：期次与时间（`晨刊（08:00） · 第 N 期` / `天气与摄影数据版`）→ 气象源状态与 24 小时横向矩阵入口 → 缺失与多源分歧白话汇总 → 本期引用摄影知识总表 → 原生序列技术记录。

### 5.4 无脚本回退

正式首页的 `<noscript>` 输出新版头版手记（或纯数据摘要）、三篇完整题材专栏、结构化时段表与数据出处。

---

## 6. 存储、调度、单章补印与旧代码清理清单

### 6.1 Checkpoint 与存储兼容

- 迁移 030 扩展由 029 建立的断点表，保留旧记录。`protocol_version` 写入 `'journal-pipeline-v3'`，`item_key` 采用清晰命名：`director`、`unit:front-page`、`unit:landscape`、`unit:portrait`、`unit:street`、`chief-editor`。
- 断点续跑不变量保持：进程中断重领同一运行记录时，已落库的 `director` 规划、已过硬校验的 `unit:*` 初稿与已完成的 `chief-editor` 结果零重复调用直接复用。
- **单章轻量补印**：当已发布期次的 `editorial.pendingGenres` 非空且仍在同一档期、同一天气证据与有效配置下时，后台通过迁移 031 建立的来源期次约束，基于已冻结的 `EditorialPlanV3` 仅针对一个缺失题材生成并通过单次审校后发布新修订期次，不重跑已就绪的头版与其他章节。

### 6.2 读端适用性（`src/server/journal/reader/applicability.ts`）

- 维持每日两刊（`08:00` 晨刊 / `14:00` 午刊）及同档期内纯确定性时间投影（不因 `time-projection-changed` 使期次失效）。
- 仅接受 `schemaVersion === 'journal-content-v2'` 的已发布期次；遇到历史 `journal-content-v1` 记录时返回 `applicable: false`（原因码 `'legacy-content-schema'`），读端立即提供最新 `data-only` 视图并在当前活跃档期排入 V3 生成任务。

### 6.3 旧生成协议退役记录

V3 切换覆盖的旧实现：
- `src/server/journal/generation/v2/` 全部旧 31 栏编排与多轮互审模块（由 `src/server/journal/generation/v3/` 替代）；
- `src/content/journal/index.ts` 中的 `createFoundation`、`legacyV24ManualCopies`、`renderJournalCopy`、`journalShortContext`、`sectionPlan`、`allCopies`、`applyEditorial`；
- `src/server/journal/reader/applicability.ts` 中针对 `journal-v2.4 / v2.5 / v2.6` 历史提示词版本与旧 `AIAnalysisV1/V2` 碎理由的兼容桥接；
- `scripts/journal-v2-sample.ts`（替换为轻量验证脚本 `scripts/journal-v3-sample.ts`）。
