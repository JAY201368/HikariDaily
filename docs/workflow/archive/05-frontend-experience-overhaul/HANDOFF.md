# 阶段 05 交接 · 前端信息架构、图形化呈现与阅读体验重构

2026-11-26，用户明确批准关闭并归档 `05-frontend-experience-overhaul`（4/4 任务卡全部验收通过，代码基线 `dbc81e3`），并在此图形化组件基础上启动阶段 06（`06-editorial-v3-architecture`）重构新一代数据-内容生产范式与报刊/手册版面编排。[视觉基线](<../../../DESIGN_REFERENCE.md>) · [核心决策](<files/docs/DECISIONS.md>) · [当前架构](<files/docs/ARCHITECTURE.md>) · [阶段 05 任务卡](<files/docs/workflow/stages/05-frontend-experience-overhaul/TASKS.md>) · [阶段 05 验收账本](<files/docs/workflow/stages/05-frontend-experience-overhaul/ACCEPTANCE.md>)

## 已交付能力及验收证据

| 任务 | 验收能力与接口变更 | 验收证据 |
| --- | --- | --- |
| T01 (`95b7f32`) | 新增面向读者的翻译与归并层 `src/components/prototype-frontend/journal-format.ts` 与统一词表 `src/content/journal/wording.ts`；移除前台“纸面短段”重复折叠、文末机械拼接句、`未知 · 天气条件可用` 与 9× 重复 `factIds` 倾倒；将机器诊断码、版本与原生序列归入默认折叠的「技术记录」；统一绝对时间段要求并区分水平能见度（`很清晰 / 清晰`）与大气通透度（`大气通透 / 大气微朦 / 大气偏浑`） | [T01-E1](<files/docs/workflow/stages/05-frontend-experience-overhaul/ACCEPTANCE.md#t01-e1--清理机器语言消除冗余倾倒与绝对时间词表统一验收>) |
| T02 (`5bc5248`) | 新增纯 SVG/HTML 图形模块 `src/components/prototype-frontend/journal-graphics.ts`，实现三轨同轴跨栏时间轴（早晚蓝调/黄金起止标、天色与降水图例、表盘选时游标联动、按题材着色的可点击窗口轨）、双空合并状态条、光线阶段小表、报刊天气格、SVG 晚霞方位罗盘与仰角标尺、页脚缺失与分歧摘要 | [T02-E1](<files/docs/workflow/stages/05-frontend-experience-overhaul/ACCEPTANCE.md#t02-e1--三轨跨栏时间轴平衡三栏报纸与晚霞罗盘图验收>) |
| T03 (`9b77e5c`) | 6 类详情抽屉升级为桌面「左粘性目录 `.detail-toc` + 右滚动正文 `.detail-main`」双栏阅读层（保留跨期刷新锚点/滚动/筛选/返回栈恢复）；实现晚霞时间×方位热力矩阵与全未知合并横幅、带题材筛选的分组时段表、光线辐射与低云双 SVG 走势图、去重依据折叠与文末集中参考知识署名；后续补充合并窗口子时段与预报覆盖紧凑展示（`1f4bbc3`、`dbc81e3`） | [T03-E1](<files/docs/workflow/stages/05-frontend-experience-overhaul/ACCEPTANCE.md#t03-e1--左目录右正文详情阅读层晚霞热力矩阵与结构化时段表验收>) |
| T04 (`dbc81e3`) | 24 小时明细升级为带全天一致摘要条与 SVG 气温折线的横向时间轴矩阵；精修太阳方位仪与测光表时段感知说明及表盘下方小时摘要卡片；共享日刊外拍手册恢复题材受光示意图（`diagramHtml`）与胶片罐插画（`filmIllustrationHtml`），保持 `Intl.Segmenter` 句子级实体分页无页内滚动 | [T04-E1](<files/docs/workflow/stages/05-frontend-experience-overhaul/ACCEPTANCE.md#t04-e1--24-小时横向时间轴矩阵仪器表盘精修外拍手册图文恢复与全站桌面构建验收>) |

## 对下一阶段（`06-editorial-v3-architecture`）的资产交接

- **直接复用的图形与交互资产：** `journal-graphics.ts`（三轨跨栏时间轴、光线阶段小表、天气格、晚霞罗盘与仰角标尺、晚霞热力矩阵、光线辐射图）、`.detail-shell` 左目录右正文阅读层、24 小时横向矩阵、随身仪器与表盘摘要卡、`filmIllustrationHtml` / `diagramHtml` 及 `paginateJournalHandbook` 实体跨页引擎。
- **在阶段 06 中升级替代的部分：** 阶段 05 维持向后兼容保留的旧版等宽三栏正文槽位、手册固定 6 分项、详情页重复长文（`copy.full`）、V2 31 栏多轮互审协议及 `createFoundation` 确定性伪文章模板，将在阶段 06 按用户新拍板的 V3 架构统一替换为“数据与叙事双轨分治 + 4 篇完整专栏 + 单次总编统稿直改 + 独立准入无模板降级”。
