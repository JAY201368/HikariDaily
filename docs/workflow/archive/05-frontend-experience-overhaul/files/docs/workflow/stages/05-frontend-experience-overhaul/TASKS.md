# 阶段 05 任务卡 · 前端信息架构、图形化呈现与阅读体验重构

依赖顺序：`T01 → T02 → T03 → T04`。主代理维护共享流程文档、逐卡独立验证、审阅桌面视觉截图并提交局部检查点；工作者按单卡派发范围在 `codex-bridge` 上独立实施与自测。

### [x] T01 — 清理机器语言、消除冗余倾倒与统一绝对时间及文案词表

**Dependencies:** None
**Worker:** codex (`gpt-6.2-sol`, `high`)
**Routing rationale:** 先建立干净的数据翻译/去重格式化层、统一跨出口摄影词表与绝对时间契约，大幅消除弹层 33k px 冗余与前后自相矛盾，为后续三栏排版与左目录右正文阅读层奠定干净数据基础。
**Requirements:** [R01](REQUIREMENTS.md)、[R05](REQUIREMENTS.md)。
**Scope:** `src/components/prototype-frontend/journal-format.ts`（新增）、`src/components/prototype-frontend/journal-view.ts`、`src/content/journal/index.ts`、`src/content/interpret/{levels.ts,devices.ts}`、`src/server/journal/generation/v2/{analysis.ts,brief.ts,prompts.ts}`，以及受影响单测 `tests/unit/{journal-presentation,journal-generation,journal-v2-analysis,journal-v2-engine,prototype-adapter,interpret*,workspace-advice-disclaimer}.test.ts` 与 `tests/e2e/interpretation-v10.spec.ts`（如涉及断言文案同步）。
**Behavior:**
1. 新增纯前端格式化/翻译模块 `src/components/prototype-frontend/journal-format.ts`：
   - 机器诊断码与底层技术说明翻译表（`COVERAGE_INCOMPLETE` → “部分时段预报覆盖不完整”，`受光云位置超出高度场空间支持` → “远方云层位置超出高空预报覆盖范围”，`气溶胶光路超出其真实网格支持` → “部分光路超出气溶胶网格覆盖”，`部分光路超出真实空间采样支持` → “部分光路超出真实空间采样范围”等，未知代码保留原文并归入技术记录）。
   - 面向读者的文本清洗辅助：剥离正文开头机械标签前缀（如兼容既有已发布稿件开头的 `天气预报：`、`天文计算：`、`摄影推断：` 块级前缀可在展示层整理为自然段落，同时保留结构化来源标识），并把原始 `physicalScore`/`imageScore` 与模型版本号、文献 `R1–R5`、JSON `<pre>` 隔离到“技术记录”结构中，不混入面向读者的主正文。
   - 事实与依据去重/归并器（`deduplicateReasons` / `mergeWindowFacts`）：相同理由与近似说明按内容去重并合并适用时段列表（如 `适用时段：06:22–08:00、11:00–12:00`），避免同一句子在详情页重复十几次。
   - 资格显示规则：仅在 `qualification === 'blocked'`（显示具体天气风险阻断）或 `qualification === 'unknown'`（显示气象风险资料不足）时输出提示；`qualification === 'eligible'` 不再渲染“天气条件可用”。
   - 语义状态映射器：为题材与时段区分 `available`（有可拍时段）、`short-only`（仅有短时机会）、`ended`（当所有非阻断机会均已过去，显示“今日已结束”而非刺眼的红字“暂无可推荐机会”）、`no-opportunity`（暂无可推荐机会）、`blocked`（天气风险阻断）、`unknown`（判断资料不足），并给出语义 tone（`good` / `warn` / `muted` / `risk`），严格保留红色仅用于真实天气风险。
2. 更新 `src/components/prototype-frontend/journal-view.ts`：
   - 移除 `copyHtml` 中盲目调用 `renderJournalCopy` 与重复渲染 `<details><summary>纸面短段</summary>` 的做法；改为直接渲染精炼的 `copy.short`（报纸与手册）和 `copy.full`（详情主体），彻底消除正文末尾拼接的“当前无符合资格的主推窗口。当天记录16段。”及重复 9 遍的 `factIds` 倾倒。
   - 详情页中将去重合并后的判断依据、窗口取舍、技术版本/参数/JSON 整理为默认折叠区，显著缩短详情滚动高度。
   - 将“阅读投影”改名为“当前阅读时间”。
   - 保持 `renderJournalCopy` 函数导出与既有后端/审计测试契约完全兼容（不破坏 `checkJournal` 与 `factEnvelope`）。
3. 更新绝对时间与简明短段写作指引（`src/server/journal/generation/v2/{analysis.ts,brief.ts,prompts.ts}` 与 `src/content/journal/index.ts` 的 `createFoundation`）：
   - 在 `editorialSystem`、`duties`、`buildAnalysisPrompt` 与 `buildEditorialPrompt` 中明确要求：**严禁在正文中使用“现在 HH:MM”“正在进行”“刚刚过去”等相对时刻措辞，一律使用绝对时间段（如 `15:00–16:47`）**；压缩报纸三栏短段篇幅（头条 15–35 字、导语 60–110 字、今日光线与三题材短段各控制在 2–3 句精练报刊正文）；禁止在正文里堆砌 `550纳米整柱AOD`、“通透分项”、“直漫混合”等机读术语或机械“天气预报：…天文计算：…摄影推断：…”前缀，改用自然摄影师中文。
   - 清理 `createFoundation` 确定性模板文案（严守零防御性免责红线、绝对时间、去机器腔），并确保不影响已存储期次的 `factEnvelope` 校验（注意 `factEnvelope` 会清空 `short/full/factIds/knowledgeKeys`，但 `FALLBACK_READY` 离线校验会比对 `createFoundation` 模板，需确认所有 V2 引擎测试全通）。
4. 统一光线与通透度跨出口词表（`src/content/interpret/{levels.ts,devices.ts}` 与 `journal-format.ts`）：
   - 明确区分两个维度：**水平能见度（`visibility`）** 在 `levels.ts` 改为“远景极清 / 远景清楚 / 远处发灰 / 朦胧 / 有雾 / 很难看远”（不再笼统叫“很通透”以免与 AOD 空气通透感打架），**大气通透感（`transparency`）** 在日刊中译为“空气通透 / 略有雾感 / 空气偏浑浊”。
   - 统一日刊光线分项的白话译名（`direct` → `直射阳光`、`diffuse` → `云层柔光`、`mixed` → `云隙混合光`、`twilight` → `晨昏暮光`），与 `interpret/levels.ts` 保持语义一致（不引入 `BANNED` 词如 `漫射`、`窗口` 到旧解释层出口）。
   - 同步更新受影响的 `tests/unit/interpret*.test.ts`、`tests/unit/prototype-adapter.test.ts`、`tests/unit/journal-presentation.test.ts` 等测试（不放宽任何 `BANNED` 或零防御性免责断言）。
**Boundaries:** 本卡不改动全局 CSS 大布局（留给 T02/T03/T04）、不修改 `src/domain/photography/`、不修改 `prototype/`、不改数据库结构、不改动 `TASKS.md`/`PROGRESS.md`/`ACCEPTANCE.md`。
**Acceptance:**
- A1. `journal-view.ts` 输出中彻底消失“纸面短段”`<details>`、“当前无符合资格的主推窗口。当天记录N段。”拼接句、“未知 · 天气条件可用”、主阅读流中的裸 `COVERAGE_INCOMPLETE` / `物理分项3.00`；风光详情等长弹层不再重复倾倒同一批 `factIds`；“阅读投影”更新为“当前阅读时间”。
- A2. V2 生成提示词与 `createFoundation` 明确禁止相对时间措辞并采用绝对时间段、精练三栏短段与自然摄影词表；能见度与空气通透感在 `interpret` 与 `journal` 出口间语义统一、无“很通透 vs 偏浑浊”矛盾。
- A3. 全部受影响单测（含 `journal-*`、`interpret*`、`prototype-adapter`、`workspace-advice-disclaimer`）、`pnpm typecheck`、变更文件 ESLint（`--max-warnings=0`）与 `git diff --check` 全通，且静态文案零防御性免责声明。
**Verification:** L2/L3。运行 `vitest` 受影响单测、`pnpm typecheck`、ESLint 与 `git diff --check`。
**Evidence:** [T01-E1](ACCEPTANCE.md#t01-e1--清理机器语言消除冗余倾倒与绝对时间词表统一验收)。主代理逐行复核提交 `95b7f32`（24 份文件）并确认受保护边界零越界、静态文案零防御性免责、`v2.4` 存量期次读端与回退兼容完好；独立运行 21 份单测 1268/1268 通过（1 项需数据库的缓存测试由工作者在隔离 PG 补验 2/2 通过）、`pnpm typecheck`、ESLint（0 warning）与 `git diff --check` 全通。

### [x] T02 — 报纸首页三栏重排、三轨跨栏时间轴与图形化组件

**Dependencies:** T01
**Worker:** codex (`gpt-6.2-sol`, `high`)
**Routing rationale:** 落实用户确认的“保留三栏、压缩正文”与首页全面图形化重构（三轨时间轴、今日光线小表与天气格、晚霞罗盘图、状态签语义配色与表盘联动），直接解决首页顺次堆积、三栏失衡和视觉噪声问题。
**Requirements:** [R02](REQUIREMENTS.md)、[R05](REQUIREMENTS.md)。
**Scope:** `src/components/prototype-frontend/journal-graphics.ts`（新增）、`src/components/prototype-frontend/{journal-view.ts,adapter.ts,runtime.ts}`、`src/app/globals.css`、`tests/unit/journal-presentation.test.ts`、`tests/e2e/interpretation-v10.spec.ts`。
**Behavior:**
1. 新增纯 SVG/HTML 图形模块 `src/components/prototype-frontend/journal-graphics.ts`，负责：
   - **三轨跨栏时间轴**：
     - 第 1 轨（光线轨）：按 24 小时比例渲染清晨蓝调、清晨黄金、傍晚黄金、傍晚蓝调起止色段，并在对应坐标上方/下方附清晰起止时刻标注（取代原散乱 `justify-between` 文本行），支持悬停与无障碍标签。
     - 第 2 轨（天色与降水轨）：沿用 24 小时天色/降水纹理与“现在 HH:MM”垂直指针，新增表盘选中小时联动游标（样式与“现在”指针清晰区分），并在轨下补全清晰图例（黄金时刻、蓝调时刻、降水、天气风险、现在、已选小时）。
     - 第 3 轨（拍摄机会轨）：按题材色区分（风光墨绿 `#3d6347`、人像暖赭 `#9b5c2e`、街拍靛蓝 `#3b5575`），按真实时间跨度渲染每个拍摄窗口的区间按钮（`<button data-detail="window-..." data-window-id="...">`）：进行中实心加粗、未开始描边白底、已结束淡化半透；保留原有点击进入窗口详情、键盘焦点与刷新恢复行为。
   - **晚霞方位 SVG 罗盘图**：在暖纸色盘面上绘制 N/E/S/W 刻度、日落方向参考线（来自 `solar.sunset` 对应太阳方位）、局部峰值方位扇区与仰角小标尺（当无峰值时仅显示日落方位与“局部峰值未知”说明），让方位一目了然，移除首页“方位从正北起顺时针计算。”冗余注释。
2. 重构报纸首页三栏（`journalNewspaperHtml` + `globals.css`）：
   - **“接下来可拍 / 值得等待”区域**：当两组均为空时，合并为单行精练状态横幅（如所有窗口已结束则显示“今日自然光拍摄时段已结束，下一段参考明早 06:22 清晨蓝调”或具体风险说明，右侧保留「全部时段与当天记录」入口）；任一组有内容时保持清晰双栏卡片。
   - **左栏「今日光线」**：保留 1–2 句光线主线短评 + 纵向紧凑**「时段｜光质｜反差」小表**（合并夜间为单行，白天与晨昏逐段清晰列出，彻底消除分号长串）+ 报刊风格**「当前天气格」**（大号温度与天色主读数 + 风力、远景、空气三项带标签格）+ 底部统一入口按钮。
   - **中栏「拍摄提案」**：保留风光/人像/街拍三栏内条目，控制视觉密度与三栏高度平衡；标题为干净宋体按钮（去掉标题上的 `↗` 噪声，保持清晰 hover/focus 反馈），右侧为语义配色印记状态签（可拍墨绿、短时暖赭、今日已结束暖灰、天气风险阻断暗红）；正文干净无拼接句；底部保留统一风格的「翻开外拍手册 →」。
   - **右栏「晚霞观察」**：去掉巨大黑体“未知”，改用语义状态签（`资料不足` 暖灰 / `4 / 5 · 较高` 暖红金）+ 一句话结论 + SVG 晚霞罗盘图 + 紧凑关键信息行（评价时段、局部峰值时间与方向/仰角）+ 底部入口按钮。
   - **按钮与链接视觉分层**：区分栏目内标题链接、窗口块与栏目底部统一的印刷风格入口按钮（弱化满屏刺眼红下划线密度）。
   - **页脚缺失说明具体化**：根据 `body.unknowns` / `body.sources` / `briefing` 提取 1–2 项具体缺失/分歧摘要（如“总云量多源分歧；辐射未配对”），无缺失时保持干净留白。
3. **表盘与时间轴联动（`runtime.ts`）**：`renderReadings()` 同步更新首页时间轴上的选时游标位置与 `aria-label`（仅在报纸时间轴存在时更新，兼容折报前后与静态模式）。
4. 保持桌面报纸两次折叠入袋动效（`buildFolds`/`measurePaperStart`/`widePaperFlow`）与无脚本阅读完好。
**Boundaries:** 不改详情阅读层壳层（留给 T03）、不改 24 小时明细表和手册内部排版（留给 T04）、不触碰 `prototype/` 与移动端样式。
**Acceptance:**
- A1. 首页保持三栏结构且视觉高度协调，时间轴完整呈现三轨（光线+起止标注、天色+图例、按题材着色的可点击机会块），“接下来可拍/值得等待”双空时合并单行；拨动表盘同步移动选时游标。
- A2. 左栏出现结构化光线小表与天气格、中栏状态签按语义分级（红仅留给风险）、右栏展示 SVG 晚霞罗盘图与语义状态签、页脚呈现具体缺失摘要；折报入袋动效与键盘导航零回归。
- A3. 受影响单测、Playwright 桌面 E2E（`--project=wide`）、`pnpm typecheck`、ESLint（0 warning）、`git diff --check` 及 `1440×900` 桌面实景截图（有推荐态 + 日落后空态）通过主代理核验。
**Verification:** L2/L3（含桌面截图）。
**Evidence:** [T02-E1](ACCEPTANCE.md#t02-e1--三轨跨栏时间轴平衡三栏报纸与晚霞罗盘图验收)。主代理复核 8 份源码/测试文件并目视审阅 4 张 `1440×900` 实景图，修正了晨昏双标引线交叉微瑕并二次截图复验通过；独立运行 13 份单测 343/343 通过、Playwright `--project=wide` 19/19 通过（1 项无外部快照跳过）、`pnpm typecheck`、ESLint（0 warning）与 `git diff --check` 全通，静态文案零防御性免责声明。

### [x] T03 — 左目录右正文详情阅读层、晚霞热力矩阵、时段表与出处重构

**Dependencies:** T02
**Worker:** codex (`gpt-6.2-sol`, `high`)
**Routing rationale:** 落实用户确认的“左边目录、右边正文”详情阅读层壳层，并一次性重构全部 6 类分析/出处详情页面（晚霞、全天时段、单个窗口、光线概览、三题材建议、数据与出处），彻底终结单列长滚动与 25 行空 `<details>`。
**Requirements:** [R03](REQUIREMENTS.md)、[R05](REQUIREMENTS.md)。
**Scope:** `src/components/prototype-frontend/{journal-view.ts,journal-graphics.ts,sources-view.ts,adapter.ts,runtime.ts}`、`src/app/globals.css`、`tests/unit/{journal-presentation,sources-view,prototype-adapter}.test.ts`、`tests/e2e/{interpretation-v10,sources-detail}.spec.ts`。
**Behavior:**
1. **左目录 + 右正文双栏详情阅读层壳层（`journal-view.ts` + `runtime.ts` + `globals.css`）**：
   - 为文章/分析/出处类详情统一包裹 `.detail-shell`（桌面 `dialog#detail:has(.detail-shell)` 宽度增至 `min(980px, calc(100vw - 32px))`，高度 `min(84svh, 820px)`，内部采用 `grid-template-columns: 196px minmax(0, 1fr)` 且左右独立承载：左侧 `.detail-toc` 粘性目录导航，右侧 `.detail-main` 独立滚动正文区，顶栏 `.dialog-top` 固定不滚走）。
   - `runtime.ts` 接入目录交互：点击目录项平滑滚动 `.detail-main` 到对应 `[data-detail-section]` 并设置焦点/高亮；监听 `.detail-main` 滚动实时更新目录 `aria-current="location"`；保留 `snapshot()`/`restore()` 对 `.detail-main` 滚动位置、`data-copy-id` 锚点及 `<details>` 展开状态的跨期次恢复；兼容既有 `#detail` 键盘焦点陷阱与关闭焦点回归。
   - 保持仪器详情（`.device-detail`）与 24 小时数据表（`.source-data`）的既有布局不被 `.detail-shell` 误伤。
2. **晚霞详情重构（`journalSunsetHtml` + `journal-graphics.ts`）**：
   - 目录：`结论概览`、`等待时段`、`方向与时间变化`、`判断依据`、`技术记录`。
   - 顶部呈现一句白话结论 + 4 格**关键指标卡**（评价时段、资料覆盖率、整体表现/持续时长、局部峰值时间与方位/仰角）+ **SVG 晚霞罗盘与仰角示意图**。
   - **方向与时间变化**：彻底移除 25 个 `<details>` 展开列表！新增**时间 × 方位热力矩阵**（横轴帧时刻、纵轴方位扇区，着色强度用暖金-晚霞红色阶，未知格用纸面斜线纹；鼠标悬停或键盘聚焦单格可读取该时刻与方位的具体覆盖率和强度）；当所有帧均为未知时，直接呈现清晰的紧凑状态横幅（说明具体时段范围及资料覆盖率与不足原因），绝不铺 25 行空折叠列表。
   - 依据与模型方法/版本/文献（R1–R5）/JSON 参数分别归入默认折叠的「判断依据」与「技术记录」。
3. **全天拍摄时段与窗口详情重构（`journalTimelineDetailHtml` + `journalWindowHtml`）**：
   - 全天时段目录：`时段概览`、`进行中与未开始`、`今日已结束`（如有）。
   - 顶部提供**题材筛选按钮组**（全部 / 风光 / 人像 / 街拍，`runtime.ts` 客户端纯 DOM 筛选）。
   - 将 24 条重复段落改为清晰**时段表**（时段｜题材·机会｜状态签｜一句话取舍理由｜查看详情按钮）；“今日已结束”分组默认折叠（并在标题标注段数），全部时段都已结束时自动展开以免主区域空白。
   - 单个窗口详情采用紧凑双栏目录或简洁分节卡片：核心动作与条件 → 天气与判断依据（去重）→ 天文时段 → 默认折叠的技术记录（预报粒度与证据标识）。
4. **光线概览与三题材建议详情重构（`journalLightHtml` + `journalAdviceHtml`）**：
   - 光线概览目录：`今日要点`、`全天光线变化`、`辐射与云层变化`、`天文时刻`、`方法与缺失`。将逐小时 24 段纯文本辐射改为 **SVG 辐射与低云迷你走势图 + 紧凑分段表**；6 条重复的物理近似说明去重后仅在「方法与缺失」展示一次。
   - 题材建议目录：`今日建议`、`拍摄时段`、`拍摄目标`、`外拍方法`（含时机/用光/取景/操作/胶片/备选 6 个子锚点，保留 `data-copy-id`）、`判断依据`（默认折叠、去重合并）、`参考知识`。
   - **知识引用规范化**：文末「参考知识」集中展示本次引用的摄影知识卡片与统一 CC BY 4.0 许可说明，去掉正文里反复夹杂的 `#/chunks/2 · 版本 1`。
5. **数据与出处重构（`sourcesHtml` + `journalSourcesHtml`）**：
   - 接入 `.detail-shell`（左目录：`期次与时间`、`来源状态`、`缺失与分歧`、`参考知识`、`技术记录`）。
   - 保持阶段 04 首行 `当前期次：晨刊（08:00） · 第 N 期`、`内容生成`、`天气检查`、`当前阅读时间`、来源状态表与 `#source-record` 子弹层、`查看逐小时数据与指标依据 ↗` 切换至 24 小时数据表；将原始诊断码与 `observer` JSON 收进默认折叠的「技术记录」；缺失与分歧翻译为白话并列出涉及栏目。
6. 无脚本 `<noscript>` 继续完整输出所有正文、时段、晚霞、来源与依据，不依赖脚本。
**Boundaries:** 不改 24 小时明细矩阵与外拍手册（留给 T04）、不改 `src/domain/photography/` 与 `prototype/`。
**Acceptance:**
- A1. 所有分析/出处类详情在 `1440×900` 桌面端呈现清晰的「左目录 + 右正文」双栏阅读层，点击目录与滚动联动正常，刷新期次后阅读位置、`data-copy-id` 锚点与来源表格下钻完整恢复。
- A2. 晚霞详情彻底消灭 25 行重复 `<details>`，正确渲染热力矩阵（有值态）与紧凑合并横幅（全未知态）；全天时段呈结构化筛选表；光线概览呈辐射走势图与去重近似说明；风光建议滚动高度大幅收敛、无重复倾倒。
- A3. 受影响单测、Playwright 桌面 E2E（含 `interpretation-v10` 与 `sources-detail`）、`pnpm typecheck`、ESLint（0 warning）、`git diff --check` 及 `1440×900` 桌面实景截图通过主代理核验。
**Verification:** L2/L3（含桌面截图）。
**Evidence:** [T03-E1](ACCEPTANCE.md#t03-e1--左目录右正文详情阅读层晚霞热力矩阵与结构化时段表验收)。主代理逐图审阅 `temp/stage05-t03-desktop/` 7 张 `1440×900` 实景图（晚霞未知单横幅、晚霞热力矩阵与读数条、全天时段筛选表与已结束折叠、光线阶段表与辐射/低云 SVG 双图、风光建议左目录含 6 项手册子锚点与文末集中知识引用、共享日刊数据与出处）并核查静态文案零防御性红线；独立运行 14 份单测 355/355 通过、Playwright `--project=wide` 23/23 通过（含 4 项新增 T03 用例）、`pnpm typecheck`、ESLint（0 warning）与 `git diff --check` 全通（旧 fixture `sources-detail.spec.ts` 依赖已下线页头刷新按钮，工作者已在接回旧入口的隔离副本中核验其两项全通）。

### [x] T04 — 24 小时横向时间轴矩阵、仪器/表盘精修、外拍手册排版恢复与全站视觉验收

**Dependencies:** T03
**Worker:** codex (`gpt-6.2-sol`, `high`)
**Routing rationale:** 收口背包段 24 小时明细、四件仪器说明、表盘摘要与外拍手册的图文排版，并在全站范围执行 `1440×900` 桌面视觉验收与完整构建回归。
**Requirements:** [R04](REQUIREMENTS.md)、[R05](REQUIREMENTS.md)。
**Scope:** `src/components/prototype-frontend/{adapter.ts,journal-view.ts,handbook-pagination.ts,runtime.ts}`、`src/content/interpret/{devices.ts,levels.ts}`、`src/app/globals.css`、`tests/unit/{prototype-adapter,journal-presentation,interpret*}.test.ts`、`tests/e2e/{handbook-overlay,peer-objects,interpretation-v10,home-advice}.spec.ts`。
**Behavior:**
1. **24 小时明细升级为横向时间轴矩阵（`hoursHtml` + `globals.css`）**：
   - 自动检测全天 24 小时取值恒定的维度（如空气等级全天一致或远景全天一致），提炼到表格上方的**全天一致摘要条**（如“全天一致：远景极清 · 空气对敏感人群不健康”），表格中不再 24 格重复折行浪费空间。
   - 主体改为**横向时间轴矩阵**：列为 `00`–`23` 整点（每列紧凑清晰、带时间点击按钮 `data-hour-detail="i"` 触发既有 `#hour-detail` 详述弹层），左侧粘性指标行头包含：`天色`、`气温`（附 24 小时 SVG 迷你折线走势）、`降水`、`风力`、`光线`（带色块标识）、以及非恒定的 `远景`/`空气` 行；当前小时与表盘选中小时高亮标出，支持横向滚动与键盘操作。
2. **仪器详情与表盘小时摘要精修（`devices.ts` + `adapter.ts` + `runtime.ts` + `globals.css`）**：
   - 太阳方位仪「这意味着什么」去掉对读数的机械复读（不再写“方位 254.7°，高度 -15.2°。”），改为按太阳高度阶段给出具体拍摄含义（如日落后说明自然光退去与人工光/夜景、低角度说明长投影与侧逆光、高角度说明硬顶光与阴影）。
   - 测光表/光线仪在天黑时段只说明夜景与人工光源，不再在底部堆砌柔光/硬光/忽明忽暗三条通用科普定义；白昼时段只保留与当前光线直接相关的简明说明。
   - 表盘下方 `.reading-index` 升级为轻量带标签的**小时摘要卡片**（呼应气象记录卡材质与暖灰细线），清晰分列天色/气温、光线、风况/远景与关键提醒，视觉重心仍居中对齐表盘中轴且保持桌面动态/减少动效一致。
3. **外拍手册图文恢复与版面平衡（`journalBookHtml` + `handbook-pagination.ts` + `globals.css`）**：
   - 在共享日刊版外拍手册（`journalBookHtml`）中恢复每个题材的**受光示意图（`diagramHtml`）**与**经典胶片插画卡（`filmIllustrationHtml` + `filmLabel`，取自同源 `briefing.advice[genre].film`）**。
   - 平衡左右两页内容排版：左页排 `时机`、`用光`、`取景`；右页排 `受光示意图`、`操作`、`胶片（配胶片罐插画）`、`备选`。`paginateJournalHandbook` 完整支持图示与胶片卡片的实体分页测量，长文本依然按完整句子续页、绝无页内滚动或截字。
   - 取消左右两页重复的 `完整XX建议与依据 ↗`，每个题材仅在末页页脚保留一处清晰的完整建议入口（同时保持超长续页后的 `data-detail` 定位与 E2E 断言一致）。
4. **全站桌面 `1440×900` 视觉回归与构建验收**：
   - 运行全部受影响单测、Playwright 桌面 E2E（`--project=wide`）、`pnpm typecheck`、ESLint（0 warning）、`pnpm build`（同版本 Next.js `16.4.2`）、`git diff --check`。
   - 产出全套 `1440×900` 桌面实景截图（存至 `temp/stage05-desktop/`，不提交进 Git）：首页报纸（正常推荐态 + 日落后空态）、背包与表盘摘要、24 小时横向时间轴表、四件仪器详情、晚霞详情（未知态 + 合成高亮态）、全天时段表、光线概览、风光建议左目录右正文、数据与出处、外拍手册带图示与胶片插画，由主代理逐图核验。
**Boundaries:** 保持报纸折报入袋、手册实体翻叶、计划本、账户设置与订阅单无回归；严禁防御性免责声明；不升级 Next.js；不改 `prototype/` 与窄屏适配。
**Acceptance:**
- A1. 24 小时明细呈横向时间轴矩阵并自动合并全天恒定项；点击整点打开 `#hour-detail` 正常；四件仪器「这意味着什么」无机械复读和无关定义；表盘摘要呈清晰卡片层次。
- A2. 外拍手册清晰呈现受光示意图与胶片罐插画、左右对开充实平衡、无重复详情链接、长段续页无溢出且无页内滚动。
- A3. 全部单测、Playwright 桌面 E2E（`--project=wide`）、`pnpm typecheck`、ESLint（0 warning）、`pnpm build`、`git diff --check` 全通，且 `temp/stage05-desktop/` 全套 `1440×900` 桌面实景图通过主代理逐图审阅与静态文案零防御性红线复核。
**Verification:** L3（全量构建 + 桌面 E2E + 全表面视觉核验）。
**Evidence:** [T04-E1](ACCEPTANCE.md#t04-e1--24-小时横向时间轴矩阵仪器表盘精修外拍手册图文恢复与全站桌面构建验收)。主代理逐图审阅 `temp/stage05-t04-desktop/` 8 张 `1440×900` 实景图（24 小时横向矩阵与全天一致摘要条、整点详述弹层、夜间太阳方位仪与测光表去复读/去无关定义、表盘小时摘要卡、外拍手册风光与人像受光示意图+胶片罐插画+单一详情入口、首页全貌）并确认零防御性免责声明与零边界越界；独立运行 22 份单测 1300/1300 通过（1 项 DB 缓存跳过）、Playwright `--project=wide` 30/30 + 订阅覆盖层 1/1 通过、`pnpm typecheck`、0-warning ESLint、`pnpm build`（同版本 Next.js `16.4.2`，20/20 静态页通过）与 `git diff --check` 全通。
