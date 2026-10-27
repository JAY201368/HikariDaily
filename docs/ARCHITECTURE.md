# 当前架构

本页前部描述当前源码的模块关系，末节单列尚未实现的新增目标；产品目标见 [需求](../requirement.md)，详细约定见 [规格](../spec.md)。依赖版本由 [package.json](../package.json) 与锁文件决定。

## 数据流

```text
页面 /api/briefing
  → 简报 LangGraph：参数校验 → 地点解析 → 北京时间目标日
  → 并行：取数 LangGraph（GFS / MET / CAMS / ECMWF）＋太阳计算
  → 装配时钟与跨日校验 → 逐时归一化
  → 并行：光线 / 风险 / 晚霞 → 小时组装
  → 并行：风光 / 人像 / 街拍建议 → 解释 → 摘要
  → 并行：出处 / 数据状态 → 组装 → 公开契约校验 → 错误信封
  → 同一份 Briefing
  → 报纸 / 选时仪表 / 三题材手册 / 数据与出处
```

SSR 直接调用简报服务，不请求自己的 HTTP API；SSR/API 均由同一个22节点主图执行。取数入口内部调用7节点取数图，live 分支四源并行，fixture 分支单独运行。`/api/locations` 使用独立3节点地点搜索图，依次校验查询、调用缓存provider和校验候选结果。完整职责映射、图状态与扩展方式见 [后端节点图](backend-graph.md)。

节点只读取所需状态并返回更新，I/O 客户端、时钟函数、取消控制器和定时器通过依赖或请求闭包管理。结论按每次请求的显式时间生成；默认没有持久 checkpointer、整份 Briefing 缓存或大模型调用。

## 定位源码

| 职责 | 入口 |
| --- | --- |
| 动态 SSR、参数和页面状态 | [src/app/page.tsx](../src/app/page.tsx)、[API](../src/app/api/) |
| 简报主图、独立职责节点、错误信封和能力注入 | [graph.ts](../src/server/briefing-service/graph.ts)、[nodes](../src/server/briefing-service/nodes/)、[contracts.ts](../src/server/briefing-service/contracts.ts) |
| 地点搜索图、查询及候选结果校验 | [location-service](../src/server/location-service/) |
| GFS / MET / CAMS / ECMWF空间云场 / 地点固定端点与输入校验 | [providers](../src/server/providers/) |
| 取数图、单源用例、传输超时、缓存决策和存储边界 | [source-loader](../src/server/source-loader/)、[cache](../src/server/cache/) |
| Zod 契约和类型、北京时间、标准化与太阳 | [domain](../src/domain/) |
| 上下文校验、光线、风险、小时组装、单题材建议及晚霞 | [photography](../src/domain/photography/)；原 `analyzePhotography` 保留为纯函数组合入口 |
| 白话解释、时态、分档及胶片内容 | [content](../src/content/)、[interpret](../src/content/interpret/) |
| URL/记忆、刷新、跨日及迟到请求控制 | [controller.ts](../src/components/briefing-client/controller.ts) |
| React 宿主、Briefing 映射、原生物件动作与出处表 | [prototype-frontend](../src/components/prototype-frontend/) |
| 正式全局样式 | [globals.css](../src/app/globals.css) |

前端来自原型移植后的独立实现：React 管理宿主与请求状态，原生 runtime 管理物件子树、动作与销毁；adapter 安全生成文本与详情，sources-view 组织来源表和单项依据。正式应用不加载 `prototype/data.js`、`solar.js` 或原型全局变量。

## 必须保持的语义

- `src/server/` 是 server-only 网络边界；固定主机和参数，不接收任意 URL。`domain` / `content` 通过显式输入计算，不自行请求网络或读取系统时钟。前端消费结果，不另算一套摄影结论。
- `Briefing` 当前 `schemaVersion="2"`，规则 `photo-rules-v0.3`；晚霞空间模型为 `ecmwf-spatial-2026-10`。精确公开结构由 [schemas](../src/domain/schemas/) 定义，包括服务端生成的 `interpretation`。调整版本和阈值时同步规格及有意义的回归证据。
- 产品日固定为北京时间24格，按绝对时刻对齐来源。Open-Meteo 前一小时累计与 MET 后一小时累计分别处理；缺失为 null，来源、时间、单位、冲突、旧值和备用值保留。
- 逐源风险在主值选择后仍保留；主推荐资格独立于评分。冻雨、强阵风、L=0 等资格与几何地平线切片契约见 [规格第6节](../spec.md#6-摄影计算与内容生成)，不能用高分覆盖。
- 预报、天文计算与经验推断分开；AQI 不换算能见度，光线解释不伪装测光值，晚霞五级不表示概率。未知独立于最低等级。
- 晚霞正式使用独立ECMWF IFS 9km空间云场：沿实际日落方位及左右25°，取本地与25–400km共16点，比较日落前后半小时的受光与遮挡。云层、本地能见度及降水均来自同一IFS源；GFS总云／降水仅用于分歧限级。空间源缺失时晚霞未知，不回退旧GFS单点评分。

## 缓存与故障

地点使用 Next Data Cache；逐时气象使用可替换的 `SharedSourceStore`，晚霞空间源使用独立的 `SunsetSourceStore` 与记录schema。Vercel 适配器隔离在单个模块，只有显式配置及运维验证声明满足时才创建 SDK 客户端；两种记录共用项目命名空间，通过各自key隔离。默认无共享缓存，GFS/CAMS/ECMWF空间源可直接请求并标明降级，MET 关闭；`shared-configured` 只是配置事实。

地点24小时、逐时源15分钟、晚霞空间源1小时重验证；晚霞失败冷却15分钟。失败旧值最多保留原始获取时间起3小时且覆盖目标日。缓存命中或304不刷新 `fetchedAt`。单源4秒、聚合6秒，四路并行，单次请求不立即重试；`createSourceLoader` 管理整个取数图的6秒预算，各源节点保留原有降级和故障隔离。遵守 Expires 和 Retry-After。16点空间请求按16个地点的API额度计算，不视为一个免费调用。真实共享、配额和 SDK 回退的限制见 [CURRENT](CURRENT.md)，精确实现说明见 [来源技术细节](data-sources.md)。

未选地点不生成天气；部分来源失败保留其他内容；整体天气不可用可保留太阳计算并返回明确故障。客户端中止旧请求并检查代次，按可见性、15分钟与北京时间跨日刷新。

## 新增目标：AI 建议与策划簿（待实现）

现有三张图和确定性领域计算继续作为基础。下列为目标模块职责，不是现有目录／服务声明；数据与验收契约以[规格第 13 节](../spec.md#13-ai-建议与策划簿目标契约待实现)为准。

```text
简报图：确定性天气／太阳／风险／窗口
  → 摄影知识检索 → 受约束的建议生成 → 检查／规则回退
  → 报纸拍摄建议与手册的同源短版／完整版

策划编辑器 ←→ 计划应用服务 ←→ 私有计划／图片／版本存储
                     ↑
策划 Agent 图：授权计划与样片 → 知识／个人经验／地点检索
  → 按需天气工具 → 建议或版本化操作 → 应用服务校验写入

持久调度 → 自动评估图 → 最新计划＋目标时段事实＋摄影知识
  → 可行性结论／调整建议 → 评估记录＋应用内未读提醒

拍后反馈 → 记忆与机位候选 → 用户采纳 → 私人经验／地点库
  → 后续策划检索（支持纠正、撤回与删除）
```

- 共用知识检索与模型适配器，公共生成和私人协作的上下文、索引访问及缓存严格隔离。模型仅能通过限定工具访问外部数据与计划。
- 现有 `genreAdvice` 能力可以替换整份建议；接入前须保留确定性时段／风险字段并收窄模型可写部分。现有异常处理会使能力异常传播为简报失败，须新增局部超时、校验与回退。
- 计划应用服务是用户与 Agent 的统一写入边界；授权、版本比较、幂等和提交在此执行。会话 checkpoint 仅保存执行上下文，不能替代计划数据库或天气缓存。
- 自动评估独立于普通页面请求和后置微信订阅，以持久调度处理改期、取消、重复执行与恢复。目标时段查询须适配计划日期，不能复用“今天”的日期标签冒充未来天气。
- 反馈的个人记忆通过用户采纳进入检索，系统级知识／提示／规则更新通过独立评估后发布；不能由在线 Agent 自行改写风险阈值。
