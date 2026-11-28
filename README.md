<div align="center">

# 逐光日刊

**HikariDaily · 给外拍准备的一份摄影天气日刊**

[打开应用](https://hikari.jay2312.top/) · [交互展示](https://hikari.jay2312.top/showcase) · [日刊如何出刊](#日刊如何出刊) · [本地运行](#本地运行)

</div>

选择地点，先读一天的光线、天色和拍摄机会，再打开随身仪表、翻阅题材专栏，把出发安排写进计划本。

![上海样刊的报头、三轨时间轴和左文右图头版](public/showcase/journey.webp)

## 读报、选时、出发

**摄影天气日报**把光线、天色与降水、拍摄机会排在同一条三轨时间轴上。点风光、人像或街拍的时段块可读对应条件。头版左栏是《今日总编手记》和手册导览，右栏有光线阶段、当前天气与晚霞方位罗盘。逐时表和晚霞时间 × 方位矩阵在详情中展开，预报、天文计算、摄影推断及来源各有标识。

**随身摄影包**接住桌面上沿两道折痕收起的报纸。继续下滑，报纸缩小、两次折叠、对准袋口下放，表盘从包里抬出。向上滚动可反向展开报纸。拨动 24 小时表盘，叶轮风温湿仪、太阳方位仪、测光表和气象记录卡同步更新。点器材可读当前值与逐时变化，包前沿的红线订阅单可以展开预览。

![桌面上从读报、整版缩小、两次折叠到入包与表盘抬出的实际动画](public/showcase/folding.webp)

**外拍手册**从深蓝封皮翻开。风光、人像、街拍各有一篇完整专栏，按纸页容量排印。从章首的候选时段与受光图读到机位、构图和胶片装填，章末可查看气象依据与参考知识。桌面点击章签换题材，也可在纸页上滚动翻动对开。

![外拍手册的风光专栏，左页为受光图，右页续排正文](public/showcase/handbook.webp)

**拍摄计划本**是一本可直接书写的锁线手账。从目录打开计划，在纸面记录地点、日程、准备事项和资料。文字可连续分页，参考照片支持画笔、箭头、框选和文字批注，以及裁剪和旋转。应用在浏览器本机保存计划，登录后可显式导入并开启账户同步。

![桌面计划本中的想法、拍摄安排与外伸页签](public/showcase/planner-writing.webp)
![计划本参考照片的批注界面](public/showcase/planner-reference.webp)

## 手机上的单页阅读

手机日报改为单栏，按晨光、日间、暮光切换三轨时间轴。在报尾点「打开摄影包」，报纸轻收折入袋。包面下方排着四格仪表读数与表盘，拨外圈可选时。外拍手册沿左侧书脊翻动单页，计划本用顶部彩色便签切换栏目，点正文原位书写。

<p align="center">
  <img src="public/showcase/mobile-journey.webp" alt="手机日报头版与分段时间轴" width="180">
  <img src="public/showcase/mobile-bag.webp" alt="手机摄影包、四格读数与表盘" width="180">
  <img src="public/showcase/mobile-handbook.webp" alt="手机单页手册和受光示意图" width="180">
  <img src="public/showcase/mobile-planner.webp" alt="手机锁线计划本和顶部便签" width="180">
</p>

[交互展示](https://hikari.jay2312.top/showcase)复用正式界面、物件和动效。桌面直接滚动、选时、翻页和编辑。手机从四张展板进入原生宽度的交互样例。展示和上方图片使用上海固定人工合成样刊及「江边的午后」示例计划，编辑保留在当前页面，刷新恢复。展示支持键盘和减少动态。

## 日刊如何出刊

逐光把**可以计算的摄影条件**交给后端，把**可以成篇阅读的拍摄建议**交给模型服务。站点统一提供模型，游客与登录用户共享同一地点、同一日期、同一期日刊。北京时间 08:00 出晨刊、14:00 出午刊，期次之间，页面根据当前时间更新时段状态和风险展示。

| 环节 | 实现 |
| --- | --- |
| **LangGraph 后端图** | 地点搜索、并行天气取数与简报分析分别以有状态的图组织。步骤有明确的输入输出，多源取数并行汇合，地点与来源状态决定下一条分支。[图与节点](docs/backend-graph.md) |
| **确定性摄影分析** | 共享日刊汇合多源天气证据和太阳几何，计算光线阶段、风险与拍摄窗口。晚霞模型使用 GFS 垂直云场与 CAMS 气溶胶，沿日落方向计算受光与遮挡，输出时段、方位与覆盖范围。[天气来源](docs/data-sources.md) |
| **模型撰稿与出版** | V3 工作流以可用事实、拍摄机会和适用摄影知识约束模型，依次安排选题、撰稿和总编审校。每期包含一篇总编手记与风光、人像、街拍三篇专栏。头版通过校验即可出刊，待补印的章节可单独更新。没有可用刊文时先展示天气与摄影数据版。[V3 出刊架构](docs/JOURNAL_PIPELINE_V3_DESIGN.md) |

应用使用 Next.js App Router、React 和 TypeScript。物件以真实 DOM、CSS 3D 与 Web Animations API 呈现。PostgreSQL 保存站点期次、任务、账户和同步计划，IndexedDB 保存本机计划。

## 本地运行

需要 Node.js `>=24.3.0 <25` 与 pnpm `11.26.0`。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

- [打开本地展示页](http://localhost:3000/showcase)即可体验固定样例。
- [打开本地应用](http://localhost:3000)可选地点。接入真实天气、公共出刊和账户功能所需配置见 [开发说明](docs/DEVELOPMENT.md) 与 [.env.example](.env.example)。

使用 PostgreSQL 15+ 跑共享日刊时，先准备服务端环境并迁移数据库，按需导入公共摄影知识。

```sh
pnpm workspace:migrate
pnpm workspace:knowledge import src/content/knowledge/original-fieldcraft.v1.json
```

站点可通过 OpenAI 兼容的 HTTP 接口或 Codex 运行器调用模型。配置[站点模型档案](src/server/journal/model/README.md)后，用 `make start` 启动应用与日刊 worker。已有对应档案时，可用 `make codex-start` 或 `make ds-start` 切换。进入应用选择地点即可登记出刊，`make stop` 停止本地服务。账户登录与计划同步的认证配置见 [Authing 接入说明](docs/AUTHING_SETUP.md)。

## 项目资料

[产品需求](requirement.md) · [架构](docs/ARCHITECTURE.md) · [桌面设计](docs/DESIGN_REFERENCE.md) · [移动设计](docs/MOBILE_DESIGN.md) · [当前状态](docs/CURRENT.md) · [素材出处](public/PROVENANCE.md)
